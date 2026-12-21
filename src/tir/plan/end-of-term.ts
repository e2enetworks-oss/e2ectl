// What happens when a committed term ends, shared by the products that sell
// committed plans for several nodes.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import type { TirPlanApiItem } from './types.js';

export type TirEndOfTerm = 'auto-renew' | 'delete' | 'hourly';

// Plans come in families; only the standard one renews a committed term.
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
  ) => Promise<TirPlanApiItem | null>,
  noHourlyMessage: string
): Promise<{ behavior: TirEndOfTerm; next: number | null }> {
  const fixedTerm = cannotRenew(sku);
  if (behavior === 'auto-renew' && fixedTerm) {
    throw usageError(
      'This plan cannot renew automatically; use --post-commit-behavior hourly or delete.',
      'Pass --post-commit-behavior hourly or delete.'
    );
  }
  if (behavior === 'auto-renew' || (behavior === undefined && !fixedTerm)) {
    return { behavior: 'auto-renew', next: committedPlanId };
  }
  if (behavior === 'delete') {
    return { behavior, next: null };
  }

  const source = !fixedTerm
    ? sku
    : sku.sku_id === undefined || sku.sku_id === null
      ? null
      : await readStandardPlan(planFamily(sku), sku.sku_id);
  const hourly = source?.plans?.find((plan) => plan.sku_type === 'hourly');
  if (hourly !== undefined) {
    return { behavior: 'hourly', next: hourly.sku_item_price_id };
  }
  if (behavior === undefined) {
    return { behavior: 'delete', next: null };
  }
  throw usageError(noHourlyMessage, 'Pass --post-commit-behavior delete.');
}

function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}
