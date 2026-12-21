// Watching an endpoint: its logs, access logs, workers and metrics.
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizeRequiredString
} from '../../core/normalize.js';
import { formatTirCommand } from '../api.js';
import {
  assertEndpointId,
  assertInterval,
  assertWorkerName,
  usage
} from './checks.js';
import {
  normalizedStatus,
  numberOr,
  stringField,
  toReplica,
  toReplicaEvents
} from './mappers.js';
import { preRead } from './read.js';
import type { TirEndpointServiceDependencies } from './service.js';
import type {
  TirEndpointAccessLogGetCommandResult,
  TirEndpointAccessLogListCommandResult,
  TirEndpointApiItem,
  TirEndpointContextOptions,
  TirEndpointLogLineResult,
  TirEndpointLogListOptions,
  TirEndpointMetricGetCommandResult,
  TirEndpointMetricListCommandResult,
  TirEndpointMetricOptions,
  TirEndpointMetricPoint,
  TirEndpointMetricValue,
  TirEndpointWorkerGetCommandResult,
  TirEndpointWorkerListCommandResult,
  TirEndpointWorkerRestartCommandResult,
  TirEndpointWorkerRestartOptions
} from './types.js';

export async function logList(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointLogListOptions
): Promise<TirEndpointLogLineResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  const pod = normalizeRequiredString(
    options.workerName,
    'Worker name',
    '--worker-name'
  );
  if (options.lines !== undefined && options.seconds !== undefined) {
    throw usage('Pass --lines or --seconds, not both.', 'Drop one.');
  }
  const lines =
    options.lines === undefined && options.seconds === undefined
      ? 100
      : undefined;
  const query =
    options.seconds !== undefined
      ? {
          seconds: normalizeMinimumInteger(
            options.seconds,
            'Seconds',
            '--seconds',
            1
          )
        }
      : {
          lines:
            lines ??
            normalizeMinimumInteger(options.lines!, 'Lines', '--lines', 1)
        };
  return {
    action: 'log-list',
    containers: await read.client.getLogs(id, pod, query),
    endpoint_id: id,
    pod_name: pod
  };
}

export async function accessLogList(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointContextOptions
): Promise<TirEndpointAccessLogListCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  const rows = await read.client.listAccessLogFiles(id);
  return {
    action: 'access-log-list',
    endpoint_id: id,
    items: rows.map((name) => ({ name }))
  };
}

export async function accessLogGet(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: { file: string } & TirEndpointContextOptions
): Promise<TirEndpointAccessLogGetCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  const file = normalizeRequiredString(options.file, 'File name', '--file');
  return {
    action: 'access-log-get',
    endpoint_id: id,
    item: { file_name: file, lines: await read.client.getAccessLog(id, file) }
  };
}

export async function workerList(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointContextOptions
): Promise<TirEndpointWorkerListCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  const rows = await read.client.listReplicas(id);
  return {
    action: 'worker-list',
    endpoint_id: id,
    items: rows.map(toReplica)
  };
}

export async function workerGet(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  workerName: string,
  options: TirEndpointContextOptions
): Promise<TirEndpointWorkerGetCommandResult> {
  const id = assertEndpointId(endpointId);
  const pod = normalizeRequiredString(
    workerName,
    'Worker name',
    '<workerName>'
  );
  const read = await preRead(dependencies, id, options);
  // The detail read returns only the worker's events; its status and
  // message come from the worker list, as the console shows them.
  const [rows, detail] = await Promise.all([
    read.client.listReplicas(id),
    read.client.getReplica(id, pod)
  ]);
  const row = rows.find((candidate) => toReplica(candidate).name === pod);
  if (row === undefined) {
    throw new CliError(`Model endpoint ${id} has no worker ${pod}.`, {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`endpoint worker list ${id}`)}\` for its workers.`
    });
  }
  const status = row.status;
  return {
    action: 'worker-get',
    endpoint_id: id,
    item: {
      ...toReplica(row),
      events: toReplicaEvents(detail.pod_events),
      message:
        typeof status === 'object' && status !== null
          ? stringField((status as Record<string, unknown>).message) || null
          : null
    }
  };
}

export async function workerRestart(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  workerName: string,
  options: TirEndpointWorkerRestartOptions
): Promise<TirEndpointWorkerRestartCommandResult> {
  const id = assertEndpointId(endpointId);
  const pod = normalizeRequiredString(
    workerName,
    'Worker name',
    '<workerName>'
  );
  // Read the endpoint in its project first.
  const read = await preRead(dependencies, id, options);
  const confirmed = await confirmUnlessForced(
    dependencies,
    options.force,
    `Restart worker ${pod}? A new worker takes its place.`
  );
  if (!confirmed) {
    return {
      action: 'worker-restart',
      cancelled: true,
      changed: false,
      endpoint_id: id,
      item: { pod_name: pod }
    };
  }
  await read.client.deleteReplica(id, pod);
  return {
    action: 'worker-restart',
    cancelled: false,
    changed: true,
    endpoint_id: id,
    item: { pod_name: pod }
  };
}

