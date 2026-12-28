import type { TirContextOptions } from '../../app/context-options.js';
import type { TirPlanItem } from '../plan/index.js';
import type { TirHealthChecksBody } from './health-check-types.js';

// ---- API shapes (only the fields the CLI reads) ----

export interface TirTrainingClusterApiPrice {
  committed_days?: number | null;
  currency?: string | null;
  sku_item_price_id: number;
  // "hourly" or "committed".
  sku_type: string;
  unit_price?: number | null;
}

export interface TirTrainingClusterApiSpecs {
  // Text on a plan, numbers on a cluster.
  cpu?: number | string | null;
  gpu?: number | string | null;
  gpu_card_type?: string | null;
  gpu_memory?: number | string | null;
  memory?: number | string | null;
  name?: string | null;
  series?: string | null;
  sku_id?: number | null;
  // The plan family; only the standard one, e2e, renews a committed term.
  variant?: string | null;
}

// One cluster from list or get.
export interface TirTrainingClusterApiItem {
  committed_info?: {
    end_date?: string | null;
    updation_policy?: string | null;
  } | null;
  created_at?: string | null;
  id: number;
  image_version?: {
    id: number;
    name?: string | null;
    version?: string | null;
  } | null;
  name: string;
  no_of_nodes?: number | null;
  // Only while login users are on.
  ldap_details?: {
    id?: number | null;
    mount_path?: string | null;
  } | null;
  // True as soon as login users are asked for.
  persistent_login_enabled?: boolean | null;
  // True on clusters that had login users from the start.
  ldap_by_default?: boolean | null;
  // Only on get. Some versions restart the controller on a Slurm configuration
  // change.
  chart_version?: string | null;
  // The project's slice of a private cluster; null on a plan.
  private_cloud_id?: number | null;
  // The private cluster's own name.
  private_cloud_name?: string | null;
  reserve_ip?: { id?: number; ip_address?: string | null }[] | null;
  sku_details?: {
    plan?: TirTrainingClusterApiPrice | null;
    specs?: TirTrainingClusterApiSpecs | null;
  } | null;
  // Only on get: the saved Slurm configuration and the Slurm node names a
  // partition may select.
  slurm_config?: Partial<TirTrainingClusterSlurmConfig> | null;
  slurm_config_nodes?: string[] | null;
  // Only on get. Empty or missing while the login service has no address.
  ssh_public_ip?: string | null;
  // Only on get: the login node's address on the cluster's TIR VPC.
  tir_vpc_ip?: string | null;
  ssh_keys?: { label?: string | null; pk: number }[] | null;
  // The admin user's login name and keys. When there is an admin, SSH logs
  // in as that user, not root, and these are the keys that log in.
  admin_ssh_keys?: { label?: string | null; pk: number }[] | null;
  default_admin_login?: string | null;
  // Title Case with spaces: "Initializing Worker Nodes".
  status: string;
  workers?: { ready?: number | null; total?: number | null } | null;
}

export interface TirTrainingClusterApiImage {
  description?: string;
  image_id: number;
  is_internal?: boolean;
  name: string;
  versions?: {
    // True when clusters on this version get an admin login (not root).
    default_admin?: boolean;
    description?: string;
    image_version_id: number;
    is_internal?: boolean;
    version: string;
  }[];
}

export interface TirTrainingClusterApiNode {
  // The alias, e2e_node_<n>: what scale-down and reboot take.
  node_name: string;
  slurm_node_name?: string | null;
  // Slurm's word, passed through.
  state?: string | null;
  // "Ready", "Not Ready" or "rebooting".
  status?: string | null;
  total_gpu?: number | null;
}

export interface TirTrainingClusterApiXid {
  error_code?: number | null;
  error_msg?: string | null;
}

export interface TirTrainingClusterApiMonitoring {
  gpu_current_metrics?: {
    nodes?: Record<
      string,
      {
        gpus?: Record<
          string,
          { DCGM_FI_DEV_XID_ERRORS?: TirTrainingClusterApiXid | null }
        > | null;
      }
    > | null;
  } | null;
  node_status?: { nodes?: TirTrainingClusterApiNode[] | null } | null;
}

// Values are text with two decimals, like "87.50".
export type TirTrainingClusterApiGpuMetric =
  | 'DCGM_FI_DEV_FB_USED'
  | 'DCGM_FI_DEV_GPU_TEMP'
  | 'DCGM_FI_DEV_GPU_UTIL'
  | 'DCGM_FI_DEV_POWER_USAGE';

