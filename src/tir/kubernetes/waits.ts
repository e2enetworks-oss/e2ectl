// How long each --wait waits, and the polling that follows a cluster or node
// pool until it is ready, resized or gone.
import { AppError, EXIT_CODES } from '../../core/errors.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import { formatTirCommand, tirWaitTimeoutError, toTirStatus } from '../api.js';
import { kubernetesError } from './checks.js';
import type { TirKubernetesClient } from './client.js';
import type {
  TirKubernetesApiCluster,
  TirKubernetesApiNodePool,
  TirKubernetesRuntime
} from './types.js';

export const KUBERNETES_CREATE_WAIT_TIMEOUT = '60m';
export const KUBERNETES_DELETE_WAIT_TIMEOUT = '40m';
export const KUBERNETES_NODE_POOL_WAIT_TIMEOUT = '60m';
export const KUBERNETES_NODE_POOL_DELETE_WAIT_TIMEOUT = '40m';
export const KUBERNETES_SCALE_WAIT_TIMEOUT = '30m';

const CLUSTER_INTERVAL_MS = 20_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';

export function readWaitTimeout(
  options: { wait?: boolean; waitTimeout?: string },
  defaultTimeout: string
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout ?? defaultTimeout)
    : undefined;
}

function readTestPollIntervalMs(): number | undefined {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : undefined;
}

function intervalMs(runtime: TirKubernetesRuntime): number {
  return (
    runtime.pollIntervalMs ?? readTestPollIntervalMs() ?? CLUSTER_INTERVAL_MS
  );
}

