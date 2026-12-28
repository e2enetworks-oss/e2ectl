// Node and disk changes: the checks, the cost question and the write behind
// scale and resize.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatAddedCost } from '../api.js';
import type { TirVectorDbClient } from './client.js';
import { notRunningError, rewriteVectorDbError } from './errors.js';
import { toDetailVectorDbItem } from './mappers.js';
import { parseDiskSize, parseNodeCount } from './normalizers.js';
import type { TirVectorDbServiceDependencies } from './service.js';
import type {
  TirVectorDbDetailItem,
  TirVectorDbResizeCommandResult,
  TirVectorDbScaleCommandResult
} from './types.js';

const MAX_DISK_SIZE_GB = 1000;

export async function scaleNodes(
  dependencies: TirVectorDbServiceDependencies,
  client: TirVectorDbClient,
  credentials: ResolvedTirCredentials,
  id: number,
  current: TirVectorDbDetailItem,
  nodesText: string,
  force: boolean | undefined
): Promise<TirVectorDbScaleCommandResult> {
  const nodes = parseNodeCount(nodesText);
  const currentNodes = current.node_count;
  if (currentNodes !== null && nodes < currentNodes) {
    throw new CliError(`--nodes must be above ${currentNodes}.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Nodes cannot be removed; pass a larger count.'
    });
  }
  if (nodes === currentNodes) {
    return {
      action: 'scale',
      cancelled: false,
      changed: false,
      item: current,
      node_count: currentNodes,
      vector_db_id: id,
      waited: false
    };
  }
  if (current.status !== 'running') {
    throw notRunningError(id, current.status);
  }

  const confirmed = await confirmUnlessForced(
    dependencies,
    force,
    nodeQuestion(id, nodes, currentNodes, current)
  );
  if (!confirmed) {
    return {
      action: 'scale',
      cancelled: true,
      changed: false,
      item: current,
      node_count: currentNodes,
      vector_db_id: id,
      waited: false
    };
  }

  try {
    const updated = toDetailVectorDbItem(
      await client.updateReplicas(id, nodes)
    );
    return {
      action: 'scale',
      cancelled: false,
      changed: true,
      item: updated,
      node_count: updated.node_count ?? nodes,
      vector_db_id: id,
      waited: false
    };
  } catch (error: unknown) {
    throw rewriteVectorDbError(error, {
      credentials,
      id,
      operation: 'scale'
    });
  }
}

export async function resizeDisk(
  client: TirVectorDbClient,
  credentials: ResolvedTirCredentials,
  id: number,
  current: TirVectorDbDetailItem,
  diskText: string
): Promise<TirVectorDbResizeCommandResult> {
  const disk = parseDiskSize(diskText);
  const currentDisk = current.disk_size_gb;
  if (currentDisk !== null && disk < currentDisk) {
    throw new CliError(
      `--disk must be at least ${currentDisk} GB and at most ${MAX_DISK_SIZE_GB} GB.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Disks cannot shrink; pass the current size or more.'
      }
    );
  }
  if (disk > MAX_DISK_SIZE_GB) {
    throw new CliError(
      `--disk must be at least ${currentDisk ?? 10} GB and at most ${MAX_DISK_SIZE_GB} GB.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass a size up to ${MAX_DISK_SIZE_GB} GB.`
      }
    );
  }
  if (disk === currentDisk) {
    return {
      action: 'resize',
      changed: false,
      disk_size_gb: disk,
      item: current,
      vector_db_id: id,
      waited: false
    };
  }
  if (current.status !== 'running') {
    throw notRunningError(id, current.status);
  }

  const warnings = [diskWarning(currentDisk, disk)];
  try {
    const updated = toDetailVectorDbItem(await client.updateDisk(id, disk));
    return {
      action: 'resize',
      changed: true,
      disk_size_gb: disk,
      item: updated,
      vector_db_id: id,
      waited: false,
      warnings
    };
  } catch (error: unknown) {
    throw rewriteVectorDbError(error, {
      credentials,
      id,
      operation: 'resize'
    });
  }
}

function nodeQuestion(
  id: number,
  nodes: number,
  currentNodes: number | null,
  current: TirVectorDbDetailItem
): string {
  const change =
    currentNodes === null
      ? `Grow vector database ${current.name} (${id}) to ${nodes} nodes?`
      : `Grow vector database ${current.name} (${id}) from ${currentNodes} to ${nodes} nodes?`;
  const cost = formatAddedCost({
    added: nodes - (currentNodes ?? 0),
    currency: current.plan?.currency,
    price: current.plan?.unit_price,
    unit: 'node',
    upTo: currentNodes === null
  });
  return `${change} ${cost} Nodes cannot be removed later. New nodes start empty; existing data is not moved to them. Continue?`;
}

function diskWarning(currentDisk: number | null, newDisk: number): string {
  return `Growing every node's disk from ${currentDisk ?? '?'} to ${newDisk} GB adds a monthly disk charge on every node for the extra GB that continues while the database exists, stopped or not, and cannot be undone.`;
}
