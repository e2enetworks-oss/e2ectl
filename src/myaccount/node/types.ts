import type { SnapshotItem } from '../snapshot/index.js';

export interface NodeSummary {
  id: number;
  is_locked?: boolean;
  name: string;
  plan: string;
  private_ip_address?: string | null;
  public_ip_address?: string | null;
  status: string;
}

export interface NodeOsInfo {
  category?: string;
  full_name?: string;
  name?: string;
  version?: string;
}

export interface NodeDetails extends NodeSummary {
  created_at?: string;
  is_accidental_protection?: boolean;
  disk?: string;
  label?: string;
  location?: string;
  memory?: string;
  os_info?: NodeOsInfo;
  price?: string;
  security_group_count?: number;
  vm_id?: number;
  vcpus?: string;
}

export interface NodeListResult {
  nodes: NodeSummary[];
  total_count?: number;
  total_page_number?: number;
}

export interface NodeCatalogOsVersion {
  number_of_domains?: string | null;
  os: string;
  software_version?: string;
  sub_category: string;
  version: string;
}

// The catalog grouped by display category (Linux Virtual Node, GPU, ...),
// then by OS or GPU card, then the OS rows. Some display categories (the
// GPU wizard) hold other shapes; only rows with an OS and version count.
export interface NodeCatalogOsData {
  category_list: Record<string, unknown>;
}

export interface NodeCatalogOsEntry {
  category: string;
  display_category: string;
  number_of_domains: string | null;
  os: string;
  os_version: string;
  software_version: string;
}

export type NodeCatalogBillingType = 'all' | 'committed' | 'hourly';
export type NodeCreateBillingType = Exclude<NodeCatalogBillingType, 'all'>;
export type NodeCommittedCreateStatus = 'auto_renew' | 'hourly_billing';
// What happens when a committed term ends, as the CLI spells it.
export type NodePostCommitBehavior = 'auto-renew' | 'hourly';

export type NodeCatalogQuery = Record<
  'category' | 'display_category' | 'os' | 'osversion',
  string
>;

export interface NodeCatalogPlansQuery extends NodeCatalogQuery {
  billing_type: NodeCatalogBillingType;
  family?: string;
  gpu_type?: string;
  min_ram_gb?: number;
  min_vcpu?: number;
}

// Optional filters on the catalog rows, applied by the CLI.
export interface NodeCatalogPlanFilters {
  family?: string;
  gpu_type?: string;
  min_ram_gb?: number;
  min_vcpu?: number;
}

export interface NodeCatalogGpuCard {
  CARD_TYPE?: string;
  MEMORY?: string;
  UNIT_COUNT?: number;
}

export interface NodeCatalogPlanOsInfo {
  category?: string;
  image?: string;
  name?: string;
  version?: string;
}

export interface NodeCatalogCommittedSku {
  committed_days?: number;
  committed_node_message?: string;
  committed_sku_id?: number;
  committed_sku_name?: string;
  committed_sku_price?: number;
  committed_upto_date?: string;
}

export interface NodeCatalogPlanSpecs {
  committed_sku?: NodeCatalogCommittedSku[];
  cpu?: number;
  disk_space?: number;
  family?: string;
  id?: string;
  minimum_billing_amount?: number;
  price_per_hour?: number;
  price_per_month?: number;
  ram?: string;
  series?: string;
  sku_name?: string;
}

export interface NodeCatalogPlan {
  available_inventory_status?: boolean;
  bitninja_discount_percentage?: number;
  cpu_type?: string;
  currency?: string;
  gpu_card_details?: NodeCatalogGpuCard | Record<string, never> | null;
  image: string;
  is_blockstorage_attachable?: boolean;
  location?: string;
  name: string;
  node_description?: string;
  os?: NodeCatalogPlanOsInfo;
  plan: string;
  specs?: NodeCatalogPlanSpecs;
}

export interface NodeCatalogGpuSummary {
  count: number | null;
  memory_gb: number | null;
  type: string;
}

export interface NodeCatalogConfigSummary {
  disk_gb: number | null;
  family: string | null;
  gpu: NodeCatalogGpuSummary | null;
  ram: string | null;
  series: string | null;
  vcpu: number | null;
}

export interface NodeCatalogHourlySummary {
  minimum_billing_amount: number | null;
  price_per_hour: number | null;
  price_per_month: number | null;
}

export interface NodeCatalogCommittedOptionSummary {
  days: number | null;
  id: number;
  name: string;
  total_price: number | null;
}

export interface NodeCatalogPlanItem {
  available_inventory: boolean;
  committed_options: NodeCatalogCommittedOptionSummary[];
  config: NodeCatalogConfigSummary;
  currency: string | null;
  hourly: NodeCatalogHourlySummary;
  image: string;
  plan: string;
  row: number;
  sku: string;
}

