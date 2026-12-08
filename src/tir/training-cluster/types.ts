import type { TirContextOptions } from '../../app/context-options.js';
import type { TirPlanItem } from '../plan/index.js';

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
  cpu?: string | null;
  gpu?: string | null;
  gpu_card_type?: string | null;
  gpu_memory?: string | null;
  memory?: string | null;
  name?: string | null;
  series?: string | null;
  sku_id?: number | null;
  // "e2e" or "indiaai".
  variant?: string | null;
}

// One cluster from list or get. created_by and the internal fields are
// never read.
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
  private_cloud_id?: number | null;
  reserve_ip?: { ip_address?: string | null }[] | null;
  sku_details?: {
    plan?: TirTrainingClusterApiPrice | null;
    specs?: TirTrainingClusterApiSpecs | null;
  } | null;
  // Only on get. Empty or missing while the login service has no address.
  ssh_public_ip?: string | null;
  ssh_keys?: { label?: string | null; pk: number }[] | null;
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
    description?: string;
    image_version_id: number;
    is_internal?: boolean;
    version: string;
  }[];
}

export interface TirTrainingClusterApiNode {
  available_gpu?: number | null;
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

export interface TirTrainingClusterMountBody {
  id: number;
  mount_path: string;
  name: string;
}

export interface TirTrainingClusterCreateBody {
  committed_instance_policy: string;
  dataset_mount_list: TirTrainingClusterMountBody[];
  image_version_id: number;
  lifecycle_script: string;
  name: string;
  next_sku_item_price_id: number | null;
  no_of_nodes: number;
  pfs_mount_list: TirTrainingClusterMountBody[];
  script_added: boolean;
  security_group_id: number;
  sfs_mount_list: TirTrainingClusterMountBody[];
  sku_id: number;
  sku_item_price_id: number;
  ssh_key_ids: number[];
}

// ---- Output ----

export type TirPostCommitBehavior = 'auto-renew' | 'delete' | 'hourly';

export interface TirTrainingClusterItem {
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
  // get and create --wait only.
  ssh?: {
    commands: string[];
    public_ip: string | null;
    reserved_ips: string[];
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
  gpu: { available: number | null; total: number | null };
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
  imageVersionId: string;
  lifecycleScriptFile?: string;
  name: string;
  nodes: string;
  pfsId: string[];
  planId?: string;
  securityGroupId?: string;
  sfsId: string[];
  sshKeyId: string[];
}

export interface TirTrainingClusterResizeOptions extends TirTrainingClusterWaitOptions {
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
    billing_type: 'committed' | 'hourly';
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

export interface TirTrainingClusterResizeResult extends StateResult {
  action: 'resize';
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

export type TirTrainingClusterCommandResult =
  | TirTrainingClusterCreateResult
  | TirTrainingClusterDeleteResult
  | TirTrainingClusterGetResult
  | TirTrainingClusterImageListResult
  | TirTrainingClusterJobListResult
  | TirTrainingClusterListResult
  | TirTrainingClusterNodeListResult
  | TirTrainingClusterNodeRebootResult
  | TirTrainingClusterPlanListResult
  | TirTrainingClusterResizeResult
  | TirTrainingClusterRestartResult
  | TirTrainingClusterSshKeyResult
  | TirTrainingClusterStorageChangeResult
  | TirTrainingClusterStorageListResult
  | TirTrainingClusterTerminateResult
  | TirTrainingClusterUpdateResult;
