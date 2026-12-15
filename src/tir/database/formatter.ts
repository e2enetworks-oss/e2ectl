/* eslint-disable complexity */
import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import { renderTirPlanTable } from '../plan/index.js';
import type {
  TirDatabaseAllowlistEntry,
  TirDatabaseCommandResult,
  TirDatabaseItem,
  TirDatabaseSchedule
} from './types.js';

export function renderTirDatabaseResult(
  result: TirDatabaseCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return renderList(result.items);
    case 'get':
      return renderGet(result.item);
    case 'create':
      return `Created database ${result.items[0]!.id} (${result.items[0]!.name}).\n`;
    case 'start':
      return result.changed
        ? `Starting database ${result.database_id}.\n`
        : `Database ${result.database_id} is already ${result.item.status}; nothing changed.\n`;
    case 'stop':
      return result.changed
        ? `Stopped database ${result.database_id}.\nStopping does not end charges; charges run until you delete the database.\n`
        : `Database ${result.database_id} is already ${result.item.status}; nothing changed.\n`;
    case 'restart':
      return result.changed
        ? `Restarted database ${result.database_id}.\n`
        : `Database ${result.database_id} is already restarting; nothing changed.\n`;
    case 'resize':
      return result.changed
        ? `Grew database ${result.database_id} to ${result.disk_size_gb} GB.\n`
        : `Database ${result.database_id} is already ${result.disk_size_gb} GB; nothing changed.\n`;
    case 'relaunch':
      return `Relaunched database ${result.database_id}.\n`;
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted database ${result.database_id}.\n`;
    case 'connect':
      return renderConnect(result.item);
    case 'replica-add':
      if (result.cancelled === true) {
        return 'Cancelled; no replica added.\n';
      }
      return `Added a read replica to database ${result.database_id}; it now has ${result.replica_count_after ?? '?'} nodes.\n${result.nodes.length === 0 ? '' : `Nodes: ${result.nodes.join(', ')}\n`}`;
    case 'replica-remove':
      if (result.cancelled === true) {
        return 'Removal cancelled.\n';
      }
      return `Removed read replica ${result.replica} from database ${result.database_id}.\n`;
    case 'allowlist-list':
      return `${renderAllowlist(result.items)}Public endpoint: ${result.public_endpoint_enabled ? 'on' : 'off'}.\n`;
    case 'allowlist-update':
      if (result.cancelled === true) {
        return 'Allowlist update cancelled.\n';
      }
      return result.changed
        ? `Updated the allowlist for database ${result.database_id}.\n${renderAllowlist(result.items)}`
        : `The allowlist for database ${result.database_id} already matches; nothing changed.\n${renderAllowlist(result.items)}`;
    case 'parameter-group-attach':
      if (result.cancelled) {
        return 'Attachment cancelled.\n';
      }
      return result.done_ids.length === 0
        ? `Database ${result.database_id} already has that parameter group; nothing changed.\n`
        : `Attached parameter group ${result.parameter_group_ids[0]} to database ${result.database_id}.\n`;
    case 'parameter-group-detach':
      if (result.cancelled) {
        return 'Detachment cancelled.\n';
      }
      return result.done_ids.length === 0
        ? `Database ${result.database_id} has no parameter group; nothing changed.\n`
        : `Detached the parameter group from database ${result.database_id}.\n`;
    case 'extension-add':
      return renderExtensionAdd(result);
    case 'vpc-attach':
      if (result.cancelled) {
        return 'Attachment cancelled.\n';
      }
      return result.done_ids.length === 0
        ? `Database ${result.database_id} is already on that VPC; nothing changed.\n`
        : `Attached database ${result.database_id} to VPC ${result.vpc_ids[0]}.\n`;
    case 'vpc-detach':
      if (result.cancelled) {
        return 'Detachment cancelled.\n';
      }
      return result.done_ids.length === 0
        ? `Database ${result.database_id} has no customer VPC; nothing changed.\n`
        : `Detached the VPC from database ${result.database_id}.\n`;
    case 'snapshot-list':
      return renderSnapshots(result.items);
    case 'snapshot-create':
      return `Created snapshot ${result.items[0]!.id} (${result.items[0]!.name}).\n`;
    case 'snapshot-delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted snapshot ${result.snapshot_id}.\n`;
    case 'snapshot-restore':
      return `Restored snapshot ${result.snapshot_id} into database ${result.items[0]!.id} (${result.items[0]!.name}).\n`;
    case 'snapshot-schedule-get':
      return renderSchedule(result.item);
    case 'snapshot-schedule-update':
      if (result.cancelled === true) {
        return 'Schedule update cancelled.\n';
      }
      return result.item === null
        ? 'Automatic snapshots are off. Existing snapshots are kept.\n'
        : renderSchedule(result.item);
    case 'user-list':
      return renderUsers(result.items);
    case 'user-reset-password':
      return `Reset the password for ${result.username} on database ${result.database_id}.\n`;
    case 'node-list':
      return renderNodes(result.items);
    case 'metric-list':
      return renderMetrics(result);
    case 'metric-get':
      return renderMetricSeries(result.metric, result.items, result.unit);
    case 'activity-list':
      return renderActivity(result.items);
    case 'alert-list':
      return renderAlerts(result.items);
    case 'alert-attach':
      return `Attached alert ${result.alert_ids[0]} to database ${result.database_id}.\n`;
    case 'alert-detach':
      return result.cancelled
        ? 'Detachment cancelled.\n'
        : `Detached alert ${result.alert_ids[0]} from database ${result.database_id}.\n`;
    case 'plan-list':
      return renderTirPlanTable(result.items);
    case 'engine-list':
      return renderEngines(result.items);
    case 'extension-list':
      return renderExtensions(result.items);
  }
}

