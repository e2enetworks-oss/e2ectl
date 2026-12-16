// API snapshot, restore and schedule objects as the CLI prints them. Owner
// fields and internal references are never read.
import { publicText, TIR_MACHINE_NAMES, toTirStatus } from '../api.js';
import type {
  TirVmSnapshotApiItem,
  TirVmSnapshotApiProgress,
  TirVmSnapshotApiRestore,
  TirVmSnapshotApiSchedule,
  TirVmSnapshotItem,
  TirVmSnapshotProgress,
  TirVmSnapshotRestoreItem,
  TirVmSnapshotRestoreProgress,
  TirVmSnapshotScheduleItem
} from './types.js';

// The values a never-configured VM's schedule reads back.
const DEFAULT_CRON = '0 */6 * * *';
const DEFAULT_RETENTION = 7;

export const SNAPSHOT_FAILED_TEXT =
  'The snapshot failed. Delete it and take it again.';
export const RESTORE_FAILED_TEXT = 'The restore failed.';

function nul<T>(value: T | null | undefined): T | null {
  return value ?? null;
}

export function toSnapshotItem(raw: TirVmSnapshotApiItem): TirVmSnapshotItem {
  const image = raw.image_details;
  return {
    consistency: nul(raw.consistency),
    consistency_reason: nul(raw.consistency_reason),
    created_at: nul(raw.created_at),
    disk_size_gb: nul(raw.size_gb),
    expires_at: nul(raw.expires_at),
    failed_at: nul(raw.failed_at),
    has_gpu: nul(raw.has_gpu),
    id: raw.id,
    image:
      image === null || image === undefined
        ? null
        : {
            image_id: nul(image.image_id),
            name: nul(image.name),
            version: nul(image.version),
            version_id: image.version_id
          },
    ...(raw.launched_vms === null || raw.launched_vms === undefined
      ? {}
      : {
          launched_vms: raw.launched_vms.map((vm) => ({
            deleted: vm.deleted === true,
            id: vm.id,
            name: vm.name,
            status: toTirStatus(vm.status)
          }))
        }),
    name: raw.name,
    progress: toProgress(raw.progress),
    ready: raw.ready === true,
    region: nul(raw.region),
    size_bytes: nul(raw.size_bytes),
    snapshot_scope: nul(raw.snapshot_scope),
    snapshot_type: nul(raw.snapshot_type),
    status: toTirStatus(raw.status ?? ''),
    stored_bytes: nul(raw.stored_bytes),
    taken_at: nul(raw.taken_at),
    vm_deleted: raw.vm_deleted === true,
    vm_id: nul(raw.vm_id),
    vm_name: nul(raw.vm_name)
  };
}

// Restore and launch need both: a row can say ready before it is usable.
export function isUsable(item: TirVmSnapshotItem): boolean {
  return item.status === 'ready' && item.ready;
}

function toProgress(
  raw: TirVmSnapshotApiProgress | null | undefined
): TirVmSnapshotProgress | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return {
    elapsed_seconds: nul(raw.elapsed_seconds),
    eta_seconds: nul(raw.eta_seconds),
    failure_kind: nul(raw.failure_kind),
    is_delayed: raw.is_delayed === true,
    message: publicText(raw.message, 'Working.', TIR_MACHINE_NAMES),
    percent: nul(raw.percent),
    percent_is_measured: raw.percent_is_measured === true,
    progress_steps: (raw.progress_steps ?? []).map((step) => ({
      key: step.key,
      label: step.label,
      status: step.status
    })),
    reason: publicText(raw.reason, SNAPSHOT_FAILED_TEXT, TIR_MACHINE_NAMES),
    stage: nul(raw.stage),
    status: nul(raw.status)
  };
}

export function toRestoreItem(
  raw: TirVmSnapshotApiRestore
): TirVmSnapshotRestoreItem {
  return {
    error: publicText(raw.error, RESTORE_FAILED_TEXT, TIR_MACHINE_NAMES),
    finished_at: nul(raw.finished_at),
    mode: nul(raw.mode),
    progress: toRestoreProgress(raw.progress),
    restore_id: raw.id,
    snapshot_id: nul(raw.snapshot),
    started_at: nul(raw.started_at),
    status: toTirStatus(raw.status ?? ''),
    vm_id: nul(raw.vm_id)
  };
}

function toRestoreProgress(
  raw: TirVmSnapshotApiProgress | null | undefined
): TirVmSnapshotRestoreProgress | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return {
    elapsed_seconds: nul(raw.elapsed_seconds),
    message: publicText(raw.message, 'Restoring the disk.', TIR_MACHINE_NAMES),
    percent: nul(raw.percent),
    percent_is_measured: raw.percent_is_measured === true,
    reason: publicText(raw.reason, RESTORE_FAILED_TEXT, TIR_MACHINE_NAMES),
    stage: nul(raw.stage),
    status: nul(raw.status)
  };
}

// The top-level fields only: the nested policy row names things differently.
export function toScheduleItem(
  raw: TirVmSnapshotApiSchedule
): TirVmSnapshotScheduleItem {
  return {
    cron: raw.snapshot_schedule_cron ?? DEFAULT_CRON,
    enabled: raw.snapshot_enabled === true,
    last_run_at: nul(raw.snapshot_last_run_at),
    next_run_at: nul(raw.snapshot_next_run_at),
    retention: raw.snapshot_retention_count ?? DEFAULT_RETENTION,
    timezone: 'IST'
  };
}
