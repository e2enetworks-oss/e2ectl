// Plan changes and what they cost: endpoint upgrade, committed terms and the
// price of added workers.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import {
  afterWrite,
  formatAddedCost,
  formatHourlyRate,
  withAfterTerm
} from '../api.js';
import { listTirPlans, type TirPlanItem } from '../plan/index.js';
import { assertEndpointId, filterInferencePlans, usage } from './checks.js';
import {
  isCommitted,
  normalizedStatus,
  numberOr,
  toItem,
  toPlan
} from './mappers.js';
import {
  ask,
  declined,
  preRead,
  WAIT_TIMEOUTS,
  waitForEndpoint
} from './read.js';
import type { TirEndpointServiceDependencies } from './service.js';
import type {
  TirEndpointApiItem,
  TirEndpointBilling,
  TirEndpointStateCommandResult,
  TirEndpointUpgradeOptions
} from './types.js';
import { buildUpgradeBody } from './update.js';

// eslint-disable-next-line eslint/complexity
export async function upgrade(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointUpgradeOptions
): Promise<TirEndpointStateCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  if (isCommitted(read.raw)) {
    throw usage(
      'Committed endpoints keep their plan until the term ends.',
      'Use `e2ectl tir endpoint update --post-commit-behavior`, or delete it.'
    );
  }
  const stopped = normalizedStatus(read.raw) === 'stopped';
  const planId = normalizePositiveId(options.planId, 'Plan ID', '--plan-id');
  const plans = filterInferencePlans(
    await listTirPlans(
      dependencies.createTirPlanClient(read.credentials),
      {
        service: 'inference_service',
        framework: read.raw.framework ?? undefined
      },
      'endpoint framework list'
    )
  );
  const target = plans.find((plan) => plan.hourly?.plan_id === planId);
  if (target === undefined) {
    throw usage(
      `Plan ${planId} is not a CPU or GPU hourly plan for this endpoint.`,
      'Run `e2ectl tir endpoint plan list` and pass one of its hourly plan ids.'
    );
  }
  if (stopped && read.raw.sku_details?.specs?.series !== target.series) {
    throw usage(
      'It is stopped; a change across series starts it and begins billing.',
      'Start it first, or change the plan within the same series.'
    );
  }

  const committed = readUpgradeBilling(options, target, currentMin(read.raw));
  // A stopped endpoint runs no workers, and a committed plan needs one.
  if (stopped && committed !== undefined) {
    throw usage(
      'A stopped endpoint cannot move to a committed plan.',
      `Start it with \`e2ectl tir endpoint start ${id}\`, then upgrade.`
    );
  }
  // One question: a committed move names its charge, an hourly one its rate.
  // A committed move is never on a stopped endpoint, so its workers restart.
  const question =
    committed === undefined
      ? upgradeQuestion(
          read.raw.name,
          formatHourlyRate(target.hourly?.price, target.currency, 'worker'),
          stopped
        )
      : committed.question.replace(
          / Continue\?$/,
          ' Its workers restart. Continue?'
        );
  if (!(await ask(dependencies, question, options.force))) {
    return declined('upgrade', id, read.raw, read.credentials);
  }

  const body = buildUpgradeBody(
    read.raw,
    stopped ? 'update' : 'patch',
    planId,
    target.sku_id ?? undefined,
    stopped,
    committed?.choice
  );
  await read.client.endpointAction(id, body);
  const timeoutMs =
    options.wait === true
      ? parseWaitTimeout(options.waitTimeout || WAIT_TIMEOUTS.upgrade)
      : undefined;
  const item = await afterWrite(id, async () => {
    if (timeoutMs === undefined) {
      return toItem(await read.client.getEndpoint(id), read.credentials, true);
    }
    return await waitForEndpoint(
      dependencies,
      read.client,
      id,
      read.credentials,
      timeoutMs,
      false,
      // A stopped endpoint stays stopped after a plan change.
      stopped ? 'stopped' : 'ready'
    );
  });
  return {
    action: 'upgrade',
    ...(committed === undefined ? {} : { billing: committed.summary }),
    changed: true,
    endpoint_id: id,
    item,
    waited: timeoutMs !== undefined,
    ...(committed === undefined && target.hourly?.price != null
      ? {
          warnings: [
            `The new rate is ${formatHourlyRate(target.hourly.price, target.currency, 'worker')}.`
          ]
        }
      : {})
  };
}

