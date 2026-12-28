import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import type { TirTokenCommandResult } from './types.js';

export function renderTirTokenResult(
  result: TirTokenCommandResult,
  json: boolean
): string {
  return json
    ? `${stableStringify(result as unknown as JsonValue)}\n`
    : `${renderHuman(result)}\n`;
}

function renderHuman(result: TirTokenCommandResult): string {
  switch (result.action) {
    case 'list': {
      if (result.items.length === 0) {
        return 'No API tokens found. Only the tokens you made in this project are listed.';
      }

      const table = buildTable({ head: ['ID', 'Name', 'API Key', 'Expires'] });
      for (const item of result.items) {
        table.push([
          String(item.id),
          item.name,
          item.api_key,
          item.expires_on ?? ''
        ]);
      }
      return table.toString();
    }
    case 'create': {
      const [item] = result.items;
      return [
        `Created API token "${item.name}" (ID ${item.id}).`,
        `API key:    ${item.api_key}`,
        `Auth token: ${item.auth_token}`,
        `Expires:    ${item.expires_on ?? ''}`,
        'Save the API key and token now; e2ectl shows them only here.',
        'To use them, run `e2ectl configure` or `e2ectl profile import`.'
      ].join('\n');
    }
    case 'delete':
      return result.cancelled
        ? 'Revoke cancelled.'
        : `Revoked API token ${result.token_id}.`;
  }
}
