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
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizePositiveIds,
  normalizeRequiredString
} from '../../core/normalize.js';
import { readTextInput } from '../../core/text-input.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatAddedCost,
  formatDeleteAtTermQuestion,
  formatHourlyRate,
  formatTirCommand,
  isOutcomeUnknown,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus,
  withDeleteAtTerm
} from '../api.js';
import type { TirPlanItem } from '../plan/index.js';
import type { TirDatasetClient } from '../dataset/index.js';
import type { TirModelClient } from '../model/index.js';
import {
  type TirReservedIpClient,
  type TirVpcIpApiItem
} from '../reserved-ip/index.js';
import { listTirPlans, type TirPlanClient } from '../plan/index.js';
import type { TirPrivateClusterClient } from '../private-cluster/index.js';
import {
  normalizeEndpointName,
  parseEnvFlags,
  parseEnvLines,
  prepareCreate,
  readDefaultedInteger,
  type TirEndpointCreateRuntime
} from './create.js';
import {
  buildContainerConfigBody,
  buildFullReplaceBody,
  buildPolicyBody,
  buildUpgradeBody,
  envEntries,
  type EnvChange,
  type UpdateOverride
} from './update.js';
import {
  assertCustomMetric,
  ASYNC_DATE_FILTERS,
  buildEndpointUrl,
  filterInferencePlans,
  isRunningStatus,
  ASYNC_WORKER_CHOICES,
  METRIC_INTERVALS,
  toRawStatus,
  toVisibleFrameworks,
  usage
} from './checks.js';
import type { TirEndpointClient } from './client.js';
import type {
  TirEndpointAccessLogGetCommandResult,
  TirEndpointAccessLogListCommandResult,
  TirEndpointAlertAttachOptions,
  TirEndpointAlertAttachment,
  TirEndpointAlertDetachOptions,
  TirEndpointAlertListCommandResult,
  TirEndpointApiItem,
  TirEndpointAsyncConfig,
  TirEndpointAsyncConfigCommandResult,
  TirEndpointAsyncRequestListCommandResult,
  TirEndpointAsyncRequestListOptions,
  TirEndpointAsyncUpdateCommandResult,
  TirEndpointAsyncUpdateOptions,
  TirEndpointAttachCommandResult,
  TirEndpointAutoscaleDisableOptions,
  TirEndpointAutoscaleUpdateOptions,
  TirEndpointBilling,
  TirEndpointCommitted,
  TirEndpointContextOptions,
  TirEndpointCreateCommandResult,
  TirEndpointCreateOptions,
  TirEndpointDeleteCommandResult,
  TirEndpointDeleteOptions,
  TirEndpointFrameworkListOptions,
  TirEndpointFrameworkListCommandResult,
  TirEndpointGetCommandResult,
  TirEndpointGetOptions,
  TirEndpointItem,
  TirEndpointListCommandResult,
  TirEndpointListOptions,
  TirEndpointLogLineResult,
  TirEndpointLogListOptions,
  TirEndpointMetricGetCommandResult,
  TirEndpointMetricListCommandResult,
  TirEndpointMetricOptions,
  TirEndpointMetricPoint,
  TirEndpointMetricValue,
  TirEndpointPlan,
  TirEndpointPlanListCommandResult,
  TirEndpointPlanListOptions,
  TirEndpointReplica,
  TirEndpointReplicaEvent,
  TirEndpointWorkerGetCommandResult,
  TirEndpointWorkerListCommandResult,
  TirEndpointWorkerRestartCommandResult,
  TirEndpointWorkerRestartOptions,
  TirEndpointSecurityGroup,
  TirEndpointSecurityGroupAttachOptions,
  TirEndpointSecurityGroupDetachOptions,
  TirEndpointSecurityGroupListCommandResult,
  TirEndpointStateCommandResult,
  TirEndpointStateOptions,
  TirEndpointUpdateOptions,
  TirEndpointUpgradeOptions,
  TirEndpointVpcAttachCommandResult,
  TirEndpointVpcAttachOptions,
  TirEndpointVpcDetachCommandResult,
  TirEndpointVpcDetachOptions,
  TirEndpointVpcIp
} from './types.js';

const ENDPOINT_POLL_INTERVAL_MS = 20_000;
const WAIT_TIMEOUTS = {
  create: '30m',
  restart: '10m',
  start: '20m',
  stop: '15m',
  update: '20m',
  upgrade: '30m'
} as const;

export interface TirEndpointServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirDatasetClient?(
    credentials: ResolvedTirCredentials
  ): TirDatasetClient | undefined;
  createTirEndpointClient(
    credentials: ResolvedTirCredentials
  ): TirEndpointClient;
  createTirModelClient?(
    credentials: ResolvedTirCredentials
  ): TirModelClient | undefined;
  createTirPlanClient(credentials: ResolvedTirCredentials): TirPlanClient;
  createTirPrivateClusterClient(
    credentials: ResolvedTirCredentials
  ): TirPrivateClusterClient;
  createTirReservedIpClient(
    credentials: ResolvedTirCredentials
  ): TirReservedIpClient;
  isInteractive: boolean;
  now?: () => Date;
  pollIntervalMs?: number;
  progress(line: string): void;
  prompt(message: string): Promise<string>;
  store: CredentialResolutionStore;
}

interface ReadEndpoint {
  client: TirEndpointClient;
  credentials: ResolvedTirCredentials;
  raw: TirEndpointApiItem;
}

export class TirEndpointService {
  constructor(private readonly dependencies: TirEndpointServiceDependencies) {}

  async frameworkList(
    options: TirEndpointFrameworkListOptions
  ): Promise<TirEndpointFrameworkListCommandResult> {
    const client = await this.plainClient(options);
    const rows = await client.listFrameworks();
    return { action: 'framework-list', items: toVisibleFrameworks(rows) };
  }

  async planList(
    options: TirEndpointPlanListOptions
  ): Promise<TirEndpointPlanListCommandResult> {
    const credentials = await this.credentials(options);
    const framework = normalizeRequiredString(
      options.framework,
      'Framework',
      '--framework'
    );
    const items = filterInferencePlans(
      await listTirPlans(
        this.dependencies.createTirPlanClient(credentials),
        { framework, service: 'inference_service' },
        'endpoint framework list'
      )
    );
    return { action: 'plan-list', items };
  }

  async list(
    options: TirEndpointListOptions
  ): Promise<TirEndpointListCommandResult> {
    const credentials = await this.credentials(options);
    const client = this.dependencies.createTirEndpointClient(credentials);
    const names = readFilter(options.name);
    const statuses = readFilter(options.status)?.map(toRawStatus);
    const frameworks = readFilter(options.framework);
    let orderBy: string | undefined;
    if (options.sort !== undefined) {
      const field = options.sort;
      const descending = options.order === 'desc';
      orderBy = descending ? `-${field}` : field;
    }

    const rows = await client.listEndpoints({
      ...(statuses === undefined ? {} : { status: statuses.join(',') }),
      ...(frameworks === undefined ? {} : { framework: frameworks.join(',') }),
      ...(orderBy === undefined ? {} : { orderBy })
    });
    const items = rows
      .filter(
        (row) =>
          names === undefined || names.some((name) => row.name.includes(name))
      )
      .map((row) => this.toItem(row, credentials, false));

    return { action: 'list', items };
  }

