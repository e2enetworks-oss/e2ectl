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

export type TirVmContextOptions = TirContextOptions;

// What the VM commands use of the runtime. `isInteractive` is read when a
// command runs, so --json turns prompts off.
export type TirVmRuntime = Pick<
  CliRuntime,
  | 'confirm'
  | 'createTirAlertClient'
  | 'createTirDatasetClient'
  | 'createTirImageClient'
  | 'createTirNotebookClient'
  | 'createTirPlanClient'
  | 'createTirPrivateClusterClient'
  | 'createTirReservedIpClient'
  | 'createTirSecurityGroupClient'
  | 'createTirSshKeyClient'
  | 'createTirVmSnapshotClient'
  | 'createTirVpcClient'
  | 'isInteractive'
  | 'prompt'
  | 'stderr'
  | 'store'
> & {
  // Test-only: how often a --wait polls, in milliseconds.
  pollIntervalMs?: number;
};

export interface TirVmWaitOptions {
  wait?: boolean;
  waitTimeout: string;
}

// running: create, start, relaunch, upgrade, a stopped convert. restarted:
// restart. stopped: stop.
export type TirVmGoal = 'restarted' | 'running' | 'stopped';

export interface TirVmContext {
  client: TirNotebookClient;
  credentials: ResolvedTirCredentials;
  raw: TirNotebookApiItem;
  ref: TirComputeRef;
}

// One write or attachment on one VM, after the guard read.
export interface TirVmTask extends TirVmContext {
  confirm(force: boolean | undefined, question: string): Promise<boolean>;
  runtime: TirVmRuntime;
  timeoutMs: number | undefined;
  wait(goal: TirVmGoal): Promise<TirNotebookItem>;
}

export interface TirVmForceOptions {
  force?: boolean;
}

export interface TirVmBillingOptions {
  billingType?: 'committed' | 'hourly';
  committedPlanId?: string;
  postCommitBehavior?: TirPostCommitBehavior;
}

export interface TirVmListOptions extends TirContextOptions {
  status?: string;
}

export interface TirVmPlanListOptions extends TirContextOptions {
  imageVersionId?: string;
}

export interface TirVmCreateOptions
  extends
    TirContextOptions,
    TirVmBillingOptions,
    TirVmForceOptions,
    TirVmWaitOptions,
    TirPrivateClusterLaunchOptions {
  count?: string;
  datasetId?: string[];
  disk?: string;
  imageVersionId?: string;
  name: string;
  // Required unless --private-cluster-id.
  planId?: string;
  reservedIpId?: string;
  securityGroupId?: string;
  snapshotId?: string;
  sshKeyId?: string[];
  startupScriptId?: string[];
  vpcId?: string;
}

export interface TirVmUpdateOptions
  extends
    TirContextOptions,
    TirVmBillingOptions,
    TirVmForceOptions,
    TirVmWaitOptions {
  name?: string;
}

export interface TirVmUpgradeOptions
  extends
    TirContextOptions,
    TirVmBillingOptions,
    TirVmForceOptions,
    TirVmWaitOptions {
  planId: string;
}

export interface TirVmResizeOptions extends TirContextOptions {
  disk: string;
}

export interface TirVmStateOptions
  extends TirContextOptions, TirVmForceOptions, TirVmWaitOptions {}

export interface TirVmDeleteOptions
  extends TirContextOptions, TirVmForceOptions, TirVmWaitOptions {
  reservePublicIp?: boolean;
}

export interface TirVmVpcChangeOptions
  extends TirContextOptions, TirVmForceOptions, TirVmWaitOptions {
  vpcId: string;
}

export interface TirVmSshKeyOptions extends TirContextOptions {
  force?: boolean;
  sshKeyId: string[];
}

export interface TirVmSecurityGroupOptions extends TirContextOptions {
  force?: boolean;
  securityGroupId: string[];
}

export interface TirVmDatasetOptions extends TirContextOptions {
  datasetId: string[];
  force?: boolean;
}

export interface TirVmMountOptions extends TirContextOptions {
  pfsId?: string;
  sfsId?: string;
  force?: boolean;
}

export interface TirVmAlertOptions extends TirContextOptions {
  alertId: string[];
  force?: boolean;
}

export interface TirVmStartupScriptOptions extends TirContextOptions {
  force?: boolean;
  startupScriptId: string[];
}

export interface TirVmReservedIpOptions extends TirContextOptions {
  force?: boolean;
  reservedIpId: string;
}

export interface TirVmBilling {
  billing_type: 'committed';
  committed_plan_id: number;
  post_commit_behavior: TirPostCommitBehavior;
}

export interface TirVmImageListCommandResult {
  action: 'image-list';
  items: TirImageItem[];
}

export interface TirVmPlanListCommandResult {
  action: 'plan-list';
  image_version_id: number | null;
  items: TirPlanItem[];
}

export interface TirVmListCommandResult {
  action: 'list';
  items: TirNotebookItem[];
}

export interface TirVmGetCommandResult {
  action: 'get';
  item: TirNotebookItem;
}

