// Waiting for a training cluster to reach a status.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import { tirWaitTimeoutError, toTirStatus } from '../api.js';
import { type Context, read } from './context.js';
import { tcCommand } from './errors.js';
import { statusLabel, toClusterItem } from './normalizers.js';
import { onPrivateCluster } from './private.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import type {
  TirTrainingClusterApiItem,
  TirTrainingClusterWaitOptions
} from './types.js';

const POLL_INTERVAL_MS = 15_000;
export const TRAINING_CLUSTER_DEFAULT_WAIT_TIMEOUT = '30m';

export async function waitUntilRunning(
  dependencies: TirTrainingClusterServiceDependencies,
  context: Context,
  id: number,
  timeoutMs: number
): Promise<TirTrainingClusterApiItem> {
  const { last, result } = await waitFor(
    dependencies,
    context,
    id,
    timeoutMs,
    (value) => toTirStatus(value.status) === 'running'
  );

  if (result === undefined) {
    const workers = last === undefined ? undefined : toClusterItem(last);
    throw tirWaitTimeoutError({
      billed: workers === undefined || !onPrivateCluster(workers),
      id,
      noun: 'Training cluster',
      product: 'training-cluster',
      ...(workers?.status === 'initializing_worker_nodes'
        ? {
            note: `The login node is up but only ${workers.workers.ready} of ${workers.workers.total} workers have joined; the address to connect to may not be ready yet.`
          }
        : {})
    });
  }

  if (result.failed) {
    throw new CliError(
      `Training cluster ${result.value.name} (${id}) failed to start. Nothing is billed for it, but it keeps its name until you delete it.`,
      {
        code: 'TIR_TRAINING_CLUSTER_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: `Delete it with ${tcCommand(`delete ${id}`)}, then try again, or contact support.`
      }
    );
  }

  return result.value;
}

export async function waitUntilSettled(
  dependencies: TirTrainingClusterServiceDependencies,
  context: Context,
  id: number,
  timeoutMs: number,
  isDone: (cluster: TirTrainingClusterApiItem) => boolean
): Promise<TirTrainingClusterApiItem> {
  const { last, result } = await waitFor(
    dependencies,
    context,
    id,
    timeoutMs,
    isDone
  );
  if (result === undefined) {
    throw tirWaitTimeoutError({
      billed: last === undefined || !onPrivateCluster(toClusterItem(last)),
      id,
      noun: 'Training cluster',
      product: 'training-cluster'
    });
  }
  if (result.failed) {
    throw new CliError(
      `Training cluster ${result.value.name} (${id}) is Failed.`,
      {
        code: 'TIR_TRAINING_CLUSTER_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: `Check ${tcCommand(`get ${id}`)}, or contact support.`
      }
    );
  }
  return result.value;
}

export async function waitFor(
  dependencies: TirTrainingClusterServiceDependencies,
  context: Context,
  id: number,
  timeoutMs: number,
  isDone: (cluster: TirTrainingClusterApiItem) => boolean
) {
  let last: TirTrainingClusterApiItem | undefined;
  const result = await waitForStatus({
    describe: (cluster: TirTrainingClusterApiItem) => {
      const item = toClusterItem(cluster);
      return `${statusLabel(item.status)} (${item.workers.ready}/${item.workers.total} workers ready)`;
    },
    isDone,
    isFailed: (cluster) => toTirStatus(cluster.status) === 'failed',
    label: `Training cluster ${id}`,
    poll: {
      intervalMs: dependencies.pollIntervalMs ?? POLL_INTERVAL_MS,
      timeoutMs
    },
    progress: (line) => {
      dependencies.progress(line);
    },
    read: async () => {
      last = await read(context, id);
      return last;
    }
  });
  return { last, result };
}

export function readWaitTimeout(
  options: TirTrainingClusterWaitOptions
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout)
    : undefined;
}
