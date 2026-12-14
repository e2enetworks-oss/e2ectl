// Metrics and logs: the backend's shapes turned into the shared series and
// line items. Nothing here calls the API.
import type {
  TirLoadBalancerApiMetricSummary,
  TirLoadBalancerApiSeries,
  TirLoadBalancerLogItem,
  TirLoadBalancerMetricItem,
  TirLoadBalancerMetricPoint
} from './types.js';

// The windows this backend accepts.
export const METRIC_INTERVALS = ['5m', '15m', '30m', '1h', '3h', '6h', '12h'];

// The web load balancer metrics and their units, in the console's order.
export const METRIC_UNITS: Record<string, string> = {
  request_count: 'req/s',
  rate_limited: 'req/s',
  active_connections: 'conns',
  connection_rate: 'conns/s',
  throughput_in: 'B/s',
  throughput_out: 'B/s',
  latency_p90: 'ms',
  avg_response_time: 'ms',
  error_rate: '%',
  success_rate: '%',
  throttle_rate: '%',
  cpu_utilization: '%',
  healthy_backends: 'hosts'
};

export const METRIC_KEYS = Object.keys(METRIC_UNITS);

// The metrics an L4/network load balancer reports; the rest are HTTP-only.
export const L4_METRIC_KEYS = [
  'active_connections',
  'connection_rate',
  'throughput_in',
  'throughput_out',
  'cpu_utilization',
  'healthy_backends'
] as const;

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// A clock a little ahead of ours still counts as today.
const FUTURE_SLACK_MS = 5 * 60 * 1000;
const LABEL = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)$/i;

export function toMetricItems(
  summary: Record<string, TirLoadBalancerApiMetricSummary>
): TirLoadBalancerMetricItem[] {
  return Object.entries(summary).map(([key, metric]) => ({
    description: metric.description ?? null,
    key,
    name: metric.metric_name ?? null,
    unit: metric.unit ?? METRIC_UNITS[key] ?? null,
    value: toNumber(metric.current_value)
  }));
}

// One series. The backend gives IST wall-clock labels with no date, so each
// time is rebuilt from its label and the request time: the last point is
// today (or yesterday when it is still ahead of now), and walking back the
// date rolls over whenever a label is later than the one after it.
export function toSeriesPoints(
  series: TirLoadBalancerApiSeries,
  requestedAt: Date
): TirLoadBalancerMetricPoint[] {
  const labels = series.time_series ?? [];
  const values = series.value_series ?? [];
  const nowIst = requestedAt.getTime() + IST_OFFSET_MS;
  const today = Math.floor(nowIst / DAY_MS) * DAY_MS;
  const times: (string | null)[] = new Array<string | null>(labels.length);
  let day = 0;
  let next: number | undefined;
  for (let index = labels.length - 1; index >= 0; index -= 1) {
    const offset = parseLabel(labels[index] ?? '');
    if (offset === null) {
      times[index] = null;
      continue;
    }
    if (next === undefined) {
      if (today + offset > nowIst + FUTURE_SLACK_MS) {
        day = -1;
      }
    } else if (offset > next) {
      day -= 1;
    }
    next = offset;
    const utc = today + day * DAY_MS + offset - IST_OFFSET_MS;
    times[index] = new Date(utc).toISOString().replace('.000Z', 'Z');
  }
  return labels.map((label, index) => ({
    label,
    time: times[index] ?? null,
    value: toNumber(values[index])
  }));
}

// Milliseconds since midnight for "05:30:15PM" or "05:30PM", else null.
function parseLabel(label: string): number | null {
  const match = LABEL.exec(label.trim());
  if (match === null) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] ?? '0');
  if (hour < 1 || hour > 12 || minute > 59 || second > 59) {
    return null;
  }
  const pm = (match[4] ?? '').toUpperCase() === 'PM';
  const hour24 = (hour % 12) + (pm ? 12 : 0);
  return ((hour24 * 60 + minute) * 60 + second) * 1000;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const DEFAULT_POD = 'load-balancer';

// The log reply arrives as text, a list of lines, a {logs: [...]} envelope,
// a list of pod objects, or a {pod: text} map; each becomes pod items.
export function toLogItems(payload: unknown): TirLoadBalancerLogItem[] {
  if (payload === null || payload === undefined) {
    return [];
  }
  if (typeof payload === 'string') {
    return onePod(payload, DEFAULT_POD);
  }
  if (Array.isArray(payload)) {
    if (payload.every((entry) => typeof entry === 'string')) {
      return onePod(payload, DEFAULT_POD);
    }
    return payload.map((entry: unknown, index) => podItem(entry, index));
  }
  if (typeof payload !== 'object') {
    return [];
  }
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.logs)) {
    return toLogItems(record.logs);
  }
  if (typeof record.logs === 'string') {
    return onePod(
      record.logs,
      typeof record.pod === 'string' ? record.pod : DEFAULT_POD
    );
  }
  return Object.entries(record)
    .filter(([, value]) => typeof value === 'string')
    .map(([pod, value]) => ({ lines: toLines(value), pod }));
}

// One pod's text; an empty reply is no items, so the output says so.
function onePod(value: unknown, pod: string): TirLoadBalancerLogItem[] {
  const lines = toLines(value);
  return lines.length === 0 ? [] : [{ lines, pod }];
}

function podItem(entry: unknown, index: number): TirLoadBalancerLogItem {
  const record =
    typeof entry === 'object' && entry !== null
      ? (entry as Record<string, unknown>)
      : {};
  const pod = [record.pod, record.pod_name, record.name].find(
    (value): value is string => typeof value === 'string' && value !== ''
  );
  const container = [record.container, record.container_name].find(
    (value): value is string => typeof value === 'string' && value !== ''
  );
  return {
    ...(container === undefined ? {} : { container }),
    lines: toLines(record.logs ?? record.log),
    pod: pod ?? `pod-${index + 1}`
  };
}

function toLines(value: unknown): string[] {
  const text = Array.isArray(value)
    ? value.filter((line): line is string => typeof line === 'string')
    : typeof value === 'string'
      ? value.split(/\r?\n/)
      : [];
  const lines = text.flatMap((line) => line.split(/\r?\n/));
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

// Keeps the lines that contain the text, ignoring case, like the console's
// filter box. Pods left with no lines are dropped.
export function filterLogItems(
  items: TirLoadBalancerLogItem[],
  filter: string | undefined
): TirLoadBalancerLogItem[] {
  const needle = filter?.trim().toLowerCase() ?? '';
  if (needle === '') {
    return items;
  }
  return items
    .map((item) => ({
      ...item,
      lines: item.lines.filter((line) => line.toLowerCase().includes(needle))
    }))
    .filter((item) => item.lines.length > 0);
}
