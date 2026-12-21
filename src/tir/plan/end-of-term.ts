// What happens when a committed term ends, shared by the products that sell
// committed plans for several nodes.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import type { TirPlanApiItem } from './types.js';

type TirEndOfTerm = 'auto-renew' | 'delete' | 'hourly';

// Plans come in families; only the standard one renews a committed term. The
// standard plan behind a plan of another family is read under that family's
// name, so the family comes from the plan data and is never written here.
const STANDARD_FAMILY = 'e2e';

export function planFamily(plan: { variant?: string | null }): string {
  return (plan.variant ?? STANDARD_FAMILY).toLowerCase();
}

export function cannotRenew(plan: { variant?: string | null }): boolean {
  return planFamily(plan) !== STANDARD_FAMILY;
}

// The choice (the console's default when left out) and the plan that follows
// the term: the committed plan again, an hourly plan, or none. A plan that
// cannot renew moves to its standard plan's hourly plan, read only when needed.
export async function resolveEndOfTerm(
  sku: TirPlanApiItem,
  committedPlanId: number,
  behavior: TirEndOfTerm | undefined,
  readStandardPlan: (
    family: string,
    skuId: number
  ) => Promise<TirPlanApiItem | null>
): Promise<{ behavior: TirEndOfTerm; next: number | null }> {
  const fixedTerm = cannotRenew(sku);
  if (behavior === 'delete') {
    return { behavior, next: null };
  }
  if (!fixedTerm && behavior !== 'hourly') {
    return { behavior: 'auto-renew', next: committedPlanId };
  }

  const hourly = await hourlyPlan(sku, fixedTerm, readStandardPlan);
  if (behavior === 'auto-renew') {
    throw usageError(
      `Plan ${sku.name} cannot renew automatically.`,
      hourly === undefined
        ? 'Pass --post-commit-behavior delete.'
        : 'Pass --post-commit-behavior hourly or delete.'
    );
  }
  if (hourly !== undefined) {
    return { behavior: 'hourly', next: hourly.sku_item_price_id };
  }
  if (behavior === undefined) {
    return { behavior: 'delete', next: null };
  }
  throw usageError(
    `Plan ${sku.name} has no hourly plan to switch to.`,
    'Pass --post-commit-behavior delete.'
  );
}

// The same machine's hourly plan; for a plan that cannot renew, the one its
// standard plan has. The standard plan is read under the plan's family.
async function hourlyPlan(
  sku: TirPlanApiItem,
  fixedTerm: boolean,
  readStandardPlan: (
    family: string,
    skuId: number
  ) => Promise<TirPlanApiItem | null>
): Promise<{ sku_item_price_id: number } | undefined> {
  const source = !fixedTerm
    ? sku
    : sku.sku_id === undefined || sku.sku_id === null
      ? null
      : await readStandardPlan(planFamily(sku), sku.sku_id);
  return source?.plans?.find((plan) => plan.sku_type === 'hourly');
}

function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}
