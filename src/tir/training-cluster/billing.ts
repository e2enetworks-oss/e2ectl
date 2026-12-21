// Hourly and committed billing: the flags, the plan, the end-of-term
// choice and the upfront charge.
import { confirmUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import {
  formatUpfrontChargeQuestion,
  requirePlanPrice,
  withAfterTerm
} from '../api.js';
import type { TirPlanApiItem } from '../plan/index.js';
import { call, type Context } from './context.js';
import type { CreateInput } from './create.js';
import { usageError } from './errors.js';
import { isGpuPlan, POLICY_TO_API } from './normalizers.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import type {
  TirPostCommitBehavior,
  TirTrainingClusterBillingOptions,
  TirTrainingClusterCreateOptions,
  TirTrainingClusterCreateResult
} from './types.js';

export const POST_COMMIT_BEHAVIORS: TirPostCommitBehavior[] = [
  'auto-renew',
  'hourly',
  'delete'
];

export type BillingChoice =
  | { planId: number; type: 'hourly' }
  | {
      behavior: TirPostCommitBehavior | undefined;
      committedPlanId: number;
      planId: number | undefined;
      type: 'committed';
    };

interface CommittedTerms {
  behavior: TirPostCommitBehavior;
  next: number | null;
  policy: string;
}

// Left out, the default depends on the plan; committedTerms picks it.
export function parseBehavior(
  value: string | undefined
): TirPostCommitBehavior | undefined {
  if (value === undefined) {
    return undefined;
  }
  const behavior = value as TirPostCommitBehavior;
  if (!POST_COMMIT_BEHAVIORS.includes(behavior)) {
    throw usageError(
      `--post-commit-behavior "${value ?? ''}" is not one of ${POST_COMMIT_BEHAVIORS.join(', ')}.`,
      'Pass auto-renew, hourly or delete.'
    );
  }
  return behavior;
}

export function parseCreateBilling(
  options: TirTrainingClusterCreateOptions
): BillingChoice {
  const type = options.billingType ?? 'hourly';
  const planId =
    options.planId === undefined
      ? undefined
      : normalizePositiveId(options.planId, 'Plan ID', '--plan-id');

  if (type === 'committed') {
    return {
      behavior: parseBehavior(options.postCommitBehavior),
      committedPlanId: requireCommittedPlanId(options),
      planId,
      type
    };
  }

  rejectCommittedFlags(options);
  if (planId === undefined) {
    throw usageError(
      'Pass --plan-id (the Hourly Plan ID from `e2ectl tir training-cluster plan list`).',
      'Or pass --billing-type committed --committed-plan-id <id>, or --private-cluster-id <id>.'
    );
  }
  return { planId, type: 'hourly' };
}

export function requireCommittedPlanId(
  options: TirTrainingClusterBillingOptions
): number {
  if (options.committedPlanId === undefined) {
    throw usageError(
      '--billing-type committed needs --committed-plan-id.',
      'Pick a committed plan from `e2ectl tir training-cluster plan list`.'
    );
  }
  return normalizePositiveId(
    options.committedPlanId,
    'Committed plan ID',
    '--committed-plan-id'
  );
}

function rejectCommittedFlags(options: TirTrainingClusterBillingOptions): void {
  if (options.committedPlanId !== undefined) {
    throw usageError(
      '--committed-plan-id needs --billing-type committed.',
      'Add --billing-type committed, or drop --committed-plan-id.'
    );
  }
  if (options.postCommitBehavior !== undefined) {
    throw usageError(
      '--post-commit-behavior needs --billing-type committed.',
      'Add --billing-type committed, or drop --post-commit-behavior.'
    );
  }
}

export function findSku(
  plans: TirPlanApiItem[],
  billing: BillingChoice
): TirPlanApiItem {
  const owner = (planId: number, skuType: string) =>
    plans
      .filter(isGpuPlan)
      .find((plan) =>
        (plan.plans ?? []).some(
          (price) =>
            price.sku_item_price_id === planId && price.sku_type === skuType
        )
      );

  const wanted =
    billing.type === 'committed' ? billing.committedPlanId : billing.planId;
  const sku = owner(wanted, billing.type);
  if (sku === undefined || sku.sku_id === undefined || sku.sku_id === null) {
    throw planNotFound(wanted);
  }

  if (billing.type === 'committed' && billing.planId !== undefined) {
    if (owner(billing.planId, 'hourly')?.sku_id !== sku.sku_id) {
      throw usageError(
        `Plan ${billing.planId} and committed plan ${billing.committedPlanId} are different machine types.`,
        'Pick both from the same row of `e2ectl tir training-cluster plan list`, or drop --plan-id.'
      );
    }
  }
  return sku;
}