  async get(
    endpointId: string,
    options: TirEndpointGetOptions
  ): Promise<TirEndpointGetCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const item = this.toItem(
      read.raw,
      read.credentials,
      true,
      options.showEnv === true
    );
    item.security_groups = await this.readSecurityGroups(read.client, id);
    return { action: 'get', item };
  }

  async create(
    options: TirEndpointCreateOptions
  ): Promise<TirEndpointCreateCommandResult> {
    const prepared = await prepareCreate(
      this.runtime(),
      () => this.credentials(options),
      options
    );
    const { credentials } = prepared;
    // The backend saves an unknown model id as no model at all.
    if (typeof prepared.body.model_id === 'number') {
      await this.assertModel(credentials, prepared.body.model_id);
    }
    const client = this.dependencies.createTirEndpointClient(credentials);

    if (prepared.question !== undefined) {
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force === true,
        prepared.question
      );
      if (!confirmed) {
        return {
          action: 'create',
          ...(prepared.billing === undefined
            ? {}
            : { billing: prepared.billing }),
          cancelled: true,
          items: [],
          waited: false
        };
      }
    }

    let created: TirEndpointApiItem;
    try {
      created = await client.createEndpoint(prepared.body);
    } catch (error: unknown) {
      throw explainCreateError(error);
    }

    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout || WAIT_TIMEOUTS.create)
        : undefined;
    if (timeoutMs === undefined) {
      return {
        action: 'create',
        ...(prepared.billing === undefined
          ? {}
          : { billing: prepared.billing }),
        items: [this.toItem(created, credentials, true)],
        waited: false,
        ...(prepared.warnings.length === 0
          ? {}
          : { warnings: prepared.warnings })
      };
    }

    const ready = await afterWrite(created.id, () =>
      this.waitForEndpoint(
        client,
        created.id,
        credentials,
        timeoutMs,
        options.minWorkers === '0'
      )
    );
    return {
      action: 'create',
      ...(prepared.billing === undefined ? {} : { billing: prepared.billing }),
      items: [ready],
      waited: true,
      ...(prepared.warnings.length === 0 ? {} : { warnings: prepared.warnings })
    };
  }

  // eslint-disable-next-line eslint/complexity
  async update(
    endpointId: string,
    options: TirEndpointUpdateOptions
  ): Promise<TirEndpointStateCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const stopped = normalizedStatus(read.raw) === 'stopped';
    const env = await readEnvChange(read.raw, options);
    const override: UpdateOverride = {
      ...(options.name === undefined
        ? {}
        : { name: normalizeEndpointName(options.name) }),
      ...(options.publicImage === undefined
        ? {}
        : { image: options.publicImage }),
      ...(options.command === undefined ? {} : { command: options.command }),
      ...(options.args === undefined ? {} : { args: options.args }),
      ...(env === undefined ? {} : { env })
    };

    const customContainerChange =
      read.raw.framework === 'custom' &&
      (options.publicImage !== undefined ||
        options.command !== undefined ||
        options.args !== undefined ||
        override.env !== undefined);

    if (options.postCommitBehavior !== undefined) {
      if (
        options.name !== undefined ||
        options.publicImage !== undefined ||
        options.command !== undefined ||
        options.args !== undefined ||
        override.env !== undefined
      ) {
        throw usage(
          '--post-commit-behavior cannot be combined with another update flag.',
          'Run it on its own.'
        );
      }
      // The backend reads the endpoint's committed term without checking
      // that one exists.
      if (!isCommitted(read.raw)) {
        throw usage(
          '--post-commit-behavior is only for a committed endpoint.',
          'Use `e2ectl tir endpoint upgrade --billing-type committed` to start a committed term.'
        );
      }
      if (
        options.postCommitBehavior === 'delete' &&
        toCommitted(read.raw)?.renewal !== 'delete' &&
        !(await this.ask(
          formatDeleteAtTermQuestion(
            `Endpoint ${id}`,
            toCommitted(read.raw)?.end_up_to
          ),
          options.force
        ))
      ) {
        return this.declined('update', id, read.raw, read.credentials);
      }
      const hourlyPlanId =
        options.postCommitBehavior === 'hourly'
          ? await this.hourlyPlanFor(read.raw, read.credentials)
          : null;
      await read.client.endpointAction(
        id,
        buildPolicyBody(read.raw, options.postCommitBehavior, hourlyPlanId)
      );
      const item = await afterWrite(id, async () =>
        this.toItem(await read.client.getEndpoint(id), read.credentials, true)
      );
      return {
        action: 'update',
        changed: true,
        endpoint_id: id,
        item,
        waited: false,
        warnings: [
          'Saved the end-of-term policy; the endpoint was not restarted.'
        ]
      };
    }

    // The container-config write has no name field, so a rename would be
    // dropped silently.
    if (customContainerChange && options.name !== undefined) {
      throw usage(
        '--name cannot be combined with --public-image, --command, --args, --env or --remove-env on a custom endpoint.',
        'Rename it in a separate update.'
      );
    }
    assertNoForbiddenUpdate(read.raw, options);
    if (options.name !== undefined && options.name !== read.raw.name) {
      await this.assertNameFree(read.client, options.name, id);
    }

    const body = customContainerChange
      ? buildContainerConfigBody(read.raw, override)
      : buildFullReplaceBody(
          read.raw,
          stopped ? 'update' : 'patch',
          override,
          stopped
        );
    if (sameUpdateBody(read.raw, override, customContainerChange)) {
      return {
        action: 'update',
        changed: false,
        endpoint_id: id,
        item: this.toItem(read.raw, read.credentials, true),
        waited: false
      };
    }

    if (
      !stopped &&
      !(await this.ask(restartQuestion(override.env), options.force))
    ) {
      return this.declined('update', id, read.raw, read.credentials);
    }
    await read.client.endpointAction(
      id,
      body,
      customContainerChange
        ? `/serving/inference/${id}/update_container_config/`
        : undefined
    );
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout || WAIT_TIMEOUTS.update)
        : undefined;
    const item = await afterWrite(id, async () => {
      if (timeoutMs === undefined) {
        return this.toItem(
          await read.client.getEndpoint(id),
          read.credentials,
          true
        );
      }
      return await this.waitForEndpoint(
        read.client,
        id,
        read.credentials,
        timeoutMs,
        false,
        stopped ? 'stopped' : 'ready'
      );
    });
    return {
      action: 'update',
      changed: true,
      endpoint_id: id,
      item,
      waited: timeoutMs !== undefined
    };
  }

  // eslint-disable-next-line eslint/complexity
  async upgrade(
    endpointId: string,
    options: TirEndpointUpgradeOptions
  ): Promise<TirEndpointStateCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    if (isCommitted(read.raw)) {
      throw usage(
        'Committed endpoints keep their plan until the term ends.',
        'Use `e2ectl tir endpoint update --post-commit-behavior`, or delete it.'
      );
    }
    const stopped = normalizedStatus(read.raw) === 'stopped';
    const planId = normalizePositiveId(options.planId, 'Plan ID', '--plan-id');
    const plans = filterInferencePlans(
      await listTirPlans(
        this.dependencies.createTirPlanClient(read.credentials),
        {
          service: 'inference_service',
          framework: read.raw.framework ?? undefined
        },
        'endpoint framework list'
      )
    );
    const target = plans.find((plan) => plan.hourly?.plan_id === planId);
    if (target === undefined) {
      throw usage(
        `Plan ${planId} is not a CPU or GPU hourly plan for this endpoint.`,
        'Run `e2ectl tir endpoint plan list` and pass one of its hourly plan ids.'
      );
    }
    if (stopped && read.raw.sku_details?.specs?.series !== target.series) {
      throw usage(
        'It is stopped; a change across series starts it and begins billing.',
        'Start it first, or change the plan within the same series.'
      );
    }

    const committed = readUpgradeBilling(options, target, currentMin(read.raw));
    // A stopped endpoint runs no workers, and a committed plan needs one.
    if (stopped && committed !== undefined) {
      throw usage(
        'A stopped endpoint cannot move to a committed plan.',
        `Start it with \`e2ectl tir endpoint start ${id}\`, then upgrade.`
      );
    }
    if (
      (committed !== undefined &&
        !(await this.ask(committed.question, options.force))) ||
      !(await this.ask(
        upgradeQuestion(
          read.raw.name,
          committed === undefined
            ? formatHourlyRate(target.hourly?.price, target.currency, 'worker')
            : undefined,
          stopped
        ),
        options.force
      ))
    ) {
      return this.declined('upgrade', id, read.raw, read.credentials);
    }

    const body = buildUpgradeBody(
      read.raw,
      stopped ? 'update' : 'patch',
      planId,
      target.sku_id ?? undefined,
      stopped,
      committed?.choice
    );
    await read.client.endpointAction(id, body);
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout || WAIT_TIMEOUTS.upgrade)
        : undefined;
    const item = await afterWrite(id, async () => {
      if (timeoutMs === undefined) {
        return this.toItem(
          await read.client.getEndpoint(id),
          read.credentials,
          true
        );
      }
      return await this.waitForEndpoint(
        read.client,
        id,
        read.credentials,
        timeoutMs,
        false,
        // A stopped endpoint stays stopped after a plan change.
        stopped ? 'stopped' : 'ready'
      );
    });
    return {
      action: 'upgrade',
      ...(committed === undefined ? {} : { billing: committed.summary }),
      changed: true,
      endpoint_id: id,
      item,
      waited: timeoutMs !== undefined,
      ...(committed === undefined && target.hourly?.price != null
        ? {
            warnings: [
              `The new rate is ${formatHourlyRate(target.hourly.price, target.currency, 'worker')}.`
            ]
          }
        : {})
    };
  }

  async delete(
    endpointId: string,
    options: TirEndpointDeleteOptions
  ): Promise<TirEndpointDeleteCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const committed = isCommitted(read.raw);
    const vpcIps = (
      Array.isArray(read.raw.vpc_ips)
        ? (read.raw.vpc_ips as Record<string, unknown>[])
        : []
    )
      .map((row) => stringField(row.ip_address))
      .filter((ip) => ip !== '');
    const question = [
      `Delete model endpoint ${read.raw.name}? Its workers stop and its address is released.`,
      ...vpcIps.map((ip) => `Its VPC IP ${ip} is detached.`),
      ...(committed ? ['The committed charge is not refunded.'] : [])
    ].join(' ');
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      question,
      'endpoint name',
      read.raw.name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        committed,
        endpoint_id: id,
        waited: false
      };
    }
    try {
      await read.client.deleteEndpoint(id);
    } catch (error: unknown) {
      throw explainDeleteError(error, id);
    }
    return {
      action: 'delete',
      cancelled: false,
      committed,
      endpoint_id: id,
      waited: false
    };
  }

  async stop(
    endpointId: string,
    options: TirEndpointStateOptions
  ): Promise<TirEndpointStateCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const status = normalizedStatus(read.raw);
    if (isCommitted(read.raw)) {
      throw new CliError('Committed model endpoints cannot be stopped.', {
        code: 'TIR_ENDPOINT_COMMITTED',
        exitCode: EXIT_CODES.general,
        suggestion:
          'Delete it with `e2ectl tir endpoint delete <id>` to end it; there is no refund.'
      });
    }
    if (status === 'stopped' || status === 'terminating') {
      return this.noop('stop', id, read.raw, read.credentials);
    }
    return await this.runAction('stop', id, read, options, {
      body: { action: 'stop' },
      target: 'stopped'
    });
  }

  async start(
    endpointId: string,
    options: TirEndpointStateOptions
  ): Promise<TirEndpointStateCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const status = normalizedStatus(read.raw);
    if (status === 'stopped') {
      return await this.runAction('start', id, read, options, {
        body: { action: 'start' },
        target: 'ready'
      });
    }
    if (isRunningStatus(status)) {
      return this.noop('start', id, read.raw, read.credentials);
    }
    throw new CliError(
      `It is ${status}; it can be started only when stopped.`,
      {
        code: 'TIR_ENDPOINT_NOT_STOPPED',
        exitCode: EXIT_CODES.general,
        suggestion: `Wait for the endpoint to reach a state you can start from, then retry \`${formatTirCommand(`endpoint start ${id}`)}\`.`
      }
    );
  }

  async restart(
    endpointId: string,
    options: TirEndpointStateOptions
  ): Promise<TirEndpointStateCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const status = normalizedStatus(read.raw);
    if (status !== 'ready') {
      throw new CliError(
        `Model endpoint ${id} cannot be restarted while it is ${status}.`,
        {
          code: 'TIR_ENDPOINT_NOT_READY',
          exitCode: EXIT_CODES.general,
          suggestion: 'Wait for `ready`, then retry.'
        }
      );
    }
    if (
      !(await this.ask(
        `Restart model endpoint ${read.raw.name}? Its workers are replaced.`,
        options.force
      ))
    ) {
      return this.declined('restart', id, read.raw, read.credentials);
    }
    return await this.runAction('restart', id, read, options, {
      body: { action: 'restart' },
      target: 'ready'
    });
  }

  async autoscaleUpdate(
    endpointId: string,
    options: TirEndpointAutoscaleUpdateOptions
  ): Promise<TirEndpointStateCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    if (normalizedStatus(read.raw) === 'stopped') {
      throw new CliError(
        'Autoscaling cannot change while the endpoint is stopped.',
        {
          code: 'TIR_ENDPOINT_NOT_RUNNING',
          exitCode: EXIT_CODES.general,
          suggestion: 'Start the endpoint first.'
        }
      );
    }
    if (read.raw.framework === 'vllm_pd') {
      throw usage(
        'Autoscaling is not supported for this framework.',
        'Change it in the console.'
      );
    }
    const min = normalizeMinimumInteger(
      options.minWorkers,
      'Minimum workers',
      '--min-workers',
      0
    );
    const max = normalizeMinimumInteger(
      options.maxWorkers,
      'Maximum workers',
      '--max-workers',
      1
    );
    if (min > max) {
      throw usage(
        '--min-workers cannot be greater than --max-workers.',
        'Lower one.'
      );
    }
    const committed = numberOr(read.raw.committed_replicas) ?? 0;
    if (min < committed) {
      throw new CliError(
        `Cannot downscale below the committed worker count of ${committed}.`,
        {
          code: 'TIR_ENDPOINT_COMMITTED',
          exitCode: EXIT_CODES.general,
          suggestion: 'Keep --min-workers at or above the committed count.'
        }
      );
    }
    const metric = readAutoscaleMetric(options, min);
    assertCustomMetric(
      read.raw.framework ?? '',
      metric.customMetric,
      (read.raw.framework_auto_scale_metrics ?? []).map(
        (entry) => entry.metric_key
      )
    );
    const target = readTarget(options.threshold);
    const body = {
      action: 'update_auto_scale',
      auto_scale_policy: {
        initial_cooldown_period: readDefaultedInteger(
          options.initialCooldown,
          'Initial cooldown (seconds)',
          '--initial-cooldown',
          30,
          86_400,
          300
        ),
        is_hold_queue: metric.metric !== 'custom',
        max_replicas: max,
        min_replicas: min,
        rules: [
          {
            condition_type: 'limit',
            ...(metric.customMetric === undefined
              ? {}
              : { custom_metric_name: metric.customMetric }),
            metric: metric.metric,
            value: target
          }
        ],
        stability_period: readDefaultedInteger(
          options.stabilityPeriod,
          'Stability period (seconds)',
          '--stability-period',
          1,
          1800,
          60
        )
      }
    };
    const before = currentMin(read.raw);
    if (
      min > before &&
      !(await this.ask(
        `Raise the minimum workers of model endpoint ${read.raw.name} from ${before} to ${min}? ${await this.addedWorkers(read, min - before)} Continue?`,
        options.force
      ))
    ) {
      return this.declined('autoscale-update', id, read.raw, read.credentials);
    }
    await read.client.endpointAction(id, body);
    const item = await afterWrite(id, async () => {
      return this.toItem(
        await read.client.getEndpoint(id),
        read.credentials,
        true
      );
    });
    return {
      action: 'autoscale-update',
      auto_scale: { enabled: true, max, min },
      changed: true,
      endpoint_id: id,
      item,
      waited: false,
      warnings:
        min > before
          ? ['Raising the minimum reserves capacity and may add billing.']
          : []
    };
  }

  async autoscaleDisable(
    endpointId: string,
    options: TirEndpointAutoscaleDisableOptions
  ): Promise<TirEndpointStateCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const workers = normalizeMinimumInteger(
      options.workers,
      'Workers',
      '--workers',
      1
    );
    const added = workers - currentMin(read.raw);
    const cost = added > 0 ? ` ${await this.addedWorkers(read, added)}` : '';
    if (
      !(await this.ask(
        `Set model endpoint ${read.raw.name} to ${workers} worker${workers === 1 ? '' : 's'} and turn autoscaling off?${cost} Continue?`,
        options.force
      ))
    ) {
      return this.declined('autoscale-disable', id, read.raw, read.credentials);
    }
    await read.client.endpointAction(id, {
      action: 'disable_auto_scale',
      replicas: workers
    });
    const item = await afterWrite(id, async () => {
      return this.toItem(
        await read.client.getEndpoint(id),
        read.credentials,
        true
      );
    });
    return {
      action: 'autoscale-disable',
      auto_scale: { enabled: false, max: workers, min: workers },
      changed: true,
      endpoint_id: id,
      item,
      waited: false
    };
  }

  async logList(
    endpointId: string,
    options: TirEndpointLogListOptions
  ): Promise<TirEndpointLogLineResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const pod = normalizeRequiredString(
      options.workerName,
      'Worker name',
      '--worker-name'
    );
    if (options.lines !== undefined && options.seconds !== undefined) {
      throw usage('Pass --lines or --seconds, not both.', 'Drop one.');
    }
    const lines =
      options.lines === undefined && options.seconds === undefined
        ? 100
        : undefined;
    const query =
      options.seconds !== undefined
        ? {
            seconds: normalizeMinimumInteger(
              options.seconds,
              'Seconds',
              '--seconds',
              1
            )
          }
        : {
            lines:
              lines ??
              normalizeMinimumInteger(options.lines!, 'Lines', '--lines', 1)
          };
    return {
      action: 'log-list',
      containers: await read.client.getLogs(id, pod, query),
      endpoint_id: id,
      pod_name: pod
    };
  }

  async accessLogList(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointAccessLogListCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const rows = await read.client.listAccessLogFiles(id);
    return {
      action: 'access-log-list',
      endpoint_id: id,
      items: rows.map((name) => ({ name }))
    };
  }

  async accessLogGet(
    endpointId: string,
    options: { file: string } & TirEndpointContextOptions
  ): Promise<TirEndpointAccessLogGetCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const file = normalizeRequiredString(options.file, 'File name', '--file');
    return {
      action: 'access-log-get',
      endpoint_id: id,
      item: { file_name: file, lines: await read.client.getAccessLog(id, file) }
    };
  }

  async workerList(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointWorkerListCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const rows = await read.client.listReplicas(id);
    return {
      action: 'worker-list',
      endpoint_id: id,
      items: rows.map(toReplica)
    };
  }

  async workerGet(
    endpointId: string,
    workerName: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointWorkerGetCommandResult> {
    const id = assertEndpointId(endpointId);
    const pod = normalizeRequiredString(
      workerName,
      'Worker name',
      '<workerName>'
    );
    const read = await this.preRead(id, options);
    // The detail read returns only the worker's events; its status and
    // message come from the worker list, as the console shows them.
    const [rows, detail] = await Promise.all([
      read.client.listReplicas(id),
      read.client.getReplica(id, pod)
    ]);
    const row = rows.find((candidate) => toReplica(candidate).name === pod);
    if (row === undefined) {
      throw new CliError(`Model endpoint ${id} has no worker ${pod}.`, {
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`endpoint worker list ${id}`)}\` for its workers.`
      });
    }
    const status = row.status;
    return {
      action: 'worker-get',
      endpoint_id: id,
      item: {
        ...toReplica(row),
        events: toReplicaEvents(detail.pod_events),
        message:
          typeof status === 'object' && status !== null
            ? stringField((status as Record<string, unknown>).message) || null
            : null
      }
    };
  }

  async workerRestart(
    endpointId: string,
    workerName: string,
    options: TirEndpointWorkerRestartOptions
  ): Promise<TirEndpointWorkerRestartCommandResult> {
    const id = assertEndpointId(endpointId);
    const pod = normalizeRequiredString(
      workerName,
      'Worker name',
      '<workerName>'
    );
    // The project-scoped pre-read is mandatory, especially before this DELETE.
    const read = await this.preRead(id, options);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Restart worker ${pod}? A new worker takes its place.`
    );
    if (!confirmed) {
      return {
        action: 'worker-restart',
        cancelled: true,
        changed: false,
        endpoint_id: id,
        item: { pod_name: pod }
      };
    }
    await read.client.deleteReplica(id, pod);
    return {
      action: 'worker-restart',
      cancelled: false,
      changed: true,
      endpoint_id: id,
      item: { pod_name: pod }
    };
  }

  async metricList(
    endpointId: string,
    options: TirEndpointMetricOptions
  ): Promise<TirEndpointMetricListCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    assertMetricsAvailable(id, read.raw);
    const interval = assertInterval(options.interval);
    assertWorkerName(options.workerName, id);
    const data = await read.client.getMonitoring(id, options.section, {
      interval,
      ...(options.workerName === undefined
        ? {}
        : { replica: options.workerName })
    });
    // Summary cards are { metric: number }; a card that shares a chart's key
    // replaces that chart's last value.
    const values = new Map<string, number | null>();
    for (const [metric, series] of parseCharts(data)) {
      values.set(metric, lastValue(series));
    }
    for (const [metric, value] of objectEntries(data.cards)) {
      values.set(metric, numberOr(value) ?? null);
    }
    const items: TirEndpointMetricValue[] = [...values].map(
      ([metric, value]) => ({ label: null, metric, unit: null, value })
    );
    return {
      action: 'metric-list',
      endpoint_id: id,
      interval,
      items,
      section: options.section
    };
  }

  async metricGet(
    endpointId: string,
    options: TirEndpointMetricOptions
  ): Promise<TirEndpointMetricGetCommandResult> {
    const id = assertEndpointId(endpointId);
    const metric = normalizeRequiredString(
      options.metric ?? '',
      'Metric',
      '--metric'
    );
    const read = await this.preRead(id, options);
    assertMetricsAvailable(id, read.raw);
    const interval = assertInterval(options.interval);
    assertWorkerName(options.workerName, id);
    const data = await read.client.getMonitoring(id, options.section, {
      interval,
      ...(options.workerName === undefined
        ? {}
        : { replica: options.workerName })
    });
    const charts = parseCharts(data);
    const series = charts.get(metric);
    if (series === undefined) {
      throw usage(
        `Unknown metric "${metric}".`,
        `Run \`${formatTirCommand(`endpoint metric list ${id} --json`)}\` to see the metric keys.`
      );
    }
    return {
      action: 'metric-get',
      endpoint_id: id,
      interval,
      items: series.points.map((entry) => ({
        node: entry.node,
        points: entry.points
      })),
      metric,
      unit: series.unit ?? null
    };
  }

  async alertList(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointAlertListCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    const rows = await read.client.listAlertAttachments(id);
    return {
      action: 'alert-list',
      endpoint_id: id,
      items: rows.map(toAlertAttachment)
    };
  }

  async alertAttach(
    endpointId: string,
    options: TirEndpointAlertAttachOptions
  ): Promise<TirEndpointAttachCommandResult> {
    const id = assertEndpointId(endpointId);
    const ids = normalizePositiveIds(options.alertId, 'Alert ID', '--alert-id');
    const read = await this.preRead(id, options);
    if (normalizedStatus(read.raw) !== 'ready') {
      throw new CliError(
        `Model endpoint ${id} is ${normalizedStatus(read.raw)}; an alert can be attached only when it is ready.`,
        {
          code: 'TIR_ENDPOINT_NOT_RUNNING',
          exitCode: EXIT_CODES.general,
          suggestion: 'Wait for `ready`, then retry.'
        }
      );
    }
    return await this.loopAttach('alert-attach', id, ids, (alertId) =>
      read.client.attachAlert(id, alertId)
    );
  }

  async alertDetach(
    endpointId: string,
    options: TirEndpointAlertDetachOptions
  ): Promise<TirEndpointAttachCommandResult> {
    const id = assertEndpointId(endpointId);
    const ids = normalizePositiveIds(options.alertId, 'Alert ID', '--alert-id');
    const read = await this.preRead(id, options);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach ${ids.length} alert${ids.length === 1 ? '' : 's'} from ${read.raw.name}?`
    );
    if (!confirmed) {
      return {
        action: 'alert-detach',
        alert_ids: ids,
        cancelled: true,
        done_ids: [],
        endpoint_id: id
      };
    }
    const attachments = (await read.client.listAlertAttachments(id)).map(
      toAlertAttachment
    );
    const found = ids.map((alertId) => {
      const attachment = attachments.find((row) => row.alert_id === alertId);
      if (attachment === undefined) {
        throw new CliError(
          `Alert ${alertId} is not attached to endpoint ${id}.`,
          {
            code: 'TIR_ENDPOINT_ALERT_NOT_ATTACHED',
            doneIds: [],
            exitCode: EXIT_CODES.general,
            suggestion: `Run \`${formatTirCommand(`endpoint alert list ${id}`)}\`.`
          }
        );
      }
      return attachment;
    });
    const done: number[] = [];
    for (const attachment of found) {
      try {
        await read.client.detachAlert(id, attachment.attachment_id);
      } catch (error: unknown) {
        throw attachFailure('alert-detach', id, ids, done, error);
      }
      done.push(attachment.alert_id);
    }
    return {
      action: 'alert-detach',
      alert_ids: ids,
      cancelled: false,
      done_ids: done,
      endpoint_id: id
    };
  }

  async securityGroupList(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointSecurityGroupListCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    return {
      action: 'security-group-list',
      endpoint_id: id,
      items: await this.readSecurityGroups(read.client, id)
    };
  }

  async securityGroupAttach(
    endpointId: string,
    options: TirEndpointSecurityGroupAttachOptions
  ): Promise<TirEndpointAttachCommandResult> {
    const id = assertEndpointId(endpointId);
    const ids = normalizePositiveIds(
      options.securityGroupId,
      'Security group ID',
      '--security-group-id'
    );
    const read = await this.preRead(id, options);
    return await this.loopAttach('security-group-attach', id, ids, (groupId) =>
      read.client.attachSecurityGroup(id, groupId)
    );
  }

  async securityGroupDetach(
    endpointId: string,
    options: TirEndpointSecurityGroupDetachOptions
  ): Promise<TirEndpointAttachCommandResult> {
    const id = assertEndpointId(endpointId);
    const ids = normalizePositiveIds(
      options.securityGroupId,
      'Security group ID',
      '--security-group-id'
    );
    const read = await this.preRead(id, options);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach ${ids.length} security group${ids.length === 1 ? '' : 's'} from ${read.raw.name}?`
    );
    if (!confirmed) {
      return {
        action: 'security-group-detach',
        cancelled: true,
        done_ids: [],
        endpoint_id: id,
        security_group_ids: ids
      };
    }
    const done: number[] = [];
    for (const groupId of ids) {
      try {
        await read.client.detachSecurityGroup(id, groupId);
      } catch (error: unknown) {
        throw attachFailure('security-group-detach', id, ids, done, error);
      }
      done.push(groupId);
    }
    return {
      action: 'security-group-detach',
      cancelled: false,
      done_ids: done,
      endpoint_id: id,
      security_group_ids: ids
    };
  }

  async vpcAttach(
    endpointId: string,
    options: TirEndpointVpcAttachOptions
  ): Promise<TirEndpointVpcAttachCommandResult> {
    const id = assertEndpointId(endpointId);
    const vpcIpId = normalizePositiveId(
      options.vpcIpId,
      'VPC IP ID',
      '--vpc-ip-id'
    );
    const read = await this.preRead(id, options);
    const attached = readVpcIps(read.raw);
    const existing = attached.find((row) => row.id === vpcIpId);
    if (existing !== undefined) {
      return {
        action: 'vpc-ip-attach',
        connection_status: existing.connection_status,
        done_ids: [vpcIpId],
        endpoint_id: id,
        vpc_ip_ids: [vpcIpId]
      };
    }
    if (attached.length > 0) {
      throw new CliError(
        `Model endpoint ${id} already has a VPC IP attached.`,
        {
          code: 'TIR_ENDPOINT_VPC_ALREADY_ATTACHED',
          exitCode: EXIT_CODES.general,
          suggestion: `Detach VPC IP ${attached[0]!.id} first with \`${formatTirCommand(`endpoint vpc-ip detach ${id} --vpc-ip-id ${attached[0]!.id}`)}\`.`
        }
      );
    }
    // The console asks for a security group before connecting a VPC.
    if ((await read.client.listSecurityGroups(id)).length === 0) {
      throw new CliError(
        `Attach a security group before adding a VPC IP to endpoint ${id}.`,
        {
          code: 'TIR_ENDPOINT_VPC_SECURITY_GROUP',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`endpoint security-group attach ${id} --security-group-id <id>`)}\`, then retry.`
        }
      );
    }
    const vpcIps = await this.reservedIps(read.credentials);
    const target = vpcIps.find((row) => row.id === vpcIpId);
    if (target === undefined) {
      throw new CliError(
        `VPC IP ${vpcIpId} was not found in this project and location.`,
        {
          code: 'TIR_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion:
            vpcIps.length === 0
              ? `Reserve one with \`${formatTirCommand('vpc-ip create')}\`, then run this again with its id.`
              : `VPC IPs here: ${vpcIps.map((row) => `${row.id} (${row.ip_address ?? '-'}, ${row.status})`).join(', ')}.`
        }
      );
    }
    try {
      await read.client.attachVpcIp(id, vpcIpId);
    } catch (error: unknown) {
      throw explainVpcAttachError(error, id, vpcIpId);
    }
    const status = await afterWrite(vpcIpId, async () => {
      const rows = await this.reservedIps(read.credentials);
      const row = rows.find((candidate) => candidate.id === vpcIpId);
      return toTirStatus(row?.connection_status ?? '') || null;
    });
    return {
      action: 'vpc-ip-attach',
      connection_status: status,
      done_ids: [vpcIpId],
      endpoint_id: id,
      vpc_ip_ids: [vpcIpId]
    };
  }

  async vpcDetach(
    endpointId: string,
    options: TirEndpointVpcDetachOptions
  ): Promise<TirEndpointVpcDetachCommandResult> {
    const id = assertEndpointId(endpointId);
    const vpcIpId = normalizePositiveId(
      options.vpcIpId,
      'VPC IP ID',
      '--vpc-ip-id'
    );
    const read = await this.preRead(id, options);
    const address = readVpcIps(read.raw).find((row) => row.id === vpcIpId);
    if (address === undefined) {
      throw new CliError(
        `VPC IP ${vpcIpId} is not attached to endpoint ${id}.`,
        {
          code: 'TIR_ENDPOINT_VPC_IP_NOT_ATTACHED',
          exitCode: EXIT_CODES.general,
          suggestion: `Check \`${formatTirCommand(`endpoint get ${id}`)}\`.`
        }
      );
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach VPC IP ${vpcIpId} (${address.ip_address ?? '-'}) from ${read.raw.name}? The endpoint loses its VPC connection; the IP stays reserved.`
    );
    if (!confirmed) {
      return {
        action: 'vpc-ip-detach',
        cancelled: true,
        changed: false,
        done_ids: [],
        endpoint_id: id,
        vpc_ip_ids: [vpcIpId]
      };
    }
    try {
      await read.client.detachVpcIp(id, vpcIpId);
    } catch (error: unknown) {
      throw explainVpcDetachError(error, id, vpcIpId);
    }
    return {
      action: 'vpc-ip-detach',
      cancelled: false,
      changed: true,
      done_ids: [vpcIpId],
      endpoint_id: id,
      vpc_ip_ids: [vpcIpId]
    };
  }

  async asyncGet(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointAsyncConfigCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await this.preRead(id, options);
    return {
      action: 'async-get',
      endpoint_id: id,
      item: toAsyncConfig(await read.client.getAsyncConfig(id))
    };
  }

  async asyncUpdate(
    endpointId: string,
    options: TirEndpointAsyncUpdateOptions
  ): Promise<TirEndpointAsyncUpdateCommandResult> {
    const id = assertEndpointId(endpointId);
    const flags = readAsyncFlags(options);
    const read = await this.preRead(id, options);
    // The API replaces every async setting on each update, so what was not
    // passed is sent back as it is now, as the console's form does. A disable
    // clears them all, so it needs no read.
    const settings = flags.enabled
      ? keepAsyncSettings(flags, await read.client.getAsyncConfig(id))
      : flags;
    if (flags.datasetId !== undefined) {
      await this.assertDataset(read.credentials, flags.datasetId);
    }
    try {
      await read.client.endpointAction(id, {
        action: 'update_async_configuration',
        async_concurrent_workers: settings.workers,
        async_dataset_id: settings.datasetId ?? null,
        async_destination_type: 'dataset',
        async_enabled: settings.enabled,
        async_target_routes: settings.queues ?? [],
        framework: read.raw.framework
      });
    } catch (error: unknown) {
      throw explainMissingQueue(error, settings);
    }
    const item = await afterWrite(id, async () =>
      toAsyncConfig(await read.client.getAsyncConfig(id))
    );
    return {
      action: 'async-update',
      changed: true,
      endpoint_id: id,
      item,
      warnings: ['Request status history is cleared.']
    };
  }

  async asyncRequestList(
    endpointId: string,
    options: TirEndpointAsyncRequestListOptions
  ): Promise<TirEndpointAsyncRequestListCommandResult> {
    const id = assertEndpointId(endpointId);
    const limit = normalizeMinimumInteger(options.limit, 'Limit', '--limit', 0);
    const read = await this.preRead(id, options);
    const filter = ASYNC_DATE_FILTERS[options.interval] ?? 'last_hour';
    const query: Record<string, string> = { date_filter: filter };
    if (options.requestId !== undefined && options.requestId.trim() !== '') {
      query.request_id = options.requestId.trim();
    }
    if (options.interval === '30d') {
      const today = this.dependencies.now?.() ?? new Date();
      const start = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
      query.start_date = formatDdMmYyyy(start);
      query.end_date = formatDdMmYyyy(today);
    }
    const { rows } = await read.client.listAsyncStatus(
      id,
      query,
      limit === 0 ? undefined : limit
    );
    const truncated = limit !== 0 && rows.length > limit;
    return {
      action: 'async-request-list',
      endpoint_id: id,
      items: limit === 0 ? rows : rows.slice(0, limit),
      limit,
      truncated
    };
  }

  // Exported for tir load-balancer: resolves an endpoint to the target it
  // sends. Refuses unless the endpoint is ready.
  private runtime(): TirEndpointCreateRuntime {
    // prepareCreate only needs the client factories; the dependency interface
    // carries them, so the command wiring is checked by the type, not a cast.
    return this.dependencies;
  }

  private async plainClient(
    options: TirEndpointContextOptions
  ): Promise<TirEndpointClient> {
    return this.dependencies.createTirEndpointClient(
      await this.credentials(options)
    );
  }

  private async credentials(
    options: TirEndpointContextOptions
  ): Promise<ResolvedTirCredentials> {
    return await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
  }

  private async preRead(
    id: number,
    options: TirEndpointContextOptions
  ): Promise<ReadEndpoint> {
    return await this.preReadWith(id, await this.credentials(options));
  }

  private async preReadWith(
    id: number,
    credentials: ResolvedTirCredentials
  ): Promise<ReadEndpoint> {
    const client = this.dependencies.createTirEndpointClient(credentials);
    let raw: TirEndpointApiItem;
    try {
      raw = await client.getEndpoint(id);
    } catch (error: unknown) {
      throw explainReadError(error, id);
    }
    return { client, credentials, raw };
  }

  private async runAction(
    action: 'restart' | 'start' | 'stop',
    id: number,
    read: ReadEndpoint,
    options: TirEndpointStateOptions,
    input: { body: Record<string, unknown>; target: 'ready' | 'stopped' }
  ): Promise<TirEndpointStateCommandResult> {
    const idleWhenZero = action === 'start';
    await read.client.endpointAction(id, input.body);
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout || WAIT_TIMEOUTS[action])
        : undefined;
    const item = await afterWrite(id, async () => {
      if (timeoutMs === undefined) {
        return this.toItem(
          await read.client.getEndpoint(id),
          read.credentials,
          true
        );
      }
      return await this.waitForEndpoint(
        read.client,
        id,
        read.credentials,
        timeoutMs,
        idleWhenZero,
        input.target
      );
    });
    return {
      action,
      changed: true,
      endpoint_id: id,
      item,
      waited: timeoutMs !== undefined,
      ...(action === 'start'
        ? { warnings: ['Workers resume and billing restarts.'] }
        : {})
    };
  }

  private noop(
    action: 'start' | 'stop',
    id: number,
    raw: TirEndpointApiItem,
    credentials: ResolvedTirCredentials
  ): TirEndpointStateCommandResult {
    return {
      action,
      changed: false,
      endpoint_id: id,
      item: this.toItem(raw, credentials, true),
      waited: false
    };
  }

  private async loopAttach(
    action: 'alert-attach' | 'security-group-attach',
    id: number,
    ids: number[],
    send: (id: number) => Promise<unknown>
  ): Promise<TirEndpointAttachCommandResult> {
    const done: number[] = [];
    for (const item of ids) {
      try {
        await send(item);
        done.push(item);
      } catch (error: unknown) {
        throw attachFailure(action, id, ids, done, error);
      }
    }
    return action === 'alert-attach'
      ? {
          action,
          alert_ids: ids,
          cancelled: false,
          done_ids: done,
          endpoint_id: id
        }
      : {
          action,
          cancelled: false,
          done_ids: done,
          endpoint_id: id,
          security_group_ids: ids
        };
  }

  private async readSecurityGroups(
    client: TirEndpointClient,
    id: number
  ): Promise<TirEndpointSecurityGroup[]> {
    const rows = await client.listSecurityGroups(id);
    return rows.map((row) => ({
      id: numberOr(row.id) ?? 0,
      name: typeof row.name === 'string' ? row.name : null
    }));
  }

  private async reservedIps(
    credentials: ResolvedTirCredentials
  ): Promise<TirVpcIpApiItem[]> {
    return await this.dependencies
      .createTirReservedIpClient(credentials)
      .listVpcIps();
  }

  private async assertDataset(
    credentials: ResolvedTirCredentials,
    id: number
  ): Promise<void> {
    const client = this.dependencies.createTirDatasetClient?.(credentials);
    if (client === undefined) {
      return;
    }
    const datasets = await client.listDatasets();
    if (!datasets.some((dataset) => dataset.id === id)) {
      throw usage(
        `Dataset ${id} is not in this project and location.`,
        `Run \`${formatTirCommand('dataset list')}\`.`
      );
    }
  }

  private async assertModel(
    credentials: ResolvedTirCredentials,
    id: number
  ): Promise<void> {
    const client = this.dependencies.createTirModelClient?.(credentials);
    if (client === undefined) {
      return;
    }
    const models = await client.listModels();
    if (!models.some((model) => model.id === id)) {
      throw usage(
        `Model repository ${id} is not in this project and location.`,
        `Run \`${formatTirCommand('model list')}\`.`
      );
    }
  }

  private async assertNameFree(
    client: TirEndpointClient,
    name: string,
    id: number
  ): Promise<void> {
    const rows = await client.listEndpoints({});
    if (rows.some((row) => row.id !== id && row.name === name)) {
      throw new CliError(
        `A model endpoint named "${name}" already exists here.`,
        {
          code: 'TIR_ENDPOINT_NAME_TAKEN',
          exitCode: EXIT_CODES.general,
          suggestion:
            'Pick another --name. Endpoint names are unique per region.'
        }
      );
    }
  }

  // What added workers cost. Workers above the committed count are billed by
  // the hour, so a committed endpoint takes the rate of its hourly plan.
  private async addedWorkers(
    read: { credentials: ResolvedTirCredentials; raw: TirEndpointApiItem },
    added: number
  ): Promise<string> {
    const plan = isCommitted(read.raw)
      ? await this.ownPlan(read.raw, read.credentials)
      : undefined;
    const own = toPlan(read.raw);
    return formatAddedCost({
      added,
      currency: plan?.currency ?? own.currency,
      price: isCommitted(read.raw) ? plan?.hourly?.price : own.price_per_hour,
      unit: 'worker',
      upTo: true
    });
  }

  private async ownPlan(
    raw: TirEndpointApiItem,
    credentials: ResolvedTirCredentials
  ): Promise<TirPlanItem | undefined> {
    const skuId = raw.sku_details?.specs?.sku_id;
    const plans = await listTirPlans(
      this.dependencies.createTirPlanClient(credentials),
      { framework: raw.framework ?? undefined, service: 'inference_service' },
      'endpoint framework list'
    );
    return typeof skuId === 'number'
      ? plans.find((plan) => plan.sku_id === skuId)
      : undefined;
  }

  // The hourly plan of the endpoint's own SKU, which the backend requires
  // for a term that ends on hourly billing.
  private async hourlyPlanFor(
    raw: TirEndpointApiItem,
    credentials: ResolvedTirCredentials
  ): Promise<number> {
    const hourly = (await this.ownPlan(raw, credentials))?.hourly;
    if (hourly === undefined || hourly === null) {
      throw usage(
        "This endpoint's plan has no hourly plan to continue on.",
        'Use --post-commit-behavior auto-renew or delete.'
      );
    }
    return hourly.plan_id;
  }

  private async ask(question: string, force?: boolean): Promise<boolean> {
    return await confirmUnlessForced(this.dependencies, force, question);
  }

  // A declined question sends nothing and reports the endpoint as it is.
  private declined(
    action:
      | 'autoscale-disable'
      | 'autoscale-update'
      | 'restart'
      | 'update'
      | 'upgrade',
    id: number,
    raw: TirEndpointApiItem,
    credentials: ResolvedTirCredentials
  ): TirEndpointStateCommandResult {
    return {
      action,
      cancelled: true,
      changed: false,
      endpoint_id: id,
      item: this.toItem(raw, credentials, true),
      waited: false
    };
  }

  private async waitForEndpoint(
    client: TirEndpointClient,
    id: number,
    credentials: ResolvedTirCredentials,
    timeoutMs: number,
    idleWhenZero: boolean,
    target: 'ready' | 'stopped' = 'ready'
  ): Promise<TirEndpointItem> {
    const result = await waitForStatus<TirEndpointItem>({
      describe: (item) => item.status ?? 'unknown',
      isDone: (item) =>
        target === 'stopped'
          ? item.status === 'stopped'
          : // Older endpoints report running instead of ready.
            item.status === 'ready' ||
            item.status === 'running' ||
            (idleWhenZero && item.status === 'idle'),
      // E2E works out error again on every worker change, and a worker that
      // restarts turns the endpoint back to deploying, so error is not final:
      // only the timeout ends the wait.
      isFailed: (item) =>
        item.status === 'failed' || item.status === 'unavailable',
      label: `Model endpoint ${id}`,
      poll: {
        intervalMs: this.pollInterval(),
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () =>
        this.toItem(await client.getEndpoint(id), credentials, true)
    });
    if (result === undefined) {
      throw tirWaitTimeoutError({
        id,
        noun: 'Model endpoint',
        note: `A large model can take many minutes to download and load; \`endpoint get\` shows its status. A worker that keeps stopping turns the endpoint to error and back to deploying: \`${formatTirCommand(`endpoint log list ${id} --worker-name <worker>`)}\` shows why.`,
        product: 'endpoint'
      });
    }
    if (result.failed) {
      throw new CliError(
        `Model endpoint ${id} failed (status ${result.value.status ?? 'unknown'}).`,
        {
          code: 'TIR_ENDPOINT_FAILED',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`endpoint log list ${id} --worker-name <worker>`)}\` to see why.`
        }
      );
    }
    return result.value;
  }

  private pollInterval(): number {
    const override = process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
    if (override !== undefined) {
      const parsed = Number(override);
      if (Number.isFinite(parsed) && parsed >= 1000) {
        return parsed;
      }
    }
    return this.dependencies.pollIntervalMs ?? ENDPOINT_POLL_INTERVAL_MS;
  }

  // eslint-disable-next-line eslint/complexity
  private toItem(
    raw: TirEndpointApiItem,
    credentials: ResolvedTirCredentials,
    detail: boolean,
    showEnv = false
  ): TirEndpointItem {
    const plan = toPlan(raw);
    const replicas = {
      committed: numberOr(raw.committed_replicas) ?? 0,
      desired:
        numberOr(raw.current_replica_state?.total_replicas) ??
        numberOr(raw.replica) ??
        0,
      running: numberOr(raw.current_replica_state?.running_replicas) ?? 0
    };
    const auto = raw.auto_scale_policy;
    // A private-cluster or internal-service endpoint has no public address.
    const url =
      (raw.private_cloud_id === undefined || raw.private_cloud_id === null) &&
      raw.custom_endpoint_details?.service_type !== 'internal'
        ? buildEndpointUrl(credentials.location, credentials.project_id, raw.id)
            .url
        : null;
    const base: TirEndpointItem = {
      async_enabled: raw.async_enabled === true,
      auto_scale: {
        enabled: raw.is_auto_scale_enabled === true,
        max: numberOr(auto?.max_replicas) ?? replicas.desired,
        min: numberOr(auto?.min_replicas) ?? replicas.desired
      },
      framework: raw.framework ?? null,
      id: raw.id,
      message: raw.message ?? null,
      name: raw.name,
      plan,
      replicas,
      status: normalizedStatus(raw) || null,
      url
    };
    if (detail) {
      const served = servedModel(raw);
      return {
        ...base,
        committed: toCommitted(raw),
        created_at: raw.created_at ?? null,
        curl_examples: raw.curl_examples ?? [],
        env: readEnv(raw, showEnv),
        sample_request:
          url === null || served === null ? null : sampleRequest(url, served),
        served_model: served,
        storage: toStorage(raw),
        updated_at: raw.updated_at ?? null,
        vpc_ips: readVpcIps(raw)
      };
    }
    return base;
  }
}

