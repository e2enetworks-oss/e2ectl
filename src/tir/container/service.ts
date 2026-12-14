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
  explainSavedImageDelete,
  explainWriteError,
  containerError,
  freeDiskForItem,
  listContainerPlans,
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
  vpcIpAttach,
  vpcIpDetach,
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
  ContainerContext,
  ContainerGoal,
  ContainerTask,
  TirContainerRuntime,
  TirContainerAlertAttachResult,
  TirContainerAlertIdsOptions,
  TirContainerAlertListResult,
  TirContainerContextOptions,
  TirContainerCreateCommandResult,
  TirContainerCreateOptions,
  TirContainerDatasetAttachResult,
  TirContainerDatasetIdsOptions,
  TirContainerDatasetListResult,
  TirContainerDeleteCommandResult,
  TirContainerDeleteOptions,
  TirContainerEventListCommandResult,
  TirContainerGetCommandResult,
  TirContainerImageListCommandResult,
  TirContainerListCommandResult,
  TirContainerLogListCommandResult,
  TirContainerLogOptions,
  TirContainerMetricListCommandResult,
  TirContainerMetricOptions,
  TirContainerPfsAttachResult,
  TirContainerPfsIdsOptions,
  TirContainerPfsListResult,
  TirContainerPlanListCommandResult,
  TirContainerPlanListOptions,
  TirContainerPublicIpDetachOptions,
  TirContainerPublicIpDetachResult,
  TirContainerReservedIpAttachResult,
  TirContainerReservedIpIdsOptions,
  TirContainerResizeOptions,
  TirContainerSecurityGroupAttachResult,
  TirContainerSecurityGroupIdsOptions,
  TirContainerSecurityGroupListResult,
  TirContainerSfsAttachResult,
  TirContainerSfsIdsOptions,
  TirContainerSfsListResult,
  TirContainerSshKeyAttachResult,
  TirContainerSshKeyOptions,
  TirContainerStateCommandResult,
  TirContainerStateOptions,
  TirContainerStartupScriptAttachResult,
  TirContainerStartupScriptIdsOptions,
  TirContainerUpdateOptions,
  TirContainerUpgradeOptions,
  TirContainerVpcIpAttachOptions,
  TirContainerVpcIpAttachResult,
  TirContainerVpcIpDetachOptions,
  TirContainerWaitOptions,
  TirSavedImageCreateCommandResult,
  TirSavedImageCreateOptions,
  TirSavedImageDeleteCommandResult,
  TirSavedImageDeleteOptions,
  TirSavedImageItem,
  TirSavedImageListCommandResult,
  TirSavedImageRestoreCommandResult,
  TirSavedImageRestoreOptions
} from './types.js';

export const CONTAINER_DEFAULT_WAIT_TIMEOUT = '20m';
const CONTAINER_POLL_INTERVAL_MS = 10_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
// Test hook: the fake-API tests poll faster than a real container needs.
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const DEFAULT_LOG_LINES = 1000;
const SAVED_IMAGE_NAME_PATTERN = /^[a-z0-9]+([._-]{1,2}[a-z0-9]+)*$/;
const SAVED_IMAGE_TAG_PATTERN = /^(?![.-])[A-Za-z0-9._-]*$/;
const SAVED_IMAGE_MAX_LENGTH = 128;
const RESTART_WARNING = 'This restarts the container.';
const RESIZE_WARNING =
  'The new size can take a few minutes to show inside the container.';

function resizeWarnings(raw: TirNotebookApiItem): string[] {
  const free = freeDiskForItem(raw);
  return [
    RESIZE_WARNING,
    free === undefined
      ? "Storage above the plan's included size is billed per GB per 720-hour month."
      : `Storage above the ${free} GB included with this plan is billed per GB per 720-hour month.`
  ];
}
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

export class TirContainerService {
  // The runtime itself, so isInteractive is read when a command runs.
  constructor(private readonly runtime: TirContainerRuntime) {}

