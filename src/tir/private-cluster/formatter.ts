import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { afterTermLine, formatTirCommand } from '../api.js';
import { renderTirPlanTable } from '../plan/index.js';
import type {
  TirPrivateClusterCommandResult,
  TirPrivateClusterItem,
  TirPrivateClusterNodeItem
} from './types.js';

export function renderTirPrivateClusterResult(
  result: TirPrivateClusterCommandResult,
  json: boolean
): string {
  return json
    ? `${stableStringify(result as unknown as JsonValue)}\n`
    : renderHuman(result);
}

function renderHuman(result: TirPrivateClusterCommandResult): string {
  switch (result.action) {
    case 'list':
      return renderList(result.items);
    case 'get':
      return renderDetail(result.item);
    case 'node-list':
      return renderNodes(result.items);
    case 'plan-list':
      return result.items.length === 0
        ? 'No private cluster plans are offered in this location right now.\n'
        : renderTirPlanTable(result.items, { freeNodes: true });
    case 'create':
      return renderCreate(result);
    case 'allocation-add':
    case 'allocation-remove':
      return `Project ${result.project_id} now holds ${result.allocated_nodes} node${result.allocated_nodes === 1 ? '' : 's'} of private cluster ${result.item.name} (${result.private_cluster_id}); ${result.item.nodes.unallocated ?? '?'} unallocated.\n`;
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted private cluster ${result.private_cluster_id}.\n`;
  }
}

function renderCreate(
  result: Extract<TirPrivateClusterCommandResult, { action: 'create' }>
): string {
  const item = result.items[0];
  if (result.cancelled || item === undefined) {
    return 'Create cancelled.\n';
  }
  return `Created private cluster ${item.name} (${item.id}) with ${item.nodes.total ?? '?'} nodes.\n${afterTermLine(result.billing, 'private cluster')}Allocate nodes to a project with \`${formatTirCommand(`private-cluster allocation add ${item.id} --nodes <n>`)}\`.\n`;
}

function renderList(items: TirPrivateClusterItem[]): string {
  if (items.length === 0) {
    return `No private clusters in this location. Create one with \`${formatTirCommand('private-cluster create')}\`.\n`;
  }

  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Status',
      'Plan',
      'Billing',
      'Nodes',
      'Allocated',
      'Available'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.status,
      planLabel(item),
      item.billing.billing_type ?? '',
      count(item.nodes.total),
      count(item.nodes.allocated),
      count(item.nodes.unallocated)
    ]);
  }
  return `${table.toString()}\n`;
}

function renderNodes(items: TirPrivateClusterNodeItem[]): string {
  if (items.length === 0) {
    // The API leaves out nodes that a training cluster uses.
    return 'No free nodes: training clusters use all of them.\n';
  }

  const withStorage = items.some((item) => item.local_storage !== null);
  const table = buildTable({
    head: [
      'Node',
      'Free GPUs',
      'Free vCPU',
      'Free Memory (GB)',
      ...(withStorage
        ? ['Local Storage ID', 'Local Storage', 'Size (GB)', 'Available']
        : [])
    ]
  });
  for (const { free, local_storage: storage, name } of items) {
    table.push([
      name,
      count(free.gpu),
      count(free.vcpu),
      count(free.memory_gb),
      ...(withStorage
        ? [
            count(storage?.id ?? null),
            storage?.name ?? '',
            count(storage?.size_gb ?? null),
            storage?.available === true ? 'yes' : 'no'
          ]
        : [])
    ]);
  }
  return `${table.toString()}\n`;
}

function renderDetail(item: TirPrivateClusterItem): string {
  const { billing } = item;
  const rows: [string, string][] = [
    ['ID', String(item.id)],
    ['Name', item.name],
    ['Status', item.status],
    ['Location', item.location ?? ''],
    ['Plan', `${planLabel(item)} (plan id ${count(billing.plan_id)})`],
    ['Billing', billingLabel(item)],
    [
      'Nodes',
      `${count(item.nodes.total)} total, ${count(item.nodes.allocated)} allocated, ${count(item.nodes.unallocated)} available`
    ],
    ['Created', item.created_at ?? '']
  ];
  const lines = rows.map(([key, value]) => `${key}: ${value}`).join('\n');

  if (item.allocations.length === 0) {
    return `${lines}\n\nNo project holds nodes of this private cluster.\n`;
  }

  const table = buildTable({
    head: ['Project ID', 'Project', 'Nodes', 'In Use', 'Free']
  });
  for (const share of item.allocations) {
    table.push([
      count(share.project_id),
      share.project_name ?? '',
      String(share.nodes),
      count(share.used_nodes),
      count(share.free_nodes)
    ]);
  }
  return `${lines}\n\nProject allocations:\n${table.toString()}\n`;
}

function planLabel(item: TirPrivateClusterItem): string {
  const { gpu, name } = item.plan;
  if (gpu === null) {
    return name ?? '';
  }
  return gpu.count === null ? gpu.type : `${gpu.count}x ${gpu.type}`;
}

function billingLabel(item: TirPrivateClusterItem): string {
  const { billing } = item;
  const price =
    billing.unit_price === null
      ? ''
      : ` at ${billing.unit_price} ${billing.currency ?? ''}`.trimEnd();
  if (billing.billing_type !== 'committed') {
    return `${billing.billing_type ?? ''}${price}${price === '' ? '' : ' per node per hour'}`;
  }
  const perNode = price === '' ? '' : ' per node';
  const term =
    billing.committed_days === null
      ? ''
      : ` for ${billing.committed_days} days`;
  const until =
    billing.committed_until === null
      ? ''
      : `, until ${billing.committed_until}`;
  const after =
    billing.post_commit_behavior === null
      ? ''
      : `, then ${billing.post_commit_behavior}`;
  return `committed${price}${perNode}${term}${until}${after}`;
}

function count(value: number | null): string {
  return value === null ? '-' : String(value);
}
