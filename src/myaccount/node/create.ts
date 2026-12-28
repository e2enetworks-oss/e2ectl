// Everything node create checks and builds before it sends the request.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeRequiredNumericId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { formatMyAccountCommand } from '../api.js';
import {
  CUSTOM_STORAGE_DEFAULT_DISK_GB,
  CUSTOM_STORAGE_DOWNSIZE_STEP_GB,
  CUSTOM_STORAGE_MAX_DISK_GB,
  CUSTOM_STORAGE_MIN_DISK_GB,
  CUSTOM_STORAGE_UPSIZE_STEP_GB,
  formatCustomStorageDiskHint,
  isCustomStorageDiskSizeAllowed,
  isCustomStoragePlan
} from './custom-storage.js';
import { buildDefaultNodeCreateRequest } from './defaults.js';
import { normalizeBillingType } from './normalizers.js';
import {
  mapResolvedSshKeysToCreatePayload,
  type ResolvedSshKey
} from './ssh-keys.js';
import type {
  NodeCommittedCreateStatus,
  NodeCreateBillingSummary,
  NodeCreateBillingType,
  NodeCreateOptions,
  NodeCreateRequest,
  NodePostCommitBehavior
} from './types.js';

export interface NormalizedNodeCreateBilling {
  billingType: NodeCreateBillingType;
  committed: {
    planId: number;
    postCommitBehavior: NodePostCommitBehavior;
  } | null;
}

export interface NodeCreatePayloadInput {
  committed: NormalizedNodeCreateBilling['committed'];
  disk: number | null;
  image: string;
  name: string;
  savedImageId?: number;
  plan: string;
}

const DEFAULT_NODE_CREATE_BILLING_TYPE: NodeCreateBillingType = 'hourly';

function normalizeNodeCreateBillingType(
  value: string | undefined
): NodeCreateBillingType {
  return normalizeBillingType(
    value,
    ['committed', 'hourly'],
    DEFAULT_NODE_CREATE_BILLING_TYPE
  );
}

// --post-commit-behavior only matters for committed billing; hourly
// billing ignores it, as on the other products.
export function normalizeNodeCreateBilling(
  options: NodeCreateOptions
): NormalizedNodeCreateBilling {
  const billingType = normalizeNodeCreateBillingType(options.billingType);
  const planId = normalizeCommittedPlanId(billingType, options.committedPlanId);

  return {
    billingType,
    committed:
      planId === null
        ? null
        : {
            planId,
            postCommitBehavior: normalizePostCommitBehavior(
              options.postCommitBehavior
            )
          }
  };
}

export function normalizeNodeCreatePayloadInput(
  options: NodeCreateOptions,
  committed: NormalizedNodeCreateBilling['committed']
): NodeCreatePayloadInput {
  const plan = normalizeRequiredString(options.plan, 'Plan', '--plan');
  const disk = normalizeOptionalNodeDiskSize(options.disk);
  if (options.image === undefined) {
    throw new CliError(
      '--image is required for node create, including saved-image launches.',
      {
        code: 'MISSING_IMAGE_FLAG',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass the catalog image with --image. For saved-image launches, keep --image and add --saved-image-id. Run ${formatMyAccountCommand('node plan list')} to find a valid plan/image pair.`
      }
    );
  }
  const image = normalizeRequiredString(options.image, 'Image', '--image');
  const savedImageId =
    options.savedImageId !== undefined
      ? normalizeRequiredNumericId(
          options.savedImageId,
          'Saved image template ID',
          '--saved-image-id'
        )
      : undefined;

  assertNodeCreateDiskCompatibility(plan, disk);

  return {
    committed,
    disk,
    image,
    ...(savedImageId !== undefined ? { savedImageId } : {}),
    name: normalizeRequiredString(options.name, 'Name', '--name'),
    plan
  };
}

function normalizeCommittedPlanId(
  billingType: NodeCreateBillingType,
  committedPlanId: string | undefined
): number | null {
  if (billingType === 'committed') {
    if (committedPlanId === undefined) {
      throw new CliError(
        'Committed plan ID is required when --billing-type committed is used.',
        {
          code: 'MISSING_COMMITTED_PLAN_ID',
          exitCode: EXIT_CODES.usage,
          suggestion: `Run ${formatMyAccountCommand('node plan list')} first, then pass one plan id with --committed-plan-id.`
        }
      );
    }

    return normalizeRequiredNumericId(
      committedPlanId,
      'Committed plan ID',
      '--committed-plan-id'
    );
  }

  if (committedPlanId !== undefined) {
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

  return null;
}

function normalizeOptionalNodeDiskSize(
  value: string | undefined
): number | null {
  if (value === undefined) {
    return null;
  }

  const normalizedValue = normalizeRequiredString(value, 'Disk size', '--disk');

  if (!/^\d+$/.test(normalizedValue)) {
    throw new CliError('Disk size must be a whole number of GB.', {
      code: 'INVALID_DISK_SIZE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass a positive integer with --disk, for example --disk 100.'
    });
  }

  const parsedValue = Number(normalizedValue);
  if (!Number.isSafeInteger(parsedValue)) {
    throw new CliError('Disk size is too large to represent safely.', {
      code: 'INVALID_DISK_SIZE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Pass a smaller positive integer with --disk, for example --disk 100.'
    });
  }

  if (!isCustomStorageDiskSizeAllowed(parsedValue)) {
    throw new CliError(buildInvalidCustomStorageDiskMessage(parsedValue), {
      code: 'INVALID_DISK_SIZE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass --disk with an allowed size. ${formatCustomStorageDiskHint()}`
    });
  }

  return parsedValue;
}

