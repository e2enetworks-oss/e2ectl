import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId
} from '../../core/normalize.js';
import { afterWrite, formatTirCommand, toTirStatus } from '../api.js';
import { toTirImageItems } from '../image/index.js';
import {
  diskResizeWarnings,
  readCompute,
  toTirNotebookItem,
  type ReadComputeOptions,
  type TirComputeRef,
  type TirNotebookApiItem,
  type TirNotebookBatchCreateApiItem,
  type TirNotebookClient,
  type TirNotebookItem
} from '../notebook/index.js';
import { explainKeptIpRefusal, keptIpCharge } from '../reserved-ip/index.js';
import {
  alertAttach,
  alertDetach,
  datasetAttach,
  datasetDetach,
  pfsAttach,
  pfsDetach,
  publicIpDetach,
  reservedIpAttach,
  reservedIpDetach,
  securityGroupAttach,
  securityGroupDetach,
  securityGroupList,
  sfsAttach,
  sfsDetach,
  sshKeyAttach,
  sshKeyDetach,
  startupScriptAttach,
  startupScriptDetach
} from './attach.js';
import {
  assertHourlyForPower,
  assertResizeDisk,
  describeTirStatus,
  explainWriteError,
  listVmPlans,
  usageError,
  vmError
} from './checks.js';
import { prepareCreate, readCreateFlags } from './create.js';
import {
  explainCreateError,
  isAlreadyDeleting,
  partialCreateError
} from './errors.js';
import { alertList, datasetList, pfsList, sfsList } from './side-lists.js';
import type {
  TirVmAlertOptions,
  TirVmContextOptions,
  TirVmCreateCommandResult,
  TirVmCreateOptions,
  TirVmDatasetOptions,
  TirVmDeleteCommandResult,
  TirVmDeleteOptions,
  TirVmForceOptions,
  TirVmGetCommandResult,
  TirVmGoal,
  TirVmImageListCommandResult,
  TirVmListCommandResult,
  TirVmListOptions,
  TirVmMountOptions,
  TirVmPlanListCommandResult,
  TirVmPlanListOptions,
  TirVmPublicIpDetachCommandResult,
  TirVmRef,
  TirVmReservedIpChangeCommandResult,
  TirVmReservedIpOptions,
  TirVmResizeOptions,
  TirVmRuntime,
  TirVmSecurityGroupChangeCommandResult,
  TirVmSecurityGroupListCommandResult,
  TirVmSecurityGroupOptions,
  TirVmSideChangeCommandResult,
  TirVmSideListCommandResult,
  TirVmSshKeyChangeCommandResult,
  TirVmSshKeyOptions,
  TirVmStartupScriptOptions,
  TirVmStateCommandResult,
  TirVmStateOptions,
  TirVmTask,
  TirVmUpdateOptions,
  TirVmUpgradeOptions,
  TirVmVpcChangeCommandResult,
  TirVmVpcChangeOptions
} from './types.js';
import {
  changePostCommitBehavior,
  convertToCommitted,
  pickUpdateGroup,
  rename,
  unchanged,
  upgradePlan
} from './update.js';
import { vpcAttach, vpcDetach } from './vpc.js';
import {
  DELETE_INTERVAL_MS,
  pollInterval,
  readWaitTimeout,
  reread,
  RUN_INTERVAL_MS,
  settle,
  STOP_INTERVAL_MS,
  VM_DEFAULT_WAIT_TIMEOUT,
  VM_DELETE_WAIT_TIMEOUT,
  VM_STOP_WAIT_TIMEOUT,
  waitFor,
  waitForGone
} from './wait.js';

const RUNNING_STATUSES = ['ready', 'waiting', 'queuing', 'pending'];
const STOPPED_STATUSES = ['stopped', 'terminating'];
const NOT_RUNNING_STATUSES = ['stopped', 'terminating', 'expired'];
const ALREADY_STATUSES: Partial<Record<string, string[]>> = {
  start: RUNNING_STATUSES,
  stop: STOPPED_STATUSES
};

export class TirVmService {
  constructor(private readonly runtime: TirVmRuntime) {}

  async listImages(
    options: TirVmContextOptions
  ): Promise<TirVmImageListCommandResult> {
    const credentials = await this.credentials(options);
    const images = await this.runtime
      .createTirImageClient(credentials)
      .listImages({ appName: 'vm' });
    return { action: 'image-list', items: images.flatMap(toTirImageItems) };
  }