export type TirTrainingClusterApiGpuValues = Partial<
  Record<TirTrainingClusterApiGpuMetric, string | null>
>;

// Times are clock times in India, without a date.
export interface TirTrainingClusterApiSeries {
  time_series: string[];
  value_series: (string | null)[];
}

// One series per metric for each node, the average of its GPUs.
export type TirTrainingClusterApiGpuSeries = Record<
  string,
  Record<TirTrainingClusterApiGpuMetric, TirTrainingClusterApiSeries>
>;

export type TirTrainingClusterApiJobSeries = Record<
  TirTrainingClusterApiJobMetric,
  TirTrainingClusterApiSeries
>;

// The monitoring route with the jobs.
export interface TirTrainingClusterApiOverview {
  // {} when the cluster has no nodes.
  gpu_current_metrics: {
    // Over every GPU of the cluster; {} when none reports.
    avg_metrics?: TirTrainingClusterApiGpuValues;
    nodes?: Record<
      string,
      {
        gpus: Record<string, TirTrainingClusterApiGpuValues>;
        // GB on each GPU; 0 when unknown.
        per_gpu_memory: number;
      }
    >;
  };
  node_status: {
    // Nodes per Slurm state; {} when Slurm did not answer.
    nodes_status_count: Partial<Record<string, number>>;
  };
  // {} when Slurm did not answer.
  slurm_jobs: {
    job_graphs?: TirTrainingClusterApiJobSeries;
    job_status_count?: Partial<Record<string, number>>;
  };
}

export interface TirTrainingClusterApiJob {
  gpus?: number | string | null;
  job_id: number;
  job_name?: string | null;
  nodes?: string | null;
  partition?: string | null;
  priority?: number | null;
  run_time?: string | null;
  state?: string | null;
  time_limit?: string | null;
  user?: string | null;
}

export type TirTrainingClusterApiJobMetric =
  'slurm_jobs_cpus_alloc' | 'slurm_jobs_pending' | 'slurm_jobs_running';

export interface TirTrainingClusterApiJobs {
  job_status_count?: Record<string, number> | null;
  jobs?: TirTrainingClusterApiJob[] | null;
}

export interface TirTrainingClusterApiStorage {
  id: number;
  is_mounted?: boolean | null;
  is_persistent_storage?: boolean | null;
  mount_path?: string | null;
  name: string;
}

export type TirTrainingClusterStorageType = 'dataset' | 'pfs' | 'sfs';

// A partition as Slurm reports it.
export interface TirTrainingClusterApiPartition {
  default_time?: string | null;
  max_time?: string | null;
  no_nodes?: number | null;
  // Slurm's compact list, like slinky-[0-3].
  nodes?: string | null;
  partition_name: string;
  state?: string | null;
}

export interface TirTrainingClusterApiPod {
  // The console's short name, like worker-0 or slurm-login.
  alias: string;
  name: string;
}

// The Slurm configuration as the API stores it, and as the CLI reads and
// prints it.
export interface TirTrainingClusterSlurmPartition {
  default_time: string;
  enabled: boolean;
  extra_config: string;
  max_time: string;
  name: string;
  // Slurm node names; ["ALL"] is every node.
  nodes: string[];
  state: string;
}

export interface TirTrainingClusterSlurmConfig {
  controller_epilog_script: string;
  controller_prolog_script: string;
  default_partition: string;
  extra_slurm_conf: string;
  partitions: TirTrainingClusterSlurmPartition[];
  worker_epilog_script: string;
  worker_prolog_script: string;
}

export interface TirTrainingClusterMountBody {
  id: number;
  mount_path: string;
  name: string;
}

// Where the nodes come from: a plan, or a private cluster.
export type TirTrainingClusterPlacement =
  | {
      committed_instance_policy: string;
      next_sku_item_price_id: number | null;
      sku_id: number;
      sku_item_price_id: number;
    }
  | { local_storage_ids?: number[]; private_cloud_id: number };

