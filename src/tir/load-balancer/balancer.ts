// What every load balancer command starts from: the credentials and client,
// the load balancer read once, the checks on what it can do, the confirmation
// and the poll interval.
import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { toTirStatus } from '../api.js';
import type { TirLoadBalancerClient } from './client.js';
import {
  cmd,
  explainError,
  lbError,
  notSupportedMessage,
  type ErrorContext
} from './errors.js';
import { hasBeenReady, isLegacyOrL4 } from './mappers.js';
import { normalizeLoadBalancerId } from './settings.js';
import type {
  TirLoadBalancerApiItem,
  TirLoadBalancerContextOptions,
  TirLoadBalancerRuntime
} from './types.js';

const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';

export interface Context {
  client: TirLoadBalancerClient;
  credentials: ResolvedTirCredentials;
}

export interface Balancer extends Context {
  id: number;
  raw: TirLoadBalancerApiItem;
}

export async function readBalancer(
  runtime: TirLoadBalancerRuntime,
  loadBalancerId: string,
  options: TirLoadBalancerContextOptions
): Promise<Balancer> {
  const id = normalizeLoadBalancerId(loadBalancerId);
  const context = await readContext(runtime, options);
  const raw = await read(
    () => context.client.getLoadBalancer(id),
    errorContext(context, id)
  );
  return { ...context, id, raw };
}

export async function readContext(
  runtime: TirLoadBalancerRuntime,
  options: TirLoadBalancerContextOptions
): Promise<Context> {
  const credentials = await readCredentials(runtime, options);
  return {
    client: runtime.createTirLoadBalancerClient(credentials),
    credentials
  };
}

export async function readCredentials(
  runtime: TirLoadBalancerRuntime,
  options: TirLoadBalancerContextOptions
): Promise<ResolvedTirCredentials> {
  return await resolveStoredTirCredentials(runtime.store, options, 'project');
}

export async function confirm(
  runtime: TirLoadBalancerRuntime,
  force: boolean | undefined,
  question: string
): Promise<boolean> {
  return await confirmUnlessForced(runtime, force, question);
}

export function pollInterval(
  runtime: TirLoadBalancerRuntime,
  defaultMs: number
): number {
  return runtime.pollIntervalMs ?? readTestPollIntervalMs(defaultMs);
}

export async function read<T>(
  call: () => Promise<T>,
  context: ErrorContext
): Promise<T> {
  try {
    return await call();
  } catch (error: unknown) {
    throw explainError(error, context);
  }
}

export function errorContext(
  context: { credentials: ResolvedTirCredentials },
  id?: number
): ErrorContext {
  return {
    ...(id === undefined ? {} : { id }),
    ...(context.credentials.location === undefined
      ? {}
      : { location: context.credentials.location }),
    ...(context.credentials.project_id === undefined
      ? {}
      : { projectId: context.credentials.project_id })
  };
}

// Legacy gateways and L4 rows can only be read.
export function assertWritable(balancer: Balancer): void {
  if (isLegacyOrL4(balancer.raw)) {
    throw lbError(
      'TIR_LOAD_BALANCER_NOT_SUPPORTED',
      notSupportedMessage(balancer.id),
      `Check it with ${cmd(`get ${balancer.id}`)}.`
    );
  }
}

// The console shows a balancer's tabs once it has been ready.
export function assertBeenReady(balancer: Balancer, verb: string): void {
  if (!hasBeenReady(balancer.raw)) {
    throw lbError(
      'TIR_NOT_RUNNING',
      `Load balancer ${balancer.id} is ${toTirStatus(balancer.raw.status)} and has not been ready yet, so it cannot be ${verb}.`,
      `Wait with ${cmd(`get ${balancer.id}`)}, then try again.`
    );
  }
}

function readTestPollIntervalMs(fallback: number): number {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : fallback;
}