export async function metricList(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointMetricOptions
): Promise<TirEndpointMetricListCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  assertMetricsAvailable(id, read.raw);
  const interval = assertInterval(options.interval);
  assertWorkerName(options.workerName, id);
  const data = await read.client.getMonitoring(id, options.section, {
    interval,
    ...(options.workerName === undefined ? {} : { replica: options.workerName })
  });
  // Summary cards are { metric: number }; a card that shares a chart's key
  // replaces that chart's last value.
  const values = new Map<string, number | null>();
  for (const [metric, series] of parseCharts(data)) {
    values.set(metric, lastValue(series));
  }
  for (const [metric, value] of objectEntries(data.cards)) {
    values.set(metric, numberOr(value) ?? null);
  }
  const items: TirEndpointMetricValue[] = [...values].map(
    ([metric, value]) => ({ label: null, metric, unit: null, value })
  );
  return {
    action: 'metric-list',
    endpoint_id: id,
    interval,
    items,
    section: options.section
  };
}

export async function metricGet(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointMetricOptions
): Promise<TirEndpointMetricGetCommandResult> {
  const id = assertEndpointId(endpointId);
  const metric = normalizeRequiredString(
    options.metric ?? '',
    'Metric',
    '--metric'
  );
  const read = await preRead(dependencies, id, options);
  assertMetricsAvailable(id, read.raw);
  const interval = assertInterval(options.interval);
  assertWorkerName(options.workerName, id);
  const data = await read.client.getMonitoring(id, options.section, {
    interval,
    ...(options.workerName === undefined ? {} : { replica: options.workerName })
  });
  const charts = parseCharts(data);
  const series = charts.get(metric);
  if (series === undefined) {
    throw usage(
      `Unknown metric "${metric}".`,
      charts.size === 0
        ? 'No metric has a series in this section.'
        : `Metrics with a series: ${[...charts.keys()].join(', ')}.`
    );
  }
  return {
    action: 'metric-get',
    endpoint_id: id,
    interval,
    items: series.points.map((entry) => ({
      node: entry.node,
      points: entry.points
    })),
    metric,
    unit: series.unit ?? null
  };
}

interface ParsedSeries {
  points: { node: string | null; points: TirEndpointMetricPoint[] }[];
  unit?: string;
}

// The monitoring reply carries the endpoint-wide charts as
// { metric: { time_series, value_series } } and, for one selected replica,
// per-GPU charts as { metric: { "gpu-1": { time_series, value_series } } }.
function parseCharts(data: Record<string, unknown>): Map<string, ParsedSeries> {
  const result = new Map<string, ParsedSeries>();
  for (const [metric, series] of objectEntries(data.charts)) {
    addSeries(result, metric, null, series);
  }
  for (const [metric, gpus] of objectEntries(data.per_gpu_charts)) {
    for (const [gpu, series] of objectEntries(gpus)) {
      addSeries(result, metric, gpu, series);
    }
  }
  return result;
}

function objectEntries(value: unknown): [string, unknown][] {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : [];
}

function addSeries(
  out: Map<string, ParsedSeries>,
  metric: string,
  node: string | null,
  series: unknown
): void {
  const points = parsePoints(series);
  if (points.length === 0) {
    return;
  }
  const existing = out.get(metric);
  if (existing === undefined) {
    out.set(metric, { points: [{ node, points }] });
  } else {
    existing.points.push({ node, points });
  }
}

function parsePoints(value: unknown): TirEndpointMetricPoint[] {
  const series = (
    typeof value === 'object' && value !== null ? value : {}
  ) as Record<string, unknown>;
  const times = Array.isArray(series.time_series) ? series.time_series : [];
  const values = Array.isArray(series.value_series) ? series.value_series : [];
  return times.map((raw, index) => {
    const time = isoTime(raw);
    return {
      label: time === null ? String(raw) : time.slice(11, 16),
      time,
      value: numberOr(values[index]) ?? null
    };
  });
}

function isoTime(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value < 1_000_000_000_000 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  return null;
}

// The first entry is the endpoint-wide chart when there is one; per-GPU
// series follow it.
function lastValue(series: ParsedSeries): number | null {
  const values = (series.points[0]?.points ?? [])
    .map((point) => point.value)
    .filter((value): value is number => value !== null);
  return values.length === 0 ? null : values[values.length - 1]!;
}

function assertMetricsAvailable(id: number, raw: TirEndpointApiItem): void {
  const status = normalizedStatus(raw);
  if (['stopped', 'terminating', 'error', 'idle'].includes(status)) {
    throw new CliError(
      `Metrics are not available while model endpoint ${id} is ${status}.`,
      {
        code: 'TIR_ENDPOINT_NOT_RUNNING',
        exitCode: EXIT_CODES.general,
        suggestion: 'Start the endpoint and wait for `ready`, then retry.'
      }
    );
  }
}
