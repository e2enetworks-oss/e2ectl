// Monitoring and log filters of a training cluster: the figures and series
// of the console's Cluster Overview, Nodes and Monitoring tabs.
import {
  normalizeMinimumInteger,
  normalizeRequiredString
} from '../../core/normalize.js';
import { toSeriesPoints } from '../load-balancer/index.js';
import type {
  TirTrainingClusterClient,
  TirTrainingClusterLogFilter
} from './client.js';
import { tcCommand, usageError } from './errors.js';
import type {
  TirTrainingClusterApiGpuMetric,
  TirTrainingClusterApiGpuValues,
  TirTrainingClusterApiJobMetric,
  TirTrainingClusterApiJobs,
  TirTrainingClusterApiMonitoring,
  TirTrainingClusterLogOptions,
  TirTrainingClusterMetricGetOptions,
  TirTrainingClusterMetricGetResult,
  TirTrainingClusterMetricItem,
  TirTrainingClusterMetricListResult,
  TirTrainingClusterMetricOptions
} from './types.js';

// The console's ranges. The API also takes 7d and a month; the console does
// not offer them.
export const METRIC_INTERVALS = ['5m', '15m', '1h', '6h', '1d'];

// The console's default filter.
const DEFAULT_LOG_LINES = 1000;

interface Metric<T> {
  api: T;
  label: string;
  unit: string;
}

const GPU_METRICS: Record<string, Metric<TirTrainingClusterApiGpuMetric>> = {
  gpu_utilization: {
    api: 'DCGM_FI_DEV_GPU_UTIL',
    label: 'GPU Utilization',
    unit: '%'
  },
  // The API has already turned MiB into GB, on every route.
  gpu_memory_used: {
    api: 'DCGM_FI_DEV_FB_USED',
    label: 'GPU Memory Used',
    unit: 'GB'
  },
  gpu_temperature: {
    api: 'DCGM_FI_DEV_GPU_TEMP',
    label: 'GPU Temperature',
    unit: '°C'
  },
  gpu_power: {
    api: 'DCGM_FI_DEV_POWER_USAGE',
    label: 'GPU Power',
    unit: 'W'
  }
};

const JOB_METRICS: Record<string, Metric<TirTrainingClusterApiJobMetric>> = {
  running_jobs: {
    api: 'slurm_jobs_running',
    label: 'Running Jobs',
    unit: 'jobs'
  },
  pending_jobs: {
    api: 'slurm_jobs_pending',
    label: 'Pending Jobs',
    unit: 'jobs'
  },
  // A count of CPUs, not a share of them.
  allocated_cpus: {
    api: 'slurm_jobs_cpus_alloc',
    label: 'CPUs Allocated To Jobs',
    unit: 'CPUs'
  }
};

export const METRIC_KEYS = [
  ...Object.keys(GPU_METRICS),
  ...Object.keys(JOB_METRICS)
];

export interface ObserveContext {
  // Runs an API call and gives its failures their code and text.
  call<T>(run: (client: TirTrainingClusterClient) => Promise<T>): Promise<T>;
  id: number;
}

// Checks the cluster id and its status; called after the input checks.
export type Load = () => Promise<ObserveContext>;

export async function metricList(
  load: Load,
  options: TirTrainingClusterMetricOptions
): Promise<TirTrainingClusterMetricListResult> {
  const wanted = readNodeNames(options.nodeName);
  const context = await load();
  const { id } = context;
  const overview = await context.call((client) =>
    client.getOverview(id, options.interval)
  );
  const nodes = pickNodes(
    Object.entries(overview.gpu_current_metrics?.nodes ?? {}),
    wanted,
    id
  );
  return {
    action: 'metric-list',
    interval: options.interval,
    items: [
      ...clusterItems(overview),
      ...nodes.flatMap(([node, { gpus }]) => [
        ...gpuItems(average(Object.values(gpus ?? {})), node),
        // Each GPU only for nodes asked for: a node has up to eight.
        ...(wanted.length === 0
          ? []
          : Object.entries(gpus ?? {}).flatMap(([gpu, values]) =>
              gpuItems(values, node, gpu)
            ))
      ])
    ],
    training_cluster_id: id,
    // The API leaves the jobs out, without an error, when Slurm is down.
    ...(overview.slurm_jobs?.job_status_count
      ? {}
      : {
          warnings: [
            "The cluster's scheduler did not answer, so job and node counts are missing."
          ]
        })
  };
}

export async function metricGet(
  load: Load,
  options: TirTrainingClusterMetricGetOptions
): Promise<TirTrainingClusterMetricGetResult> {
  const { interval, metric } = options;
  const wanted = readNodeNames(options.nodeName);
  const gpuMetric = GPU_METRICS[metric];
  if (gpuMetric === undefined && wanted.length > 0) {
    throw usageError(
      `--node-name does not apply to ${metric}: it is one figure for the whole cluster.`,
      'Drop --node-name.'
    );
  }

  const context = await load();
  const { id } = context;
  const requestedAt = new Date();
  const result = {
    action: 'metric-get' as const,
    interval,
    metric,
    training_cluster_id: id
  };
  if (gpuMetric !== undefined) {
    const series = await context.call((client) =>
      client.getGpuSeries(id, interval)
    );
    return {
      ...result,
      items: pickNodes(Object.entries(series), wanted, id).map(
        ([node, metrics]) => ({
          node,
          points: toSeriesPoints(metrics[gpuMetric.api] ?? {}, requestedAt)
        })
      ),
      unit: gpuMetric.unit
    };
  }

  // Commander takes only the metric keys.
  const jobMetric = JOB_METRICS[metric]!;
  const jobs = await context.call((client) => client.listJobs(id, interval));
  return {
    ...result,
    items: [
      {
        node: null,
        points: toSeriesPoints(
          jobs.job_graphs?.[jobMetric.api] ?? {},
          requestedAt
        )
      }
    ],
    unit: jobMetric.unit
  };
}