export interface NodeCreateRequest {
  backups: boolean;
  cn_id?: number;
  cn_status?: NodeCommittedCreateStatus;
  default_public_ip: boolean;
  disk?: number;
  disable_password: boolean;
  enable_bitninja: boolean;
  image: string;
  is_ipv6_availed: boolean;
  is_saved_image: boolean;
  label: string;
  name: string;
  number_of_instances: number;
  plan: string;
  saved_image_template_id?: string;
  ssh_keys: string[];
  start_scripts: string[];
}

export interface NodeCreateResult {
  node_create_response: NodeDetails[];
  total_number_of_node_created: number;
  total_number_of_node_requested: number;
}

export interface NodeDeleteResult {
  message: string;
}

export interface NodeUpgradeRequest {
  image: string;
  plan: string;
}

export interface NodeUpgradeResult {
  location?: string | null;
  message: string;
  new_node_image_id?: number | null;
  old_node_image_id?: number | null;
  vm_id?: number | null;
}

export type NodeActionType =
  | 'add_ssh_keys'
  | 'disable_accidental_protection'
  | 'enable_accidental_protection'
  | 'power_off'
  | 'power_on'
  | 'reboot'
  | 'save_images';

export interface NodeActionSshKey {
  label: string;
  ssh_key: string;
}

export type NodeActionRequest =
  | {
      type:
        | 'disable_accidental_protection'
        | 'enable_accidental_protection'
        | 'power_off'
        | 'power_on'
        | 'reboot';
    }
  | {
      name: string;
      type: 'save_images';
    }
  | {
      ssh_keys: NodeActionSshKey[];
      type: 'add_ssh_keys';
    };

export interface NodeActionResult {
  action_type: string;
  created_at: string;
  id: number;
  image_id?: string;
  resource_id: string;
  status: string;
}

export interface NodeContextOptions {
  profile?: string;
  location?: string;
  projectId?: string;
}

export interface NodeCreateOptions extends NodeContextOptions {
  billingType?: string;
  wait?: boolean;
  committedPlanId?: string;
  disk?: string;
  image?: string;
  name: string;
  plan: string;
  postCommitBehavior?: string;
  savedImageId?: string;
  sshKeyIds?: string[];
}

export interface NodeDeleteOptions extends NodeContextOptions {
  force?: boolean;
  reservePublicIp?: boolean;
}

export interface NodeUpgradeOptions extends NodeContextOptions {
  force?: boolean;
  // Leave out to keep the image the node runs now.
  image?: string;
  plan: string;
}

export interface NodePublicIpDetachOptions extends NodeContextOptions {
  force?: boolean;
}

export interface NodeCatalogPlansOptions extends NodeContextOptions {
  billingType?: string;
  category: string;
  displayCategory: string;
  family?: string;
  gpuType?: string;
  minRam?: string;
  minVcpu?: string;
  os: string;
  osVersion: string;
}

export interface NodeSaveImageOptions extends NodeContextOptions {
  name: string;
}

export interface NodeSecurityGroupActionOptions extends NodeContextOptions {
  securityGroupIds: string[];
}

export interface NodeVpcActionOptions extends NodeContextOptions {
  privateIp?: string;
  subnetId?: string;
  vpcId: string;
}

export interface NodeVolumeActionOptions extends NodeContextOptions {
  volumeId: string;
}

export interface NodeSshKeyAttachOptions extends NodeContextOptions {
  sshKeyIds: string[];
}

export interface NodeActionStatusSummary {
  action_id: number;
  created_at: string;
  image_id: string | null;
  status: string;
}

export interface NodeResolvedSshKeySummary {
  id: number;
  label: string;
}

export interface NodeListCommandResult {
  action: 'list';
  nodes: NodeListResult['nodes'];
  total_count?: number;
  total_page_number?: number;
}

export interface NodeCreateBillingSummary {
  billing_type: NodeCreateBillingType;
  committed_plan_id?: number;
  post_commit_behavior?: NodePostCommitBehavior;
}

export interface NodeCreateCommandResult {
  action: 'create';
  billing: NodeCreateBillingSummary;
  // With --wait: the node once it is running.
  node?: NodeDetails;
  result: NodeCreateResult;
}

export interface NodeGetCommandResult {
  action: 'get';
  node: NodeDetails;
}

export interface NodeDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  message?: string;
  node_id: number;
  reserve_public_ip_requested: boolean;
}

export interface NodeUpgradeRequestSummary {
  image: string;
  plan: string;
}

export interface NodeUpgradeDetailsSummary {
  location: string | null;
  new_node_image_id: number | null;
  old_node_image_id: number | null;
  vm_id: number | null;
}

export interface NodeUpgradeCancelledCommandResult {
  action: 'upgrade';
  cancelled: true;
  image_kept: boolean;
  node_id: number;
  requested: NodeUpgradeRequestSummary;
}

export interface NodeUpgradeCompletedCommandResult {
  action: 'upgrade';
  details: NodeUpgradeDetailsSummary;
  // True when --image was left out and the node's own image was kept.
  image_kept: boolean;
  message: string;
  node_id: number;
  requested: NodeUpgradeRequestSummary;
}

