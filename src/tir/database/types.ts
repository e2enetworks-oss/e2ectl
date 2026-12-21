// API request and response shapes for TIR managed PostgreSQL databases.
import type { TirPlanItem } from '../plan/index.js';

export interface TirDatabaseApiPlanPrice {
  currency?: string | null;
  sku_item_price_id?: number | null;
  unit_price?: number | null;
}

export interface TirDatabaseApiSkuDetails {
  plan?: TirDatabaseApiPlanPrice | null;
  specs?: {
    cpu?: string | number | null;
    memory?: string | null;
    name?: string | null;
  } | null;
}

export interface TirDatabaseApiVpc {
  id?: number;
  ip_address?: string | null;
  subnet_name?: string | null;
  status?: string | null;
  vpc_name?: string | null;
}

export interface TirDatabaseApiAllowlistEntry {
  cidr: string;
  label?: string | null;
}

export interface TirDatabaseApiItem {
  cpu?: string | number | null;
  created_at?: string | null;
  created_by?: unknown;
  disk_size?: number | null;
  endpoint_url?: string | null;
  engine: string;
  engine_version: string;
  extensions?: string[] | null;
  id: number;
  ip_allowlist?: (string | TirDatabaseApiAllowlistEntry)[] | null;
  ip_enabled?: boolean | null;
  location?: string | null;
  memory?: string | null;
  name: string;
  parameter_group_id?: number | null;
  replicas?: number | null;
  ro_endpoint_url?: string | null;
  sku_details?: TirDatabaseApiSkuDetails | null;
  status: string;
  updated_at?: string | null;
  vpc?: TirDatabaseApiVpc | null;
  vpc_id?: number | null;
  vpc_private_ip?: string | null;
}

export interface TirDatabaseApiProvisioningStep {
  completed_at?: string | null;
  duration_seconds?: number | null;
  key: string;
  label?: string | null;
  started_at?: string | null;
  status: string;
}

export interface TirDatabaseApiProvisioning {
  can_retry?: boolean;
  current_step?: string | null;
  message?: string | null;
  percent?: number | null;
  started_at?: string | null;
  status?: string | null;
  steps?: TirDatabaseApiProvisioningStep[];
}

export interface TirDatabaseApiConfiguration {
  extensions?:
    | string[]
    | {
        data?: { extensions?: string[] | null } | null;
      }
    | null;
}

export interface TirDatabaseApiSnapshot {
  backup_type?: string | null;
  created_at?: string | null;
  id: number;
  name: string;
  status: string;
  size?: number | null;
}

export interface TirDatabaseApiSchedule {
  cron_expression?: string | null;
  day_of_week?: number | null;
  enabled?: boolean;
  frequency?: string | null;
  next_run_at?: string | null;
  retention_count?: number | null;
  start_time?: string | null;
}

export interface TirDatabaseApiNode {
  connections?: number | null;
  cpu_percent?: number | null;
  memory_percent?: number | null;
  name?: string | null;
  replication_lag_ms?: number | null;
  role?: string | null;
  status?: string | null;
  vpc_ip?: string | null;
}

export interface TirDatabaseApiMetricMeta {
  description?: string | null;
  label?: string | null;
  unit?: string | null;
}

export interface TirDatabaseApiMetricStats {
  avg?: number | null;
  current?: number | null;
  min?: number | null;
  peak?: number | null;
}

export interface TirDatabaseApiMetric {
  meta?: TirDatabaseApiMetricMeta | null;
  series?: [number, number][] | null;
  stats?: TirDatabaseApiMetricStats | null;
}

export interface TirDatabaseApiMetrics {
  metrics?: Record<string, TirDatabaseApiMetric> | null;
}

export interface TirDatabaseApiEvent {
  actor_email?: string | null;
  category?: string | null;
  created_at?: string | null;
  description?: string | null;
  event_type?: string | null;
  id: number;
  metadata?: unknown;
  title?: string | null;
}

export interface TirDatabaseApiEvents {
  events?: TirDatabaseApiEvent[];
  page?: number;
  per_page?: number;
  total?: number;
}

export interface TirDatabaseApiAlertAttachment {
  alert?: {
    evaluate_for?: number | null;
    id: number;
    metric_type?: string | null;
    name?: string | null;
    operator?: string | null;
    severity?: string | null;
    threshold_value?: number | null;
  } | null;
  created_at?: string | null;
  id: number;
  is_firing?: boolean | null;
  firing_since?: string | null;
}

