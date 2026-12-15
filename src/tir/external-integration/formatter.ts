import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import {
  formatTirExternalIntegrationCommand,
  integrationTypeLabel,
  type TirExternalIntegrationCommandResult,
  type TirExternalIntegrationItem
} from './types.js';

export function renderTirExternalIntegrationResult(
  result: TirExternalIntegrationCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? `No external integrations of this type in this project. Create one with \`${formatTirExternalIntegrationCommand('create --type <type> --name <name>')}\`.\n`
        : renderTable(result.items);
    case 'create':
      return renderWritten('Created', result.items[0]!);
    case 'update':
      return renderWritten('Updated', result.items[0]!);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted external integration ${result.integration_id}.\n`;
  }
}

function renderTable(items: TirExternalIntegrationItem[]): string {
  const table = buildTable({ head: ['ID', 'Name', 'Type'] });
  for (const item of items) {
    table.push([String(item.id), item.name, integrationTypeLabel(item.type)]);
  }
  return `${table.toString()}\n`;
}

function renderWritten(verb: string, item: TirExternalIntegrationItem): string {
  const label = integrationTypeLabel(item.type);
  // E2E saves the token only after the provider accepts it.
  const line = `${verb} ${label} external integration ${item.id} (${item.name}). ${label} accepted the token.\n`;
  return item.type === 'hugging-face'
    ? `${line}To deploy a Hugging Face model with it, pass --hf-integration-id ${item.id} to \`${formatTirCommand('endpoint create')}\`.\n`
    : line;
}
