// container update (one change at a time) and container upgrade.
import { normalizePositiveId } from '../../core/normalize.js';
import {
  afterWrite,
  formatDeleteAtTermQuestion,
  formatHourlyRate,
  formatTirCommand,
  toTirStatus
} from '../api.js';
import {
  toTirNotebookItem,
  type TirNotebookApiItem,
  type TirNotebookItem,
  type TirPostCommitBehavior
} from '../notebook/index.js';
import type { TirPlanItem } from '../plan/index.js';
import {
  assertNotSavingImage,
  chargeQuestion,
  committedPlanRequest,
  describeTirStatus,
  explainWriteError,
  findCommittedPrice,
  findHourlyPlan,
  findPlanOfPrice,
  freeDiskFor,
  containerError,
  listContainerPlans,
  normalizeAddOns,
  normalizeBilling,
  normalizeImageSource,
  normalizeContainerName,
  resolveImage,
  spotPlanWarning,
  usageError,
  type CommittedChoice,
  type ImageSource,
  type NormalizedBilling
} from './checks.js';
import type {
  ContainerTask,
  TirContainerBilling,
  TirContainerStateCommandResult,
  TirContainerUpdateChange,
  TirContainerUpdateOptions,
  TirContainerUpgradeOptions
} from './types.js';

const RESTART_WARNING = 'This restarts the container.';

export type UpdateGroup =
  | { addOns: string[]; kind: 'add_ons' }
  | { behavior: TirPostCommitBehavior; kind: 'post_commit_behavior' }
  | { billing: NormalizedBilling; kind: 'billing' }
  | { kind: 'image'; source: ImageSource }
  | { kind: 'name'; name: string };

// update changes exactly one thing.
export function pickUpdateGroup(
  options: TirContainerUpdateOptions
): UpdateGroup {
  const groups: UpdateGroup[] = [];
  if (options.name !== undefined) {
    groups.push({ kind: 'name', name: normalizeContainerName(options.name) });
  }
  if (options.addOn !== undefined) {
    groups.push({
      addOns: normalizeAddOns(options.addOn, true),
      kind: 'add_ons'
    });
  }
  const billingGroup = readBillingGroup(options);
  if (billingGroup !== undefined) {
    groups.push(billingGroup);
  }
  const source = normalizeImageSource(options);
  if (source !== undefined) {
    groups.push({ kind: 'image', source });
  }

  const [group] = groups;
  if (group === undefined || groups.length > 1) {
    throw usageError(
      group === undefined
        ? 'Nothing to update.'
        : 'Change one thing at a time.',
      'Pass one of --name, --add-on, --post-commit-behavior, --billing-type committed --committed-plan-id <id>, or one image source.'
    );
  }
  return group;
}

function readBillingGroup(
  options: TirContainerUpdateOptions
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
      'update converts an hourly container to committed billing only.',
      'Pass --billing-type committed --committed-plan-id <id>.'
    );
  }
  return { billing, kind: 'billing' };
}

export async function rename(
  task: ContainerTask,
  name: string
): Promise<TirContainerStateCommandResult> {
  if (name === task.raw.name) {
    return updateResult(task, 'name', false, toTirNotebookItem(task.raw));
  }
  assertNotSavingImage(task.raw, task.ref.id);
  // A rename does not check the name, so check it here, across containers
  // and VMs as create does.
  const taken = (await task.client.listNotebooks()).some(
    (notebook) => notebook.id !== task.ref.id && notebook.name === name
  );
  if (taken) {
    // listNotebooks is scoped to this location, while create's own name
    // check is project-wide; a name taken in the other location is caught
    // by the server at create time.
    throw containerError(
      'TIR_CONTAINER_NAME_TAKEN',
      `A container or VM named ${name} already exists in this location.`,
      'Pick another --name.'
    );
  }
  await write(task, () =>
    task.client.runAction(task.ref.id, 'rename', { name })
  );
  return updateResult(task, 'name', true, await reread(task));
}

