// Async requests: the queue settings an endpoint takes requests on, and the
// status of the requests sent to it.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError, CliError } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId
} from '../../core/normalize.js';
import { afterWrite, formatTirCommand, tirApiText } from '../api.js';
import {
  ASYNC_DATE_FILTERS,
  assertEndpointId,
  normalizeWorkers,
  parseRoute,
  readBoolean,
  usage
} from './checks.js';
import { numberOr, stringField, toAsyncConfig } from './mappers.js';
import { preRead } from './read.js';
import type { TirEndpointServiceDependencies } from './service.js';
import type {
  TirEndpointAsyncConfigCommandResult,
  TirEndpointAsyncRequestListCommandResult,
  TirEndpointAsyncRequestListOptions,
  TirEndpointAsyncUpdateCommandResult,
  TirEndpointAsyncUpdateOptions,
  TirEndpointContextOptions
} from './types.js';

export async function asyncGet(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointContextOptions
): Promise<TirEndpointAsyncConfigCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  return {
    action: 'async-get',
    endpoint_id: id,
    item: toAsyncConfig(await read.client.getAsyncConfig(id))
  };
}

export async function asyncUpdate(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointAsyncUpdateOptions
): Promise<TirEndpointAsyncUpdateCommandResult> {
  const id = assertEndpointId(endpointId);
  const flags = readAsyncFlags(options);
  const read = await preRead(dependencies, id, options);
  // The API replaces every async setting on each update, so what was not
  // passed is sent back as it is now, as the console's form does. A disable
  // clears them all, so it needs no read.
  const settings = flags.enabled
    ? keepAsyncSettings(flags, await read.client.getAsyncConfig(id))
    : flags;
  if (flags.datasetId !== undefined) {
    await assertDataset(dependencies, read.credentials, flags.datasetId);
  }
  try {
    await read.client.endpointAction(id, {
      action: 'update_async_configuration',
      async_concurrent_workers: settings.workers,
      async_dataset_id: settings.datasetId ?? null,
      async_destination_type: 'dataset',
      async_enabled: settings.enabled,
      async_target_routes: settings.queues ?? [],
      framework: read.raw.framework
    });
  } catch (error: unknown) {
    throw explainMissingQueue(error, settings);
  }
  const item = await afterWrite(id, async () =>
    toAsyncConfig(await read.client.getAsyncConfig(id))
  );
  return {
    action: 'async-update',
    changed: true,
    endpoint_id: id,
    item,
    warnings: ['Request status history is cleared.']
  };
}

export async function asyncRequestList(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointAsyncRequestListOptions
): Promise<TirEndpointAsyncRequestListCommandResult> {
  const id = assertEndpointId(endpointId);
  const limit = normalizeMinimumInteger(options.limit, 'Limit', '--limit', 0);
  const read = await preRead(dependencies, id, options);
  const filter = ASYNC_DATE_FILTERS[options.interval] ?? 'last_hour';
  const query: Record<string, string> = { date_filter: filter };
  if (options.requestId !== undefined && options.requestId.trim() !== '') {
    query.request_id = options.requestId.trim();
  }
  if (options.interval === '30d') {
    const today = dependencies.now?.() ?? new Date();
    const start = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
    query.start_date = formatDdMmYyyy(start);
    query.end_date = formatDdMmYyyy(today);
  }
  const { rows } = await read.client.listAsyncStatus(
    id,
    query,
    limit === 0 ? undefined : limit
  );
  const truncated = limit !== 0 && rows.length > limit;
  return {
    action: 'async-request-list',
    endpoint_id: id,
    items: limit === 0 ? rows : rows.slice(0, limit),
    limit,
    truncated
  };
}

async function assertDataset(
  dependencies: TirEndpointServiceDependencies,
  credentials: ResolvedTirCredentials,
  id: number
): Promise<void> {
  const client = dependencies.createTirDatasetClient?.(credentials);
  if (client === undefined) {
    return;
  }
  const datasets = await client.listDatasets();
  if (!datasets.some((dataset) => dataset.id === id)) {
    throw usage(
      `Dataset ${id} is not in this project and location.`,
      `Run \`${formatTirCommand('dataset list')}\`.`
    );
  }
}

// The console's starting worker count when async is first enabled.
const DEFAULT_ASYNC_WORKERS = 4;

interface AsyncSettings {
  datasetId?: number | undefined;
  enabled: boolean;
  queues?: { route_name: string; route_value: string }[] | undefined;
  workers?: number | undefined;
}

function readAsyncFlags(options: TirEndpointAsyncUpdateOptions): AsyncSettings {
  return {
    datasetId:
      options.datasetId === undefined
        ? undefined
        : normalizePositiveId(options.datasetId, 'Dataset ID', '--dataset-id'),
    enabled: readBoolean(options.enabled),
    queues: options.queue?.map((route, index) => ({
      route_name: `QUEUE_${index + 1}`,
      route_value: parseRoute(route)
    })),
    workers:
      options.concurrentWorkers === undefined
        ? undefined
        : normalizeWorkers(options.concurrentWorkers)
  };
}

function keepAsyncSettings(
  flags: AsyncSettings,
  current: Record<string, unknown>
): AsyncSettings {
  const datasetId = flags.datasetId ?? numberOr(current.async_dataset_id);
  if (datasetId === undefined) {
    throw usage(
      'Enabling async needs --dataset-id.',
      `Pass a dataset id from \`${formatTirCommand('dataset list')}\`.`
    );
  }
  // A disabled endpoint reads back 0 workers, which an enable refuses.
  const workers = numberOr(current.async_concurrent_workers) ?? 0;
  return {
    datasetId,
    enabled: true,
    queues: flags.queues ?? currentQueues(current),
    workers: flags.workers ?? (workers > 0 ? workers : DEFAULT_ASYNC_WORKERS)
  };
}

function currentQueues(
  config: Record<string, unknown>
): { route_name: string; route_value: string }[] {
  return Array.isArray(config.async_target_routes)
    ? (config.async_target_routes as Record<string, unknown>[]).map(
        (route) => ({
          route_name: stringField(route.route_name),
          route_value: stringField(route.route_value)
        })
      )
    : [];
}

// Some frameworks have default routes and the rest must be told theirs; the
// API knows which, so its refusal only gains the flag to pass.
function explainMissingQueue(error: unknown, settings: AsyncSettings): unknown {
  if (
    !(error instanceof AppError) ||
    !settings.enabled ||
    (settings.queues ?? []).length > 0 ||
    error.httpStatus !== 400 ||
    !tirApiText(error).includes('async_target_routes')
  ) {
    return error;
  }
  return new CliError('This endpoint has no default queue route.', {
    cause: error,
    code: error.code,
    exitCode: error.exitCode,
    suggestion: 'Pass --queue with a route, such as api/v1/completion.'
  });
}

function formatDdMmYyyy(date: Date): string {
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${day}-${month}-${date.getUTCFullYear()}`;
}
