// Waiting for a database, a VPC change or a snapshot to settle, shared by
// the database services.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { waitForStatus } from '../../core/waiter.js';
import { formatTirCommand, tirWaitTimeoutError } from '../api.js';
import type { TirDatabaseClient } from './client.js';
import { readItem } from './context.js';
import { toSnapshotItem } from './normalizers.js';
import type { TirDatabaseServiceDependencies } from './service.js';
import type { TirDatabaseItem, TirDatabaseSnapshot } from './types.js';

const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const MIN_TEST_POLL_INTERVAL_MS = 1_000;

export const DATABASE_CREATE_WAIT_TIMEOUT = '25m';
export const DATABASE_RESIZE_WAIT_TIMEOUT = '15m';
export const DATABASE_DELETE_WAIT_TIMEOUT = '10m';
export const DATABASE_SNAPSHOT_WAIT_TIMEOUT = '15m';
export const DATABASE_VPC_WAIT_TIMEOUT = '10m';
export const DATABASE_STOP_WAIT_TIMEOUT = '5m';

const MINUTE = 60_000;

export const CREATE_POLL = { intervalMs: 10_000, timeoutMs: 25 * MINUTE };
export const SCALE_POLL = { intervalMs: 10_000, timeoutMs: 15 * MINUTE };
export const DELETE_POLL = { intervalMs: 5_000, timeoutMs: 10 * MINUTE };
const SNAPSHOT_POLL = { intervalMs: 15_000, timeoutMs: 15 * MINUTE };
const VPC_POLL = { intervalMs: 10_000, timeoutMs: 10 * MINUTE };
export const STOP_POLL = { intervalMs: 5_000, timeoutMs: 5 * MINUTE };

type WaitDone = (item: TirDatabaseItem) => boolean;

export async function waitForDatabase(
  dependencies: TirDatabaseServiceDependencies,
  client: TirDatabaseClient,
  id: number,
  timeoutMs: number,
  budget: { intervalMs: number; timeoutMs: number },
  options: { failCode: string; isDone: WaitDone; noun: string }
): Promise<TirDatabaseItem> {
  const result = await waitForStatus({
    describe: (item: TirDatabaseItem) => item.status,
    isDone: options.isDone,
    isFailed: (item) => item.status === 'failed' || item.status === 'error',
    label: `${options.noun} ${id}`,
    poll: {
      intervalMs: pollIntervalMs(dependencies, budget.intervalMs),
      timeoutMs
    },
    progress: (line) => {
      dependencies.progress(line);
    },
    read: () => readItem(client, id)
  });
  if (result === undefined) {
    throw tirWaitTimeoutError({
      id,
      noun: options.noun,
      product: 'database'
    });
  }
  if (result.failed) {
    throw new CliError(`Database ${id} is ${result.value.status}.`, {
      code: options.failCode,
      exitCode: EXIT_CODES.general,
      suggestion:
        options.failCode === 'TIR_DATABASE_FAILED'
          ? `The database still exists and is billed. Run \`${formatTirCommand(`database relaunch ${id}`)}\` or delete it.`
          : `The database still exists and is billed. Check it with \`${formatTirCommand(`database get ${id}`)}\`.`
    });
  }
  return result.value;
}

export async function waitForVpc(
  dependencies: TirDatabaseServiceDependencies,
  client: TirDatabaseClient,
  id: number,
  timeoutMs: number,
  goal: 'attached' | 'detached'
): Promise<TirDatabaseItem> {
  const result = await waitForStatus({
    describe: (item: TirDatabaseItem) =>
      item.vpc === null ? 'detached' : item.vpc.status || 'attaching',
    isDone: (item) =>
      goal === 'detached'
        ? item.vpc === null
        : item.vpc?.status === 'attached' && item.vpc_private_ip !== null,
    isFailed: () => false,
    label: `Database ${id}`,
    poll: {
      intervalMs: pollIntervalMs(dependencies, VPC_POLL.intervalMs),
      timeoutMs
    },
    progress: (line) => {
      dependencies.progress(line);
    },
    read: () => readItem(client, id)
  });
  if (result === undefined) {
    throw tirWaitTimeoutError({
      id,
      noun: 'Database',
      product: 'database',
      note: `The VPC change may still be in progress; check \`${formatTirCommand(`database get ${id}`)}\`.`
    });
  }
  return result.value;
}

export async function waitForSnapshot(
  dependencies: TirDatabaseServiceDependencies,
  client: TirDatabaseClient,
  id: number,
  snapshotId: number,
  timeoutMs: number
): Promise<ReturnType<typeof toSnapshotItem>> {
  const result = await waitForStatus({
    describe: (value: TirDatabaseSnapshot) => value.status,
    isDone: (value) => value.status === 'completed',
    isFailed: (value) => value.status === 'failed',
    label: `Snapshot ${snapshotId}`,
    poll: {
      intervalMs: pollIntervalMs(dependencies, SNAPSHOT_POLL.intervalMs),
      timeoutMs
    },
    progress: (line) => {
      dependencies.progress(line);
    },
    read: async () => {
      const snapshot = (await client.listSnapshots(id))
        .map(toSnapshotItem)
        .find((item) => item.id === snapshotId);
      if (snapshot === undefined) {
        throw new CliError(`Snapshot ${snapshotId} is no longer in the list.`, {
          code: 'TIR_DATABASE_SNAPSHOT_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`database snapshot list ${id}`)}\`.`
        });
      }
      return snapshot;
    }
  });
  if (result === undefined) {
    throw new CliError(`Snapshot ${snapshotId} is still being created.`, {
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`database snapshot list ${id}`)}\`. Snapshots consume storage, which is billed.`
    });
  }
  if (result.failed) {
    throw new CliError(`Snapshot ${snapshotId} failed.`, {
      code: 'TIR_DATABASE_SNAPSHOT_FAILED',
      exitCode: EXIT_CODES.general,
      suggestion: `Retry the snapshot or run \`${formatTirCommand(`database activity list ${id}`)}\`.`
    });
  }
  return result.value;
}

export function pollIntervalMs(
  dependencies: TirDatabaseServiceDependencies,
  fallback: number
): number {
  return dependencies.pollIntervalMs ?? readTestPollIntervalMs() ?? fallback;
}

export function withPollInterval(
  budget: { intervalMs: number; timeoutMs: number },
  intervalMs: number
): { intervalMs: number; timeoutMs: number } {
  return { intervalMs, timeoutMs: budget.timeoutMs };
}

export function isRunningOrDegraded(item: TirDatabaseItem): boolean {
  return item.status === 'running' || item.status === 'degraded';
}

function readTestPollIntervalMs(): number | undefined {
  const raw = process.env[POLL_INTERVAL_ENV_VAR];
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= MIN_TEST_POLL_INTERVAL_MS
    ? parsed
    : undefined;
}