function renderList(items: readonly TirDatabaseItem[]): string {
  if (items.length === 0) {
    return 'No databases in this project and location.\n';
  }
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Engine',
      'Plan',
      'Status',
      'Nodes',
      'Storage',
      'Endpoint',
      'Created'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      `${item.engine} ${item.engine_version}`,
      item.plan?.name ?? '',
      item.status,
      String(item.replicas ?? ''),
      item.disk_size_gb === null ? '' : `${item.disk_size_gb} GB`,
      item.endpoint ?? '',
      item.created_at ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function renderGet(item: TirDatabaseItem): string {
  const lines = [
    `ID: ${item.id}`,
    `Name: ${item.name}`,
    `Engine: ${item.engine} ${item.engine_version}`,
    `Status: ${item.status}`,
    `Plan: ${item.plan === null ? '-' : `${item.plan.name} (${item.plan.sku_item_price_id})`}`,
    `CPU: ${item.cpu === null ? '-' : String(item.cpu)}`,
    `Memory: ${item.memory_gb === null ? '-' : `${item.memory_gb} GB`}`,
    `Storage: ${item.disk_size_gb === null ? '-' : `${item.disk_size_gb} GB`}`,
    `Nodes: ${item.replicas ?? '-'}`,
    `Endpoint: ${item.endpoint ?? '-'}`,
    `Read-only endpoint: ${item.read_only_endpoint ?? '-'}`,
    `Public access: ${item.public_endpoint_enabled ? 'on' : 'off'}`,
    `VPC: ${item.vpc === null ? '-' : `${item.vpc.name} (${item.vpc.status})`}`,
    `VPC private IP: ${item.vpc_private_ip ?? '-'}`,
    `Parameter group: ${item.parameter_group_id ?? '-'}`,
    `Extensions: ${(item.extensions ?? []).join(', ') || '-'}`,
    `Created: ${item.created_at ?? '-'}`
  ];

  if (item.ip_allowlist.length > 0) {
    lines.push('', renderAllowlist(item.ip_allowlist).trimEnd());
  }

  if (item.provisioning !== undefined) {
    lines.push(
      '',
      `Launch: ${item.provisioning.message ?? item.provisioning.status ?? ''}${item.provisioning.percent === null ? '' : ` (${item.provisioning.percent}%)`}`
    );
    for (const step of item.provisioning.steps) {
      lines.push(`  ${step.status.padEnd(9)} ${step.label}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function renderConnect(
  item: Extract<TirDatabaseCommandResult, { action: 'connect' }>['item']
): string {
  return (
    [
      `Host: ${item.host}`,
      `Port: ${item.port}`,
      `Database: ${item.database}`,
      `User: ${item.user ?? '-'}`,
      `SSL: ${item.ssl_required ? 'require' : 'disable'}`,
      `VPC private IP: ${item.vpc_private_ip ?? '-'}`,
      `URL template: ${item.url}`
    ].join('\n') + '\n'
  );
}

function renderAllowlist(
  entries: readonly TirDatabaseAllowlistEntry[]
): string {
  if (entries.length === 0) {
    return 'No allowlist entries.\n';
  }
  const table = buildTable({ head: ['CIDR', 'Label'] });
  for (const entry of entries) {
    table.push([entry.cidr, entry.label]);
  }
  return `${table.toString()}\n`;
}

function renderExtensionAdd(
  result: Extract<TirDatabaseCommandResult, { action: 'extension-add' }>
): string {
  const lines = [`Installed: ${result.installed.join(', ') || '-'}`];
  if (result.already_installed.length > 0) {
    lines.push(`Already installed: ${result.already_installed.join(', ')}`);
  }
  const failed = Object.entries(result.failed);
  if (failed.length > 0) {
    lines.push(
      `Failed: ${failed.map(([name, reason]) => `${name} (${reason})`).join(', ')}`
    );
  }
  return `${lines.join('\n')}\n`;
}

function renderSnapshots(
  items: Extract<TirDatabaseCommandResult, { action: 'snapshot-list' }>['items']
): string {
  if (items.length === 0) {
    return 'No snapshots.\n';
  }
  const table = buildTable({
    head: ['ID', 'Name', 'Type', 'Status', 'Size', 'Created']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.type,
      item.status,
      item.size_bytes === null ? '' : String(item.size_bytes),
      item.created_at ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function renderSchedule(schedule: TirDatabaseSchedule): string {
  return (
    [
      `Enabled: ${schedule.enabled ? 'yes' : 'no'}`,
      `Frequency: ${schedule.frequency ?? '-'}`,
      `Cron: ${schedule.cron_expression ?? '-'}`,
      `Retention: ${schedule.retention_count ?? '-'}`,
      `Next run: ${schedule.next_run_at ?? '-'}`,
      `Timezone: ${schedule.timezone}`
    ].join('\n') + '\n'
  );
}

function renderUsers(
  items: Extract<TirDatabaseCommandResult, { action: 'user-list' }>['items']
): string {
  if (items.length === 0) {
    return 'No customer logins.\n';
  }
  const table = buildTable({ head: ['Username'] });
  for (const item of items) {
    table.push([item.username]);
  }
  return `${table.toString()}\n`;
}

function renderNodes(
  items: Extract<TirDatabaseCommandResult, { action: 'node-list' }>['items']
): string {
  if (items.length === 0) {
    return 'No nodes reported.\n';
  }
  const table = buildTable({
    head: [
      'Name',
      'Role',
      'Status',
      'CPU %',
      'Memory %',
      'Connections',
      'Replication lag ms',
      'VPC IP'
    ]
  });
  for (const item of items) {
    table.push([
      item.name,
      item.role ?? '',
      item.status ?? '',
      item.cpu_percent === null ? '' : String(item.cpu_percent),
      item.memory_percent === null ? '' : String(item.memory_percent),
      item.connections === null ? '' : String(item.connections),
      item.replication_lag_ms === null ? '' : String(item.replication_lag_ms),
      item.vpc_ip ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function renderMetrics(
  result: Extract<TirDatabaseCommandResult, { action: 'metric-list' }>
): string {
  const { database_id: id, items } = result;
  if (items.length === 0) {
    return 'No metrics reported.\n';
  }
  const table = buildTable({
    head: ['Metric', 'Current', 'Avg', 'Peak', 'Min', 'Unit']
  });
  for (const item of items) {
    table.push([
      item.label,
      formatNumber(item.current),
      formatNumber(item.avg),
      formatNumber(item.peak),
      formatNumber(item.min),
      item.unit ?? ''
    ]);
  }
  return `${table.toString()}\nFor the series, run \`${formatTirCommand(`database metric get ${id} --metric <key>`)}\`.\n`;
}

function renderMetricSeries(
  metric: string,
  items: Extract<TirDatabaseCommandResult, { action: 'metric-get' }>['items'],
  unit: string | null
): string {
  const lines: string[] = [];
  for (const item of items) {
    const last = item.points.at(-1);
    lines.push(
      `${metric}${item.node === null ? '' : ` (${item.node})`}: ${last?.value === null || last === undefined ? 'no data' : `${last.value} ${unit ?? ''}`.trim()}`
    );
  }
  lines.push('Use --json for the series.');
  return `${lines.join('\n')}\n`;
}

function renderActivity(
  items: Extract<TirDatabaseCommandResult, { action: 'activity-list' }>['items']
): string {
  if (items.length === 0) {
    return 'No activity.\n';
  }
  const table = buildTable({
    head: ['Time', 'Source', 'Title', 'Detail', 'Actor']
  });
  for (const item of items) {
    table.push([
      item.created_at ?? '',
      item.category === 'system_event' ? 'automatic' : 'manual',
      item.title ?? '',
      item.description ?? '',
      item.actor
    ]);
  }
  return `${table.toString()}\n`;
}

function renderAlerts(
  items: Extract<TirDatabaseCommandResult, { action: 'alert-list' }>['items']
): string {
  if (items.length === 0) {
    return 'No alerts attached.\n';
  }
  const table = buildTable({
    head: ['Alert ID', 'Name', 'Metric / condition', 'Severity', 'Firing']
  });
  for (const item of items) {
    const alert = item.alert;
    table.push([
      String(alert.id),
      alert.name,
      `${alert.metric_type ?? ''} ${alert.operator ?? ''} ${alert.threshold_value ?? ''}`.trim(),
      alert.severity ?? '',
      item.is_firing ? 'yes' : 'no'
    ]);
  }
  return `${table.toString()}\n`;
}

function renderEngines(
  items: Extract<TirDatabaseCommandResult, { action: 'engine-list' }>['items']
): string {
  if (items.length === 0) {
    return 'No launchable versions.\n';
  }
  const table = buildTable({ head: ['Engine', 'Version', 'Default'] });
  for (const item of items) {
    table.push([item.engine, item.version, item.is_default ? 'yes' : 'no']);
  }
  return `${table.toString()}\n`;
}

function renderExtensions(
  items: Extract<
    TirDatabaseCommandResult,
    { action: 'extension-list' }
  >['items']
): string {
  if (items.length === 0) {
    return 'No extensions available.\n';
  }
  const table = buildTable({ head: ['Name', 'Default', 'Description'] });
  for (const item of items) {
    table.push([item.name, item.default ? 'yes' : 'no', item.description]);
  }
  return `${table.toString()}\n`;
}

function formatNumber(value: number | null): string {
  return value === null ? '' : String(value);
}
