import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type { TirSshKeyCommandResult, TirSshKeyItem } from './types.js';

export function renderTirSshKeyResult(
  result: TirSshKeyCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? `No TIR SSH keys found. Add one with \`${formatTirCommand('ssh-key create --name <name> --public-key-file <path>')}\`.\n`
        : `${formatTable(result.items)}\n`;
    case 'get': {
      const { item } = result;
      const lines = [
        `ID: ${item.id}`,
        `Name: ${item.name}`,
        `Type: ${item.type}`,
        `Added: ${item.created_on}`,
        `Public key: ${item.public_key}`,
        item.used_by.length === 0 ? 'Used by: nothing' : 'Used by:'
      ];
      for (const usage of item.used_by) {
        lines.push(
          `  ${usage.type} ${usage.id} (${usage.name}) in project ${usage.project_name ?? ''} (${usage.project_id ?? ''})`
        );
      }
      return `${lines.join('\n')}\n`;
    }
    case 'create': {
      const [item] = result.items;
      return result.created
        ? `Added SSH key ${item!.id} (${item!.name}).\n`
        : `This key is already saved as ${item!.id} (${item!.name}); nothing was added.\n`;
    }
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted SSH key ${result.ssh_key_id}.\n`;
  }
}

function formatTable(items: TirSshKeyItem[]): string {
  const table = buildTable({
    head: ['ID', 'Name', 'Type', 'Used By', 'Added']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.type,
      String(item.used_by_count),
      item.created_on
    ]);
  }
  return table.toString();
}
