import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirReservedIpCommandResult,
  TirReservedIpItem,
  TirVpcIpCommandResult
} from './types.js';

export function renderTirReservedIpResult(
  result: TirReservedIpCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list': {
      const footer = `${result.available} of ${result.limit} reserved IPs left in ${result.location}.\n`;
      return result.items.length === 0
        ? `No reserved IPs. Reserve one with \`${formatTirCommand('reserved-ip create')}\`.\n${footer}`
        : `${formatTable(result.items)}\n${footer}`;
    }
    case 'create': {
      if (result.cancelled) {
        return 'Reservation cancelled.\n';
      }
      const [item] = result.items;
      return `Reserved IP ${item!.id}: ${item!.ip_address}. It is billed monthly until you delete it.\n`;
    }
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Released reserved IP ${result.reserved_ip_id}.\n`;
    case 'reserve': {
      if (result.cancelled) {
        return 'Reservation cancelled.\n';
      }
      const target =
        'container_id' in result
          ? `container ${result.container_id}`
          : 'vm_id' in result
            ? `VM ${result.vm_id}`
            : `training cluster ${result.training_cluster_id}`;
      return `Reserved IP ${result.item!.id}: ${result.item!.ip_address} is now reserved and stays with ${target}. It is billed monthly until you delete it.\n`;
    }
  }
}

function formatTable(items: TirReservedIpItem[]): string {
  const table = buildTable({
    head: ['ID', 'IP', 'Status', 'Attached To', 'Created']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.ip_address,
      item.status,
      formatHolder(item),
      item.created_at
    ]);
  }
  return table.toString();
}

function formatHolder({ attached_to: holder }: TirReservedIpItem): string {
  return holder === null ? '' : `${holder.type} ${holder.id} (${holder.name})`;
}

export function renderTirVpcIpResult(
  result: TirVpcIpCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }
  if (result.action === 'create') {
    const [item] = result.items;
    return `Reserved VPC IP ${item!.id}: ${item!.ip_address} from ${item!.vpc_name ?? 'the VPC'}.\n`;
  }
  if (result.action === 'delete') {
    return result.cancelled
      ? 'Deletion cancelled.\n'
      : `Released VPC IP ${result.vpc_ip_id}.\n`;
  }
  if (result.items.length === 0) {
    return `No VPC IPs. Reserve one with \`${formatTirCommand('vpc-ip create')}\`.\n`;
  }
  const table = buildTable({
    head: ['ID', 'IP', 'VPC', 'Status', 'Connection', 'Attached To']
  });
  for (const item of result.items) {
    table.push([
      String(item.id),
      item.ip_address,
      item.vpc_name ?? '',
      item.status,
      item.connection_status ?? '',
      formatHolder(item)
    ]);
  }
  return `${table.toString()}\n`;
}