export interface TirVmCreateCommandResult {
  action: 'create';
  billing?: TirVmBilling;
  cancelled: boolean;
  items: TirNotebookItem[];
  security_group_id?: number;
  waited: boolean;
  warnings?: string[];
}

export type TirVmUpdateChange = 'billing' | 'name' | 'post_commit_behavior';

// start, stop, restart, relaunch, update, upgrade and resize.
export interface TirVmStateCommandResult {
  action:
    'relaunch' | 'resize' | 'restart' | 'start' | 'stop' | 'update' | 'upgrade';
  billing?: TirVmBilling;
  cancelled?: boolean;
  change?: TirVmUpdateChange;
  changed: boolean;
  disk_size_gb?: number;
  item: TirNotebookItem;
  vm_id: number;
  waited: boolean;
  warnings?: string[];
}

export interface TirVmDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  reserved_public_ip: string | null;
  vm_id: number;
  waited: boolean;
}

export interface TirVmSecurityGroupItem {
  id: number;
  name: string;
  ssh_port_open: boolean;
}

export interface TirVmSecurityGroupListCommandResult {
  action: 'security-group-list';
  items: TirVmSecurityGroupItem[];
  vm_id: number;
}

export interface TirVmDatasetItem {
  // A Block dataset is a raw disk: it has a serial and no mount path.
  disk_serial: string | null;
  id: number;
  mount_path: string | null;
  name: string;
}

export interface TirVmSfsItem {
  id: number;
  mount_path: string | null;
  name: string;
}

export interface TirVmPfsItem extends TirVmSfsItem {
  read_only: boolean;
}

export interface TirVmAlertItem {
  alert_id: number;
  attachment_id: number;
  name: string;
}

export type TirVmSideListCommandResult =
  | { action: 'alert-list'; items: TirVmAlertItem[]; vm_id: number }
  | { action: 'dataset-list'; items: TirVmDatasetItem[]; vm_id: number }
  | { action: 'pfs-list'; items: TirVmPfsItem[]; vm_id: number }
  | { action: 'sfs-list'; items: TirVmSfsItem[]; vm_id: number };

export interface TirVmSshKeyChangeCommandResult {
  action: 'ssh-key-attach' | 'ssh-key-detach';
  cancelled?: boolean;
  done_ids: number[];
  ssh_key_ids: number[];
  vm_id: number;
  warnings?: string[];
}

export interface TirVmSecurityGroupChangeCommandResult {
  action: 'security-group-attach' | 'security-group-detach';
  cancelled?: boolean;
  done_ids: number[];
  security_group_ids: number[];
  vm_id: number;
  warnings?: string[];
}

export interface TirVmVpcChangeCommandResult {
  action: 'vpc-attach' | 'vpc-detach';
  cancelled: boolean;
  done_ids: number[];
  private_ip: string | null;
  status: string | null;
  vm_id: number;
  vpc_ids: number[];
  warnings?: string[];
}

export interface TirVmReservedIpChangeCommandResult {
  action: 'reserved-ip-attach' | 'reserved-ip-detach';
  cancelled?: boolean;
  done_ids: number[];
  reserved_ip_ids: number[];
  vm_id: number;
}

export interface TirVmPublicIpDetachCommandResult {
  action: 'public-ip-detach';
  cancelled: boolean;
  vm_id: number;
}

export type TirVmSideAction =
  | 'alert-attach'
  | 'alert-detach'
  | 'dataset-attach'
  | 'dataset-detach'
  | 'pfs-attach'
  | 'pfs-detach'
  | 'sfs-attach'
  | 'sfs-detach'
  | 'startup-script-attach'
  | 'startup-script-detach';

// Attach/detach envelopes for storage, alerts and startup scripts. Only the side's ids key
// is set: dataset_ids, sfs_ids, pfs_ids, alert_ids or startup_script_ids.
export interface TirVmSideChangeCommandResult {
  action: TirVmSideAction;
  alert_ids?: number[];
  cancelled?: boolean;
  dataset_ids?: number[];
  done_ids: number[];
  mounts?: { id: number; path: string }[];
  pfs_ids?: number[];
  read_only?: boolean;
  sfs_ids?: number[];
  startup_script_ids?: number[];
  vm_id: number;
  warnings?: string[];
}

export type TirVmCommandResult =
  | TirVmCreateCommandResult
  | TirVmDeleteCommandResult
  | TirVmGetCommandResult
  | TirVmImageListCommandResult
  | TirVmListCommandResult
  | TirVmPlanListCommandResult
  | TirVmPublicIpDetachCommandResult
  | TirVmReservedIpChangeCommandResult
  | TirVmSecurityGroupChangeCommandResult
  | TirVmSecurityGroupListCommandResult
  | TirVmSideChangeCommandResult
  | TirVmSideListCommandResult
  | TirVmSshKeyChangeCommandResult
  | TirVmStateCommandResult
  | TirVmVpcChangeCommandResult;

// What a load balancer needs to address a VM backend.
export interface TirVmRef {
  id: number;
  name: string;
  slug_name: string | null;
  status: string;
}