export type TirTrainingClusterCreateBody = TirTrainingClusterPlacement & {
  dataset_mount_list: TirTrainingClusterMountBody[];
  // Only when checks are asked for.
  health_checks?: TirHealthChecksBody;
  image_version_id: number;
  lifecycle_script: string;
  name: string;
  no_of_nodes: number;
  pfs_mount_list: TirTrainingClusterMountBody[];
  script_added: boolean;
  security_group_id: number;
  sfs_mount_list: TirTrainingClusterMountBody[];
  // Only when --slurm-config-file is given.
  slurm_config?: Partial<TirTrainingClusterSlurmConfig>;
  // The keys go to the admin user when the image has one, else to root.
  admin_ssh_key_ids: number[];
  ssh_key_ids: number[];
  // The SFS that holds each user's home directory; one of sfs_mount_list.
  home_dir_sfs_id: number;
};

// ---- Output ----

export type TirPostCommitBehavior = 'auto-renew' | 'delete' | 'hourly';

export interface TirTrainingClusterItem {
  // On a private cluster the type is private-cluster and the rest is null:
  // the private cluster is what is billed.
  billing: {
    billing_type: string | null;
    committed_days: number | null;
    committed_until: string | null;
    currency: string | null;
    plan_id: number | null;
    post_commit_behavior: TirPostCommitBehavior | null;
    unit_price: number | null;
  };
  created_at: string | null;
  id: number;
  image: {
    name: string | null;
    version: string | null;
    version_id: number;
  } | null;
  name: string;
  nodes: number | null;
  plan: {
    gpu: { count: number | null; memory: string | null; type: string } | null;
    memory: string | null;
    name: string | null;
    vcpu: number | null;
  };
  // null on a plan.
  private_cluster_name: string | null;
  // get and create --wait only.
  ssh?: {
    commands: string[];
    public_ip: string | null;
    reserved_ips: string[];
    // On the TIR VPC; reachable only from it.
    vpc_ip: string | null;
  };
  ssh_keys?: TirTrainingClusterSshKey[];
  status: string;
  workers: { ready: number; total: number };
}

export interface TirTrainingClusterSshKey {
  id: number;
  label: string;
}

export type TirTrainingClusterPlanItem = TirPlanItem;

export interface TirTrainingClusterImageItem {
  description: string;
  image_id: number;
  image_name: string;
  version: string;
  version_id: number;
}

export interface TirTrainingClusterNodeItem {
  gpu: { total: number | null };
  name: string;
  slurm_name: string | null;
  state: string | null;
  status: string | null;
  xid_errors: { code: number; gpu: string; message: string }[];
}

export interface TirTrainingClusterJobItem {
  gpus: number | string | null;
  job_id: number;
  name: string;
  nodes: string | null;
  partition: string | null;
  platform_health_check: boolean;
  priority: number | null;
  run_time: string | null;
  state: string | null;
  time_limit: string | null;
  user: string | null;
}

export interface TirTrainingClusterPartitionItem {
  default: boolean;
  default_time: string | null;
  enabled: boolean;
  // Known to Slurm now; false for a saved partition Slurm does not show
  // (disabled, or none of its nodes left).
  live: boolean;
  max_time: string | null;
  name: string;
  node_count: number | null;
  nodes: string[];
  // Managed by the platform: it cannot be changed or deleted.
  platform: boolean;
  state: string | null;
}

export interface TirTrainingClusterSecurityGroupItem {
  id: number;
  name: string;
}

export interface TirTrainingClusterStorageItem {
  holds_login_homes: boolean;
  id: number;
  mount_path: string | null;
  name: string;
  read_only: boolean;
}

// ---- Options ----

export type TirTrainingClusterContextOptions = TirContextOptions;

export interface TirTrainingClusterForceOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirTrainingClusterWaitOptions extends TirTrainingClusterForceOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirTrainingClusterBillingOptions {
  billingType?: string;
  committedPlanId?: string;
  postCommitBehavior?: string;
}

export interface TirTrainingClusterCreateOptions
  extends TirTrainingClusterWaitOptions, TirTrainingClusterBillingOptions {
  datasetId: string[];
  healthCheck?: string[];
  healthCheckPreset?: string;
  imageVersionId: string;
  lifecycleScriptFile?: string;
  localStorageId?: string[];
  name: string;
  nodes: string;
  pfsId: string[];
  planId?: string;
  privateClusterId?: string;
  securityGroupId?: string;
  homeSfsId?: string;
  sfsId: string[];
  slurmConfigFile?: string;
  sshKeyId: string[];
}

export interface TirTrainingClusterScaleOptions extends TirTrainingClusterWaitOptions {
  nodes: string;
  removeNodeName: string[];
}