export async function changeAddOns(
  task: ContainerTask,
  addOns: string[]
): Promise<TirContainerStateCommandResult> {
  if (task.raw.app?.is_ssh_required === true) {
    throw containerError(
      'TIR_CONTAINER_SSH_IMAGE',
      'This image needs SSH; add-ons are not available.',
      'Add-ons work on JupyterLab images.'
    );
  }
  const current = Object.keys(task.raw.add_ons ?? {}).sort();
  if (current.join(',') === addOns.join(',')) {
    return updateResult(task, 'add_ons', false, toTirNotebookItem(task.raw));
  }
  assertNotSavingImage(task.raw, task.ref.id);
  // add_ons is always sent: [] clears the set.
  await write(task, () =>
    task.client.runAction(task.ref.id, 'add_ons_update', { add_ons: addOns })
  );
  return updateResult(task, 'add_ons', true, await reread(task));
}

export async function changePostCommitBehavior(
  task: ContainerTask,
  behavior: TirPostCommitBehavior,
  force: boolean | undefined
): Promise<TirContainerStateCommandResult> {
  const { id } = task.ref;
  const committedId = committedPriceId(task.raw);
  if (committedId === undefined) {
    throw usageError(
      `Container ${id} is on hourly billing.`,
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
      formatDeleteAtTermQuestion(`Container ${id}`, item.committed?.ends_at)
    ))
  ) {
    return cancelled(task, 'update', 'post_commit_behavior');
  }

  const hourlyPlanId =
    behavior === 'hourly' ? await hourlyPlanOf(task, committedId) : null;
  // The current committed id goes with it: an hourly id skips the API's
  // checks and fails.
  const body = committedPlanRequest({
    committedPlanId: committedId,
    days: null,
    hourlyPlanId,
    postCommitBehavior: behavior,
    price: null
  });
  await write(task, () => task.client.updatePlan(id, body));
  return updateResult(task, 'post_commit_behavior', true, await reread(task));
}