export interface TirDatabaseApiConnectTarget {
  connection_strings?: { url?: string | null } | null;
  database?: string | null;
  host?: string | null;
  port?: number | string | null;
  purpose?: string | null;
  ssl_required?: boolean | null;
  user?: string | null;
}

export interface TirDatabaseApiConnect {
  connection?: {
    application?: TirDatabaseApiConnectTarget | null;
    reporting?: TirDatabaseApiConnectTarget | null;
  } | null;
}

export interface TirDatabaseApiUser {
  name?: string | null;
  rolcanlogin?: boolean | null;
  rolname?: string | null;
  username?: string | null;
}

export interface TirDatabaseApiExtension {
  description?: string | null;
  is_default?: boolean | null;
  name: string;
  requires_restart?: boolean | null;
}

export interface TirDatabaseApiEngineVersion {
  engine: string;
  is_default?: boolean | null;
  status?: string | null;
  version: string;
}

export interface TirDatabaseApiWriteResult {
  message?: string | null;
  status?: string | null;
}

// Normalised, customer-facing shapes.

export interface TirDatabasePlan {
  currency: string | null;
  name: string;
  sku_item_price_id: number;
  unit_price: number | null;
}

export interface TirDatabaseAllowlistEntry {
  cidr: string;
  label: string;
}

export interface TirDatabaseVpc {
  name: string;
  private_ip: string | null;
  status: string;
  subnet: string;
}

export interface TirDatabaseItem {
  cpu: number | null;
  created_at: string | null;
  disk_size_gb: number | null;
  endpoint: string | null;
  engine: string;
  engine_version: string;
  // Sorted keys, overrides only; present on get, absent on list.
  extensions?: string[];
  id: number;
  ip_allowlist: TirDatabaseAllowlistEntry[];
  location: string | null;
  memory_gb: number | null;
  name: string;
  parameter_group_id: number | null;
  plan: TirDatabasePlan | null;
  provisioning?: TirDatabaseProvisioning;
  public_endpoint_enabled: boolean;
  read_only_endpoint: string | null;
  replicas: number | null;
  status: string;
  updated_at: string | null;
  vpc: TirDatabaseVpc | null;
  vpc_id: number | null;
  vpc_private_ip: string | null;
}

export interface TirDatabaseProvisioningStep {
  completed_at: string | null;
  duration_seconds: number | null;
  key: string;
  label: string;
  started_at: string | null;
  status: string;
}

export interface TirDatabaseProvisioning {
  can_retry: boolean;
  current_step: string | null;
  message: string | null;
  percent: number | null;
  started_at: string | null;
  status: string | null;
  steps: TirDatabaseProvisioningStep[];
}

export interface TirDatabaseSnapshot {
  created_at: string | null;
  id: number;
  name: string;
  size_bytes: number | null;
  status: string;
  type: 'manual' | 'scheduled';
}

export interface TirDatabaseSchedule {
  cron_expression: string | null;
  day_of_week: number | null;
  enabled: boolean;
  frequency: string | null;
  next_run_at: string | null;
  retention_count: number | null;
  start_time: string | null;
  timezone: 'IST';
}

export interface TirDatabaseNode {
  connections: number | null;
  cpu_percent: number | null;
  memory_percent: number | null;
  name: string;
  replication_lag_ms: number | null;
  role: string | null;
  status: string | null;
  vpc_ip: string | null;
}

export interface TirDatabaseMetricSummary {
  avg: number | null;
  current: number | null;
  label: string;
  metric: string;
  min: number | null;
  peak: number | null;
  unit: string | null;
}

export interface TirDatabaseMetricPoint {
  label: string;
  time: string | null;
  value: number | null;
}

export interface TirDatabaseMetricSeries {
  node: string | null;
  points: TirDatabaseMetricPoint[];
}

export interface TirDatabaseEvent {
  actor: 'automatic' | 'user';
  category: string | null;
  created_at: string | null;
  description: string | null;
  event_type: string | null;
  id: number;
  metadata: unknown;
  title: string | null;
}

export interface TirDatabaseAlert {
  alert: {
    evaluate_for: number | null;
    id: number;
    metric_type: string | null;
    name: string;
    operator: string | null;
    severity: string | null;
    threshold_value: number | null;
  };
  created_at: string | null;
  firing_since: string | null;
  id: number;
  is_firing: boolean;
}

