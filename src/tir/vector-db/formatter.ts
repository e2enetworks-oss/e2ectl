import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type { TirPlanItem } from '../plan/index.js';
import type {
  TirVectorDbCommandResult,
  TirVectorDbDetailItem,
  TirVectorDbListItem,
  TirVectorDbMetricSeriesItem,
  TirVectorDbMetricUnit,
  TirVectorDbSnapshotItem
} from './types.js';

export function renderTirVectorDbResult(
  result: TirVectorDbCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }
  return renderNonJson(result);
}

type LifecycleResult = Extract<
  TirVectorDbCommandResult,
  {
    action:
      'create' | 'delete' | 'get' | 'list' | 'plan-list' | 'resize' | 'scale';
  }
>;

function renderNonJson(result: TirVectorDbCommandResult): string {
  switch (result.action) {
    case 'plan-list':
      return renderPlanList(result.items);
    case 'list':
      return renderList(result.items);
    case 'get':
      return renderDetail(result.item);
    case 'create':
      return renderCreate(result.items[0], result.waited);
    case 'resize':
    case 'scale':
      return renderGrowth(result);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted vector database ${result.vector_db_id}. All charges for it have stopped.\n`;
    default:
      return renderObservability(result);
  }
}

function renderObservability(
  result: Exclude<TirVectorDbCommandResult, LifecycleResult>
): string {
  switch (result.action) {
    case 'start':
    case 'stop':
      return renderState(result);
    case 'snapshot-list':
      return renderSnapshotList(result.items);
    case 'snapshot-create':
      return `Snapshot ${result.items[0]?.id ?? ''} scheduled for vector database ${result.vector_db_id}.\n`;
    case 'snapshot-restore':
      return result.cancelled
        ? 'Restore cancelled; nothing changed.\n'
        : `Restored snapshot ${result.snapshot_id} onto vector database ${result.vector_db_id}; status: ${statusLabel(result.item.status)}.\n`;
    case 'snapshot-delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted snapshot ${result.snapshot_id}.\n`;
    case 'metric-list':
      return renderMetricList(result.items);
    case 'metric-get':
      return renderMetricGet(result.items, result.unit);
    case 'credential-get':
      return renderCredential(result);
  }
}

function renderPlanList(items: TirPlanItem[]): string {
  if (items.length === 0) {
    return 'No vector database plans found.\n';
  }

  const table = buildTable({
    head: [
      'Plan ID',
      'Name',
      'vCPU',
      'Memory (GB)',
      'Price/hr',
      'Currency',
      'Available',
      'Free nodes'
    ]
  });
  for (const item of items) {
    table.push([
      item.hourly === null ? '' : String(item.hourly.plan_id),
      item.name,
      item.vcpu === null ? '' : String(item.vcpu),
      item.memory ?? '',
      item.hourly?.price === null || item.hourly?.price === undefined
        ? ''
        : String(item.hourly.price),
      item.currency ?? '',
      item.available ? 'yes' : 'no',
      item.available_nodes === null ? '' : String(item.available_nodes)
    ]);
  }

  return `${table.toString()}\nOnly hourly CPU plans are shown.\n`;
}

function renderList(items: TirVectorDbListItem[]): string {
  if (items.length === 0) {
    return `No vector databases in this project and location. Create one with \`${formatTirCommand('vector-db create')}\`.\n`;
  }

  const table = buildTable({
    head: ['ID', 'Name', 'Type', 'Status', 'Disk/Node', 'Updated']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.type,
      statusLabel(item.status),
      item.disk_size_gb === null ? '' : `${item.disk_size_gb} GB`,
      item.updated_at ?? ''
    ]);
  }

  return `${table.toString()}\nNext: ${formatTirCommand('vector-db get <vectorDbId>')}\n`;
}

export function renderDetail(item: TirVectorDbDetailItem): string {
  return [
    ...databaseBlock(item),
    ...planBlock(item),
    ...clusterBlock(item),
    nextLine(item)
  ]
    .join('\n')
    .concat('\n');
}

function databaseBlock(item: TirVectorDbDetailItem): string[] {
  return [
    `Vector database ${item.id} (${item.name})`,
    'Database:',
    `  Status: ${statusLabel(item.status)}`,
    `  Type: ${item.type}`,
    `  Created: ${item.created_at ?? ''}`,
    `  Endpoint: ${item.endpoint_url ?? ''}`,
    `  Dashboard: ${item.dashboard_url}`
  ];
}

function planBlock(item: TirVectorDbDetailItem): string[] {
  if (item.plan === null) {
    return [
      'Plan:',
      item.custom_sku === null
        ? '  Custom: -'
        : `  Custom: ${item.custom_sku.vcpu ?? '-'} vCPU / ${item.custom_sku.memory_gb ?? '-'} GB`
    ];
  }

  return [
    'Plan:',
    `  Name: ${item.plan.name ?? ''}`,
    `  vCPU: ${item.plan.vcpu ?? ''}`,
    `  RAM (GB): ${item.plan.memory_gb ?? ''}`,
    `  GPU: ${item.plan.gpu}`,
    `  Price/hr: ${item.plan.unit_price ?? ''} ${item.plan.currency ?? ''}`.trimEnd()
  ];
}

