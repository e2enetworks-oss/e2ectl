import {
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeListFilter,
  normalizePositiveId
} from '../../core/normalize.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  toTirStatus,
  waitForDeleted
} from '../api.js';
import { listTirPlans, type TirPlanClient } from '../plan/index.js';
import type { TirParameterGroupClient } from '../parameter-group/index.js';
import type { TirDatabaseClient } from './client.js';
import { createClient, readItem, readSecret } from './context.js';
import {
  explainCreateError,
  explainDatabaseError,
  notRunningError,
  wrongStateError
} from './errors.js';
import {
  toConnectItem,
  toDatabaseItem,
  toEngineVersionItem,
  toEventItem,
  toMetricSeriesItems,
  toMetricSummaries,
  toNodeItem
} from './normalizers.js';
import {
  normalizeActivityLimit,
  normalizeAdminPassword,
  normalizeAdminUsername,
  normalizeAllowlist,
  normalizeDatabaseId,
  normalizeDatabaseName,
  normalizeDiskSize,
  normalizeInterval,
  normalizeMetricKey,
  normalizeParameterGroupId,
  normalizePurpose,
  normalizeSource,
  normalizeVpcId,
  usageError
} from './validators.js';
import type {
  TirDatabaseActivityListCommandResult,
  TirDatabaseApiEvent,
  TirDatabaseConnectCommandResult,
  TirDatabaseContextOptions,
  TirDatabaseCreateCommandResult,
  TirDatabaseCreateOptions,
  TirDatabaseDeleteCommandResult,
  TirDatabaseDeleteOptions,
  TirDatabaseEngineListCommandResult,
  TirDatabaseGetCommandResult,
  TirDatabaseItem,
  TirDatabaseListCommandResult,
  TirDatabaseListOptions,
  TirDatabaseMetricGetCommandResult,
  TirDatabaseMetricGetOptions,
  TirDatabaseMetricListCommandResult,
  TirDatabaseMetricOptions,
  TirDatabaseNodeListCommandResult,
  TirDatabasePlanListCommandResult,
  TirDatabaseRelaunchCommandResult,
  TirDatabaseResizeCommandResult,
  TirDatabaseResizeOptions,
  TirDatabaseRestartCommandResult,
  TirDatabaseStartCommandResult,
  TirDatabaseStateOptions,
  TirDatabaseStopCommandResult
} from './types.js';
import {
  CREATE_POLL,
  DATABASE_CREATE_WAIT_TIMEOUT,
  DATABASE_DELETE_WAIT_TIMEOUT,
  DATABASE_RESIZE_WAIT_TIMEOUT,
  DATABASE_STOP_WAIT_TIMEOUT,
  DELETE_POLL,
  isRunningOrDegraded,
  pollIntervalMs,
  SCALE_POLL,
  STOP_POLL,
  waitForDatabase,
  withPollInterval
} from './wait.js';

export const DEFAULT_ENGINE = 'postgresql';
const DEFAULT_DISK_GB = 100;
const DEFAULT_ACTIVITY_LIMIT = 50;
const ACTIVITY_PAGE_SIZE = 50;
const MAX_ACTIVITY_PAGES = 1_000;

export interface TirDatabaseServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirDatabaseClient(
    credentials: ResolvedTirCredentials
  ): TirDatabaseClient;
  createTirParameterGroupClient(
    credentials: ResolvedTirCredentials
  ): TirParameterGroupClient;
  createTirPlanClient(credentials: ResolvedTirCredentials): TirPlanClient;
  isInteractive: boolean;
  // Test-only: how often --wait polls, in milliseconds.
  pollIntervalMs?: number;
  progress(line: string): void;
  prompt(message: string): Promise<string>;
  promptSecret(message: string): Promise<string>;
  readText(path: string, flag: string): Promise<string>;
  store: CredentialResolutionStore;
}

export class TirDatabaseService {
  constructor(private readonly dependencies: TirDatabaseServiceDependencies) {}

  // Discovery.

