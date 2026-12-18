import type { TirContextOptions } from '../../app/context-options.js';
import type { TirPlanItem } from '../plan/index.js';
import type { TirPrivateClusterLaunchOptions } from '../private-cluster/index.js';

export type TirPostCommitBehavior = 'auto-renew' | 'delete' | 'hourly';
export type TirEndpointBillingType = 'committed' | 'hourly';
export type TirEndpointMetricName = 'concurrency' | 'custom' | 'request-rate';

export interface TirEndpointImageUrls {
  model_not_selected?: string | null;
  model_selected?: string | null;
}

export interface TirEndpointAutoScaleMetric {
  metric_key: string;
}

export interface TirEndpointFrameworkVersionApi {
  cpu_image_url?: TirEndpointImageUrls | null;
  default_commands?: { default?: string | null } | null;
  engine_args?: Record<string, unknown> | null;
  auto_scale_metrics?: TirEndpointAutoScaleMetric[] | null;
  gpu_image_url?: TirEndpointImageUrls | null;
  id: number;
  is_active?: boolean | null;
  is_internal?: boolean | null;
  is_managed_args?: boolean | null;
  version?: string | null;
}

export interface TirEndpointFrameworkApi {
  description?: string | null;
  display_name?: string | null;
  is_internal?: boolean | null;
  name: string;
  versions?: TirEndpointFrameworkVersionApi[] | null;
}

export interface TirEndpointReplicaStateApi {
  running_replicas?: number | null;
  total_replicas?: number | null;
}

export interface TirEndpointPlanApi {
  currency?: string | null;
  sku_item_price_id?: number | null;
  sku_type?: string | null;
  unit_price?: number | string | null;
}

export interface TirEndpointPlanSpecsApi {
  cpu?: number | string | null;
  // The GPU count; the card name is gpu_card_type.
  gpu?: number | null;
  gpu_card_type?: string | null;
  memory?: number | string | null;
  series?: string | null;
  sku_id?: number | null;
}

// One endpoint, raw. An index signature lets the update mapping read a field
// the CLI does not print, from the same pre-read.
export interface TirEndpointApiItem {
  [key: string]: unknown;
  async_enabled?: boolean | null;
  auto_scale_policy?: TirEndpointAutoScalePolicyApi | null;
  committed_info?: TirEndpointCommittedInfoApi | null;
  committed_replicas?: number | null;
  created_at?: string | null;
  curl_examples?: string[] | null;
  custom_endpoint_details?: Record<string, unknown> | null;
  dataset?: Record<string, unknown> | null;
  detailed_info?: Record<string, unknown> | null;
  disk_path?: string | null;
  disk_size?: number | null;
  framework?: string | null;
  framework_auto_scale_metrics?: TirEndpointAutoScaleMetric[] | null;
  framework_version_id?: number | null;
  id: number;
  is_auto_scale_enabled?: boolean | null;
  message?: string | null;
  model?: Record<string, unknown> | null;
  model_load_integration_id?: number | null;
  name: string;
  private_cloud_id?: number | null;
  replica?: number | null;
  current_replica_state?: TirEndpointReplicaStateApi | null;
  sku_details?: {
    plan?: TirEndpointPlanApi | null;
    specs?: TirEndpointPlanSpecsApi | null;
  } | null;
  status?: string | null;
  storage_type?: string | null;
  updated_at?: string | null;
  version?: string | null;
}

export interface TirEndpointAutoScaleRuleApi {
  condition_type?: string | null;
  custom_metric_name?: string | null;
  metric?: string | null;
  value?: number | null;
}

export interface TirEndpointAutoScalePolicyApi {
  initial_cooldown_period?: number | null;
  is_hold_queue?: boolean | null;
  max_replicas?: number | null;
  min_replicas?: number | null;
  rules?: TirEndpointAutoScaleRuleApi[] | null;
  stability_period?: number | null;
}

export interface TirEndpointCommittedInfoApi {
  end_date?: string | null;
  next_sku_item_price?: {
    plan?: { sku_item_price_id?: number | null } | null;
  } | null;
  updation_policy?: string | null;
}

export interface TirEndpointBilling {
  billing_type: 'committed';
  committed_days: number | null;
  committed_plan_id: number;
  committed_replicas: number;
  currency: string | null;
  post_commit_behavior: string;
  upfront_amount: number | null;
}

export interface TirEndpointPlan {
  cpu: number | null;
  currency: string | null;
  gpu: string | null;
  gpu_count: number | null;
  memory_gb: number | null;
  price_per_hour: number | null;
  sku_item_price_id: number | null;
  sku_type: string | null;
}

