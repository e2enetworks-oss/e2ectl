import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeListFilter,
  normalizePositiveId
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatAddedCost,
  formatTirCommand,
  isOutcomeUnknown,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus,
  waitForDeleted
} from '../api.js';
import { listTirPlans, type TirPlanClient } from '../plan/index.js';
import type { TirParameterGroupClient } from '../parameter-group/index.js';
import type { TirDatabaseClient } from './client.js';
import {
  toAlertItem,
  toConnectItem,
  toDatabaseItem,
  toEngineVersionItem,
  toEventItem,
  toExtensionItem,
  toMetricSeriesItems,
  toMetricSummaries,
  toNodeItem,
  toProvisioning,
  toScheduleItem,
  toSnapshotItem,
  toUserItem
} from './normalizers.js';
import {
  normalizeActivityLimit,
  normalizeAdminPassword,
  normalizeAdminUsername,
  normalizeAllowlist,
  normalizeCron,
  normalizeDatabaseId,
  normalizeDatabaseName,
  normalizeDiskSize,
  normalizeInterval,
  normalizeMetricKey,
  normalizeParameterGroupId,
  normalizePurpose,
  normalizeReplicaName,
  normalizeRetention,
  normalizeSnapshotId,
  normalizeSnapshotName,
  normalizeSource,
  normalizeSubnetId,
  normalizeVpcId,
  usageError
} from './validators.js';
import type {
  TirDatabaseActivityListCommandResult,
  TirDatabaseApiEvent,
  TirDatabaseAlertAttachCommandResult,
  TirDatabaseAlertAttachOptions,
  TirDatabaseAlertDetachCommandResult,
  TirDatabaseAlertDetachOptions,
  TirDatabaseAlertListCommandResult,
  TirDatabaseAllowlistListCommandResult,
  TirDatabaseAllowlistUpdateCommandResult,
  TirDatabaseConnectCommandResult,
  TirDatabaseContextOptions,
  TirDatabaseCreateCommandResult,
  TirDatabaseCreateOptions,
  TirDatabaseDeleteCommandResult,
  TirDatabaseDeleteOptions,
  TirDatabaseEngineListCommandResult,
  TirDatabaseExtensionAddCommandResult,
  TirDatabaseExtensionAddOptions,
  TirDatabaseExtensionListCommandResult,
  TirDatabaseGetCommandResult,
  TirDatabaseItem,
  TirDatabaseListCommandResult,
  TirDatabaseListOptions,
  TirDatabaseMetricGetCommandResult,
  TirDatabaseMetricGetOptions,
  TirDatabaseMetricListCommandResult,
  TirDatabaseMetricOptions,
  TirDatabaseNodeListCommandResult,
  TirDatabaseParameterGroupAttachCommandResult,
  TirDatabaseParameterGroupAttachOptions,
  TirDatabaseParameterGroupDetachCommandResult,
  TirDatabaseParameterGroupDetachOptions,
  TirDatabasePlanListCommandResult,
  TirDatabaseRelaunchCommandResult,
  TirDatabaseReplicaAddCommandResult,
  TirDatabaseReplicaAddOptions,
  TirDatabaseReplicaRemoveCommandResult,
  TirDatabaseReplicaRemoveOptions,
  TirDatabaseResizeCommandResult,
  TirDatabaseResizeOptions,
  TirDatabaseRestartCommandResult,
  TirDatabaseScheduleGetCommandResult,
  TirDatabaseScheduleUpdateCommandResult,
  TirDatabaseScheduleUpdateOptions,
  TirDatabaseSnapshotCreateCommandResult,
  TirDatabaseSnapshotCreateOptions,
  TirDatabaseSnapshotDeleteCommandResult,
  TirDatabaseSnapshotDeleteOptions,
  TirDatabaseSnapshotListCommandResult,
  TirDatabaseSnapshot,
  TirDatabaseSnapshotRestoreCommandResult,
  TirDatabaseSnapshotRestoreOptions,
  TirDatabaseStartCommandResult,
  TirDatabaseStateOptions,
  TirDatabaseStopCommandResult,
  TirDatabaseUserListCommandResult,
  TirDatabaseUserResetPasswordCommandResult,
  TirDatabaseUserResetPasswordOptions,
  TirDatabaseVpcAttachCommandResult,
  TirDatabaseVpcAttachOptions,
  TirDatabaseVpcDetachCommandResult,
  TirDatabaseVpcDetachOptions
} from './types.js';

const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const MIN_TEST_POLL_INTERVAL_MS = 1_000;

export const DATABASE_CREATE_WAIT_TIMEOUT = '25m';
export const DATABASE_RESIZE_WAIT_TIMEOUT = '15m';
export const DATABASE_DELETE_WAIT_TIMEOUT = '10m';
export const DATABASE_SNAPSHOT_WAIT_TIMEOUT = '15m';
export const DATABASE_VPC_WAIT_TIMEOUT = '10m';
export const DATABASE_STOP_WAIT_TIMEOUT = '5m';

const MINUTE = 60_000;

const CREATE_POLL = { intervalMs: 10_000, timeoutMs: 25 * MINUTE };
const SCALE_POLL = { intervalMs: 10_000, timeoutMs: 15 * MINUTE };
const DELETE_POLL = { intervalMs: 5_000, timeoutMs: 10 * MINUTE };
const SNAPSHOT_POLL = { intervalMs: 15_000, timeoutMs: 15 * MINUTE };
const VPC_POLL = { intervalMs: 10_000, timeoutMs: 10 * MINUTE };
const STOP_POLL = { intervalMs: 5_000, timeoutMs: 5 * MINUTE };

const DEFAULT_ENGINE = 'postgresql';
const DEFAULT_DISK_GB = 100;
const DEFAULT_ACTIVITY_LIMIT = 50;
const ACTIVITY_PAGE_SIZE = 50;
const MAX_ACTIVITY_PAGES = 1_000;
const RETAINED_RESTORE_WARNING =
  "This database was restored from a snapshot; sign in with the source database's logins (`e2ectl tir database user list <id>`).";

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

interface DatabaseContext {
  credentials: ResolvedTirCredentials;
  client: TirDatabaseClient;
  parameterGroupClient: TirParameterGroupClient;
  planClient: TirPlanClient;
  projectId: string;
}

type WaitDone = (item: TirDatabaseItem) => boolean;

export class TirDatabaseService {
  constructor(private readonly dependencies: TirDatabaseServiceDependencies) {}

  // Discovery.

  async listPlans(
    options: TirDatabaseContextOptions
  ): Promise<TirDatabasePlanListCommandResult> {
    const { planClient } = await this.createClient(options);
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
    const { client } = await this.createClient(options);
    return {
      action: 'engine-list',
      items: (await client.listEngineVersions(DEFAULT_ENGINE)).map(
        toEngineVersionItem
      )
    };
  }