export interface TirTrainingClusterRestartOptions extends TirTrainingClusterForceOptions {
  scope: string;
}

export interface TirTrainingClusterUpdateOptions
  extends TirTrainingClusterForceOptions, TirTrainingClusterBillingOptions {
  imageVersionId?: string;
}

export interface TirTrainingClusterSshKeyOptions extends TirTrainingClusterForceOptions {
  sshKeyId: string[];
}

export interface TirTrainingClusterNodeRebootOptions extends TirTrainingClusterForceOptions {
  nodeName: string;
}

// --sfs-id, --pfs-id or --dataset-id, by the storage type.
export interface TirTrainingClusterStorageOptions extends TirTrainingClusterForceOptions {
  datasetId?: string[];
  pfsId?: string[];
  sfsId?: string[];
}

export interface TirTrainingClusterSlurmConfigOptions extends TirTrainingClusterForceOptions {
  slurmConfigFile: string;
}

export interface TirTrainingClusterPartitionOptions extends TirTrainingClusterForceOptions {
  default?: boolean;
  defaultTime?: string;
  disable?: boolean;
  enable?: boolean;
  extraConfig?: string;
  maxTime?: string;
  name: string;
  nodeName?: string[];
  state?: string;
}

export interface TirTrainingClusterLogOptions extends TirContextOptions {
  // A number, or all.
  lines?: string;
  replicaName?: string;
  seconds?: string;
}

export interface TirTrainingClusterMetricOptions extends TirContextOptions {
  nodeName?: string[];
}

export interface TirTrainingClusterMetricGetOptions extends TirTrainingClusterMetricOptions {
  interval: string;
  metric: string;
}

export interface TirTrainingClusterSecurityGroupOptions extends TirTrainingClusterForceOptions {
  securityGroupId: string[];
}

export interface TirTrainingClusterReservedIpOptions extends TirTrainingClusterForceOptions {
  reservedIpId: string;
}

export interface TirTrainingClusterVpcIpOptions extends TirTrainingClusterForceOptions {
  vpcIpId: string;
}

export interface TirTrainingClusterVpcOptions extends TirTrainingClusterForceOptions {
  vpcId: string;
}

// The TIR VPC the login node is on.
export interface TirTrainingClusterApiVpc {
  // null until the login node holds it.
  login_ip_address: string | null;
  status: string;
  subnet_cidr?: string | null;
  vpc_id: number;
  vpc_name: string;
}

export interface TirTrainingClusterAlertOptions extends TirTrainingClusterForceOptions {
  alertId: string[];
}

// An alert rule attached to a cluster.
export interface TirTrainingClusterApiAlert {
  alert: {
    id: number;
    metric_type: string;
    metric_type_unit: string | null;
    name: string;
    operator: string;
    severity: string;
    threshold_value: number | null;
  };
  // The attachment's id.
  id: number;
}

// ---- Results ----

export interface TirTrainingClusterPlanListResult {
  action: 'plan-list';
  items: TirTrainingClusterPlanItem[];
  // For the empty-list message; not in --json.
  location: string;
}

export interface TirTrainingClusterImageListResult {
  action: 'image-list';
  items: TirTrainingClusterImageItem[];
}

export interface TirTrainingClusterListResult {
  action: 'list';
  items: TirTrainingClusterItem[];
}

export interface TirTrainingClusterGetResult {
  action: 'get';
  item: TirTrainingClusterItem;
}

export interface TirTrainingClusterCreateResult {
  action: 'create';
  billing: {
    billing_type: 'committed' | 'hourly' | 'private-cluster';
    committed_plan_id?: number;
    post_commit_behavior?: TirPostCommitBehavior;
  };
  cancelled: boolean;
  items: TirTrainingClusterItem[];
  security_group_id: number;
  waited: boolean;
  warnings?: string[];
}

export interface TirTrainingClusterDeleteResult {
  action: 'delete';
  cancelled: boolean;
  message?: string;
  training_cluster_id: number;
  waited: false;
}

interface StateResult {
  cancelled: boolean;
  changed: boolean;
  item: TirTrainingClusterItem | null;
  training_cluster_id: number;
  waited: boolean;
}

export interface TirTrainingClusterTerminateResult extends StateResult {
  action: 'terminate';
}

export interface TirTrainingClusterScaleResult extends StateResult {
  action: 'scale';
  nodes: { after: number; before: number };
  removed_node_names: string[];
}

