import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import type { TirIntegrationCommandResult } from './types.js';

export function renderTirIntegrationResult(
  result: TirIntegrationCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  if (result.items.length === 0) {
    return 'No Hugging Face integrations in this project. Add one in the console, then retry.\n';
  }

  const table = buildTable({ head: ['ID', 'Name', 'Type'] });
  for (const item of result.items) {
    table.push([
      String(item.id),
      item.name,
      item.type === 'hugging-face' ? 'Hugging Face' : item.type
    ]);
  }

  return `${table.toString()}\n`;
}
