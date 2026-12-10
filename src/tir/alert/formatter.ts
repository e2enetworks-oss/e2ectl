import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirAlertCommandResult,
  TirAlertGroupItem,
  TirAlertItem
} from './types.js';

export function renderTirAlertResult(
  result: TirAlertCommandResult,
  json: boolean
): string {
  return json
    ? `${stableStringify(result as unknown as JsonValue)}\n`
    : `${renderHuman(result)}\n`;
}

function renderHuman(result: TirAlertCommandResult): string {
  switch (result.action) {
    case 'list':
      return formatAlertTable(result.items);
    case 'get':
      return formatAlert(result.item);
    case 'create':
      return `Created alert ${result.items[0].id}.\n${formatAlert(result.items[0])}`;
    case 'update':
      return result.changed
        ? `Updated alert ${result.alert_id}.\n${formatAlert(result.item)}`
        : formatAlert(result.item);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.'
        : `Deleted alert ${result.alert_id}.`;
    case 'group-list':
      return formatGroupTable(result.items);
    case 'group-get':
      return formatGroup(result.item);
    case 'group-create':
      return `Created notification group ${result.items[0].id}.\n${formatGroup(result.items[0])}`;
    case 'group-test':
      return `Slack accepted the test message (${result.mode === 'token' ? 'bot token' : 'webhook'}).`;
    case 'group-update':
      return result.changed
        ? `Updated notification group ${result.alert_group_id}.\n${formatGroup(result.item)}`
        : formatGroup(result.item);
  }
}

function formatAlertTable(items: TirAlertItem[]): string {
  if (items.length === 0) {
    return 'No alerts found.';
  }

  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Resource',
      'Condition',
      'Severity',
      'For',
      'Groups',
      'Attached'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.resource_type,
      formatCondition(item),
      item.severity,
      item.duration ?? '',
      item.group_ids.join(', '),
      String(item.attached.length)
    ]);
  }
  return table.toString();
}

function formatAlert(item: TirAlertItem): string {
  const attached =
    item.attached.length === 0
      ? 'none'
      : item.attached
          .map((resource) => `${resource.name} (${resource.id})`)
          .join(', ');
  return [
    `ID:        ${item.id}`,
    `Name:      ${item.name}`,
    `Resource:  ${item.resource_type}`,
    `Condition: ${formatCondition(item)}`,
    `Severity:  ${item.severity}`,
    `For:       ${item.duration ?? ''}`,
    `Groups:    ${item.group_ids.join(', ')}`,
    `Attached:  ${attached}`,
    `Location:  ${item.location ?? ''}`
  ].join('\n');
}

function formatCondition(item: TirAlertItem): string {
  const unit = item.unit === null ? '' : ` ${item.unit}`;
  return `${item.metric} ${item.operator} ${item.threshold}${unit}`;
}

function formatGroupTable(items: TirAlertGroupItem[]): string {
  if (items.length === 0) {
    return `No notification groups found. Create one with ${formatTirCommand('alert group create')}.`;
  }

  const table = buildTable({
    head: ['ID', 'Name', 'Type', 'Members', 'Sends To', 'Alerts']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.type,
      String(item.member_ids.length),
      item.url_host ?? '',
      item.alert_ids.join(', ')
    ]);
  }
  return table.toString();
}

function formatGroup(item: TirAlertGroupItem): string {
  return [
    `ID:          ${item.id}`,
    `Name:        ${item.name}`,
    `Type:        ${item.type}`,
    `Description: ${item.description ?? ''}`,
    `Members:     ${item.member_ids.length}`,
    ...(item.url_host === null ? [] : [`Sends to:    ${item.url_host}`]),
    `Alerts:      ${item.alert_ids.join(', ')}`
  ].join('\n');
}
