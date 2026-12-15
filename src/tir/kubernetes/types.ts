import type { TirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import type { TirPlanItem } from '../plan/index.js';
import type { TirPostCommitBehavior } from '../notebook/index.js';

export type TirKubernetesContextOptions = TirContextOptions;

export type TirKubernetesBillingType = 'committed' | 'hourly';

// --- API replies -----------------------------------------------------------

export interface TirKubernetesApiVersion {
  created_at?: string | null;
  id: number;
  is_active?: boolean | null;
  kind?: string | null;
  version: string;
}

export interface TirKubernetesApiVpcSubnet {
  cidr?: string | null;
  name?: string | null;
  subnet_id?: number | null;
}

export interface TirKubernetesApiVpc {
  cidr?: string | null;
  name?: string | null;
  subnet?: TirKubernetesApiVpcSubnet | null;
  vpc_id?: number | null;
}

export interface TirKubernetesApiPlanPrice {
  committed_days?: number | null;
  currency?: string | null;
  sku_item_price_id: number;
  sku_type: string;
  unit_price?: number | null;
}

export interface TirKubernetesApiSkuSpecs {
  cpu?: number | string | null;
  gpu?: number | string | null;
  gpu_card_type?: string | null;
  gpu_memory?: string | null;
  memory?: number | string | null;
  name?: string | null;
  series?: string | null;
  sku_id?: number | null;
}

export interface TirKubernetesApiSkuDetails {
  plan?: TirKubernetesApiPlanPrice | null;
  specs?: TirKubernetesApiSkuSpecs | null;
}

export interface TirKubernetesApiCommittedInfo {
  end_date?: string | null;
  next_sku_item_price?: {
    plan?: { sku_item_price_id?: number | null } | null;
  } | null;
  updation_policy?: string | null;
}

export interface TirKubernetesApiAutoscalingSummary {
  max_replicas?: number | null;
  min_replicas?: number | null;
}

export interface TirKubernetesApiTaint {
  effect: string;
  key: string;
  value?: string | null;
}

export interface TirKubernetesApiLabel {
  key: string;
  value: string;
}

export interface TirKubernetesApiNodePool {
  autoscaling?: TirKubernetesApiAutoscalingSummary | null;
  committed_info?: TirKubernetesApiCommittedInfo | null;
  created_at?: string | null;
  id: number;
  labels?: TirKubernetesApiLabel[] | null;
  name: string;
  ready_replicas?: number | null;
  replicas?: number | null;
  role?: string | null;
  sku_details?: TirKubernetesApiSkuDetails | null;
  status?: string | null;
  taints?: TirKubernetesApiTaint[] | null;
}

export interface TirKubernetesApiNode {
  hostname?: string | null;
  id: number;
  ip?: string | null;
  k8s_ready?: boolean | null;
  node_pool_id?: number | null;
  role?: string | null;
  state?: string | null;
  status_message?: string | null;
}

export interface TirKubernetesApiAddon {
  addon_service_name?: string | null;
}

export interface TirKubernetesApiCluster {
  addons?: TirKubernetesApiAddon[] | null;
  api_server_endpoint?: string | null;
  control_plane_replicas?: number | null;
  created_at?: string | null;
  id: number;
  name: string;
  node_pools?: TirKubernetesApiNodePool[] | null;
  nodes?: TirKubernetesApiNode[] | null;
  ready_workers?: number | null;
  region?: string | null;
  status: string;
  tenant_k8s_version?: string | null;
  tenant_k8s_version_id?: number | null;
  vpc?: TirKubernetesApiVpc | null;
  worker_replicas?: number | null;
}

export interface TirKubernetesApiTrigger {
  created_at?: string | null;
  id?: number | null;
  target_utilization_percent?: number | null;
  type: string;
}

export interface TirKubernetesApiAutoscalingLive {
  desired_replicas?: number | null;
  message?: string | null;
  metrics?: unknown;
  metrics_unavailable?: boolean | null;
  ready_replicas?: number | null;
  scaled_object_exists?: boolean | null;
  scaled_object_ready?: boolean | null;
}

export interface TirKubernetesApiAutoscaling {
  available_trigger_types?: string[] | null;
  live?: TirKubernetesApiAutoscalingLive | null;
  max_replicas?: number | null;
  min_replicas?: number | null;
  polling_interval_seconds?: number | null;
  scale_down_stabilization_window_seconds?: number | null;
  scale_up_stabilization_window_seconds?: number | null;
  status?: string | null;
  triggers?: TirKubernetesApiTrigger[] | null;
}

export interface TirKubernetesApiLbIp {
  created_at?: string | null;
  id: number;
  ip_address: string;
  location?: string | null;
  status?: string | null;
}

export interface TirKubernetesApiLbIpList {
  lb_ips?: TirKubernetesApiLbIp[] | null;
  pool_name?: string | null;
  pool_synced?: boolean | null;
  sync_error?: string | null;
}

export interface TirKubernetesApiKubeconfig {
  cluster_name: string;
  kubeconfig: string;
  tenant_cluster_id: number;
}

export interface TirKubernetesApiMetricMap {
  [metric: string]: number | null;
}

export interface TirKubernetesApiMonitorNode {
  cpu_utilization?: number | null;
  disk_utilization?: number | null;
  gpu_metrics?: TirKubernetesApiMetricMap | null;
  gpu_performance_metrics?: TirKubernetesApiMetricMap | null;
  hostname: string;
  load_average?: number | null;
  memory_utilization?: number | null;
  pool_name?: string | null;
  role?: string | null;
  sku_name?: string | null;
  state?: string | null;
  total_gpu?: number | null;
  total_gpu_memory?: number | null;
  uptime?: string | null;
}

export interface TirKubernetesApiClusterHealth {
  gpu_metrics?: TirKubernetesApiMetricMap | null;
  gpu_performance_metrics?: TirKubernetesApiMetricMap | null;
  metrics?: TirKubernetesApiMetricMap | null;
  nodes_role_count?: Record<string, number> | null;
  nodes_state_count?: Record<string, number> | null;
  provisioned_cpu?: number | null;
  ready_nodes?: number | null;
  total_disk?: number | null;
  total_gpu?: number | null;
  total_gpu_memory?: number | null;
  total_memory?: number | null;
  total_nodes?: number | null;
}

export interface TirKubernetesApiMonitoring {
  cluster_health?: TirKubernetesApiClusterHealth | null;
  nodes?: TirKubernetesApiMonitorNode[] | null;
}

export interface TirKubernetesApiNodeMonitoring {
  graphs?: Record<string, unknown> | null;
  node?: TirKubernetesApiMonitorNode | null;
}

// --- Printed objects -------------------------------------------------------

export interface TirKubernetesVpc {
  cidr: string | null;
  id: number | null;
  name: string | null;
  subnet: {
    cidr: string | null;
    id: number | null;
    name: string | null;
  } | null;
}

export interface TirKubernetesPlan {
  billing_type: 'committed' | 'hourly' | null;
  committed_days: number | null;
  currency: string | null;
  gpu: { count: number | null; type: string | null } | null;
  memory: string | null;
  name: string | null;
  plan_id: number | null;
  price: number | null;
  series: string | null;
  vcpu: number | null;
}

export interface TirKubernetesCommitment {
  end_date: string | null;
  next_plan_id: number | null;
  post_commit_behavior: TirPostCommitBehavior | null;
}

export interface TirKubernetesLabel {
  key: string;
  value: string;
}

export interface TirKubernetesTaint {
  effect: string;
  key: string;
  value: string;
}

export interface TirKubernetesAutoscaling {
  max_nodes: number;
  min_nodes: number;
}

export interface TirKubernetesNodePool {
  autoscaling: TirKubernetesAutoscaling | null;
  commitment: TirKubernetesCommitment | null;
  created_at: string | null;
  id: number;
  labels: TirKubernetesLabel[];
  name: string;
  nodes: number;
  plan: TirKubernetesPlan | null;
  ready_nodes: number;
  role: 'control_plane' | 'worker';
  status: string;
  taints: TirKubernetesTaint[];
}

export interface TirKubernetesNode {
  hostname: string | null;
  id: number;
  ip: string | null;
  kubernetes_ready: boolean;
  message: string | null;
  node_pool_id: number | null;
  role: 'control_plane' | 'worker';
  state: string;
}

export interface TirKubernetesCluster {
  api_server_endpoint?: string | null;
  control_plane_nodes: number;
  created_at: string | null;
  failed_node_pool_ids: number[];
  id: number;
  location: string | null;
  name: string;
  node_pools: TirKubernetesNodePool[];
  nodes?: TirKubernetesNode[];
  ready_worker_nodes: number;
  status: string;
  version: string | null;
  version_id?: number | null;
  vpc: TirKubernetesVpc | null;
  worker_nodes: number;
}

export interface TirKubernetesVersionItem {
  id: number;
  version: string;
}

export interface TirKubernetesStoragePrice {
  currency: string | null;
  plan_id: number;
  price: number | null;
  unit: 'GB-month';
}

export interface TirKubernetesMetricNode {
  cpu_utilization: number | null;
  disk_utilization: number | null;
  gpu_metrics: TirKubernetesApiMetricMap | null;
  gpu_performance_metrics: TirKubernetesApiMetricMap | null;
  hostname: string;
  load_average: number | null;
  memory_utilization: number | null;
  pool_name: string | null;
  role: string;
  state: string;
  total_gpu: number;
  total_gpu_memory: number;
  uptime: string | null;
}

export interface TirKubernetesMetricSeries {
  [metric: string]: unknown;
}

// --- Command options -------------------------------------------------------

export interface TirKubernetesWaitOptions {
  wait?: boolean;
  waitTimeout?: string;
}

export interface TirKubernetesForceOptions {
  force?: boolean;
}

export interface TirKubernetesBillingOptions {
  billingType?: TirKubernetesBillingType;
  committedPlanId?: string;
  postCommitBehavior?: TirPostCommitBehavior;
}

export interface TirKubernetesCreateOptions
  extends
    TirContextOptions,
    TirKubernetesBillingOptions,
    TirKubernetesForceOptions,
    TirKubernetesWaitOptions {
  // The control plane and node pool carry their own billing trio.
  controlPlaneBillingType?: TirKubernetesBillingType;
  controlPlaneCommittedPlanId?: string;
  controlPlaneNodes?: string;
  controlPlanePlanId: string;
  controlPlanePostCommitBehavior?: TirPostCommitBehavior;
  name: string;
  nodePoolBillingType?: TirKubernetesBillingType;
  nodePoolCommittedPlanId?: string;
  nodePoolLabel?: string[];
  nodePoolName?: string;
  nodePoolNodes?: string;
  nodePoolPlanId: string;
  nodePoolPostCommitBehavior?: TirPostCommitBehavior;
  nodePoolTaint?: string[];
  versionId: string;
  vpcId: string;
}

export interface TirKubernetesDeleteOptions
  extends
    TirContextOptions,
    TirKubernetesForceOptions,
    TirKubernetesWaitOptions {}

export interface TirKubernetesKubeconfigGetOptions extends TirContextOptions {
  context?: string;
}

export interface TirKubernetesKubeconfigUpdateOptions
  extends TirContextOptions, TirKubernetesForceOptions {
  context?: string;
  kubeconfig?: string;
  setCurrentContext?: boolean;
}

export interface TirKubernetesNodePoolCreateOptions
  extends
    TirContextOptions,
    TirKubernetesBillingOptions,
    TirKubernetesForceOptions,
    TirKubernetesWaitOptions {
  label?: string[];
  name: string;
  nodes?: string;
  planId: string;
  taint?: string[];
}

export interface TirKubernetesResizeOptions extends TirContextOptions {
  cpuTarget?: string;
  force?: boolean;
  maxNodes?: string;
  memoryTarget?: string;
  minNodes?: string;
  nodes?: string;
  pollingInterval?: string;
  scaleDownWindow?: string;
  scaleUpWindow?: string;
  wait?: boolean;
  waitTimeout?: string;
}

export interface TirKubernetesUpdateOptions
  extends
    TirContextOptions,
    TirKubernetesBillingOptions,
    TirKubernetesForceOptions {
  clearLabels?: boolean;
  clearTaints?: boolean;
  label?: string[];
  taint?: string[];
}

export interface TirKubernetesNodePoolDeleteOptions
  extends
    TirContextOptions,
    TirKubernetesForceOptions,
    TirKubernetesWaitOptions {}

export interface TirKubernetesReservedIpOptions extends TirContextOptions {
  force?: boolean;
  reservedIpId: string[];
}

export interface TirKubernetesMetricOptions extends TirContextOptions {
  interval: string;
  nodeName?: string;
}

// --- Command results -------------------------------------------------------

export interface TirKubernetesVersionListCommandResult {
  action: 'version-list';
  items: TirKubernetesVersionItem[];
}

export interface TirKubernetesPlanListCommandResult {
  action: 'plan-list';
  items: TirPlanItem[];
  storage: TirKubernetesStoragePrice | null;
}

export interface TirKubernetesListCommandResult {
  action: 'list';
  items: TirKubernetesCluster[];
}

export interface TirKubernetesGetCommandResult {
  action: 'get';
  item: TirKubernetesCluster;
}

export interface TirKubernetesBillingSummary {
  billing_type: TirKubernetesBillingType;
  committed_plan_id: number | null;
  plan_id: number;
  post_commit_behavior: TirPostCommitBehavior | null;
}

export interface TirKubernetesCreateCommandResult {
  action: 'create';
  billing?: {
    control_plane: TirKubernetesBillingSummary;
    node_pool: TirKubernetesBillingSummary;
  };
  cancelled: boolean;
  items: TirKubernetesCluster[];
  waited: boolean;
  warnings?: string[];
}

export interface TirKubernetesDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  cluster_id: number;
  status?: 'deleting';
  waited: boolean;
}

