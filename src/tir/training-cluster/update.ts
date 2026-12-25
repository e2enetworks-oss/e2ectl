// Update: a new image, or a move to committed billing.
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import {
  chargeQuestion,
  committedTerms,
  confirmCharge,
  parseBehavior,
  requireCommittedPlanId
} from './billing.js';
import { RUNNING } from './constants.js';
import {
  act,
  call,
  type Context,
  itemAfterWrite,
  read,
  readGated
} from './context.js';
import { assertImageListed, hasAdminLogin } from './create.js';
import { notRunningError, tcCommand, usageError } from './errors.js';
import { toClusterItem } from './normalizers.js';
import { onPrivateCluster, privateClusterName } from './private.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import type {
  TirPostCommitBehavior,
  TirTrainingClusterApiItem,
  TirTrainingClusterUpdateOptions,
  TirTrainingClusterUpdateResult
} from './types.js';

type UpdateChange =
  | { imageVersionId: number; kind: 'image' }
  | {
      behavior: TirPostCommitBehavior | undefined;
      committedPlanId: number;
      kind: 'billing';
    };

// Exactly one of: --image-version-id, or --billing-type committed
// --committed-plan-id [--post-commit-behavior]. The end-of-term choice of a
// committed cluster cannot be changed on its own.
export function parseUpdateChange(
  options: TirTrainingClusterUpdateOptions
): UpdateChange {
  const billing =
    options.billingType !== undefined ||
    options.committedPlanId !== undefined ||
    options.postCommitBehavior !== undefined;

  if (billing === (options.imageVersionId !== undefined)) {
    throw usageError(
      'Pass exactly one change: --image-version-id, or --billing-type committed --committed-plan-id <id>.',
      'Run one update per change.'
    );
  }

  if (options.imageVersionId !== undefined) {
    return {
      imageVersionId: normalizePositiveId(
        options.imageVersionId,
        'Image version ID',
        '--image-version-id'
      ),
      kind: 'image'
    };
  }

  if (options.billingType !== 'committed') {
    throw usageError(
      options.billingType === undefined && options.committedPlanId === undefined
        ? '--post-commit-behavior can only be set when converting to committed billing.'
        : 'A committed cluster returns to hourly billing only at the end of its term (--post-commit-behavior hourly).',
      'Convert with --billing-type committed --committed-plan-id <id> [--post-commit-behavior ...].'
    );
  }

  return {
    behavior: parseBehavior(options.postCommitBehavior),
    committedPlanId: requireCommittedPlanId(options),
    kind: 'billing'
  };
}

export async function updateImage(
  dependencies: TirTrainingClusterServiceDependencies,
  context: Context,
  id: number,
  imageVersionId: number,
  force: boolean | undefined
): Promise<TirTrainingClusterUpdateResult> {
  const cluster = await readGated(context, id, RUNNING, 'Updating the image');
  const result = {
    action: 'update' as const,
    cancelled: false,
    change: 'image' as const,
    changed: false,
    item: toClusterItem(cluster),
    training_cluster_id: id,
    waited: false
  };
  if (cluster.image_version?.id === imageVersionId) {
    return result;
  }

  const images = await call(context, (c) => c.listImages());
  assertImageListed(images, imageVersionId);
  const confirmed = await confirmUnlessForced(
    dependencies,
    force,
    `Update the image of training cluster ${cluster.name} (${id})? Every node restarts in turn; running jobs stop.${addsAdminNote(cluster, images, imageVersionId, id)}`
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  const updated = await act(context, id, {
    action: 'update_image',
    image_version_id: imageVersionId
  });
  return {
    ...result,
    changed: true,
    item: await itemAfterWrite(context, id, updated)
  };
}

export async function convertToCommitted(
  dependencies: TirTrainingClusterServiceDependencies,
  context: Context,
  id: number,
  change: {
    behavior: TirPostCommitBehavior | undefined;
    committedPlanId: number;
  },
  force: boolean | undefined
): Promise<TirTrainingClusterUpdateResult> {
  const cluster = await read(context, id);
  assertConvertible(cluster);
  const result = {
    action: 'update' as const,
    cancelled: false,
    change: 'billing' as const,
    changed: false,
    item: toClusterItem(cluster),
    training_cluster_id: id,
    waited: false
  };

  // The upgrade plans carry the prices for the cluster's machine type, but
  // the renewal rule and the hourly counterpart come from the cluster's
  // own SKU, as the console reads them.
  const upgrade = await call(context, (c) => c.getUpgradePlans(id));
  const specs = cluster.sku_details?.specs;
  const sku = {
    ...upgrade,
    sku_id: specs?.sku_id ?? null,
    variant: specs?.variant ?? null
  };
  const price = (sku.plans ?? []).find(
    (plan) =>
      plan.sku_type === 'committed' &&
      plan.sku_item_price_id === change.committedPlanId
  );
  if (price === undefined) {
    throw usageError(
      `Committed plan ${change.committedPlanId} is not offered for this cluster's machine type.`,
      `Run ${tcCommand('plan list')} and pick a committed plan of ${sku.name}.`
    );
  }

  const terms = await committedTerms(context, sku, {
    behavior: change.behavior,
    committedPlanId: change.committedPlanId
  });
  const confirmed = await confirmCharge(
    dependencies,
    force,
    chargeQuestion(
      price,
      change.committedPlanId,
      result.item.workers.total || (cluster.no_of_nodes ?? 1),
      terms.behavior
    )
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  const updated = await act(context, id, {
    action: 'convert_to_committed',
    committed_instance_policy: terms.policy,
    next_sku_item_price_id: terms.next,
    sku_item_price_id: change.committedPlanId
  });
  return {
    ...result,
    changed: true,
    item: await itemAfterWrite(context, id, updated)
  };
}

// Convert runs only on a Running, hourly, GPU, non-private cluster.
function assertConvertible(cluster: TirTrainingClusterApiItem): void {
  const item = toClusterItem(cluster);
  if (item.status !== 'running') {
    throw notRunningError(item, RUNNING, 'Converting to committed billing');
  }

  const onPrivate = onPrivateCluster(item);
  const committed = !onPrivate && item.billing.billing_type !== 'hourly';
  const reason = committed
    ? 'is already on committed billing'
    : onPrivate
      ? `runs on ${privateClusterName(item)}, whose plan covers it`
      : cluster.sku_details?.specs?.series?.toUpperCase() === 'CPU'
        ? 'is a CPU cluster'
        : undefined;
  if (reason !== undefined) {
    throw new CliError(
      `Training cluster ${item.name} (${item.id}) ${reason}; it cannot be converted to committed billing.`,
      {
        code: committed
          ? 'TIR_TRAINING_CLUSTER_COMMITTED'
          : 'TIR_TRAINING_CLUSTER_NOT_CONVERTIBLE',
        exitCode: EXIT_CODES.general
      }
    );
  }
}

// A cluster with login users but no admin yet gets one when it moves to an
// image version that has one; root then stops logging in over SSH.
function addsAdminNote(
  cluster: TirTrainingClusterApiItem,
  images: Parameters<typeof hasAdminLogin>[0],
  versionId: number,
  id: number
): string {
  const getsAdmin =
    cluster.ldap_by_default === true &&
    cluster.persistent_login_enabled === true &&
    !cluster.default_admin_login &&
    hasAdminLogin(images, versionId);
  return getsAdmin
    ? ` Root SSH login then stops: log in as admin-${id} and use sudo for root.`
    : '';
}
