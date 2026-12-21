import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeListFilter,
  normalizeMinimumInteger,
  normalizePositiveId
} from '../../core/normalize.js';
import { formatTirCommand } from '../api.js';
import type { TirPlanItem } from '../plan/index.js';
import type {
  TirEndpointAutoscaleUpdateOptions,
  TirEndpointFramework,
  TirEndpointFrameworkApi,
  TirEndpointFrameworkVersion,
  TirEndpointFrameworkVersionApi
} from './types.js';

// Framework mode only. Frameworks that need inputs the CLI does not take
// (riva, vllm_pd, nemo_rag, ...) are refused before any call.
export const CREATE_FRAMEWORKS = new Set([
  'custom',
  'pytorch',
  'sglang',
  'tensorrt',
  'triton',
  'vllm'
]);

export const ENDPOINT_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ENDPOINT_NAME_MAX_LENGTH = 50;

const INFERENCE_BASE_BY_LOCATION: Record<string, string> = {
  chennai: 'https://in-south1-infer.e2enetworks.net',
  chennai3: 'https://in-chn3-infer.e2enetworks.net',
  delhi: 'https://infer.e2enetworks.net'
};

// The endpoint's public URL is built from the location, not returned by the
// API. A private-cluster endpoint has none; an unknown location is a warning.
export function buildEndpointUrl(
  location: string | undefined,
  projectId: string | undefined,
  id: number
): { url: string | null; warning?: string } {
  if (projectId === undefined || projectId === '') {
    return { url: null };
  }
  const base =
    location === undefined
      ? undefined
      : INFERENCE_BASE_BY_LOCATION[location.trim().toLowerCase()];
  if (base === undefined) {
    return {
      url: null,
      warning: `No model endpoint URL is known for location ${location ?? '(none)'}; use --json to read the other fields.`
    };
  }
  return { url: `${base}/project/p-${projectId}/endpoint/is-${id}` };
}

// The API's stored status strings that differ from their normalized form.
const RAW_STATUS_BY_NORMALIZED: Record<string, string> = {
  done: 'Done',
  partially_available: 'partially available',
  scaling_down: 'scaling down',
  scaling_up: 'scaling up'
};

export function toRawStatus(status: string): string {
  return RAW_STATUS_BY_NORMALIZED[status] ?? status;
}

const RUNNING_STATUSES = new Set([
  'partially_available',
  'ready',
  'running',
  'scaling_down',
  'scaling_up'
]);

// A start is a no-op only from a running state.
export function isRunningStatus(status: string | null): boolean {
  return status !== null && RUNNING_STATUSES.has(status);
}

export function isCpuOrGpuSeries(series: string): boolean {
  return /^(cpu|gpu)/i.test(series);
}

export function filterInferencePlans(items: TirPlanItem[]): TirPlanItem[] {
  return items.filter((plan) => isCpuOrGpuSeries(plan.series));
}

export function assertCreatableFramework(name: string): void {
  if (!CREATE_FRAMEWORKS.has(name)) {
    throw usage(
      `tir endpoint create cannot deploy the ${name} framework.`,
      'Deploy it from the console, or pick vllm, sglang, custom, tensorrt, pytorch or triton.'
    );
  }
}

// The frameworks and versions the console offers.
export function toVisibleFrameworks(
  rows: TirEndpointFrameworkApi[]
): TirEndpointFramework[] {
  return rows
    .filter((framework) => framework.is_internal !== true)
    .map((framework) => ({
      creatable: CREATE_FRAMEWORKS.has(framework.name),
      description: framework.description ?? null,
      display_name: framework.display_name ?? framework.name,
      name: framework.name,
      versions: (framework.versions ?? [])
        .filter(
          (version) =>
            version.is_internal !== true && version.is_active !== false
        )
        .map(toVisibleVersion)
    }));
}

function toVisibleVersion(
  version: TirEndpointFrameworkVersionApi
): TirEndpointFrameworkVersion {
  return {
    auto_scale_metrics: (version.auto_scale_metrics ?? []).map(
      (metric) => metric.metric_key
    ),
    cpu_image_url: version.cpu_image_url ?? null,
    default_commands:
      version.default_commands?.default === undefined ||
      version.default_commands.default === null
        ? null
        : { default: version.default_commands.default },
    engine_args: version.engine_args ?? {},
    gpu_image_url: version.gpu_image_url ?? null,
    id: version.id,
    is_managed_args: version.is_managed_args === true,
    version: version.version ?? null
  };
}

export function findFrameworkVersion(
  frameworks: TirEndpointFramework[],
  frameworkName: string,
  versionId: number
): { framework: TirEndpointFramework; version: TirEndpointFrameworkVersion } {
  const framework = frameworks.find(
    (candidate) => candidate.name === frameworkName
  );
  if (framework === undefined) {
    throw usage(
      `TIR does not offer the ${frameworkName} framework.`,
      `Run \`${formatTirCommand('endpoint framework list')}\` to see the visible frameworks.`
    );
  }
  const version = framework.versions.find(
    (candidate) => candidate.id === versionId
  );
  if (version === undefined) {
    throw usage(
      `Framework ${frameworkName} has no visible version ${versionId}.`,
      `Run \`${formatTirCommand(`endpoint framework list --json`)}\` to see its versions.`
    );
  }
  return { framework, version };
}