export async function waitForClusterReady(
  runtime: TirKubernetesRuntime,
  client: TirKubernetesClient,
  clusterId: number,
  timeoutMs: number
): Promise<TirKubernetesApiCluster> {
  const result = await waitForStatus({
    describe: (raw) => toTirStatus(raw.status),
    isDone: clusterReady,
    isFailed: clusterFailed,
    label: `Cluster ${clusterId}`,
    poll: { intervalMs: intervalMs(runtime), timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: () => client.getCluster(clusterId)
  });
  if (result === undefined) {
    throw tirWaitTimeoutError({
      id: clusterId,
      noun: 'Kubernetes cluster',
      product: 'kubernetes'
    });
  }
  if (result.failed) {
    throw clusterFailure(clusterId, result.value);
  }
  return result.value;
}

export async function waitForClusterGone(
  runtime: TirKubernetesRuntime,
  client: TirKubernetesClient,
  clusterId: number,
  timeoutMs: number
): Promise<void> {
  const result = await waitForStatus({
    describe: (value) => (value.gone ? 'deleted' : toTirStatus(value.status)),
    isDone: (value) => value.gone,
    isFailed: (value) => !value.gone && toTirStatus(value.status) === 'failed',
    label: `Cluster ${clusterId}`,
    poll: { intervalMs: intervalMs(runtime), timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: () => readClusterOrGone(client, clusterId)
  });
  if (result === undefined) {
    throw tirWaitTimeoutError({
      id: clusterId,
      noun: 'Kubernetes cluster',
      product: 'kubernetes'
    });
  }
  if (result.failed) {
    throw kubernetesError(
      'TIR_KUBERNETES_FAILED',
      `Kubernetes cluster ${clusterId} failed while being deleted; it still exists.`,
      `Try again with \`${formatTirCommand(`kubernetes delete ${clusterId} --force`)}\`.`
    );
  }
}

export async function waitForPoolReady(
  runtime: TirKubernetesRuntime,
  client: TirKubernetesClient,
  clusterId: number,
  poolId: number,
  nodes: number,
  timeoutMs: number
): Promise<TirKubernetesApiNodePool> {
  const result = await waitForStatus({
    describe: (value) => toTirStatus(value.pool?.status ?? value.status),
    isDone: (value) =>
      value.pool !== undefined &&
      toTirStatus(value.pool.status ?? '') === 'ready' &&
      (value.pool.ready_replicas ?? 0) === (value.pool.replicas ?? nodes),
    isFailed: (value) =>
      toTirStatus(value.status) === 'failed' ||
      (value.pool !== undefined &&
        toTirStatus(value.pool.status ?? '') === 'failed'),
    label: `Node pool ${poolId}`,
    poll: { intervalMs: intervalMs(runtime), timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: async () => {
      const cluster = await client.getCluster(clusterId);
      const pool = (cluster.node_pools ?? []).find(
        (candidate) => candidate.id === poolId
      );
      return { pool, status: cluster.status };
    }
  });
  if (result === undefined) {
    throw poolTimeoutError(clusterId, poolId);
  }
  if (result.failed || result.value.pool === undefined) {
    throw poolFailure(clusterId, result.value.pool, poolId);
  }
  return result.value.pool;
}

export async function waitForPoolFixed(
  runtime: TirKubernetesRuntime,
  client: TirKubernetesClient,
  clusterId: number,
  poolId: number,
  nodes: number,
  timeoutMs: number
): Promise<TirKubernetesApiCluster> {
  const result = await waitForStatus({
    describe: (cluster) => {
      const pool = (cluster.node_pools ?? []).find(
        (candidate) => candidate.id === poolId
      );
      return toTirStatus(pool?.status ?? cluster.status);
    },
    isDone: (cluster) => {
      const pool = (cluster.node_pools ?? []).find(
        (candidate) => candidate.id === poolId
      );
      return (
        pool !== undefined &&
        toTirStatus(pool.status ?? '') === 'ready' &&
        (pool.replicas ?? 0) === nodes &&
        (pool.ready_replicas ?? 0) === nodes
      );
    },
    isFailed: (cluster) => {
      const pool = (cluster.node_pools ?? []).find(
        (candidate) => candidate.id === poolId
      );
      return (
        toTirStatus(cluster.status) === 'failed' ||
        pool === undefined ||
        toTirStatus(pool.status ?? '') === 'failed'
      );
    },
    label: `Node pool ${poolId}`,
    poll: { intervalMs: intervalMs(runtime), timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: () => client.getCluster(clusterId)
  });
  if (result === undefined) {
    throw poolTimeoutError(clusterId, poolId);
  }
  if (result.failed) {
    const pool = (result.value.node_pools ?? []).find(
      (candidate) => candidate.id === poolId
    );
    throw poolFailure(clusterId, pool, poolId);
  }
  return result.value;
}

export async function waitForPoolGone(
  runtime: TirKubernetesRuntime,
  client: TirKubernetesClient,
  clusterId: number,
  poolId: number,
  timeoutMs: number
): Promise<void> {
  const result = await waitForStatus({
    describe: (value) =>
      value.gone ? 'deleted' : toTirStatus(value.pool?.status ?? value.status),
    isDone: (value) => value.gone,
    isFailed: (value) =>
      !value.gone &&
      (toTirStatus(value.status) === 'failed' ||
        toTirStatus(value.pool?.status ?? '') === 'failed'),
    label: `Node pool ${poolId}`,
    poll: { intervalMs: intervalMs(runtime), timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: async () => {
      try {
        const cluster = await client.getCluster(clusterId);
        return {
          gone: !(cluster.node_pools ?? []).some(
            (candidate) => candidate.id === poolId
          ),
          pool: (cluster.node_pools ?? []).find(
            (candidate) => candidate.id === poolId
          ),
          status: cluster.status
        };
      } catch (error: unknown) {
        if (error instanceof AppError && error.httpStatus === 404) {
          return { gone: true, pool: undefined, status: 'deleted' };
        }
        throw error;
      }
    }
  });
  if (result === undefined) {
    throw poolTimeoutError(clusterId, poolId);
  }
  if (result.failed) {
    throw kubernetesError(
      'TIR_KUBERNETES_FAILED',
      `Node pool ${poolId} on cluster ${clusterId} failed while being deleted; it still exists.`,
      `Try again with \`${formatTirCommand(`kubernetes node-pool delete ${clusterId} ${poolId} --force`)}\`.`
    );
  }
}

function clusterReady(raw: TirKubernetesApiCluster): boolean {
  return (
    toTirStatus(raw.status) === 'ready' &&
    workerPools(raw).every(
      (pool) =>
        toTirStatus(pool.status ?? '') === 'ready' &&
        (pool.ready_replicas ?? 0) === (pool.replicas ?? 0)
    )
  );
}

function clusterFailed(raw: TirKubernetesApiCluster): boolean {
  const status = toTirStatus(raw.status);
  if (status === 'failed' || status === 'deleting') {
    return true;
  }
  return (
    status === 'ready' &&
    workerPools(raw).some((pool) => toTirStatus(pool.status ?? '') === 'failed')
  );
}

function workerPools(raw: TirKubernetesApiCluster): TirKubernetesApiNodePool[] {
  return (raw.node_pools ?? []).filter(
    (pool) => pool.role !== 'control_plane' && pool.role !== 'master'
  );
}

function clusterFailure(
  clusterId: number,
  raw: TirKubernetesApiCluster
): AppError {
  const failedPools = workerPools(raw).filter(
    (pool) => toTirStatus(pool.status ?? '') === 'failed'
  );
  if (failedPools.length > 0) {
    return kubernetesError(
      'TIR_KUBERNETES_FAILED',
      `Node pool ${failedPools[0]!.id} on cluster ${clusterId} failed. The cluster and its other pools are running and billed.`,
      `Add a replacement with \`${formatTirCommand(`kubernetes node-pool create ${clusterId} --name <name> --plan-id <id>`)}\`, then delete the failed pool, or delete the cluster with \`${formatTirCommand(`kubernetes delete ${clusterId} --force`)}\`.`
    );
  }
  return kubernetesError(
    'TIR_KUBERNETES_FAILED',
    `Kubernetes cluster ${clusterId} failed to provision. It still exists and is billed.`,
    `Delete it with \`${formatTirCommand(`kubernetes delete ${clusterId} --force`)}\`.`
  );
}

export function poolTimeoutError(
  clusterId: number,
  poolId: number | undefined
): AppError {
  const id = poolId === undefined ? '<nodePoolId>' : String(poolId);
  return new AppError(
    `Node pool ${id} on cluster ${clusterId} still exists and is billed.`,
    {
      code: 'TIR_WAIT_TIMEOUT',
      details: [`Node pool ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`kubernetes node-pool get ${clusterId} ${id}`)}\`; delete it with \`${formatTirCommand(`kubernetes node-pool delete ${clusterId} ${id}`)}\` if you do not need it.`
    }
  );
}

function poolFailure(
  clusterId: number,
  pool: TirKubernetesApiNodePool | undefined,
  poolId: number | undefined
): AppError {
  const id = pool?.id ?? poolId;
  return kubernetesError(
    'TIR_KUBERNETES_FAILED',
    `Node pool ${id === undefined ? '<nodePoolId>' : id} on cluster ${clusterId} failed. The cluster and its other pools are running and billed.`,
    `Add a replacement with \`${formatTirCommand(`kubernetes node-pool create ${clusterId} --name <name> --plan-id <id>`)}\`, then delete the failed pool, or delete the cluster with \`${formatTirCommand(`kubernetes delete ${clusterId} --force`)}\`.`
  );
}

async function readClusterOrGone(
  client: TirKubernetesClient,
  clusterId: number
): Promise<{ gone: boolean; status: string }> {
  try {
    const cluster = await client.getCluster(clusterId);
    return { gone: false, status: cluster.status };
  } catch (error: unknown) {
    if (error instanceof AppError && error.httpStatus === 404) {
      return { gone: true, status: 'deleted' };
    }
    throw error;
  }
}