export interface TirTrainingClusterRestartResult extends StateResult {
  action: 'restart';
  scope: string;
}

export interface TirTrainingClusterUpdateResult extends StateResult {
  action: 'update';
  change: 'billing' | 'image';
}

export interface TirTrainingClusterSshKeyResult {
  action: 'ssh-key-attach' | 'ssh-key-detach';
  // Detach only: it can prompt.
  cancelled?: boolean;
  done_ids: number[];
  // The keys on the cluster afterwards, for the human message; not in
  // --json.
  keys: TirTrainingClusterSshKey[];
  ssh_key_ids: number[];
  training_cluster_id: number;
  warnings?: string[];
}

export interface TirTrainingClusterNodeListResult {
  action: 'node-list';
  items: TirTrainingClusterNodeItem[];
  training_cluster_id: number;
}

export interface TirTrainingClusterNodeRebootResult {
  action: 'node-reboot';
  cancelled: boolean;
  node_name: string;
  training_cluster_id: number;
}

export interface TirTrainingClusterJobListResult {
  action: 'job-list';
  counts: Record<string, number>;
  items: TirTrainingClusterJobItem[];
  training_cluster_id: number;
}

export interface TirTrainingClusterStorageListResult {
  action: 'dataset-list' | 'pfs-list' | 'sfs-list';
  items: TirTrainingClusterStorageItem[];
  training_cluster_id: number;
}

// --json prints ids as <type>_ids (sfs_ids, pfs_ids, dataset_ids).
export interface TirTrainingClusterStorageChangeResult {
  action:
    | 'dataset-attach'
    | 'dataset-detach'
    | 'pfs-attach'
    | 'pfs-detach'
    | 'sfs-attach'
    | 'sfs-detach';
  // Detach only: it can prompt.
  cancelled?: boolean;
  done_ids: number[];
  ids: number[];
  training_cluster_id: number;
  type: TirTrainingClusterStorageType;
}

export interface TirTrainingClusterReconfigureResult extends StateResult {
  action: 'reconfigure';
}

export interface TirTrainingClusterSlurmConfigGetResult {
  action: 'slurm-config-get';
  item: TirTrainingClusterSlurmConfig;
  training_cluster_id: number;
}

export interface TirTrainingClusterSlurmConfigUpdateResult {
  action: 'slurm-config-update';
  cancelled: boolean;
  changed: boolean;
  item: TirTrainingClusterSlurmConfig;
  training_cluster_id: number;
}

export interface TirTrainingClusterPartitionListResult {
  action: 'partition-list';
  items: TirTrainingClusterPartitionItem[];
  training_cluster_id: number;
}

export interface TirTrainingClusterPartitionChangeResult {
  action: 'partition-add' | 'partition-update';
  changed: boolean;
  // The partition as saved, and whether it is the default.
  item: TirTrainingClusterSlurmPartition & { default: boolean };
  training_cluster_id: number;
  warnings?: string[];
}

export interface TirTrainingClusterPartitionRemoveResult {
  action: 'partition-remove';
  cancelled: boolean;
  name: string;
  training_cluster_id: number;
  waited: false;
}

export interface TirTrainingClusterLogListResult {
  action: 'log-list';
  lines: string[];
  // The replica shown, null when the cluster reports none.
  replica: string | null;
  replicas: string[];
  training_cluster_id: number;
}

export interface TirTrainingClusterMetricItem {
  // null for a figure of the whole node or cluster.
  gpu: string | null;
  label: string;
  metric: string;
  // null for a figure of the whole cluster.
  node: string | null;
  unit: string;
  value: number | null;
}

export interface TirTrainingClusterMetricListResult {
  action: 'metric-list';
  interval: string;
  items: TirTrainingClusterMetricItem[];
  training_cluster_id: number;
  warnings?: string[];
}

export interface TirTrainingClusterMetricPoint {
  label: string;
  time: string | null;
  value: number | null;
}

export interface TirTrainingClusterMetricGetResult {
  action: 'metric-get';
  interval: string;
  // One series per node; a job metric has one, with node null.
  items: { node: string | null; points: TirTrainingClusterMetricPoint[] }[];
  metric: string;
  training_cluster_id: number;
  unit: string;
}

export interface TirTrainingClusterSecurityGroupListResult {
  action: 'security-group-list';
  items: TirTrainingClusterSecurityGroupItem[];
  training_cluster_id: number;
}