  async listPlans(
    options: TirVmPlanListOptions
  ): Promise<TirVmPlanListCommandResult> {
    const imageVersionId =
      options.imageVersionId === undefined
        ? undefined
        : normalizePositiveId(
            options.imageVersionId,
            'Image version ID',
            '--image-version-id'
          );
    const credentials = await this.credentials(options);
    return {
      action: 'plan-list',
      image_version_id: imageVersionId ?? null,
      items: await listVmPlans(
        this.runtime.createTirPlanClient(credentials),
        imageVersionId
      )
    };
  }

  async list(options: TirVmListOptions): Promise<TirVmListCommandResult> {
    const status =
      options.status === undefined ? undefined : rawVmStatuses(options.status);
    const credentials = await this.credentials(options);
    const notebooks = await this.runtime
      .createTirNotebookClient(credentials)
      .listNotebooks('vm', status);
    return { action: 'list', items: notebooks.map(toTirNotebookItem) };
  }

  async get(
    vmId: string,
    options: TirVmContextOptions
  ): Promise<TirVmGetCommandResult> {
    const { raw } = await this.read(vmId, options);
    return { action: 'get', item: toTirNotebookItem(raw) };
  }

  async create(options: TirVmCreateOptions): Promise<TirVmCreateCommandResult> {
    const timeoutMs = readWaitTimeout(options, VM_DEFAULT_WAIT_TIMEOUT);
    const flags = readCreateFlags(options);
    const credentials = await this.credentials(options);
    const prepared = await prepareCreate(this.runtime, credentials, flags);
    const extras = {
      ...(prepared.billing === undefined ? {} : { billing: prepared.billing }),
      ...(prepared.securityGroupId === undefined
        ? {}
        : { security_group_id: prepared.securityGroupId }),
      ...(prepared.warnings.length === 0 ? {} : { warnings: prepared.warnings })
    };
    if (
      prepared.question !== undefined &&
      !(await this.confirm(options.force, prepared.question))
    ) {
      return {
        action: 'create',
        cancelled: true,
        items: [],
        waited: false,
        ...extras
      };
    }

    const client = this.runtime.createTirNotebookClient(credentials);
    let response: TirNotebookApiItem | TirNotebookBatchCreateApiItem;
    try {
      response = await client.createNotebook(prepared.body);
    } catch (error: unknown) {
      throw explainCreateError(error, prepared.body.name);
    }

    const created = isBatch(response) ? response.created : [response];
    const failed = isBatch(response) ? response.failed : [];
    if (created.length === 0) {
      throw partialCreateError([], failed);
    }
    if (failed.length > 0) {
      throw partialCreateError(created, failed);
    }

    const ref = toRef(credentials, created[0]!.id);
    const items =
      timeoutMs === undefined
        ? created.map(toTirNotebookItem)
        : await afterWrite(
            created.map((row) => row.id),
            async () => {
              // Wait for every VM, not only until the first failure: a failed
              // wait must still report every id the batch created.
              const settled = await Promise.allSettled(
                created.map((row) =>
                  waitFor(
                    this.runtime,
                    { client, ref: { ...ref, id: row.id } },
                    'running',
                    pollInterval(this.runtime, RUN_INTERVAL_MS),
                    timeoutMs
                  )
                )
              );
              const failure = settled.find(
                (result): result is PromiseRejectedResult =>
                  result.status === 'rejected'
              );
              if (failure !== undefined) {
                throw failure.reason;
              }
              return settled.map(
                (result) =>
                  (result as PromiseFulfilledResult<TirNotebookItem>).value
              );
            }
          );
    return {
      action: 'create',
      cancelled: false,
      items,
      waited: timeoutMs !== undefined,
      ...extras
    };
  }

  async update(
    vmId: string,
    options: TirVmUpdateOptions
  ): Promise<TirVmStateCommandResult> {
    const group = pickUpdateGroup(options);
    const timeoutMs = readWaitTimeout(options, VM_DEFAULT_WAIT_TIMEOUT);
    const task = await this.task(vmId, options, timeoutMs, {});
    switch (group.kind) {
      case 'name':
        return await rename(task, group.name);
      case 'post_commit_behavior':
        return await changePostCommitBehavior(
          task,
          group.behavior,
          options.force
        );
      case 'billing':
        return await convertToCommitted(task, group.billing, options.force);
    }
  }