// The console filters by lines, seconds or nothing. The API passes both on
// when both are sent, so only one is taken. undefined is the whole log.
export function readLogFilter(
  options: TirTrainingClusterLogOptions
): TirTrainingClusterLogFilter {
  const { lines, seconds } = options;
  if (lines !== undefined && seconds !== undefined) {
    throw usageError(
      'Pass --lines or --seconds, not both.',
      'Pick one of --lines <n|all> and --seconds <n>.'
    );
  }
  if (seconds !== undefined) {
    return {
      last_n_seconds: String(
        normalizeMinimumInteger(seconds, 'Seconds', '--seconds', 1)
      )
    };
  }
  if (lines === 'all') {
    return undefined;
  }
  return {
    last_n_lines: String(
      lines === undefined
        ? DEFAULT_LOG_LINES
        : normalizeMinimumInteger(lines, 'Lines', '--lines', 1)
    )
  };
}

// ---- figures ----

// The cards of the Cluster Overview, Nodes and Monitoring tabs.
function clusterItems(
  overview: TirTrainingClusterApiMonitoring
): TirTrainingClusterMetricItem[] {
  return [
    ...gpuCards(overview.gpu_current_metrics ?? {}),
    ...nodeCards(overview.node_status?.nodes_status_count ?? {}),
    ...jobCards(overview.slurm_jobs ?? {})
  ];
}

function gpuCards({
  avg_metrics: averages,
  nodes
}: NonNullable<
  TirTrainingClusterApiMonitoring['gpu_current_metrics']
>): TirTrainingClusterMetricItem[] {
  const rows = Object.values(nodes ?? {});
  const gpus = rows.flatMap((node) => Object.keys(node.gpus ?? {})).length;
  return [
    card('total_gpus', 'Total GPUs', 'GPUs', gpus || null),
    // The console averages only these two over the cluster.
    ...gpuItems(averages ?? {}, null).filter((item) =>
      ['gpu_utilization', 'gpu_memory_used'].includes(item.metric)
    ),
    card(
      'gpu_memory_total',
      'GPU Memory Per GPU',
      'GB',
      rows[0]?.per_gpu_memory || null
    )
  ];
}

function nodeCards(
  states: Record<string, number>
): TirTrainingClusterMetricItem[] {
  // A node running jobs is ALLOCATED when full and MIXED when not.
  const busy = [states.ALLOCATED, states.MIXED].filter(
    (count) => count !== undefined
  );
  return [
    card(
      'allocated_nodes',
      'Allocated Nodes',
      'nodes',
      busy.length === 0 ? null : busy.reduce((total, count) => total + count)
    ),
    card('idle_nodes', 'Idle Nodes', 'nodes', states.IDLE ?? null)
  ];
}

function jobCards(
  jobs: TirTrainingClusterApiJobs
): TirTrainingClusterMetricItem[] {
  const counts = jobs.job_status_count ?? {};
  const cpus = jobs.job_graphs?.slurm_jobs_cpus_alloc?.value_series;
  return [
    card('running_jobs', 'Running Jobs', 'jobs', counts.RUNNING ?? null),
    card('pending_jobs', 'Pending Jobs', 'jobs', counts.PENDING ?? null),
    card('completed_jobs', 'Completed Jobs', 'jobs', counts.COMPLETED ?? null),
    card(
      'allocated_cpus',
      JOB_METRICS.allocated_cpus!.label,
      'CPUs',
      toNumber(cpus?.at(-1))
    )
  ];
}

function card(
  metric: string,
  label: string,
  unit: string,
  value: number | null
): TirTrainingClusterMetricItem {
  return { gpu: null, label, metric, node: null, unit, value };
}

function gpuItems(
  values: TirTrainingClusterApiGpuValues,
  node: string | null,
  gpu: string | null = null
): TirTrainingClusterMetricItem[] {
  return Object.entries(GPU_METRICS).map(([metric, { api, label, unit }]) => ({
    gpu,
    label,
    metric,
    node,
    unit,
    value: toNumber(values[api])
  }));
}

function average(
  gpus: TirTrainingClusterApiGpuValues[]
): TirTrainingClusterApiGpuValues {
  return Object.fromEntries(
    Object.values(GPU_METRICS).map(({ api }) => {
      const values = gpus
        .map((gpu) => toNumber(gpu[api]))
        .filter((value) => value !== null);
      return [
        api,
        values.length === 0
          ? null
          : (
              values.reduce((total, value) => total + value, 0) / values.length
            ).toFixed(2)
      ];
    })
  );
}

function toNumber(value: string | null | undefined): number | null {
  const parsed = Number.parseFloat(value ?? '');
  return Number.isFinite(parsed) ? parsed : null;
}

// ---- nodes ----

function readNodeNames(names: string[] = []): string[] {
  return names.map((name) =>
    normalizeRequiredString(name, 'Node name', '--node-name')
  );
}

// Every node unless some are named. The API drops a name it does not know
// without a word, so the names are checked here.
function pickNodes<T>(
  nodes: [string, T][],
  wanted: string[],
  id: number
): [string, T][] {
  const known = nodes.map(([name]) => name);
  const unknown = wanted.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw usageError(
      `Training cluster ${id} has no node ${unknown.join(', ')}.`,
      known.length === 0
        ? 'It reports no nodes; leave --node-name out.'
        : `Run ${tcCommand(`node list ${id}`)}.`
    );
  }
  return wanted.length === 0
    ? nodes
    : nodes.filter(([name]) => wanted.includes(name));
}