function sampleRequest(url: string, model: string): string {
  return `curl ${url}/v1/chat/completions -H "Authorization: Bearer <auth-token>" -H 'Content-Type: application/json' -d '{"model": "${model}", "messages": [{"role": "user", "content": "Hello"}]}'`;
}

// The name vLLM and SGLang serve the model under, as the console's sample
// request uses it: the mount path for a repository, peft-model for an adapter,
// else the Hugging Face id.
function servedModel(raw: TirEndpointApiItem): string | null {
  if (raw.framework !== 'vllm' && raw.framework !== 'sglang') {
    return null;
  }
  const hfId = raw.detailed_info?.hugging_face_id;
  if (typeof hfId !== 'string' || hfId === '') {
    return '/mnt/models';
  }
  return raw.detailed_info?.model_serve_type === 'peft-model'
    ? 'peft-model'
    : hfId;
}

// Resolves an endpoint to the target a load balancer must send. It uses the
// same project-scoped pre-read every endpoint command uses, so a wrong id or
// project fails before anything is sent, and refuses a non-ready endpoint.
export async function getEndpointRef(
  client: TirEndpointClient,
  id: number
): Promise<{ name: string; resource_ref: string }> {
  let raw: TirEndpointApiItem;
  try {
    raw = await client.getEndpoint(id);
  } catch (error: unknown) {
    throw explainReadError(error, id);
  }
  if (normalizedStatus(raw) !== 'ready') {
    throw new CliError(`Model endpoint ${id} is not ready.`, {
      code: 'TIR_ENDPOINT_NOT_READY',
      exitCode: EXIT_CODES.general,
      suggestion: 'Wait for `ready` before adding it to a load balancer.'
    });
  }
  return { name: raw.name, resource_ref: String(id) };
}