  async listImages(
    options: TirContainerContextOptions
  ): Promise<TirContainerImageListCommandResult> {
    const credentials = await this.credentials(options);
    const images = await this.runtime
      .createTirImageClient(credentials)
      .listImages({ notAppName: 'vm' });
    return { action: 'image-list', items: images.flatMap(toTirImageItems) };
  }

  async listPlans(
    options: TirContainerPlanListOptions
  ): Promise<TirContainerPlanListCommandResult> {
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
      items: await listContainerPlans(
        this.runtime.createTirPlanClient(credentials),
        imageVersionId
      )
    };
  }

  async list(
    options: TirContainerContextOptions
  ): Promise<TirContainerListCommandResult> {
    const credentials = await this.credentials(options);
    const notebooks = await this.runtime
      .createTirNotebookClient(credentials)
      .listNotebooks('container');
    return { action: 'list', items: notebooks.map(toTirNotebookItem) };
  }

  async get(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerGetCommandResult> {
    const { raw } = await this.read(containerId, options);
    return { action: 'get', item: toTirNotebookItem(raw) };
  }

  async sshKeyAttach(
    containerId: string,
    options: TirContainerSshKeyOptions
  ): Promise<TirContainerSshKeyAttachResult> {
    return await sshKeyAttach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async sshKeyDetach(
    containerId: string,
    options: TirContainerSshKeyOptions
  ): Promise<TirContainerSshKeyAttachResult> {
    return await sshKeyDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async securityGroupList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerSecurityGroupListResult> {
    return await securityGroupList(await this.read(containerId, options));
  }

  async securityGroupAttach(
    containerId: string,
    options: TirContainerSecurityGroupIdsOptions
  ): Promise<TirContainerSecurityGroupAttachResult> {
    return await securityGroupAttach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async securityGroupDetach(
    containerId: string,
    options: TirContainerSecurityGroupIdsOptions
  ): Promise<TirContainerSecurityGroupAttachResult> {
    return await securityGroupDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async reservedIpAttach(
    containerId: string,
    options: TirContainerReservedIpIdsOptions
  ): Promise<TirContainerReservedIpAttachResult> {
    return await reservedIpAttach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async reservedIpDetach(
    containerId: string,
    options: TirContainerReservedIpIdsOptions
  ): Promise<TirContainerReservedIpAttachResult> {
    return await reservedIpDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async publicIpDetach(
    containerId: string,
    options: TirContainerPublicIpDetachOptions
  ): Promise<TirContainerPublicIpDetachResult> {
    return await publicIpDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async datasetList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerDatasetListResult> {
    return await datasetList(await this.read(containerId, options));
  }

  async datasetAttach(
    containerId: string,
    options: TirContainerDatasetIdsOptions
  ): Promise<TirContainerDatasetAttachResult> {
    return await datasetAttach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async datasetDetach(
    containerId: string,
    options: TirContainerDatasetIdsOptions
  ): Promise<TirContainerDatasetAttachResult> {
    return await datasetDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async sfsList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerSfsListResult> {
    return await sfsList(await this.read(containerId, options));
  }

  async sfsAttach(
    containerId: string,
    options: TirContainerSfsIdsOptions
  ): Promise<TirContainerSfsAttachResult> {
    return await sfsAttach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async sfsDetach(
    containerId: string,
    options: TirContainerSfsIdsOptions
  ): Promise<TirContainerSfsAttachResult> {
    return await sfsDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async pfsList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerPfsListResult> {
    return await pfsList(await this.read(containerId, options));
  }

  async pfsAttach(
    containerId: string,
    options: TirContainerPfsIdsOptions
  ): Promise<TirContainerPfsAttachResult> {
    return await pfsAttach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async pfsDetach(
    containerId: string,
    options: TirContainerPfsIdsOptions
  ): Promise<TirContainerPfsAttachResult> {
    return await pfsDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async vpcIpAttach(
    containerId: string,
    options: TirContainerVpcIpAttachOptions
  ): Promise<TirContainerVpcIpAttachResult> {
    return await vpcIpAttach(
      await this.writeContext(containerId, options),
      options,
      this.pollIntervalMs()
    );
  }

  async vpcIpDetach(
    containerId: string,
    options: TirContainerVpcIpDetachOptions
  ): Promise<TirContainerVpcIpAttachResult> {
    return await vpcIpDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async startupScriptAttach(
    containerId: string,
    options: TirContainerStartupScriptIdsOptions
  ): Promise<TirContainerStartupScriptAttachResult> {
    return await startupScriptAttach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async startupScriptDetach(
    containerId: string,
    options: TirContainerStartupScriptIdsOptions
  ): Promise<TirContainerStartupScriptAttachResult> {
    return await startupScriptDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async alertList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerAlertListResult> {
    return await alertList(await this.read(containerId, options));
  }

  async alertAttach(
    containerId: string,
    options: TirContainerAlertIdsOptions
  ): Promise<TirContainerAlertAttachResult> {
    return await alertAttach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async alertDetach(
    containerId: string,
    options: TirContainerAlertIdsOptions
  ): Promise<TirContainerAlertAttachResult> {
    return await alertDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async create(
    options: TirContainerCreateOptions,
    json = false
  ): Promise<TirContainerCreateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const credentials = await this.credentials(options);
    const prepared = await prepareCreate(this.runtime, credentials, options);
    if (prepared.spotWarning !== undefined) {
      this.runtime.stderr.write(`${prepared.spotWarning}\n`);
    }
    // The spot sentence was just printed; --json still carries it in the
    // document, and human output does not repeat it.
    const warnings =
      !json && prepared.spotWarning !== undefined
        ? prepared.warnings.filter(
            (warning) => warning !== prepared.spotWarning
          )
        : prepared.warnings;
    const extras = {
      ...(prepared.billing === undefined ? {} : { billing: prepared.billing }),
      ...(prepared.securityGroupId === undefined
        ? {}
        : { security_group_id: prepared.securityGroupId }),
      ...(warnings.length === 0 ? {} : { warnings })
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
      // A container create never sends quantity, so the reply is one notebook.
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
    containerId: string,
    options: TirContainerUpdateOptions
  ): Promise<TirContainerStateCommandResult> {
    const group = pickUpdateGroup(options);
    const timeoutMs = readWaitTimeout(options);
    const task = await this.task(containerId, options, timeoutMs);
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
    containerId: string,
    options: TirContainerUpgradeOptions,
    json = false
  ): Promise<TirContainerStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const task = await this.task(containerId, options, timeoutMs);
    return await upgradePlan(task, options, json);
  }

  async resize(
    containerId: string,
    options: TirContainerResizeOptions
  ): Promise<TirContainerStateCommandResult> {
    const size = normalizeMinimumInteger(
      options.disk,
      'Disk size',
      '--disk',
      1
    );
    const context = await this.read(containerId, options, { write: true });
    assertNotSavingImage(context.raw, context.ref.id);
    const current = context.raw.disk_size_in_gb ?? 0;
    const base = {
      action: 'resize' as const,
      container_id: context.ref.id,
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
      warnings: resizeWarnings(context.raw)
    };
  }

  async start(
    containerId: string,
    options: TirContainerStateOptions
  ): Promise<TirContainerStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(containerId, options, { write: true });
    const isAlready = (status: string) => RUNNING_STATUSES.includes(status);
    const status = toTirStatus(context.raw.status);
    if (isAlready(status)) {
      return unchanged('start', context.raw);
    }
    if (status === 'terminating') {
      throw containerError(
        'TIR_CONTAINER_STOPPING',
        `Container ${context.ref.id} is stopping.`,
        `Run \`${formatTirCommand(`container stop ${context.ref.id} --wait`)}\`, then start it.`
      );
    }
    assertNotSavingImage(context.raw, context.ref.id);
    assertHourly(context.raw, context.ref.id);
    return await this.runStateAction(context, 'start', isAlready, timeoutMs);
  }

  async stop(
    containerId: string,
    options: TirContainerStateOptions
  ): Promise<TirContainerStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(containerId, options, {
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
        `Stop container ${context.ref.id}? Its local NVMe storage at /mnt/local is erased.`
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
    containerId: string,
    options: TirContainerStateOptions
  ): Promise<TirContainerStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(containerId, options, { write: true });
    if (NOT_RUNNING_STATUSES.includes(toTirStatus(context.raw.status))) {
      throw containerError(
        'TIR_NOT_RUNNING',
        `Container ${context.ref.id} is not running.`,
        `Start it with \`${formatTirCommand(`container start ${context.ref.id}`)}\`.`
      );
    }
    if (toTirStatus(context.raw.status) === 'queuing') {
      throw containerError(
        'TIR_NOT_RUNNING',
        `Container ${context.ref.id} is queuing for capacity.`,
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
    containerId: string,
    options: TirContainerDeleteOptions
  ): Promise<TirContainerDeleteCommandResult> {
    const context = await this.read(containerId, options, { write: true });
    const { raw, ref } = context;
    assertNotSavingImage(raw, ref.id);
    const reserve = options.reservePublicIp === true;
    const publicIp = toTirNotebookItem(raw).public_ip;
    if (reserve && publicIp === null) {
      throw usageError(
        `Container ${ref.id} has no public IP to keep.`,
        'Leave out --reserve-public-ip.'
      );
    }

    const committed = raw.sku_details?.plan?.sku_type === 'committed';
    const question = `Delete container ${ref.id} (${raw.name}) and its workspace? The workspace cannot be recovered${committed ? ', and committed time is not refunded' : ''}.`;
    const result = {
      action: 'delete' as const,
      container_id: ref.id,
      waited: false as const
    };
    if (
      !(await confirmByTypingUnlessForced(
        this.runtime,
        options.force,
        question,
        'container name',
        raw.name
      ))
    ) {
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
    containerId: string,
    options: TirContainerLogOptions
  ): Promise<TirContainerLogListCommandResult> {
    const query = readLogQuery(options);
    const context = await this.read(containerId, options);
    assertRunning(
      context.raw,
      'Logs are available only while the container is running.'
    );
    const data = await context.client.getLogs(context.ref.id, query);
    return {
      action: 'log-list',
      container_id: context.ref.id,
      items: toLogLines(data).map((line) => ({ line }))
    };
  }

  async events(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerEventListCommandResult> {
    const context = await this.read(containerId, options);
    const events = await context.client.getEvents(context.ref.id);
    return {
      action: 'event-list',
      container_id: context.ref.id,
      items: events.map((event) => ({
        age: event.age ?? null,
        message: event.message ?? null,
        reason: event.reason ?? null,
        type: event.type ?? null
      }))
    };
  }

  async metrics(
    containerId: string,
    options: TirContainerMetricOptions
  ): Promise<TirContainerMetricListCommandResult> {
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
    const context = await this.read(containerId, options);
    assertRunning(
      context.raw,
      'Metrics are available only while the container is running.'
    );
    return {
      action: 'metric-list',
      container_id: context.ref.id,
      interval: options.interval ?? null,
      items: toMetricItems(
        await context.client.getMetrics(context.ref.id, interval)
      )
    };
  }

  async listSavedImages(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirSavedImageListCommandResult> {
    const context = await this.read(containerId, options);
    return {
      action: 'saved-image-list',
      container_id: context.ref.id,
      items: (await context.client.listSavedImages(context.ref.id)).map(
        toSavedImageItem
      )
    };
  }

  async createSavedImage(
    containerId: string,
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
    const context = await this.read(containerId, options, { write: true });
    assertRunning(context.raw, `Container ${context.ref.id} must be running.`);

    const created = await context.client.createSavedImage(context.ref.id, body);
    const item =
      timeoutMs === undefined
        ? toSavedImageItem(created)
        : await afterWrite(created.id, () =>
            this.waitForSavedImage(context, created.id, timeoutMs)
          );
    return {
      action: 'saved-image-create',
      container_id: context.ref.id,
      items: [item],
      waited: timeoutMs !== undefined
    };
  }

  async restoreSavedImage(
    containerId: string,
    savedImageId: string,
    options: TirSavedImageRestoreOptions
  ): Promise<TirSavedImageRestoreCommandResult> {
    const sid = normalizeSavedImageId(savedImageId);
    const timeoutMs = readWaitTimeout(options);
    const context = await this.read(containerId, options, { write: true });
    assertNotSavingImage(context.raw, context.ref.id);
    const image = await findSavedImage(context, sid);
    const status = toTirStatus(image.status);
    if (status !== 'succeeded') {
      throw containerError(
        'TIR_CONTAINER_SAVED_IMAGE_NOT_READY',
        `Saved image ${sid} ${describeTirStatus(status)}; restore it once it has succeeded.`,
        `Check \`${formatTirCommand(`container saved-image list ${context.ref.id}`)}\`.`
      );
    }
    const running = toTirStatus(context.raw.status) === 'ready';
    const base = {
      action: 'saved-image-restore' as const,
      container_id: context.ref.id,
      saved_image_id: sid,
      ...(running ? { warnings: [RESTART_WARNING] } : {})
    };
    if (
      running &&
      !(await this.confirm(
        options.force,
        `Restore saved image ${sid} on container ${context.ref.id}? This restarts the container.`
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
    // A restore restarts the container, so --wait must poll until it is ready
    // again -- unless it was stopped, which a restore leaves stopped.
    const waits =
      toTirStatus(context.raw.status) !== 'stopped' && timeoutMs !== undefined;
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
    containerId: string,
    savedImageId: string,
    options: TirSavedImageDeleteOptions
  ): Promise<TirSavedImageDeleteCommandResult> {
    const sid = normalizeSavedImageId(savedImageId);
    const context = await this.read(containerId, options, { write: true });
    const image = await findSavedImage(context, sid);
    const status = toTirStatus(image.status);
    if (status === 'building' || status === 'pushing') {
      throw containerError(
        'TIR_CONTAINER_SAVED_IMAGE_NOT_READY',
        `Saved image ${sid} is still being saved; delete it when it has finished.`,
        `Check \`${formatTirCommand(`container saved-image list ${context.ref.id}`)}\`.`
      );
    }
    const result = {
      action: 'saved-image-delete' as const,
      container_id: context.ref.id,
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

    try {
      await context.client.deleteSavedImage(context.ref.id, sid);
    } catch (error: unknown) {
      throw explainSavedImageDelete(error, sid);
    }
    return { ...result, cancelled: false };
  }

  // Polls the container by id until it reaches the goal.
  async waitFor(
    context: Pick<ContainerContext, 'client' | 'ref'>,
    goal: ContainerGoal,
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
      label: `Container ${id}`,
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
        noun: 'Container',
        product: 'container'
      });
    }
    if (result.failed) {
      throw containerError(
        'TIR_CONTAINER_FAILED',
        `Container ${id} ${describeTirStatus(result.value.status)}.`,
        `See why with \`${formatTirCommand(`container event list ${id}`)}\`, and check \`${formatTirCommand(`container get ${id}`)}\`.`
      );
    }
    return result.value;
  }

  private async waitForSavedImage(
    context: ContainerContext,
    sid: number,
    timeoutMs: number
  ): Promise<TirSavedImageItem> {
    const { id } = context.ref;
    // There is no get for one saved image, so read the container's list.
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

    const listHint = `Check \`${formatTirCommand(`container saved-image list ${id}`)}\`.`;
    if (result === undefined) {
      throw new CliError(`Saved image ${sid} is still being saved.`, {
        code: 'TIR_WAIT_TIMEOUT',
        exitCode: EXIT_CODES.general,
        suggestion: listHint
      });
    }
    if (result.failed) {
      throw containerError(
        'TIR_CONTAINER_SAVED_IMAGE_FAILED',
        `Saving image ${sid} from container ${id} ${result.value.status === 'failed' ? 'failed' : 'stopped: the image is gone'}.`,
        `${listHint} Try again with a running container.`
      );
    }
    return result.value;
  }

  private async runStateAction(
    context: ContainerContext,
    action: Extract<TirNotebookAction, 'restart' | 'start' | 'stop'>,
    isAlready: (status: string) => boolean,
    timeoutMs: number | undefined
  ): Promise<TirContainerStateCommandResult> {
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

    const goal: ContainerGoal =
      action === 'stop'
        ? 'stopped'
        : action === 'start'
          ? 'running'
          : 'restarted';
    return {
      action,
      changed: true,
      container_id: context.ref.id,
      item: await this.settle(context, goal, timeoutMs),
      waited: timeoutMs !== undefined
    };
  }

  // The pre-read for a write, plus what the attach functions need.
  private async writeContext(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<AttachContext> {
    const context = await this.read(containerId, options, { write: true });
    return {
      ...context,
      confirm: (force, question) => this.confirm(force, question),
      runtime: this.runtime
    };
  }

  private async task(
    containerId: string,
    options: TirContainerContextOptions,
    timeoutMs: number | undefined
  ): Promise<ContainerTask> {
    const context = await this.read(containerId, options, { write: true });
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
    containerId: string,
    options: TirContainerContextOptions,
    readOptions: ReadComputeOptions = {}
  ): Promise<ContainerContext & { raw: TirNotebookApiItem }> {
    const id = normalizePositiveId(
      containerId,
      'Container ID',
      '<containerId>'
    );
    const credentials = await this.credentials(options);
    const client = this.runtime.createTirNotebookClient(credentials);
    const ref = toRef(credentials, id);
    const raw = await readCompute(client, ref, readOptions);
    return { client, credentials, raw, ref };
  }

  // After a write went through: wait for the goal, or read the container
  // once. A failure here names the container as done and never exits 5.
  private async settle(
    context: Pick<ContainerContext, 'client' | 'ref'>,
    goal: ContainerGoal,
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
    options: TirContainerContextOptions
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
// wait only after the container was seen running or waiting, or after the
// third read.
function isFailedStatus(
  goal: ContainerGoal,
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
): TirContainerStateCommandResult {
  return {
    action,
    changed: false,
    container_id: raw.id,
    item: toTirNotebookItem(raw),
    waited: false
  };
}

function readWaitTimeout(options: TirContainerWaitOptions): number | undefined {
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
    : CONTAINER_POLL_INTERVAL_MS;
}

function assertHourly(raw: TirNotebookApiItem, id: number): void {
  if (raw.sku_details?.plan?.sku_type === 'committed') {
    throw containerError(
      'TIR_CONTAINER_COMMITTED',
      'A committed container cannot be stopped or started; it runs until its term ends.',
      `Choose what happens then with \`${formatTirCommand(`container update ${id} --post-commit-behavior hourly|delete`)}\`.`
    );
  }
}

function assertRunning(raw: TirNotebookApiItem, message: string): void {
  if (toTirStatus(raw.status) !== 'ready') {
    throw containerError(
      'TIR_NOT_RUNNING',
      message,
      `Start it with \`${formatTirCommand(`container start ${raw.id} --wait`)}\`.`
    );
  }
}

function readLogQuery(options: TirContainerLogOptions): {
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
        'The container was not deleted. Run delete without --reserve-public-ip, or free a reserved IP first.'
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
  context: ContainerContext,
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
  return containerError(
    'TIR_NOT_FOUND',
    `Saved image ${sid} was not saved from container ${id}.`,
    'To use it on another container, run create or update with --registry-id and --registry-image.'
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
