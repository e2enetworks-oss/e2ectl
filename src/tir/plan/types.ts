export interface TirPlanApiPrice {
  committed_days?: number;
  currency?: string;
  sku_item_price_id: number;
  sku_type: string;
  unit_price?: number;
}

export interface TirPlanApiCapacity {
  bandwidth_mbps?: number;
  connections?: number;
  requests?: number;
}

export interface TirPlanApiItem {
  // Free nodes for this plan right now.
  available_inventory_count?: number | null;
  cpu?: string | null;
  gpu?: string | null;
  gpu_card_type?: string | null;
  gpu_memory?: string | null;
  is_free?: boolean | null;
  is_inventory_available?: boolean;
  // Load balancer capacity tier; a subset by LB type and absent off-LB.
  lb_capacity?: TirPlanApiCapacity | null;
  memory?: string | null;
  name: string;
  plans?: TirPlanApiPrice[];
  series?: string;
  sku_id?: number | null;
  // The plan family; only the standard one, e2e, renews a committed term.
  variant?: string | null;
}

export interface TirPlanQuery {
  framework?: string | undefined;
  imageVersionId?: number | undefined;
  kind?: 'compute' | 'storage' | undefined;
  // A project's slice of a private cluster: the plans and free capacity
  // there.
  privateCloudId?: number | undefined;
  service:
    | 'kubernetes'
    | 'notebook'
    | 'vm'
    | 'dbaas'
    | 'firewall'
    | 'vector_db'
    | 'gateway_service'
    | 'inference_service'
    | 'private_cloud';
}

// The plan list arrives grouped by series (CPU, GPU, SPOT_INSTANCE, ...),
// next to a few yes/no flags that are not plan groups.
export type TirPlanApiGroups = Record<string, TirPlanApiItem[] | boolean>;

export interface TirPlanPrice {
  plan_id: number;
  price: number | null;
}

export interface TirPlanCommittedPrice extends TirPlanPrice {
  days: number | null;
}

export interface TirPlanItem {
  available: boolean;
  available_nodes: number | null;
  committed: TirPlanCommittedPrice[];
  currency: string | null;
  gpu: { count: number | null; memory: string | null; type: string } | null;
  hourly: TirPlanPrice | null;
  // Omitted off-LB, never null.
  lb_capacity?: TirPlanApiCapacity;
  memory: string | null;
  name: string;
  series: string;
  sku_id: number | null;
  variant: string | null;
  vcpu: number | null;
}