export interface TirKubernetesKubeconfigGetCommandResult {
  action: 'kubeconfig-get';
  cluster_id: number;
  context: string;
  kubeconfig: string;
}

export interface TirKubernetesKubeconfigUpdateCommandResult {
  action: 'kubeconfig-update';
  cancelled: boolean;
  cluster_id: number;
  context: string;
  current_context: string | null;
  entries: {
    cluster: 'added' | 'unchanged' | 'updated';
    context: 'added' | 'unchanged' | 'updated';
    user: 'added' | 'unchanged' | 'updated';
  };
  path: string;
  previous_context: string | null;
  warnings?: string[];
}

export interface TirKubernetesNodePoolListCommandResult {
  action: 'node-pool-list';
  cluster_id: number;
  items: TirKubernetesNodePool[];
}

export interface TirKubernetesNodePoolSize {
  cpu_target: number | null;
  live: {
    desired_nodes: number | null;
    message: string | null;
    metrics_unavailable: boolean | null;
    ready: boolean | null;
    ready_nodes: number | null;
  } | null;
  max_nodes: number | null;
  memory_target: number | null;
  min_nodes: number | null;
  polling_interval: number | null;
  scale_down_window: number | null;
  scale_up_window: number | null;
}

export interface TirKubernetesNodePoolGetCommandResult {
  action: 'node-pool-get';
  cluster_id: number;
  item: TirKubernetesNodePool;
  nodes: TirKubernetesNode[];
  size: TirKubernetesNodePoolSize;
}

