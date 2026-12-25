// The client, credentials and error details one command works with, and
// the reads and actions every command makes through them.
import {
  type ResolvedTirCredentials,
  resolveStoredTirCredentials
} from '../../config/index.js';
import { afterWrite, toTirStatus } from '../api.js';
import type { TirTrainingClusterClient } from './client.js';
import {
  notRunningError,
  rewriteTrainingError,
  type TrainingErrorContext
} from './errors.js';
import { toClusterItem } from './normalizers.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import type {
  TirTrainingClusterApiItem,
  TirTrainingClusterContextOptions,
  TirTrainingClusterItem
} from './types.js';

export interface Context {
  client: TirTrainingClusterClient;
  credentials: ResolvedTirCredentials;
  errors: TrainingErrorContext;
}

export async function readGated(
  context: Context,
  id: number,
  allowed: string[],
  action: string
): Promise<TirTrainingClusterApiItem> {
  const cluster = await read(context, id);
  const status = toTirStatus(cluster.status);
  if (!allowed.includes(status)) {
    throw notRunningError({ id, name: cluster.name, status }, allowed, action);
  }
  return cluster;
}

export async function read(
  context: Context,
  id: number
): Promise<TirTrainingClusterApiItem> {
  return await call(context, (client) => client.getCluster(id));
}

// Most actions answer with the cluster; the rest are re-read.
export async function itemAfterWrite(
  context: Context,
  id: number,
  data: unknown
): Promise<TirTrainingClusterItem> {
  return await afterWrite(id, async () =>
    toClusterItem(isCluster(data) ? data : await read(context, id))
  );
}

export async function act(
  context: Context,
  id: number,
  body: Record<string, unknown>
): Promise<unknown> {
  return await call(context, (client) => client.runAction(id, body));
}

export async function call<T>(
  context: Context,
  run: (client: TirTrainingClusterClient) => Promise<T>
): Promise<T> {
  try {
    return await run(context.client);
  } catch (error: unknown) {
    throw rewrite(error, context);
  }
}

export function rewrite(error: unknown, context: Context): unknown {
  return rewriteTrainingError(error, context.errors);
}

export async function contextFor(
  dependencies: TirTrainingClusterServiceDependencies,
  options: TirTrainingClusterContextOptions,
  id?: number
): Promise<Context> {
  const context = contextFrom(
    dependencies,
    await resolveCredentials(dependencies, options)
  );
  if (id !== undefined) {
    context.errors.id = id;
  }
  return context;
}

export function contextFrom(
  dependencies: TirTrainingClusterServiceDependencies,
  credentials: ResolvedTirCredentials
): Context {
  return {
    client: dependencies.createTirTrainingClusterClient(credentials),
    credentials,
    errors: {
      location: credentials.location ?? '',
      projectId: credentials.project_id ?? ''
    }
  };
}

export async function resolveCredentials(
  dependencies: TirTrainingClusterServiceDependencies,
  options: TirTrainingClusterContextOptions
): Promise<ResolvedTirCredentials> {
  return await resolveStoredTirCredentials(
    dependencies.store,
    options,
    'project'
  );
}

export function isCluster(data: unknown): data is TirTrainingClusterApiItem {
  return (
    typeof data === 'object' &&
    data !== null &&
    'id' in data &&
    'status' in data &&
    'name' in data
  );
}