export async function convertToCommitted(
  task: ContainerTask,
  billing: NormalizedBilling,
  force: boolean | undefined
): Promise<TirContainerStateCommandResult> {
  const { id } = task.ref;
  assertHourlyPlan(task.raw, id);
  const status = toTirStatus(task.raw.status);
  if (task.raw.is_spot_instance === true) {
    throw containerError(
      'TIR_CONTAINER_NOT_CONVERTIBLE',
      'Spot containers cannot be converted to committed billing.',
      `Move it to a CPU or GPU plan first with \`${formatTirCommand(`container upgrade ${id} --plan-id <planId>`)}\`.`
    );
  }
  if (status === 'expired') {
    throw containerError(
      'TIR_CONTAINER_NOT_CONVERTIBLE',
      `Container ${id} is expired and cannot be converted.`,
      'Create a new container instead.'
    );
  }
  const plan = await currentPlan(task);
  const choice = findCommittedPrice(
    plan,
    billing.committedPlanId ?? 0,
    billing.postCommitBehavior
  );
  // The API does a plain convert only when the container is not stopped,
  // stopping or failed; otherwise the plan update also starts it.
  const startsAfter = ['stopped', 'terminating', 'error'].includes(status);
  const question = `${startsAfter ? `Container ${id} ${describeTirStatus(status)}; converting it also starts it. ` : ''}${chargeQuestion(plan, choice)}`;
  if (!(await task.confirm(force, question))) {
    return cancelled(task, 'update', 'billing');
  }

  await write(task, () =>
    task.client.updatePlan(id, committedPlanRequest(choice))
  );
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

export async function changeImage(
  task: ContainerTask,
  source: ImageSource,
  force: boolean | undefined
): Promise<TirContainerStateCommandResult> {
  const { id } = task.ref;
  assertNotSavingImage(task.raw, id);
  const resolved = await resolveImage(source, {
    image: task.runtime.createTirImageClient(task.credentials),
    registry: task.runtime.createTirRegistryClient(task.credentials)
  });
  await assertImageFitsPlan(task, source, resolved.sshRequired);

  const running = toTirStatus(task.raw.status) === 'ready';
  if (
    running &&
    !(await task.confirm(
      force,
      `Change the image of container ${id}? This restarts the container.`
    ))
  ) {
    return {
      ...cancelled(task, 'update', 'image'),
      warnings: [RESTART_WARNING]
    };
  }

  await write(task, () => task.client.updateImage(id, resolved.request));
  // A stopped container uses the new image at its next start.
  const waits = running && task.timeoutMs !== undefined;
  return {
    ...updateResult(
      task,
      'image',
      true,
      waits ? await task.wait('restarted') : await reread(task)
    ),
    waited: waits,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

async function assertImageFitsPlan(
  task: ContainerTask,
  source: ImageSource,
  sshRequired: boolean | undefined
): Promise<void> {
  if (source.type === 'pre-built') {
    const plans = await listContainerPlans(
      task.runtime.createTirPlanClient(task.credentials),
      source.versionId
    );
    const priceId = task.raw.sku_details?.plan?.sku_item_price_id;
    if (
      priceId === undefined ||
      findPlanOfPrice(plans, priceId) === undefined
    ) {
      throw usageError(
        `Image version ${source.versionId} does not run on this container's plan.`,
        `Change the plan first with \`${formatTirCommand(`container upgrade ${task.ref.id} --plan-id <planId>`)}\`.`
      );
    }
  }
  if (sshRequired === true && task.raw.is_ssh_enabled !== true) {
    throw usageError(
      source.type === 'pre-built'
        ? `Image version ${source.versionId} needs SSH, and SSH is off on container ${task.ref.id}.`
        : `This image needs SSH, and SSH is off on container ${task.ref.id}.`,
      'Add an SSH key to the container first, or pick an image that runs JupyterLab.'
    );
  }
}

// Moves a stopped hourly container to another plan; it then starts.
export async function upgradePlan(
  task: ContainerTask,
  options: TirContainerUpgradeOptions,
  json = false
): Promise<TirContainerStateCommandResult> {
  const planId = normalizePositiveId(options.planId, 'Plan ID', '--plan-id');
  const billing = normalizeBilling(options);
  const { id } = task.ref;
  assertHourlyPlan(task.raw, id);
  if (planId === task.raw.sku_details?.plan?.sku_item_price_id) {
    if (billing !== undefined) {
      throw usageError(
        `Plan ${planId} is already this container's plan.`,
        `Convert it with \`${formatTirCommand(`container update ${id} --billing-type committed --committed-plan-id <id>`)}\`.`
      );
    }
    return { ...unchangedResult(task, 'upgrade'), cancelled: false };
  }
  if (toTirStatus(task.raw.status) !== 'stopped') {
    throw containerError(
      'TIR_CONTAINER_NOT_STOPPED',
      `Container ${id} must be stopped to change its plan.`,
      `Stop it with \`${formatTirCommand(`container stop ${id} --wait`)}\`, then run the upgrade again.`
    );
  }

  const versionId = imageVersionOf(task.raw);
  const plan = findHourlyPlan(
    await listContainerPlans(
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
  // The question carries this sentence; when the question is skipped
  // (--force) or never shown (--json), stderr carries it before the write.
  const spot = spotPlanWarning(plan);
  if (spot !== undefined && (options.force === true || json)) {
    task.runtime.stderr.write(`${spot}\n`);
  }
  if (
    !(await task.confirm(options.force, upgradeQuestion(task, plan, choice)))
  ) {
    return cancelled(task, 'upgrade');
  }

  await write(task, () =>
    task.client.updatePlan(
      id,
      choice === undefined
        ? { sku_item_price_id: planId }
        : committedPlanRequest(choice)
    )
  );
  return {
    action: 'upgrade',
    cancelled: false,
    changed: true,
    container_id: id,
    item:
      task.timeoutMs === undefined
        ? await reread(task)
        : await task.wait('running'),
    waited: task.timeoutMs !== undefined,
    ...(choice === undefined ? {} : { billing: toBilling(choice) })
  };
}

function upgradeQuestion(
  task: ContainerTask,
  plan: TirPlanItem,
  choice: CommittedChoice | undefined
): string {
  return [
    `Container ${task.ref.id} moves to plan ${plan.name} and starts, billed ${choice === undefined ? `at ${formatHourlyRate(plan.hourly?.price, plan.currency, 'container')}` : 'on the new plan'}.`,
    spotPlanWarning(plan),
    freeDiskLine(task.raw, plan),
    choice === undefined ? 'Continue?' : chargeQuestion(plan, choice)
  ]
    .filter((part) => part !== undefined)
    .join(' ');
}

// A move from whole GPUs to CPU or MIG makes more of the workspace billable.
function freeDiskLine(
  raw: TirNotebookApiItem,
  plan: TirPlanItem
): string | undefined {
  const before = raw.free_disk_size_in_gb;
  const after = freeDiskFor(plan);
  const disk = raw.disk_size_in_gb ?? 0;
  if (
    before === null ||
    before === undefined ||
    after >= before ||
    disk <= after
  ) {
    return undefined;
  }
  const billable = disk - after - Math.max(0, disk - before);
  return `Its included workspace drops from ${before} GB to ${after} GB; ${billable} GB becomes billable.`;
}

// The API would quietly change only the end-of-term action of a committed
// container, so plan changes are refused here.
function assertHourlyPlan(raw: TirNotebookApiItem, id: number): void {
  if (committedPriceId(raw) !== undefined) {
    throw containerError(
      'TIR_CONTAINER_COMMITTED',
      `Container ${id} is on a committed plan.`,
      `Change its end-of-term action with \`${formatTirCommand(`container update ${id} --post-commit-behavior <behavior>`)}\`.`
    );
  }
}

function committedPriceId(raw: TirNotebookApiItem): number | undefined {
  const plan = raw.sku_details?.plan;
  return plan?.sku_type === 'committed' ? plan.sku_item_price_id : undefined;
}

// Pre-built containers list plans for their image; others list them all.
function imageVersionOf(raw: TirNotebookApiItem): number | undefined {
  return raw.image_type === 'pre-built'
    ? (raw.image_details?.version_id ?? undefined)
    : undefined;
}

async function currentPlan(task: ContainerTask): Promise<TirPlanItem> {
  const priceId = task.raw.sku_details?.plan?.sku_item_price_id;
  const plans = await listContainerPlans(
    task.runtime.createTirPlanClient(task.credentials),
    imageVersionOf(task.raw)
  );
  const plan = plans.find((candidate) => candidate.hourly?.plan_id === priceId);
  if (plan === undefined) {
    throw containerError(
      'TIR_CONTAINER_PLAN_NOT_OFFERED',
      `The plan of container ${task.ref.id} is not offered any more.`,
      `Move it to a listed plan with \`${formatTirCommand(`container upgrade ${task.ref.id} --plan-id <planId>`)}\` first.`
    );
  }
  return plan;
}

async function hourlyPlanOf(
  task: ContainerTask,
  committedId: number
): Promise<number> {
  const plans = await listContainerPlans(
    task.runtime.createTirPlanClient(task.credentials),
    imageVersionOf(task.raw)
  );
  const hourly = findPlanOfPrice(plans, committedId)?.hourly?.plan_id;
  if (hourly === undefined) {
    throw containerError(
      'TIR_CONTAINER_PLAN_NOT_OFFERED',
      `The hourly plan of container ${task.ref.id} is not offered any more.`,
      'Pick auto-renew or delete instead.'
    );
  }
  return hourly;
}

async function write(
  task: ContainerTask,
  call: () => Promise<void>
): Promise<void> {
  try {
    await call();
  } catch (error: unknown) {
    throw explainWriteError(error, task.ref.id);
  }
}

// Only after a write: a failure names the container as done.
async function reread(task: ContainerTask): Promise<TirNotebookItem> {
  return await afterWrite(task.ref.id, async () =>
    toTirNotebookItem(await task.client.getNotebook(task.ref.id))
  );
}

function toBilling(choice: CommittedChoice): TirContainerBilling {
  return {
    billing_type: 'committed',
    committed_plan_id: choice.committedPlanId,
    post_commit_behavior: choice.postCommitBehavior
  };
}

function updateResult(
  task: ContainerTask,
  change: TirContainerUpdateChange,
  changed: boolean,
  item: TirNotebookItem
): TirContainerStateCommandResult {
  return {
    action: 'update',
    cancelled: false,
    change,
    changed,
    container_id: task.ref.id,
    item,
    waited: false
  };
}

function unchangedResult(
  task: ContainerTask,
  action: 'update' | 'upgrade'
): TirContainerStateCommandResult {
  return {
    action,
    changed: false,
    container_id: task.ref.id,
    item: toTirNotebookItem(task.raw),
    waited: false
  };
}

function cancelled(
  task: ContainerTask,
  action: 'update' | 'upgrade',
  change?: TirContainerUpdateChange
): TirContainerStateCommandResult {
  return {
    ...unchangedResult(task, action),
    cancelled: true,
    ...(change === undefined ? {} : { change })
  };
}
