import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirSecurityGroupCommandResult,
  TirSecurityGroupDetailItem,
  TirSecurityGroupItem
} from './types.js';

export function renderTirSecurityGroupResult(
  result: TirSecurityGroupCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? `No security groups in this project and location. Create one with an SSH rule: \`${formatTirCommand('security-group create --name <name> --rules-file <path>')}\`.\n`
        : `${formatTable(result.items)}\n`;
    case 'get':
      return formatDetail(result.item);
    case 'create':
      return `Created security group ${result.items[0]!.id} (${result.items[0]!.name}).\n`;
    case 'update':
      return result.changed
        ? `Updated security group ${result.security_group_id}.\n`
        : `Security group ${result.security_group_id} already has that name and description; nothing changed.\n`;
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted security group ${result.security_group_id}.\n`;
  }
}

function formatTable(items: TirSecurityGroupItem[]): string {
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Default',
      'Inbound',
      'Outbound',
      'Attached',
      'Created'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.default ? 'yes' : '',
      String(item.inbound_rule_count),
      String(item.outbound_rule_count),
      String(item.attached.length),
      item.created_at
    ]);
  }
  return table.toString();
}

function formatDetail(item: TirSecurityGroupDetailItem): string {
  const lines = [
    `ID: ${item.id}`,
    `Name: ${item.name}`,
    `Description: ${item.description}`,
    `Default SSH group: ${item.default ? 'yes' : 'no'}`,
    `Created: ${item.created_at}`,
    item.attached.length === 0 ? 'Attached to: nothing' : 'Attached to:',
    ...item.attached.map(
      (attachment) =>
        `  ${attachment.type} ${attachment.id} (${attachment.name})`
    )
  ];
  if (item.rules.length === 0) {
    return `${[...lines, 'Rules: none'].join('\n')}\n`;
  }

  const table = buildTable({
    head: [
      'Direction',
      'Protocol',
      'Ports',
      'Source/Destination',
      'Description'
    ]
  });
  for (const rule of item.rules) {
    // A vpc rule (made in the console) is limited to one address: say so,
    // rather than read as open to anywhere.
    const cidr = `${rule.cidr_ip ?? ''}/${rule.cidr_subnet ?? 32}`;
    table.push([
      rule.rule_type,
      rule.protocol_type,
      rule.ports.length === 0 ? 'all' : rule.ports.join(', '),
      rule.network_type === 'any'
        ? 'any'
        : rule.network_type === 'manual'
          ? cidr
          : `${rule.network_type} ${cidr}`,
      rule.description ?? ''
    ]);
  }
  return `${[...lines, 'Rules:', table.toString()].join('\n')}\n`;
}
