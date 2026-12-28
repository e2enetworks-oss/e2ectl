// Everything volume create checks and builds before it sends the request.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizeRequiredString } from '../../core/normalize.js';
import { formatMyAccountCommand } from '../api.js';
import {
  normalizeOptionalInteger,
  normalizePositiveInteger
} from './normalizers.js';
import type { ResolvedVolumePlan } from './plans.js';
import type {
  VolumeBillingType,
  VolumeCommittedPlanItem,
  VolumeCreateCommandResult,
  VolumeCreateOptions,
  VolumeCreateRequest,
  VolumeCreateResult,
  VolumePlanItem,
  VolumePostCommitBehavior
} from './types.js';

interface NormalizedVolumeCreateBilling {
  billingType: VolumeBillingType;
  committedPlanId: number | undefined;
  postCommitBehavior: VolumePostCommitBehavior | undefined;
}

interface VolumeCreatePayloadInput {
  name: string;
  sizeGb: number;
}

export function normalizeVolumeCreatePayloadInput(
  options: VolumeCreateOptions
): VolumeCreatePayloadInput {
  return {
    name: normalizeRequiredString(options.name, 'Name', '--name'),
    sizeGb: normalizePositiveInteger(options.size, 'Size', '--size')
  };
}

export function normalizeVolumeCreateBilling(
  options: VolumeCreateOptions,
  sizeGb: number
): NormalizedVolumeCreateBilling {
  const billingType = normalizeBillingType(options.billingType);
  const committedPlanId = normalizeOptionalInteger(
    options.committedPlanId,
    'Committed plan ID',
    '--committed-plan-id'
  );
  const postCommitBehavior = normalizePostCommitBehavior(
    options.postCommitBehavior
  );

  if (billingType === 'committed' && committedPlanId === undefined) {
    throw new CliError(
      'Committed plan ID is required when --billing-type committed is used.',
      {
        code: 'MISSING_COMMITTED_PLAN_ID',
        exitCode: EXIT_CODES.usage,
        suggestion: `Run ${formatMyAccountCommand(`volume plan list --size ${sizeGb}`)}, then pass one plan id with --committed-plan-id.`
      }
    );
  }

  if (billingType === 'hourly' && committedPlanId !== undefined) {
    throw new CliError(
      'Committed plan ID can only be used with --billing-type committed.',
      {
        code: 'UNEXPECTED_COMMITTED_PLAN_ID',
        exitCode: EXIT_CODES.usage,
        suggestion:
          'Remove --committed-plan-id, or switch to --billing-type committed.'
      }
    );
  }

  return {
    billingType,
    committedPlanId,
    postCommitBehavior
  };
}

export function selectVolumeCreatePlan(
  plans: VolumePlanItem[],
  sizeGb: number
): VolumePlanItem {
  const matchingPlans = plans.filter((plan) => plan.size_gb === sizeGb);

  if (matchingPlans.length === 0) {
    throw new CliError(
      `No active volume plan matches ${sizeGb} GB in the selected location.`,
      {
        code: 'VOLUME_PLAN_NOT_FOUND',
        exitCode: EXIT_CODES.usage,
        suggestion: `Run ${formatMyAccountCommand('volume plan list')} to inspect available sizes, then retry with one of the listed GB values.`
      }
    );
  }

  if (matchingPlans.length > 1) {
    throw new CliError(
      `Multiple active volume plans match ${sizeGb} GB, so the CLI cannot derive a unique IOPS value safely.`,
      {
        code: 'AMBIGUOUS_VOLUME_PLAN',
        details: matchingPlans.map(
          (plan) =>
            `size_gb=${plan.size_gb}, iops=${plan.iops}, available=${plan.available}, hourly_price=${plan.hourly_price ?? 'unknown'}`
        ),
        exitCode: EXIT_CODES.usage,
        suggestion: `Review ${formatMyAccountCommand('volume plan list')} and wait for the platform plan set to become unambiguous for that size.`
      }
    );
  }

  const selectedPlan = matchingPlans[0]!;
  if (selectedPlan.available) {
    return selectedPlan;
  }

  throw new CliError(
    `Volume size ${sizeGb} GB is currently unavailable in inventory.`,
    {
      code: 'UNAVAILABLE_VOLUME_PLAN',
      exitCode: EXIT_CODES.usage,
      suggestion: `Run ${formatMyAccountCommand('volume plan list')} again later and choose a size marked as available.`
    }
  );
}