// --- helpers ---------------------------------------------------------------

function readFilter(values: string[] | undefined): string[] | undefined {
  return values === undefined || values.length === 0
    ? undefined
    : normalizeListFilter(values);
}

function normalizedStatus(raw: TirEndpointApiItem): string {
  return typeof raw.status === 'string' ? toTirStatus(raw.status) : '';
}

function assertEndpointId(value: string): number {
  return normalizePositiveId(value, 'Model endpoint ID', '<endpointId>');
}

// eslint-disable-next-line eslint/complexity
function toPlan(raw: TirEndpointApiItem): TirEndpointPlan {
  const plan = raw.sku_details?.plan;
  const specs = raw.sku_details?.specs;
  return {
    cpu: numberOr(specs?.cpu) ?? null,
    currency: plan?.currency ?? null,
    gpu: specs?.gpu_card_type ?? null,
    gpu_count: numberOr(specs?.gpu) || null,
    memory_gb: numberOr(specs?.memory) ?? null,
    price_per_hour: numberOr(plan?.unit_price) ?? null,
    sku_item_price_id: numberOr(plan?.sku_item_price_id) ?? null,
    sku_type: plan?.sku_type ?? null
  };
}

// Committed by the endpoint's current plan, as the console decides.
// committed_info is the latest term record of any plan,
// so it stays after a term ends on hourly billing.
function isCommitted(raw: TirEndpointApiItem): boolean {
  return raw.sku_details?.plan?.sku_type === 'committed';
}

