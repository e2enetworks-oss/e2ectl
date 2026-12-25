// Finding a node pool on a cluster, the checks and questions before it is
// scaled, and its labels and taints in the form the API takes.
import { formatAddedCost, formatTirCommand } from '../api.js';
import { kubernetesError, usage } from './checks.js';
import type {
  TirKubernetesApiCluster,
  TirKubernetesApiNodePool,
  TirKubernetesNodePool,
  TirKubernetesNodePoolScaleCommandResult
} from './types.js';

export function findPool(
  raw: TirKubernetesApiCluster,
  clusterId: number,
  poolId: number
): TirKubernetesApiNodePool {
  const pool = (raw.node_pools ?? []).find(
    (candidate) => candidate.id === poolId
  );
  if (pool === undefined) {
    throw kubernetesError(
      'TIR_NOT_FOUND',
      `Node pool ${poolId} was not found on cluster ${clusterId}.`,
      `Run \`${formatTirCommand(`kubernetes node-pool list ${clusterId}`)}\`.`
    );
  }
  return pool;
}

export function assertScalable(pool: TirKubernetesNodePool): void {
  if (pool.role !== 'worker') {
    throw usage(
      `Pool ${pool.id} is the control plane; its size cannot change.`,
      'Only worker pools can be scaled.'
    );
  }
  if (pool.plan?.billing_type === 'committed' || pool.commitment !== null) {
    throw usage(
      `Pool ${pool.id} is on a committed plan and cannot be scaled until the commitment ends.`,
      'Wait for the committed term to end.'
    );
  }
}

// A size that removes running nodes, or that raises the count the pool always
// runs at, is asked about first.
export function scaleQuestion(
  pool: TirKubernetesNodePool,
  nodes: number,
  mode: 'autoscale' | 'fixed'
): string | undefined {
  // A fixed size changes the nodes running now; an autoscale size raises the minimum.
  const base =
    mode === 'fixed' ? pool.nodes : (pool.autoscaling?.min_nodes ?? pool.nodes);
  const target = `node pool ${pool.name} (${pool.id})`;
  const parts: string[] = [];
  if (nodes > base) {
    const cost = formatAddedCost({
      added: nodes - base,
      currency: pool.plan?.currency,
      price: pool.plan?.price,
      unit: 'node',
      upTo: mode === 'autoscale' && pool.autoscaling !== null
    });
    parts.push(
      `${mode === 'fixed' ? `Set ${target} to ${nodes} nodes?` : `Raise the minimum of ${target} from ${base} to ${nodes} nodes?`} ${cost}`
    );
  }
  if (mode === 'fixed' && nodes < pool.nodes) {
    parts.push(
      `Shrinking to ${nodes} nodes evicts pods running on the removed nodes.`
    );
  }
  return parts.length === 0 ? undefined : `${parts.join(' ')} Continue?`;
}

export function scaleCancelled(
  clusterId: number,
  pool: TirKubernetesNodePool,
  mode: 'autoscale' | 'fixed'
): TirKubernetesNodePoolScaleCommandResult {
  return {
    action: 'node-pool-scale',
    cancelled: true,
    changed: false,
    cluster_id: clusterId,
    item: pool,
    mode,
    node_pool_id: pool.id,
    waited: false
  };
}

export function apiLabels(
  pool: TirKubernetesNodePool
): { key: string; value: string }[] {
  return pool.labels.map((label) => ({
    key: stripPrefix(label.key),
    value: label.value
  }));
}

export function apiTaints(
  pool: TirKubernetesNodePool
): { effect: string; key: string; value: string }[] {
  return pool.taints.map((taint) => ({
    effect: taint.effect,
    key: stripPrefix(taint.key),
    value: taint.value
  }));
}

function stripPrefix(key: string): string {
  const prefix = 'node.e2enetworks.com/';
  return key.startsWith(prefix) ? key.slice(prefix.length) : key;
}
