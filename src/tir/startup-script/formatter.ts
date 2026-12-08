import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type { TirStartupScriptCommandResult } from './types.js';

export function renderTirStartupScriptResult(
  result: TirStartupScriptCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list': {
      if (result.items.length === 0) {
        return `No startup scripts in this project. Add one with \`${formatTirCommand('startup-script create --name <name> --file <path>')}\`.\n`;
      }
      const table = buildTable({ head: ['ID', 'Name'] });
      for (const item of result.items) {
        table.push([String(item.id), item.name]);
      }
      return `${table.toString()}\n`;
    }
    case 'get':
      return `${result.item.name} (${result.item.id})\n\n${withNewline(result.item.script)}`;
    case 'create':
      return `Created startup script ${result.items[0]!.id} (${result.items[0]!.name}).\n`;
    case 'update':
      return result.changed
        ? `Updated startup script ${result.startup_script_id}.\n`
        : `Startup script ${result.startup_script_id} already has that name and text; nothing changed.\n`;
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted startup script ${result.startup_script_id}.\n`;
  }
}

function withNewline(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}
