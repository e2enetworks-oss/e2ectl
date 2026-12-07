import type { TirContextOptions } from '../../app/context-options.js';

export interface TirPlanApiPrice {
  committed_days?: number;
  currency?: string;
  sku_item_price_id: number;
  sku_type: string;
  unit_price?: number;
}

export interface TirPlanApiItem {
  // Free nodes for this plan right now.
  available_inventory_count?: number | null;
  cpu?: string | null;
  gpu?: string | null;
  gpu_card_type?: string | null;
  gpu_memory?: string | null;
  is_inventory_available?: boolean;
  memory?: string | null;
  name: string;
  plans?: TirPlanApiPrice[];
  series?: string;
  sku_id?: number | null;
  // "e2e" or "indiaai".
  variant?: string | null;
}

export interface TirPlanQuery {
  imageVersionId?: number | undefined;
  kind?: 'compute' | 'storage' | undefined;
  service: 'kubernetes' | 'notebook' | 'vm';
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
  memory: string | null;
  name: string;
  series: string;
  sku_id: number | null;
  variant: string | null;
  vcpu: number | null;
}

export interface TirPlanContextOptions extends TirContextOptions {
  imageVersionId?: string;
}

export interface TirPlanListCommandResult {
  action: 'list';
  image_version_id: number | null;
  items: TirPlanItem[];
}

export type TirPlanCommandResult = TirPlanListCommandResult;
