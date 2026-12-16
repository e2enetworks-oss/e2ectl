// Containers and VMs are one API resource, a notebook, told apart by kind.
export type TirNotebookKind = 'container' | 'vm';

export interface TirNotebookApiPrice {
  committed_days?: number | null;
  currency?: string | null;
  sku_item_price_id: number;
  // hourly or committed.
  sku_type?: string | null;
  unit_price?: number | null;
}

// Plan specs here are whole numbers (GB for memory), unlike the plan list.
export interface TirNotebookApiSpecs {
  cpu?: number | null;
  gpu?: number | null;
  gpu_card_type?: string | null;
  gpu_memory?: number | null;
  memory?: number | null;
  name?: string | null;
  series?: string | null;
  sku_id?: number | null;
}

export interface TirNotebookApiSku {
  plan?: TirNotebookApiPrice | null;
  specs?: TirNotebookApiSpecs | null;
}

// Where a launch is, on every VM; legacy VMs carry stage null.
export interface TirNotebookApiProgress {
  can_relaunch?: boolean | null;
  eta_seconds?: number | null;
  failure_kind?: string | null;
  is_delayed?: boolean | null;
  message?: string | null;
  percent?: number | null;
  reason?: string | null;
  stage?: string | null;
}

// A VM's TIR VPC attachment; null on the hidden project default.
export interface TirNotebookApiVpc {
  ip_address?: string | null;
  status?: string | null;
  subnet_cidr?: string | null;
  vpc_id?: number | null;
  vpc_name?: string | null;
}

export interface TirNotebookApiAddress {
  id: number;
  ip_address: string;
}

// One notebook as get and list return it. created_by is never read.
// committed_info is on get only.
export interface TirNotebookApiItem {
  // {name: url}.
  add_ons?: Record<string, string> | null;
  app?: {
    id?: number;
    is_ssh_required?: boolean;
    name?: string;
  } | null;
  app_url?: string | null;
  committed_info?: {
    end_date?: string | null;
    next_sku_item_price?: TirNotebookApiSku | null;
    // auto_renew, convert_to_hourly_billing or auto_terminate.
    updation_policy?: string | null;
  } | null;
  created_at?: string | null;
  disk_size_in_gb?: number | null;
  // A string here, a number everywhere else.
  e2e_registry_id?: number | string | null;
  e2e_registry_image_url?: string | null;
  // "" when there is none.
  egress_gateway_ip?: string | null;
  free_disk_size_in_gb?: number | null;
  id: number;
  image_details?: {
    name?: string | null;
    version?: string | null;
    version_id?: number | null;
  } | null;
  // pre-built, custom or public.
  image_type?: string | null;
  init_scripts?: { id: number; name: string }[] | null;
  is_actions_disabled?: boolean | null;
  is_internet_blocked?: boolean | null;
  is_spot_instance?: boolean | null;
  is_ssh_enabled?: boolean | null;
  kind?: string | null;
  // The launch path the API reports; only the newer one can be relaunched.
  launch_flow?: string | null;
  location?: string | null;
  name: string;
  // GB of local NVMe at /mnt/local, erased by a stop.
  node_local_storage?: number | null;
  progress?: TirNotebookApiProgress | null;
  // "" when there is none.
  public_ip?: string | null;
  rescue_mode?: boolean | null;
  // null, not [], when empty.
  reserve_ip?: TirNotebookApiAddress[] | null;
  sku_details?: TirNotebookApiSku | null;
  ssh_keys?: { label: string; pk: number; ssh_key: string }[] | null;
  status: string;
  // The TIR VPC attachment, null on the hidden project default.
  tir_vpc?: TirNotebookApiVpc | null;
  updated_at?: string | null;
  // The IP on any TIR VPC, the hidden default included.
  vpc_private_ip?: string | null;
  vpc_ips?: TirNotebookApiAddress[] | null;
}

// A batch create answers {created, failed} instead of one notebook.
export interface TirNotebookBatchCreateApiItem {
  created: TirNotebookApiItem[];
  // error is a sentence, or an object of field errors such as a taken name.
  failed: { error: unknown; name: string }[];
}

export interface TirNotebookCreateRequest {
  add_ons?: string[];
  app_id?: number;
  cluster_type: 'tir-cluster' | 'private-cluster';
  committed_instance_policy?: string;
  // On a private cluster, the resources instead of a plan.
  custom_sku?: { cpu: number; gpu: number; memory: number; type: string };
  dataset_id_list?: number[];
  disk_size_in_gb: number;
  e2e_registry_image_url?: string;
  image_type: 'custom' | 'pre-built' | 'public';
  image_version_id?: number;
  init_script_id_list?: number[];
  instance_type: 'paid_usage';
  is_pvc_encrypted?: boolean;
  kind: TirNotebookKind;
  name: string;
  next_sku_item_price_id?: number;
  pfs_id?: number;
  pfs_path?: string;
  pfs_read_only?: boolean;
  // The project's slice of a private cluster.
  private_cloud_id?: number;
  public_key?: string[];
  quantity?: number;
  registry_namespace_id?: number;
  reserve_ip_id?: number;
  security_group_id?: number;
  sfs_id?: number;
  sfs_path?: string;
  // Left out on a private cluster.
  sku_item_price_id?: number;
  subnet_id?: number;
  vpc_id?: number;
}

