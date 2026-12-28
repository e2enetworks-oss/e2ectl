// VM update (one change at a time) and VM upgrade.
import { normalizePositiveId } from '../../core/normalize.js';
import {
  formatDeleteAtTermQuestion,
  formatHourlyRate,
  formatTirCommand,
  toTirStatus
} from '../api.js';
import {
  toTirNotebookItem,
  type TirNotebookApiItem,
  type TirNotebookItem
} from '../notebook/index.js';
import type { TirPlanItem } from '../plan/index.js';
import {
  assertHourly,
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
import type {
  TirVmBilling,
  TirVmStateCommandResult,
  TirVmTask,
  TirVmUpdateChange,
  TirVmUpdateOptions,
  TirVmUpgradeOptions
} from './types.js';
import { reread } from './wait.js';

export type UpdateGroup =
  | {
      behavior: 'auto-renew' | 'delete' | 'hourly';
      kind: 'post_commit_behavior';
    }
  | { billing: NormalizedBilling; kind: 'billing' }
  | { kind: 'name'; name: string };

export function pickUpdateGroup(options: TirVmUpdateOptions): UpdateGroup {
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

export async function rename(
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

export async function changePostCommitBehavior(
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

export async function convertToCommitted(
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

export async function upgradePlan(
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

export function unchanged(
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