function toCommitted(raw: TirEndpointApiItem): TirEndpointCommitted | null {
  const info = raw.committed_info;
  if (info === undefined || info === null || !isCommitted(raw)) {
    return null;
  }
  return {
    end_up_to: info.end_date ?? null,
    renewal: policyToCli(info.updation_policy)
  };
}

function policyToCli(value: string | null | undefined): string | null {
  switch (value) {
    case 'auto_terminate':
      return 'delete';
    case 'convert_to_hourly_billing':
      return 'hourly';
    case 'auto_renew':
      return 'auto-renew';
    default:
      return value ?? null;
  }
}

function toStorage(raw: TirEndpointApiItem): {
  disk_size_gb: number | null;
  type: string;
} {
  const resourceDetails = raw.custom_endpoint_details?.resource_details;
  const disk =
    typeof resourceDetails === 'object' && resourceDetails !== null
      ? numberOr((resourceDetails as Record<string, unknown>).disk_size)
      : undefined;
  return {
    disk_size_gb: disk ?? numberOr(raw.disk_size) ?? null,
    type: raw.storage_type ?? ''
  };
}

function readEnv(
  raw: TirEndpointApiItem,
  showEnv: boolean
): { key: string; value: string | null }[] {
  const resourceDetails = raw.custom_endpoint_details?.resource_details;
  const list =
    typeof resourceDetails === 'object' && resourceDetails !== null
      ? (resourceDetails as Record<string, unknown>).env_variables
      : undefined;
  if (!Array.isArray(list)) {
    return [];
  }
  return list
    .filter(
      (entry): entry is { key: string; value?: unknown } =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as Record<string, unknown>).key === 'string' &&
        (entry as Record<string, unknown>).key !== 'E2E_TIR_AUTH_TOKEN' &&
        (entry as Record<string, unknown>).key !== 'E2E_TIR_API_KEY'
    )
    .map((entry) => ({
      key: entry.key,
      value: showEnv && typeof entry.value === 'string' ? entry.value : null
    }));
}

