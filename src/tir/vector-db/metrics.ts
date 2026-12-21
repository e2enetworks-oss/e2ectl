// The metrics a vector database reports, the windows they cover, and the
// reading of the gauge and series replies.
import { toNumber } from './mappers.js';
import type {
  TirVectorDbApiGauge,
  TirVectorDbApiMetric,
  TirVectorDbInterval,
  TirVectorDbMetricListItem,
  TirVectorDbMetricName,
  TirVectorDbMetricPoint,
  TirVectorDbMetricSeriesItem,
  TirVectorDbMetricUnit
} from './types.js';

export const TIR_VECTOR_DB_METRICS: Readonly<
  Record<TirVectorDbMetricName, { api: string; unit: TirVectorDbMetricUnit }>
> = {
  cpu_utilization: {
    api: 'container_cpu_usage_seconds_total',
    unit: 'percent'
  },
  grpc_avg_duration_seconds: {
    api: 'grpc_responses_avg_duration_seconds',
    unit: 'seconds'
  },
  grpc_failed_requests: {
    api: 'grpc_responses_fail_total',
    unit: 'count'
  },
  grpc_requests: { api: 'grpc_responses_total', unit: 'count' },
  memory_used: { api: 'container_memory_usage_bytes', unit: 'bytes' },
  pending_operations: {
    api: 'cluster_pending_operations_total',
    unit: 'count'
  },
  rest_avg_duration_seconds: {
    api: 'rest_responses_avg_duration_seconds',
    unit: 'seconds'
  },
  rest_failed_requests: {
    api: 'rest_responses_fail_total',
    unit: 'count'
  },
  rest_requests: { api: 'rest_responses_total', unit: 'count' }
};

export const TIR_VECTOR_DB_METRIC_NAMES = Object.keys(
  TIR_VECTOR_DB_METRICS
) as TirVectorDbMetricName[];

export const TIR_VECTOR_DB_INTERVALS: readonly TirVectorDbInterval[] = [
  '5m',
  '1h',
  '1d',
  '7d',
  '30d'
];

// The API sends 30 days as 1mn.
export const INTERVAL_TO_WIRE: Readonly<Record<TirVectorDbInterval, string>> = {
  '30d': '1mn',
  '1d': '1d',
  '1h': '1h',
  '5m': '5m',
  '7d': '7d'
};

export function gaugeMetrics(
  gauge: TirVectorDbApiGauge
): TirVectorDbMetricListItem[] {
  return [
    { label: 'cluster_peers', source: 'cluster_peers_total' },
    { label: 'collections', source: 'collections_total' },
    { label: 'vectors', source: 'collections_vector_total' }
  ].map(({ label, source }) => ({
    name: label,
    unit: 'count' as const,
    value: toNumber(gauge[source])
  }));
}

export function metricSeries(
  data: TirVectorDbApiMetric
): TirVectorDbMetricSeriesItem[] {
  const direct = asSeries(data);
  if (direct !== undefined) {
    return [{ node: null, points: toPoints(direct) }];
  }

  return Object.entries(data as Record<string, unknown>)
    .filter(([, value]) => value !== null && typeof value === 'object')
    .map(([node, value]) => ({
      node,
      points: toPoints(asSeries(value) ?? { values: [], time: [] })
    }));
}

type SeriesLabel = number | string | null | undefined;

function asSeries(
  value: unknown
): { time: SeriesLabel[]; values: SeriesLabel[] } | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const time = record.time_series;
  const values = record.value_series;
  if (!Array.isArray(time) || !Array.isArray(values)) {
    return undefined;
  }
  return { time: time as SeriesLabel[], values: values as SeriesLabel[] };
}

function toPoints(series: {
  time: SeriesLabel[];
  values: SeriesLabel[];
}): TirVectorDbMetricPoint[] {
  return series.time.map((label, index) => ({
    label: label === null || label === undefined ? null : String(label),
    time: null,
    value: toNumber(series.values[index])
  }));
}
