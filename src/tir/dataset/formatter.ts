import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import { formatBytes } from '../transfer.js';
import type {
  TirDatasetCommandResult,
  TirDatasetCredentialCommandResult,
  TirDatasetItem,
  TirDatasetObjectCommandResult,
  TirDatasetObjectItem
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
    case 'empty':
      return result.cancelled
        ? 'Empty cancelled.\n'
        : `Emptying dataset ${result.dataset_id} has started. Large buckets take a while; \`${formatTirCommand(`dataset object list ${result.dataset_id}`)}\` shows what is left.\n`;
    default:
      return renderObjectResult(result);
  }
}

function renderObjectResult(result: TirDatasetObjectCommandResult): string {
  switch (result.action) {
    case 'object-list':
      return result.items.length === 0
        ? 'No objects here.\n'
        : renderObjectTable(result.items);
    case 'object-upload':
      return `Uploaded ${result.object_name} (${formatBytes(result.size_bytes)}).\n`;
    case 'object-download':
      return `Saved ${result.object_name} to ${result.path} (${formatBytes(result.size_bytes)}).\n`;
    case 'object-delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted ${result.object_name}.\n`;
  }
}

function renderObjectTable(items: TirDatasetObjectItem[]): string {
  const table = buildTable({ head: ['Name', 'Size', 'Modified', 'Folder'] });
  for (const item of items) {
    table.push([
      item.name,
      item.size === null || item.is_dir ? '' : formatBytes(item.size),
      item.last_modified ?? '',
      item.is_dir ? 'yes' : ''
    ]);
  }
  return `${table.toString()}\n`;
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
