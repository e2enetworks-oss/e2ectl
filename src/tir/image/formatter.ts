import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type { TirImageItem } from './types.js';

// The human table of a product's image list. planListCommand is the
// product's plan list, such as "container plan list".
export function renderTirImageTable(
  items: TirImageItem[],
  planListCommand: string
): string {
  if (items.length === 0) {
    return 'No TIR images found.\n';
  }

  const table = buildTable({
    head: ['Version ID', 'Image', 'Version', 'App', 'CPU', 'GPU', 'Description']
  });
  for (const item of items) {
    table.push([
      String(item.version_id),
      item.image_name,
      item.version,
      item.app,
      item.cpu ? 'yes' : 'no',
      item.gpu ? 'yes' : 'no',
      item.description
    ]);
  }

  return `${table.toString()}\nNext: ${formatTirCommand(`${planListCommand} --image-version-id <version-id>`)}\n`;
}
