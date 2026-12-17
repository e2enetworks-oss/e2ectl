// Training clusters on a private cluster. As in the console, such a create
// picks no plan: it sends the project's slice of the private cluster, whose
// plan covers the nodes.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { formatTirCommand } from '../api.js';
import {
  assertNoPlanOnPrivateCluster,
  describeTirPrivateClusterBilling,
  resolveTirPrivateClusterReference,
  toTirPrivateClusterNodeItem,
  type TirPrivateClusterClient,
  type TirPrivateClusterReference
} from '../private-cluster/index.js';
import type { TirTrainingClusterClient } from './client.js';
import { usageError } from './errors.js';
import { PRIVATE_CLUSTER_BILLING } from './normalizers.js';
import type {
  TirTrainingClusterCreateOptions,
  TirTrainingClusterItem,
  TirTrainingClusterPlacement
} from './types.js';

export interface PrivateClusterChoice {
  localStorageIds: number[];
  privateClusterId: number;
  type: typeof PRIVATE_CLUSTER_BILLING;
}

// undefined without --private-cluster-id. Checks the flags only.
export function parsePrivateClusterChoice(
  options: TirTrainingClusterCreateOptions
): PrivateClusterChoice | undefined {
  const localStorageIds = normalizePositiveIds(
    options.localStorageId ?? [],
    'Local storage ID',
    '--local-storage-id'
  );
  if (options.privateClusterId === undefined) {
    if (localStorageIds.length > 0) {
      throw usageError(
        '--local-storage-id needs --private-cluster-id.',
        'Add --private-cluster-id <id>, or drop --local-storage-id.'
      );
    }
    return undefined;
  }

  assertNoPlanOnPrivateCluster(
    options,
    "Drop it; --nodes says how many of the private cluster's nodes to use."
  );
  const privateClusterId = normalizePositiveId(
    options.privateClusterId,
    'Private cluster ID',
    '--private-cluster-id'
  );
  const nodes = normalizeMinimumInteger(options.nodes, 'Nodes', '--nodes', 1);
  if (localStorageIds.length > 0 && localStorageIds.length !== nodes) {
    throw usageError(
      `Local storage is one per node: ${nodes} node${nodes === 1 ? '' : 's'} need${nodes === 1 ? 's' : ''} ${nodes} --local-storage-id, not ${localStorageIds.length}.`,
      'Repeat --local-storage-id once per node, or drop it.'
    );
  }
  return { localStorageIds, privateClusterId, type: PRIVATE_CLUSTER_BILLING };
}

// The project's slice of the private cluster, checked against its free nodes
// and local storage.
export async function preparePrivateCluster(
  clients: {
    privateCluster: TirPrivateClusterClient;
    trainingCluster: TirTrainingClusterClient;
  },
  choice: PrivateClusterChoice,
  nodes: number,
  context: { location?: string | undefined; projectId?: string | undefined }
): Promise<{ body: TirTrainingClusterPlacement; warnings: string[] }> {
  const reference = await resolveTirPrivateClusterReference(
    clients.privateCluster,
    choice.privateClusterId,
    context
  );
  assertFits(
    choice.privateClusterId,
    nodes,
    await freeNodes(clients.trainingCluster, reference.private_cloud_id)
  );
  if (choice.localStorageIds.length > 0) {
    await assertLocalStorage(clients.privateCluster, reference, choice);
  }

  return {
    body: {
      private_cloud_id: reference.private_cloud_id,
      ...(choice.localStorageIds.length === 0
        ? {}
        : { local_storage_ids: choice.localStorageIds })
    },
    warnings: [
      describeTirPrivateClusterBilling({ reference }, 'The training cluster')
    ]
  };
}

export function onPrivateCluster(item: TirTrainingClusterItem): boolean {
  return item.billing.billing_type === PRIVATE_CLUSTER_BILLING;
}

export function privateClusterName(item: TirTrainingClusterItem): string {
  return `private cluster ${item.private_cluster_name ?? ''}`.trimEnd();
}

// What ending the cluster does to its nodes and the bill.
export function releaseEffect(item: TirTrainingClusterItem): string {
  return onPrivateCluster(item)
    ? `its nodes go back to ${privateClusterName(item)}, which is still billed`
    : 'nodes are released and billing stops';
}

// The most nodes one training cluster can take: they must sit together, so
// this can be less than the slice's free nodes. undefined when not reported.
async function freeNodes(
  client: TirTrainingClusterClient,
  privateCloudId: number
): Promise<number | undefined> {
  try {
    const [sku] = await client.listPlans(privateCloudId);
    return sku === undefined ? 0 : (sku.available_inventory_count ?? undefined);
  } catch (error: unknown) {
    // No machine type with room left answers 412, not an empty list.
    if (error instanceof AppError && error.httpStatus === 412) {
      return 0;
    }
    throw error;
  }
}

function assertFits(id: number, nodes: number, free: number | undefined): void {
  if (free === undefined || nodes <= free) {
    return;
  }
  throw new CliError(
    free === 0
      ? `Private cluster ${id} has no free nodes for a training cluster in this project right now.`
      : `Private cluster ${id} has room for a training cluster of at most ${free} node${free === 1 ? '' : 's'} in this project right now.`,
    {
      code: 'TIR_PRIVATE_CLUSTER_FULL',
      exitCode: EXIT_CODES.general,
      suggestion: `${free === 0 ? 'Free' : 'Ask for fewer --nodes, or free'} nodes on the private cluster. Its nodes must be close together, so this can be less than \`${formatTirCommand(`private-cluster node list ${id}`)}\` shows as free.`
    }
  );
}

async function assertLocalStorage(
  client: TirPrivateClusterClient,
  reference: TirPrivateClusterReference,
  choice: PrivateClusterChoice
): Promise<void> {
  const id = reference.private_cluster_id;
  const nodeList = `\`${formatTirCommand(`private-cluster node list ${id}`)}\``;
  if (!reference.has_local_storage) {
    throw new CliError(`Private cluster ${id} has no local storage.`, {
      code: 'TIR_TRAINING_CLUSTER_STORAGE_UNUSABLE',
      exitCode: EXIT_CODES.general,
      suggestion: 'Drop --local-storage-id.'
    });
  }

  const storages = (await client.listNodes(reference.private_cloud_id)).map(
    (node) => toTirPrivateClusterNodeItem(node, true).local_storage
  );
  for (const wanted of choice.localStorageIds) {
    const storage = storages.find((candidate) => candidate?.id === wanted);
    if (storage?.available === true) {
      continue;
    }
    throw new CliError(
      storage === undefined || storage === null
        ? `Local storage ${wanted} is not on this project's nodes of private cluster ${id}.`
        : `Local storage ${wanted} is already in use.`,
      {
        code:
          storage === undefined || storage === null
            ? 'TIR_NOT_FOUND'
            : 'TIR_TRAINING_CLUSTER_STORAGE_UNUSABLE',
        exitCode: EXIT_CODES.general,
        suggestion: `Pick an available one from ${nodeList}.`
      }
    );
  }
}
