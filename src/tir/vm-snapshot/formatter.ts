import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirVmSnapshotCommandResult,
  TirVmSnapshotItem,
  TirVmSnapshotListCommandResult,
  TirVmSnapshotRestoreCommandResult,
  TirVmSnapshotScheduleItem,
  TirVmSnapshotScheduleUpdateCommandResult
} from './types.js';

const NONE = '—';

// The console's words for a snapshot status.
const STATUS_LABELS: Record<string, string> = {
  failed: 'Failed',
  pending: 'In progress',
  ready: 'Ready'
};

export function renderTirVmSnapshotResult(
  result: TirVmSnapshotCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }
  switch (result.action) {
    case 'snapshot-list':
      return renderList(result);
    case 'snapshot-create':
      return renderCreate(result.items[0], result.waited);
    case 'snapshot-update':
      return result.changed
        ? `Renamed snapshot ${result.snapshot_id} to ${result.item.name}.\n`
        : `Snapshot ${result.snapshot_id} is already named ${result.item.name}; nothing changed.\n`;
    case 'snapshot-delete':
      if (result.cancelled) {
        return 'Deletion cancelled.\n';
      }
      return /no longer exists/i.test(result.message ?? '')
        ? `Deleted snapshot ${result.snapshot_id} (its VM no longer exists).\n`
        : `Deleted snapshot ${result.snapshot_id}.\n`;
    case 'snapshot-restore':
      return renderRestore(result);
    case 'snapshot-schedule-get':
      return renderSchedule(result.item);
    case 'snapshot-schedule-update':
      return renderScheduleUpdate(result);
  }
}

function renderList(result: TirVmSnapshotListCommandResult): string {
  if (result.items.length === 0) {
    return `No snapshots found. Take one with \`${formatTirCommand('vm snapshot create <vmId>')}\`.\n`;
  }
  const showVm = result.vm_id === undefined;
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Type',
      ...(showVm ? ['VM'] : []),
      'Image',
      'Created',
      'Status',
      'Disk',
      'Stored'
    ]
  });
  for (const item of result.items) {
    table.push([
      String(item.id),
      item.name,
      titleCase(item.snapshot_type ?? NONE),
      ...(showVm ? [vmLabel(item)] : []),
      item.image === null
        ? NONE
        : `${item.image.name ?? ''} ${item.image.version ?? ''} (v${item.image.version_id})`.trim(),
      item.created_at ?? NONE,
      STATUS_LABELS[item.status] ?? titleCase(item.status),
      item.disk_size_gb === null ? NONE : `${item.disk_size_gb} GB`,
      formatBytes(item.stored_bytes)
    ]);
  }
  return `${table.toString()}\n`;
}

function renderCreate(
  item: TirVmSnapshotItem | undefined,
  waited: boolean
): string {
  if (item === undefined) {
    return '';
  }
  const name = `Snapshot ${item.id} (${item.name})`;
  if (waited) {
    const disk = item.disk_size_gb === null ? NONE : `${item.disk_size_gb} GB`;
    return `${name} is ready (${disk}, ${formatBytes(item.stored_bytes)} stored).\n`;
  }
  const check =
    item.vm_id === null
      ? 'vm snapshot list'
      : `vm snapshot list --vm-id ${item.vm_id}`;
  return `${name} is being taken. Check it with \`${formatTirCommand(check)}\`.\n`;
}

function renderRestore(result: TirVmSnapshotRestoreCommandResult): string {
  if (result.cancelled) {
    return 'Restore cancelled.\n';
  }
  if (!result.waited) {
    return `Restore started for VM ${result.vm_id} from snapshot ${result.snapshot_id}. The VM stays offline until it finishes; check \`${formatTirCommand(`vm get ${result.vm_id}`)}\` for its state.\n`;
  }
  const took = duration(result.item?.started_at, result.item?.finished_at);
  return `VM ${result.vm_id} restored from snapshot ${result.snapshot_id}${took === undefined ? '' : `, in ${took}`}; check \`${formatTirCommand(`vm get ${result.vm_id}`)}\` for its state.\n`;
}

function renderSchedule(item: TirVmSnapshotScheduleItem): string {
  const lines: [string, string][] = [
    ['Enabled', item.enabled ? 'yes' : 'off'],
    ['Cron', item.cron],
    ['Timezone', item.timezone],
    ['Keep', String(item.retention)],
    ['Last run', item.last_run_at ?? NONE],
    ['Next run', item.next_run_at ?? NONE]
  ];
  return lines.map(([key, value]) => `${key}: ${value}\n`).join('');
}

function renderScheduleUpdate(
  result: TirVmSnapshotScheduleUpdateCommandResult
): string {
  if (result.cancelled) {
    return 'Cancelled; nothing changed.\n';
  }
  if (!result.changed) {
    return `Automatic snapshots for VM ${result.vm_id} already have that; nothing changed.\n`;
  }
  return result.item.enabled
    ? `Automatic snapshots enabled: \`${result.item.cron}\` IST, keeping ${result.item.retention}.\n`
    : 'Automatic snapshots turned off. Existing snapshots are kept.\n';
}

function vmLabel(item: TirVmSnapshotItem): string {
  const name =
    item.vm_name === null
      ? String(item.vm_id ?? NONE)
      : item.vm_id === null
        ? item.vm_name
        : `${item.vm_name} (${item.vm_id})`;
  return item.vm_deleted ? `${name} (deleted)` : name;
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

// Decimal GB, one place: what the snapshot really keeps. Unmeasured is "—",
// never 0.
function formatBytes(bytes: number | null): string {
  return bytes === null ? NONE : `${(bytes / 1e9).toFixed(1)} GB`;
}

function duration(
  start: string | null | undefined,
  end: string | null | undefined
): string | undefined {
  const ms = Date.parse(end ?? '') - Date.parse(start ?? '');
  if (!Number.isFinite(ms) || ms < 0) {
    return undefined;
  }
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes === 0 ? `${seconds}s` : `${minutes}m ${seconds % 60}s`;
}
