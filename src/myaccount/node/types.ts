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
