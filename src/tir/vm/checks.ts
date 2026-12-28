// Input checks, plan and image lookups and error wording that the VM
// commands share.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  formatTirCommand,
  rebuildError,
  tirApiText,
  toTirStatus,
  withAfterTerm
} from '../api.js';
import type { TirImageApiVersion, TirImageClient } from '../image/index.js';
import {
  freeDiskForGpus,
  TIR_COMMITTED_POLICIES,
  type TirNotebookApiItem,
  type TirNotebookPlanRequest,
  type TirPostCommitBehavior
} from '../notebook/index.js';
import {
  listTirPlans,
  type TirPlanClient,
  type TirPlanItem
} from '../plan/index.js';
import type { TirVmBillingOptions } from './types.js';

const NAME_PATTERN = /^[A-Za-z]([A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const MAX_NAME_LENGTH = 50;
export const VM_MIN_DISK_GB = 30;
export const VM_MAX_DISK_GB = 2000;
export const VM_MAX_COUNT = 10;
const SPOT_SERIES = 'SPOT_INSTANCE';

export const IMAGE_LIST_COMMAND = 'vm image list';
export const PLAN_LIST_COMMAND = 'vm plan list';

export function normalizeVmName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (name.length > MAX_NAME_LENGTH || !NAME_PATTERN.test(name)) {
    throw usageError(
      'VM names start with a letter, end with a letter or digit, and use letters, digits, - and _ (up to 50).',
      'Pass a --name such as web-1.'
    );
  }
  return name;
}

// Every VM name in a batch must also fit, because the API appends -1, -2...
export function assertCountNameFits(name: string, count: number): void {
  if (count > 1 && name.length + 1 + String(count).length > MAX_NAME_LENGTH) {
    throw usageError(
      `--name is too long to add the batch suffix -${count}.`,
      `Use a name of ${MAX_NAME_LENGTH - 1 - String(count).length} characters or fewer with --count ${count}.`
    );
  }
}

export function normalizeVmCount(value: string | undefined): number {
  if (value === undefined) {
    return 1;
  }
  const count = Number(value.trim());
  if (!/^\d+$/.test(value.trim()) || count < 1 || count > VM_MAX_COUNT) {
    throw usageError(
      `--count must be a whole number from 1 to ${VM_MAX_COUNT}.`,
      'Pass --count 3 for three VMs.'
    );
  }
  return count;
}

export function normalizeVmDisk(value: string): number {
  const text = value.trim();
  const size = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!(size >= VM_MIN_DISK_GB && size <= VM_MAX_DISK_GB)) {
    throw usageError(
      `--disk must be a whole number of GB from ${VM_MIN_DISK_GB} to ${VM_MAX_DISK_GB}.`,
      'Pass --disk such as 200.'
    );
  }
  return size;
}

export function assertResizeDisk(current: number, size: number): void {
  if (size < current || size > VM_MAX_DISK_GB) {
    throw usageError(
      `--disk must be more than ${current} GB and at most ${VM_MAX_DISK_GB} GB.`,
      'A VM workspace can only grow.'
    );
  }
}

export async function listVmPlans(
  client: TirPlanClient,
  imageVersionId: number | undefined
): Promise<TirPlanItem[]> {
  const plans = await listTirPlans(
    client,
    { imageVersionId, service: 'vm' },
    IMAGE_LIST_COMMAND
  );
  return plans.filter((plan) => plan.series !== SPOT_SERIES);
}

export function findHourlyPlan(
  plans: TirPlanItem[],
  planId: number,
  imageVersionId: number | undefined
): TirPlanItem {
  const plan = plans.find((candidate) => candidate.hourly?.plan_id === planId);
  if (plan === undefined) {
    const forImage =
      imageVersionId === undefined
        ? ''
        : ` for image version ${imageVersionId}`;
    throw usageError(
      `Plan ${planId} is not an hourly VM plan${forImage}.`,
      `Pick an hourly plan id from \`${formatTirCommand(`vm plan list${imageVersionId === undefined ? '' : ` --image-version-id ${imageVersionId}`}`)}\`.`
    );
  }
  return plan;
}

export function findPlanOfPrice(
  plans: TirPlanItem[],
  priceId: number
): TirPlanItem | undefined {
  return plans.find(
    (plan) =>
      plan.hourly?.plan_id === priceId ||
      plan.committed.some((price) => price.plan_id === priceId)
  );
}

export interface CommittedChoice {
  committedPlanId: number;
  days: number | null;
  hourlyPlanId: number | null;
  postCommitBehavior: TirPostCommitBehavior;
  price: number | null;
}

