import type { SnapshotItem } from '../snapshot/index.js';

export interface VolumeApiAttachment {
  all_action_disabled?: boolean;
  node_id?: number;
  vm_id?: number | null;
  vm_name?: string;
}

export interface VolumeApiDrData {
  is_dr_source?: boolean;
  is_dr_stopped?: boolean;
  is_dr_target?: boolean;
  is_in_drill_mode?: boolean;
}

export interface VolumeSummary {
  block_id: number;
  dr_data?: VolumeApiDrData;
  is_block_storage_exporting_to_eos?: boolean;
  name: string;
  size: number;
  size_string?: string;
  snapshot_exist?: boolean;
  status: string;
  vm_detail?: VolumeApiAttachment;
}

export type VolumeDetails = VolumeSummary;

export interface VolumeListResult {
  items: VolumeSummary[];
  total_count?: number;
  total_page_number?: number;
}

export interface VolumeCommittedPlan {
  committed_days?: number;
  committed_node_message?: string;
  committed_sku_id?: number;
  committed_sku_name?: string;
  committed_sku_price?: number;
  committed_upto_date?: string;
}

export interface VolumePlan {
  available_inventory_status: boolean;
  bs_size: number;
  committed_sku?: VolumeCommittedPlan[];
  currency?: string;
  iops: number;
  is_active?: boolean;
  location?: string;
  name: string;
  price?: number | string | null;
}

export interface VolumeCreateRequest {
  cn_id?: number;
  cn_status?: 'auto_renew' | 'hourly_billing';
  iops: number;
  name: string;
  size: number;
}

export interface VolumeCreateResult {
  id: number;
  image_name: string;
  label_id?: number | null;
  resource_type?: string | null;
}

export interface VolumeNodeActionRequest {
  vm_id: number;
}

export interface VolumeNodeActionResult {
  image_id: number;
  message: string;
  vm_id: number;
}

export type VolumeBillingType = 'committed' | 'hourly';
export type VolumePostCommitBehavior = 'auto-renew' | 'hourly';

export interface VolumeContextOptions {
  profile?: string;
  location?: string;
  projectId?: string;
}

export interface VolumePlansOptions extends VolumeContextOptions {
  availableOnly?: boolean;
  size?: string;
}

export interface VolumeCreateOptions extends VolumeContextOptions {
  billingType: string;
  committedPlanId?: string;
  name: string;
  postCommitBehavior?: string;
  size: string;
}

export interface VolumeDeleteOptions extends VolumeContextOptions {
  force?: boolean;
}

export interface VolumeAttachmentItem {
  node_id: number | null;
  vm_id: number | null;
  vm_name: string | null;
}

export interface VolumeListItem {
  attached: boolean;
  attachment: VolumeAttachmentItem | null;
  id: number;
  name: string;
  size_gb: number | null;
  size_label: string | null;
  status: string;
}

export interface VolumeDetailItem extends VolumeListItem {
  exporting_to_eos: boolean;
  snapshot_exists: boolean;
}

export interface VolumeCommittedPlanItem {
  id: number;
  name: string;
  savings_percent: number | null;
  term_days: number;
  total_price: number;
}

export interface VolumePlanItem {
  available: boolean;
  committed_options: VolumeCommittedPlanItem[];
  currency: string | null;
  hourly_price: number | null;
  iops: number;
  size_gb: number;
}

export interface VolumeListCommandResult {
  action: 'list';
  items: VolumeListItem[];
  total_count: number;
  total_page_number: number;
}

export interface VolumePlansCommandResult {
  action: 'plan-list';
  filters: {
    available_only: boolean;
    size_gb: number | null;
  };
  items: VolumePlanItem[];
  total_count: number;
}

export interface VolumeCreateCommandResult {
  action: 'create';
  billing: {
    committed_plan: VolumeCommittedPlanItem | null;
    post_commit_behavior: VolumePostCommitBehavior | null;
    type: VolumeBillingType;
  };
  requested: {
    name: string;
    size_gb: number;
  };
  resolved_plan: {
    available: boolean;
    currency: string | null;
    hourly_price: number | null;
    iops: number;
    size_gb: number;
  };
  volume: {
    id: number;
    name: string;
  };
}

export interface VolumeDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  message?: string;
  volume_id: number;
}

export interface VolumeGetCommandResult {
  action: 'get';
  volume: VolumeDetailItem;
}

export interface VolumeResizeOptions extends VolumeContextOptions {
  force?: boolean;
  size: string;
}

export interface VolumeResizeCommandResult {
  action: 'resize';
  cancelled: boolean;
  message: string | null;
  previous_size_gb: number | null;
  size_gb: number;
  volume_id: number;
}

export interface VolumeSnapshotDeleteOptions extends VolumeContextOptions {
  force?: boolean;
}

export type VolumeSnapshotCommandResult =
  | { action: 'snapshot-list'; items: SnapshotItem[]; volume_id: number }
  | {
      action: 'snapshot-create';
      message: string;
      name: string;
      volume_id: number;
    }
  | {
      action: 'snapshot-delete';
      cancelled: boolean;
      message?: string;
      snapshot_id: string;
      volume_id: number;
    }
  | {
      action: 'snapshot-restore';
      message: string;
      snapshot_id: string;
      volume_id: number;
      volume_name: string;
    };

export type VolumeCommandResult =
  | VolumeResizeCommandResult
  | VolumeCreateCommandResult
  | VolumeDeleteCommandResult
  | VolumeGetCommandResult
  | VolumeListCommandResult
  | VolumePlansCommandResult;
