import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId
} from '../../core/normalize.js';
import { parseWaitTimeout, sleep, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatDeleteAtTermQuestion,
  formatHourlyRate,
  formatTirCommand,
  rebuildError,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus,
  publicText,
  waitForDeleted
} from '../api.js';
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
import type { TirPlanItem } from '../plan/index.js';
import { getVpc } from '../vpc/index.js';
import {
  alertAttach,
  alertDetach,
  alertList,
  datasetAttach,
  datasetDetach,
  datasetList,
  pfsAttach,
  pfsDetach,
  pfsList,
  publicIpDetach,
  reservedIpAttach,
  reservedIpDetach,
  securityGroupAttach,
  securityGroupDetach,
  securityGroupList,
  sfsAttach,
  sfsDetach,
  sfsList,
  sshKeyAttach,
  sshKeyDetach,
  startupScriptAttach,
  startupScriptDetach
} from './attach.js';
import {
  assertHourly,
  assertHourlyForPower,
  assertResizeDisk,
  chargeQuestion,
  committedPlanRequest,
  committedPriceId,
  describeTirStatus,
  explainWriteError,
  findCommittedPrice,
  findHourlyPlan,
  findPlanOfPrice,
  imageVersionOf,
  listVmPlans,
  normalizeBilling,
  normalizeVmName,
  usageError,
  vmError,
  type CommittedChoice,
  type NormalizedBilling
} from './checks.js';
import { prepareCreate, readCreateFlags } from './create.js';
import type {
  TirVmAlertOptions,
  TirVmBilling,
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
  TirVmUpdateChange,
  TirVmUpdateOptions,
  TirVmUpgradeOptions,
  TirVmWaitOptions,
  TirVmVpcChangeCommandResult,
  TirVmVpcChangeOptions
} from './types.js';

export const VM_DEFAULT_WAIT_TIMEOUT = '20m';
export const VM_STOP_WAIT_TIMEOUT = '5m';
export const VM_DELETE_WAIT_TIMEOUT = '10m';
export const VM_VPC_WAIT_TIMEOUT = '10m';