  async listExtensions(
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseExtensionListCommandResult> {
    const { client } = await this.createClient(options);
    const catalogue = await client.listExtensions(DEFAULT_ENGINE);
    return {
      action: 'extension-list',
      engine: catalogue.engine,
      items: catalogue.extensions.map(toExtensionItem)
    };
  }

  // Lifecycle.

  async list(
    options: TirDatabaseListOptions
  ): Promise<TirDatabaseListCommandResult> {
    const { client } = await this.createClient(options);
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
    const { client } = await this.createClient(options);
    return { action: 'get', item: await this.readItem(client, id) };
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
    const { client, credentials, planClient } =
      await this.createClient(options);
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
      await this.readSecret(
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
            this.waitForDatabase(client, created.id, timeoutMs, CREATE_POLL, {
              failCode: 'TIR_DATABASE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            })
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
        ? this.readItem(client, id)
        : this.waitForDatabase(client, id, timeoutMs, CREATE_POLL, {
            failCode: 'TIR_DATABASE_FAILED',
            isDone: isRunningOrDegraded,
            noun: 'Database'
          })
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
        ? this.readItem(client, id)
        : this.waitForDatabase(client, id, timeoutMs, STOP_POLL, {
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
        ? this.readItem(client, id)
        : this.waitForDatabase(client, id, timeoutMs, CREATE_POLL, {
            failCode: 'TIR_DATABASE_FAILED',
            isDone: isRunningOrDegraded,
            noun: 'Database'
          })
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
        ? this.readItem(client, id)
        : this.waitForDatabase(client, id, timeoutMs, SCALE_POLL, {
            failCode: 'TIR_DATABASE_SCALE_FAILED',
            isDone: isRunningOrDegraded,
            noun: 'Database'
          })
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
        ? this.readItem(client, id)
        : this.waitForDatabase(client, id, timeoutMs, CREATE_POLL, {
            failCode: 'TIR_DATABASE_FAILED',
            isDone: isRunningOrDegraded,
            noun: 'Database'
          })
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
            this.pollIntervalMs(DELETE_POLL.intervalMs)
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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

  // Replicas.

  async replicaAdd(
    databaseId: string,
    options: TirDatabaseReplicaAddOptions
  ): Promise<TirDatabaseReplicaAddCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_RESIZE_WAIT_TIMEOUT)
        : undefined;
    const warning = `${formatAddedCost({ added: 1, currency: current.plan?.currency, price: current.plan?.unit_price, unit: 'node' })} Storage is billed separately.`;
    // The console asks before adding a billed node.
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Add a read replica to database ${id} (${current.name})? ${warning} Continue?`
    );
    if (!confirmed) {
      return {
        action: 'replica-add',
        cancelled: true,
        changed: false,
        database_id: id,
        item: current,
        nodes: [],
        replica_count_after: current.replicas,
        waited: false,
        warnings: []
      };
    }
    try {
      await client.addReplica(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'replica');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? this.readItem(client, id)
        : this.waitForDatabase(client, id, timeoutMs, SCALE_POLL, {
            failCode: 'TIR_DATABASE_SCALE_FAILED',
            isDone: isRunningOrDegraded,
            noun: 'Database'
          })
    );
    const warnings = [warning];
    let nodes: string[] = [];
    try {
      nodes = (await client.listNodes(id))
        .map((node) => node.name ?? '')
        .filter((name) => name !== '');
    } catch {
      warnings.push(
        `The replica was added, but its nodes could not be read. Check \`${formatTirCommand(`database node list ${id}`)}\`.`
      );
    }
    return {
      action: 'replica-add',
      changed: true,
      database_id: id,
      item,
      nodes,
      replica_count_after: item.replicas,
      waited: timeoutMs !== undefined,
      warnings
    };
  }

  async replicaRemove(
    databaseId: string,
    options: TirDatabaseReplicaRemoveOptions
  ): Promise<TirDatabaseReplicaRemoveCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const replica = normalizeReplicaName(options.nodeName);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running' && current.status !== 'degraded') {
      throw notRunningError(id, current.status);
    }
    if ((current.replicas ?? 1) <= 1) {
      throw new CliError('Cannot remove the last replica (primary).', {
        code: 'TIR_DATABASE_REPLICA_INVALID',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database node list ${id}`)}\` to see the nodes.`
      });
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Remove read replica ${replica} from database ${id}? Its data stops replicating and is deleted. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'replica-remove',
        cancelled: true,
        changed: false,
        database_id: id,
        item: current,
        replica,
        replica_count_after: current.replicas,
        waited: false
      };
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_RESIZE_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.removeReplica(id, replica);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'replica');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? this.readItem(client, id)
        : this.waitForDatabase(client, id, timeoutMs, SCALE_POLL, {
            failCode: 'TIR_DATABASE_SCALE_FAILED',
            isDone: isRunningOrDegraded,
            noun: 'Database'
          })
    );
    return {
      action: 'replica-remove',
      changed: true,
      database_id: id,
      item,
      replica,
      replica_count_after: item.replicas,
      waited: timeoutMs !== undefined
    };
  }

  // Network, parameter group and extensions.

  async allowlistList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseAllowlistListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await this.createClient(options);
    await this.readItem(client, id);
    let allowlist;
    try {
      allowlist = await client.getAllowlist(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'allowlist');
    }
    const items = allowlist.ip_allowlist;
    return {
      action: 'allowlist-list',
      database_id: id,
      items,
      public_endpoint_enabled: items.length > 0
    };
  }

  async allowlistUpdate(
    databaseId: string,
    options: { cidr?: string[]; force?: boolean } & TirDatabaseContextOptions
  ): Promise<TirDatabaseAllowlistUpdateCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const entries = normalizeAllowlist(options.cidr ?? []);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const key = (list: { cidr: string; label: string }[]): string =>
      list
        .map((entry) => `${entry.cidr} ${entry.label}`)
        .sort()
        .join('\n');
    if (key(entries) === key(current.ip_allowlist)) {
      return {
        action: 'allowlist-update',
        changed: false,
        database_id: id,
        items: current.ip_allowlist
      };
    }
    const nextCidrs = new Set(entries.map((entry) => entry.cidr));
    const removed = current.ip_allowlist.filter(
      (entry) => !nextCidrs.has(entry.cidr)
    );
    if (removed.length > 0) {
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `This replaces the allowlist and removes ${removed.length} existing ${removed.length === 1 ? 'entry' : 'entries'} (${removed.map((entry) => entry.cidr).join(', ')}). Applications using them lose access. Continue?`
      );
      if (!confirmed) {
        return {
          action: 'allowlist-update',
          cancelled: true,
          changed: false,
          database_id: id,
          items: current.ip_allowlist
        };
      }
    }
    let items;
    try {
      items = await client.updateAllowlist(id, entries);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'allowlist');
    }
    return {
      action: 'allowlist-update',
      changed: true,
      database_id: id,
      items
    };
  }

  async parameterGroupAttach(
    databaseId: string,
    options: TirDatabaseParameterGroupAttachOptions
  ): Promise<TirDatabaseParameterGroupAttachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const parameterGroupId = normalizeParameterGroupId(
      options.parameterGroupId
    );
    const { client, parameterGroupClient } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (current.parameter_group_id === parameterGroupId) {
      return {
        action: 'parameter-group-attach',
        cancelled: false,
        database_id: id,
        done_ids: [],
        item: current,
        parameter_group_ids: []
      };
    }
    const group = await parameterGroupClient
      .getParameterGroup(parameterGroupId)
      .catch((error: unknown) => {
        throw explainParameterGroupError(error, parameterGroupId);
      });
    const expectedFamily = `${current.engine}-${current.engine_version}`;
    if (group.family !== expectedFamily) {
      throw usageError(
        `Parameter group ${parameterGroupId} is ${group.family}, not ${expectedFamily}.`,
        `Run \`${formatTirCommand('parameter-group list')}\` and choose one for this engine and version.`
      );
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    if (options.restart === true) {
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `This restarts every node of database ${id}. Open connections are dropped. Continue?`
      );
      if (!confirmed) {
        return {
          action: 'parameter-group-attach',
          cancelled: true,
          database_id: id,
          done_ids: [],
          item: current,
          parameter_group_ids: []
        };
      }
    }
    try {
      await client.attachParameterGroup(id, parameterGroupId);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'parameter-group');
    }
    const warnings =
      options.restart === true
        ? undefined
        : [
            `Some settings take effect only after \`${formatTirCommand(`database restart ${id}`)}\`.`
          ];
    const item = await afterWrite(parameterGroupId, async () => {
      if (options.restart === true) {
        await client.restartDatabase(id);
        if (timeoutMs !== undefined) {
          return this.waitForDatabase(client, id, timeoutMs, CREATE_POLL, {
            failCode: 'TIR_DATABASE_FAILED',
            isDone: isRunningOrDegraded,
            noun: 'Database'
          });
        }
      }
      return this.readItem(client, id);
    });
    return {
      action: 'parameter-group-attach',
      cancelled: false,
      database_id: id,
      done_ids: [parameterGroupId],
      item,
      parameter_group_ids: [parameterGroupId],
      ...(warnings === undefined ? {} : { warnings })
    };
  }

  async parameterGroupDetach(
    databaseId: string,
    options: TirDatabaseParameterGroupDetachOptions
  ): Promise<TirDatabaseParameterGroupDetachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (current.parameter_group_id === null) {
      return {
        action: 'parameter-group-detach',
        cancelled: false,
        database_id: id,
        done_ids: [],
        item: current,
        parameter_group_ids: []
      };
    }
    const parameterGroupId = current.parameter_group_id;
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    if (options.restart === true) {
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `This restarts every node of database ${id}. Open connections are dropped. Continue?`
      );
      if (!confirmed) {
        return {
          action: 'parameter-group-detach',
          cancelled: true,
          database_id: id,
          done_ids: [],
          item: current,
          parameter_group_ids: []
        };
      }
    }
    try {
      await client.detachParameterGroup(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'parameter-group');
    }
    const warnings =
      options.restart === true
        ? undefined
        : [
            `The database keeps its current settings until another group is attached. Some changes take effect only after \`${formatTirCommand(`database restart ${id}`)}\`.`
          ];
    const item = await afterWrite(parameterGroupId, async () => {
      if (options.restart === true) {
        await client.restartDatabase(id);
        if (timeoutMs !== undefined) {
          return this.waitForDatabase(client, id, timeoutMs, CREATE_POLL, {
            failCode: 'TIR_DATABASE_FAILED',
            isDone: isRunningOrDegraded,
            noun: 'Database'
          });
        }
      }
      return this.readItem(client, id);
    });
    return {
      action: 'parameter-group-detach',
      cancelled: false,
      database_id: id,
      done_ids: [parameterGroupId],
      item,
      parameter_group_ids: [],
      ...(warnings === undefined ? {} : { warnings })
    };
  }

  async extensionAdd(
    databaseId: string,
    options: TirDatabaseExtensionAddOptions
  ): Promise<TirDatabaseExtensionAddCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const names = (options.extension ?? []).map((name) => name.trim());
    if (names.length === 0 || names.some((name) => name === '')) {
      throw usageError(
        'Give at least one --extension.',
        'Pass --extension pg_trgm once or more.'
      );
    }
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const catalogue = await client.listExtensions(DEFAULT_ENGINE);
    const known = new Set(catalogue.extensions.map((entry) => entry.name));
    const unknown = names.filter((name) => !known.has(name));
    if (unknown.length > 0) {
      throw usageError(
        `Extension ${unknown.join(', ')} is not available for ${DEFAULT_ENGINE}.`,
        `Run \`${formatTirCommand('database extension list')}\` and pass a listed --extension.`
      );
    }
    let result;
    try {
      result = await client.addExtensions(id, names);
    } catch (error: unknown) {
      throw explainExtensionError(error, id);
    }
    const failed = result.failed ?? {};
    const installed = result.installed ?? [];
    if (Object.keys(failed).length > 0) {
      throw new CliError(`Some extensions were not installed.`, {
        code: 'TIR_DATABASE_EXTENSION_FAILED',
        details: [
          ...(installed.length > 0
            ? [`Installed: ${installed.join(', ')}`]
            : []),
          ...Object.entries(failed).map(
            ([name, reason]) => `${name}: ${reason}`
          )
        ],
        ...(installed.length > 0 ? { doneIds: [id] } : {}),
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` to see the installed set.`
      });
    }
    return {
      action: 'extension-add',
      already_installed: result.already_installed ?? [],
      database_id: id,
      extensions: names,
      failed,
      installed
    };
  }

  async vpcAttach(
    databaseId: string,
    options: TirDatabaseVpcAttachOptions
  ): Promise<TirDatabaseVpcAttachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const vpcId = normalizeVpcId(options.vpcId);
    const subnetId =
      options.subnetId === undefined
        ? undefined
        : normalizeSubnetId(options.subnetId);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (current.vpc_id === vpcId) {
      return {
        action: 'vpc-attach',
        cancelled: false,
        database_id: id,
        done_ids: [],
        item: current,
        private_ip: current.vpc_private_ip,
        vpc_ids: []
      };
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `This restarts every node of database ${id} and moves it to VPC ${vpcId}. Open connections are dropped. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'vpc-attach',
        cancelled: true,
        database_id: id,
        done_ids: [],
        item: current,
        private_ip: current.vpc_private_ip,
        vpc_ids: []
      };
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_VPC_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.attachVpc(id, {
        vpc_id: vpcId,
        ...(subnetId === undefined ? {} : { subnet_id: subnetId })
      });
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'vpc');
    }
    const item = await afterWrite(vpcId, () =>
      timeoutMs === undefined
        ? this.readItem(client, id)
        : this.waitForVpc(client, id, timeoutMs, 'attached')
    );
    return {
      action: 'vpc-attach',
      cancelled: false,
      database_id: id,
      done_ids: [vpcId],
      item,
      private_ip: item.vpc_private_ip,
      vpc_ids: [vpcId]
    };
  }

  async vpcDetach(
    databaseId: string,
    options: TirDatabaseVpcDetachOptions
  ): Promise<TirDatabaseVpcDetachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const vpcId = normalizeVpcId(options.vpcId);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (current.vpc_id === null) {
      return {
        action: 'vpc-detach',
        cancelled: false,
        database_id: id,
        done_ids: [],
        item: current,
        vpc_ids: []
      };
    }
    if (current.vpc_id !== vpcId) {
      throw new CliError(
        `Database ${id} is attached to VPC ${current.vpc_id}, not ${vpcId}.`,
        {
          code: 'TIR_DATABASE_VPC_INVALID',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` to confirm the attached VPC.`
        }
      );
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `This restarts every node of database ${id}. Open connections are dropped. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'vpc-detach',
        cancelled: true,
        database_id: id,
        done_ids: [],
        item: current,
        vpc_ids: []
      };
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_VPC_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.detachVpc(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'vpc');
    }
    const item = await afterWrite(vpcId, () =>
      timeoutMs === undefined
        ? this.readItem(client, id)
        : this.waitForVpc(client, id, timeoutMs, 'detached')
    );
    return {
      action: 'vpc-detach',
      cancelled: false,
      database_id: id,
      done_ids: [vpcId],
      item,
      vpc_ids: []
    };
  }

  // Snapshots and the schedule.

  async snapshotList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseSnapshotListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await this.createClient(options);
    await this.readItem(client, id);
    const items = (await client.listSnapshots(id)).map(toSnapshotItem);
    return { action: 'snapshot-list', database_id: id, items };
  }

  async snapshotCreate(
    databaseId: string,
    options: TirDatabaseSnapshotCreateOptions
  ): Promise<TirDatabaseSnapshotCreateCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const name = normalizeSnapshotName(options.name);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(
            options.waitTimeout ?? DATABASE_SNAPSHOT_WAIT_TIMEOUT
          )
        : undefined;
    let created;
    try {
      created = toSnapshotItem(await client.createSnapshot(id, name));
    } catch (error: unknown) {
      throw explainSnapshotError(error, id);
    }
    if (timeoutMs === undefined) {
      return {
        action: 'snapshot-create',
        database_id: id,
        items: [created],
        waited: false
      };
    }
    const snapshot = await afterWrite(created.id, () =>
      this.waitForSnapshot(client, id, created.id, timeoutMs)
    );
    return {
      action: 'snapshot-create',
      database_id: id,
      items: [snapshot],
      waited: true
    };
  }

  async snapshotDelete(
    databaseId: string,
    snapshotId: string,
    options: TirDatabaseSnapshotDeleteOptions
  ): Promise<TirDatabaseSnapshotDeleteCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const snapshot = normalizeSnapshotId(snapshotId);
    const { client } = await this.createClient(options);
    await this.readItem(client, id);
    const found = (await client.listSnapshots(id))
      .map(toSnapshotItem)
      .find((item) => item.id === snapshot);
    // Without a name to type (the snapshot is not listed), type its ID.
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete snapshot ${snapshot}${found === undefined ? '' : ` (${found.name})`}? This cannot be undone. Continue?`,
      found === undefined ? 'snapshot ID' : 'snapshot name',
      found === undefined ? String(snapshot) : found.name
    );
    if (!confirmed) {
      return {
        action: 'snapshot-delete',
        cancelled: true,
        database_id: id,
        snapshot_id: snapshot,
        waited: false
      };
    }
    try {
      await client.deleteSnapshot(id, snapshot);
    } catch (error: unknown) {
      throw explainSnapshotError(error, id);
    }
    return {
      action: 'snapshot-delete',
      cancelled: false,
      database_id: id,
      snapshot_id: snapshot,
      waited: false
    };
  }

  async snapshotRestore(
    databaseId: string,
    snapshotId: string,
    options: TirDatabaseSnapshotRestoreOptions
  ): Promise<TirDatabaseSnapshotRestoreCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const snapshot = normalizeSnapshotId(snapshotId);
    const name = normalizeDatabaseName(options.name);
    const { client } = await this.createClient(options);
    await this.readItem(client, id);
    const found = (await client.listSnapshots(id))
      .map(toSnapshotItem)
      .find((item) => item.id === snapshot);
    if (found === undefined) {
      throw snapshotNotFoundError(id, snapshot);
    }
    if (found.status !== 'completed') {
      throw new CliError(
        `Snapshot ${snapshot} is ${found.status}; only a completed snapshot can be restored.`,
        {
          code: 'TIR_DATABASE_SNAPSHOT_NOT_COMPLETED',
          exitCode: EXIT_CODES.general,
          suggestion: `Wait for it with \`${formatTirCommand(`database snapshot list ${id}`)}\`, then retry.`
        }
      );
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    let restored;
    try {
      restored = toDatabaseItem(
        await client.restoreSnapshot(id, snapshot, name)
      );
    } catch (error: unknown) {
      throw explainSnapshotError(error, id);
    }
    const item =
      timeoutMs === undefined
        ? restored
        : await afterWrite(restored.id, () =>
            this.waitForDatabase(client, restored.id, timeoutMs, CREATE_POLL, {
              failCode: 'TIR_DATABASE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            })
          );
    return {
      action: 'snapshot-restore',
      database_id: id,
      items: [item],
      snapshot_id: snapshot,
      waited: timeoutMs !== undefined,
      warnings: [
        `The restored database ${item.id} has no public endpoint until you add an allowlist with \`${formatTirCommand(`database allowlist update ${item.id} --cidr <cidr>`)}\`.`,
        RETAINED_RESTORE_WARNING.replace('<id>', String(item.id))
      ]
    };
  }

  async scheduleGet(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseScheduleGetCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await this.createClient(options);
    await this.readItem(client, id);
    let schedule;
    try {
      schedule = await client.getSchedule(id);
    } catch (error: unknown) {
      throw explainScheduleError(error, id);
    }
    return {
      action: 'snapshot-schedule-get',
      database_id: id,
      item: toScheduleItem(schedule)
    };
  }

  // eslint-disable-next-line complexity
  async scheduleUpdate(
    databaseId: string,
    options: TirDatabaseScheduleUpdateOptions
  ): Promise<TirDatabaseScheduleUpdateCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    if (
      options.disable !== true &&
      options.cron === undefined &&
      options.retention === undefined
    ) {
      throw usageError(
        'Give --cron, --retention or --disable.',
        'Pass a five-field --cron and/or --retention, or --disable to turn it off.'
      );
    }
    if (
      options.disable === true &&
      (options.cron !== undefined || options.retention !== undefined)
    ) {
      throw usageError(
        '--disable cannot be combined with --cron or --retention.',
        'Pass --disable alone to turn the schedule off, or --cron and/or --retention to change it.'
      );
    }
    const cron =
      options.cron === undefined ? undefined : normalizeCron(options.cron);
    const retention =
      options.retention === undefined
        ? undefined
        : normalizeRetention(options.retention);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status === 'terminating' || current.status === 'failed') {
      throw new CliError(
        `The snapshot schedule cannot change while database ${id} is ${current.status}.`,
        {
          code: 'TIR_DATABASE_WRONG_STATE',
          exitCode: EXIT_CODES.general,
          suggestion: `Wait for the database to settle, then retry.`
        }
      );
    }
    if (options.disable === true) {
      try {
        await client.deleteSchedule(id);
      } catch (error: unknown) {
        throw explainScheduleError(error, id);
      }
      return {
        action: 'snapshot-schedule-update',
        changed: true,
        database_id: id,
        enabled: false,
        item: null
      };
    }
    let currentSchedule;
    try {
      currentSchedule = toScheduleItem(await client.getSchedule(id));
    } catch (error: unknown) {
      throw explainScheduleError(error, id);
    }
    // Saving a schedule always turns it on, so a retention change alone
    // would quietly restart a schedule that was turned off.
    if (!currentSchedule.enabled && cron === undefined) {
      throw usageError(
        `The snapshot schedule of database ${id} is off.`,
        'Pass --cron to turn it on again, with --retention if needed.'
      );
    }
    if (
      retention !== undefined &&
      currentSchedule.retention_count !== null &&
      retention < currentSchedule.retention_count
    ) {
      const scheduled = (await client.listSnapshots(id))
        .map(toSnapshotItem)
        .filter((snapshot) => snapshot.type === 'scheduled');
      const older = scheduled.slice(retention);
      if (older.length > 0) {
        const confirmed = await confirmUnlessForced(
          this.dependencies,
          options.force,
          `${older.length} scheduled snapshots older than the newest ${retention} will be deleted on the next run. Continue?`
        );
        if (!confirmed) {
          return {
            action: 'snapshot-schedule-update',
            cancelled: true,
            changed: false,
            database_id: id,
            item: currentSchedule
          };
        }
      }
    }
    let schedule;
    try {
      schedule = await client.updateSchedule(id, {
        ...(cron === undefined
          ? {}
          : { cron_expression: cron, frequency: 'custom_cron' as const }),
        ...(retention === undefined ? {} : { retention_count: retention })
      });
    } catch (error: unknown) {
      throw explainScheduleError(error, id);
    }
    return {
      action: 'snapshot-schedule-update',
      changed: true,
      database_id: id,
      item: toScheduleItem(schedule)
    };
  }

  // Users.

  async userList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseUserListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    let users;
    try {
      users = await client.listUsers(id);
    } catch (error: unknown) {
      throw explainUserError(error, id);
    }
    const items = users
      .map(toUserItem)
      .filter((user): user is { username: string } => user !== null);
    return { action: 'user-list', database_id: id, items };
  }

  async userResetPassword(
    databaseId: string,
    username: string,
    options: TirDatabaseUserResetPasswordOptions
  ): Promise<TirDatabaseUserResetPasswordCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const login = username.trim();
    if (login === '') {
      throw usageError('Give a username.', 'Pass the login as <username>.');
    }
    if (
      login === 'postgres' ||
      login === 'replicator' ||
      login === 'e2emanaged' ||
      login.startsWith('pg_')
    ) {
      throw usageError(
        `"${login}" is a protected system role.`,
        'Choose a customer login from `database user list`.'
      );
    }
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const users = (await client.listUsers(id))
      .map(toUserItem)
      .filter((user): user is { username: string } => user !== null);
    if (!users.some((user) => user.username === login)) {
      throw new CliError(`"${login}" is not a login on database ${id}.`, {
        code: 'TIR_DATABASE_USER_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database user list ${id}`)}\` to see the logins.`
      });
    }
    const password = normalizeAdminPassword(
      await this.readSecret(
        options.passwordFile,
        '--password-file',
        `New password for ${login}: `
      )
    );
    try {
      await client.resetPassword(id, login, password);
    } catch (error: unknown) {
      throw explainUserError(error, id);
    }
    return {
      action: 'user-reset-password',
      database_id: id,
      username: login
    };
  }

  // Nodes and metrics.

  async nodeList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseNodeListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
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
    const { client } = await this.createClient(options);
    await this.readItem(client, id);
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

  // Alerts.

  async alertList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseAlertListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await this.createClient(options);
    await this.readItem(client, id);
    let alerts;
    try {
      alerts = await client.listAlerts(id);
    } catch (error: unknown) {
      throw explainAlertError(error, id);
    }
    return {
      action: 'alert-list',
      database_id: id,
      items: alerts.map(toAlertItem)
    };
  }

  async alertAttach(
    databaseId: string,
    options: TirDatabaseAlertAttachOptions
  ): Promise<TirDatabaseAlertAttachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const alertId = normalizeAlertId(options.alertId);
    const { client } = await this.createClient(options);
    const current = await this.readItem(client, id);
    if (
      current.status !== 'running' &&
      current.status !== 'degraded' &&
      current.status !== 'scaling'
    ) {
      throw notRunningError(id, current.status);
    }
    try {
      await client.attachAlert(id, alertId);
    } catch (error: unknown) {
      throw explainAlertError(error, id);
    }
    return {
      action: 'alert-attach',
      alert_ids: [alertId],
      cancelled: false,
      database_id: id,
      done_ids: [alertId]
    };
  }

  async alertDetach(
    databaseId: string,
    options: TirDatabaseAlertDetachOptions
  ): Promise<TirDatabaseAlertDetachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const alertId = normalizeAlertId(options.alertId);
    const { client } = await this.createClient(options);
    await this.readItem(client, id);
    const alerts = await client.listAlerts(id).catch((error: unknown) => {
      throw explainAlertError(error, id);
    });
    const attachment = alerts.find((alert) => alert.alert?.id === alertId);
    if (attachment === undefined) {
      throw new CliError(
        `Alert ${alertId} is not attached to database ${id}.`,
        {
          code: 'TIR_DATABASE_ALERT_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`database alert list ${id}`)}\`.`
        }
      );
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach alert ${alertId} from database ${id}? It stops notifying for this database. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'alert-detach',
        alert_ids: [alertId],
        cancelled: true,
        database_id: id,
        done_ids: []
      };
    }
    try {
      await client.detachAlert(id, attachment.id);
    } catch (error: unknown) {
      throw explainAlertError(error, id);
    }
    return {
      action: 'alert-detach',
      alert_ids: [alertId],
      cancelled: false,
      database_id: id,
      done_ids: [alertId]
    };
  }

  // Shared helpers.

  private async createClient(
    options: TirDatabaseContextOptions
  ): Promise<DatabaseContext> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      credentials,
      client: this.dependencies.createTirDatabaseClient(credentials),
      parameterGroupClient:
        this.dependencies.createTirParameterGroupClient(credentials),
      planClient: this.dependencies.createTirPlanClient(credentials),
      projectId: credentials.project_id ?? ''
    };
  }

  private async readItem(
    client: TirDatabaseClient,
    id: number
  ): Promise<TirDatabaseItem> {
    let api;
    try {
      api = await client.getDatabase(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'read');
    }
    const item = toDatabaseItem(api);
    item.extensions = api.extensions ?? [];
    if (
      item.status === 'creating' ||
      (item.status === 'failed' && item.endpoint === null)
    ) {
      try {
        item.provisioning = toProvisioning(await client.getProvisioning(id));
      } catch {
        // The launch timeline is best effort; the database facts are not.
      }
    }
    if (item.status === 'running') {
      try {
        const live = liveExtensions(await client.getConfiguration(id));
        if (live !== undefined) {
          item.extensions = live;
        }
      } catch {
        // A configuration hiccup must not fail a get.
      }
    }
    return item;
  }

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

  private async readSecret(
    file: string | undefined,
    flag: string,
    prompt: string
  ): Promise<string> {
    if (file !== undefined) {
      const text = await this.dependencies.readText(file, flag);
      return text.replace(/\r?\n$/u, '');
    }
    if (this.dependencies.isInteractive) {
      return await this.dependencies.promptSecret(prompt);
    }
    throw new CliError(`No password given.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass ${flag} <path|-> in a script, or run in a terminal to be asked.`
    });
  }

  private async waitForDatabase(
    client: TirDatabaseClient,
    id: number,
    timeoutMs: number,
    budget: { intervalMs: number; timeoutMs: number },
    options: { failCode: string; isDone: WaitDone; noun: string }
  ): Promise<TirDatabaseItem> {
    const result = await waitForStatus({
      describe: (item: TirDatabaseItem) => item.status,
      isDone: options.isDone,
      isFailed: (item) => item.status === 'failed' || item.status === 'error',
      label: `${options.noun} ${id}`,
      poll: {
        intervalMs: this.pollIntervalMs(budget.intervalMs),
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: () => this.readItem(client, id)
    });
    if (result === undefined) {
      throw tirWaitTimeoutError({
        id,
        noun: options.noun,
        product: 'database'
      });
    }
    if (result.failed) {
      throw new CliError(`Database ${id} is ${result.value.status}.`, {
        code: options.failCode,
        exitCode: EXIT_CODES.general,
        suggestion:
          options.failCode === 'TIR_DATABASE_FAILED'
            ? `The database still exists and is billed. Run \`${formatTirCommand(`database relaunch ${id}`)}\` or delete it.`
            : `The database still exists and is billed. Check it with \`${formatTirCommand(`database get ${id}`)}\`.`
      });
    }
    return result.value;
  }

  private async waitForVpc(
    client: TirDatabaseClient,
    id: number,
    timeoutMs: number,
    goal: 'attached' | 'detached'
  ): Promise<TirDatabaseItem> {
    const result = await waitForStatus({
      describe: (item: TirDatabaseItem) =>
        item.vpc === null ? 'detached' : item.vpc.status || 'attaching',
      isDone: (item) =>
        goal === 'detached'
          ? item.vpc === null
          : item.vpc?.status === 'attached' && item.vpc_private_ip !== null,
      isFailed: () => false,
      label: `Database ${id}`,
      poll: { intervalMs: this.pollIntervalMs(VPC_POLL.intervalMs), timeoutMs },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: () => this.readItem(client, id)
    });
    if (result === undefined) {
      throw tirWaitTimeoutError({
        id,
        noun: 'Database',
        product: 'database',
        note: `The VPC change may still be in progress; check \`${formatTirCommand(`database get ${id}`)}\`.`
      });
    }
    return result.value;
  }

  private async waitForSnapshot(
    client: TirDatabaseClient,
    id: number,
    snapshotId: number,
    timeoutMs: number
  ): Promise<ReturnType<typeof toSnapshotItem>> {
    const result = await waitForStatus({
      describe: (value: TirDatabaseSnapshot) => value.status,
      isDone: (value) => value.status === 'completed',
      isFailed: (value) => value.status === 'failed',
      label: `Snapshot ${snapshotId}`,
      poll: {
        intervalMs: this.pollIntervalMs(SNAPSHOT_POLL.intervalMs),
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => {
        const snapshot = (await client.listSnapshots(id))
          .map(toSnapshotItem)
          .find((item) => item.id === snapshotId);
        if (snapshot === undefined) {
          throw new CliError(
            `Snapshot ${snapshotId} is no longer in the list.`,
            {
              code: 'TIR_DATABASE_SNAPSHOT_NOT_FOUND',
              exitCode: EXIT_CODES.general,
              suggestion: `Run \`${formatTirCommand(`database snapshot list ${id}`)}\`.`
            }
          );
        }
        return snapshot;
      }
    });
    if (result === undefined) {
      throw new CliError(`Snapshot ${snapshotId} is still being created.`, {
        code: 'TIR_WAIT_TIMEOUT',
        exitCode: EXIT_CODES.general,
        suggestion: `Check \`${formatTirCommand(`database snapshot list ${id}`)}\`. Snapshots consume storage, which is billed.`
      });
    }
    if (result.failed) {
      throw new CliError(`Snapshot ${snapshotId} failed.`, {
        code: 'TIR_DATABASE_SNAPSHOT_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: `Retry the snapshot or run \`${formatTirCommand(`database activity list ${id}`)}\`.`
      });
    }
    return result.value;
  }

  private pollIntervalMs(fallback: number): number {
    return (
      this.dependencies.pollIntervalMs ?? readTestPollIntervalMs() ?? fallback
    );
  }
}

function withPollInterval(
  budget: { intervalMs: number; timeoutMs: number },
  intervalMs: number
): { intervalMs: number; timeoutMs: number } {
  return { intervalMs, timeoutMs: budget.timeoutMs };
}

function isRunningOrDegraded(item: TirDatabaseItem): boolean {
  return item.status === 'running' || item.status === 'degraded';
}

export function liveExtensions(configuration: {
  extensions?:
    string[] | { data?: { extensions?: string[] | null } | null } | null;
}): string[] | undefined {
  const value = configuration.extensions;
  if (Array.isArray(value)) {
    return value;
  }
  if (
    value !== null &&
    value !== undefined &&
    Array.isArray(value.data?.extensions)
  ) {
    return value.data.extensions;
  }
  return undefined;
}

function normalizeAlertId(value: string): number {
  return normalizePositiveId(value, 'Alert ID', '--alert-id');
}

function readTestPollIntervalMs(): number | undefined {
  const raw = process.env[POLL_INTERVAL_ENV_VAR];
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= MIN_TEST_POLL_INTERVAL_MS
    ? parsed
    : undefined;
}

function notRunningError(id: number, status: string): CliError {
  // A race after the pre-read answers 412 without naming the state; the
  // call sites that read a state pass it through.
  const known = status !== 'not running';
  return new CliError(
    known
      ? `Database ${id} must be running for this; it is ${status}.`
      : `Database ${id} must be running for this.`,
    {
      code: 'TIR_NOT_RUNNING',
      exitCode: EXIT_CODES.general,
      suggestion:
        status === 'stopped'
          ? `Start it with \`${formatTirCommand(`database start ${id} --wait`)}\`.`
          : `Check it with \`${formatTirCommand(`database get ${id}`)}\`; if it is stopped, start it with \`${formatTirCommand(`database start ${id} --wait`)}\`.`
    }
  );
}

function wrongStateError(id: number, action: string, status: string): CliError {
  return new CliError(
    `Database ${id} must be in the right state to ${action} (it is ${status}).`,
    {
      code: 'TIR_DATABASE_WRONG_STATE',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` and wait for it to settle.`
    }
  );
}

function snapshotNotFoundError(id: number, snapshotId: number): CliError {
  return new CliError(`Snapshot ${snapshotId} was not found.`, {
    code: 'TIR_DATABASE_SNAPSHOT_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirCommand(`database snapshot list ${id}`)}\`.`
  });
}

export function explainParameterGroupError(
  error: unknown,
  id: number
): unknown {
  if (error instanceof AppError && error.httpStatus === 404) {
    return new CliError(`Parameter group ${id} was not found.`, {
      cause: error,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion:
        `Run \`${formatTirCommand('parameter-group list')}\`. ` +
        'Groups are visible only to the user who created them.'
    });
  }
  return error;
}

export function explainAlertError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  if (error.httpStatus === 404) {
    return new CliError(`The alert was not found on database ${id}.`, {
      cause: error,
      code: 'TIR_DATABASE_ALERT_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database alert list ${id}`)}\`.`
    });
  }
  if (text.includes('already attached')) {
    return new CliError('That alert is already attached to this database.', {
      cause: error,
      code: 'TIR_DATABASE_ALERT_ALREADY_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database alert list ${id}`)}\`.`
    });
  }
  if (
    text.includes('invalid for this database') ||
    text.includes('alert is invalid')
  ) {
    return new CliError(
      'That alert is not a database alert for this project.',
      {
        cause: error,
        code: 'TIR_DATABASE_ALERT_INVALID',
        exitCode: EXIT_CODES.general,
        suggestion: `Create it with \`tir alert\` using --resource-type database, then attach it.`
      }
    );
  }
  if (text.includes('once the database is running')) {
    return new CliError(
      'Alerts can be attached once the database is running.',
      {
        cause: error,
        code: 'TIR_NOT_RUNNING',
        exitCode: EXIT_CODES.general,
        suggestion: `Start the database and wait for it to run.`
      }
    );
  }
  return new CliError(error.message, {
    apiErrors: error.apiErrors,
    cause: error,
    code: 'TIR_DATABASE_ALERT_FAILED',
    exitCode: EXIT_CODES.general,
    suggestion: 'Retry; if it persists, contact support.'
  });
}

