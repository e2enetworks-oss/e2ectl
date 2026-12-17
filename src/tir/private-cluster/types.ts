import type { TirContextOptions } from '../../app/context-options.js';
import type { TirPlanItem } from '../plan/index.js';

export type TirPostCommitBehavior = 'auto-renew' | 'delete' | 'hourly';

// ---- API shapes (only the fields the CLI reads) ----

export interface TirPrivateClusterApiPrice {
  committed_days?: number | null;
  currency?: string | null;
  sku_item_price_id?: number | null;
  // "hourly" or "committed".
  sku_type?: string | null;
  unit_price?: number | null;
}

export interface TirPrivateClusterApiSpecs {
  // Text on a plan, numbers on a cluster.
  cpu?: number | string | null;
  gpu?: number | string | null;
  gpu_card_type?: string | null;
  gpu_memory?: number | string | null;
  memory?: number | string | null;
  name?: string | null;
}

// One project's share of a private cluster.
export interface TirPrivateClusterApiDistribution {
  private_cloud?: {
    free_nodes_count?: number | null;
    nodes_count?: number | null;
    used_nodes_count?: number | null;
  } | null;
  project?: { project_id?: number | null; project_name?: string | null } | null;
}

// One private cluster from list, get, create and the node moves.
// created_by, MIG, local storage and health check fields are never read.
export interface TirPrivateClusterApiItem {
  committed_info?: {
    end_date?: string | null;
    updation_policy?: string | null;
  } | null;
  created_at?: string | null;
  id: number;
  location?: string | null;
  name: string;
  nodes_count?: number | null;
  nodes_distribution?: TirPrivateClusterApiDistribution[] | null;
  sku_details?: {
    plan?: TirPrivateClusterApiPrice | null;
    specs?: TirPrivateClusterApiSpecs | null;
  } | null;
  status?: string | null;
  unassigned_nodes_count?: number | null;
}

// One project's slice of a private cluster, from the project's own view
// (node allocations). Its id is what container, VM and endpoint creates send
// as private_cloud_id.
export interface TirPrivateClusterApiProjectAllocation {
  free_nodes_count?: number | null;
  id: number;
  // True when every node of the private cluster has local storage.
  is_local_pv_enabled?: boolean | null;
  nodes_count?: number | null;
  parent_private_cluster_id?: number | null;
  private_cluster_name?: string | null;
  sku_details?: { specs?: TirPrivateClusterApiSpecs | null } | null;
  status?: string | null;
}

// One node of a project's slice, with what is free on it. worker_type and the
// other internal fields are never read.
export interface TirPrivateClusterApiNode {
  free_cpu?: number | null;
  free_gpu?: number | null;
  free_memory?: number | null;
  local_pv?:
    | {
        id: number;
        is_local_pv_available?: boolean | null;
        // Who uses it, in words; empty when it is free.
        local_pv_usage_info?: string | null;
        pv_display_name?: string | null;
        size?: number | null;
      }[]
    | null;
  name: string;
}

export interface TirPrivateClusterCreateBody {
  committed_instance_policy?: string;
  is_mig_enabled: false;
  name: string;
  next_sku_item_price_id?: number | null;
  nodes_count: number;
  sku_item_price_id: number;
}

// ---- CLI shapes ----

export interface TirPrivateClusterAllocation {
  free_nodes: number | null;
  nodes: number;
  project_id: number | null;
  project_name: string | null;
  used_nodes: number | null;
}

export interface TirPrivateClusterItem {
  allocations: TirPrivateClusterAllocation[];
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
  location: string | null;
  name: string;
  nodes: {
    allocated: number | null;
    total: number | null;
    unallocated: number | null;
  };
  plan: {
    gpu: { count: number | null; memory: string | null; type: string } | null;
    memory: string | null;
    name: string | null;
    vcpu: number | null;
  };
  status: string;
}

export interface TirPrivateClusterNodeItem {
  free: { gpu: number | null; memory_gb: number | null; vcpu: number | null };
  // null when the private cluster has no local storage.
  local_storage: {
    available: boolean;
    id: number;
    name: string | null;
    size_gb: number | null;
    usage: string | null;
  } | null;
  name: string;
}

// What a container, VM or endpoint create needs to run on a private
// cluster from the current project.
export interface TirPrivateClusterReference {
  // Nodes of the project's slice with nothing running on them.
  free_nodes: number | null;
  gpu_type: string | null;
  has_local_storage: boolean;
  // The project's slice of the cluster; creates send it as private_cloud_id.
  private_cloud_id: number;
  private_cluster_id: number;
  private_cluster_name: string | null;
}

export type TirPrivateClusterContextOptions = TirContextOptions;

export interface TirPrivateClusterForceOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirPrivateClusterCreateOptions extends TirContextOptions {
  billingType?: string;
  committedPlanId?: string;
  force?: boolean;
  name: string;
  nodes: string;
  planId?: string;
  postCommitBehavior?: string;
}

export interface TirPrivateClusterAllocationOptions extends TirContextOptions {
  nodes: string;
}

export interface TirPrivateClusterListCommandResult {
  action: 'list';
  items: TirPrivateClusterItem[];
}

export interface TirPrivateClusterGetCommandResult {
  action: 'get';
  item: TirPrivateClusterItem;
}

export interface TirPrivateClusterNodeListCommandResult {
  action: 'node-list';
  items: TirPrivateClusterNodeItem[];
  private_cluster_id: number;
}

export interface TirPrivateClusterPlanListCommandResult {
  action: 'plan-list';
  items: TirPlanItem[];
}

export interface TirPrivateClusterCreateCommandResult {
  action: 'create';
  billing: {
    billing_type: 'committed' | 'hourly';
    committed_plan_id?: number;
    post_commit_behavior?: TirPostCommitBehavior;
  };
  cancelled: boolean;
  items: TirPrivateClusterItem[];
  waited: false;
}

export interface TirPrivateClusterAllocationCommandResult {
  action: 'allocation-add' | 'allocation-remove';
  // The nodes the project holds after the change.
  allocated_nodes: number;
  item: TirPrivateClusterItem;
  private_cluster_id: number;
  project_id: number;
}

export interface TirPrivateClusterDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  private_cluster_id: number;
  waited: false;
}

export type TirPrivateClusterCommandResult =
  | TirPrivateClusterAllocationCommandResult
  | TirPrivateClusterCreateCommandResult
  | TirPrivateClusterDeleteCommandResult
  | TirPrivateClusterGetCommandResult
  | TirPrivateClusterListCommandResult
  | TirPrivateClusterNodeListCommandResult
  | TirPrivateClusterPlanListCommandResult;
