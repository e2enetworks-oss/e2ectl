import type { TirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import type { ResolvedTirCredentials } from '../../config/index.js';
import type { TirImageItem } from '../image/index.js';
import type {
  TirComputeRef,
  TirNotebookApiItem,
  TirNotebookClient,
  TirNotebookItem,
  TirPostCommitBehavior
} from '../notebook/index.js';
import type { TirPlanItem } from '../plan/index.js';
import type { TirPrivateClusterLaunchOptions } from '../private-cluster/index.js';

export type TirContainerContextOptions = TirContextOptions;

// What the container commands use of the runtime: the runtime itself, so
// isInteractive is read when a command runs.
export type TirContainerRuntime = Pick<
  CliRuntime,
  | 'confirm'
  | 'createTirAlertClient'
  | 'createTirDatasetClient'
  | 'createTirImageClient'
  | 'createTirNotebookClient'
  | 'createTirPfsClient'
  | 'createTirPlanClient'
  | 'createTirPrivateClusterClient'
  | 'createTirRegistryClient'
  | 'createTirReservedIpClient'
  | 'createTirSecurityGroupClient'
  | 'createTirSshKeyClient'
  | 'isInteractive'
  | 'prompt'
  | 'stderr'
  | 'store'
> & {
  // Test-only: how often a --wait polls, in milliseconds.
  pollIntervalMs?: number;
};

// running: create, start, upgrade, a stopped convert. restarted: restart,
// and an image change or restore on a running container. stopped: stop.
export type ContainerGoal = 'restarted' | 'running' | 'stopped';

export interface ContainerContext {
  client: TirNotebookClient;
  credentials: ResolvedTirCredentials;
  ref: TirComputeRef;
}

// One write on one container, after the guard read.
export interface ContainerTask extends ContainerContext {
  confirm(force: boolean | undefined, question: string): Promise<boolean>;
  raw: TirNotebookApiItem;
  runtime: TirContainerRuntime;
  timeoutMs: number | undefined;
  wait(goal: ContainerGoal): Promise<TirNotebookItem>;
}

export interface TirContainerWaitOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirContainerForceOptions {
  force?: boolean;
}

export interface TirContainerPlanListOptions extends TirContextOptions {
  imageVersionId?: string;
}

// Exactly one image source: a pre-built version, a private registry image,
// or a public image.
export interface TirContainerImageOptions {
  imageVersionId?: string;
  jupyterlab?: boolean;
  publicImage?: string;
  registryId?: string;
  registryImage?: string;
}

export interface TirContainerBillingOptions {
  billingType?: 'committed' | 'hourly';
  committedPlanId?: string;
  postCommitBehavior?: TirPostCommitBehavior;
}

export interface TirContainerCreateOptions
  extends
    TirContextOptions,
    TirContainerImageOptions,
    TirContainerBillingOptions,
    TirContainerForceOptions,
    TirContainerWaitOptions,
    TirPrivateClusterLaunchOptions {
  addOn?: string[];
  datasetId?: string[];
  disk?: string;
  encryptDisk?: boolean;
  name: string;
  pfsId?: string;
  pfsReadOnly?: boolean;
  // Required unless --private-cluster-id.
  planId?: string;
  reservedIpId?: string;
  securityGroupId?: string;
  sfsId?: string;
  sshKeyId?: string[];
  startupScriptId?: string[];
}

export interface TirContainerUpdateOptions
  extends
    TirContextOptions,
    TirContainerImageOptions,
    TirContainerBillingOptions,
    TirContainerForceOptions,
    TirContainerWaitOptions {
  addOn?: string[];
  name?: string;
}

export interface TirContainerUpgradeOptions
  extends
    TirContextOptions,
    TirContainerBillingOptions,
    TirContainerForceOptions,
    TirContainerWaitOptions {
  planId: string;
}

export interface TirContainerResizeOptions extends TirContextOptions {
  disk: string;
}

export interface TirContainerStateOptions
  extends
    TirContextOptions,
    TirContainerForceOptions,
    TirContainerWaitOptions {}

export interface TirContainerDeleteOptions
  extends TirContextOptions, TirContainerForceOptions {
  reservePublicIp?: boolean;
}

export interface TirContainerLogOptions extends TirContextOptions {
  lines?: string;
  seconds?: string;
}

export interface TirContainerMetricOptions extends TirContextOptions {
  interval?: string;
}

export interface TirSavedImageCreateOptions
  extends TirContextOptions, TirContainerWaitOptions {
  name: string;
  registryId: string;
  tag?: string;
}

export interface TirSavedImageRestoreOptions
  extends
    TirContextOptions,
    TirContainerForceOptions,
    TirContainerWaitOptions {}

export type TirSavedImageDeleteOptions = TirContainerStateOptions;

export interface TirContainerSshKeyOptions
  extends TirContextOptions, TirContainerForceOptions {
  all?: boolean;
  sshKeyId?: string[];
}

export interface TirContainerSecurityGroupIdsOptions
  extends TirContextOptions, TirContainerForceOptions {
  securityGroupId?: string[];
}

export interface TirContainerReservedIpIdsOptions
  extends TirContextOptions, TirContainerForceOptions {
  reservedIpId?: string;
}

export type TirContainerPublicIpDetachOptions = TirContainerForceOptions &
  TirContextOptions;

export interface TirContainerDatasetIdsOptions
  extends TirContextOptions, TirContainerForceOptions {
  datasetId?: string[];
}

export interface TirContainerSfsIdsOptions
  extends TirContextOptions, TirContainerForceOptions {
  sfsId?: string[];
}

export interface TirContainerPfsIdsOptions
  extends TirContextOptions, TirContainerForceOptions {
  pfsId?: string[];
  pfsReadOnly?: boolean;
}

export interface TirContainerStartupScriptIdsOptions
  extends TirContextOptions, TirContainerForceOptions {
  startupScriptId?: string[];
}

export interface TirContainerAlertIdsOptions
  extends TirContextOptions, TirContainerForceOptions {
  alertId?: string[];
}

export interface TirContainerVpcIpAttachOptions
  extends TirContextOptions, TirContainerWaitOptions {
  vpcIpId?: string;
}

export interface TirContainerVpcIpDetachOptions
  extends TirContextOptions, TirContainerForceOptions {
  vpcIpId?: string;
}

// One attach/detach command's ids under the side's own key, plus the ids
// that already went through when a later call failed.
interface TirContainerAttachBase {
  cancelled?: boolean;
  done_ids: number[];
  container_id: number;
  warnings?: string[];
}

export interface TirContainerSshKeyAttachResult extends TirContainerAttachBase {
  action: 'ssh-key-attach' | 'ssh-key-detach';
  ssh_key_ids: number[];
}

export interface TirContainerSecurityGroupAttachResult extends TirContainerAttachBase {
  action: 'security-group-attach' | 'security-group-detach';
  security_group_ids: number[];
}

export interface TirContainerReservedIpAttachResult extends TirContainerAttachBase {
  action: 'reserved-ip-attach' | 'reserved-ip-detach';
  reserved_ip_ids: number[];
}

export interface TirContainerDatasetAttachResult extends TirContainerAttachBase {
  action: 'dataset-attach' | 'dataset-detach';
  dataset_ids: number[];
}

export interface TirContainerSfsAttachResult extends TirContainerAttachBase {
  action: 'sfs-attach' | 'sfs-detach';
  mounts?: { id: number; path: string }[];
  sfs_ids: number[];
}

export interface TirContainerPfsAttachResult extends TirContainerAttachBase {
  action: 'pfs-attach' | 'pfs-detach';
  mounts?: { id: number; path: string }[];
  pfs_ids: number[];
  read_only?: boolean;
}

export interface TirContainerStartupScriptAttachResult extends TirContainerAttachBase {
  action: 'startup-script-attach' | 'startup-script-detach';
  startup_script_ids: number[];
}

// connection_status (attach only) is the VPC IP's, in lower case:
// connecting, connected, connection_failed or idle.
export interface TirContainerVpcIpAttachResult extends TirContainerAttachBase {
  action: 'vpc-ip-attach' | 'vpc-ip-detach';
  connection_status?: string | null;
  vpc_ip_ids: number[];
  waited?: boolean;
}

export interface TirContainerAlertAttachResult extends TirContainerAttachBase {
  action: 'alert-attach' | 'alert-detach';
  alert_ids: number[];
}

export interface TirContainerPublicIpDetachResult {
  action: 'public-ip-detach';
  cancelled: boolean;
  container_id: number;
}

export interface TirContainerSecurityGroupItem {
  id: number;
  name: string;
}

export interface TirContainerSecurityGroupListResult {
  action: 'security-group-list';
  container_id: number;
  items: TirContainerSecurityGroupItem[];
}

export interface TirContainerDatasetItem {
  id: number;
  mount_path: string;
  name: string;
}

export interface TirContainerDatasetListResult {
  action: 'dataset-list';
  container_id: number;
  items: TirContainerDatasetItem[];
}

export interface TirContainerSfsItem {
  id: number;
  mount_path: string | null;
  name: string;
}

export interface TirContainerSfsListResult {
  action: 'sfs-list';
  container_id: number;
  items: TirContainerSfsItem[];
}

export interface TirContainerPfsItem {
  id: number;
  mount_path: string | null;
  name: string;
  read_only: boolean;
}

export interface TirContainerPfsListResult {
  action: 'pfs-list';
  container_id: number;
  items: TirContainerPfsItem[];
}

export interface TirContainerAlertItem {
  alert_id: number;
  attachment_id: number;
  name: string;
}

export interface TirContainerAlertListResult {
  action: 'alert-list';
  container_id: number;
  items: TirContainerAlertItem[];
}

export type TirContainerAttachResult =
  | TirContainerAlertAttachResult
  | TirContainerDatasetAttachResult
  | TirContainerPfsAttachResult
  | TirContainerPublicIpDetachResult
  | TirContainerReservedIpAttachResult
  | TirContainerSecurityGroupAttachResult
  | TirContainerSfsAttachResult
  | TirContainerSshKeyAttachResult
  | TirContainerStartupScriptAttachResult
  | TirContainerVpcIpAttachResult;

export type TirContainerAttachListResult =
  | TirContainerAlertListResult
  | TirContainerDatasetListResult
  | TirContainerPfsListResult
  | TirContainerSecurityGroupListResult
  | TirContainerSfsListResult;

export interface TirContainerBilling {
  billing_type: 'committed';
  committed_plan_id: number;
  post_commit_behavior: TirPostCommitBehavior;
}

export interface TirSavedImageItem {
  created_at: string | null;
  id: number;
  name: string;
  registry_id: number | null;
  registry_namespace: string | null;
  size_mb: number | null;
  // building, pushing, succeeded, failed or not_found.
  status: string;
  tag: string | null;
}

export interface TirContainerMetric {
  name: string;
  unit: string;
  value: number | null;
}

export interface TirContainerImageListCommandResult {
  action: 'image-list';
  items: TirImageItem[];
}

export interface TirContainerPlanListCommandResult {
  action: 'plan-list';
  image_version_id: number | null;
  items: TirPlanItem[];
}

export interface TirContainerListCommandResult {
  action: 'list';
  items: TirNotebookItem[];
}

export interface TirContainerGetCommandResult {
  action: 'get';
  item: TirNotebookItem;
}

export interface TirContainerCreateCommandResult {
  action: 'create';
  billing?: TirContainerBilling;
  cancelled: boolean;
  items: TirNotebookItem[];
  security_group_id?: number;
  waited: boolean;
  warnings?: string[];
}

export type TirContainerUpdateChange =
  'add_ons' | 'billing' | 'image' | 'name' | 'post_commit_behavior';

// start, stop, restart, update, upgrade and resize.
export interface TirContainerStateCommandResult {
  action: 'resize' | 'restart' | 'start' | 'stop' | 'update' | 'upgrade';
  billing?: TirContainerBilling;
  cancelled?: boolean;
  change?: TirContainerUpdateChange;
  changed: boolean;
  disk_size_gb?: number;
  container_id: number;
  item: TirNotebookItem;
  waited: boolean;
  warnings?: string[];
}

export interface TirContainerDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  container_id: number;
  reserved_public_ip: string | null;
  waited: false;
}

