/* eslint-disable complexity */
import { toTirStatus } from '../api.js';
import type {
  TirDatabaseAllowlistEntry,
  TirDatabaseApiAlertAttachment,
  TirDatabaseApiAllowlistEntry,
  TirDatabaseApiConnectTarget,
  TirDatabaseApiEngineVersion,
  TirDatabaseApiEvent,
  TirDatabaseApiExtension,
  TirDatabaseApiItem,
  TirDatabaseApiMetric,
  TirDatabaseApiMetrics,
  TirDatabaseApiNode,
  TirDatabaseApiSchedule,
  TirDatabaseApiSnapshot,
  TirDatabaseApiUser,
  TirDatabaseAlert,
  TirDatabaseConnectItem,
  TirDatabaseEngineVersionItem,
  TirDatabaseEvent,
  TirDatabaseExtensionItem,
  TirDatabaseItem,
  TirDatabaseMetricPoint,
  TirDatabaseMetricSeries,
  TirDatabaseMetricSummary,
  TirDatabaseNode,
  TirDatabasePlan,
  TirDatabaseProvisioning,
  TirDatabaseSchedule,
  TirDatabaseSnapshot,
  TirDatabaseUserItem,
  TirDatabaseVpc
} from './types.js';

const RESERVED_PLATFORM_USERS = new Set([
  'e2eadmin',
  'postgres',
  'replicator',
  'e2emanaged'
]);

export function isReservedPlatformUser(user: string | null): boolean {
  return user !== null && RESERVED_PLATFORM_USERS.has(user);
}

export function toDatabaseItem(api: TirDatabaseApiItem): TirDatabaseItem {
  const ipAllowlist = normalizeAllowlist(api.ip_allowlist ?? []);

  return {
    cpu: parseCpu(api.cpu),
    created_at: api.created_at ?? null,
    disk_size_gb: api.disk_size ?? null,
    endpoint: api.endpoint_url ?? null,
    engine: api.engine,
    engine_version: api.engine_version,
    id: api.id,
    ip_allowlist: ipAllowlist,
    location: api.location ?? null,
    memory_gb: parseMemoryGb(api.memory),
    name: api.name,
    parameter_group_id: api.parameter_group_id ?? null,
    plan: toPlan(api),
    public_endpoint_enabled: ipAllowlist.length > 0,
    read_only_endpoint: api.ro_endpoint_url ?? null,
    replicas: api.replicas ?? null,
    status: toTirStatus(api.status),
    updated_at: api.updated_at ?? null,
    vpc: toVpc(api),
    vpc_id: api.vpc_id ?? null,
    vpc_private_ip: api.vpc_private_ip ?? null
  };
}

export function toProvisioning(api: {
  can_retry?: boolean;
  current_step?: string | null;
  message?: string | null;
  percent?: number | null;
  started_at?: string | null;
  status?: string | null;
  steps?: {
    completed_at?: string | null;
    duration_seconds?: number | null;
    key: string;
    label?: string | null;
    started_at?: string | null;
    status: string;
  }[];
}): TirDatabaseProvisioning {
  return {
    can_retry: api.can_retry === true,
    current_step: api.current_step ?? null,
    message: api.message ?? null,
    percent: api.percent ?? null,
    started_at: api.started_at ?? null,
    status:
      api.status === null || api.status === undefined
        ? null
        : toTirStatus(api.status),
    steps: (api.steps ?? []).map((step) => ({
      completed_at: step.completed_at ?? null,
      duration_seconds: step.duration_seconds ?? null,
      key: step.key,
      label: step.label ?? step.key,
      started_at: step.started_at ?? null,
      status: step.status
    }))
  };
}

export function toSnapshotItem(
  api: TirDatabaseApiSnapshot
): TirDatabaseSnapshot {
  return {
    created_at: api.created_at ?? null,
    id: api.id,
    name: api.name,
    size_bytes: typeof api.size === 'number' ? api.size : null,
    status: toTirStatus(api.status),
    type: api.backup_type === 'scheduled' ? 'scheduled' : 'manual'
  };
}