// The plan or committed-plan change of PUT /notebooks/<id>/.
export interface TirNotebookPlanRequest {
  committed_instance_policy?: string;
  next_sku_item_price_id?: number;
  sku_item_price_id: number;
}

export interface TirNotebookImageRequest {
  app_id?: number;
  e2e_registry_image_url?: string;
  image_type: 'custom' | 'pre-built' | 'public';
  image_version_id?: number;
  registry_namespace_id?: number;
}

export type TirNotebookAction =
  | 'add_ons_update'
  | 'attach_reserve_ip'
  | 'detach_floating_ip'
  | 'detach_reserve_ip'
  | 'relaunch'
  | 'rename'
  | 'restart'
  | 'start'
  | 'stop';

export interface TirNotebookLogQuery {
  lines?: number | undefined;
  seconds?: number | undefined;
}

export interface TirNotebookApiEvent {
  age?: string | null;
  message?: string | null;
  reason?: string | null;
  type?: string | null;
}

// Each value is a number as a string, or "" when there is none.
export type TirNotebookApiMetricGroup = Record<string, string | number | null>;

export type TirNotebookApiMetrics = Record<
  string,
  TirNotebookApiMetricGroup | null
>;

// A saved image as the list returns it. created_by is never read.
export interface TirSavedImageApiItem {
  created_at?: string | null;
  e2e_registry_id?: number | null;
  e2e_registry_name?: string | null;
  id: number;
  image_name: string;
  image_tag?: string | null;
  // MB, once the image is pushed.
  size?: number | null;
  // Building, Pushing, Succeeded or Failed.
  status: string;
}

export interface TirSavedImageCreateRequest {
  image_name: string;
  // Always sent: the API fails without it.
  image_tag: string;
  registry_namespace_id: number;
}

// The container and VM object every command prints.
export interface TirNotebookItem {
  actions_locked: boolean;
  add_ons: { name: string; url: string }[];
  app_url: string | null;
  committed: TirNotebookCommitted | null;
  created_at: string | null;
  disk_free_gb: number | null;
  disk_size_gb: number | null;
  // The address to allow-list for outbound traffic; null when there is none.
  egress_ip: string | null;
  id: number;
  image: {
    app: string | null;
    name: string | null;
    registry_id: number | null;
    type: string | null;
    url: string | null;
    version: string | null;
    version_id: number | null;
  };
  internet_blocked: boolean;
  launch_flow: string | null;
  local_storage_gb: number;
  location: string | null;
  name: string;
  plan: TirNotebookPlan;
  private_ip: string | null;
  progress: TirNotebookProgress | null;
  public_ip: string | null;
  recovery_mode: boolean;
  reserved_ips: TirNotebookApiAddress[];
  ssh: {
    command: string | null;
    enabled: boolean;
    host: string | null;
    user: string;
  };
  ssh_keys: { id: number; label: string }[];
  startup_scripts: { id: number; name: string }[];
  status: string;
  updated_at: string | null;
  vpc: TirNotebookVpc | null;
  vpc_ips: TirNotebookApiAddress[];
}

// A VM's TIR VPC as every command prints it.
export interface TirNotebookVpc {
  id: number;
  name: string | null;
  status: string;
}

// The launch progress of a VM, stage lower-snake.
export interface TirNotebookProgress {
  can_relaunch: boolean;
  message: string | null;
  percent: number | null;
  reason: string | null;
  stage: string | null;
}

export type TirPostCommitBehavior = 'auto-renew' | 'delete' | 'hourly';

export interface TirNotebookCommitted {
  ends_at: string | null;
  next_plan_id: number | null;
  post_commit_behavior: TirPostCommitBehavior | null;
}

export interface TirNotebookPlan {
  billing_type: string | null;
  gpu: { count: number; memory_gb: number | null; type: string | null } | null;
  memory_gb: number | null;
  name: string | null;
  plan_id: number | null;
  series: string | null;
  spot: boolean;
  vcpu: number | null;
}

// Attach/detach sides of a container or VM. Each is a child route of
// /notebooks/<id>/.
export interface TirNotebookApiSecurityGroup {
  id: number;
  is_ssh_port_enabled?: boolean | null;
  is_ssh_security_group?: boolean | null;
  name: string;
}

export interface TirNotebookApiMountedDataset {
  id: number;
  is_mounted?: boolean | null;
  name: string;
  // Filesystem or Block for a disk dataset, null for object storage.
  volume_mode?: string | null;
}

export interface TirNotebookApiMountedSfs {
  id: number;
  is_mounted?: boolean | null;
  name: string;
  sfs_path?: string | null;
}

export interface TirNotebookApiMountedPfs {
  id: number;
  is_mounted?: boolean | null;
  name: string;
  pfs_path?: string | null;
  read_only?: boolean | null;
  status?: string | null;
}

// The attachment row wraps the alert; the list carries both the alert and
// the attachment id, and detach takes the attachment id.
export interface TirNotebookApiAlertAttachment {
  alert?: { id: number; name?: string | null } | null;
  alert_name?: string | null;
  id: number;
}

export interface TirNotebookSshKeyChange {
  ssh_keys_to_add?: string[];
  ssh_keys_to_remove?: string[] | 'all';
}