export interface TirDatabaseConnectItem {
  database: string;
  host: string;
  port: number;
  purpose: 'application' | 'reporting';
  ssl_required: boolean;
  url: string;
  user: string | null;
  vpc_private_ip: string | null;
}

export interface TirDatabaseEngineVersionItem {
  engine: string;
  is_default: boolean;
  version: string;
}

export interface TirDatabaseExtensionItem {
  default: boolean;
  description: string;
  name: string;
  requires_restart: boolean;
}

export interface TirDatabaseUserItem {
  username: string;
}

// Command options.

export interface TirDatabaseContextOptions {
  accountId?: string;
  location?: string;
  profile?: string;
  projectId?: string;
}

export interface TirDatabaseWaitOptions {
  wait?: boolean;
  waitTimeout?: string;
}

export interface TirDatabaseCreateOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  adminPasswordFile?: string;
  adminUsername?: string;
  cidr?: string[];
  dbVersion: string;
  disk?: string;
  engine?: string;
  extension?: string[];
  name: string;
  // Commander spells --no-default-extensions as `defaultExtensions: false`.
  defaultExtensions?: boolean;
  parameterGroupId?: string;
  planId: string;
  vpcId?: string;
}

export interface TirDatabaseListOptions extends TirDatabaseContextOptions {
  name?: string;
  status?: string[];
}

export interface TirDatabaseStateOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {}

export interface TirDatabaseResizeOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  disk: string;
}

export interface TirDatabaseDeleteOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  force?: boolean;
}

export interface TirDatabaseConnectOptions extends TirDatabaseContextOptions {
  purpose?: string;
}

export interface TirDatabaseReplicaAddOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  force?: boolean;
}

export interface TirDatabaseReplicaRemoveOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  force?: boolean;
  nodeName: string;
}

export interface TirDatabaseAllowlistUpdateOptions extends TirDatabaseContextOptions {
  cidr?: string[];
  force?: boolean;
}

export interface TirDatabaseParameterGroupAttachOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  force?: boolean;
  parameterGroupId: string;
  restart?: boolean;
}

export interface TirDatabaseParameterGroupDetachOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  force?: boolean;
  restart?: boolean;
}

export interface TirDatabaseExtensionAddOptions extends TirDatabaseContextOptions {
  extension?: string[];
}

export interface TirDatabaseVpcAttachOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  force?: boolean;
  subnetId?: string;
  vpcId: string;
}

export interface TirDatabaseVpcDetachOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  force?: boolean;
  vpcId: string;
}

export interface TirDatabaseSnapshotCreateOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  name: string;
}

export interface TirDatabaseSnapshotDeleteOptions extends TirDatabaseContextOptions {
  force?: boolean;
}

export interface TirDatabaseSnapshotRestoreOptions
  extends TirDatabaseContextOptions, TirDatabaseWaitOptions {
  name: string;
}

export interface TirDatabaseScheduleUpdateOptions extends TirDatabaseContextOptions {
  cron?: string;
  disable?: boolean;
  force?: boolean;
  retention?: string;
}

export interface TirDatabaseUserResetPasswordOptions extends TirDatabaseContextOptions {
  passwordFile?: string;
}

export interface TirDatabaseMetricOptions extends TirDatabaseContextOptions {
  interval?: string;
  nodeName?: string;
}

export interface TirDatabaseMetricGetOptions extends TirDatabaseMetricOptions {
  metric: string;
}

export interface TirDatabaseActivityOptions extends TirDatabaseContextOptions {
  limit?: string;
  source?: string;
}

export interface TirDatabaseAlertAttachOptions extends TirDatabaseContextOptions {
  alertId: string;
}

export interface TirDatabaseAlertDetachOptions extends TirDatabaseContextOptions {
  alertId: string;
  force?: boolean;
}

// Command result envelopes.

export interface TirDatabaseListCommandResult {
  action: 'list';
  items: TirDatabaseItem[];
}

export interface TirDatabaseGetCommandResult {
  action: 'get';
  item: TirDatabaseItem;
}

export interface TirDatabaseCreateCommandResult {
  action: 'create';
  items: TirDatabaseItem[];
  waited: boolean;
  warnings: string[];
}

