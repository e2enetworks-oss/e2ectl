// Committed plan prices, the upfront-charge questions, the billing summary
// each command prints, and the renewal rules for a committed node pool.
import { formatTirCommand, formatUpfrontChargeQuestion } from '../api.js';
import type { TirPostCommitBehavior } from '../notebook/index.js';
import type { TirPlanItem } from '../plan/index.js';
import {
  findCommittedPrice,
  KUBERNETES_PLAN_LIST,
  usage,
  type CommittedChoice,
  type HourlyPlanChoice,
  type PoolBilling
} from './checks.js';
import type {
  TirKubernetesBillingSummary,
  TirKubernetesNodePool
} from './types.js';

export function committedFor(
  plan: HourlyPlanChoice,
  billing: PoolBilling
): CommittedChoice | undefined {
  if (billing.committedPlanId === undefined) {
    return undefined;
  }
  return findCommittedPrice(
    plan.item,
    billing.committedPlanId,
    billing.postCommitBehavior
  );
}

export function requireSkuId(plan: HourlyPlanChoice): number {
  if (plan.item.sku_id === null) {
    throw usage(
      `Plan ${plan.planId} has no SKU id.`,
      `Run \`${formatTirCommand(KUBERNETES_PLAN_LIST)}\` again.`
    );
  }
  return plan.item.sku_id;
}

function isPricedPool(pool: {
  choice: CommittedChoice;
  nodes: number;
}): pool is {
  choice: CommittedChoice & { days: number; price: number };
  nodes: number;
} {
  return pool.choice.price !== null && pool.choice.days !== null;
}

interface ChargedPool {
  choice: CommittedChoice;
  label?: string;
  nodes: number;
}

const AFTER_TERM: Record<TirPostCommitBehavior, string> = {
  'auto-renew': 'renews and charges again',
  delete: 'is deleted',
  hourly: 'moves to hourly billing'
};

const AFTER_TERM_PLURAL: Record<TirPostCommitBehavior, string> = {
  'auto-renew': 'renew and charge again',
  delete: 'are deleted',
  hourly: 'move to hourly billing'
};

// The charge, then what happens to each committed pool when its term ends.
export function chargeBody(
  pools: {
    choice: CommittedChoice | undefined;
    label?: string;
    nodes: number;
  }[]
): string | undefined {
  const charged = pools.filter(
    (pool): pool is ChargedPool => pool.choice !== undefined
  );
  if (charged.length === 0) {
    return undefined;
  }
  return `${priceBody(charged)} ${afterTerm(charged)}`;
}

// Names each committed part; parts that end the same way share one clause.
function afterTerm(charged: ChargedPool[]): string {
  const labels = charged.map((pool) => pool.label ?? 'the node pool');
  const behaviors = new Set(
    charged.map((pool) => pool.choice.postCommitBehavior)
  );
  if (charged.length > 1 && behaviors.size === 1) {
    const behavior = charged[0]!.choice.postCommitBehavior;
    return `At the end of the term ${labels.join(' and ')} ${AFTER_TERM_PLURAL[behavior]}.`;
  }
  const parts = charged.map(
    (pool, index) =>
      `${labels[index]} ${AFTER_TERM[pool.choice.postCommitBehavior]}`
  );
  return `At the end of the term ${parts.join(', and ')}.`;
}

function priceBody(charged: ChargedPool[]): string {
  if (charged.some((pool) => !isPricedPool(pool))) {
    return `This charges the committed plan${charged.length > 1 ? 's' : ''} now and is not refunded.`;
  }
  const priced = charged.filter(isPricedPool);
  const first = priced[0]!.choice;

  // Pools on different terms or currencies cannot share one summed line.
  const sameTerms = priced.every(
    (pool) =>
      pool.choice.currency === first.currency && pool.choice.days === first.days
  );
  if (!sameTerms) {
    return priced
      .map((pool) =>
        formatUpfrontChargeQuestion(
          {
            currency: pool.choice.currency,
            days: pool.choice.days,
            nodes: pool.nodes,
            price: pool.choice.price * pool.nodes
          },
          { question: false }
        )
      )
      .join(' ');
  }

  const total = priced.reduce(
    (sum, pool) => sum + pool.choice.price * pool.nodes,
    0
  );
  return formatUpfrontChargeQuestion(
    {
      currency: first.currency,
      days: first.days,
      price: total
    },
    { question: false }
  );
}

export function chargeQuestion(
  pools: {
    choice: CommittedChoice | undefined;
    label?: string;
    nodes: number;
  }[]
): string | undefined {
  const body = chargeBody(pools);
  return body === undefined ? undefined : `${body} Continue?`;
}

export function billingExtras(
  controlPlan: HourlyPlanChoice,
  controlBilling: PoolBilling,
  poolPlan: HourlyPlanChoice,
  poolBilling: PoolBilling
): {
  billing?: {
    control_plane: TirKubernetesBillingSummary;
    node_pool: TirKubernetesBillingSummary;
  };
} {
  if (!controlBilling.given && !poolBilling.given) {
    return {};
  }
  return {
    billing: {
      control_plane: billingSummary(controlPlan.planId, controlBilling),
      node_pool: billingSummary(poolPlan.planId, poolBilling)
    }
  };
}

export function billingExtra(
  plan: HourlyPlanChoice,
  billing: PoolBilling
): { billing?: TirKubernetesBillingSummary } {
  return billing.given ? { billing: billingSummary(plan.planId, billing) } : {};
}

function billingSummary(
  hourlyPlanId: number,
  billing: PoolBilling
): TirKubernetesBillingSummary {
  return {
    billing_type: billing.billingType,
    committed_plan_id: billing.committedPlanId ?? null,
    plan_id: hourlyPlanId,
    post_commit_behavior:
      billing.billingType === 'committed' ? billing.postCommitBehavior : null
  };
}

export function assertRenewal(
  pool: TirKubernetesNodePool,
  poolId: number,
  behavior: TirPostCommitBehavior | undefined
): { behavior: TirPostCommitBehavior; changed: boolean } {
  if (behavior === undefined) {
    throw usage(
      'Nothing to update.',
      'Pass --post-commit-behavior, or --billing-type committed --committed-plan-id to convert.'
    );
  }
  if (pool.commitment === null) {
    throw usage(
      `Pool ${poolId} is hourly; --post-commit-behavior alone changes a committed pool's renewal.`,
      'To move it to committed, pass --billing-type committed --committed-plan-id <id>.'
    );
  }
  return {
    behavior,
    changed: pool.commitment.post_commit_behavior !== behavior
  };
}

export function renewalNextPlan(
  behavior: TirPostCommitBehavior,
  pool: TirKubernetesNodePool,
  source: TirPlanItem
): number {
  const next =
    behavior === 'auto-renew'
      ? (pool.plan?.plan_id ?? null)
      : (source.hourly?.plan_id ?? null);
  if (next === null) {
    throw usage(
      `Plan ${pool.plan?.plan_id ?? pool.id} has no hourly plan to continue on.`,
      'Use --post-commit-behavior auto-renew.'
    );
  }
  return next;
}

export function findPlanForPool(
  plans: TirPlanItem[],
  planId: number | null | undefined
): TirPlanItem {
  const byPlan = plans.find(
    (candidate) =>
      candidate.hourly?.plan_id === planId ||
      candidate.committed.some((price) => price.plan_id === planId)
  );
  if (byPlan !== undefined) {
    return byPlan;
  }
  throw usage(
    `Plan ${planId ?? '<id>'} is not in the Kubernetes plan list.`,
    `Run \`${formatTirCommand(KUBERNETES_PLAN_LIST)}\`.`
  );
}