export interface TirKubernetesNodePoolCreateCommandResult {
  action: 'node-pool-create';
  billing?: TirKubernetesBillingSummary;
  cancelled: boolean;
  cluster_id: number;
  items: TirKubernetesNodePool[];
  waited: boolean;
  warnings?: string[];
}

export interface TirKubernetesNodePoolResizeCommandResult {
  action: 'node-pool-resize';
  cancelled: boolean;
  changed: boolean;
  cluster_id: number;
  item: TirKubernetesNodePool;
  mode: 'autoscale' | 'fixed';
  node_pool_id: number;
  waited: boolean;
}

export interface TirKubernetesNodePoolUpdateCommandResult {
  action: 'node-pool-update';
  cancelled: boolean;
  change: 'convert' | 'renewal' | 'scheduling';
  changed: boolean;
  cluster_id: number;
  item: TirKubernetesNodePool;
  node_pool_id: number;
  waited: false;
  warnings?: string[];
}

export interface TirKubernetesNodePoolDeleteCommandResult {
  action: 'node-pool-delete';
  cancelled: boolean;
  cluster_id: number;
  node_pool_id: number;
  waited: boolean;
}

export interface TirKubernetesReservedIpItem {
  id: number;
  ip_address: string;
  status: string;
}

export interface TirKubernetesReservedIpListCommandResult {
  action: 'reserved-ip-list';
  cluster_id: number;
  items: TirKubernetesReservedIpItem[];
  pool_synced: boolean;
  sync_error: string | null;
  warnings?: string[];
}