function assertNodeCreateDiskCompatibility(
  plan: string,
  disk: number | null
): void {
  const usesCustomStorage = isCustomStoragePlan(plan);

  if (!usesCustomStorage && disk !== null) {
    throw new CliError('Disk size can only be used with E1 or E1WC plans.', {
      code: 'UNEXPECTED_DISK_SIZE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Remove --disk, or retry with an E1 or E1WC plan from node plan list.'
    });
  }

  if (usesCustomStorage && disk === null) {
    throw new CliError('Disk size is required for E1 and E1WC plans.', {
      code: 'MISSING_DISK_SIZE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Run ${formatMyAccountCommand('node plan list')} first, then retry with --disk <size-gb>. ${formatCustomStorageDiskHint()}`
    });
  }
}

function buildInvalidCustomStorageDiskMessage(value: number): string {
  if (
    value < CUSTOM_STORAGE_MIN_DISK_GB ||
    value > CUSTOM_STORAGE_MAX_DISK_GB
  ) {
    return (
      `Disk size must be in the range ${CUSTOM_STORAGE_MIN_DISK_GB} GB ` +
      `to ${CUSTOM_STORAGE_MAX_DISK_GB} GB.`
    );
  }

  if (value < CUSTOM_STORAGE_DEFAULT_DISK_GB) {
    return (
      `Disk size below ${CUSTOM_STORAGE_DEFAULT_DISK_GB} GB must be a multiple of ` +
      `${CUSTOM_STORAGE_DOWNSIZE_STEP_GB} GB.`
    );
  }

  return (
    `Disk size at or above ${CUSTOM_STORAGE_DEFAULT_DISK_GB} GB must be a multiple of ` +
    `${CUSTOM_STORAGE_UPSIZE_STEP_GB} GB.`
  );
}

export function buildNodeCreatePayload(
  input: NodeCreatePayloadInput,
  resolvedKeys: ResolvedSshKey[]
): NodeCreateRequest {
  const isSavedImage = input.savedImageId !== undefined;
  const baseRequest = buildDefaultNodeCreateRequest({
    ...(input.committed === null
      ? {}
      : {
          cn_id: input.committed.planId,
          cn_status: toApiPostCommitBehavior(input.committed.postCommitBehavior)
        }),
    image: input.image,
    name: input.name,
    plan: input.plan
  });

  return {
    ...baseRequest,
    ...(input.disk === null ? {} : { disk: input.disk }),
    image: input.image,
    is_saved_image: isSavedImage,
    ...(isSavedImage
      ? { saved_image_template_id: String(input.savedImageId) }
      : {}),
    ssh_keys: mapResolvedSshKeysToCreatePayload(resolvedKeys)
  };
}

export function summarizeNodeCreateBilling(
  billing: NormalizedNodeCreateBilling
): NodeCreateBillingSummary {
  return billing.committed === null
    ? {
        billing_type: billing.billingType
      }
    : {
        billing_type: billing.billingType,
        committed_plan_id: billing.committed.planId,
        post_commit_behavior: billing.committed.postCommitBehavior
      };
}

function normalizePostCommitBehavior(
  value: string | undefined
): NodePostCommitBehavior {
  const normalized = (value ?? 'auto-renew').trim().toLowerCase();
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

function toApiPostCommitBehavior(
  behavior: NodePostCommitBehavior
): NodeCommittedCreateStatus {
  return behavior === 'auto-renew' ? 'auto_renew' : 'hourly_billing';
}
