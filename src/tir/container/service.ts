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
import { parseWaitTimeout, sleep, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus
} from '../api.js';
import { toTirImageItems } from '../image/index.js';
import {
  diskResizeWarnings,
  readCompute,
  toTirNotebookItem,
  type ReadComputeOptions,
  type TirComputeRef,
  type TirNotebookAction,
  type TirNotebookApiItem,
  type TirNotebookItem
} from '../notebook/index.js';
import { explainKeptIpRefusal, keptIpCharge } from '../reserved-ip/index.js';
import {
  assertNotSavingImage,
  describeTirStatus,
  explainSavedImageDelete,
  explainWriteError,
  containerError,
  listContainerPlans,
  nameTakenError,
  readDiskLimit,
  usageError
} from './checks.js';
import { prepareCreate, readCreateFlags } from './create.js';
import {
  METRIC_INTERVALS,
  readLogQuery,
  toLogLines,
  toMetricItems
} from './observe.js';
import {
  checkSavedImageText,
  findSavedImage,
  normalizeSavedImageId,
  SAVED_IMAGE_NAME_PATTERN,
  SAVED_IMAGE_TAG_PATTERN,
  toSavedImageItem,
  waitForSavedImage
} from './saved-image.js';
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
  TirContainerContextOptions,
  TirContainerCreateCommandResult,
  TirContainerCreateOptions,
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
  TirContainerPlanListCommandResult,
  TirContainerPlanListOptions,
  TirContainerResizeOptions,
  TirContainerStateCommandResult,
  TirContainerStateOptions,
  TirContainerUpdateOptions,
  TirContainerUpgradeOptions,
  TirContainerWaitOptions,
  TirSavedImageCreateCommandResult,
  TirSavedImageCreateOptions,
  TirSavedImageDeleteCommandResult,
  TirSavedImageDeleteOptions,
  TirSavedImageListCommandResult,
  TirSavedImageRestoreCommandResult,
  TirSavedImageRestoreOptions
} from './types.js';

export const CONTAINER_DEFAULT_WAIT_TIMEOUT = '20m';
const CONTAINER_POLL_INTERVAL_MS = 10_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
// Test hook: the fake-API tests poll faster than a real container needs.
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const RESTART_WARNING = 'This restarts the container.';
const RUNNING_STATUSES = ['ready', 'waiting', 'queuing', 'pending'];
const STOPPED_STATUSES = ['stopped', 'terminating'];
const NOT_RUNNING_STATUSES = ['stopped', 'terminating', 'expired'];

export class TirContainerService {
  // The runtime itself, so isInteractive is read when a command runs.
  constructor(private readonly runtime: TirContainerRuntime) {}

  async listImages(
    options: TirContainerContextOptions
  ): Promise<TirContainerImageListCommandResult> {
    const credentials = await containerCredentials(this.runtime, options);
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
    const credentials = await containerCredentials(this.runtime, options);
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
    const credentials = await containerCredentials(this.runtime, options);
    const notebooks = await this.runtime
      .createTirNotebookClient(credentials)
      .listNotebooks('container');
    return { action: 'list', items: notebooks.map(toTirNotebookItem) };
  }

  async get(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerGetCommandResult> {
    const { raw } = await readContainer(this.runtime, containerId, options);
    return { action: 'get', item: toTirNotebookItem(raw) };
  }

  async create(
    options: TirContainerCreateOptions,
    json = false
  ): Promise<TirContainerCreateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const flags = readCreateFlags(options);
    const credentials = await containerCredentials(this.runtime, options);
    const prepared = await prepareCreate(this.runtime, credentials, flags);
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
        return await changePostCommitBehavior(
          task,
          group.behavior,
          options.force
        );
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
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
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
    try {
      await context.client.resizeDisk(context.ref.id, size);
    } catch (error: unknown) {
      throw explainWriteError(error, context.ref.id);
    }
    return {
      ...base,
      changed: true,
      disk_size_gb: size,
      item: await this.settle(context, 'running', undefined),
      warnings: diskResizeWarnings(context.raw, 'container')
    };
  }

  async start(
    containerId: string,
    options: TirContainerStateOptions
  ): Promise<TirContainerStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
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
    const context = await readContainer(this.runtime, containerId, options, {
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
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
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
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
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
    const question = `Delete container ${ref.id} (${raw.name}) and its workspace? The workspace cannot be recovered${committed ? ', and committed time is not refunded' : ''}.${keptIpCharge(reserve, publicIp)}`;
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
      throw reserve
        ? explainKeptIpRefusal(error, `Container ${ref.id} was not deleted`)
        : error;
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
    const context = await readContainer(this.runtime, containerId, options);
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
    const context = await readContainer(this.runtime, containerId, options);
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
    const context = await readContainer(this.runtime, containerId, options);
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
    const context = await readContainer(this.runtime, containerId, options);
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
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
    assertRunning(context.raw, `Container ${context.ref.id} must be running.`);

    const created = await context.client.createSavedImage(context.ref.id, body);
    const item =
      timeoutMs === undefined
        ? toSavedImageItem(created)
        : await afterWrite(created.id, () =>
            waitForSavedImage(
              this.runtime,
              containerPollIntervalMs(this.runtime),
              context,
              created.id,
              timeoutMs
            )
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
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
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
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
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
    const intervalMs = containerPollIntervalMs(this.runtime);
    if (goal === 'restarted') {
      // Pause once before polling a restart.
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

  private async task(
    containerId: string,
    options: TirContainerContextOptions,
    timeoutMs: number | undefined
  ): Promise<ContainerTask> {
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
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

  private async confirm(
    force: boolean | undefined,
    question: string
  ): Promise<boolean> {
    return await confirmUnlessForced(this.runtime, force, question);
  }
}

// The pre-read every container command starts from: the container, its
// client and the credentials it was read with.
export async function readContainer(
  runtime: TirContainerRuntime,
  containerId: string,
  options: TirContainerContextOptions,
  readOptions: ReadComputeOptions = {}
): Promise<ContainerContext & { raw: TirNotebookApiItem }> {
  const id = normalizePositiveId(containerId, 'Container ID', '<containerId>');
  const credentials = await containerCredentials(runtime, options);
  const client = runtime.createTirNotebookClient(credentials);
  const ref = toRef(credentials, id);
  const raw = await readCompute(client, ref, readOptions);
  return { client, credentials, raw, ref };
}

// How often a --wait polls. Unit tests inject this; the built CLI can
// only take the test env var.
export function containerPollIntervalMs(runtime: TirContainerRuntime): number {
  return runtime.pollIntervalMs ?? readTestPollIntervalMs();
}

async function containerCredentials(
  runtime: TirContainerRuntime,
  options: TirContainerContextOptions
): Promise<ResolvedTirCredentials> {
  return await resolveStoredTirCredentials(runtime.store, options, 'project');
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

// A test-only env var, because the built CLI used by the integration
// tests cannot take a dependency. Unit tests inject runtime.pollIntervalMs
// instead. Floored so a tiny value cannot turn a --wait into back-to-back
// reads.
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