export interface TirDatabaseStartCommandResult {
  action: 'start';
  changed: boolean;
  database_id: number;
  item: TirDatabaseItem;
  waited: boolean;
}

export interface TirDatabaseStopCommandResult {
  action: 'stop';
  changed: boolean;
  database_id: number;
  item: TirDatabaseItem;
  waited: boolean;
}

export interface TirDatabaseRestartCommandResult {
  action: 'restart';
  changed: boolean;
  database_id: number;
  item: TirDatabaseItem;
  waited: boolean;
}

export interface TirDatabaseResizeCommandResult {
  action: 'resize';
  changed: boolean;
  database_id: number;
  disk_size_gb: number;
  item: TirDatabaseItem;
  waited: boolean;
}

export interface TirDatabaseRelaunchCommandResult {
  action: 'relaunch';
  changed: true;
  database_id: number;
  item: TirDatabaseItem;
  waited: boolean;
}

export interface TirDatabaseDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  database_id: number;
  waited: boolean;
}

export interface TirDatabaseConnectCommandResult {
  action: 'connect';
  database_id: number;
  item: TirDatabaseConnectItem;
  warnings?: string[];
}

export interface TirDatabaseReplicaAddCommandResult {
  action: 'replica-add';
  // true when the question was declined; nothing was sent.
  cancelled?: boolean;
  changed: boolean;
  database_id: number;
  item: TirDatabaseItem;
  nodes: string[];
  replica_count_after: number | null;
  waited: boolean;
  warnings?: string[];
}

export interface TirDatabaseReplicaRemoveCommandResult {
  action: 'replica-remove';
  // true when the question was declined; nothing was sent.
  cancelled?: boolean;
  changed: boolean;
  database_id: number;
  item: TirDatabaseItem;
  replica: string;
  replica_count_after: number | null;
  waited: boolean;
}

export interface TirDatabaseAllowlistListCommandResult {
  action: 'allowlist-list';
  database_id: number;
  items: TirDatabaseAllowlistEntry[];
  public_endpoint_enabled: boolean;
}

export interface TirDatabaseAllowlistUpdateCommandResult {
  action: 'allowlist-update';
  // true when the question was declined; nothing was sent.
  cancelled?: boolean;
  changed: boolean;
  database_id: number;
  items: TirDatabaseAllowlistEntry[];
}

export interface TirDatabaseParameterGroupAttachCommandResult {
  action: 'parameter-group-attach';
  cancelled: boolean;
  database_id: number;
  done_ids: number[];
  item: TirDatabaseItem;
  parameter_group_ids: number[];
  warnings?: string[];
}

export interface TirDatabaseParameterGroupDetachCommandResult {
  action: 'parameter-group-detach';
  cancelled: boolean;
  database_id: number;
  done_ids: number[];
  item: TirDatabaseItem;
  parameter_group_ids: number[];
  warnings?: string[];
}

export interface TirDatabaseExtensionAddCommandResult {
  action: 'extension-add';
  already_installed: string[];
  database_id: number;
  extensions: string[];
  failed: Record<string, string>;
  installed: string[];
}

export interface TirDatabaseVpcAttachCommandResult {
  action: 'vpc-attach';
  cancelled: boolean;
  database_id: number;
  done_ids: number[];
  item: TirDatabaseItem;
  private_ip: string | null;
  vpc_ids: number[];
}

export interface TirDatabaseVpcDetachCommandResult {
  action: 'vpc-detach';
  cancelled: boolean;
  database_id: number;
  done_ids: number[];
  item: TirDatabaseItem;
  vpc_ids: number[];
}

export interface TirDatabaseSnapshotListCommandResult {
  action: 'snapshot-list';
  database_id: number;
  items: TirDatabaseSnapshot[];
}

export interface TirDatabaseSnapshotCreateCommandResult {
  action: 'snapshot-create';
  database_id: number;
  items: TirDatabaseSnapshot[];
  waited: boolean;
}

export interface TirDatabaseSnapshotDeleteCommandResult {
  action: 'snapshot-delete';
  cancelled: boolean;
  database_id: number;
  snapshot_id: number;
  waited: false;
}

export interface TirDatabaseSnapshotRestoreCommandResult {
  action: 'snapshot-restore';
  database_id: number;
  items: TirDatabaseItem[];
  snapshot_id: number;
  waited: boolean;
  warnings?: string[];
}

