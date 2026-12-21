// Waiting for a VM: the default timeouts, how often to poll, and the waits for
// running, stopped and deleted.
import { parseWaitTimeout, sleep, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  tirWaitTimeoutError,
  waitForDeleted
} from '../api.js';
import { toTirNotebookItem, type TirNotebookItem } from '../notebook/index.js';
import { describeTirStatus, vmError } from './checks.js';
import type {
  TirVmGoal,
  TirVmRuntime,
  TirVmTask,
  TirVmWaitOptions
} from './types.js';

export const VM_DEFAULT_WAIT_TIMEOUT = '20m';
export const VM_STOP_WAIT_TIMEOUT = '5m';
export const VM_DELETE_WAIT_TIMEOUT = '10m';
export const VM_VPC_WAIT_TIMEOUT = '10m';

export const RUN_INTERVAL_MS = 10_000;
export const STOP_INTERVAL_MS = 5_000;
export const DELETE_INTERVAL_MS = 5_000;
export const VPC_INTERVAL_MS = 10_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const CAPACITY_NOTE = 'A VM waiting for capacity can take hours to start.';

// Polls the VM by id until it reaches the goal.
export async function waitFor(
  runtime: TirVmRuntime,
  context: Pick<TirVmTask, 'client' | 'ref'>,
  goal: TirVmGoal,
  intervalMs: number,
  timeoutMs: number
): Promise<TirNotebookItem> {
  if (goal === 'restarted') {
    // The action returns before the status changes; give it one interval
    // so a stale "ready" read is not taken as done.
    await sleep(intervalMs);
  }
  const { id } = context.ref;
  let reads = 0;
  let sawActive = false;
  const result = await waitForStatus({
    describe: (item: TirNotebookItem) => describeVmWait(item),
    isDone: (item) =>
      goal === 'stopped'
        ? item.status === 'stopped'
        : item.status === 'ready' &&
          (goal !== 'restarted' || item.progress?.stage !== 'restarting'),
    isFailed: (item) => isFailedStatus(goal, item.status, reads, sawActive),
    label: `VM ${id}`,
    poll: { intervalMs, timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: async () => {
      const item = toTirNotebookItem(await context.client.getNotebook(id));
      reads += 1;
      sawActive ||= ['ready', 'waiting'].includes(item.status);
      return item;
    }
  });

  if (result === undefined) {
    throw tirWaitTimeoutError({
      id,
      note: CAPACITY_NOTE,
      noun: 'VM',
      product: 'vm'
    });
  }
  if (result.failed) {
    const reason = result.value.progress?.reason;
    throw vmError(
      'TIR_VM_FAILED',
      `VM ${id} ${describeTirStatus(result.value.status)}.${reason === null || reason === undefined ? '' : ` ${reason}`}`,
      `Retry the launch with \`${formatTirCommand(`vm relaunch ${id}`)}\`, or create a new VM.`
    );
  }
  return result.value;
}

export async function waitForGone(
  runtime: TirVmRuntime,
  context: Pick<TirVmTask, 'client' | 'ref'>,
  intervalMs: number,
  timeoutMs: number
): Promise<void> {
  const { id } = context.ref;
  await waitForDeleted({
    label: `VM ${id}`,
    poll: { intervalMs, timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: () => context.client.getNotebook(id),
    timeout: {
      message: `VM ${id} is still being deleted.`,
      suggestion: `Billing stopped when the delete began. Check \`${formatTirCommand(`vm get ${id}`)}\`.`
    }
  });
}

// After a write went through: wait for the goal, or read the VM once.
export async function settle(
  runtime: TirVmRuntime,
  context: Pick<TirVmTask, 'client' | 'ref'>,
  goal: TirVmGoal,
  intervalMs: number,
  timeoutMs: number | undefined
): Promise<TirNotebookItem> {
  return await afterWrite(context.ref.id, async () =>
    timeoutMs === undefined
      ? toTirNotebookItem(await context.client.getNotebook(context.ref.id))
      : await waitFor(runtime, context, goal, intervalMs, timeoutMs)
  );
}

export async function reread(
  task: Pick<TirVmTask, 'client' | 'ref'>
): Promise<TirNotebookItem> {
  return await afterWrite(task.ref.id, async () =>
    toTirNotebookItem(await task.client.getNotebook(task.ref.id))
  );
}

export function pollInterval(runtime: TirVmRuntime, fallback: number): number {
  return runtime.pollIntervalMs ?? readTestPollIntervalMs() ?? fallback;
}

// Status plus the launch stage and percent while they change, so a create
// shows queued, provisioning and booting rather than just "waiting" and
// "ready". The waiter prints each distinct string once.
function describeVmWait(item: TirNotebookItem): string {
  const stage = item.progress?.stage ?? null;
  const percent = item.progress?.percent ?? null;
  if (stage === null) {
    if (percent !== null) {
      return `${item.status} (${percent}%)`;
    }
    return ['queuing', 'pending'].includes(item.status)
      ? `${item.status} (waiting for capacity)`
      : item.status;
  }
  return percent === null
    ? `${item.status} (${stage})`
    : `${item.status} (${stage} ${percent}%)`;
}

// A plan change never writes "waiting", and a get can still read the old
// "stopped" for a moment, so stopped fails a start-like wait only after the
// VM was seen running or waiting, or after the third read.
function isFailedStatus(
  goal: TirVmGoal,
  status: string,
  reads: number,
  sawActive: boolean
): boolean {
  if (status === 'error') {
    return true;
  }
  if (goal === 'stopped') {
    return false;
  }
  return (
    status === 'expired' || (status === 'stopped' && (sawActive || reads > 3))
  );
}

export function readWaitTimeout(
  options: TirVmWaitOptions,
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