function toAlertAttachment(
  row: Record<string, unknown>
): TirEndpointAlertAttachment {
  const alert = (row.alert ?? {}) as Record<string, unknown>;
  return {
    alert_id: numberOr(row.alert_id) ?? numberOr(alert.id) ?? 0,
    attachment_id: numberOr(row.id) ?? 0,
    ...(typeof row.alias === 'string' ? { alias: row.alias } : {})
  };
}

function toReplicaEvents(value: unknown): TirEndpointReplicaEvent[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter(
      (event): event is Record<string, unknown> =>
        typeof event === 'object' && event !== null
    )
    .map((event) => ({
      age: stringField(event.age) || null,
      message: stringField(event.message) || null,
      reason: stringField(event.reason) || null,
      type: stringField(event.type) || null
    }));
}

function toReplica(row: Record<string, unknown>): TirEndpointReplica {
  return {
    name: stringField(row.name) || stringField(row.pod_name),
    node: stringField(row.node_name) || null,
    status: replicaPhase(row)
  };
}

// A worker's status is an object whose phase is the state to show; the
// node name is returned only for a private cluster.
function replicaPhase(row: Record<string, unknown>): string | null {
  const status = row.status;
  const phase =
    typeof status === 'string'
      ? status
      : typeof status === 'object' && status !== null
        ? stringField((status as Record<string, unknown>).phase)
        : stringField(row.phase);
  return phase === '' ? null : toTirStatus(phase);
}

// The console's starting worker count when async is first enabled.
const DEFAULT_ASYNC_WORKERS = 4;