function planNotFound(id: number): CliError {
  return usageError(
    `Plan ${id} is not a training cluster plan here.`,
    'Run `e2ectl tir training-cluster plan list`.'
  );
}

export function assertCapacity(sku: TirPlanApiItem, nodes: number): void {
  const free = sku.available_inventory_count;
  if (free !== undefined && free !== null && nodes > free) {
    throw new CliError(
      `Plan ${sku.name} has only ${free} free nodes right now.`,
      {
        code: 'TIR_NO_CAPACITY',
        exitCode: EXIT_CODES.general,
        suggestion: 'Ask for fewer nodes or another plan, or try later.'
      }
    );
  }
}

// What happens at the end of the term, as the API spells it.
export async function committedTerms(
  context: Context,
  sku: TirPlanApiItem,
  billing: {
    behavior: TirPostCommitBehavior | undefined;
    committedPlanId: number;
  }
): Promise<CommittedTerms> {
  const cannotRenew = sku.variant?.toLowerCase() === 'indiaai';
  // The console's default: a plan that cannot renew moves to
  // their counterpart's hourly plan when it has one, else are deleted.
  const behavior =
    billing.behavior ??
    (!cannotRenew
      ? 'auto-renew'
      : (await counterpartHourly(context, sku)) === undefined
        ? 'delete'
        : 'hourly');
  const policy = POLICY_TO_API[behavior];

  if (behavior === 'delete') {
    return { behavior, next: null, policy };
  }
  if (behavior === 'auto-renew') {
    if (cannotRenew) {
      throw usageError(
        'This plan cannot renew automatically; use --post-commit-behavior hourly or delete.',
        'Pass --post-commit-behavior hourly or delete.'
      );
    }
    return { behavior, next: billing.committedPlanId, policy };
  }

  // hourly: the same machine type's hourly plan; for a plan that cannot
  // renew, the hourly plan of its standard plan.
  const hourly = cannotRenew
    ? await counterpartHourly(context, sku)
    : sku.plans?.find((plan) => plan.sku_type === 'hourly');
  if (hourly === undefined) {
    throw usageError(
      'This plan has no hourly fallback; use --post-commit-behavior delete.',
      'Pass --post-commit-behavior delete.'
    );
  }
  return { behavior, next: hourly.sku_item_price_id, policy };
}

// The hourly plan of a plan's standard counterpart, if any.
async function counterpartHourly(
  context: Context,
  sku: TirPlanApiItem
): Promise<{ sku_item_price_id: number } | undefined> {
  const counterpart =
    sku.sku_id === undefined || sku.sku_id === null
      ? null
      : await call(context, (c) => c.getStandardCounterpart(sku.sku_id!));
  return counterpart?.plans?.find((plan) => plan.sku_type === 'hourly');
}

export async function confirmCharge(
  dependencies: TirTrainingClusterServiceDependencies,
  force: boolean | undefined,
  question: string
): Promise<boolean> {
  try {
    return await confirmUnlessForced(dependencies, force, question);
  } catch (error: unknown) {
    if (error instanceof AppError && error.code === 'CONFIRMATION_REQUIRED') {
      throw new CliError(
        'This charges for the full committed term now. Add --force to confirm.',
        {
          code: error.code,
          details: error.details,
          exitCode: error.exitCode,
          suggestion: 'Re-run the command with --force.'
        }
      );
    }
    throw error;
  }
}

export function priceOf(
  sku: TirPlanApiItem,
  planId: number
): { committed_days?: number; currency?: string; unit_price?: number } {
  return (
    (sku.plans ?? []).find((price) => price.sku_item_price_id === planId) ?? {}
  );
}

export function chargeQuestion(
  price: {
    committed_days?: number | null;
    currency?: string | null;
    unit_price?: number | null;
  },
  planId: number,
  nodes: number,
  behavior: string
): string {
  const question = formatUpfrontChargeQuestion({
    currency: price.currency ?? null,
    days: price.committed_days ?? 0,
    nodes,
    price: requirePlanPrice(price, planId, 'training-cluster plan list') * nodes
  });
  return withAfterTerm(question, 'training cluster', behavior);
}

export function createBilling(
  billing: CreateInput['billing'],
  behavior: TirPostCommitBehavior | undefined
): TirTrainingClusterCreateResult['billing'] {
  return billing.type === 'committed'
    ? {
        billing_type: 'committed',
        committed_plan_id: billing.committedPlanId,
        post_commit_behavior: behavior ?? billing.behavior ?? 'auto-renew'
      }
    : { billing_type: billing.type };
}