export const METRIC_INTERVALS = ['5m', '15m', '30m', '1h', '1d', '7d'] as const;

// The console's concurrency choices for async workers.
export const ASYNC_WORKER_CHOICES = [
  '1',
  '2',
  '4',
  '8',
  '16',
  '32',
  '64'
] as const;

export const ASYNC_INTERVALS = ['1h', '1d', '7d', '30d'] as const;

export const ASYNC_DATE_FILTERS: Record<string, string> = {
  '1d': 'last_24_hours',
  '1h': 'last_hour',
  '7d': 'last_7_days',
  '30d': 'custom'
};

// A custom metric must be one the framework version publishes. Only the custom
// framework takes free text.
export function assertCustomMetric(
  framework: string,
  customMetric: string | undefined,
  allowed: string[]
): void {
  if (
    customMetric === undefined ||
    framework === 'custom' ||
    allowed.includes(customMetric)
  ) {
    return;
  }
  throw usage(
    `${framework} does not publish the custom metric "${customMetric}".`,
    allowed.length === 0
      ? 'This framework version has no custom metrics; use --metric concurrency or request-rate.'
      : `Pass one of: ${allowed.join(', ')}.`
  );
}

export function usage(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

export function readFilter(values: string[] | undefined): string[] | undefined {
  return values === undefined || values.length === 0
    ? undefined
    : normalizeListFilter(values);
}

export function assertEndpointId(value: string): number {
  return normalizePositiveId(value, 'Model endpoint ID', '<endpointId>');
}

export function readAutoscaleMetric(
  options: TirEndpointAutoscaleUpdateOptions,
  min: number
): { customMetric?: string; metric: string } {
  const metric = options.metric;
  if (metric === undefined) {
    throw usage(
      'Autoscaling needs --metric.',
      'Pass concurrency, request-rate or custom.'
    );
  }
  if (
    metric !== 'concurrency' &&
    metric !== 'request-rate' &&
    metric !== 'custom'
  ) {
    throw usage(
      '--metric is concurrency, request-rate or custom.',
      'Pass one of them.'
    );
  }
  if (metric === 'custom') {
    if (options.customMetric === undefined) {
      throw usage(
        '--metric custom needs --custom-metric.',
        'Pass the custom metric name.'
      );
    }
    if (min === 0) {
      throw usage(
        'A custom metric cannot scale to zero workers.',
        'Pass --min-workers 1 or more.'
      );
    }
    return { customMetric: options.customMetric, metric: 'custom' };
  }
  if (options.customMetric !== undefined) {
    throw usage('--custom-metric is only for --metric custom.', 'Drop it.');
  }
  return { metric: metric === 'request-rate' ? 'requestRate' : metric };
}

export function readTarget(value: string | undefined): number {
  if (value === undefined) {
    throw usage(
      'Autoscaling needs --threshold.',
      'Pass the average metric value.'
    );
  }
  const target = normalizeMinimumInteger(value, 'Threshold', '--threshold', 1);
  if (target > 100_000) {
    throw usage('--threshold can be at most 100000.', 'Pass a lower value.');
  }
  return target;
}

export function assertInterval(value: string): string {
  if (!(METRIC_INTERVALS as readonly string[]).includes(value)) {
    throw usage(
      `--interval ${value} is not supported.`,
      `Use one of ${METRIC_INTERVALS.join(', ')}.`
    );
  }
  return value;
}

export function assertWorkerName(
  replica: string | undefined,
  id: number
): void {
  if (replica === undefined || replica === 'all') {
    return;
  }
  if (!replica.startsWith(`is-${id}-`)) {
    throw usage(
      `--worker-name ${replica} does not belong to endpoint ${id}.`,
      `Pass --worker-name is-${id}-... or leave it out for all workers.`
    );
  }
}

// The console's route rule: no leading slash and no spaces.
const ROUTE_PATTERN = /^[\w\-:]+(?:\/[\w\-:]+)*\/?$/u;

export function parseRoute(value: string): string {
  const route = value.trim();
  if (!ROUTE_PATTERN.test(route)) {
    throw usage(
      `--queue ${value} is not a valid route.`,
      'Pass a route without a leading slash or spaces, such as api/v1/completion.'
    );
  }
  return route;
}

export function normalizeWorkers(value: string): number {
  if (!(ASYNC_WORKER_CHOICES as readonly string[]).includes(value)) {
    throw usage(
      `--concurrent-workers ${value} is not offered.`,
      `Use one of ${ASYNC_WORKER_CHOICES.join(', ')}.`
    );
  }
  return Number(value);
}

export function readBoolean(value: string): boolean {
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  throw usage('--enabled is true or false.', 'Pass true or false.');
}