export interface TirDatabaseScheduleGetCommandResult {
  action: 'snapshot-schedule-get';
  database_id: number;
  item: TirDatabaseSchedule;
}

export interface TirDatabaseScheduleUpdateCommandResult {
  action: 'snapshot-schedule-update';
  // true when the question was declined; nothing was sent.
  cancelled?: boolean;
  changed: boolean;
  database_id: number;
  // false after --disable, the machine-readable signal that it is off now.
  enabled?: boolean;
  // null after --disable: there is no schedule any more.
  item: TirDatabaseSchedule | null;
}

export interface TirDatabaseUserListCommandResult {
  action: 'user-list';
  database_id: number;
  items: TirDatabaseUserItem[];
}

export interface TirDatabaseUserResetPasswordCommandResult {
  action: 'user-reset-password';
  database_id: number;
  username: string;
}

export interface TirDatabaseNodeListCommandResult {
  action: 'node-list';
  database_id: number;
  items: TirDatabaseNode[];
}

export interface TirDatabaseMetricListCommandResult {
  action: 'metric-list';
  database_id: number;
  interval: string;
  items: TirDatabaseMetricSummary[];
}

export interface TirDatabaseMetricGetCommandResult {
  action: 'metric-get';
  database_id: number;
  interval: string;
  items: TirDatabaseMetricSeries[];
  metric: string;
  unit: string | null;
}

export interface TirDatabaseActivityListCommandResult {
  action: 'activity-list';
  database_id: number;
  items: TirDatabaseEvent[];
  limit: number;
  truncated: boolean;
}

export interface TirDatabaseAlertListCommandResult {
  action: 'alert-list';
  database_id: number;
  items: TirDatabaseAlert[];
}

export interface TirDatabaseAlertAttachCommandResult {
  action: 'alert-attach';
  alert_ids: number[];
  cancelled: false;
  database_id: number;
  done_ids: number[];
}

export interface TirDatabaseAlertDetachCommandResult {
  action: 'alert-detach';
  alert_ids: number[];
  cancelled: boolean;
  database_id: number;
  done_ids: number[];
}

export interface TirDatabasePlanListCommandResult {
  action: 'plan-list';
  items: TirPlanItem[];
}

export interface TirDatabaseEngineListCommandResult {
  action: 'engine-list';
  items: TirDatabaseEngineVersionItem[];
}

export interface TirDatabaseExtensionListCommandResult {
  action: 'extension-list';
  engine: string;
  items: TirDatabaseExtensionItem[];
}

export type TirDatabaseCommandResult =
  | TirDatabaseActivityListCommandResult
  | TirDatabaseAlertAttachCommandResult
  | TirDatabaseAlertDetachCommandResult
  | TirDatabaseAlertListCommandResult
  | TirDatabaseAllowlistListCommandResult
  | TirDatabaseAllowlistUpdateCommandResult
  | TirDatabaseConnectCommandResult
  | TirDatabaseCreateCommandResult
  | TirDatabaseDeleteCommandResult
  | TirDatabaseEngineListCommandResult
  | TirDatabaseExtensionAddCommandResult
  | TirDatabaseExtensionListCommandResult
  | TirDatabaseGetCommandResult
  | TirDatabaseListCommandResult
  | TirDatabaseMetricGetCommandResult
  | TirDatabaseMetricListCommandResult
  | TirDatabaseNodeListCommandResult
  | TirDatabaseParameterGroupAttachCommandResult
  | TirDatabaseParameterGroupDetachCommandResult
  | TirDatabasePlanListCommandResult
  | TirDatabaseRelaunchCommandResult
  | TirDatabaseReplicaAddCommandResult
  | TirDatabaseReplicaRemoveCommandResult
  | TirDatabaseResizeCommandResult
  | TirDatabaseRestartCommandResult
  | TirDatabaseScheduleGetCommandResult
  | TirDatabaseScheduleUpdateCommandResult
  | TirDatabaseSnapshotCreateCommandResult
  | TirDatabaseSnapshotDeleteCommandResult
  | TirDatabaseSnapshotListCommandResult
  | TirDatabaseSnapshotRestoreCommandResult
  | TirDatabaseStartCommandResult
  | TirDatabaseStopCommandResult
  | TirDatabaseUserListCommandResult
  | TirDatabaseUserResetPasswordCommandResult
  | TirDatabaseVpcAttachCommandResult
  | TirDatabaseVpcDetachCommandResult;