const RUN_INTERVAL_MS = 10_000;
const STOP_INTERVAL_MS = 5_000;
const DELETE_INTERVAL_MS = 5_000;
const VPC_INTERVAL_MS = 10_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const CAPACITY_NOTE = 'A VM waiting for capacity can take hours to start.';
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
                  this.waitFor(
                    { client, ref: { ...ref, id: row.id } },
                    'running',
                    this.intervalMs(RUN_INTERVAL_MS),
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
      this.intervalMs(RUN_INTERVAL_MS),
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
        this.intervalMs(STOP_INTERVAL_MS),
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
      this.intervalMs(RUN_INTERVAL_MS),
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
      this.intervalMs(RUN_INTERVAL_MS),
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
    const question = `Delete VM ${ref.id} (${raw.name}) and its disk? The disk cannot be recovered${committed ? ', and committed time is not refunded' : ''}. Its snapshots are kept and still billed; delete them with \`${formatTirCommand('vm snapshot delete')}\`.${reserve ? ` Keeping its public IP ${publicIp} charges one month now and is billed monthly until you release it.` : ''}`;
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
        this.runtime.stderr.write(`VM ${ref.id} is already being deleted.\n`);
        if (timeoutMs !== undefined) {
          await afterWrite(ref.id, () =>
            this.waitForGone(
              context,
              this.intervalMs(DELETE_INTERVAL_MS),
              timeoutMs
            )
          );
          return {
            ...result,
            cancelled: false,
            reserved_public_ip: reserve ? publicIp : null,
            waited: true
          };
        }
        return {
          ...result,
          cancelled: false,
          reserved_public_ip: reserve ? publicIp : null
        };
      }
      throw explainDeleteError(error, reserve);
    }

    if (timeoutMs !== undefined) {
      await afterWrite(ref.id, () =>
        this.waitForGone(
          context,
          this.intervalMs(DELETE_INTERVAL_MS),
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
    const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
    const timeoutMs = readWaitTimeout(options, VM_VPC_WAIT_TIMEOUT);
    const context = await this.read(vmId, options, {
      allowBlocked: true,
      allowLocked: true,
      write: true
    });
    const id = context.ref.id;
    const vpc = await getVpc(
      this.runtime.createTirVpcClient(context.credentials),
      vpcId
    );
    if (context.raw.tir_vpc?.vpc_id === vpcId) {
      const item = toTirNotebookItem(context.raw);
      return {
        action: 'vpc-attach',
        cancelled: false,
        done_ids: [],
        private_ip: item.private_ip,
        status: item.vpc?.status ?? null,
        vm_id: id,
        vpc_ids: [vpcId],
        warnings: [`VM ${id} is already on VPC ${vpcId}.`]
      };
    }

    const running = isRunning(context.raw);
    if (
      running &&
      !(await this.confirm(
        options.force,
        `Attach VPC ${vpcId} to VM ${id}? This restarts the VM.`
      ))
    ) {
      return {
        action: 'vpc-attach',
        cancelled: true,
        done_ids: [],
        private_ip: toTirNotebookItem(context.raw).private_ip,
        status: toTirNotebookItem(context.raw).vpc?.status ?? null,
        vm_id: id,
        vpc_ids: [vpcId]
      };
    }

    try {
      await this.runtime
        .createTirVpcClient(context.credentials)
        .attachResource(vpcId, {
          resource_id: id,
          resource_type: 'vm',
          ...(vpc.subnet_id === null ? {} : { subnet_id: vpc.subnet_id })
        });
    } catch (error: unknown) {
      throw explainVpcChangeError(
        error,
        vpcId,
        context.credentials.location,
        'attach'
      );
    }
    return await this.vpcResult(
      context,
      'vpc-attach',
      vpcId,
      true,
      timeoutMs,
      running ? ['This restarts the VM.'] : []
    );
  }

  async vpcDetach(
    vmId: string,
    options: TirVmVpcChangeOptions
  ): Promise<TirVmVpcChangeCommandResult> {
    const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
    const timeoutMs = readWaitTimeout(options, VM_VPC_WAIT_TIMEOUT);
    const context = await this.read(vmId, options, {
      allowBlocked: true,
      allowLocked: true,
      write: true
    });
    const id = context.ref.id;
    if (context.raw.tir_vpc?.vpc_id !== vpcId) {
      throw vmError(
        'TIR_VM_VPC_NOT_ATTACHED',
        `VM ${id} is not on VPC ${vpcId}.`,
        `Run \`${formatTirCommand(`vm get ${id}`)}\` to see its VPC.`
      );
    }

    const running = isRunning(context.raw);
    const confirmed = await this.confirm(
      options.force,
      `Detach VPC ${vpcId} from VM ${id}? The VM returns to the project's private network.${running ? ' This restarts the VM.' : ''}`
    );
    if (!confirmed) {
      const item = toTirNotebookItem(context.raw);
      return {
        action: 'vpc-detach',
        cancelled: true,
        done_ids: [],
        private_ip: item.private_ip,
        status: item.vpc?.status ?? null,
        vm_id: id,
        vpc_ids: [vpcId],
        ...(running ? { warnings: ['This restarts the VM.'] } : {})
      };
    }

    try {
      await this.runtime
        .createTirVpcClient(context.credentials)
        .detachResource(vpcId, { resource_id: id, resource_type: 'vm' });
    } catch (error: unknown) {
      throw explainVpcChangeError(
        error,
        vpcId,
        context.credentials.location,
        'detach'
      );
    }
    return await this.vpcResult(
      context,
      'vpc-detach',
      vpcId,
      false,
      timeoutMs,
      running ? ['This restarts the VM.'] : []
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
    // A list is a read: it works on a locked, blocked or recovery-mode VM,
    // where the backend keeps GETs open.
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

  // Polls the VM by id until it reaches the goal.
  async waitFor(
    context: Pick<TirVmTask, 'client' | 'ref'>,
    goal: TirVmGoal,
    intervalMs: number,
    timeoutMs: number
  ): Promise<TirNotebookItem> {
    if (goal === 'restarted') {
      // The action returns before the status changes; give it one interval
      // so a stale "ready" read is not taken as done.
      await sleep(intervalMs);
    }
    const { id } = context.ref;
    let reads = 0;
    let sawActive = false;
    const result = await waitForStatus({
      describe: (item: TirNotebookItem) => describeVmWait(item),
      isDone: (item) =>
        goal === 'stopped'
          ? item.status === 'stopped'
          : item.status === 'ready' &&
            (goal !== 'restarted' || item.progress?.stage !== 'restarting'),
      isFailed: (item) => isFailedStatus(goal, item.status, reads, sawActive),
      label: `VM ${id}`,
      poll: { intervalMs, timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: async () => {
        const item = toTirNotebookItem(await context.client.getNotebook(id));
        reads += 1;
        sawActive ||= ['ready', 'waiting'].includes(item.status);
        return item;
      }
    });

    if (result === undefined) {
      throw tirWaitTimeoutError({
        id,
        note: CAPACITY_NOTE,
        noun: 'VM',
        product: 'vm'
      });
    }
    if (result.failed) {
      const reason = result.value.progress?.reason;
      throw vmError(
        'TIR_VM_FAILED',
        `VM ${id} ${describeTirStatus(result.value.status)}.${reason === null || reason === undefined ? '' : ` ${reason}`}`,
        `Retry the launch with \`${formatTirCommand(`vm relaunch ${id}`)}\`, or create a new VM.`
      );
    }
    return result.value;
  }

  private async vpcResult(
    context: Pick<TirVmTask, 'client' | 'ref'>,
    action: 'vpc-attach' | 'vpc-detach',
    vpcId: number,
    attached: boolean,
    timeoutMs: number | undefined,
    warnings: string[]
  ): Promise<TirVmVpcChangeCommandResult> {
    const item = await afterWrite(vpcId, async () =>
      timeoutMs === undefined
        ? toTirNotebookItem(await context.client.getNotebook(context.ref.id))
        : await this.waitForVpc(
            context,
            attached,
            this.intervalMs(VPC_INTERVAL_MS),
            timeoutMs
          )
    );
    return {
      action,
      cancelled: false,
      done_ids: [vpcId],
      private_ip: item.private_ip,
      status: action === 'vpc-attach' ? (item.vpc?.status ?? null) : null,
      vm_id: context.ref.id,
      vpc_ids: [vpcId],
      ...(warnings.length === 0 ? {} : { warnings })
    };
  }

  private async waitForVpc(
    context: Pick<TirVmTask, 'client' | 'ref'>,
    attached: boolean,
    intervalMs: number,
    timeoutMs: number
  ): Promise<TirNotebookItem> {
    const { id } = context.ref;
    const result = await waitForStatus({
      describe: (item: TirNotebookItem) =>
        item.vpc === null
          ? item.status
          : `${item.status}, VPC ${item.vpc.status}`,
      isDone: (item) =>
        attached
          ? item.status === 'ready' &&
            item.vpc?.status === 'attached' &&
            item.private_ip !== null
          : item.status === 'ready' &&
            item.vpc === null &&
            item.private_ip !== null,
      // An attachment settles only on reads and never fails, so a wait ends
      // by success or timeout.
      isFailed: () => false,
      label: `VM ${id}`,
      poll: { intervalMs, timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: async () => toTirNotebookItem(await context.client.getNotebook(id))
    });
    if (result === undefined) {
      throw new CliError(
        `VM ${id} is still ${attached ? 'attaching to' : 'detaching from'} its VPC.`,
        {
          code: 'TIR_WAIT_TIMEOUT',
          details: [`VM ID: ${id}`],
          exitCode: EXIT_CODES.general,
          suggestion: `Check \`${formatTirCommand(`vm get ${id}`)}\` to see the VPC status.`
        }
      );
    }
    return result.value;
  }

  private async waitForGone(
    context: Pick<TirVmTask, 'client' | 'ref'>,
    intervalMs: number,
    timeoutMs: number
  ): Promise<void> {
    const { id } = context.ref;
    await waitForDeleted({
      label: `VM ${id}`,
      poll: { intervalMs, timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: () => context.client.getNotebook(id),
      timeout: {
        message: `VM ${id} is still being deleted.`,
        suggestion: `Billing stopped when the delete began. Check \`${formatTirCommand(`vm get ${id}`)}\`.`
      }
    });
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
      item: await this.settle(context, goal, intervalMs, timeoutMs),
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
          this.waitFor(
            context,
            goal,
            this.intervalMs(RUN_INTERVAL_MS),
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

  // After a write went through: wait for the goal, or read the VM once.
  private async settle(
    context: Pick<TirVmTask, 'client' | 'ref'>,
    goal: TirVmGoal,
    intervalMs: number,
    timeoutMs: number | undefined
  ): Promise<TirNotebookItem> {
    return await afterWrite(context.ref.id, async () =>
      timeoutMs === undefined
        ? toTirNotebookItem(await context.client.getNotebook(context.ref.id))
        : await this.waitFor(context, goal, intervalMs, timeoutMs)
    );
  }

  private intervalMs(fallback: number): number {
    return this.runtime.pollIntervalMs ?? readTestPollIntervalMs() ?? fallback;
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

type UpdateGroup =
  | {
      behavior: 'auto-renew' | 'delete' | 'hourly';
      kind: 'post_commit_behavior';
    }
  | { billing: NormalizedBilling; kind: 'billing' }
  | { kind: 'name'; name: string };

function pickUpdateGroup(options: TirVmUpdateOptions): UpdateGroup {
  const groups: UpdateGroup[] = [];
  if (options.name !== undefined) {
    groups.push({ kind: 'name', name: normalizeVmName(options.name) });
  }
  const billingGroup = readBillingGroup(options);
  if (billingGroup !== undefined) {
    groups.push(billingGroup);
  }
  const [group] = groups;
  if (group === undefined || groups.length > 1) {
    throw usageError(
      group === undefined
        ? 'Nothing to update.'
        : 'Change one thing at a time.',
      'Pass one of --name, --billing-type committed --committed-plan-id <id>, or --post-commit-behavior <behavior>.'
    );
  }
  return group;
}

function readBillingGroup(
  options: TirVmUpdateOptions
): UpdateGroup | undefined {
  if (
    options.billingType === undefined &&
    options.committedPlanId === undefined
  ) {
    return options.postCommitBehavior === undefined
      ? undefined
      : { behavior: options.postCommitBehavior, kind: 'post_commit_behavior' };
  }
  const billing = normalizeBilling(options);
  if (billing === undefined) {
    throw usageError(
      'update converts an hourly VM to committed billing only.',
      'Pass --billing-type committed --committed-plan-id <id>.'
    );
  }
  return { billing, kind: 'billing' };
}

async function rename(
  task: TirVmTask,
  name: string
): Promise<TirVmStateCommandResult> {
  if (name === task.raw.name) {
    return updateResult(task, 'name', false, toTirNotebookItem(task.raw));
  }
  const taken = (await task.client.listNotebooks()).some(
    (notebook) => notebook.id !== task.ref.id && notebook.name === name
  );
  if (taken) {
    throw vmError(
      'TIR_VM_NAME_TAKEN',
      `A VM or container named ${name} already exists in this location.`,
      'Pick another --name.'
    );
  }
  try {
    await task.client.runAction(task.ref.id, 'rename', { name });
  } catch (error: unknown) {
    throw explainWriteError(error, task.ref.id);
  }
  return updateResult(task, 'name', true, await reread(task));
}

async function changePostCommitBehavior(
  task: TirVmTask,
  behavior: 'auto-renew' | 'delete' | 'hourly',
  force: boolean | undefined
): Promise<TirVmStateCommandResult> {
  const { id } = task.ref;
  const committedId = committedPriceId(task.raw);
  if (committedId === undefined) {
    throw usageError(
      `VM ${id} is on hourly billing.`,
      'Use --billing-type committed --committed-plan-id <id> to convert first.'
    );
  }
  const item = toTirNotebookItem(task.raw);
  if (item.committed?.post_commit_behavior === behavior) {
    return updateResult(task, 'post_commit_behavior', false, item);
  }
  if (
    behavior === 'delete' &&
    !(await task.confirm(
      force,
      formatDeleteAtTermQuestion(`VM ${id}`, item.committed?.ends_at)
    ))
  ) {
    return cancelled(task, 'update', 'post_commit_behavior');
  }

  const hourlyPlanId =
    behavior === 'hourly' ? await hourlyPlanOf(task, committedId) : null;
  const body = committedPlanRequest({
    committedPlanId: committedId,
    days: null,
    hourlyPlanId,
    postCommitBehavior: behavior,
    price: null
  });
  try {
    await task.client.updatePlan(id, body);
  } catch (error: unknown) {
    throw explainWriteError(error, id);
  }
  return updateResult(task, 'post_commit_behavior', true, await reread(task));
}

async function convertToCommitted(
  task: TirVmTask,
  billing: NormalizedBilling,
  force: boolean | undefined
): Promise<TirVmStateCommandResult> {
  const { id } = task.ref;
  assertHourly(task.raw, id);
  const plan = await currentPlan(task);
  const choice = findCommittedPrice(
    plan,
    billing.committedPlanId ?? 0,
    billing.postCommitBehavior
  );
  const status = toTirStatus(task.raw.status);
  const startsAfter = ['stopped', 'terminating', 'error'].includes(status);
  const question = `${startsAfter ? `VM ${id} ${describeTirStatus(status)}; converting it also starts it. ` : ''}${chargeQuestion(plan, choice)}`;
  if (!(await task.confirm(force, question))) {
    return cancelled(task, 'update', 'billing');
  }

  try {
    await task.client.updatePlan(id, committedPlanRequest(choice));
  } catch (error: unknown) {
    throw explainWriteError(error, id);
  }
  const waits = startsAfter && task.timeoutMs !== undefined;
  return {
    ...updateResult(
      task,
      'billing',
      true,
      waits ? await task.wait('running') : await reread(task)
    ),
    billing: toBilling(choice),
    waited: waits
  };
}

async function upgradePlan(
  task: TirVmTask,
  options: TirVmUpgradeOptions
): Promise<TirVmStateCommandResult> {
  const planId = normalizePositiveId(options.planId, 'Plan ID', '--plan-id');
  const billing = normalizeBilling(options);
  const { id } = task.ref;
  assertHourly(task.raw, id);
  if (planId === task.raw.sku_details?.plan?.sku_item_price_id) {
    if (billing !== undefined) {
      throw usageError(
        `Plan ${planId} is already this VM's plan.`,
        `Convert it with \`${formatTirCommand(`vm update ${id} --billing-type committed --committed-plan-id <id>`)}\`.`
      );
    }
    return { ...unchanged('upgrade', task.raw), cancelled: false };
  }
  if (toTirStatus(task.raw.status) !== 'stopped') {
    throw vmError(
      'TIR_VM_NOT_STOPPED',
      `VM ${id} must be stopped to change its plan.`,
      `Stop it with \`${formatTirCommand(`vm stop ${id} --wait`)}\`, then run the upgrade again.`
    );
  }

  const versionId = imageVersionOf(task.raw);
  const plan = findHourlyPlan(
    await listVmPlans(
      task.runtime.createTirPlanClient(task.credentials),
      versionId
    ),
    planId,
    versionId
  );
  const choice =
    billing === undefined
      ? undefined
      : findCommittedPrice(
          plan,
          billing.committedPlanId ?? 0,
          billing.postCommitBehavior
        );
  const question = `VM ${id} moves to plan ${plan.name} and starts, ${
    choice === undefined
      ? `billed at ${formatHourlyRate(plan.hourly?.price, plan.currency, 'VM')}. Continue?`
      : `billed on the new plan. ${chargeQuestion(plan, choice)}`
  }`;
  if (!(await task.confirm(options.force, question))) {
    return cancelled(task, 'upgrade');
  }

  try {
    await task.client.updatePlan(
      id,
      choice === undefined
        ? { sku_item_price_id: planId }
        : committedPlanRequest(choice)
    );
  } catch (error: unknown) {
    throw explainWriteError(error, id);
  }
  return {
    action: 'upgrade',
    cancelled: false,
    changed: true,
    item:
      task.timeoutMs === undefined
        ? await reread(task)
        : await task.wait('running'),
    vm_id: id,
    waited: task.timeoutMs !== undefined,
    ...(choice === undefined ? {} : { billing: toBilling(choice) })
  };
}

async function currentPlan(task: TirVmTask): Promise<TirPlanItem> {
  const priceId = task.raw.sku_details?.plan?.sku_item_price_id;
  const plans = await listVmPlans(
    task.runtime.createTirPlanClient(task.credentials),
    imageVersionOf(task.raw)
  );
  const plan = plans.find((candidate) => candidate.hourly?.plan_id === priceId);
  if (plan === undefined) {
    throw vmError(
      'TIR_VM_PLAN_NOT_OFFERED',
      `The plan of VM ${task.ref.id} is not offered any more.`,
      `Move it to a listed plan with \`${formatTirCommand(`vm upgrade ${task.ref.id} --plan-id <planId>`)}\` first.`
    );
  }
  return plan;
}

async function hourlyPlanOf(
  task: TirVmTask,
  committedId: number
): Promise<number> {
  const plans = await listVmPlans(
    task.runtime.createTirPlanClient(task.credentials),
    imageVersionOf(task.raw)
  );
  const hourly = findPlanOfPrice(plans, committedId)?.hourly?.plan_id;
  if (hourly === undefined) {
    throw vmError(
      'TIR_VM_PLAN_NOT_OFFERED',
      `The hourly plan of VM ${task.ref.id} is not offered any more.`,
      'Pick auto-renew or delete instead.'
    );
  }
  return hourly;
}

async function reread(
  task: Pick<TirVmTask, 'client' | 'ref'>
): Promise<TirNotebookItem> {
  return await afterWrite(task.ref.id, async () =>
    toTirNotebookItem(await task.client.getNotebook(task.ref.id))
  );
}

function updateResult(
  task: TirVmTask,
  change: TirVmUpdateChange,
  changed: boolean,
  item: TirNotebookItem
): TirVmStateCommandResult {
  return {
    action: 'update',
    cancelled: false,
    change,
    changed,
    item,
    vm_id: task.ref.id,
    waited: false
  };
}

function unchanged(
  action: 'restart' | 'relaunch' | 'start' | 'stop' | 'update' | 'upgrade',
  raw: TirNotebookApiItem
): TirVmStateCommandResult {
  return {
    action,
    changed: false,
    item: toTirNotebookItem(raw),
    vm_id: raw.id,
    waited: false
  };
}

function cancelled(
  task: TirVmTask,
  action: 'update' | 'upgrade',
  change?: TirVmUpdateChange
): TirVmStateCommandResult {
  return {
    ...unchanged(action, task.raw),
    cancelled: true,
    ...(change === undefined ? {} : { change })
  };
}

function toBilling(choice: CommittedChoice): TirVmBilling {
  return {
    billing_type: 'committed',
    committed_plan_id: choice.committedPlanId,
    post_commit_behavior: choice.postCommitBehavior
  };
}

function toRef(credentials: ResolvedTirCredentials, id: number): TirComputeRef {
  return {
    id,
    kind: 'vm',
    location: credentials.location ?? '',
    projectId: credentials.project_id ?? ''
  };
}

// Status plus the launch stage and percent while they change, so a create
// shows queued, provisioning and booting rather than just "waiting" and
// "ready". The waiter prints each distinct string once.
function describeVmWait(item: TirNotebookItem): string {
  const stage = item.progress?.stage ?? null;
  const percent = item.progress?.percent ?? null;
  if (stage === null) {
    if (percent !== null) {
      return `${item.status} (${percent}%)`;
    }
    return ['queuing', 'pending'].includes(item.status)
      ? `${item.status} (waiting for capacity)`
      : item.status;
  }
  return percent === null
    ? `${item.status} (${stage})`
    : `${item.status} (${stage} ${percent}%)`;
}

// A plan change never writes "waiting", and a get can still read the old
// "stopped" for a moment, so stopped fails a start-like wait only after the
// VM was seen running or waiting, or after the third read.
function isFailedStatus(
  goal: TirVmGoal,
  status: string,
  reads: number,
  sawActive: boolean
): boolean {
  if (status === 'error') {
    return true;
  }
  if (goal === 'stopped') {
    return false;
  }
  return (
    status === 'expired' || (status === 'stopped' && (sawActive || reads > 3))
  );
}

function readWaitTimeout(
  options: TirVmWaitOptions,
  defaultTimeout: string
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout ?? defaultTimeout)
    : undefined;
}

function readTestPollIntervalMs(): number | undefined {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : undefined;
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

function isRunning(raw: TirNotebookApiItem): boolean {
  return toTirStatus(raw.status) === 'ready';
}

// An all-failed batch answers 400 with errors.failed, not a created list.
function batchFailures(
  error: unknown
): { error: unknown; name: string }[] | undefined {
  if (!(error instanceof AppError) || error.httpStatus !== 400) {
    return undefined;
  }
  const apiErrors = error.apiErrors;
  if (
    apiErrors === null ||
    typeof apiErrors !== 'object' ||
    !('failed' in apiErrors) ||
    !Array.isArray(apiErrors.failed)
  ) {
    return undefined;
  }
  return apiErrors.failed.flatMap((row) => {
    if (row === null || typeof row !== 'object') {
      return [];
    }
    const failedName = (row as { name?: unknown }).name;
    const failedError = (row as { error?: unknown }).error;
    return [{ error: failedError, name: apiText(failedName) }];
  });
}

// A failed row's error can be an object of field errors; stringify it rather
// than print "[object Object]".
function apiText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return value === undefined || value === null ? '' : JSON.stringify(value);
}

function partialCreateError(
  created: TirNotebookApiItem[],
  failed: { error: unknown; name: string }[]
): CliError {
  return new CliError(
    created.length === 0
      ? 'No VMs were launched.'
      : `Launched ${created.length} of ${created.length + failed.length} VMs.`,
    {
      code: 'TIR_VM_PARTIAL_CREATE',
      details: failed.map(
        (row) =>
          `${row.name}: ${publicText(apiText(row.error), 'TIR could not create this VM.') ?? ''}`
      ),
      doneIds: created.map((row) => row.id),
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('vm list')}\` to see what was created.`
    }
  );
}

function explainCreateError(error: unknown, name: string): unknown {
  const failures = batchFailures(error);
  if (failures !== undefined) {
    return partialCreateError([], failures);
  }
  if (error instanceof AppError && error.httpStatus === 400) {
    const text = `${tirApiText(error)} ${error.message}`;
    if (/same name already exists/i.test(text)) {
      return new CliError(
        `A VM or container named ${name} already exists in this project.`,
        {
          cause: error,
          code: 'TIR_VM_NAME_TAKEN',
          exitCode: EXIT_CODES.general,
          suggestion: 'Pick another --name.'
        }
      );
    }
    if (
      /block dataset.*cannot be attached while this vm is created|block_dataset_needs_new_flow/i.test(
        text
      )
    ) {
      return new CliError(
        'This location cannot attach disks while the VM is created.',
        {
          cause: error,
          code: 'TIR_VM_DATASET_AT_CREATE',
          exitCode: EXIT_CODES.general,
          suggestion:
            'Create the VM, then run `e2ectl tir vm dataset attach <vmId> --dataset-id <id>`.'
        }
      );
    }
  }
  return explainWriteError(error, undefined);
}

function explainDeleteError(error: unknown, reserve: boolean): unknown {
  if (reserve && error instanceof AppError && error.httpStatus === 400) {
    return rebuildError(error, {
      code: error.code,
      suggestion:
        'The VM was not deleted. Run delete without --reserve-public-ip, or free a reserved IP first.'
    });
  }
  return error;
}

function isAlreadyDeleting(error: unknown): boolean {
  return (
    error instanceof AppError &&
    error.httpStatus === 400 &&
    /already being deleted/i.test(`${tirApiText(error)} ${error.message}`)
  );
}

function explainVpcChangeError(
  error: unknown,
  vpcId: number,
  location: string | undefined,
  action: 'attach' | 'detach'
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const text = `${tirApiText(error)} ${error.message}`;
  if (error.httpStatus === 404) {
    return new CliError(
      `VPC ${vpcId} was not found in ${location ?? 'this location'}.`,
      {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand('vpc list')}\`.`
      }
    );
  }
  if (
    error.httpStatus === 412 &&
    /VPC is not available in this region/i.test(text)
  ) {
    return new CliError(
      `Private networks are not offered in ${location ?? 'this location'}.`,
      {
        cause: error,
        code: 'TIR_VM_VPC_UNAVAILABLE',
        exitCode: EXIT_CODES.general,
        suggestion: 'Use Delhi or Chennai.'
      }
    );
  }
  if (
    error.httpStatus === 400 &&
    /resource and the VPC must be in the same region/i.test(text)
  ) {
    return explainVpcChangeError(
      new AppError(
        `VPC ${vpcId} was not found in ${location ?? 'this location'}.`,
        {
          cause: error,
          code: 'TIR_NOT_FOUND',
          httpStatus: 404
        }
      ),
      vpcId,
      location,
      action
    );
  }
  if (
    error.httpStatus === 400 &&
    /not attached to this VPC/i.test(text) &&
    action === 'detach'
  ) {
    return new CliError(`VM is not on VPC ${vpcId}.`, {
      cause: error,
      code: 'TIR_VM_VPC_NOT_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('vm get <vmId>')}\` to see its VPC.`
    });
  }
  return error;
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
