import type {
  CredentialResolutionStore,
  ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizeRequiredString } from '../../core/normalize.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import {
  afterWrite,
  formatDeleteAtTermQuestion,
  formatTirCommand
} from '../api.js';
import type { TirDatasetClient } from '../dataset/index.js';
import type { TirModelClient } from '../model/index.js';
import type { TirReservedIpClient } from '../reserved-ip/index.js';
import { listTirPlans, type TirPlanClient } from '../plan/index.js';
import type { TirPrivateClusterClient } from '../private-cluster/index.js';
import { asyncGet, asyncRequestList, asyncUpdate } from './async.js';
import {
  alertAttach,
  alertDetach,
  alertList,
  readSecurityGroups,
  securityGroupAttach,
  securityGroupDetach,
  securityGroupList,
  vpcAttach,
  vpcDetach
} from './attach.js';
import { autoscaleDisable, autoscaleUpdate } from './autoscale.js';
import { hourlyPlanFor, upgrade } from './billing.js';
import {
  assertEndpointId,
  filterInferencePlans,
  isRunningStatus,
  readFilter,
  toRawStatus,
  toVisibleFrameworks,
  usage
} from './checks.js';
import type { TirEndpointClient } from './client.js';
import {
  normalizeEndpointName,
  prepareCreate,
  type TirEndpointCreateRuntime
} from './create.js';
import {
  explainCreateError,
  explainDeleteError,
  explainReadError
} from './errors.js';
import {
  isCommitted,
  normalizedStatus,
  stringField,
  toCommitted,
  toItem
} from './mappers.js';
import {
  accessLogGet,
  accessLogList,
  logList,
  metricGet,
  metricList,
  workerGet,
  workerList,
  workerRestart
} from './observe.js';
import {
  ask,
  declined,
  preRead,
  projectCredentials,
  type ReadEndpoint,
  WAIT_TIMEOUTS,
  waitForEndpoint
} from './read.js';
import {
  assertNoForbiddenUpdate,
  buildContainerConfigBody,
  buildFullReplaceBody,
  buildPolicyBody,
  readEnvChange,
  restartQuestion,
  sameUpdateBody,
  type UpdateOverride
} from './update.js';
import type {
  TirEndpointAccessLogGetCommandResult,
  TirEndpointAccessLogListCommandResult,
  TirEndpointAlertAttachOptions,
  TirEndpointAlertDetachOptions,
  TirEndpointAlertListCommandResult,
  TirEndpointApiItem,
  TirEndpointAsyncConfigCommandResult,
  TirEndpointAsyncRequestListCommandResult,
  TirEndpointAsyncRequestListOptions,
  TirEndpointAsyncUpdateCommandResult,
  TirEndpointAsyncUpdateOptions,
  TirEndpointAttachCommandResult,
  TirEndpointAutoscaleDisableOptions,
  TirEndpointAutoscaleUpdateOptions,
  TirEndpointContextOptions,
  TirEndpointCreateCommandResult,
  TirEndpointCreateOptions,
  TirEndpointDeleteCommandResult,
  TirEndpointDeleteOptions,
  TirEndpointFrameworkListOptions,
  TirEndpointFrameworkListCommandResult,
  TirEndpointGetCommandResult,
  TirEndpointGetOptions,
  TirEndpointListCommandResult,
  TirEndpointListOptions,
  TirEndpointLogLineResult,
  TirEndpointLogListOptions,
  TirEndpointMetricGetCommandResult,
  TirEndpointMetricListCommandResult,
  TirEndpointMetricOptions,
  TirEndpointPlanListCommandResult,
  TirEndpointPlanListOptions,
  TirEndpointWorkerGetCommandResult,
  TirEndpointWorkerListCommandResult,
  TirEndpointWorkerRestartCommandResult,
  TirEndpointWorkerRestartOptions,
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
  TirEndpointVpcDetachOptions
} from './types.js';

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
    const credentials = await projectCredentials(this.dependencies, options);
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
    const credentials = await projectCredentials(this.dependencies, options);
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
      .map((row) => toItem(row, credentials, false));

    return { action: 'list', items };
  }

  async get(
    endpointId: string,
    options: TirEndpointGetOptions
  ): Promise<TirEndpointGetCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await preRead(this.dependencies, id, options);
    const item = toItem(
      read.raw,
      read.credentials,
      true,
      options.showEnv === true
    );
    item.security_groups = await readSecurityGroups(read.client, id);
    return { action: 'get', item };
  }

  async create(
    options: TirEndpointCreateOptions
  ): Promise<TirEndpointCreateCommandResult> {
    const prepared = await prepareCreate(
      this.runtime(),
      () => projectCredentials(this.dependencies, options),
      options
    );
    const { credentials } = prepared;
    // Check the model id before it is sent.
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
        items: [toItem(created, credentials, true)],
        waited: false,
        ...(prepared.warnings.length === 0
          ? {}
          : { warnings: prepared.warnings })
      };
    }

    const ready = await afterWrite(created.id, () =>
      waitForEndpoint(
        this.dependencies,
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
    const read = await preRead(this.dependencies, id, options);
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
      // Only a committed endpoint has a term to change.
      if (!isCommitted(read.raw)) {
        throw usage(
          '--post-commit-behavior is only for a committed endpoint.',
          'Use `e2ectl tir endpoint upgrade --billing-type committed` to start a committed term.'
        );
      }
      if (
        options.postCommitBehavior === 'delete' &&
        toCommitted(read.raw)?.renewal !== 'delete' &&
        !(await ask(
          this.dependencies,
          formatDeleteAtTermQuestion(
            `Endpoint ${id}`,
            toCommitted(read.raw)?.end_up_to
          ),
          options.force
        ))
      ) {
        return declined('update', id, read.raw, read.credentials);
      }
      const hourlyPlanId =
        options.postCommitBehavior === 'hourly'
          ? await hourlyPlanFor(this.dependencies, read.raw, read.credentials)
          : null;
      await read.client.endpointAction(
        id,
        buildPolicyBody(read.raw, options.postCommitBehavior, hourlyPlanId)
      );
      const item = await afterWrite(id, async () =>
        toItem(await read.client.getEndpoint(id), read.credentials, true)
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
        item: toItem(read.raw, read.credentials, true),
        waited: false
      };
    }

    if (
      !stopped &&
      !(await ask(
        this.dependencies,
        restartQuestion(override.env),
        options.force
      ))
    ) {
      return declined('update', id, read.raw, read.credentials);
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
        return toItem(
          await read.client.getEndpoint(id),
          read.credentials,
          true
        );
      }
      return await waitForEndpoint(
        this.dependencies,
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

  async upgrade(
    endpointId: string,
    options: TirEndpointUpgradeOptions
  ): Promise<TirEndpointStateCommandResult> {
    return await upgrade(this.dependencies, endpointId, options);
  }

  async delete(
    endpointId: string,
    options: TirEndpointDeleteOptions
  ): Promise<TirEndpointDeleteCommandResult> {
    const id = assertEndpointId(endpointId);
    const read = await preRead(this.dependencies, id, options);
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
    const read = await preRead(this.dependencies, id, options);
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
    const read = await preRead(this.dependencies, id, options);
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
    const read = await preRead(this.dependencies, id, options);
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
      !(await ask(
        this.dependencies,
        `Restart model endpoint ${read.raw.name}? Its workers are replaced.`,
        options.force
      ))
    ) {
      return declined('restart', id, read.raw, read.credentials);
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
    return await autoscaleUpdate(this.dependencies, endpointId, options);
  }

  async autoscaleDisable(
    endpointId: string,
    options: TirEndpointAutoscaleDisableOptions
  ): Promise<TirEndpointStateCommandResult> {
    return await autoscaleDisable(this.dependencies, endpointId, options);
  }

  async logList(
    endpointId: string,
    options: TirEndpointLogListOptions
  ): Promise<TirEndpointLogLineResult> {
    return await logList(this.dependencies, endpointId, options);
  }

  async accessLogList(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointAccessLogListCommandResult> {
    return await accessLogList(this.dependencies, endpointId, options);
  }

  async accessLogGet(
    endpointId: string,
    options: { file: string } & TirEndpointContextOptions
  ): Promise<TirEndpointAccessLogGetCommandResult> {
    return await accessLogGet(this.dependencies, endpointId, options);
  }

  async workerList(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointWorkerListCommandResult> {
    return await workerList(this.dependencies, endpointId, options);
  }

  async workerGet(
    endpointId: string,
    workerName: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointWorkerGetCommandResult> {
    return await workerGet(this.dependencies, endpointId, workerName, options);
  }

  async workerRestart(
    endpointId: string,
    workerName: string,
    options: TirEndpointWorkerRestartOptions
  ): Promise<TirEndpointWorkerRestartCommandResult> {
    return await workerRestart(
      this.dependencies,
      endpointId,
      workerName,
      options
    );
  }

  async metricList(
    endpointId: string,
    options: TirEndpointMetricOptions
  ): Promise<TirEndpointMetricListCommandResult> {
    return await metricList(this.dependencies, endpointId, options);
  }

  async metricGet(
    endpointId: string,
    options: TirEndpointMetricOptions
  ): Promise<TirEndpointMetricGetCommandResult> {
    return await metricGet(this.dependencies, endpointId, options);
  }

  async alertList(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointAlertListCommandResult> {
    return await alertList(this.dependencies, endpointId, options);
  }

  async alertAttach(
    endpointId: string,
    options: TirEndpointAlertAttachOptions
  ): Promise<TirEndpointAttachCommandResult> {
    return await alertAttach(this.dependencies, endpointId, options);
  }

  async alertDetach(
    endpointId: string,
    options: TirEndpointAlertDetachOptions
  ): Promise<TirEndpointAttachCommandResult> {
    return await alertDetach(this.dependencies, endpointId, options);
  }

  async securityGroupList(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointSecurityGroupListCommandResult> {
    return await securityGroupList(this.dependencies, endpointId, options);
  }

  async securityGroupAttach(
    endpointId: string,
    options: TirEndpointSecurityGroupAttachOptions
  ): Promise<TirEndpointAttachCommandResult> {
    return await securityGroupAttach(this.dependencies, endpointId, options);
  }

  async securityGroupDetach(
    endpointId: string,
    options: TirEndpointSecurityGroupDetachOptions
  ): Promise<TirEndpointAttachCommandResult> {
    return await securityGroupDetach(this.dependencies, endpointId, options);
  }

  async vpcAttach(
    endpointId: string,
    options: TirEndpointVpcAttachOptions
  ): Promise<TirEndpointVpcAttachCommandResult> {
    return await vpcAttach(this.dependencies, endpointId, options);
  }

  async vpcDetach(
    endpointId: string,
    options: TirEndpointVpcDetachOptions
  ): Promise<TirEndpointVpcDetachCommandResult> {
    return await vpcDetach(this.dependencies, endpointId, options);
  }

  async asyncGet(
    endpointId: string,
    options: TirEndpointContextOptions
  ): Promise<TirEndpointAsyncConfigCommandResult> {
    return await asyncGet(this.dependencies, endpointId, options);
  }

  async asyncUpdate(
    endpointId: string,
    options: TirEndpointAsyncUpdateOptions
  ): Promise<TirEndpointAsyncUpdateCommandResult> {
    return await asyncUpdate(this.dependencies, endpointId, options);
  }

  async asyncRequestList(
    endpointId: string,
    options: TirEndpointAsyncRequestListOptions
  ): Promise<TirEndpointAsyncRequestListCommandResult> {
    return await asyncRequestList(this.dependencies, endpointId, options);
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
      await projectCredentials(this.dependencies, options)
    );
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
        return toItem(
          await read.client.getEndpoint(id),
          read.credentials,
          true
        );
      }
      return await waitForEndpoint(
        this.dependencies,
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
      item: toItem(raw, credentials, true),
      waited: false
    };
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
