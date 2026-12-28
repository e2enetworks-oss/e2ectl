// Logs and metrics: reading their flags, and turning what the cluster sends
// into rows.
import { normalizeMinimumInteger } from '../../core/normalize.js';
import type { TirNotebookApiMetrics } from '../notebook/index.js';
import { usageError } from './checks.js';
import type { TirContainerLogOptions, TirContainerMetric } from './types.js';

const DEFAULT_LOG_LINES = 1000;
// The API sends 30 days as 1mn.
export const METRIC_INTERVALS: Record<string, string> = {
  '1d': '1d',
  '1h': '1h',
  '30d': '1mn',
  '5m': '5m',
  '7d': '7d'
};

// The logs reply is passed through from the cluster: a list of
// {container_name, pod_name, logs: [line]}, sometimes plain lines. Anything
// else is kept as one line of JSON rather than dropped.
export function toLogLines(data: unknown): string[] {
  if (typeof data === 'string') {
    return data === '' ? [] : data.split('\n');
  }
  if (!Array.isArray(data)) {
    return data === null || data === undefined ? [] : [JSON.stringify(data)];
  }
  return data.flatMap((entry: unknown): string[] => {
    if (typeof entry === 'string') {
      return [entry];
    }
    const logs: unknown =
      typeof entry === 'object' && entry !== null && 'logs' in entry
        ? entry.logs
        : undefined;
    return Array.isArray(logs)
      ? logs.filter((line): line is string => typeof line === 'string')
      : [JSON.stringify(entry)];
  });
}

interface MetricSource {
  field: string;
  group: string;
  name: string;
  // 0-1 ratios are shown as percent.
  ratio?: boolean;
  unit: string;
}

const METRIC_SOURCES: MetricSource[] = [
  {
    field: 'avg_cpu_utilization',
    group: 'cpu_metrics',
    name: 'cpu_utilization',
    unit: 'percent'
  },
  {
    field: 'avg_memory_utilization',
    group: 'cpu_metrics',
    name: 'memory_utilization',
    unit: 'percent'
  },
  { field: 'uptime', group: 'cpu_metrics', name: 'uptime', unit: 'seconds' },
  {
    field: 'used_pvc_storage',
    group: 'pvc_metrics',
    name: 'workspace_used',
    unit: 'bytes'
  },
  {
    field: 'pvc_capacity',
    group: 'pvc_metrics',
    name: 'workspace_capacity',
    unit: 'bytes'
  },
  {
    field: 'used_ephemeral_storage',
    group: 'ephemeral_storage_metrics',
    name: 'ephemeral_used',
    unit: 'bytes'
  },
  {
    field: 'ephemeral_storage_capacity',
    group: 'ephemeral_storage_metrics',
    name: 'ephemeral_capacity',
    unit: 'bytes'
  },
  {
    field: 'used_memory_capacity',
    group: 'memory_metrics',
    name: 'memory_used',
    unit: 'bytes'
  },
  {
    field: 'memory_capacity',
    group: 'memory_metrics',
    name: 'memory_capacity',
    unit: 'bytes'
  },
  {
    field: 'avg_gpu_utilization',
    group: 'gpu_metrics',
    name: 'gpu_utilization',
    unit: 'percent'
  },
  {
    field: 'used_gpu_memory',
    group: 'gpu_metrics',
    name: 'gpu_memory_used',
    unit: 'bytes'
  },
  {
    field: 'total_gpu_memory',
    group: 'gpu_metrics',
    name: 'gpu_memory_total',
    unit: 'bytes'
  },
  {
    field: 'avg_gpu_temperature',
    group: 'gpu_metrics',
    name: 'gpu_temperature',
    unit: 'celsius'
  },
  {
    field: 'avg_gpu_power',
    group: 'gpu_metrics',
    name: 'gpu_power',
    unit: 'watts'
  },
  {
    field: 'avg_memory_bandwidth',
    group: 'gpu_performance_metrics',
    name: 'gpu_memory_bandwidth',
    ratio: true,
    unit: 'percent'
  },
  {
    field: 'avg_tensor_throughput',
    group: 'gpu_performance_metrics',
    name: 'gpu_tensor_activity',
    ratio: true,
    unit: 'percent'
  },
  {
    field: 'pcie_throughput',
    group: 'gpu_performance_metrics',
    name: 'gpu_pcie_throughput',
    unit: 'bytes_per_second'
  },
  {
    field: 'used_local_storage',
    group: 'local_storage_metrics',
    name: 'local_storage_used',
    unit: 'bytes'
  },
  {
    field: 'local_storage_capacity',
    group: 'local_storage_metrics',
    name: 'local_storage_capacity',
    unit: 'bytes'
  }
];

// One row per figure the reply has a group for. Local NVMe comes only for
// containers that have it; "" (no data) is null.
export function toMetricItems(
  data: TirNotebookApiMetrics
): TirContainerMetric[] {
  return METRIC_SOURCES.flatMap((source) => {
    const group = data[source.group];
    if (group === null || group === undefined) {
      return [];
    }
    const value = toNumber(group[source.field]);
    return [
      {
        name: source.name,
        unit: source.unit,
        value: value !== null && source.ratio === true ? value * 100 : value
      }
    ];
  });
}

function toNumber(value: string | number | null | undefined): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value === null || value === undefined || value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function readLogQuery(options: TirContainerLogOptions): {
  lines?: number;
  seconds?: number;
} {
  if (options.lines !== undefined && options.seconds !== undefined) {
    throw usageError(
      'Pass --lines or --seconds, not both.',
      'Pick one of --lines <n> and --seconds <n>.'
    );
  }
  if (options.seconds !== undefined) {
    return {
      seconds: normalizeMinimumInteger(
        options.seconds,
        'Seconds',
        '--seconds',
        1
      )
    };
  }
  return {
    lines:
      options.lines === undefined
        ? DEFAULT_LOG_LINES
        : normalizeMinimumInteger(options.lines, 'Lines', '--lines', 1)
  };
}