export interface TirContainerLogListCommandResult {
  action: 'log-list';
  container_id: number;
  items: { line: string }[];
}

export interface TirContainerEventListCommandResult {
  action: 'event-list';
  container_id: number;
  items: {
    age: string | null;
    message: string | null;
    reason: string | null;
    type: string | null;
  }[];
}

export interface TirContainerMetricListCommandResult {
  action: 'metric-list';
  container_id: number;
  interval: string | null;
  items: TirContainerMetric[];
}

export interface TirSavedImageListCommandResult {
  action: 'saved-image-list';
  container_id: number;
  items: TirSavedImageItem[];
}

export interface TirSavedImageCreateCommandResult {
  action: 'saved-image-create';
  container_id: number;
  items: TirSavedImageItem[];
  waited: boolean;
}

export interface TirSavedImageRestoreCommandResult {
  action: 'saved-image-restore';
  cancelled: boolean;
  changed: boolean;
  container_id: number;
  item: TirNotebookItem | null;
  saved_image_id: number;
  waited: boolean;
  warnings?: string[];
}

export interface TirSavedImageDeleteCommandResult {
  action: 'saved-image-delete';
  cancelled: boolean;
  container_id: number;
  saved_image_id: number;
  waited: false;
}

export type TirContainerCommandResult =
  | TirContainerAttachListResult
  | TirContainerAttachResult
  | TirContainerCreateCommandResult
  | TirContainerDeleteCommandResult
  | TirContainerEventListCommandResult
  | TirContainerGetCommandResult
  | TirContainerImageListCommandResult
  | TirContainerListCommandResult
  | TirContainerLogListCommandResult
  | TirContainerMetricListCommandResult
  | TirContainerPlanListCommandResult
  | TirContainerStateCommandResult
  | TirSavedImageCreateCommandResult
  | TirSavedImageDeleteCommandResult
  | TirSavedImageListCommandResult
  | TirSavedImageRestoreCommandResult;