export function toScheduleItem(
  api: TirDatabaseApiSchedule
): TirDatabaseSchedule {
  return {
    cron_expression: api.cron_expression ?? null,
    day_of_week: api.day_of_week ?? null,
    enabled: api.enabled === true,
    frequency: api.frequency ?? null,
    next_run_at: api.next_run_at ?? null,
    retention_count: api.retention_count ?? null,
    start_time: api.start_time ?? null,
    timezone: 'IST'
  };
}

export function toNodeItem(api: TirDatabaseApiNode): TirDatabaseNode {
  return {
    connections: nullableNumber(api.connections),
    cpu_percent: nullableNumber(api.cpu_percent),
    memory_percent: nullableNumber(api.memory_percent),
    name: api.name ?? '',
    replication_lag_ms: nullableNumber(api.replication_lag_ms),
    role: api.role ?? null,
    status:
      api.status === null || api.status === undefined
        ? null
        : toTirStatus(api.status),
    vpc_ip: api.vpc_ip ?? null
  };
}

export function toEventItem(api: TirDatabaseApiEvent): TirDatabaseEvent {
  return {
    actor:
      api.actor_email === null || api.actor_email === undefined
        ? 'automatic'
        : 'user',
    category: api.category ?? null,
    created_at: api.created_at ?? null,
    description: api.description ?? null,
    event_type: api.event_type ?? null,
    id: api.id,
    metadata: api.metadata ?? null,
    title: api.title ?? null
  };
}

export function toAlertItem(
  api: TirDatabaseApiAlertAttachment
): TirDatabaseAlert {
  const alert = api.alert ?? null;
  return {
    alert: {
      evaluate_for: alert?.evaluate_for ?? null,
      id: alert?.id ?? 0,
      metric_type: alert?.metric_type ?? null,
      name: alert?.name ?? '',
      operator: alert?.operator ?? null,
      severity: alert?.severity ?? null,
      threshold_value: alert?.threshold_value ?? null
    },
    created_at: api.created_at ?? null,
    firing_since: api.firing_since ?? null,
    id: api.id,
    is_firing: api.is_firing === true
  };
}

export function toConnectItem(
  target: TirDatabaseApiConnectTarget | null | undefined,
  purpose: 'application' | 'reporting',
  item: TirDatabaseItem
): { item: TirDatabaseConnectItem; warning?: string } {
  const user = target?.user?.trim() ?? '';
  const reserved = isReservedPlatformUser(user === '' ? null : user);
  const host = target?.host?.trim() ?? '';
  const database = target?.database?.trim() ?? '';
  const port = parsePort(target?.port);
  const sslRequired = target?.ssl_required !== false;
  const displayUser = reserved || user === '' ? null : user;

  return {
    item: {
      database,
      host,
      port,
      purpose,
      ssl_required: sslRequired,
      url: buildConnectionUrl(
        displayUser ?? '<user>',
        host,
        port,
        database,
        sslRequired
      ),
      user: displayUser,
      vpc_private_ip: item.vpc_private_ip
    },
    ...(reserved
      ? {
          warning: `This database was restored from a snapshot; sign in with the source database's logins (\`e2ectl tir database user list ${item.id}\`).`
        }
      : {})
  };
}

export function toMetricSummaries(
  metrics: TirDatabaseApiMetrics
): TirDatabaseMetricSummary[] {
  return Object.entries(metrics.metrics ?? {}).map(([key, metric]) => ({
    avg: nullableNumber(metric.stats?.avg),
    current: nullableNumber(metric.stats?.current),
    label: metric.meta?.label ?? key,
    metric: key,
    min: nullableNumber(metric.stats?.min),
    peak: nullableNumber(metric.stats?.peak),
    unit: metric.meta?.unit ?? null
  }));
}

export function toMetricSeries(metric: TirDatabaseApiMetric | undefined): {
  points: TirDatabaseMetricPoint[];
  unit: string | null;
} {
  const points = (metric?.series ?? []).map(([timestamp, value]) => ({
    label: labelForTimestamp(timestamp),
    time: toIsoTimestamp(timestamp),
    value: nullableNumber(value)
  }));

  return { points, unit: metric?.meta?.unit ?? null };
}

// Bundles one metric into the shared metric-get shape.
export function toMetricSeriesItems(
  metrics: TirDatabaseApiMetrics,
  metricKey: string,
  node: string | null
): { items: TirDatabaseMetricSeries[]; unit: string | null } {
  const metric = metrics.metrics?.[metricKey];
  const { points, unit } = toMetricSeries(metric);
  return { items: [{ node, points }], unit };
}