export type NodeUpgradeCommandResult =
  NodeUpgradeCancelledCommandResult | NodeUpgradeCompletedCommandResult;

export interface NodeCatalogOsCommandResult {
  action: 'os-list';
  entries: NodeCatalogOsEntry[];
}

export interface NodeCatalogPlansCommandResult {
  action: 'plan-list';
  items: NodeCatalogPlanItem[];
  query: NodeCatalogPlansQuery;
  summary?: NodeCatalogPlansSummary;
}

export type NodeCatalogPlansEmptyReason =
  | 'no_committed'
  | 'no_committed_for_family'
  | 'no_family_match'
  | 'no_filter_match'
  | 'no_plans';

export interface NodeCatalogPlansSummary {
  available_families: string[];
  empty_reason: NodeCatalogPlansEmptyReason | null;
}

export interface NodePowerOnCommandResult {
  action: 'power-on';
  node_id: number;
  result: NodeActionStatusSummary;
}

export interface NodePowerOffCommandResult {
  action: 'power-off';
  node_id: number;
  result: NodeActionStatusSummary;
}

export interface NodeRebootCommandResult {
  action: 'reboot';
  node_id: number;
  result: NodeActionStatusSummary;
}

export interface NodeProtectionCommandResult {
  action: 'protect' | 'unprotect';
  node_id: number;
  result: NodeActionStatusSummary;
}

export interface NodeSaveImageCommandResult {
  action: 'image-create';
  image_name: string;
  node_id: number;
  result: NodeActionStatusSummary;
}

export interface NodeVpcAttachCommandResult {
  action: 'vpc-attach';
  node_id: number;
  result: {
    message: string;
    project_id: string | null;
  };
  vpc: {
    id: number;
    name: string;
    private_ip: string | null;
    subnet_id: number | null;
  };
}

export interface NodeVpcDetachCommandResult {
  action: 'vpc-detach';
  node_id: number;
  result: {
    message: string;
    project_id: string | null;
  };
  vpc: {
    id: number;
    name: string;
    private_ip: string | null;
    subnet_id: number | null;
  };
}

export interface NodeVolumeAttachCommandResult {
  action: 'volume-attach';
  node_id: number;
  node_vm_id: number;
  result: {
    message: string;
  };
  volume: {
    id: number;
  };
}

export interface NodeVolumeDetachCommandResult {
  action: 'volume-detach';
  node_id: number;
  node_vm_id: number;
  result: {
    message: string;
  };
  volume: {
    id: number;
  };
}

export interface NodeSshKeyAttachCommandResult {
  action: 'ssh-key-attach';
  node_id: number;
  result: NodeActionStatusSummary;
  ssh_keys: NodeResolvedSshKeySummary[];
}

export interface NodeSecurityGroupAttachCommandResult {
  action: 'security-group-attach';
  node_id: number;
  result: {
    message: string;
  };
  security_group_ids: number[];
}

export interface NodeSecurityGroupDetachCommandResult {
  action: 'security-group-detach';
  node_id: number;
  result: {
    message: string;
  };
  security_group_ids: number[];
}

export interface NodePublicIpDetachCancelledCommandResult {
  action: 'public-ip-detach';
  cancelled: true;
  node_id: number;
  public_ip: string;
}

export interface NodePublicIpDetachCompletedCommandResult {
  action: 'public-ip-detach';
  message: string;
  node_id: number;
  public_ip: string;
}

export type NodePublicIpDetachCommandResult =
  | NodePublicIpDetachCancelledCommandResult
  | NodePublicIpDetachCompletedCommandResult;

export interface NodeSnapshotDeleteOptions extends NodeContextOptions {
  force?: boolean;
}

export type NodeSnapshotCommandResult =
  | { action: 'snapshot-list'; items: SnapshotItem[]; node_id: number }
  | {
      action: 'snapshot-create';
      message: string;
      name: string;
      node_id: number;
    }
  | {
      action: 'snapshot-delete';
      cancelled: boolean;
      message?: string;
      node_id: number;
      snapshot_id: string;
    }
  | {
      action: 'image-create';
      image_name: string;
      message: string;
      node_id: number;
      snapshot_id: string;
    };

export type NodeCommandResult =
  | NodeCatalogOsCommandResult
  | NodeCatalogPlansCommandResult
  | NodeCreateCommandResult
  | NodeDeleteCommandResult
  | NodeGetCommandResult
  | NodeListCommandResult
  | NodePowerOffCommandResult
  | NodePowerOnCommandResult
  | NodeProtectionCommandResult
  | NodePublicIpDetachCommandResult
  | NodeRebootCommandResult
  | NodeSaveImageCommandResult
  | NodeSecurityGroupAttachCommandResult
  | NodeSecurityGroupDetachCommandResult
  | NodeSshKeyAttachCommandResult
  | NodeUpgradeCommandResult
  | NodeVolumeAttachCommandResult
  | NodeVolumeDetachCommandResult
  | NodeVpcAttachCommandResult
  | NodeVpcDetachCommandResult;
