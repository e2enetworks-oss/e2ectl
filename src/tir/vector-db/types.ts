import type { TirContextOptions } from '../../app/context-options.js';
import type { TirPlanItem } from '../plan/index.js';

// A number the API sometimes sends as a decimal string.
type ApiNumber = number | string | null | undefined;

// One vector database as the API returns it. created_by is never read.
export interface TirVectorDbApiItem {
  created_at?: string | null;
  custom_sku?: TirVectorDbApiCustomSku | null;
  dashboard_url?: string | null;
  disk_size?: ApiNumber;
  endpoint_url?: string | null;
  id: number;
  ip_enabled?: boolean | null;
  location?: string | null;
  name: string;
  private_cloud_id?: number | null;
  private_cloud_name?: string | null;
  replicas?: ApiNumber;
  sku_details?: TirVectorDbApiSkuDetails | null;
  status?: string | null;
  updated_at?: string | null;
  vectordb_type?: string | null;
}

export interface TirVectorDbApiCustomSku {
  cpu?: ApiNumber;
  memory?: ApiNumber;
  memory_gb?: ApiNumber;
  vcpu?: ApiNumber;
}

export interface TirVectorDbApiSkuDetails {
  plan?: TirVectorDbApiPrice | null;
  specs?: TirVectorDbApiSpecs | null;
}

export interface TirVectorDbApiPrice {
  committed_days?: number | null;
  currency?: string | null;
  sku_item_price_id?: number | null;
  sku_type?: string | null;
  unit_price?: ApiNumber;
}

export interface TirVectorDbApiSpecs {
  cpu?: ApiNumber;
  gpu?: ApiNumber;
  gpu_memory?: ApiNumber;
  memory?: ApiNumber;
  name?: string | null;
  series?: string | null;
}

export interface TirVectorDbApiSnapshot {
  id: number;
  restoring_status?: boolean | null;
  snapshot_time?: string | null;
  status?: string | null;
  vector_db_id?: number | null;
}

export interface TirVectorDbApiSnapshotCreated {
  snapshot_id: number;
  snapshot_time?: string | null;
}

// One gauge metric, or the "all" reply of three.
export type TirVectorDbApiGauge = Record<string, ApiNumber>;

export interface TirVectorDbApiSeries {
  time_series?: Array<string | number | null>;
  value_series?: Array<ApiNumber>;
}

// A service metric is one series; a hardware metric is one series per node.
export type TirVectorDbApiMetric =
  TirVectorDbApiSeries | Record<string, TirVectorDbApiSeries | null>;

export type TirVectorDbDistance = 'cosine' | 'dot' | 'euclid' | 'manhattan';

export type TirVectorDbInterval = '5m' | '1h' | '1d' | '7d' | '30d';

export type TirVectorDbMetricName =
  | 'cpu_utilization'
  | 'grpc_avg_duration_seconds'
  | 'grpc_failed_requests'
  | 'grpc_requests'
  | 'memory_used'
  | 'pending_operations'
  | 'rest_avg_duration_seconds'
  | 'rest_failed_requests'
  | 'rest_requests';

export type TirVectorDbMetricUnit = 'bytes' | 'count' | 'percent' | 'seconds';

export interface TirVectorDbPlan {
  currency: string | null;
  gpu: number;
  gpu_memory_gb: number;
  memory_gb: number | null;
  name: string | null;
  plan_id: number | null;
  series: string | null;
  sku_type: string | null;
  unit_price: number | null;
  vcpu: number | null;
}

export interface TirVectorDbCustomSku {
  memory_gb: number | null;
  vcpu: number | null;
}

export interface TirVectorDbListItem {
  created_at: string | null;
  dashboard_url: string;
  disk_size_gb: number | null;
  id: number;
  name: string;
  status: string;
  type: string;
  updated_at: string | null;
}

export interface TirVectorDbDetailItem {
  cluster_type: 'e2e' | 'private';
  created_at: string | null;
  custom_sku: TirVectorDbCustomSku | null;
  dashboard_url: string;
  disk_size_gb: number | null;
  endpoint_url: string | null;
  id: number;
  location: string | null;
  name: string;
  node_count: number | null;
  plan: TirVectorDbPlan | null;
  private_cloud_name: string | null;
  status: string;
  type: string;
  updated_at: string | null;
}

export interface TirVectorDbSnapshotItem {
  id: number;
  name: string;
  restoring: boolean;
  snapshot_time: string | null;
  status: string;
}

export interface TirVectorDbCredentialItem {
  api_key: string;
  dashboard_url: string;
  endpoint_url: string | null;
  read_only_api_key: string;
}

export interface TirVectorDbMetricListItem {
  name: string;
  unit: 'count';
  value: number | null;
}

export interface TirVectorDbMetricPoint {
  label: string | null;
  time: string | null;
  value: number | null;
}