  async listPlans(
    options: TirDatabaseContextOptions
  ): Promise<TirDatabasePlanListCommandResult> {
    const { planClient } = await createClient(this.dependencies, options);
    const plans = await listTirPlans(
      planClient,
      { kind: 'compute', service: 'dbaas' },
      'database engine list'
    );
    const paid = plans.filter(
      (plan) => plan.hourly !== null && (plan.hourly.price ?? 0) > 0
    );
    const source =
      paid.length > 0 ? paid : plans.filter((plan) => plan.hourly !== null);
    const items = [...source].sort((left, right) => {
      const leftPrice = left.hourly?.price ?? Number.MAX_SAFE_INTEGER;
      const rightPrice = right.hourly?.price ?? Number.MAX_SAFE_INTEGER;
      return leftPrice - rightPrice;
    });
    return { action: 'plan-list', items };
  }

  async listEngines(
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseEngineListCommandResult> {
    const { client } = await createClient(this.dependencies, options);
    return {
      action: 'engine-list',
      items: (await client.listEngineVersions(DEFAULT_ENGINE)).map(
        toEngineVersionItem
      )
    };
  }

  // Lifecycle.

  async list(
    options: TirDatabaseListOptions
  ): Promise<TirDatabaseListCommandResult> {
    const { client } = await createClient(this.dependencies, options);
    let items = (await client.listDatabases()).map(toDatabaseItem);
    if (options.status !== undefined && options.status.length > 0) {
      const wanted = new Set(
        normalizeListFilter(options.status).map((status) => toTirStatus(status))
      );
      items = items.filter((item) => wanted.has(item.status));
    }
    if (options.name !== undefined && options.name.trim() !== '') {
      const needle = options.name.trim().toLowerCase();
      items = items.filter((item) => item.name.toLowerCase().includes(needle));
    }
    return { action: 'list', items };
  }

  async get(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseGetCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    return { action: 'get', item: await readItem(client, id) };
  }

  // eslint-disable-next-line complexity
  async create(
    options: TirDatabaseCreateOptions
  ): Promise<TirDatabaseCreateCommandResult> {
    const name = normalizeDatabaseName(options.name);
    const engine = options.engine ?? DEFAULT_ENGINE;
    if (engine !== DEFAULT_ENGINE) {
      throw usageError(
        `The only engine is ${DEFAULT_ENGINE}.`,
        `Pass --engine ${DEFAULT_ENGINE} or leave it out.`
      );
    }
    const version = options.dbVersion.trim();
    if (version === '') {
      throw usageError(
        'Give --db-version.',
        `Run \`${formatTirCommand('database engine list')}\` and pass a listed version.`
      );
    }
    const planId = normalizePositiveId(options.planId, 'Plan ID', '--plan-id');
    const disk =
      options.disk === undefined
        ? DEFAULT_DISK_GB
        : normalizeDiskSize(options.disk);
    const allowlist = normalizeAllowlist(options.cidr ?? []);
    const adminUsername = normalizeAdminUsername(options.adminUsername);
    const parameterGroupId =
      options.parameterGroupId === undefined
        ? undefined
        : normalizeParameterGroupId(options.parameterGroupId);
    const vpcId =
      options.vpcId === undefined ? undefined : normalizeVpcId(options.vpcId);
    const { client, credentials, planClient } = await createClient(
      this.dependencies,
      options
    );
    const plan = (
      await listTirPlans(
        planClient,
        { kind: 'compute', service: 'dbaas' },
        'database engine list'
      )
    ).find((item) => item.hourly?.plan_id === planId);
    if (plan === undefined) {
      throw usageError(
        `Plan ${planId} is not offered for databases in ${credentials.location ?? 'this location'}.`,
        `Run \`${formatTirCommand('database plan list')}\` and pass a listed plan id with --plan-id.`
      );
    }
    const extensions = await this.resolveCreateExtensions(client, options);
    const adminPassword = normalizeAdminPassword(
      await readSecret(
        this.dependencies,
        options.adminPasswordFile,
        '--admin-password-file',
        'Admin password: '
      )
    );
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;

    let created: TirDatabaseItem;
    try {
      created = toDatabaseItem(
        await client.createDatabase({
          admin_password: adminPassword,
          admin_username: adminUsername,
          disk_size: disk,
          engine,
          engine_version: version,
          extensions,
          ip_allowlist: allowlist,
          name,
          ...(parameterGroupId === undefined
            ? {}
            : { parameter_group_id: parameterGroupId }),
          pgvector_enabled: extensions.includes('vector'),
          sku_item_price_id: planId,
          ...(vpcId === undefined ? {} : { vpc_id: vpcId })
        })
      );
    } catch (error: unknown) {
      throw explainCreateError(error);
    }

    const item =
      timeoutMs === undefined
        ? created
        : await afterWrite(created.id, () =>
            waitForDatabase(
              this.dependencies,
              client,
              created.id,
              timeoutMs,
              CREATE_POLL,
              {
                failCode: 'TIR_DATABASE_FAILED',
                isDone: isRunningOrDegraded,
                noun: 'Database'
              }
            )
          );
    // As the console's cost summary: compute by the hour, storage on top.
    const price = plan.hourly?.price;
    const rate =
      price === null || price === undefined
        ? 'at its plan rate'
        : `at ${[String(price), plan.currency ?? '', 'per hour'].filter((part) => part !== '').join(' ')}`;
    return {
      action: 'create',
      items: [item],
      waited: timeoutMs !== undefined,
      warnings: [
        `Database ${item.id} is billed ${rate} from creation, whether or not the launch succeeds; its ${disk} GB of storage is billed per GB per month on top. Charges run until you delete it.`
      ]
    };
  }

  async start(
    databaseId: string,
    options: TirDatabaseStateOptions
  ): Promise<TirDatabaseStartCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status === 'running' || current.status === 'starting') {
      return {
        action: 'start',
        changed: false,
        database_id: id,
        item: current,
        waited: false
      };
    }
    if (current.status !== 'stopped') {
      throw wrongStateError(id, 'start', current.status);
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.startDatabase(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'start');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForDatabase(
            this.dependencies,
            client,
            id,
            timeoutMs,
            CREATE_POLL,
            {
              failCode: 'TIR_DATABASE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            }
          )
    );
    return {
      action: 'start',
      changed: true,
      database_id: id,
      item,
      waited: timeoutMs !== undefined
    };
  }