interface AsyncSettings {
  datasetId?: number | undefined;
  enabled: boolean;
  queues?: { route_name: string; route_value: string }[] | undefined;
  workers?: number | undefined;
}

function readAsyncFlags(options: TirEndpointAsyncUpdateOptions): AsyncSettings {
  return {
    datasetId:
      options.datasetId === undefined
        ? undefined
        : normalizePositiveId(options.datasetId, 'Dataset ID', '--dataset-id'),
    enabled: readBoolean(options.enabled),
    queues: options.queue?.map((route, index) => ({
      route_name: `QUEUE_${index + 1}`,
      route_value: parseRoute(route)
    })),
    workers:
      options.concurrentWorkers === undefined
        ? undefined
        : normalizeWorkers(options.concurrentWorkers)
  };
}

function keepAsyncSettings(
  flags: AsyncSettings,
  current: Record<string, unknown>
): AsyncSettings {
  const datasetId = flags.datasetId ?? numberOr(current.async_dataset_id);
  if (datasetId === undefined) {
    throw usage(
      'Enabling async needs --dataset-id.',
      `Pass a dataset id from \`${formatTirCommand('dataset list')}\`.`
    );
  }
  // A disabled endpoint reads back 0 workers, which an enable refuses.
  const workers = numberOr(current.async_concurrent_workers) ?? 0;
  return {
    datasetId,
    enabled: true,
    queues: flags.queues ?? currentQueues(current),
    workers: flags.workers ?? (workers > 0 ? workers : DEFAULT_ASYNC_WORKERS)
  };
}

function currentQueues(
  config: Record<string, unknown>
): { route_name: string; route_value: string }[] {
  return Array.isArray(config.async_target_routes)
    ? (config.async_target_routes as Record<string, unknown>[]).map(
        (route) => ({
          route_name: stringField(route.route_name),
          route_value: stringField(route.route_value)
        })
      )
    : [];
}

// Some frameworks have default routes and the rest must be told theirs; the
// API knows which, so its refusal only gains the flag to pass.
function explainMissingQueue(error: unknown, settings: AsyncSettings): unknown {
  if (
    !(error instanceof AppError) ||
    !settings.enabled ||
    (settings.queues ?? []).length > 0 ||
    error.httpStatus !== 400 ||
    !tirApiText(error).includes('async_target_routes')
  ) {
    return error;
  }
  return new CliError('This endpoint has no default queue route.', {
    cause: error,
    code: error.code,
    exitCode: error.exitCode,
    suggestion: 'Pass --queue with a route, such as api/v1/completion.'
  });
}

function toAsyncConfig(row: Record<string, unknown>): TirEndpointAsyncConfig {
  const routes = Array.isArray(row.async_target_routes)
    ? (row.async_target_routes as Record<string, unknown>[]).map(
        (route) =>
          `${stringField(route.route_name)}:${stringField(route.route_value)}`
      )
    : [];
  return {
    concurrent_workers: numberOr(row.async_concurrent_workers) ?? null,
    dataset_id: numberOr(row.async_dataset_id) ?? null,
    enabled: row.async_enabled === true,
    queues: routes
  };
}

interface ParsedSeries {
  points: { node: string | null; points: TirEndpointMetricPoint[] }[];
  unit?: string;
}

// The monitoring reply carries the endpoint-wide charts as
// { metric: { time_series, value_series } } and, for one selected replica,
// per-GPU charts as { metric: { "gpu-1": { time_series, value_series } } }.
function parseCharts(data: Record<string, unknown>): Map<string, ParsedSeries> {
  const result = new Map<string, ParsedSeries>();
  for (const [metric, series] of objectEntries(data.charts)) {
    addSeries(result, metric, null, series);
  }
  for (const [metric, gpus] of objectEntries(data.per_gpu_charts)) {
    for (const [gpu, series] of objectEntries(gpus)) {
      addSeries(result, metric, gpu, series);
    }
  }
  return result;
}

function objectEntries(value: unknown): [string, unknown][] {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : [];
}

function addSeries(
  out: Map<string, ParsedSeries>,
  metric: string,
  node: string | null,
  series: unknown
): void {
  const points = parsePoints(series);
  if (points.length === 0) {
    return;
  }
  const existing = out.get(metric);
  if (existing === undefined) {
    out.set(metric, { points: [{ node, points }] });
  } else {
    existing.points.push({ node, points });
  }
}

function parsePoints(value: unknown): TirEndpointMetricPoint[] {
  const series = (
    typeof value === 'object' && value !== null ? value : {}
  ) as Record<string, unknown>;
  const times = Array.isArray(series.time_series) ? series.time_series : [];
  const values = Array.isArray(series.value_series) ? series.value_series : [];
  return times.map((raw, index) => {
    const time = isoTime(raw);
    return {
      label: time === null ? String(raw) : time.slice(11, 16),
      time,
      value: numberOr(values[index]) ?? null
    };
  });
}

function isoTime(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value < 1_000_000_000_000 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  return null;
}

// The first entry is the endpoint-wide chart when there is one; per-GPU
// series follow it.
function lastValue(series: ParsedSeries): number | null {
  const values = (series.points[0]?.points ?? [])
    .map((point) => point.value)
    .filter((value): value is number => value !== null);
  return values.length === 0 ? null : values[values.length - 1]!;
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberOr(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function readVpcIps(raw: TirEndpointApiItem): TirEndpointVpcIp[] {
  const rows: unknown[] = Array.isArray(raw.vpc_ips) ? raw.vpc_ips : [];
  return rows.map((value) => {
    const row = asRecord(value);
    const details = asRecord(row.vpc_details);
    return {
      connection_status:
        toTirStatus(stringField(row.connection_status)) || null,
      egress_ip: stringField(row.egress_ip) || null,
      id: numberOr(row.id) ?? 0,
      ip_address: stringField(row.ip_address) || null,
      name: stringField(details.name) || null
    };
  });
}

function explainVpcAttachError(
  error: unknown,
  id: number,
  vpcIpId: number
): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message} ${tirApiText(error)}`;
  if (error.httpStatus === 404) {
    return new CliError(
      `VPC IP ${vpcIpId} was not found in this project and location.`,
      {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: 'Pick a reserved VPC IP from this project and location.'
      }
    );
  }
  if (/security group/i.test(text)) {
    return new CliError(
      `Attach a security group before adding a VPC IP to endpoint ${id}.`,
      {
        cause: error,
        code: 'TIR_ENDPOINT_VPC_SECURITY_GROUP',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`endpoint security-group attach ${id} --security-group-id <id>`)}\`, then retry.`
      }
    );
  }
  if (/already attached/i.test(text)) {
    return new CliError(`Model endpoint ${id} already has a VPC IP attached.`, {
      cause: error,
      code: 'TIR_ENDPOINT_VPC_ALREADY_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`endpoint get ${id}`)}\` to see it.`
    });
  }
  return error;
}

function explainVpcDetachError(
  error: unknown,
  id: number,
  vpcIpId: number
): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message} ${tirApiText(error)}`;
  if (error.httpStatus === 404) {
    return new CliError(
      `VPC IP ${vpcIpId} is not attached to endpoint ${id}.`,
      {
        cause: error,
        code: 'TIR_ENDPOINT_VPC_IP_NOT_ATTACHED',
        exitCode: EXIT_CODES.general,
        suggestion: `Check \`${formatTirCommand(`endpoint get ${id}`)}\`.`
      }
    );
  }
  if (/connecting state/i.test(text)) {
    return new CliError(
      `VPC IP ${vpcIpId} is still connecting to endpoint ${id}.`,
      {
        cause: error,
        code: 'TIR_ENDPOINT_VPC_CONNECTING',
        exitCode: EXIT_CODES.general,
        suggestion: 'Wait for it to connect, then detach it.'
      }
    );
  }
  return error;
}

// A committed move has asked about its charge already, so it names no rate.
function upgradeQuestion(
  name: string,
  rate: string | undefined,
  stopped: boolean
): string {
  return [
    `Move model endpoint ${name} to the new plan?`,
    ...(rate === undefined
      ? []
      : [`It is billed at ${rate}${stopped ? ' once it starts' : ''}.`]),
    ...(stopped ? [] : ['Its workers restart.']),
    'Continue?'
  ].join(' ');
}

function currentMin(raw: TirEndpointApiItem): number {
  return (
    numberOr(raw.auto_scale_policy?.min_replicas) ?? numberOr(raw.replica) ?? 0
  );
}

// eslint-disable-next-line eslint/complexity
function readUpgradeBilling(
  options: TirEndpointUpgradeOptions,
  plan: TirPlanItem,
  workers: number
):
  | {
      choice: {
        committed_replicas: number;
        next_sku_item_price_id: number | null;
        policy: string;
        sku_item_price_id: number;
      };
      question: string;
      summary: TirEndpointBilling;
    }
  | undefined {
  if (options.billingType === 'hourly') {
    if (
      options.committedPlanId !== undefined ||
      options.postCommitBehavior !== undefined
    ) {
      throw usage(
        '--committed-plan-id and --post-commit-behavior are for a committed upgrade.',
        'Add --billing-type committed, or drop them.'
      );
    }
    return undefined;
  }
  const committedPlanId = normalizePositiveId(
    options.committedPlanId ?? '',
    'Committed plan ID',
    '--committed-plan-id'
  );
  const committed = plan.committed.find(
    (candidate) => candidate.plan_id === committedPlanId
  );
  if (committed === undefined) {
    throw usage(
      `Committed plan ${committedPlanId} is not one of ${plan.name}'s committed options.`,
      'Run `e2ectl tir endpoint plan list --json` to see them.'
    );
  }
  if (workers < 1) {
    throw usage(
      'A committed upgrade needs at least one worker.',
      'Start with one.'
    );
  }
  const behavior = options.postCommitBehavior ?? 'auto-renew';
  const policy =
    behavior === 'hourly'
      ? 'convert_to_hourly_billing'
      : behavior === 'delete'
        ? 'auto_terminate'
        : 'auto_renew';
  const next =
    behavior === 'auto-renew'
      ? committedPlanId
      : behavior === 'hourly'
        ? (plan.hourly?.plan_id ?? null)
        : null;
  const total = committed.price === null ? null : committed.price * workers;
  return {
    choice: {
      committed_replicas: workers,
      next_sku_item_price_id: next,
      policy,
      sku_item_price_id: committedPlanId
    },
    question: withDeleteAtTerm(
      `This charges ${total ?? '?'} ${plan.currency ?? ''} for ${workers} worker${workers === 1 ? '' : 's'} for ${committed.days ?? '?'} days now and is not refunded. Continue?`.trim(),
      'endpoint',
      behavior
    ),
    summary: {
      billing_type: 'committed',
      committed_days: committed.days,
      committed_plan_id: committedPlanId,
      committed_replicas: workers,
      currency: plan.currency,
      post_commit_behavior: behavior,
      upfront_amount: total
    }
  };
}

