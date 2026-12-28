// The steps endpoint commands share: resolve the project, read the endpoint
// in it, ask before a change, and wait for a status.
import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { waitForStatus } from '../../core/waiter.js';
import { formatTirCommand, tirWaitTimeoutError } from '../api.js';
import type { TirEndpointClient } from './client.js';
import { explainReadError } from './errors.js';
import { toItem } from './mappers.js';
import type { TirEndpointServiceDependencies } from './service.js';
import type {
  TirEndpointApiItem,
  TirEndpointContextOptions,
  TirEndpointItem,
  TirEndpointStateCommandResult
} from './types.js';

const ENDPOINT_POLL_INTERVAL_MS = 20_000;
export const WAIT_TIMEOUTS = {
  create: '30m',
  restart: '10m',
  start: '20m',
  stop: '15m',
  update: '20m',
  upgrade: '30m'
} as const;

export interface ReadEndpoint {
  client: TirEndpointClient;
  credentials: ResolvedTirCredentials;
  raw: TirEndpointApiItem;
}

export async function projectCredentials(
  dependencies: TirEndpointServiceDependencies,
  options: TirEndpointContextOptions
): Promise<ResolvedTirCredentials> {
  return await resolveStoredTirCredentials(
    dependencies.store,
    options,
    'project'
  );
}

export async function preRead(
  dependencies: TirEndpointServiceDependencies,
  id: number,
  options: TirEndpointContextOptions
): Promise<ReadEndpoint> {
  return await preReadWith(
    dependencies,
    id,
    await projectCredentials(dependencies, options)
  );
}

async function preReadWith(
  dependencies: TirEndpointServiceDependencies,
  id: number,
  credentials: ResolvedTirCredentials
): Promise<ReadEndpoint> {
  const client = dependencies.createTirEndpointClient(credentials);
  let raw: TirEndpointApiItem;
  try {
    raw = await client.getEndpoint(id);
  } catch (error: unknown) {
    throw explainReadError(error, id);
  }
  return { client, credentials, raw };
}

export async function ask(
  dependencies: TirEndpointServiceDependencies,
  question: string,
  force?: boolean
): Promise<boolean> {
  return await confirmUnlessForced(dependencies, force, question);
}

// A declined question sends nothing and reports the endpoint as it is.
export function declined(
  action:
    'autoscale-disable' | 'autoscale-update' | 'restart' | 'update' | 'upgrade',
  id: number,
  raw: TirEndpointApiItem,
  credentials: ResolvedTirCredentials
): TirEndpointStateCommandResult {
  return {
    action,
    cancelled: true,
    changed: false,
    endpoint_id: id,
    item: toItem(raw, credentials, true),
    waited: false
  };
}

export async function waitForEndpoint(
  dependencies: TirEndpointServiceDependencies,
  client: TirEndpointClient,
  id: number,
  credentials: ResolvedTirCredentials,
  timeoutMs: number,
  idleWhenZero: boolean,
  target: 'ready' | 'stopped' = 'ready'
): Promise<TirEndpointItem> {
  const result = await waitForStatus<TirEndpointItem>({
    describe: (item) => item.status ?? 'unknown',
    isDone: (item) =>
      target === 'stopped'
        ? item.status === 'stopped'
        : // Older endpoints report running instead of ready.
          item.status === 'ready' ||
          item.status === 'running' ||
          (idleWhenZero && item.status === 'idle'),
    // An endpoint can leave error again, so only the timeout ends the wait.
    isFailed: (item) =>
      item.status === 'failed' || item.status === 'unavailable',
    label: `Model endpoint ${id}`,
    poll: {
      intervalMs: pollInterval(dependencies),
      timeoutMs
    },
    progress: (line) => {
      dependencies.progress(line);
    },
    read: async () => toItem(await client.getEndpoint(id), credentials, true)
  });
  if (result === undefined) {
    throw tirWaitTimeoutError({
      id,
      noun: 'Model endpoint',
      note: `A large model can take many minutes to download and load; \`endpoint get\` shows its status. A worker that keeps stopping turns the endpoint to error and back to deploying: \`${formatTirCommand(`endpoint log list ${id} --worker-name <worker>`)}\` shows why.`,
      product: 'endpoint'
    });
  }
  if (result.failed) {
    throw new CliError(
      `Model endpoint ${id} failed (status ${result.value.status ?? 'unknown'}).`,
      {
        code: 'TIR_ENDPOINT_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`endpoint log list ${id} --worker-name <worker>`)}\` to see why.`
      }
    );
  }
  return result.value;
}

function pollInterval(dependencies: TirEndpointServiceDependencies): number {
  const override = process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
  if (override !== undefined) {
    const parsed = Number(override);
    if (Number.isFinite(parsed) && parsed >= 1000) {
      return parsed;
    }
  }
  return dependencies.pollIntervalMs ?? ENDPOINT_POLL_INTERVAL_MS;
}