  async stop(
    databaseId: string,
    options: TirDatabaseStateOptions
  ): Promise<TirDatabaseStopCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status === 'stopped' || current.status === 'stopping') {
      return {
        action: 'stop',
        changed: false,
        database_id: id,
        item: current,
        waited: false
      };
    }
    if (current.status !== 'running' && current.status !== 'degraded') {
      throw wrongStateError(id, 'stop', current.status);
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_STOP_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.stopDatabase(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'stop');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForDatabase(this.dependencies, client, id, timeoutMs, STOP_POLL, {
            failCode: 'TIR_DATABASE_FAILED',
            isDone: (value) => value.status === 'stopped',
            noun: 'Database'
          })
    );
    this.dependencies.progress(
      'Stopping does not end charges; charges run until you delete the database.\n'
    );
    return {
      action: 'stop',
      changed: true,
      database_id: id,
      item,
      waited: timeoutMs !== undefined
    };
  }

  async restart(
    databaseId: string,
    options: TirDatabaseStateOptions
  ): Promise<TirDatabaseRestartCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running' && current.status !== 'degraded') {
      throw notRunningError(id, current.status);
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.restartDatabase(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'restart');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForDatabase(
            this.dependencies,
            client,
            id,
            timeoutMs,
            CREATE_POLL,
            {
              failCode: 'TIR_DATABASE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            }
          )
    );
    return {
      action: 'restart',
      changed: true,
      database_id: id,
      item,
      waited: timeoutMs !== undefined
    };
  }

  async resize(
    databaseId: string,
    options: TirDatabaseResizeOptions
  ): Promise<TirDatabaseResizeCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const disk = normalizeDiskSize(options.disk);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const currentDisk = current.disk_size_gb;
    if (currentDisk !== null && disk === currentDisk) {
      return {
        action: 'resize',
        changed: false,
        database_id: id,
        disk_size_gb: disk,
        item: current,
        waited: false
      };
    }
    if (currentDisk !== null && disk < currentDisk) {
      throw usageError(
        `Disk size cannot be reduced from ${currentDisk} GB to ${disk} GB.`,
        'Pass a larger --disk; storage only grows.'
      );
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_RESIZE_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.resizeDatabase(id, disk);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'resize');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForDatabase(
            this.dependencies,
            client,
            id,
            timeoutMs,
            SCALE_POLL,
            {
              failCode: 'TIR_DATABASE_SCALE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            }
          )
    );
    return {
      action: 'resize',
      changed: true,
      database_id: id,
      disk_size_gb: disk,
      item,
      waited: timeoutMs !== undefined
    };
  }

  async relaunch(
    databaseId: string,
    options: TirDatabaseStateOptions
  ): Promise<TirDatabaseRelaunchCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'failed') {
      throw new CliError(`Database ${id} is ${current.status}, not failed.`, {
        code: 'TIR_DATABASE_NOT_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: `Relaunch is only available after a failed launch. Run \`${formatTirCommand(`database get ${id}`)}\`.`
      });
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.relaunch(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'relaunch');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForDatabase(
            this.dependencies,
            client,
            id,
            timeoutMs,
            CREATE_POLL,
            {
              failCode: 'TIR_DATABASE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            }
          )
    );
    return {
      action: 'relaunch',
      changed: true,
      database_id: id,
      item,
      waited: timeoutMs !== undefined
    };
  }

  async delete(
    databaseId: string,
    options: TirDatabaseDeleteOptions
  ): Promise<TirDatabaseDeleteCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete database ${id} (${current.name}) and all its data? Its snapshots are deleted too and cannot be recovered. Billing continues until the delete finishes. Continue?`,
      'database name',
      current.name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        database_id: id,
        waited: false
      };
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_DELETE_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.deleteDatabase(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'delete');
    }
    if (timeoutMs !== undefined) {
      await afterWrite(id, () =>
        waitForDeleted({
          label: `Database ${id}`,
          poll: withPollInterval(
            DELETE_POLL,
            pollIntervalMs(this.dependencies, DELETE_POLL.intervalMs)
          ),
          progress: (line) => {
            this.dependencies.progress(line);
          },
          failure: {
            code: 'TIR_DATABASE_DELETE_FAILED',
            message: `Database ${id} could not be deleted; it is now Failed.`,
            suggestion: `Billing continues until the delete finishes. Run \`${formatTirCommand(`database get ${id}`)}\` and retry the delete, or contact support.`
          },
          isFailed: (item) => item.status === 'failed',
          read: async () => toDatabaseItem(await client.getDatabase(id)),
          timeout: {
            message: `Database ${id} is still being deleted.`,
            suggestion: `Billing continues until the delete finishes. Check \`${formatTirCommand(`database get ${id}`)}\` until it is gone.`
          }
        })
      );
    }
    return {
      action: 'delete',
      cancelled: false,
      database_id: id,
      waited: timeoutMs !== undefined
    };
  }

  async connect(
    databaseId: string,
    options: TirDatabaseContextOptions & { purpose?: string }
  ): Promise<TirDatabaseConnectCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const purpose = normalizePurpose(options.purpose);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (purpose === 'reporting' && (current.replicas ?? 1) <= 1) {
      throw new CliError(`Database ${id} has no read replica.`, {
        code: 'TIR_DATABASE_NO_REPLICA',
        exitCode: EXIT_CODES.general,
        suggestion: `Add one with \`${formatTirCommand(`database replica add ${id} --wait`)}\`, then retry.`
      });
    }
    let connect;
    try {
      connect = await client.connectDatabase(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'connect');
    }
    const target =
      purpose === 'reporting'
        ? connect.connection?.reporting
        : connect.connection?.application;
    const { item, warning } = toConnectItem(target, purpose, current);
    return {
      action: 'connect',
      database_id: id,
      item,
      ...(warning === undefined ? {} : { warnings: [warning] })
    };
  }

  // Nodes and metrics.

  async nodeList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseNodeListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      if (current.status === 'degraded') {
        throw new CliError(
          `Nodes cannot be listed while database ${id} is degraded.`,
          {
            code: 'TIR_NOT_RUNNING',
            exitCode: EXIT_CODES.general,
            suggestion:
              'Use the replica name from an earlier `tir database node list` or the `tir database replica add` output.'
          }
        );
      }
      throw notRunningError(id, current.status);
    }
    let nodes;
    try {
      nodes = await client.listNodes(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'node');
    }
    return {
      action: 'node-list',
      database_id: id,
      items: nodes.map(toNodeItem)
    };
  }

  async metricList(
    databaseId: string,
    options: TirDatabaseMetricOptions
  ): Promise<TirDatabaseMetricListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const interval = normalizeInterval(options.interval);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    let metrics;
    try {
      metrics = await client.getMetrics(id, interval.api, options.nodeName);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'metric');
    }
    return {
      action: 'metric-list',
      database_id: id,
      interval: interval.cli,
      items: toMetricSummaries(metrics)
    };
  }

  async metricGet(
    databaseId: string,
    options: TirDatabaseMetricGetOptions
  ): Promise<TirDatabaseMetricGetCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const metric = normalizeMetricKey(options.metric);
    const interval = normalizeInterval(options.interval);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    let metrics;
    try {
      metrics = await client.getMetrics(id, interval.api, options.nodeName);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'metric');
    }
    if (metrics.metrics?.[metric] === undefined) {
      const available = Object.keys(metrics.metrics ?? {});
      throw usageError(
        `Metric "${metric}" is not available for a database.`,
        `Use one of: ${available.join(', ')}.`
      );
    }
    const { items, unit } = toMetricSeriesItems(
      metrics,
      metric,
      options.nodeName ?? null
    );
    return {
      action: 'metric-get',
      database_id: id,
      interval: interval.cli,
      items,
      metric,
      unit
    };
  }

  async activityList(
    databaseId: string,
    options: { limit?: string; source?: string } & TirDatabaseContextOptions
  ): Promise<TirDatabaseActivityListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const category = normalizeSource(options.source);
    const limit =
      options.limit === undefined
        ? DEFAULT_ACTIVITY_LIMIT
        : normalizeActivityLimit(options.limit);
    const { client } = await createClient(this.dependencies, options);
    await readItem(client, id);
    const events: TirDatabaseApiEvent[] = [];
    let page = 1;
    let total: number | undefined;
    for (;;) {
      const response = await client
        .listEvents(id, {
          ...(category === undefined ? {} : { category }),
          page,
          perPage: ACTIVITY_PAGE_SIZE
        })
        .catch((error: unknown) => {
          throw explainDatabaseError(error, id, 'activity');
        });
      if (total === undefined && typeof response.total === 'number') {
        total = response.total;
      }
      const batch = response.events ?? [];
      events.push(...batch);
      const enough = limit > 0 && events.length >= limit;
      if (
        enough ||
        batch.length < ACTIVITY_PAGE_SIZE ||
        page >= MAX_ACTIVITY_PAGES
      ) {
        break;
      }
      page += 1;
    }
    const limited = limit === 0 ? events : events.slice(0, limit);
    return {
      action: 'activity-list',
      database_id: id,
      items: limited.map(toEventItem),
      limit,
      truncated:
        limit > 0 &&
        (total === undefined ? events.length > limit : total > limit)
    };
  }

  // Shared helpers.

  private async resolveCreateExtensions(
    client: TirDatabaseClient,
    options: TirDatabaseCreateOptions
  ): Promise<string[]> {
    const explicit = options.extension ?? [];
    const noDefaults = options.defaultExtensions === false;
    if (noDefaults && explicit.length > 0) {
      throw usageError(
        'Give --extension or --no-default-extensions, not both.',
        'Pick the extensions you want, or none.'
      );
    }
    if (noDefaults) {
      return [];
    }
    const catalogue = await client.listExtensions(DEFAULT_ENGINE);
    if (explicit.length > 0) {
      const known = new Set(catalogue.extensions.map((entry) => entry.name));
      const unknown = explicit.filter((name) => !known.has(name.trim()));
      if (unknown.length > 0) {
        throw usageError(
          `Extension ${unknown.join(', ')} is not available for ${DEFAULT_ENGINE}.`,
          `Run \`${formatTirCommand('database extension list')}\` and pass a listed --extension.`
        );
      }
      return [...new Set(explicit.map((name) => name.trim()))];
    }
    return catalogue.extensions
      .filter((entry) => entry.is_default === true)
      .map((entry) => entry.name);
  }
}
