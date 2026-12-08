import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import type { TirSfsCommandResult, TirSfsItem } from './types.js';

export function renderTirSfsResult(
  result: TirSfsCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? 'No SFS found.\n'
        : renderTable(result.items);
    case 'get':
      return renderTable([result.item]);
    case 'create':
      return `Created SFS.\n${renderTable(result.items)}`;
    case 'update':
      return result.changed
        ? `Resized SFS ${result.sfs_id}.\n${renderTable([result.item])}`
        : renderTable([result.item]);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted SFS ${result.sfs_id}.\n`;
  }
}

function renderTable(items: TirSfsItem[]): string {
  const table = buildTable({
    head: ['ID', 'Name', 'Size (GB)', 'Location', 'Created']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.size_gb === null ? '' : String(item.size_gb),
      item.location ?? '',
      item.created_at ?? ''
    ]);
  }

  return `${table.toString()}\n`;
}