function clusterBlock(item: TirVectorDbDetailItem): string[] {
  return [
    'Cluster:',
    `  Type: ${item.cluster_type === 'e2e' ? 'E2E Cluster' : 'Private Cluster'}`,
    `  Nodes: ${item.node_count ?? ''}`,
    `  Disk per node (GB): ${item.disk_size_gb ?? ''}`,
    ...(item.private_cloud_name === null
      ? []
      : [`  Private cloud: ${item.private_cloud_name}`])
  ];
}

function nextLine(item: TirVectorDbDetailItem): string[] {
  return [`Next: ${formatTirCommand(`vector-db credential get ${item.id}`)}`];
}

function renderCreate(
  item: TirVectorDbDetailItem | undefined,
  waited: boolean
): string {
  if (item === undefined) {
    return 'Creation cancelled; nothing was created.\n';
  }
  if (!waited) {
    return `Vector database ${item.id} (${item.name}) is deploying. Check it with ${formatTirCommand(`vector-db get ${item.id}`)}, or wait with --wait.\n`;
  }
  return renderDetail(item);
}

function renderGrowth(
  result: Extract<TirVectorDbCommandResult, { action: 'resize' | 'scale' }>
): string {
  if (result.action === 'scale') {
    if (result.cancelled) {
      return 'Cancelled; nothing changed.\n';
    }
    const lead = result.changed
      ? `Vector database ${result.vector_db_id} now has ${result.node_count ?? ''} nodes.`
      : `Vector database ${result.vector_db_id} already has ${result.node_count ?? ''} nodes; nothing changed.`;
    return `${lead}\n${renderDetail(result.item)}`;
  }
  const lead = result.changed
    ? `Vector database ${result.vector_db_id} disk is now ${result.disk_size_gb} GB per node.`
    : `Vector database ${result.vector_db_id} already has a ${result.disk_size_gb} GB disk per node; nothing changed.`;
  return `${lead}\n${renderDetail(result.item)}`;
}

function renderState(
  result: Extract<TirVectorDbCommandResult, { action: 'start' | 'stop' }>
): string {
  const verb = result.action === 'start' ? 'started' : 'stopped';
  if (!result.changed) {
    return `Vector database ${result.vector_db_id} is already ${statusLabel(result.item.status)}; nothing changed.\n`;
  }
  return `Vector database ${result.vector_db_id} ${verb}; status: ${statusLabel(result.item.status)}.\n`;
}

function renderSnapshotList(items: TirVectorDbSnapshotItem[]): string {
  if (items.length === 0) {
    return 'No snapshots found.\n';
  }

  const table = buildTable({
    head: ['ID', 'Name', 'Created At', 'Status', 'Restoring']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.snapshot_time ?? '',
      statusLabel(item.status),
      item.restoring ? 'yes' : 'no'
    ]);
  }

  return `${table.toString()}\n`;
}

function renderMetricList(
  items: Extract<TirVectorDbCommandResult, { action: 'metric-list' }>['items']
): string {
  const table = buildTable({ head: ['Metric', 'Value'] });
  for (const item of items) {
    table.push([item.name, item.value === null ? '-' : String(item.value)]);
  }
  return `${table.toString()}\n`;
}

function renderMetricGet(
  items: TirVectorDbMetricSeriesItem[],
  unit: TirVectorDbMetricUnit
): string {
  const lines = items.map((item) => {
    const last = item.points[item.points.length - 1];
    const prefix = item.node === null ? '' : `${item.node}: `;
    const label =
      last?.label === null || last?.label === undefined
        ? ''
        : ` (${last.label})`;
    return `${prefix}${formatPointValue(last?.value ?? null, unit)}${label}`;
  });
  return `${lines.join('\n')}\nUse --json for the series.\n`;
}

function formatPointValue(
  value: number | null,
  unit: TirVectorDbMetricUnit
): string {
  if (value === null) {
    return '-';
  }
  if (unit === 'bytes') {
    return `${Math.round((value / 1024 ** 3) * 100) / 100} GB`;
  }
  if (unit === 'percent') {
    return `${value} %`;
  }
  if (unit === 'seconds') {
    return `${value} s`;
  }
  return String(value);
}

function renderCredential(
  result: Extract<TirVectorDbCommandResult, { action: 'credential-get' }>
): string {
  const { item } = result;
  const endpoint = item.endpoint_url ?? '';
  return [
    `Endpoint: ${endpoint}`,
    `Dashboard: ${item.dashboard_url}`,
    `API key: ${item.api_key}`,
    `Read-only API key: ${item.read_only_api_key}`,
    `Qdrant client: QdrantClient(host="${endpoint}", port=6333, api_key="<your-api-key>")`
  ]
    .join('\n')
    .concat('\n');
}

function statusLabel(status: string): string {
  return status
    .split('_')
    .map((word) =>
      word === '' ? word : `${word[0]?.toUpperCase()}${word.slice(1)}`
    )
    .join(' ');
}
