import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import type {
  TirDatasetCommandResult,
  TirDatasetCredentialCommandResult,
  TirDatasetItem
} from './types.js';

export function renderTirDatasetResult(
  result: TirDatasetCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? 'No datasets found.\n'
        : renderTable(result.items);
    case 'get':
      return renderTable([result.item]);
    case 'create':
      return `Created dataset.\n${renderTable(result.items)}`;
    case 'update':
      return result.changed
        ? `Resized dataset ${result.dataset_id}.\n${renderTable([result.item])}`
        : renderTable([result.item]);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted dataset ${result.dataset_id}.\n`;
    case 'credential-get':
      return renderCredential(result);
  }
}

function renderCredential(result: TirDatasetCredentialCommandResult): string {
  const { access_key, bucket, endpoint, secret_key } = result.item;
  const alias = `dataset-${result.dataset_id}`;
  return [
    `Endpoint:   ${endpoint}`,
    `Bucket:     ${bucket}`,
    `Access key: ${access_key}`,
    `Secret key: ${secret_key}`,
    '',
    // No keys on the command line, where shell history keeps them: mc
    // prompts for both.
    `Next: mc alias set ${alias} ${endpoint}`,
    `      mc cp -r ./data ${alias}/${bucket}`,
    ''
  ].join('\n');
}

function renderTable(items: TirDatasetItem[]): string {
  const table = buildTable({
    head: ['ID', 'Name', 'Type', 'Status', 'Size', 'Bucket', 'On container']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.volume_mode === 'block' ? 'disk (block)' : item.type,
      item.status ?? '',
      item.size_gb === null ? '' : `${item.size_gb} GB`,
      item.bucket ?? '',
      item.mounted === null ? '' : item.mounted ? 'yes' : 'no'
    ]);
  }

  return `${table.toString()}\n`;
}