  async upgrade(
    vmId: string,
    options: TirVmUpgradeOptions
  ): Promise<TirVmStateCommandResult> {
    const timeoutMs = readWaitTimeout(options, VM_DEFAULT_WAIT_TIMEOUT);
    const task = await this.task(vmId, options, timeoutMs, {});
    return await upgradePlan(task, options);
  }

  async resize(
    vmId: string,
    options: TirVmResizeOptions
  ): Promise<TirVmStateCommandResult> {
    const size = normalizeMinimumInteger(
      options.disk,
      'Disk size',
      '--disk',
      1
    );
    const context = await this.read(vmId, options, { write: true });
    const current = context.raw.disk_size_in_gb ?? 0;
    const base = {
      action: 'resize' as const,
      vm_id: context.ref.id,
      waited: false
    };
    if (size === current) {
      return {
        ...base,
        changed: false,
        disk_size_gb: current,
        item: toTirNotebookItem(context.raw)
      };
    }
    assertResizeDisk(current, size);

    try {
      await context.client.resizeDisk(context.ref.id, size);
    } catch (error: unknown) {
      throw explainWriteError(error, context.ref.id);
    }
    return {
      ...base,
      changed: true,
      disk_size_gb: size,
      item: await reread(context),
      warnings: diskResizeWarnings(context.raw, 'VM')
    };
  }

  async start(
    vmId: string,
    options: TirVmStateOptions
  ): Promise<TirVmStateCommandResult> {
    const timeoutMs = readWaitTimeout(options, VM_DEFAULT_WAIT_TIMEOUT);
    const context = await this.read(vmId, options, {
      allowRecoveryMode: true,
      write: true
    });
    if (RUNNING_STATUSES.includes(toTirStatus(context.raw.status))) {
      return unchanged('start', context.raw);
    }
    assertHourlyForPower(context.raw, context.ref.id);
    return await this.runStateAction(
      context,
      'start',
      'running',
      pollInterval(this.runtime, RUN_INTERVAL_MS),
      timeoutMs
    );
  }

  async stop(
    vmId: string,
    options: TirVmStateOptions
  ): Promise<TirVmStateCommandResult> {
    const timeoutMs = readWaitTimeout(options, VM_STOP_WAIT_TIMEOUT);
    const context = await this.read(vmId, options, {
      allowBlocked: true,
      allowRecoveryMode: true,
      write: true
    });
    if (STOPPED_STATUSES.includes(toTirStatus(context.raw.status))) {
      return { ...unchanged('stop', context.raw), cancelled: false };
    }
    assertHourlyForPower(context.raw, context.ref.id);
    // Only a stop that loses data asks: local NVMe is erased.
    if (
      (context.raw.node_local_storage ?? 0) > 0 &&
      !(await this.confirm(
        options.force,
        `Stop VM ${context.ref.id}? Its local NVMe storage at /mnt/local is erased.`
      ))
    ) {
      return { ...unchanged('stop', context.raw), cancelled: true };
    }
    return {
      ...(await this.runStateAction(
        context,
        'stop',
        'stopped',
        pollInterval(this.runtime, STOP_INTERVAL_MS),
        timeoutMs
      )),
      cancelled: false
    };
  }

  async restart(
    vmId: string,
    options: TirVmStateOptions
  ): Promise<TirVmStateCommandResult> {
    const timeoutMs = readWaitTimeout(options, VM_DEFAULT_WAIT_TIMEOUT);
    const context = await this.read(vmId, options, { write: true });
    const status = toTirStatus(context.raw.status);
    if (NOT_RUNNING_STATUSES.includes(status)) {
      throw vmError(
        'TIR_NOT_RUNNING',
        `VM ${context.ref.id} is stopped.`,
        `Start it with \`${formatTirCommand(`vm start ${context.ref.id}`)}\`.`
      );
    }
    return await this.runStateAction(
      context,
      'restart',
      'restarted',
      pollInterval(this.runtime, RUN_INTERVAL_MS),
      timeoutMs
    );
  }