export interface TirVectorDbMetricSeriesItem {
  node: string | null;
  points: TirVectorDbMetricPoint[];
}

export type TirVectorDbContextOptions = TirContextOptions;

export interface TirVectorDbWaitOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirVectorDbCreateOptions
  extends TirContextOptions, TirVectorDbWaitOptions {
  collectionName?: string;
  distance?: string;
  encryptDisk?: boolean;
  name: string;
  nodes?: string;
  planId: string;
  replicationFactor?: string;
  shardNumber?: string;
  vectorSize?: string;
}

export interface TirVectorDbResizeOptions extends TirContextOptions {
  disk?: string;
  force?: boolean;
  nodes?: string;
}

export interface TirVectorDbStateOptions
  extends TirContextOptions, TirVectorDbWaitOptions {}

export interface TirVectorDbDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirVectorDbSnapshotRestoreOptions
  extends TirContextOptions, TirVectorDbWaitOptions {
  force?: boolean;
}

export interface TirVectorDbSnapshotDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirVectorDbMetricGetOptions extends TirContextOptions {
  interval: string;
  metric: string;
}

export interface TirVectorDbPlanListCommandResult {
  action: 'plan-list';
  items: TirPlanItem[];
}

export interface TirVectorDbListCommandResult {
  action: 'list';
  items: TirVectorDbListItem[];
}

export interface TirVectorDbGetCommandResult {
  action: 'get';
  item: TirVectorDbDetailItem;
}

export interface TirVectorDbCreateCommandResult {
  action: 'create';
  items: TirVectorDbDetailItem[];
  waited: boolean;
}

export interface TirVectorDbResizeNodesCommandResult {
  action: 'resize';
  cancelled: boolean;
  changed: boolean;
  item: TirVectorDbDetailItem;
  node_count: number | null;
  vector_db_id: number;
  waited: false;
  warnings?: string[];
}

export interface TirVectorDbResizeDiskCommandResult {
  action: 'resize';
  changed: boolean;
  disk_size_gb: number;
  item: TirVectorDbDetailItem;
  vector_db_id: number;
  waited: false;
  warnings?: string[];
}

export type TirVectorDbResizeCommandResult =
  TirVectorDbResizeDiskCommandResult | TirVectorDbResizeNodesCommandResult;

export interface TirVectorDbStateCommandResult {
  action: 'start' | 'stop';
  changed: boolean;
  item: TirVectorDbDetailItem;
  vector_db_id: number;
  waited: boolean;
}

export interface TirVectorDbDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  vector_db_id: number;
  waited: false;
}

export interface TirVectorDbSnapshotListCommandResult {
  action: 'snapshot-list';
  items: TirVectorDbSnapshotItem[];
  vector_db_id: number;
}

export interface TirVectorDbSnapshotCreateCommandResult {
  action: 'snapshot-create';
  items: TirVectorDbSnapshotItem[];
  vector_db_id: number;
  waited: boolean;
  warnings?: string[];
}

export interface TirVectorDbSnapshotRestoreCommandResult {
  action: 'snapshot-restore';
  cancelled: boolean;
  changed: boolean;
  item: TirVectorDbDetailItem;
  snapshot_id: number;
  vector_db_id: number;
  waited: boolean;
}

export interface TirVectorDbSnapshotDeleteCommandResult {
  action: 'snapshot-delete';
  cancelled: boolean;
  snapshot_id: number;
  vector_db_id: number;
  waited: false;
}

export interface TirVectorDbMetricListCommandResult {
  action: 'metric-list';
  items: TirVectorDbMetricListItem[];
  vector_db_id: number;
}

export interface TirVectorDbMetricGetCommandResult {
  action: 'metric-get';
  interval: TirVectorDbInterval;
  items: TirVectorDbMetricSeriesItem[];
  metric: TirVectorDbMetricName;
  unit: TirVectorDbMetricUnit;
  vector_db_id: number;
}

export interface TirVectorDbCredentialCommandResult {
  action: 'credential-get';
  item: TirVectorDbCredentialItem;
  vector_db_id: number;
}

export type TirVectorDbCommandResult =
  | TirVectorDbCreateCommandResult
  | TirVectorDbCredentialCommandResult
  | TirVectorDbDeleteCommandResult
  | TirVectorDbGetCommandResult
  | TirVectorDbListCommandResult
  | TirVectorDbMetricGetCommandResult
  | TirVectorDbMetricListCommandResult
  | TirVectorDbPlanListCommandResult
  | TirVectorDbResizeCommandResult
  | TirVectorDbSnapshotCreateCommandResult
  | TirVectorDbSnapshotDeleteCommandResult
  | TirVectorDbSnapshotListCommandResult
  | TirVectorDbSnapshotRestoreCommandResult
  | TirVectorDbStateCommandResult;
