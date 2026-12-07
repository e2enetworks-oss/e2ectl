import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import { tirNotebookStatusLabel } from '../notebook/index.js';
import type { TirVpcCommandResult, TirVpcItem } from './types.js';

export function renderTirVpcResult(
  result: TirVpcCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return renderList(result.items);
    case 'get':
      return renderVpc(result.item);
    case 'create':
      return renderCreate(result.items[0], result.waited);
    case 'update':
      return result.changed
        ? `Renamed VPC ${result.vpc_id} to ${result.item.name}.\n`
        : `VPC ${result.vpc_id} is already named ${result.item.name}; nothing changed.\n`;
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted VPC ${result.vpc_id}.\n`;
  }
}

function renderList(items: TirVpcItem[]): string {
  if (items.length === 0) {
    return `No VPCs in this project and location. Create one with \`${formatTirCommand('vpc create')}\`.\n`;
  }
  const table = buildTable({
    head: ['ID', 'Name', 'CIDR', 'Status', 'Attached', 'Free IPs', 'Created']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.cidr,
      tirNotebookStatusLabel(item.status),
      String(item.attached_resources),
      item.available_ips === null ? '' : String(item.available_ips),
      item.created_at ?? ''
    ]);
  }
  return `${table.toString()}\nNext: ${formatTirCommand('vpc get <vpcId>')}\n`;
}

function renderVpc(item: TirVpcItem): string {
  return [
    `VPC ${item.id} (${item.name})`,
    `  CIDR: ${item.cidr}`,
    `  Network mask: ${item.network_mask ?? ''}`,
    `  Status: ${tirNotebookStatusLabel(item.status)}`,
    `  Location: ${item.location ?? ''}`,
    `  Attached resources: ${item.attached_resources}`,
    `  Free IPs: ${item.available_ips ?? ''}`,
    `  Assignable IPs: ${item.assignable_ips ?? ''}`,
    `  Created: ${item.created_at ?? ''}`
  ]
    .join('\n')
    .concat('\n');
}

function renderCreate(item: TirVpcItem | undefined, waited: boolean): string {
  if (item === undefined) {
    return 'Creation cancelled; nothing was created.\n';
  }
  return `${waited ? '' : `VPC ${item.id} (${item.name}) is being created; follow it with ${formatTirCommand(`vpc get ${item.id}`)}, or wait with --wait.\n`}${waited ? renderVpc(item) : ''}`;
}