// What added workers cost. Workers above the committed count are billed by
// the hour, so a committed endpoint takes the rate of its hourly plan.
export async function addedWorkers(
  dependencies: TirEndpointServiceDependencies,
  read: { credentials: ResolvedTirCredentials; raw: TirEndpointApiItem },
  added: number
): Promise<string> {
  const plan = isCommitted(read.raw)
    ? await ownPlan(dependencies, read.raw, read.credentials)
    : undefined;
  const own = toPlan(read.raw);
  return formatAddedCost({
    added,
    currency: plan?.currency ?? own.currency,
    price: isCommitted(read.raw) ? plan?.hourly?.price : own.price_per_hour,
    unit: 'worker',
    upTo: true
  });
}

async function ownPlan(
  dependencies: TirEndpointServiceDependencies,
  raw: TirEndpointApiItem,
  credentials: ResolvedTirCredentials
): Promise<TirPlanItem | undefined> {
  const skuId = raw.sku_details?.specs?.sku_id;
  const plans = await listTirPlans(
    dependencies.createTirPlanClient(credentials),
    { framework: raw.framework ?? undefined, service: 'inference_service' },
    'endpoint framework list'
  );
  return typeof skuId === 'number'
    ? plans.find((plan) => plan.sku_id === skuId)
    : undefined;
}

// The hourly plan of the endpoint's own SKU, needed for a term that ends on
// hourly billing.
export async function hourlyPlanFor(
  dependencies: TirEndpointServiceDependencies,
  raw: TirEndpointApiItem,
  credentials: ResolvedTirCredentials
): Promise<number> {
  const hourly = (await ownPlan(dependencies, raw, credentials))?.hourly;
  if (hourly === undefined || hourly === null) {
    throw usage(
      "This endpoint's plan has no hourly plan to continue on.",
      'Use --post-commit-behavior auto-renew or delete.'
    );
  }
  return hourly.plan_id;
}

function upgradeQuestion(
  name: string,
  rate: string | undefined,
  stopped: boolean
): string {
  return [
    `Move model endpoint ${name} to the new plan?`,
    ...(rate === undefined
      ? []
      : [`It is billed at ${rate}${stopped ? ' once it starts' : ''}.`]),
    ...(stopped ? [] : ['Its workers restart.']),
    'Continue?'
  ].join(' ');
}

export function currentMin(raw: TirEndpointApiItem): number {
  return (
    numberOr(raw.auto_scale_policy?.min_replicas) ?? numberOr(raw.replica) ?? 0
  );
}

// eslint-disable-next-line eslint/complexity
function readUpgradeBilling(
  options: TirEndpointUpgradeOptions,
  plan: TirPlanItem,
  workers: number
):
  | {
      choice: {
        committed_replicas: number;
        next_sku_item_price_id: number | null;
        policy: string;
        sku_item_price_id: number;
      };
      question: string;
      summary: TirEndpointBilling;
    }
  | undefined {
  if (options.billingType === 'hourly') {
    if (
      options.committedPlanId !== undefined ||
      options.postCommitBehavior !== undefined
    ) {
      throw usage(
        '--committed-plan-id and --post-commit-behavior are for a committed upgrade.',
        'Add --billing-type committed, or drop them.'
      );
    }
    return undefined;
  }
  const committedPlanId = normalizePositiveId(
    options.committedPlanId ?? '',
    'Committed plan ID',
    '--committed-plan-id'
  );
  const committed = plan.committed.find(
    (candidate) => candidate.plan_id === committedPlanId
  );
  if (committed === undefined) {
    throw usage(
      `Committed plan ${committedPlanId} is not one of ${plan.name}'s committed options.`,
      'Run `e2ectl tir endpoint plan list --json` to see them.'
    );
  }
  if (workers < 1) {
    throw usage(
      'A committed upgrade needs at least one worker.',
      'Start with one.'
    );
  }
  const behavior = options.postCommitBehavior ?? 'auto-renew';
  const policy =
    behavior === 'hourly'
      ? 'convert_to_hourly_billing'
      : behavior === 'delete'
        ? 'auto_terminate'
        : 'auto_renew';
  const next =
    behavior === 'auto-renew'
      ? committedPlanId
      : behavior === 'hourly'
        ? (plan.hourly?.plan_id ?? null)
        : null;
  const total = committed.price === null ? null : committed.price * workers;
  return {
    choice: {
      committed_replicas: workers,
      next_sku_item_price_id: next,
      policy,
      sku_item_price_id: committedPlanId
    },
    question: withAfterTerm(
      `This charges ${total ?? '?'} ${plan.currency ?? ''} for ${workers} worker${workers === 1 ? '' : 's'} for ${committed.days ?? '?'} days now and is not refunded. Continue?`.trim(),
      'endpoint',
      behavior
    ),
    summary: {
      billing_type: 'committed',
      committed_days: committed.days,
      committed_plan_id: committedPlanId,
      committed_replicas: workers,
      currency: plan.currency,
      post_commit_behavior: behavior,
      upfront_amount: total
    }
  };
}