export function explainExtensionError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  if (text.includes('already installed')) {
    return new CliError(
      'Those extensions are already installed on this database.',
      {
        cause: error,
        code: 'TIR_DATABASE_EXTENSION_ALREADY_INSTALLED',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` to see the installed set.`
      }
    );
  }
  if (text.includes('not available for')) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_EXTENSION_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('database extension list')}\`.`
    });
  }
  return error;
}

export function explainSnapshotError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  if (error.httpStatus === 404) {
    return new CliError('The snapshot was not found.', {
      cause: error,
      code: 'TIR_DATABASE_SNAPSHOT_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database snapshot list ${id}`)}\`.`
    });
  }
  if (text.includes('database with the same name')) {
    return new CliError('A database with that name already exists.', {
      cause: error,
      code: 'TIR_DATABASE_NAME_TAKEN',
      exitCode: EXIT_CODES.general,
      suggestion: 'Pick another --name.'
    });
  }
  if (text.includes('already exists')) {
    return new CliError('A snapshot with that name already exists.', {
      cause: error,
      code: 'TIR_DATABASE_SNAPSHOT_NAME_TAKEN',
      exitCode: EXIT_CODES.general,
      suggestion: 'Pick another --name.'
    });
  }
  if (
    text.includes('name must contain') ||
    text.includes('lowercase letters')
  ) {
    return new CliError('The snapshot name is not valid.', {
      cause: error,
      code: 'TIR_DATABASE_SNAPSHOT_NAME_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: 'Use lowercase letters, digits and hyphens.'
    });
  }
  if (error.httpStatus === 412 && text.includes('snapshot creation failed')) {
    return new CliError('The snapshot could not be created.', {
      cause: error,
      code: 'TIR_DATABASE_SNAPSHOT_FAILED',
      exitCode: EXIT_CODES.general,
      suggestion: `Retry, or run \`${formatTirCommand(`database activity list ${id}`)}\`.`
    });
  }
  return error;
}

