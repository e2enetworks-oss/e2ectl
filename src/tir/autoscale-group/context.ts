// What every autoscale-group service needs before it acts: the credentials,
// the client and the group, a confirmation, and the poll interval.
import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { formatTirCommand } from '../api.js';
import type { TirAutoscaleGroupClient } from './client.js';
import { NOUN, PRODUCT } from './constants.js';
import { groupError, read } from './errors.js';
import { toAutoscaleGroupItem } from './mappers.js';
import { normalizeGroupId } from './settings.js';
import type {
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupContextOptions,
  TirAutoscaleGroupItem,
  TirAutoscaleGroupRuntime
} from './types.js';

const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';

export interface Context {
  client: TirAutoscaleGroupClient;
  credentials: ResolvedTirCredentials;
}

export interface GroupContext extends Context {
  id: number;
  item: TirAutoscaleGroupItem;
  raw: TirAutoscaleGroupApiItem;
}

export async function loadGroup(
  runtime: TirAutoscaleGroupRuntime,
  groupId: string,
  options: TirAutoscaleGroupContextOptions
): Promise<GroupContext> {
  const id = normalizeGroupId(groupId);
  const context = await loadContext(runtime, options);
  const raw = await read(() => context.client.getGroup(id), { id });
  return { ...context, id, item: toAutoscaleGroupItem(raw), raw };
}

export async function loadContext(
  runtime: TirAutoscaleGroupRuntime,
  options: TirAutoscaleGroupContextOptions
): Promise<Context> {
  const credentials = await resolveCredentials(runtime, options);
  return {
    client: runtime.createTirAutoscaleGroupClient(credentials),
    credentials
  };
}

export async function resolveCredentials(
  runtime: TirAutoscaleGroupRuntime,
  options: TirAutoscaleGroupContextOptions
): Promise<ResolvedTirCredentials> {
  return await resolveStoredTirCredentials(runtime.store, options, 'project');
}

export async function confirm(
  runtime: TirAutoscaleGroupRuntime,
  force: boolean | undefined,
  question: string
): Promise<boolean> {
  return await confirmUnlessForced(runtime, force, question);
}

export function pollInterval(
  runtime: TirAutoscaleGroupRuntime,
  defaultMs: number
): number {
  return runtime.pollIntervalMs ?? readTestPollIntervalMs(defaultMs);
}

export function assertStatus(
  group: GroupContext,
  allowed: string[],
  verb: string
): void {
  if (!allowed.includes(group.item.status)) {
    throw groupError(
      'TIR_AUTOSCALE_GROUP_STATE',
      `${NOUN} ${group.id} is ${group.item.status}; only a ${allowed.join(', ')} group can be ${verb}.`,
      `Check it with \`${formatTirCommand(`${PRODUCT} get ${group.id}`)}\`.`
    );
  }
}

function readTestPollIntervalMs(fallback: number): number {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : fallback;
}