export interface TirTrainingClusterSecurityGroupChangeResult {
  action: 'security-group-attach' | 'security-group-detach';
  // Detach only: it can prompt.
  cancelled?: boolean;
  done_ids: number[];
  security_group_ids: number[];
  training_cluster_id: number;
  warnings?: string[];
}

export interface TirTrainingClusterReservedIpChangeResult {
  action: 'reserved-ip-attach' | 'reserved-ip-detach';
  // Detach only: it can prompt.
  cancelled?: boolean;
  done_ids: number[];
  reserved_ip_ids: number[];
  training_cluster_id: number;
}

export interface TirTrainingClusterVpcIpItem {
  // idle, connecting, connected or connection_failed.
  connection_status: string | null;
  // The address the cluster's outgoing traffic to the VPC comes from.
  egress_ip: string | null;
  id: number;
  ip_address: string;
  vpc_name: string | null;
}

export interface TirTrainingClusterVpcIpListResult {
  action: 'vpc-ip-list';
  items: TirTrainingClusterVpcIpItem[];
  training_cluster_id: number;
}

export interface TirTrainingClusterVpcIpChangeResult {
  action: 'vpc-ip-detach';
  cancelled: boolean;
  done_ids: number[];
  training_cluster_id: number;
  vpc_ip_ids: number[];
}

export interface TirTrainingClusterVpcItem {
  id: number;
  name: string;
  // The login node's fixed address on the VPC.
  private_ip: string | null;
  status: string;
  subnet_cidr: string | null;
}

export interface TirTrainingClusterVpcGetResult {
  action: 'vpc-get';
  item: TirTrainingClusterVpcItem | null;
  training_cluster_id: number;
}

export interface TirTrainingClusterVpcChangeResult {
  action: 'vpc-attach' | 'vpc-detach';
  cancelled: boolean;
  done_ids: number[];
  private_ip: string | null;
  training_cluster_id: number;
  vpc_ids: number[];
}

export interface TirTrainingClusterAlertItem {
  // The alert rule's id, as in tir alert list.
  id: number;
  metric: string;
  name: string;
  operator: string;
  severity: string;
  threshold: number | null;
  unit: string | null;
}

export interface TirTrainingClusterAlertListResult {
  action: 'alert-list';
  items: TirTrainingClusterAlertItem[];
  training_cluster_id: number;
}

export interface TirTrainingClusterAlertChangeResult {
  action: 'alert-attach' | 'alert-detach';
  alert_ids: number[];
  // Detach only: it can prompt.
  cancelled?: boolean;
  done_ids: number[];
  training_cluster_id: number;
}

export type TirTrainingClusterCommandResult =
  | TirTrainingClusterAlertChangeResult
  | TirTrainingClusterAlertListResult
  | TirTrainingClusterVpcIpChangeResult
  | TirTrainingClusterVpcIpListResult
  | TirTrainingClusterVpcChangeResult
  | TirTrainingClusterVpcGetResult
  | TirTrainingClusterCreateResult
  | TirTrainingClusterDeleteResult
  | TirTrainingClusterGetResult
  | TirTrainingClusterImageListResult
  | TirTrainingClusterJobListResult
  | TirTrainingClusterListResult
  | TirTrainingClusterNodeListResult
  | TirTrainingClusterLogListResult
  | TirTrainingClusterMetricGetResult
  | TirTrainingClusterMetricListResult
  | TirTrainingClusterNodeRebootResult
  | TirTrainingClusterPartitionChangeResult
  | TirTrainingClusterPartitionRemoveResult
  | TirTrainingClusterPartitionListResult
  | TirTrainingClusterPlanListResult
  | TirTrainingClusterReconfigureResult
  | TirTrainingClusterReservedIpChangeResult
  | TirTrainingClusterScaleResult
  | TirTrainingClusterRestartResult
  | TirTrainingClusterSecurityGroupChangeResult
  | TirTrainingClusterSecurityGroupListResult
  | TirTrainingClusterSlurmConfigGetResult
  | TirTrainingClusterSlurmConfigUpdateResult
  | TirTrainingClusterSshKeyResult
  | TirTrainingClusterStorageChangeResult
  | TirTrainingClusterStorageListResult
  | TirTrainingClusterTerminateResult
  | TirTrainingClusterUpdateResult;
