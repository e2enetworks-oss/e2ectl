import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId
} from '../../core/normalize.js';
import { parseWaitTimeout, sleep, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus
} from '../api.js';
import { toTirImageItems } from '../image/index.js';
import {
  readCompute,
  toTirNotebookItem,
  type ReadComputeOptions,
  type TirComputeRef,
  type TirNotebookAction,
  type TirNotebookApiItem,
  type TirNotebookItem,
  type TirSavedImageApiItem
} from '../notebook/index.js';
import {
  assertNotSavingImage,
  describeTirStatus,
  explainWriteError,
  instanceError,
  listInstancePlans,
  nameTakenError,
  readDiskLimit,
  usageError
} from './checks.js';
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
  startupScriptDetach,
  type AttachContext
} from './attach.js';
import { prepareCreate } from './create.js';
import { toMetricItems, toLogLines } from './observe.js';
import {
  changeAddOns,
  changeImage,
  changePostCommitBehavior,
  convertToCommitted,
  pickUpdateGroup,
  rename,
  upgradePlan
} from './update.js';
import type {
  InstanceContext,
  InstanceGoal,
  InstanceTask,
  TirInstanceRuntime,
  TirInstanceAlertAttachResult,
  TirInstanceAlertIdsOptions,
  TirInstanceAlertListResult,
  TirInstanceContextOptions,
  TirInstanceCreateCommandResult,
  TirInstanceCreateOptions,
  TirInstanceDatasetAttachResult,
  TirInstanceDatasetIdsOptions,
  TirInstanceDatasetListResult,
  TirInstanceDeleteCommandResult,
  TirInstanceDeleteOptions,
  TirInstanceEventListCommandResult,
  TirInstanceGetCommandResult,
  TirInstanceImageListCommandResult,
  TirInstanceListCommandResult,
  TirInstanceLogListCommandResult,
  TirInstanceLogOptions,
  TirInstanceMetricListCommandResult,
  TirInstanceMetricOptions,
  TirInstancePfsAttachResult,
  TirInstancePfsIdsOptions,
  TirInstancePfsListResult,
  TirInstancePlanListCommandResult,
  TirInstancePlanListOptions,
  TirInstancePublicIpDetachOptions,
  TirInstancePublicIpDetachResult,
  TirInstanceReservedIpAttachResult,
  TirInstanceReservedIpIdsOptions,
  TirInstanceResizeOptions,
  TirInstanceSecurityGroupAttachResult,
  TirInstanceSecurityGroupIdsOptions,
  TirInstanceSecurityGroupListResult,
  TirInstanceSfsAttachResult,
  TirInstanceSfsIdsOptions,
  TirInstanceSfsListResult,
  TirInstanceSshKeyAttachResult,
  TirInstanceSshKeyOptions,
  TirInstanceStateCommandResult,
  TirInstanceStateOptions,
  TirInstanceStartupScriptAttachResult,
  TirInstanceStartupScriptIdsOptions,
  TirInstanceUpdateOptions,
  TirInstanceUpgradeOptions,
  TirInstanceWaitOptions,
  TirSavedImageCreateCommandResult,
  TirSavedImageCreateOptions,
  TirSavedImageDeleteCommandResult,
  TirSavedImageDeleteOptions,
  TirSavedImageItem,
  TirSavedImageListCommandResult,
  TirSavedImageRestoreCommandResult,
  TirSavedImageRestoreOptions
} from './types.js';

export const INSTANCE_DEFAULT_WAIT_TIMEOUT = '20m';
const INSTANCE_POLL_INTERVAL_MS = 10_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
// Test hook: the fake-API tests poll faster than a real instance needs.
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const DEFAULT_LOG_LINES = 1000;
const SAVED_IMAGE_NAME_PATTERN = /^[a-z0-9]+([._-]{1,2}[a-z0-9]+)*$/;
const SAVED_IMAGE_TAG_PATTERN = /^(?![.-])[A-Za-z0-9._-]*$/;
const SAVED_IMAGE_MAX_LENGTH = 128;
const RESTART_WARNING = 'This restarts the instance.';
const RESIZE_WARNING =
  'The new size can take a few minutes to show inside the instance.';
