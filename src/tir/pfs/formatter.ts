import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import type { TirPfsCommandResult, TirPfsItem } from './types.js';

export function renderTirPfsResult(
  result: TirPfsCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? 'No PFS found.\n'
        : renderTable(result.items);
    case 'get':
      return renderTable([result.item]);
    case 'create':
      return `Created PFS.\n${renderTable(result.items)}`;
    case 'update':
      return result.changed
        ? `Resized PFS ${result.pfs_id}.\n${renderTable([result.item])}`
        : renderTable([result.item]);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted PFS ${result.pfs_id}.\n`;
  }
}

function renderTable(items: TirPfsItem[]): string {
  const table = buildTable({
    head: ['ID', 'Name', 'Size (GB)', 'Status', 'Progress', 'Created']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.size_gb === null ? '' : String(item.size_gb),
      item.status ?? '',
      item.progress === null ? '' : `${item.progress}%`,
      item.created_at ?? ''
    ]);
  }

  return `${table.toString()}\n`;
}