function readAutoscaleMetric(
  options: TirEndpointAutoscaleUpdateOptions,
  min: number
): { customMetric?: string; metric: string } {
  const metric = options.metric;
  if (metric === undefined) {
    throw usage(
      'Autoscaling needs --metric.',
      'Pass concurrency, request-rate or custom.'
    );
  }
  if (
    metric !== 'concurrency' &&
    metric !== 'request-rate' &&
    metric !== 'custom'
  ) {
    throw usage(
      '--metric is concurrency, request-rate or custom.',
      'Pass one of them.'
    );
  }
  if (metric === 'custom') {
    if (options.customMetric === undefined) {
      throw usage(
        '--metric custom needs --custom-metric.',
        'Pass the custom metric name.'
      );
    }
    if (min === 0) {
      throw usage(
        'A custom metric cannot scale to zero workers.',
        'Pass --min-workers 1 or more.'
      );
    }
    return { customMetric: options.customMetric, metric: 'custom' };
  }
  if (options.customMetric !== undefined) {
    throw usage('--custom-metric is only for --metric custom.', 'Drop it.');
  }
  return { metric: metric === 'request-rate' ? 'requestRate' : metric };
}

function readTarget(value: string | undefined): number {
  if (value === undefined) {
    throw usage(
      'Autoscaling needs --threshold.',
      'Pass the average metric value.'
    );
  }
  const target = normalizeMinimumInteger(value, 'Threshold', '--threshold', 1);
  if (target > 100_000) {
    throw usage('--threshold can be at most 100000.', 'Pass a lower value.');
  }
  return target;
}

function assertInterval(value: string): string {
  if (!(METRIC_INTERVALS as readonly string[]).includes(value)) {
    throw usage(
      `--interval ${value} is not supported.`,
      `Use one of ${METRIC_INTERVALS.join(', ')}.`
    );
  }
  return value;
}

function assertWorkerName(replica: string | undefined, id: number): void {
  if (replica === undefined || replica === 'all') {
    return;
  }
  if (!replica.startsWith(`is-${id}-`)) {
    throw usage(
      `--worker-name ${replica} does not belong to endpoint ${id}.`,
      `Pass --worker-name is-${id}-... or leave it out for all workers.`
    );
  }
}

function assertMetricsAvailable(id: number, raw: TirEndpointApiItem): void {
  const status = normalizedStatus(raw);
  if (['stopped', 'terminating', 'error', 'idle'].includes(status)) {
    throw new CliError(
      `Metrics are not available while model endpoint ${id} is ${status}.`,
      {
        code: 'TIR_ENDPOINT_NOT_RUNNING',
        exitCode: EXIT_CODES.general,
        suggestion: 'Start the endpoint and wait for `ready`, then retry.'
      }
    );
  }
}

// The console's route rule: no leading slash and no spaces.
const ROUTE_PATTERN = /^[\w\-:]+(?:\/[\w\-:]+)*\/?$/u;

function parseRoute(value: string): string {
  const route = value.trim();
  if (!ROUTE_PATTERN.test(route)) {
    throw usage(
      `--queue ${value} is not a valid route.`,
      'Pass a route without a leading slash or spaces, such as api/v1/completion.'
    );
  }
  return route;
}

function normalizeWorkers(value: string): number {
  if (!(ASYNC_WORKER_CHOICES as readonly string[]).includes(value)) {
    throw usage(
      `--concurrent-workers ${value} is not offered.`,
      `Use one of ${ASYNC_WORKER_CHOICES.join(', ')}.`
    );
  }
  return Number(value);
}

function readBoolean(value: string): boolean {
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  throw usage('--enabled is true or false.', 'Pass true or false.');
}

function formatDdMmYyyy(date: Date): string {
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${day}-${month}-${date.getUTCFullYear()}`;
}

function restartQuestion(env: EnvChange | undefined): string {
  const removed = env?.remove ?? [];
  return removed.length === 0
    ? 'This restarts the endpoint.'
    : `This removes ${removed.join(', ')} and restarts the endpoint.`;
}

// --env and --env-file set or add variables; only --remove-env takes one away.
async function readEnvChange(
  raw: TirEndpointApiItem,
  options: TirEndpointUpdateOptions
): Promise<EnvChange | undefined> {
  const { env, envFile, removeEnv } = options;
  if (env === undefined && envFile === undefined && removeEnv === undefined) {
    return undefined;
  }
  const set = [
    ...parseEnvFlags(env ?? []),
    ...(envFile === undefined
      ? []
      : parseEnvLines(await readTextInput(envFile, '--env-file')))
  ];
  const remove = [...new Set((removeEnv ?? []).map((key) => key.trim()))];
  const current = new Set(
    envEntries(
      asRecord(asRecord(raw.custom_endpoint_details).resource_details)
        .env_variables
    ).map((entry) => entry.key)
  );
  for (const key of remove) {
    if (key === 'HF_HOME' || key.startsWith('E2E_TIR_')) {
      throw usage(
        `${key} is set by the platform and cannot be removed.`,
        'Drop it from --remove-env.'
      );
    }
    if (set.some((entry) => entry.key === key)) {
      throw usage(
        `${key} is in both --remove-env and the variables to set.`,
        'Pass it once.'
      );
    }
    if (!current.has(key)) {
      throw usage(
        `The endpoint has no variable named ${key}.`,
        'Pass --remove-env with a name from `e2ectl tir endpoint get <endpointId>`.'
      );
    }
  }
  return { remove, set };
}

function sameUpdateBody(
  raw: TirEndpointApiItem,
  override: UpdateOverride,
  custom: boolean
): boolean {
  return (
    (override.name === undefined || override.name === raw.name) &&
    override.command === undefined &&
    override.args === undefined &&
    override.env === undefined &&
    override.image === undefined &&
    !custom
  );
}

function assertNoForbiddenUpdate(
  raw: TirEndpointApiItem,
  options: TirEndpointUpdateOptions
): void {
  if (
    (options.publicImage !== undefined ||
      options.command !== undefined ||
      options.args !== undefined) &&
    raw.framework !== 'custom'
  ) {
    throw usage(
      '--public-image, --command and --args are only for the custom framework.',
      'Drop them.'
    );
  }
  if (
    raw.framework === 'dynamo' ||
    raw.framework === 'tir_optimised_framework'
  ) {
    throw usage(
      `This endpoint cannot be updated.`,
      'Change it in the console.'
    );
  }
}

function explainReadError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const text = tirApiText(error);
  if (
    error.httpStatus === 404 ||
    (error.httpStatus === 401 && /inference not found/i.test(text))
  ) {
    return new CliError(`Model endpoint ${id} was not found.`, {
      cause: error,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('endpoint list')}\` to see the endpoints in this project and location.`
    });
  }
  return error;
}

function explainCreateError(error: unknown): unknown {
  // After a timeout or a server error the endpoint may exist and be billed.
  if (!(error instanceof AppError) || error.code === 'TIR_WRITE_UNCERTAIN') {
    return error;
  }
  const text = tirApiText(error);
  if (/same name already exists/i.test(text)) {
    return new CliError(
      'A model endpoint with that name already exists in this region.',
      {
        cause: error,
        code: 'TIR_ENDPOINT_NAME_TAKEN',
        exitCode: EXIT_CODES.general,
        suggestion:
          'Pick another --name. Names are unique per region, across all TIR accounts.'
      }
    );
  }
  if (/format of args and commands/i.test(text)) {
    return new CliError('E2E could not read --command or --args.', {
      cause: error,
      code: 'TIR_ENDPOINT_ARGS_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion:
        'On a custom endpoint pass --command and --args as JSON lists, for example --args \'["--port","8080"]\'. Other frameworks take neither: if you passed neither, update e2ectl and retry.'
    });
  }
  if (/inventory|capacity/i.test(text) && error.httpStatus === 412) {
    return new CliError('There is no capacity for this plan right now.', {
      cause: error,
      code: 'TIR_NO_CAPACITY',
      exitCode: EXIT_CODES.general,
      suggestion: 'Try another plan, or retry later.'
    });
  }
  if (/Insufficient Credits/i.test(text) && error.httpStatus === 412) {
    return new CliError('The account has insufficient credits.', {
      cause: error,
      code: 'TIR_INSUFFICIENT_CREDIT',
      exitCode: EXIT_CODES.general,
      suggestion: 'Add credit in the console, then retry.'
    });
  }
  return error;
}

function explainDeleteError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return explainReadError(error, id);
  }
  if (/dynamo/i.test(tirApiText(error)) && error.httpStatus === 412) {
    return new CliError('The endpoint may still exist.', {
      cause: error,
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`endpoint get ${id}`)}\` and retry the delete.`
    });
  }
  return error;
}

function attachFailure(
  action:
    | 'alert-attach'
    | 'alert-detach'
    | 'security-group-attach'
    | 'security-group-detach',
  id: number,
  ids: number[],
  done: number[],
  error: unknown
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const noun = action.startsWith('alert') ? 'Alert' : 'Security group';
  const verb = action.endsWith('detach') ? 'detached from' : 'attached to';
  return new CliError(
    `${noun} ${ids[done.length] ?? ''} could not be ${verb} model endpoint ${id}.`,
    {
      cause: error,
      code: error.code,
      doneIds: done,
      exitCode: error.exitCode,
      ...(error.suggestion === undefined
        ? {}
        : { suggestion: error.suggestion })
    }
  );
}