export function resolveVolumeCommittedPlan(
  plan: VolumePlanItem,
  billing: NormalizedVolumeCreateBilling
): VolumeCommittedPlanItem | null {
  return billing.billingType === 'committed'
    ? selectCommittedPlan(plan, billing.committedPlanId!)
    : null;
}

export function buildVolumeCreateRequest(
  input: VolumeCreatePayloadInput,
  billing: NormalizedVolumeCreateBilling,
  iops: number
): VolumeCreateRequest {
  return {
    ...(billing.billingType === 'committed' &&
    billing.committedPlanId !== undefined
      ? {
          cn_id: billing.committedPlanId,
          cn_status: toBackendPostCommitBehavior(
            billing.postCommitBehavior ?? 'auto-renew'
          )
        }
      : {}),
    iops,
    name: input.name,
    size: input.sizeGb
  };
}

export function normalizeCreatedVolume(result: VolumeCreateResult): {
  id: number;
  name: string;
} {
  return {
    id: result.id,
    name: result.image_name
  };
}

export function summarizeVolumeCreateBilling(
  billing: NormalizedVolumeCreateBilling,
  committedPlan: VolumeCommittedPlanItem | null
): VolumeCreateCommandResult['billing'] {
  return {
    committed_plan: committedPlan,
    post_commit_behavior:
      billing.billingType === 'committed'
        ? (billing.postCommitBehavior ?? 'auto-renew')
        : null,
    type: billing.billingType
  };
}

export function summarizeRequestedVolume(
  input: VolumeCreatePayloadInput
): VolumeCreateCommandResult['requested'] {
  return {
    name: input.name,
    size_gb: input.sizeGb
  };
}

export function summarizeResolvedVolumePlan(
  selectedPlan: VolumePlanItem
): VolumeCreateCommandResult['resolved_plan'] {
  return {
    available: selectedPlan.available,
    currency: selectedPlan.currency,
    hourly_price: selectedPlan.hourly_price,
    iops: selectedPlan.iops,
    size_gb: selectedPlan.size_gb
  };
}

function selectCommittedPlan(
  plan: ResolvedVolumePlan,
  committedPlanId: number
): VolumeCommittedPlanItem {
  const committedPlan = plan.committed_options.find(
    (option) => option.id === committedPlanId
  );

  if (committedPlan !== undefined) {
    return committedPlan;
  }

  throw new CliError(
    `Committed plan ID ${committedPlanId} is not valid for volume size ${plan.size_gb} GB.`,
    {
      code: 'INVALID_COMMITTED_PLAN_ID',
      exitCode: EXIT_CODES.usage,
      suggestion: `Run ${formatMyAccountCommand(`volume plan list --size ${plan.size_gb}`)} and choose a committed plan id listed for that size.`
    }
  );
}

function normalizeBillingType(value: string): VolumeBillingType {
  const normalized = value.trim().toLowerCase();

  if (normalized === 'hourly' || normalized === 'committed') {
    return normalized;
  }

  throw new CliError('Billing type must be hourly or committed.', {
    code: 'INVALID_BILLING_TYPE',
    exitCode: EXIT_CODES.usage,
    suggestion:
      'Pass --billing-type hourly for on-demand billing, or --billing-type committed for reserved pricing.'
  });
}

function normalizePostCommitBehavior(
  value: string | undefined
): VolumePostCommitBehavior | undefined {
  if (value === undefined) {
    return undefined;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === 'auto-renew' || normalized === 'hourly') {
    return normalized;
  }

  throw new CliError('Post-commit behavior must be auto-renew or hourly.', {
    code: 'INVALID_POST_COMMIT_BEHAVIOR',
    exitCode: EXIT_CODES.usage,
    suggestion:
      'Pass --post-commit-behavior auto-renew to renew the plan, or --post-commit-behavior hourly to fall back to hourly billing.'
  });
}

function toBackendPostCommitBehavior(
  behavior: VolumePostCommitBehavior
): 'auto_renew' | 'hourly_billing' {
  return behavior === 'auto-renew' ? 'auto_renew' : 'hourly_billing';
}