export function toEngineVersionItem(
  api: TirDatabaseApiEngineVersion
): TirDatabaseEngineVersionItem {
  return {
    engine: api.engine,
    is_default: api.is_default === true,
    version: api.version
  };
}

export function toExtensionItem(
  api: TirDatabaseApiExtension
): TirDatabaseExtensionItem {
  return {
    default: api.is_default === true,
    description: api.description ?? '',
    name: api.name,
    requires_restart: api.requires_restart === true
  };
}

// The platform's own roles, never offered to connect as or reset; the
// console hides the same set, and roles that cannot log in. e2eadmin is the
// customer's admin login.
const PLATFORM_ROLES = new Set(['postgres', 'replicator', 'e2emanaged']);

export function toUserItem(
  api: TirDatabaseApiUser
): TirDatabaseUserItem | null {
  const username = api.username ?? api.rolname ?? api.name ?? '';
  const trimmed = username.trim();
  if (
    trimmed === '' ||
    api.rolcanlogin === false ||
    trimmed.startsWith('pg_') ||
    PLATFORM_ROLES.has(trimmed)
  ) {
    return null;
  }
  return { username: trimmed };
}

export function normalizeAllowlist(
  entries: readonly (string | TirDatabaseApiAllowlistEntry)[]
): TirDatabaseAllowlistEntry[] {
  return entries.map((entry) =>
    typeof entry === 'string'
      ? { cidr: entry, label: '' }
      : { cidr: entry.cidr, label: entry.label ?? '' }
  );
}

function toPlan(api: TirDatabaseApiItem): TirDatabasePlan | null {
  const specs = api.sku_details?.specs;
  const plan = api.sku_details?.plan;
  const name = specs?.name?.trim() ?? '';
  const priceId = plan?.sku_item_price_id;
  if (name === '' || typeof priceId !== 'number') {
    return null;
  }
  return {
    currency: plan?.currency ?? null,
    name,
    sku_item_price_id: priceId,
    unit_price: nullableNumber(plan?.unit_price)
  };
}

function toVpc(api: TirDatabaseApiItem): TirDatabaseVpc | null {
  const vpc = api.vpc;
  if (vpc === null || vpc === undefined) {
    return null;
  }
  return {
    name: vpc.vpc_name ?? '',
    private_ip: vpc.ip_address ?? null,
    status:
      vpc.status === null || vpc.status === undefined
        ? ''
        : toTirStatus(vpc.status),
    subnet: vpc.subnet_name ?? ''
  };
}

function parseCpu(value: string | number | null | undefined): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const trimmed = value?.trim() ?? '';
  return /^\d+$/u.test(trimmed) ? Number(trimmed) : null;
}

function parseMemoryGb(value: string | null | undefined): number | null {
  const trimmed = value?.trim() ?? '';
  const match = /^(\d+(?:\.\d+)?)\s*(?:Gi|G|GB|Mi|M)?$/iu.exec(trimmed);
  if (match === null) {
    return null;
  }
  const amount = Number(match[1]);
  // "4Gi"/"4G" are GB here; Mi is converted up.
  if (/mi$/iu.test(trimmed)) {
    return Math.round((amount / 1024) * 100) / 100;
  }
  return Number.isFinite(amount) ? amount : null;
}

function parsePort(value: number | string | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  const parsed = Number(String(value ?? '').trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 5432;
}

function buildConnectionUrl(
  user: string,
  host: string,
  port: number,
  database: string,
  sslRequired: boolean
): string {
  const query = sslRequired ? '?sslmode=require' : '';
  return `postgresql://${user}:<password>@${host}:${port}/${database}${query}`;
}

function nullableNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function toIsoTimestamp(timestamp: number): string | null {
  if (!Number.isFinite(timestamp)) {
    return null;
  }
  return new Date(timestamp * 1000).toISOString();
}

function labelForTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp)) {
    return '';
  }
  // Keep it short and stable: minutes past the hour in IST is too clever, so
  // use the UTC HH:MM the shared shape's example uses.
  return new Date(timestamp * 1000).toISOString().slice(11, 16);
}