export interface TirEndpointReplicas {
  committed: number;
  desired: number;
  running: number;
}

export interface TirEndpointAutoScale {
  enabled: boolean;
  max: number;
  min: number;
}

export interface TirEndpointCommitted {
  end_up_to: string | null;
  renewal: string | null;
}

export interface TirEndpointItem {
  async_enabled: boolean;
  auto_scale: TirEndpointAutoScale;
  // Detail only.
  committed?: TirEndpointCommitted | null;
  created_at?: string | null;
  curl_examples?: string[];
  // Detail only: env keys; values only with --show-env.
  env?: { key: string; value: string | null }[];
  framework: string | null;
  id: number;
  message: string | null;
  name: string;
  plan: TirEndpointPlan;
  replicas: TirEndpointReplicas;
  // Detail only: a curl call to the chat API, for a vllm or sglang endpoint
  // with a public URL. The token is the <auth-token> placeholder.
  sample_request?: string | null;
  // Detail only.
  security_groups?: TirEndpointSecurityGroup[];
  // Detail only: the model name a vllm or sglang endpoint answers to.
  served_model?: string | null;
  // Detail only.
  storage?: { disk_size_gb: number | null; type: string };
  status: string | null;
  updated_at?: string | null;
  url: string | null;
  // Detail only: the VPC IPs attached to the endpoint.
  vpc_ips?: TirEndpointVpcIp[];
}

export interface TirEndpointFrameworkVersion {
  cpu_image_url?: TirEndpointImageUrls | null;
  default_commands: { default: string } | null;
  engine_args: Record<string, unknown>;
  gpu_image_url?: TirEndpointImageUrls | null;
  id: number;
  is_managed_args: boolean;
  // The release the version runs, such as v0.11.0.
  version: string | null;
  auto_scale_metrics: string[];
}

export interface TirEndpointFramework {
  creatable: boolean;
  description: string | null;
  display_name: string | null;
  name: string;
  versions: TirEndpointFrameworkVersion[];
}

export interface TirEndpointSecurityGroup {
  id: number;
  name: string | null;
}

export interface TirEndpointReplica {
  name: string;
  node: string | null;
  status: string | null;
}

export interface TirEndpointReplicaEvent {
  age: string | null;
  message: string | null;
  reason: string | null;
  type: string | null;
}

// worker get: the worker's row from the list, its status message and the
// events the detail read returns.
export interface TirEndpointReplicaDetail extends TirEndpointReplica {
  events: TirEndpointReplicaEvent[];
  message: string | null;
}

export interface TirEndpointAlertAttachment {
  alert_id: number;
  alias?: string | null;
  attachment_id: number;
}

export interface TirEndpointAsyncConfig {
  concurrent_workers: number | null;
  dataset_id: number | null;
  enabled: boolean;
  queues: string[];
}

export interface TirEndpointMetricPoint {
  label: string;
  time: string | null;
  value: number | null;
}

export interface TirEndpointMetricSeries {
  node: string | null;
  points: TirEndpointMetricPoint[];
}

export interface TirEndpointMetricValue {
  label: string | null;
  metric: string;
  unit: string | null;
  value: number | null;
}

export interface TirEndpointAsyncRequest {
  [key: string]: unknown;
  id?: number | string | null;
  request_id?: string | null;
  status?: string | null;
}

export interface TirEndpointContainerLog {
  container_name: string;
  lines: string[];
}

export interface TirEndpointLogLineResult {
  action: 'log-list';
  containers: TirEndpointContainerLog[];
  endpoint_id: number;
  pod_name: string;
}

export interface TirEndpointAccessLogFile {
  name: string;
}

export interface TirEndpointAccessLogListCommandResult {
  action: 'access-log-list';
  endpoint_id: number;
  items: TirEndpointAccessLogFile[];
}

export interface TirEndpointAccessLogGetCommandResult {
  action: 'access-log-get';
  endpoint_id: number;
  item: { file_name: string; lines: string[] };
}

export interface TirEndpointAsyncConfigCommandResult {
  action: 'async-get';
  endpoint_id: number;
  item: TirEndpointAsyncConfig;
}

export interface TirEndpointAsyncUpdateCommandResult {
  action: 'async-update';
  changed: boolean;
  endpoint_id: number;
  item: TirEndpointAsyncConfig;
  warnings: string[];
}

export interface TirEndpointAsyncRequestListCommandResult {
  action: 'async-request-list';
  endpoint_id: number;
  items: TirEndpointAsyncRequest[];
  limit: number;
  truncated: boolean;
}

