import { stableStringify } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import type { TirFirewallCommandResult } from './types.js';

export function renderTirFirewallResult(
  result: TirFirewallCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify({ action: result.action, items: result.items.map((item) => ({ id: item.id, name: item.name })) })}\n`;
  }

  if (result.items.length === 0) {
    return 'No firewall items found.\n';
  }

  const table = buildTable({ head: ['ID', 'Name'] });
  for (const item of result.items) {
    table.push([String(item.id), item.name]);
  }

  return `${table.toString()}\n`;
}