  async relaunch(
    vmId: string,
    options: TirVmStateOptions
  ): Promise<TirVmStateCommandResult> {
    const timeoutMs = readWaitTimeout(options, VM_DEFAULT_WAIT_TIMEOUT);
    const context = await this.read(vmId, options, { write: true });
    if (
      context.raw.launch_flow !== 'temporal' ||
      context.raw.progress?.can_relaunch !== true
    ) {
      throw vmError(
        'TIR_VM_NOT_RELAUNCHABLE',
        `VM ${context.ref.id} is ${describeTirStatus(toTirStatus(context.raw.status))}; only a failed or stuck launch can be relaunched.`,
        `Check \`${formatTirCommand(`vm get ${context.ref.id}`)}\`.`
      );
    }
    return await this.runStateAction(
      context,
      'relaunch',
      'running',
      pollInterval(this.runtime, RUN_INTERVAL_MS),
      timeoutMs
    );
  }

  async delete(
    vmId: string,
    options: TirVmDeleteOptions
  ): Promise<TirVmDeleteCommandResult> {
    const timeoutMs = readWaitTimeout(options, VM_DELETE_WAIT_TIMEOUT);
    const context = await this.read(vmId, options, {
      allowRecoveryMode: true,
      write: true
    });
    const { raw, ref } = context;
    const reserve = options.reservePublicIp === true;
    const publicIp = toTirNotebookItem(raw).public_ip;
    if (reserve && publicIp === null) {
      throw usageError(
        `VM ${ref.id} has no public IP to keep.`,
        'Leave out --reserve-public-ip.'
      );
    }

    const committed = raw.sku_details?.plan?.sku_type === 'committed';
    const question = `Delete VM ${ref.id} (${raw.name}) and its disk? The disk cannot be recovered${committed ? ', and committed time is not refunded' : ''}. Its snapshots are kept and still billed; delete them with \`${formatTirCommand('vm snapshot delete')}\`.${keptIpCharge(reserve, publicIp)}`;
    const result = {
      action: 'delete' as const,
      vm_id: ref.id,
      waited: false
    };
    if (
      !(await confirmByTypingUnlessForced(
        this.runtime,
        options.force,
        question,
        'VM name',
        raw.name
      ))
    ) {
      return { ...result, cancelled: true, reserved_public_ip: null };
    }

    try {
      await context.client.deleteNotebook(ref.id, reserve);
    } catch (error: unknown) {
      if (isAlreadyDeleting(error)) {
        this.runtime.stderr.write(
          `VM ${ref.id} is already being deleted.${reserve ? ` This command did not keep its public IP ${publicIp}; check \`${formatTirCommand('reserved-ip list')}\` to see whether the first delete did.` : ''}\n`
        );
        if (timeoutMs !== undefined) {
          await afterWrite(ref.id, () =>
            waitForGone(
              this.runtime,
              context,
              pollInterval(this.runtime, DELETE_INTERVAL_MS),
              timeoutMs
            )
          );
          return {
            ...result,
            cancelled: false,
            reserved_public_ip: null,
            waited: true
          };
        }
        return {
          ...result,
          cancelled: false,
          reserved_public_ip: null
        };
      }
      throw reserve
        ? explainKeptIpRefusal(error, `VM ${ref.id} was not deleted`)
        : error;
    }

    if (timeoutMs !== undefined) {
      await afterWrite(ref.id, () =>
        waitForGone(
          this.runtime,
          context,
          pollInterval(this.runtime, DELETE_INTERVAL_MS),
          timeoutMs
        )
      );
    }
    return {
      ...result,
      cancelled: false,
      reserved_public_ip: reserve ? publicIp : null,
      waited: timeoutMs !== undefined
    };
  }

  async vpcAttach(
    vmId: string,
    options: TirVmVpcChangeOptions
  ): Promise<TirVmVpcChangeCommandResult> {
    return await vpcAttach(
      () =>
        this.task(vmId, options, undefined, {
          allowBlocked: true,
          allowLocked: true
        }),
      options
    );
  }

  async vpcDetach(
    vmId: string,
    options: TirVmVpcChangeOptions
  ): Promise<TirVmVpcChangeCommandResult> {
    return await vpcDetach(
      () =>
        this.task(vmId, options, undefined, {
          allowBlocked: true,
          allowLocked: true
        }),
      options
    );
  }

  async sshKeyAttach(
    vmId: string,
    options: TirVmSshKeyOptions
  ): Promise<TirVmSshKeyChangeCommandResult> {
    return await sshKeyAttach(
      () =>
        this.task(vmId, options, undefined, {
          allowRecoveryMode: true
        }),
      options
    );
  }

  async sshKeyDetach(
    vmId: string,
    options: TirVmSshKeyOptions
  ): Promise<TirVmSshKeyChangeCommandResult> {
    return await sshKeyDetach(
      () =>
        this.task(vmId, options, undefined, {
          allowRecoveryMode: true
        }),
      options
    );
  }

  async securityGroupList(
    vmId: string,
    options: TirVmContextOptions
  ): Promise<TirVmSecurityGroupListCommandResult> {
    // A list is a read: it works on a locked, blocked or recovery-mode VM.
    const context = await this.read(vmId, options);
    return await securityGroupList(context);
  }

  async alertList(
    vmId: string,
    options: TirVmContextOptions
  ): Promise<TirVmSideListCommandResult> {
    return await alertList(await this.read(vmId, options));
  }

  async datasetList(
    vmId: string,
    options: TirVmContextOptions
  ): Promise<TirVmSideListCommandResult> {
    return await datasetList(await this.read(vmId, options));
  }

  async pfsList(
    vmId: string,
    options: TirVmContextOptions
  ): Promise<TirVmSideListCommandResult> {
    return await pfsList(await this.read(vmId, options));
  }

  async sfsList(
    vmId: string,
    options: TirVmContextOptions
  ): Promise<TirVmSideListCommandResult> {
    return await sfsList(await this.read(vmId, options));
  }

  async securityGroupAttach(
    vmId: string,
    options: TirVmSecurityGroupOptions
  ): Promise<TirVmSecurityGroupChangeCommandResult> {
    return await securityGroupAttach(
      () =>
        this.task(vmId, options, undefined, {
          allowRecoveryMode: true
        }),
      options
    );
  }

  async securityGroupDetach(
    vmId: string,
    options: TirVmSecurityGroupOptions
  ): Promise<TirVmSecurityGroupChangeCommandResult> {
    return await securityGroupDetach(
      () =>
        this.task(vmId, options, undefined, {
          allowRecoveryMode: true
        }),
      options
    );
  }

  async reservedIpAttach(
    vmId: string,
    options: TirVmReservedIpOptions
  ): Promise<TirVmReservedIpChangeCommandResult> {
    return await reservedIpAttach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async reservedIpDetach(
    vmId: string,
    options: TirVmReservedIpOptions
  ): Promise<TirVmReservedIpChangeCommandResult> {
    return await reservedIpDetach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async publicIpDetach(
    vmId: string,
    options: TirVmContextOptions & TirVmForceOptions
  ): Promise<TirVmPublicIpDetachCommandResult> {
    const task = await this.task(vmId, options, undefined, {});
    return await publicIpDetach(task, options.force);
  }

  async datasetAttach(
    vmId: string,
    options: TirVmDatasetOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await datasetAttach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async datasetDetach(
    vmId: string,
    options: TirVmDatasetOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await datasetDetach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async sfsAttach(
    vmId: string,
    options: TirVmMountOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await sfsAttach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async sfsDetach(
    vmId: string,
    options: TirVmMountOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await sfsDetach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async pfsAttach(
    vmId: string,
    options: TirVmMountOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await pfsAttach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async pfsDetach(
    vmId: string,
    options: TirVmMountOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await pfsDetach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async alertAttach(
    vmId: string,
    options: TirVmAlertOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await alertAttach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async alertDetach(
    vmId: string,
    options: TirVmAlertOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await alertDetach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async startupScriptAttach(
    vmId: string,
    options: TirVmStartupScriptOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await startupScriptAttach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  async startupScriptDetach(
    vmId: string,
    options: TirVmStartupScriptOptions
  ): Promise<TirVmSideChangeCommandResult> {
    return await startupScriptDetach(
      () => this.task(vmId, options, undefined, {}),
      options
    );
  }

  private async runStateAction(
    context: Pick<TirVmTask, 'client' | 'credentials' | 'raw' | 'ref'>,
    action: 'relaunch' | 'restart' | 'start' | 'stop',
    goal: TirVmGoal,
    intervalMs: number,
    timeoutMs: number | undefined
  ): Promise<TirVmStateCommandResult> {
    try {
      await context.client.runAction(context.ref.id, action);
    } catch (error: unknown) {
      // Another caller got there first: the API refuses with 412.
      const already = ALREADY_STATUSES[action];
      if (
        already !== undefined &&
        error instanceof AppError &&
        error.httpStatus === 412
      ) {
        const now = await context.client.getNotebook(context.ref.id);
        if (already.includes(toTirStatus(now.status))) {
          return unchanged(action, now);
        }
      }
      throw explainWriteError(error, context.ref.id);
    }
    return {
      action,
      changed: true,
      item: await settle(this.runtime, context, goal, intervalMs, timeoutMs),
      vm_id: context.ref.id,
      waited: timeoutMs !== undefined
    };
  }

  private async task(
    vmId: string,
    options: TirVmContextOptions,
    timeoutMs: number | undefined,
    readOptions: ReadComputeOptions
  ): Promise<TirVmTask> {
    const context = await this.read(vmId, options, {
      ...readOptions,
      write: true
    });
    return {
      ...context,
      confirm: (force, question) => this.confirm(force, question),
      runtime: this.runtime,
      timeoutMs,
      wait: (goal) =>
        afterWrite(context.ref.id, () =>
          waitFor(
            this.runtime,
            context,
            goal,
            pollInterval(this.runtime, RUN_INTERVAL_MS),
            timeoutMs ?? Number.POSITIVE_INFINITY
          )
        )
    };
  }

  private async read(
    vmId: string,
    options: TirVmContextOptions,
    readOptions: ReadComputeOptions = {}
  ): Promise<Pick<TirVmTask, 'client' | 'credentials' | 'raw' | 'ref'>> {
    const id = normalizePositiveId(vmId, 'VM ID', '<vmId>');
    const credentials = await this.credentials(options);
    const client = this.runtime.createTirNotebookClient(credentials);
    const ref = toRef(credentials, id);
    const raw = await readCompute(client, ref, readOptions);
    return { client, credentials, raw, ref };
  }

  private async confirm(
    force: boolean | undefined,
    question: string
  ): Promise<boolean> {
    return await confirmUnlessForced(this.runtime, force, question);
  }

  private async credentials(
    options: TirVmContextOptions
  ): Promise<ResolvedTirCredentials> {
    return await resolveStoredTirCredentials(
      this.runtime.store,
      options,
      'project'
    );
  }
}

function toRef(credentials: ResolvedTirCredentials, id: number): TirComputeRef {
  return {
    id,
    kind: 'vm',
    location: credentials.location ?? '',
    projectId: credentials.project_id ?? ''
  };
}

function isBatch(
  value: TirNotebookApiItem | TirNotebookBatchCreateApiItem
): value is TirNotebookBatchCreateApiItem {
  return 'created' in value;
}

// The API compares status in its own spelling ("Saving Image"); --status
// takes the normalized values every TIR table uses.
const VM_RAW_STATUSES: Record<string, string> = {
  backing_up: 'Backing Up',
  done: 'Done',
  pending: 'Pending',
  queuing: 'queuing',
  ready: 'ready',
  restoring: 'Restoring',
  saving_image: 'Saving Image',
  stopped: 'stopped',
  terminating: 'terminating',
  waiting: 'waiting'
};

function rawVmStatuses(value: string): string {
  const parts = value
    .split(',')
    .map((part) => toTirStatus(part.trim()))
    .filter((part) => part !== '');
  if (parts.length === 0) {
    throw usageError(
      '--status needs at least one status value.',
      'Pass --status ready, or a comma list such as ready,stopped.'
    );
  }
  return parts.map((part) => VM_RAW_STATUSES[part] ?? part).join(',');
}

// For load balancer targets: a VM's name, the name the load balancer
// addresses it by, and its status. The caller checks the status.
export async function getVmRef(
  client: TirNotebookClient,
  ref: { id: number; location: string; projectId: string }
): Promise<TirVmRef> {
  return toVmRef(await readCompute(client, { ...ref, kind: 'vm' }));
}

// Every VM's reference, to show which VM a load balancer target is.
export async function listVmRefs(
  client: TirNotebookClient
): Promise<TirVmRef[]> {
  return (await client.listNotebooks('vm')).map(toVmRef);
}

function toVmRef(
  raw: TirNotebookApiItem & { slug_name?: string | null }
): TirVmRef {
  return {
    id: raw.id,
    name: raw.name,
    slug_name: raw.slug_name ?? null,
    status: toTirStatus(raw.status)
  };
}