export interface TirEndpointMetricListCommandResult {
  action: 'metric-list';
  endpoint_id: number;
  interval: string;
  items: TirEndpointMetricValue[];
  section: string;
}

export interface TirEndpointMetricGetCommandResult {
  action: 'metric-get';
  endpoint_id: number;
  interval: string;
  items: TirEndpointMetricSeries[];
  metric: string;
  unit: string | null;
}

export interface TirEndpointAlertListCommandResult {
  action: 'alert-list';
  endpoint_id: number;
  items: TirEndpointAlertAttachment[];
}

export interface TirEndpointSecurityGroupListCommandResult {
  action: 'security-group-list';
  endpoint_id: number;
  items: TirEndpointSecurityGroup[];
}

export interface TirEndpointWorkerListCommandResult {
  action: 'worker-list';
  endpoint_id: number;
  items: TirEndpointReplica[];
}

export interface TirEndpointWorkerGetCommandResult {
  action: 'worker-get';
  endpoint_id: number;
  item: TirEndpointReplicaDetail;
}

export interface TirEndpointAttachCommandResult {
  action:
    | 'alert-attach'
    | 'alert-detach'
    | 'security-group-attach'
    | 'security-group-detach';
  alert_ids?: number[];
  cancelled: boolean;
  done_ids: number[];
  endpoint_id: number;
  security_group_ids?: number[];
}

export interface TirEndpointVpcIp {
  connection_status: string | null;
  egress_ip: string | null;
  id: number;
  ip_address: string | null;
  name: string | null;
}

export interface TirEndpointVpcAttachOptions extends TirContextOptions {
  vpcIpId: string;
}

export interface TirEndpointVpcDetachOptions extends TirContextOptions {
  force?: boolean;
  vpcIpId: string;
}

export interface TirEndpointVpcAttachCommandResult {
  action: 'vpc-ip-attach';
  // The connection is scheduled; this is its status when the call returns.
  connection_status: string | null;
  done_ids: number[];
  endpoint_id: number;
  vpc_ip_ids: number[];
}

export interface TirEndpointVpcDetachCommandResult {
  action: 'vpc-ip-detach';
  cancelled: boolean;
  changed: boolean;
  done_ids: number[];
  endpoint_id: number;
  vpc_ip_ids: number[];
}

export interface TirEndpointWorkerRestartCommandResult {
  action: 'worker-restart';
  cancelled: boolean;
  changed: boolean;
  endpoint_id: number;
  item: { pod_name: string };
}

export type TirEndpointStateAction =
  | 'autoscale-disable'
  | 'autoscale-update'
  | 'restart'
  | 'start'
  | 'stop'
  | 'update'
  | 'upgrade';

export interface TirEndpointStateCommandResult {
  action: TirEndpointStateAction;
  auto_scale?: TirEndpointAutoScale;
  billing?: TirEndpointBilling;
  // true when a confirmation was declined; nothing was sent.
  cancelled?: boolean;
  changed: boolean;
  endpoint_id: number;
  item: TirEndpointItem | null;
  waited: boolean;
  warnings?: string[];
}

export interface TirEndpointDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  committed: boolean;
  endpoint_id: number;
  waited: false;
}

export interface TirEndpointCreateCommandResult {
  action: 'create';
  billing?: TirEndpointBilling;
  // true when the committed-charge question was declined; items is empty.
  cancelled?: boolean;
  items: TirEndpointItem[];
  waited: boolean;
  warnings?: string[];
}

export interface TirEndpointListCommandResult {
  action: 'list';
  items: TirEndpointItem[];
}

export interface TirEndpointGetCommandResult {
  action: 'get';
  item: TirEndpointItem;
}

export interface TirEndpointFrameworkListCommandResult {
  action: 'framework-list';
  items: TirEndpointFramework[];
}

export interface TirEndpointPlanListCommandResult {
  action: 'plan-list';
  items: TirPlanItem[];
}

export type TirEndpointCommandResult =
  | TirEndpointAccessLogGetCommandResult
  | TirEndpointAccessLogListCommandResult
  | TirEndpointAlertListCommandResult
  | TirEndpointAsyncConfigCommandResult
  | TirEndpointAsyncRequestListCommandResult
  | TirEndpointAsyncUpdateCommandResult
  | TirEndpointAttachCommandResult
  | TirEndpointCreateCommandResult
  | TirEndpointDeleteCommandResult
  | TirEndpointFrameworkListCommandResult
  | TirEndpointGetCommandResult
  | TirEndpointListCommandResult
  | TirEndpointLogLineResult
  | TirEndpointMetricGetCommandResult
  | TirEndpointMetricListCommandResult
  | TirEndpointPlanListCommandResult
  | TirEndpointWorkerGetCommandResult
  | TirEndpointWorkerListCommandResult
  | TirEndpointWorkerRestartCommandResult
  | TirEndpointSecurityGroupListCommandResult
  | TirEndpointStateCommandResult
  | TirEndpointVpcAttachCommandResult
  | TirEndpointVpcDetachCommandResult;