export function explainScheduleError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || error.code === 'TIR_WRITE_UNCERTAIN') {
    return error;
  }
  if (error.httpStatus === 400) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_SCHEDULE_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: 'Fix the flag value and retry.'
    });
  }
  if (error.httpStatus === 412) {
    return new CliError(
      'Could not update the snapshot schedule right now; nothing was changed.',
      {
        cause: error,
        code: 'TIR_DATABASE_SCHEDULE_APPLY_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: 'Retry; nothing changed.'
      }
    );
  }
  void id;
  return error;
}

export function explainUserError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  if (text.includes('protected system role')) {
    return new CliError('That login is a protected system role.', {
      cause: error,
      code: 'TIR_DATABASE_USER_PROTECTED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database user list ${id}`)}\` and choose a customer login.`
    });
  }
  if (text.includes('password')) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_PASSWORD_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion:
        'Use a password of 12-64 characters with upper, lower, digit and symbol.'
    });
  }
  return error;
}

export function explainCreateError(error: unknown): unknown {
  // After a timeout or a server error the database may exist and be billed, so
  // its text must never turn it into "nothing was kept".
  if (!(error instanceof AppError) || error.code === 'TIR_WRITE_UNCERTAIN') {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  const fieldCodes: [RegExp, string, string][] = [
    [
      /same name already exists|already exists in the project/u,
      'TIR_DATABASE_NAME_TAKEN',
      'Pick another --name.'
    ],
    [
      /name should contain|database name/u,
      'TIR_DATABASE_NAME_INVALID',
      'Fix the name to 3-50 lowercase letters, digits and hyphens.'
    ],
    [
      /not an available version|versions\//u,
      'TIR_DATABASE_VERSION_NOT_AVAILABLE',
      `Run \`${formatTirCommand('database engine list')}\` and pass a listed --db-version.`
    ],
    [
      /sku_item_price/u,
      'TIR_DATABASE_PLAN_INVALID',
      `Run \`${formatTirCommand('database plan list')}\` and pass an hourly --plan-id.`
    ],
    [/disk size/u, 'TIR_DATABASE_DISK_NOT_ALLOWED', 'Use 30-2000 GB.'],
    [
      /vpc/u,
      'TIR_DATABASE_VPC_INVALID',
      `Run \`${formatTirCommand('vpc list')}\` and pass an Active VPC from this project.`
    ],
    [
      /parameter group/u,
      'TIR_DATABASE_PARAMETER_GROUP_INVALID',
      `Run \`${formatTirCommand('parameter-group list')}\` and pick a group for this engine and version.`
    ],
    [
      /allowlist|ipv4|cidr/u,
      'TIR_DATABASE_ALLOWLIST_INVALID',
      'Fix the --cidr values.'
    ],
    [
      /extension/u,
      'TIR_DATABASE_EXTENSION_INVALID',
      `Run \`${formatTirCommand('database extension list')}\`.`
    ],
    [
      /password/u,
      'TIR_DATABASE_PASSWORD_INVALID',
      'Use a password of 12-64 characters with upper, lower, digit and symbol.'
    ],
    [
      /username/u,
      'TIR_DATABASE_USERNAME_INVALID',
      'Use a lowercase username with letters, digits and underscores.'
    ]
  ];
  for (const [pattern, code, suggestion] of fieldCodes) {
    if (pattern.test(text)) {
      return new CliError(error.message, {
        apiErrors: error.apiErrors,
        cause: error,
        code,
        exitCode: EXIT_CODES.general,
        suggestion
      });
    }
  }
  if (text.includes('inventory temporarily unavailable')) {
    return new CliError('The plan is temporarily out of capacity.', {
      cause: error,
      code: 'TIR_NO_CAPACITY',
      exitCode: EXIT_CODES.general,
      suggestion: 'Try another plan or location later.'
    });
  }
  if (text.includes('insufficient credit')) {
    return new CliError(error.message, {
      cause: error,
      code: 'TIR_INSUFFICIENT_CREDIT',
      exitCode: EXIT_CODES.general,
      suggestion: 'Add credit in the console.'
    });
  }
  // Besides the sentence, the API sends an upper-case code such as
  // "CONFIG_SAVE_FAILED: ..." for a step of the create that failed.
  if (
    text.includes('creation failed') ||
    /\b[a-z]+(?:_[a-z]+)*_(?:create|save)_failed\b/u.test(text)
  ) {
    return new CliError(
      'The database could not be created; nothing was kept.',
      {
        cause: error,
        code: 'TIR_DATABASE_CREATE_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: 'Retry the create.'
      }
    );
  }
  return error;
}

// eslint-disable-next-line complexity
export function explainDatabaseError(
  error: unknown,
  id: number,
  kind:
    | 'activity'
    | 'allowlist'
    | 'connect'
    | 'delete'
    | 'metric'
    | 'node'
    | 'parameter-group'
    | 'read'
    | 'relaunch'
    | 'replica'
    | 'resize'
    | 'restart'
    | 'start'
    | 'stop'
    | 'vpc'
): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  // A VPC write answers 404 for a VPC or subnet it cannot find; the database
  // itself was already read.
  const vpcOrSubnetMissing =
    text.includes('vpc not found') || text.includes('subnet not found');
  if (error.httpStatus === 404 && !(kind === 'vpc' && vpcOrSubnetMissing)) {
    return new CliError(
      `Database ${id} was not found in this project and location.`,
      {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand('database list')}\`; check --project-id and --location.`
      }
    );
  }
  if (text.includes('not in running state')) {
    return notRunningError(id, 'not running');
  }
  if (text.includes('must be in') && text.includes('state to')) {
    return wrongStateError(id, kind, 'not running');
  }
  if (text.includes('already being deleted')) {
    return new CliError(`Database ${id} is already being deleted.`, {
      cause: error,
      code: 'TIR_DATABASE_DELETE_IN_PROGRESS',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\`; wait for it to disappear.`
    });
  }
  if (text.includes('deletion protection')) {
    return new CliError('Deletion protection is enabled for this database.', {
      cause: error,
      code: 'TIR_DATABASE_DELETION_PROTECTED',
      exitCode: EXIT_CODES.general,
      suggestion:
        'Deletion protection is not a console setting; contact support.'
    });
  }
  if (text.includes('deletion failed')) {
    return new CliError(`Database ${id} could not be deleted.`, {
      cause: error,
      code: 'TIR_DATABASE_DELETE_FAILED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` and retry the delete.`
    });
  }
  if (
    text.includes('replicas replicate over') ||
    text.includes('attach a vpc first')
  ) {
    return new CliError(
      'This database needs a VPC before it can have replicas.',
      {
        cause: error,
        code: 'TIR_DATABASE_VPC_REQUIRED',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database vpc attach ${id} --vpc-id <vpcId> --wait`)}\`, then retry.`
      }
    );
  }
  if (
    text.includes('cannot remove the last replica') ||
    text.includes('is not a read replica')
  ) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_REPLICA_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database node list ${id}`)}\` and pass a replica name.`
    });
  }
  if (text.includes("can't be reduced")) {
    return new CliError('Disk size and replicas can only grow.', {
      cause: error,
      code: 'TIR_DATABASE_DISK_NOT_ALLOWED',
      exitCode: EXIT_CODES.general,
      suggestion: 'Choose a larger --disk.'
    });
  }
  if (text.includes('already attached')) {
    return new CliError('That parameter group is already attached.', {
      cause: error,
      code: 'TIR_DATABASE_PARAMETER_GROUP_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\`.`
    });
  }
  if (
    vpcOrSubnetMissing ||
    text.includes('vpc must be active') ||
    text.includes('no vpc attached')
  ) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_VPC_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: text.includes('subnet not found')
        ? `Pass a --subnet-id from that VPC, or leave it out to use the VPC's default subnet.`
        : `Run \`tir vpc list\` and pass an Active VPC from this project.`
    });
  }
  if (text.includes('retry is only available')) {
    return new CliError('Relaunch is only available after a failed launch.', {
      cause: error,
      code: 'TIR_DATABASE_NOT_FAILED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\`.`
    });
  }
  if (text.includes('already installed')) {
    return explainExtensionError(error, id);
  }
  return error;
}