// The API sends 30 days as 1mn.
const METRIC_INTERVALS: Record<string, string> = {
  '1d': '1d',
  '1h': '1h',
  '30d': '1mn',
  '5m': '5m',
  '7d': '7d'
};
const RUNNING_STATUSES = ['ready', 'waiting', 'queuing', 'pending'];
const STOPPED_STATUSES = ['stopped', 'terminating'];
const NOT_RUNNING_STATUSES = ['stopped', 'terminating', 'expired'];

export class TirInstanceService {
  // The runtime itself, so isInteractive is read when a command runs.
  constructor(private readonly runtime: TirInstanceRuntime) {}

  async listImages(
    options: TirInstanceContextOptions
  ): Promise<TirInstanceImageListCommandResult> {
    const credentials = await this.credentials(options);
    const images = await this.runtime
      .createTirImageClient(credentials)
      .listImages({ notAppName: 'vm' });
    return { action: 'image-list', items: images.flatMap(toTirImageItems) };
  }

  async listPlans(
    options: TirInstancePlanListOptions
  ): Promise<TirInstancePlanListCommandResult> {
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
      items: await listInstancePlans(
        this.runtime.createTirPlanClient(credentials),
        imageVersionId
      )
    };
  }

  async list(
    options: TirInstanceContextOptions
  ): Promise<TirInstanceListCommandResult> {
    const credentials = await this.credentials(options);
    const notebooks = await this.runtime
      .createTirNotebookClient(credentials)
      .listNotebooks('container');
    return { action: 'list', items: notebooks.map(toTirNotebookItem) };
  }

  async get(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<TirInstanceGetCommandResult> {
    const { raw } = await this.read(instanceId, options);
    return { action: 'get', item: toTirNotebookItem(raw) };
  }

  async sshKeyAttach(
    instanceId: string,
    options: TirInstanceSshKeyOptions
  ): Promise<TirInstanceSshKeyAttachResult> {
    return await sshKeyAttach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async sshKeyDetach(
    instanceId: string,
    options: TirInstanceSshKeyOptions
  ): Promise<TirInstanceSshKeyAttachResult> {
    return await sshKeyDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async securityGroupList(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<TirInstanceSecurityGroupListResult> {
    return await securityGroupList(await this.read(instanceId, options));
  }

  async securityGroupAttach(
    instanceId: string,
    options: TirInstanceSecurityGroupIdsOptions
  ): Promise<TirInstanceSecurityGroupAttachResult> {
    return await securityGroupAttach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async securityGroupDetach(
    instanceId: string,
    options: TirInstanceSecurityGroupIdsOptions
  ): Promise<TirInstanceSecurityGroupAttachResult> {
    return await securityGroupDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async reservedIpAttach(
    instanceId: string,
    options: TirInstanceReservedIpIdsOptions
  ): Promise<TirInstanceReservedIpAttachResult> {
    return await reservedIpAttach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async reservedIpDetach(
    instanceId: string,
    options: TirInstanceReservedIpIdsOptions
  ): Promise<TirInstanceReservedIpAttachResult> {
    return await reservedIpDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async publicIpDetach(
    instanceId: string,
    options: TirInstancePublicIpDetachOptions
  ): Promise<TirInstancePublicIpDetachResult> {
    return await publicIpDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async datasetList(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<TirInstanceDatasetListResult> {
    return await datasetList(await this.read(instanceId, options));
  }

  async datasetAttach(
    instanceId: string,
    options: TirInstanceDatasetIdsOptions
  ): Promise<TirInstanceDatasetAttachResult> {
    return await datasetAttach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async datasetDetach(
    instanceId: string,
    options: TirInstanceDatasetIdsOptions
  ): Promise<TirInstanceDatasetAttachResult> {
    return await datasetDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async sfsList(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<TirInstanceSfsListResult> {
    return await sfsList(await this.read(instanceId, options));
  }

  async sfsAttach(
    instanceId: string,
    options: TirInstanceSfsIdsOptions
  ): Promise<TirInstanceSfsAttachResult> {
    return await sfsAttach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async sfsDetach(
    instanceId: string,
    options: TirInstanceSfsIdsOptions
  ): Promise<TirInstanceSfsAttachResult> {
    return await sfsDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async pfsList(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<TirInstancePfsListResult> {
    return await pfsList(await this.read(instanceId, options));
  }

  async pfsAttach(
    instanceId: string,
    options: TirInstancePfsIdsOptions
  ): Promise<TirInstancePfsAttachResult> {
    return await pfsAttach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async pfsDetach(
    instanceId: string,
    options: TirInstancePfsIdsOptions
  ): Promise<TirInstancePfsAttachResult> {
    return await pfsDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async startupScriptAttach(
    instanceId: string,
    options: TirInstanceStartupScriptIdsOptions
  ): Promise<TirInstanceStartupScriptAttachResult> {
    return await startupScriptAttach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async startupScriptDetach(
    instanceId: string,
    options: TirInstanceStartupScriptIdsOptions
  ): Promise<TirInstanceStartupScriptAttachResult> {
    return await startupScriptDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async alertList(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<TirInstanceAlertListResult> {
    return await alertList(await this.read(instanceId, options));
  }

  async alertAttach(
    instanceId: string,
    options: TirInstanceAlertIdsOptions
  ): Promise<TirInstanceAlertAttachResult> {
    return await alertAttach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async alertDetach(
    instanceId: string,
    options: TirInstanceAlertIdsOptions
  ): Promise<TirInstanceAlertAttachResult> {
    return await alertDetach(
      await this.writeContext(instanceId, options),
      options
    );
  }

  async create(
    options: TirInstanceCreateOptions
  ): Promise<TirInstanceCreateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const credentials = await this.credentials(options);
    const prepared = await prepareCreate(this.runtime, credentials, options);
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
    let created: TirNotebookApiItem;
    try {
      // An instance create never sends quantity, so the reply is one notebook.
      created = (await client.createNotebook(
        prepared.body
      )) as TirNotebookApiItem;
    } catch (error: unknown) {
      throw explainCreateError(error, prepared.body.name);
    }

    const ref = toRef(credentials, created.id);
    const item =
      timeoutMs === undefined
        ? toTirNotebookItem(created)
        : await afterWrite(created.id, () =>
            this.waitFor({ client, ref }, 'running', timeoutMs)
          );
    return {
      action: 'create',
      cancelled: false,
      items: [item],
      waited: timeoutMs !== undefined,
      ...extras
    };
  }

  async update(
    instanceId: string,
    options: TirInstanceUpdateOptions
  ): Promise<TirInstanceStateCommandResult> {
    const group = pickUpdateGroup(options);
    const timeoutMs = readWaitTimeout(options);
    const task = await this.task(instanceId, options, timeoutMs);
    switch (group.kind) {
      case 'name':
        return await rename(task, group.name);
      case 'add_ons':
        return await changeAddOns(task, group.addOns);
      case 'post_commit_behavior':
        return await changePostCommitBehavior(task, group.behavior);
      case 'billing':
        return await convertToCommitted(task, group.billing, options.force);
      case 'image':
        return await changeImage(task, group.source, options.force);
    }
  }

  async upgrade(
    instanceId: string,
    options: TirInstanceUpgradeOptions
  ): Promise<TirInstanceStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const task = await this.task(instanceId, options, timeoutMs);
    return await upgradePlan(task, options);
  }

  async resize(
    instanceId: string,
    options: TirInstanceResizeOptions
  ): Promise<TirInstanceStateCommandResult> {
    const size = normalizeMinimumInteger(
      options.disk,
      'Disk size',
      '--disk',
      1
    );
    const context = await this.read(instanceId, options, { write: true });
    assertNotSavingImage(context.raw, context.ref.id);
    const current = context.raw.disk_size_in_gb ?? 0;
    const base = {
      action: 'resize' as const,
      instance_id: context.ref.id,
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

    const limit = await readDiskLimit(context.client);
    if (size < current || size > limit) {
      throw usageError(
        `--disk must be more than ${current} GB and at most ${limit} GB.`,
        'A workspace can only grow.'
      );
    }
    await context.client.resizeDisk(context.ref.id, size);
    return {
      ...base,
      changed: true,
      disk_size_gb: size,
      item: await this.settle(context, 'running', undefined),
      warnings: [RESIZE_WARNING]
    };
  }

  async start(
    instanceId: string,
    options: TirInstanceStateOptions
  ): Promise<TirInstanceStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(instanceId, options, { write: true });
    const isAlready = (status: string) => RUNNING_STATUSES.includes(status);
    const status = toTirStatus(context.raw.status);
    if (isAlready(status)) {
      return unchanged('start', context.raw);
    }
    if (status === 'terminating') {
      throw instanceError(
        'TIR_INSTANCE_STOPPING',
        `Instance ${context.ref.id} is stopping.`,
        `Run \`${formatTirCommand(`instance stop ${context.ref.id} --wait`)}\`, then start it.`
      );
    }
    assertNotSavingImage(context.raw, context.ref.id);
    assertHourly(context.raw, context.ref.id);
    return await this.runStateAction(context, 'start', isAlready, timeoutMs);
  }

  async stop(
    instanceId: string,
    options: TirInstanceStateOptions
  ): Promise<TirInstanceStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(instanceId, options, {
      allowBlocked: true,
      write: true
    });
    const isAlready = (status: string) => STOPPED_STATUSES.includes(status);
    if (isAlready(toTirStatus(context.raw.status))) {
      return { ...unchanged('stop', context.raw), cancelled: false };
    }
    assertNotSavingImage(context.raw, context.ref.id);
    assertHourly(context.raw, context.ref.id);

    // Only a stop that loses data asks: local NVMe is erased.
    if (
      (context.raw.node_local_storage ?? 0) > 0 &&
      !(await this.confirm(
        options.force,
        `Stop instance ${context.ref.id}? Its local NVMe storage at /mnt/local is erased.`
      ))
    ) {
      return { ...unchanged('stop', context.raw), cancelled: true };
    }

    return {
      ...(await this.runStateAction(context, 'stop', isAlready, timeoutMs)),
      cancelled: false
    };
  }

  async restart(
    instanceId: string,
    options: TirInstanceStateOptions
  ): Promise<TirInstanceStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(instanceId, options, { write: true });
    if (NOT_RUNNING_STATUSES.includes(toTirStatus(context.raw.status))) {
      throw instanceError(
        'TIR_NOT_RUNNING',
        `Instance ${context.ref.id} is not running.`,
        `Start it with \`${formatTirCommand(`instance start ${context.ref.id}`)}\`.`
      );
    }
    if (toTirStatus(context.raw.status) === 'queuing') {
      throw instanceError(
        'TIR_NOT_RUNNING',
        `Instance ${context.ref.id} is queuing for capacity.`,
        'Restart it once it is running.'
      );
    }
    assertNotSavingImage(context.raw, context.ref.id);
    return await this.runStateAction(
      context,
      'restart',
      () => false,
      timeoutMs
    );
  }

  async delete(
    instanceId: string,
    options: TirInstanceDeleteOptions
  ): Promise<TirInstanceDeleteCommandResult> {
    const context = await this.read(instanceId, options, { write: true });
    const { raw, ref } = context;
    assertNotSavingImage(raw, ref.id);
    const reserve = options.reservePublicIp === true;
    const publicIp = toTirNotebookItem(raw).public_ip;
    if (reserve && publicIp === null) {
      throw usageError(
        `Instance ${ref.id} has no public IP to keep.`,
        'Leave out --reserve-public-ip.'
      );
    }

    const committed = raw.sku_details?.plan?.sku_type === 'committed';
    const question = `Delete instance ${ref.id} (${raw.name}) and its workspace? The workspace cannot be recovered${committed ? ', and committed time is not refunded' : ''}.`;
    const result = {
      action: 'delete' as const,
      instance_id: ref.id,
      waited: false as const
    };
    if (!(await this.confirm(options.force, question))) {
      return { ...result, cancelled: true, reserved_public_ip: null };
    }

    try {
      await context.client.deleteNotebook(ref.id, reserve);
    } catch (error: unknown) {
      throw explainDeleteError(error, reserve);
    }
    return {
      ...result,
      cancelled: false,
      reserved_public_ip: reserve ? publicIp : null
    };
  }

  async logs(
    instanceId: string,
    options: TirInstanceLogOptions
  ): Promise<TirInstanceLogListCommandResult> {
    const query = readLogQuery(options);
    const context = await this.read(instanceId, options);
    assertRunning(
      context.raw,
      'Logs are available only while the instance is running.'
    );
    const data = await context.client.getLogs(context.ref.id, query);
    return {
      action: 'log-list',
      instance_id: context.ref.id,
      items: toLogLines(data).map((line) => ({ line }))
    };
  }

  async events(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<TirInstanceEventListCommandResult> {
    const context = await this.read(instanceId, options);
    const events = await context.client.getEvents(context.ref.id);
    return {
      action: 'event-list',
      instance_id: context.ref.id,
      items: events.map((event) => ({
        age: event.age ?? null,
        message: event.message ?? null,
        reason: event.reason ?? null,
        type: event.type ?? null
      }))
    };
  }

  async metrics(
    instanceId: string,
    options: TirInstanceMetricOptions
  ): Promise<TirInstanceMetricListCommandResult> {
    const interval =
      options.interval === undefined
        ? undefined
        : METRIC_INTERVALS[options.interval];
    if (options.interval !== undefined && interval === undefined) {
      throw usageError(
        `Interval "${options.interval}" is not one of 5m, 1h, 1d, 7d, 30d.`,
        'Pass --interval 5m, 1h, 1d, 7d or 30d.'
      );
    }
    const context = await this.read(instanceId, options);
    assertRunning(
      context.raw,
      'Metrics are available only while the instance is running.'
    );
    return {
      action: 'metric-list',
      instance_id: context.ref.id,
      interval: options.interval ?? null,
      items: toMetricItems(
        await context.client.getMetrics(context.ref.id, interval)
      )
    };
  }

  async listSavedImages(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<TirSavedImageListCommandResult> {
    const context = await this.read(instanceId, options);
    return {
      action: 'saved-image-list',
      instance_id: context.ref.id,
      items: (await context.client.listSavedImages(context.ref.id)).map(
        toSavedImageItem
      )
    };
  }

  async createSavedImage(
    instanceId: string,
    options: TirSavedImageCreateOptions
  ): Promise<TirSavedImageCreateCommandResult> {
    const body = {
      image_name: checkSavedImageText(
        options.name,
        SAVED_IMAGE_NAME_PATTERN,
        '--name'
      ),
      image_tag: checkSavedImageText(
        options.tag ?? 'latest',
        SAVED_IMAGE_TAG_PATTERN,
        '--tag'
      ),
      registry_namespace_id: normalizePositiveId(
        options.registryId,
        'Registry ID',
        '--registry-id'
      )
    };
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(instanceId, options, { write: true });
    assertRunning(context.raw, `Instance ${context.ref.id} must be running.`);

    const created = await context.client.createSavedImage(context.ref.id, body);
    const item =
      timeoutMs === undefined
        ? toSavedImageItem(created)
        : await afterWrite(created.id, () =>
            this.waitForSavedImage(context, created.id, timeoutMs)
          );
    return {
      action: 'saved-image-create',
      instance_id: context.ref.id,
      items: [item],
      waited: timeoutMs !== undefined
    };
  }

  async restoreSavedImage(
    instanceId: string,
    savedImageId: string,
    options: TirSavedImageRestoreOptions
  ): Promise<TirSavedImageRestoreCommandResult> {
    const sid = normalizeSavedImageId(savedImageId);
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(instanceId, options, { write: true });
    assertNotSavingImage(context.raw, context.ref.id);
    const image = await findSavedImage(context, sid);
    const status = toTirStatus(image.status);
    if (status !== 'succeeded') {
      throw instanceError(
        'TIR_INSTANCE_SAVED_IMAGE_NOT_READY',
        `Saved image ${sid} ${describeTirStatus(status)}; restore it once it has succeeded.`,
        `Check \`${formatTirCommand(`instance saved-image list ${context.ref.id}`)}\`.`
      );
    }
    const running = toTirStatus(context.raw.status) === 'ready';
    const base = {
      action: 'saved-image-restore' as const,
      instance_id: context.ref.id,
      saved_image_id: sid,
      ...(running ? { warnings: [RESTART_WARNING] } : {})
    };
    if (
      running &&
      !(await this.confirm(
        options.force,
        `Restore saved image ${sid} on instance ${context.ref.id}? This restarts the instance.`
      ))
    ) {
      return {
        ...base,
        cancelled: true,
        changed: false,
        item: toTirNotebookItem(context.raw),
        waited: false
      };
    }

    await context.client.restoreSavedImage(context.ref.id, sid);
    const waits = running && timeoutMs !== undefined;
    return {
      ...base,
      cancelled: false,
      changed: true,
      item: await this.settle(
        context,
        'restarted',
        waits ? timeoutMs : undefined
      ),
      waited: waits
    };
  }

  async deleteSavedImage(
    instanceId: string,
    savedImageId: string,
    options: TirSavedImageDeleteOptions
  ): Promise<TirSavedImageDeleteCommandResult> {
    const sid = normalizeSavedImageId(savedImageId);
    const context = await this.read(instanceId, options, { write: true });
    const image = await findSavedImage(context, sid);
    const status = toTirStatus(image.status);
    if (status === 'building' || status === 'pushing') {
      throw instanceError(
        'TIR_INSTANCE_SAVED_IMAGE_NOT_READY',
        `Saved image ${sid} is still being saved; delete it when it has finished.`,
        `Check \`${formatTirCommand(`instance saved-image list ${context.ref.id}`)}\`.`
      );
    }
    const result = {
      action: 'saved-image-delete' as const,
      instance_id: context.ref.id,
      saved_image_id: sid,
      waited: false as const
    };
    if (
      !(await this.confirm(
        options.force,
        `Delete saved image ${sid} (${image.image_name}:${image.image_tag ?? 'latest'})? It is deleted from the registry too.`
      ))
    ) {
      return { ...result, cancelled: true };
    }

    await context.client.deleteSavedImage(context.ref.id, sid);
    return { ...result, cancelled: false };
  }

  // Polls the instance by id until it reaches the goal.
  async waitFor(
    context: Pick<InstanceContext, 'client' | 'ref'>,
    goal: InstanceGoal,
    timeoutMs: number
  ): Promise<TirNotebookItem> {
    const intervalMs = this.pollIntervalMs();
    if (goal === 'restarted') {
      // ponytail: a fixed pause before the first read, because the status
      // can still say ready for a moment after a restart is accepted.
      // Switch to "saw not ready, then ready" if live use shows a race.
      await sleep(intervalMs);
    }

    const { id } = context.ref;
    let reads = 0;
    let sawActive = false;
    const result = await waitForStatus({
      describe: (item: TirNotebookItem) =>
        ['queuing', 'pending'].includes(item.status)
          ? `${item.status} (waiting for capacity)`
          : item.status,
      isDone: (item) =>
        item.status === (goal === 'stopped' ? 'stopped' : 'ready'),
      isFailed: (item) => isFailedStatus(goal, item.status, reads, sawActive),
      label: `Instance ${id}`,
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
      throw tirWaitTimeoutError({ id, noun: 'Instance', product: 'instance' });
    }
    if (result.failed) {
      throw instanceError(
        'TIR_INSTANCE_FAILED',
        `Instance ${id} ${describeTirStatus(result.value.status)}.`,
        `See why with \`${formatTirCommand(`instance event list ${id}`)}\`, and check \`${formatTirCommand(`instance get ${id}`)}\`.`
      );
    }
    return result.value;
  }

  private async waitForSavedImage(
    context: InstanceContext,
    sid: number,
    timeoutMs: number
  ): Promise<TirSavedImageItem> {
    const { id } = context.ref;
    // There is no get for one saved image, so read the instance's list.
    const result = await waitForStatus({
      describe: (item: TirSavedImageItem) => item.status,
      isDone: (item) => item.status === 'succeeded',
      isFailed: (item) => ['failed', 'not_found'].includes(item.status),
      label: `Saved image ${sid}`,
      poll: { intervalMs: this.pollIntervalMs(), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: async () => {
        const row = (await context.client.listSavedImages(id)).find(
          (candidate) => candidate.id === sid
        );
        return row === undefined
          ? missingSavedImage(sid)
          : toSavedImageItem(row);
      }
    });

    const listHint = `Check \`${formatTirCommand(`instance saved-image list ${id}`)}\`.`;
    if (result === undefined) {
      throw new CliError(`Saved image ${sid} is still being saved.`, {
        code: 'TIR_WAIT_TIMEOUT',
        exitCode: EXIT_CODES.general,
        suggestion: listHint
      });
    }
    if (result.failed) {
      throw instanceError(
        'TIR_INSTANCE_SAVED_IMAGE_FAILED',
        `Saving image ${sid} from instance ${id} ${result.value.status === 'failed' ? 'failed' : 'stopped: the image is gone'}.`,
        `${listHint} Try again with a running instance.`
      );
    }
    return result.value;
  }

  private async runStateAction(
    context: InstanceContext,
    action: Extract<TirNotebookAction, 'restart' | 'start' | 'stop'>,
    isAlready: (status: string) => boolean,
    timeoutMs: number | undefined
  ): Promise<TirInstanceStateCommandResult> {
    try {
      await context.client.runAction(context.ref.id, action);
    } catch (error: unknown) {
      // Another caller got there first: the API refuses with 412.
      if (error instanceof AppError && error.httpStatus === 412) {
        const now = await context.client.getNotebook(context.ref.id);
        if (isAlready(toTirStatus(now.status))) {
          return unchanged(action, now);
        }
      }
      throw explainWriteError(error, context.ref.id);
    }

    const goal: InstanceGoal =
      action === 'stop'
        ? 'stopped'
        : action === 'start'
          ? 'running'
          : 'restarted';
    return {
      action,
      changed: true,
      instance_id: context.ref.id,
      item: await this.settle(context, goal, timeoutMs),
      waited: timeoutMs !== undefined
    };
  }

  // The pre-read for a write, plus what the attach functions need.
  private async writeContext(
    instanceId: string,
    options: TirInstanceContextOptions
  ): Promise<AttachContext> {
    const context = await this.read(instanceId, options, { write: true });
    return {
      ...context,
      confirm: (force, question) => this.confirm(force, question),
      runtime: this.runtime
    };
  }

  private async task(
    instanceId: string,
    options: TirInstanceContextOptions,
    timeoutMs: number | undefined
  ): Promise<InstanceTask> {
    const context = await this.read(instanceId, options, { write: true });
    return {
      ...context,
      confirm: (force, question) => this.confirm(force, question),
      runtime: this.runtime,
      timeoutMs,
      wait: (goal) =>
        afterWrite(context.ref.id, () =>
          this.waitFor(context, goal, timeoutMs ?? Number.POSITIVE_INFINITY)
        )
    };
  }

  private async read(
    instanceId: string,
    options: TirInstanceContextOptions,
    readOptions: ReadComputeOptions = {}
  ): Promise<InstanceContext & { raw: TirNotebookApiItem }> {
    const id = normalizePositiveId(instanceId, 'Instance ID', '<instanceId>');
    const credentials = await this.credentials(options);
    const client = this.runtime.createTirNotebookClient(credentials);
    const ref = toRef(credentials, id);
    const raw = await readCompute(client, ref, readOptions);
    return { client, credentials, raw, ref };
  }

  // After a write went through: wait for the goal, or read the instance
  // once. A failure here names the instance as done and never exits 5.
  private async settle(
    context: Pick<InstanceContext, 'client' | 'ref'>,
    goal: InstanceGoal,
    timeoutMs: number | undefined
  ): Promise<TirNotebookItem> {
    return await afterWrite(context.ref.id, async () =>
      timeoutMs === undefined
        ? toTirNotebookItem(await context.client.getNotebook(context.ref.id))
        : await this.waitFor(context, goal, timeoutMs)
    );
  }

  // How often a --wait polls. Unit tests inject this; the built CLI can
  // only take the test env var.
  private pollIntervalMs(): number {
    return this.runtime.pollIntervalMs ?? readTestPollIntervalMs();
  }

  private async confirm(
    force: boolean | undefined,
    question: string
  ): Promise<boolean> {
    return await confirmUnlessForced(this.runtime, force, question);
  }

  private async credentials(
    options: TirInstanceContextOptions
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
    kind: 'container',
    location: credentials.location ?? '',
    projectId: credentials.project_id ?? ''
  };
}

// The grace rule: a plan change never writes "waiting", and a get can
// still read the old "stopped" for a moment, so stopped fails a start-like
// wait only after the instance was seen running or waiting, or after the
// third read.
function isFailedStatus(
  goal: InstanceGoal,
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

function unchanged(
  action: 'restart' | 'start' | 'stop',
  raw: TirNotebookApiItem
): TirInstanceStateCommandResult {
  return {
    action,
    changed: false,
    instance_id: raw.id,
    item: toTirNotebookItem(raw),
    waited: false
  };
}

function readWaitTimeout(options: TirInstanceWaitOptions): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout)
    : undefined;
}

// ponytail: a test-only env var, because the built CLI used by the
// integration tests cannot take a dependency. Unit tests inject
// runtime.pollIntervalMs instead. Floored so a tiny value cannot turn a
// --wait into back-to-back reads; the backend reads the cluster on each poll.
function readTestPollIntervalMs(): number {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : INSTANCE_POLL_INTERVAL_MS;
}

function assertHourly(raw: TirNotebookApiItem, id: number): void {
  if (raw.sku_details?.plan?.sku_type === 'committed') {
    throw instanceError(
      'TIR_INSTANCE_COMMITTED',
      'A committed instance cannot be stopped or started; it runs until its term ends.',
      `Choose what happens then with \`${formatTirCommand(`instance update ${id} --post-commit-behavior hourly|delete`)}\`.`
    );
  }
}

function assertRunning(raw: TirNotebookApiItem, message: string): void {
  if (toTirStatus(raw.status) !== 'ready') {
    throw instanceError(
      'TIR_NOT_RUNNING',
      message,
      `Start it with \`${formatTirCommand(`instance start ${raw.id} --wait`)}\`.`
    );
  }
}

function readLogQuery(options: TirInstanceLogOptions): {
  lines?: number;
  seconds?: number;
} {
  if (options.lines !== undefined && options.seconds !== undefined) {
    throw usageError(
      'Pass --lines or --seconds, not both.',
      'Pick one of --lines <n> and --seconds <n>.'
    );
  }
  if (options.seconds !== undefined) {
    return {
      seconds: normalizeMinimumInteger(
        options.seconds,
        'Seconds',
        '--seconds',
        1
      )
    };
  }
  return {
    lines:
      options.lines === undefined
        ? DEFAULT_LOG_LINES
        : normalizeMinimumInteger(options.lines, 'Lines', '--lines', 1)
  };
}

function explainCreateError(error: unknown, name: string): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 400 &&
    /same name already exists/i.test(`${tirApiText(error)} ${error.message}`)
  ) {
    return nameTakenError(name, error);
  }
  return explainWriteError(error, undefined);
}

function explainDeleteError(error: unknown, reserve: boolean): unknown {
  if (reserve && error instanceof AppError && error.httpStatus === 400) {
    return rebuildError(error, {
      code: error.code,
      suggestion:
        'The instance was not deleted. Run delete without --reserve-public-ip, or free a reserved IP first.'
    });
  }
  return error;
}

function normalizeSavedImageId(value: string): number {
  return normalizePositiveId(value, 'Saved image ID', '<savedImageId>');
}

function checkSavedImageText(
  value: string,
  pattern: RegExp,
  flag: '--name' | '--tag'
): string {
  const text = value.trim();
  if (text.length === 0 && flag === '--tag') {
    return 'latest';
  }
  if (
    text.length === 0 ||
    text.length > SAVED_IMAGE_MAX_LENGTH ||
    !pattern.test(text)
  ) {
    throw usageError(
      flag === '--name'
        ? 'Saved image names use lowercase letters and digits, with . _ or - between them (up to 128).'
        : 'Tags use letters, digits, . _ and -, and do not start with . or - (up to 128).',
      flag === '--name'
        ? 'Pass a --name such as torch-env.'
        : 'Pass a --tag such as v1.'
    );
  }
  return text;
}

async function findSavedImage(
  context: InstanceContext,
  sid: number
): Promise<TirSavedImageApiItem> {
  const image = (await context.client.listSavedImages(context.ref.id)).find(
    (candidate) => candidate.id === sid
  );
  if (image === undefined) {
    throw savedImageNotFound(context.ref.id, sid);
  }
  return image;
}

function savedImageNotFound(id: number, sid: number): CliError {
  return instanceError(
    'TIR_NOT_FOUND',
    `Saved image ${sid} was not saved from instance ${id}.`,
    'To use it on another instance, run create or update with --registry-id and --registry-image.'
  );
}

function toSavedImageItem(row: TirSavedImageApiItem): TirSavedImageItem {
  return {
    created_at: row.created_at ?? null,
    id: row.id,
    name: row.image_name,
    registry_id: row.e2e_registry_id ?? null,
    registry_namespace: row.e2e_registry_name ?? null,
    size_mb: row.size ?? null,
    status: toTirStatus(row.status),
    tag: row.image_tag ?? null
  };
}

function missingSavedImage(sid: number): TirSavedImageItem {
  return {
    created_at: null,
    id: sid,
    name: '',
    registry_id: null,
    registry_namespace: null,
    size_mb: null,
    status: 'not_found',
    tag: null
  };
}
