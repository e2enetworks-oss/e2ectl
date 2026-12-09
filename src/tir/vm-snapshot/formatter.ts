import { stableStringify } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import type { TirVmSnapshotCommandResult } from './types.js';

export function renderTirVmSnapshotResult(
  result: TirVmSnapshotCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify({ action: result.action, items: result.items.map((item) => ({ id: item.id, name: item.name })) })}\n`;
  }

  if (result.items.length === 0) {
    return 'No vm-snapshot items found.\n';
  }

  const table = buildTable({ head: ['ID', 'Name'] });
  for (const item of result.items) {
    table.push([String(item.id), item.name]);
  }

  return `${table.toString()}\n`;
}
