import type { TirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';

// ---------------------------------------------------------------------------
// API shapes.

export interface TirVmSnapshotApiProgress {
  elapsed_seconds?: number | null;
  eta_seconds?: number | null;
  failure_kind?: string | null;
  is_delayed?: boolean | null;
  message?: string | null;
  percent?: number | null;
  percent_is_measured?: boolean | null;
  progress_steps?: { key: string; label: string; status: string }[] | null;
  reason?: string | null;
  stage?: string | null;
  status?: string | null;
}

// One snapshot. Owner fields and the cluster reference are never printed.
export interface TirVmSnapshotApiItem {
  consistency?: string | null;
  consistency_reason?: string | null;
  created_at?: string | null;
  expires_at?: string | null;
  failed_at?: string | null;
  has_gpu?: boolean | null;
  id: number;
  image_details?: {
    image_id?: number | null;
    name?: string | null;
    version?: string | null;
    version_id: number;
  } | null;
  // Only on the project list.
  launched_vms?:
    | { deleted?: boolean | null; id: number; name: string; status: string }[]
    | null;
  name: string;
  progress?: TirVmSnapshotApiProgress | null;
  ready?: boolean | null;
  region?: string | null;
  size_bytes?: number | null;
  // The disk as sold, in decimal GB.
  size_gb?: number | null;
  snapshot_scope?: string | null;
  snapshot_type?: string | null;
  status?: string | null;
  stored_bytes?: number | null;
  taken_at?: string | null;
  tier?: string | null;
  vm_deleted?: boolean | null;
  vm_id?: number | null;
  vm_name?: string | null;
  // Read only to tell whether a launch can clone it.
  volume_snapshot_ref?: string | null;
}

export interface TirVmSnapshotApiRestore {
  error?: string | null;
  finished_at?: string | null;
  id: number;
  mode?: string | null;
  progress?: TirVmSnapshotApiProgress | null;
  snapshot?: number | null;
  started_at?: string | null;
  status?: string | null;
  tier?: string | null;
  vm_id?: number | null;
}

// A local restore answers the snapshot id and the run; the object-storage
// fallback answers the run as `id` alone.
export interface TirVmSnapshotApiRestoreStart {
  id: number;
  restore_id?: number | null;
}

export interface TirVmSnapshotApiSchedule {
  snapshot_enabled?: boolean | null;
  snapshot_last_run_at?: string | null;
  snapshot_next_run_at?: string | null;
  snapshot_retention_count?: number | null;
  snapshot_schedule_cron?: string | null;
}

export interface TirVmSnapshotScheduleRequest {
  snapshot_enabled: boolean;
  snapshot_retention_count: number;
  snapshot_schedule_cron: string;
}

// ---------------------------------------------------------------------------
// Output shapes.

export interface TirVmSnapshotProgress {
  elapsed_seconds: number | null;
  eta_seconds: number | null;
  failure_kind: string | null;
  is_delayed: boolean;
  message: string | null;
  percent: number | null;
  percent_is_measured: boolean;
  progress_steps: { key: string; label: string; status: string }[];
  reason: string | null;
  stage: string | null;
  status: string | null;
}

export interface TirVmSnapshotImage {
  image_id: number | null;
  name: string | null;
  version: string | null;
  version_id: number;
}

export interface TirVmSnapshotLaunchedVm {
  deleted: boolean;
  id: number;
  name: string;
  status: string;
}

export interface TirVmSnapshotItem {
  consistency: string | null;
  consistency_reason: string | null;
  created_at: string | null;
  disk_size_gb: number | null;
  expires_at: string | null;
  failed_at: string | null;
  has_gpu: boolean | null;
  id: number;
  image: TirVmSnapshotImage | null;
  // Only from the project list.
  launched_vms?: TirVmSnapshotLaunchedVm[];
  name: string;
  progress: TirVmSnapshotProgress | null;
  ready: boolean;
  region: string | null;
  size_bytes: number | null;
  snapshot_scope: string | null;
  snapshot_type: string | null;
  status: string;
  // null while unmeasured, never 0.
  stored_bytes: number | null;
  taken_at: string | null;
  tier: string | null;
  vm_deleted: boolean;
  vm_id: number | null;
  vm_name: string | null;
}

export interface TirVmSnapshotRestoreProgress {
  elapsed_seconds: number | null;
  message: string | null;
  percent: number | null;
  percent_is_measured: boolean;
  reason: string | null;
  stage: string | null;
  status: string | null;
}

export interface TirVmSnapshotRestoreItem {
  error: string | null;
  finished_at: string | null;
  mode: string | null;
  progress: TirVmSnapshotRestoreProgress | null;
  restore_id: number;
  snapshot_id: number | null;
  started_at: string | null;
  status: string;
  tier: string | null;
  vm_id: number | null;
}

export interface TirVmSnapshotScheduleItem {
  cron: string;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  retention: number;
  // The cron is read in India time.
  timezone: 'IST';
}

// What `tir vm create --snapshot-id` needs from a snapshot.
export interface TirVmSnapshotLaunchSource {
  // The smallest disk a VM cloned from it can have, in whole GB.
  disk_floor_gb: number | null;
  id: number;
  image_version_id: number;
}

// ---------------------------------------------------------------------------
// Options.

export type TirVmSnapshotContextOptions = TirContextOptions;

export interface TirVmSnapshotListOptions extends TirContextOptions {
  name?: string;
  status?: string[];
  type?: string[];
  vmId?: string;
}

export interface TirVmSnapshotWaitOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirVmSnapshotCreateOptions
  extends TirContextOptions, TirVmSnapshotWaitOptions {
  name?: string;
}

export interface TirVmSnapshotUpdateOptions extends TirContextOptions {
  name: string;
}

export interface TirVmSnapshotDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirVmSnapshotRestoreOptions
  extends TirContextOptions, TirVmSnapshotWaitOptions {
  force?: boolean;
}

export interface TirVmSnapshotScheduleUpdateOptions extends TirContextOptions {
  cron?: string;
  disable?: boolean;
  force?: boolean;
  retention?: string;
}

// What the snapshot commands use of the runtime. `isInteractive` is read
// when a command runs, so --json turns prompts off.
export type TirVmSnapshotRuntime = Pick<
  CliRuntime,
  | 'confirm'
  | 'createTirAutoscaleGroupClient'
  | 'createTirNotebookClient'
  | 'createTirVmSnapshotClient'
  | 'isInteractive'
  | 'stderr'
  | 'store'
> & {
  // Test-only: how often a --wait polls, in milliseconds.
  pollIntervalMs?: number;
};

// ---------------------------------------------------------------------------
// Results. Actions are the command path below `tir vm snapshot`.

export interface TirVmSnapshotListCommandResult {
  action: 'snapshot-list';
  items: TirVmSnapshotItem[];
  // The VM given with --vm-id.
  vm_id?: number;
}

export interface TirVmSnapshotCreateCommandResult {
  action: 'snapshot-create';
  items: TirVmSnapshotItem[];
  waited: boolean;
}

export interface TirVmSnapshotUpdateCommandResult {
  action: 'snapshot-update';
  changed: boolean;
  item: TirVmSnapshotItem;
  snapshot_id: number;
  waited: boolean;
}

export interface TirVmSnapshotDeleteCommandResult {
  action: 'snapshot-delete';
  cancelled: boolean;
  // The API's own words, such as "Snapshot deleted"; null when cancelled.
  message: string | null;
  snapshot_id: number;
  waited: boolean;
  warnings?: string[];
}

export interface TirVmSnapshotRestoreCommandResult {
  action: 'snapshot-restore';
  cancelled: boolean;
  // The final restore read with --wait, else null: nothing is read.
  item: TirVmSnapshotRestoreItem | null;
  restore_id: number | null;
  snapshot_id: number;
  vm_id: number;
  waited: boolean;
}

export interface TirVmSnapshotScheduleGetCommandResult {
  action: 'snapshot-schedule-get';
  item: TirVmSnapshotScheduleItem;
  vm_id: number;
}

export interface TirVmSnapshotScheduleUpdateCommandResult {
  action: 'snapshot-schedule-update';
  cancelled: boolean;
  changed: boolean;
  item: TirVmSnapshotScheduleItem;
  vm_id: number;
  waited: boolean;
}

export type TirVmSnapshotCommandResult =
  | TirVmSnapshotCreateCommandResult
  | TirVmSnapshotDeleteCommandResult
  | TirVmSnapshotListCommandResult
  | TirVmSnapshotRestoreCommandResult
  | TirVmSnapshotScheduleGetCommandResult
  | TirVmSnapshotScheduleUpdateCommandResult
  | TirVmSnapshotUpdateCommandResult;