export type TirEndpointContextOptions = TirContextOptions;

export type TirEndpointFrameworkListOptions = TirContextOptions;

export interface TirEndpointPlanListOptions extends TirContextOptions {
  framework: string;
}

export interface TirEndpointListOptions extends TirContextOptions {
  framework?: string[];
  name?: string[];
  order?: 'asc' | 'desc';
  sort?: 'name' | 'status' | 'updated_at';
  status?: string[];
}

export interface TirEndpointGetOptions extends TirContextOptions {
  showEnv?: boolean;
}

export interface TirEndpointCreateOptions
  extends TirContextOptions, TirPrivateClusterLaunchOptions {
  args?: string;
  billingType: TirEndpointBillingType;
  committedPlanId?: string;
  command?: string;
  customMetric?: string;
  disk?: string;
  engineArg?: string[];
  env?: string[];
  envFile?: string;
  force?: boolean;
  framework: string;
  frameworkVersionId: string;
  huggingFaceId?: string;
  hfIntegrationId?: string;
  publicImage?: string;
  initialCooldown?: string;
  maxWorkers: string;
  minWorkers: string;
  metric?: string;
  modelId?: string;
  modelPath?: string;
  modelServeType?: string;
  name: string;
  // Required unless --private-cluster-id.
  planId?: string;
  postCommitBehavior?: TirPostCommitBehavior;
  stabilityPeriod?: string;
  threshold?: string;
  wait?: boolean;
  waitTimeout: string;
}

export interface TirEndpointUpdateOptions extends TirContextOptions {
  args?: string;
  command?: string;
  env?: string[];
  envFile?: string;
  force?: boolean;
  publicImage?: string;
  name?: string;
  postCommitBehavior?: TirPostCommitBehavior;
  removeEnv?: string[];
  wait?: boolean;
  waitTimeout: string;
}

export interface TirEndpointUpgradeOptions extends TirContextOptions {
  billingType: TirEndpointBillingType;
  committedPlanId?: string;
  force?: boolean;
  planId: string;
  postCommitBehavior?: TirPostCommitBehavior;
  wait?: boolean;
  waitTimeout: string;
}

export interface TirEndpointStateOptions extends TirContextOptions {
  force?: boolean;
  wait?: boolean;
  waitTimeout: string;
}

export interface TirEndpointDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirEndpointAutoscaleUpdateOptions extends TirContextOptions {
  customMetric?: string;
  force?: boolean;
  initialCooldown?: string;
  maxWorkers: string;
  metric?: string;
  minWorkers: string;
  stabilityPeriod?: string;
  threshold?: string;
}

export interface TirEndpointAutoscaleDisableOptions extends TirContextOptions {
  force?: boolean;
  workers: string;
}

export interface TirEndpointLogListOptions extends TirContextOptions {
  lines?: string;
  seconds?: string;
  workerName: string;
}

export interface TirEndpointAccessLogGetOptions extends TirContextOptions {
  file: string;
}

export interface TirEndpointMetricOptions extends TirContextOptions {
  interval: string;
  metric?: string;
  workerName?: string;
  section: 'gpu' | 'overview';
}

export interface TirEndpointAlertAttachOptions extends TirContextOptions {
  alertId: string[];
}

export interface TirEndpointAlertDetachOptions extends TirContextOptions {
  alertId: string[];
  force?: boolean;
}

export interface TirEndpointSecurityGroupAttachOptions extends TirContextOptions {
  securityGroupId: string[];
}

export interface TirEndpointSecurityGroupDetachOptions extends TirContextOptions {
  force?: boolean;
  securityGroupId: string[];
}

export interface TirEndpointWorkerRestartOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirEndpointAsyncUpdateOptions extends TirContextOptions {
  concurrentWorkers?: string;
  datasetId?: string;
  enabled: string;
  queue?: string[];
}

export interface TirEndpointAsyncRequestListOptions extends TirContextOptions {
  interval: '1d' | '1h' | '30d' | '7d';
  limit: string;
  requestId?: string;
}