export function findCommittedPrice(
  plan: TirPlanItem,
  committedPlanId: number,
  postCommitBehavior: TirPostCommitBehavior
): CommittedChoice {
  const price = plan.committed.find(
    (candidate) => candidate.plan_id === committedPlanId
  );
  if (price === undefined) {
    throw usageError(
      `Committed plan ${committedPlanId} is not one of the committed options of plan ${plan.name}.`,
      `Pick a committed[].plan_id of that plan from \`${formatTirCommand('vm plan list --json')}\`.`
    );
  }
  return {
    committedPlanId,
    days: price.days,
    hourlyPlanId: plan.hourly?.plan_id ?? null,
    postCommitBehavior,
    price: price.price
  };
}

export interface NormalizedBilling {
  committedPlanId: number | undefined;
  postCommitBehavior: TirPostCommitBehavior;
}

export function normalizeBilling(
  options: TirVmBillingOptions
): NormalizedBilling | undefined {
  const committed = options.billingType === 'committed';
  if (!committed && options.committedPlanId !== undefined) {
    throw usageError(
      '--committed-plan-id needs --billing-type committed.',
      'Pass --billing-type committed with it, or leave it out for hourly billing.'
    );
  }
  if (!committed && options.postCommitBehavior !== undefined) {
    throw usageError(
      '--post-commit-behavior is for committed billing only.',
      'Pass --billing-type committed --committed-plan-id <id> with it.'
    );
  }
  if (!committed) {
    return undefined;
  }
  if (options.committedPlanId === undefined) {
    throw usageError(
      '--billing-type committed needs --committed-plan-id.',
      `Pick a committed[].plan_id from \`${formatTirCommand('vm plan list --json')}\`.`
    );
  }
  return {
    committedPlanId: normalizePositiveId(
      options.committedPlanId,
      'Committed plan ID',
      '--committed-plan-id'
    ),
    postCommitBehavior: options.postCommitBehavior ?? 'auto-renew'
  };
}

export function committedPlanRequest(
  choice: CommittedChoice
): TirNotebookPlanRequest {
  const next =
    choice.postCommitBehavior === 'auto-renew'
      ? choice.committedPlanId
      : choice.postCommitBehavior === 'hourly'
        ? choice.hourlyPlanId
        : null;
  return {
    committed_instance_policy:
      TIR_COMMITTED_POLICIES[choice.postCommitBehavior],
    ...(next === null ? {} : { next_sku_item_price_id: next }),
    sku_item_price_id: choice.committedPlanId
  };
}

export function chargeQuestion(
  plan: TirPlanItem,
  choice: CommittedChoice,
  count = 1
): string {
  return withAfterTerm(
    baseChargeQuestion(plan, choice, count),
    count === 1 ? 'VM' : 'VMs',
    choice.postCommitBehavior,
    count
  );
}

function baseChargeQuestion(
  plan: TirPlanItem,
  choice: CommittedChoice,
  count: number
): string {
  if (choice.price === null || choice.days === null) {
    return `This charges committed plan ${choice.committedPlanId} of ${plan.name} now${count > 1 ? ` for ${count} VMs` : ''} and is not refunded. Continue?`;
  }
  const total = Math.round(choice.price * count * 100) / 100;
  const amount = `${total} ${plan.currency ?? ''}`.trim();
  return `This charges ${amount} for ${choice.days} days${count > 1 ? ` for ${count} VMs` : ''} now and is not refunded. Continue?`;
}

export function freeDiskFor(plan: TirPlanItem): number {
  return freeDiskForGpus(plan.series === 'MIG' ? 0 : (plan.gpu?.count ?? 0));
}

// The image version must be in the VM catalogue (app_name=vm).
export async function findVmImageVersion(
  client: TirImageClient,
  versionId: number
): Promise<TirImageApiVersion> {
  const version = (await client.listImages({ appName: 'vm' }))
    .filter((image) => image.is_internal !== true)
    .flatMap((image) => image.versions ?? [])
    .find(
      (candidate) =>
        candidate.image_version_id === versionId &&
        candidate.is_internal !== true
    );
  if (version === undefined) {
    throw new CliError(`Image version ${versionId} is not a VM image.`, {
      code: 'TIR_IMAGE_VERSION_NOT_FOUND',
      exitCode: EXIT_CODES.usage,
      suggestion: `Run \`${formatTirCommand(IMAGE_LIST_COMMAND)}\` and pick a listed version id.`
    });
  }
  return version;
}

