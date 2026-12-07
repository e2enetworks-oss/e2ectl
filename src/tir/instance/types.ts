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

export type TirInstanceContextOptions = TirContextOptions;

// What the instance commands use of the runtime: the runtime itself, so
// isInteractive is read when a command runs.
export type TirInstanceRuntime = Pick<
  CliRuntime,
  | 'confirm'
  | 'createTirDatasetClient'
  | 'createTirImageClient'
  | 'createTirNotebookClient'
  | 'createTirPfsClient'
  | 'createTirPlanClient'
  | 'createTirRegistryClient'
  | 'createTirReservedIpClient'
  | 'createTirSecurityGroupClient'
  | 'createTirSshKeyClient'
  | 'isInteractive'
  | 'stderr'
  | 'store'
> & {
  // Test-only: how often a --wait polls, in milliseconds.
  pollIntervalMs?: number;
};

// running: create, start, upgrade, a stopped convert. restarted: restart,
// and an image change or restore on a running instance. stopped: stop.
export type InstanceGoal = 'restarted' | 'running' | 'stopped';

export interface InstanceContext {
  client: TirNotebookClient;
  credentials: ResolvedTirCredentials;
  ref: TirComputeRef;
}

// One write on one instance, after the guard read.
export interface InstanceTask extends InstanceContext {
  confirm(force: boolean | undefined, question: string): Promise<boolean>;
  raw: TirNotebookApiItem;
  runtime: TirInstanceRuntime;
  timeoutMs: number | undefined;
  wait(goal: InstanceGoal): Promise<TirNotebookItem>;
}

export interface TirInstanceWaitOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirInstanceForceOptions {
  force?: boolean;
}

export interface TirInstancePlanListOptions extends TirContextOptions {
  imageVersionId?: string;
}

// Exactly one image source: a pre-built version, a private registry image,
// or a public image.
export interface TirInstanceImageOptions {
  imageVersionId?: string;
  jupyterlab?: boolean;
  publicImage?: string;
  registryId?: string;
  registryImage?: string;
}

export interface TirInstanceBillingOptions {
  billingType?: 'committed' | 'hourly';
  committedPlanId?: string;
  postCommitBehavior?: TirPostCommitBehavior;
}

export interface TirInstanceCreateOptions
  extends
    TirContextOptions,
    TirInstanceImageOptions,
    TirInstanceBillingOptions,
    TirInstanceForceOptions,
    TirInstanceWaitOptions {
  addOn?: string[];
  datasetId?: string[];
  disk?: string;
  encryptDisk?: boolean;
  name: string;
  pfsId?: string;
  pfsReadOnly?: boolean;
  planId: string;
  reservedIpId?: string;
  securityGroupId?: string;
  sfsId?: string;
  sshKeyId?: string[];
  startupScriptId?: string[];
}

export interface TirInstanceUpdateOptions
  extends
    TirContextOptions,
    TirInstanceImageOptions,
    TirInstanceBillingOptions,
    TirInstanceForceOptions,
    TirInstanceWaitOptions {
  addOn?: string[];
  name?: string;
}

export interface TirInstanceUpgradeOptions
  extends
    TirContextOptions,
    TirInstanceBillingOptions,
    TirInstanceForceOptions,
    TirInstanceWaitOptions {
  planId: string;
}

export interface TirInstanceResizeOptions extends TirContextOptions {
  disk: string;
}

export interface TirInstanceStateOptions
  extends TirContextOptions, TirInstanceForceOptions, TirInstanceWaitOptions {}

export interface TirInstanceDeleteOptions
  extends TirContextOptions, TirInstanceForceOptions {
  reservePublicIp?: boolean;
}

export interface TirInstanceLogOptions extends TirContextOptions {
  lines?: string;
  seconds?: string;
}

export interface TirInstanceMetricOptions extends TirContextOptions {
  interval?: string;
}

export interface TirSavedImageCreateOptions
  extends TirContextOptions, TirInstanceWaitOptions {
  name: string;
  registryId: string;
  tag?: string;
}

export interface TirSavedImageRestoreOptions
  extends TirContextOptions, TirInstanceForceOptions, TirInstanceWaitOptions {}

export type TirSavedImageDeleteOptions = TirInstanceStateOptions;

export interface TirInstanceBilling {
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

export interface TirInstanceMetric {
  name: string;
  unit: string;
  value: number | null;
}

export interface TirInstanceImageListCommandResult {
  action: 'image-list';
  items: TirImageItem[];
}

export interface TirInstancePlanListCommandResult {
  action: 'plan-list';
  image_version_id: number | null;
  items: TirPlanItem[];
}

export interface TirInstanceListCommandResult {
  action: 'list';
  items: TirNotebookItem[];
}

export interface TirInstanceGetCommandResult {
  action: 'get';
  item: TirNotebookItem;
}

export interface TirInstanceCreateCommandResult {
  action: 'create';
  billing?: TirInstanceBilling;
  cancelled: boolean;
  items: TirNotebookItem[];
  security_group_id?: number;
  waited: boolean;
  warnings?: string[];
}

export type TirInstanceUpdateChange =
  'add_ons' | 'billing' | 'image' | 'name' | 'post_commit_behavior';

// start, stop, restart, update, upgrade and resize.
export interface TirInstanceStateCommandResult {
  action: 'resize' | 'restart' | 'start' | 'stop' | 'update' | 'upgrade';
  billing?: TirInstanceBilling;
  cancelled?: boolean;
  change?: TirInstanceUpdateChange;
  changed: boolean;
  disk_size_gb?: number;
  instance_id: number;
  item: TirNotebookItem;
  waited: boolean;
  warnings?: string[];
}

export interface TirInstanceDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  instance_id: number;
  reserved_public_ip: string | null;
  waited: false;
}

export interface TirInstanceLogListCommandResult {
  action: 'log-list';
  instance_id: number;
  items: { line: string }[];
}

export interface TirInstanceEventListCommandResult {
  action: 'event-list';
  instance_id: number;
  items: {
    age: string | null;
    message: string | null;
    reason: string | null;
    type: string | null;
  }[];
}

export interface TirInstanceMetricListCommandResult {
  action: 'metric-list';
  instance_id: number;
  interval: string | null;
  items: TirInstanceMetric[];
}

export interface TirSavedImageListCommandResult {
  action: 'saved-image-list';
  instance_id: number;
  items: TirSavedImageItem[];
}

export interface TirSavedImageCreateCommandResult {
  action: 'saved-image-create';
  instance_id: number;
  items: TirSavedImageItem[];
  waited: boolean;
}

export interface TirSavedImageRestoreCommandResult {
  action: 'saved-image-restore';
  cancelled: boolean;
  changed: boolean;
  instance_id: number;
  item: TirNotebookItem | null;
  saved_image_id: number;
  waited: boolean;
  warnings?: string[];
}

export interface TirSavedImageDeleteCommandResult {
  action: 'saved-image-delete';
  cancelled: boolean;
  instance_id: number;
  saved_image_id: number;
  waited: false;
}

export type TirInstanceCommandResult =
  | TirInstanceCreateCommandResult
  | TirInstanceDeleteCommandResult
  | TirInstanceEventListCommandResult
  | TirInstanceGetCommandResult
  | TirInstanceImageListCommandResult
  | TirInstanceListCommandResult
  | TirInstanceLogListCommandResult
  | TirInstanceMetricListCommandResult
  | TirInstancePlanListCommandResult
  | TirInstanceStateCommandResult
  | TirSavedImageCreateCommandResult
  | TirSavedImageDeleteCommandResult
  | TirSavedImageListCommandResult
  | TirSavedImageRestoreCommandResult;
