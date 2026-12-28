// Reads the volume plan list into one row per size, with its committed plans.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizeOptionalString } from './normalizers.js';
import type {
  VolumeCommittedPlan,
  VolumeCommittedPlanItem,
  VolumePlan,
  VolumePlanItem
} from './types.js';

const FRONTEND_BILLING_MONTH_HOURS = 730;

export interface ResolvedVolumePlan {
  available: boolean;
  committed_options: VolumeCommittedPlanItem[];
  currency: string | null;
  hourly_price: number | null;
  iops: number;
  size_gb: number;
}

export function summarizeVolumePlans(plans: VolumePlan[]): VolumePlanItem[] {
  const byBaseKey = new Map<string, ResolvedVolumePlan>();

  for (const plan of plans) {
    const sizeGb = normalizePlanSize(plan.bs_size);
    const normalizedPlan: ResolvedVolumePlan = {
      available: plan.available_inventory_status,
      committed_options: normalizeCommittedOptions(plan, sizeGb),
      currency: normalizeOptionalString(plan.currency) ?? null,
      hourly_price: deriveHourlyPrice(sizeGb, plan.price),
      iops: plan.iops,
      size_gb: sizeGb
    };
    const key = [
      String(normalizedPlan.size_gb),
      String(normalizedPlan.iops),
      normalizedPlan.currency ?? '',
      normalizedPlan.hourly_price === null
        ? 'null'
        : normalizedPlan.hourly_price.toFixed(2),
      normalizedPlan.available ? '1' : '0'
    ].join('\u0000');
    const existing = byBaseKey.get(key);

    if (existing === undefined) {
      byBaseKey.set(key, normalizedPlan);
      continue;
    }

    existing.committed_options = mergeCommittedOptions(
      existing.committed_options,
      normalizedPlan.committed_options
    );
  }

  return [...byBaseKey.values()].sort(compareVolumePlans);
}

function normalizeCommittedOptions(
  plan: VolumePlan,
  sizeGb: number
): VolumeCommittedPlanItem[] {
  return mergeCommittedOptions(
    [],
    (plan.committed_sku ?? [])
      .map((item) => normalizeCommittedOption(item, sizeGb, plan.price))
      .filter((item): item is VolumeCommittedPlanItem => item !== undefined)
  );
}

function normalizeCommittedOption(
  option: VolumeCommittedPlan,
  sizeGb: number,
  unitPrice: VolumePlan['price']
): VolumeCommittedPlanItem | undefined {
  if (
    option.committed_sku_id === undefined ||
    option.committed_days === undefined ||
    option.committed_sku_price === undefined
  ) {
    return undefined;
  }

  const hourlyPrice = deriveHourlyPrice(sizeGb, unitPrice);

  return {
    id: option.committed_sku_id,
    name: normalizeCommittedPlanName(
      option.committed_sku_name,
      option.committed_days
    ),
    savings_percent: calculateSavingsPercent(
      hourlyPrice,
      option.committed_days,
      option.committed_sku_price
    ),
    term_days: option.committed_days,
    total_price: option.committed_sku_price
  };
}

function mergeCommittedOptions(
  existing: VolumeCommittedPlanItem[],
  next: VolumeCommittedPlanItem[]
): VolumeCommittedPlanItem[] {
  const byId = new Map<number, VolumeCommittedPlanItem>();

  for (const option of [...existing, ...next]) {
    const current = byId.get(option.id);
    if (current === undefined) {
      byId.set(option.id, option);
      continue;
    }

    if (!sameCommittedOption(current, option)) {
      throw new CliError(
        `Volume plan discovery returned conflicting committed plan details for plan id ${option.id}.`,
        {
          code: 'INVALID_API_RESPONSE',
          exitCode: EXIT_CODES.general,
          suggestion:
            'Retry the command. If the conflict persists, contact support with this plan id.'
        }
      );
    }
  }

  return [...byId.values()].sort((left, right) => {
    const leftKey = [
      String(left.term_days).padStart(5, '0'),
      left.name,
      String(left.id).padStart(10, '0')
    ].join('\u0000');
    const rightKey = [
      String(right.term_days).padStart(5, '0'),
      right.name,
      String(right.id).padStart(10, '0')
    ].join('\u0000');

    return leftKey.localeCompare(rightKey);
  });
}

function sameCommittedOption(
  left: VolumeCommittedPlanItem,
  right: VolumeCommittedPlanItem
): boolean {
  return (
    left.id === right.id &&
    left.name === right.name &&
    left.savings_percent === right.savings_percent &&
    left.term_days === right.term_days &&
    left.total_price === right.total_price
  );
}

function compareVolumePlans(
  left: VolumePlanItem,
  right: VolumePlanItem
): number {
  const leftKey = [
    String(left.size_gb).padStart(8, '0'),
    String(left.iops).padStart(8, '0'),
    left.available ? '1' : '0',
    left.currency ?? '',
    left.hourly_price === null ? '' : left.hourly_price.toFixed(2)
  ].join('\u0000');
  const rightKey = [
    String(right.size_gb).padStart(8, '0'),
    String(right.iops).padStart(8, '0'),
    right.available ? '1' : '0',
    right.currency ?? '',
    right.hourly_price === null ? '' : right.hourly_price.toFixed(2)
  ].join('\u0000');

  return leftKey.localeCompare(rightKey);
}

function deriveHourlyPrice(
  sizeGb: number,
  unitPrice: number | string | null | undefined
): number | null {
  const parsedUnitPrice = parseNumericValue(unitPrice);
  if (parsedUnitPrice === null) {
    return null;
  }

  return roundTo2((sizeGb * parsedUnitPrice) / FRONTEND_BILLING_MONTH_HOURS);
}

function calculateSavingsPercent(
  hourlyPrice: number | null,
  termDays: number,
  totalPrice: number
): number | null {
  if (hourlyPrice === null) {
    return null;
  }

  const baseline = hourlyPrice * 24 * termDays;
  if (baseline <= 0) {
    return null;
  }

  return roundTo2(((baseline - totalPrice) / baseline) * 100);
}

function normalizePlanSize(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new CliError(
      'Volume plan discovery returned an invalid size value.',
      {
        code: 'INVALID_API_RESPONSE',
        exitCode: EXIT_CODES.general,
        suggestion: 'Retry the command. If the issue persists, contact support.'
      }
    );
  }

  return Math.round(value * 1000);
}

function parseNumericValue(
  value: number | string | null | undefined
): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'string') {
    const normalized = value.trim();
    if (normalized.length === 0) {
      return null;
    }

    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function normalizeCommittedPlanName(
  name: string | undefined,
  termDays: number
): string {
  const normalized = normalizeOptionalString(name?.split(',', 1)[0]);
  return normalized ?? `${termDays} Days Committed`;
}

function roundTo2(value: number): number {
  return Number(value.toFixed(2));
}