export function committedPriceId(raw: TirNotebookApiItem): number | undefined {
  const plan = raw.sku_details?.plan;
  return plan?.sku_type === 'committed' ? plan.sku_item_price_id : undefined;
}

export function assertHourly(raw: TirNotebookApiItem, id: number): void {
  if (committedPriceId(raw) !== undefined) {
    throw vmError(
      'TIR_VM_COMMITTED',
      `VM ${id} is on a committed plan.`,
      `Change its end-of-term action with \`${formatTirCommand(`vm update ${id} --post-commit-behavior <behavior>`)}\`.`
    );
  }
}

export function assertHourlyForPower(
  raw: TirNotebookApiItem,
  id: number
): void {
  if (committedPriceId(raw) !== undefined) {
    throw vmError(
      'TIR_VM_COMMITTED',
      'A VM on a committed plan cannot be stopped or started until its term ends.',
      `Choose what happens then with \`${formatTirCommand(`vm update ${id} --post-commit-behavior <behavior>`)}\`.`
    );
  }
}

export function imageVersionOf(raw: TirNotebookApiItem): number | undefined {
  return raw.image_type === 'pre-built'
    ? (raw.image_details?.version_id ?? undefined)
    : undefined;
}

export function describeTirStatus(status: string): string {
  switch (status) {
    case 'not_found':
      return 'is missing';
    case 'error':
    case 'failed':
      return 'has failed';
    case 'terminating':
      return 'is stopping';
    default:
      return `is ${status.replace(/_/g, ' ')}`;
  }
}

export function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

export function vmError(
  code: string,
  message: string,
  suggestion: string
): CliError {
  return new CliError(message, {
    code,
    exitCode: EXIT_CODES.general,
    suggestion
  });
}

interface WriteFailure {
  code: string;
  message?: string;
  pattern: RegExp;
  suggestion: (id: number | undefined) => string;
}

const WRITE_FAILURES: WriteFailure[] = [
  {
    // E2E saves and bills the new size only after the disk has grown.
    code: 'TIR_DISK_RESIZE_FAILED',
    message:
      'E2E could not change the disk size. The saved size and price stay the same.',
    pattern: /disk size updation failed/i,
    suggestion: () =>
      'Wait a few minutes and try again. Contact E2E support if it keeps failing.'
  },
  {
    code: 'TIR_NO_CAPACITY',
    pattern: /inventory temporarily unavailable/i,
    suggestion: () =>
      `Try again later, or pick a plan with available: yes in \`${formatTirCommand(PLAN_LIST_COMMAND)}\`.`
  },
  {
    code: 'TIR_INSUFFICIENT_CREDIT',
    pattern: /insufficient credits/i,
    suggestion: () =>
      'Add credit in the TIR console, then run the command again.'
  },
  {
    code: 'TIR_VM_PRIVATE_NETWORK',
    message:
      "The project's private network could not be set up. Nothing was launched; try again.",
    pattern: /could not set up the project's vpc/i,
    suggestion: () => 'Try the command again.'
  },
  {
    code: 'TIR_VM_LAST_IP',
    message: 'This is the only IP on the VM, so it cannot be detached.',
    pattern: /at least one ip/i,
    suggestion: (id) =>
      `Attach another one first with \`${formatTirCommand(`vm reserved-ip attach ${id ?? '<vmId>'} --reserved-ip-id <id>`)}\`, or attach a VPC.`
  },
  {
    code: 'TIR_VM_ACTION_IN_PROGRESS',
    pattern:
      /another start, stop or restart is still in progress|couldn.t be confirmed right now/i,
    suggestion: (id) =>
      `Check \`${formatTirCommand(`vm get ${id ?? '<vmId>'}`)}\`, then retry.`
  }
];

export function explainWriteError(
  error: unknown,
  id: number | undefined
): unknown {
  if (
    !(error instanceof AppError) ||
    (error.httpStatus !== 400 && error.httpStatus !== 412)
  ) {
    return error;
  }
  const text = `${tirApiText(error)} ${error.message}`;
  const failure = WRITE_FAILURES.find((candidate) =>
    candidate.pattern.test(text)
  );
  return failure === undefined
    ? error
    : rebuildError(error, {
        code: failure.code,
        ...(failure.message === undefined ? {} : { message: failure.message }),
        suggestion: failure.suggestion(id)
      });
}

export function statusIs(raw: TirNotebookApiItem, status: string): boolean {
  return toTirStatus(raw.status) === status;
}