export interface TirKubernetesReservedIpAttachCommandResult {
  action: 'reserved-ip-attach';
  cluster_id: number;
  done_ids: number[];
  ip_addresses: { id: number; ip_address: string }[];
  reserved_ip_ids: number[];
}

export interface TirKubernetesReservedIpDetachCommandResult {
  action: 'reserved-ip-detach';
  cancelled: boolean;
  cluster_id: number;
  done_ids: number[];
  ip_addresses: { id: number; ip_address: string }[];
  reserved_ip_ids: number[];
}

export interface TirKubernetesMetricListCommandResult {
  action: 'metric-list';
  cluster_id: number;
  health: TirKubernetesApiClusterHealth | null;
  interval: string;
  items: TirKubernetesMetricNode[];
  node?: TirKubernetesApiMonitorNode;
  series?: Record<string, unknown>;
}

export type TirKubernetesCommandResult =
  | TirKubernetesCreateCommandResult
  | TirKubernetesDeleteCommandResult
  | TirKubernetesGetCommandResult
  | TirKubernetesKubeconfigGetCommandResult
  | TirKubernetesKubeconfigUpdateCommandResult
  | TirKubernetesListCommandResult
  | TirKubernetesMetricListCommandResult
  | TirKubernetesNodePoolCreateCommandResult
  | TirKubernetesNodePoolDeleteCommandResult
  | TirKubernetesNodePoolGetCommandResult
  | TirKubernetesNodePoolListCommandResult
  | TirKubernetesNodePoolResizeCommandResult
  | TirKubernetesNodePoolUpdateCommandResult
  | TirKubernetesPlanListCommandResult
  | TirKubernetesReservedIpAttachCommandResult
  | TirKubernetesReservedIpDetachCommandResult
  | TirKubernetesReservedIpListCommandResult
  | TirKubernetesVersionListCommandResult;

// What the commands use of the runtime.
export type TirKubernetesRuntime = Pick<
  CliRuntime,
  | 'confirm'
  | 'createTirKubernetesClient'
  | 'createTirPlanClient'
  | 'createTirReservedIpClient'
  | 'createTirVpcClient'
  | 'isInteractive'
  | 'prompt'
  | 'stderr'
  | 'store'
> & {
  pollIntervalMs?: number;
};
