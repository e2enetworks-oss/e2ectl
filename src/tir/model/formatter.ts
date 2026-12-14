import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import { formatBytes } from '../transfer.js';
import type {
  TirModelCommandResult,
  TirModelCredentialCommandResult,
  TirModelItem,
  TirModelObjectItem
} from './types.js';

export function renderTirModelResult(
  result: TirModelCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? 'No model repositories in this project and location.\n'
        : `${renderTable(result.items)}\n`;
    case 'get':
      return renderDetail(result.item);
    case 'create':
      return `Created model repository ${result.items[0]!.id}.\n${renderDetail(result.items[0]!)}\nNext: \`${formatTirCommand(`model credential get ${result.items[0]!.id}`)}\` prints the upload keys.\n`;
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted model repository ${result.model_id}.\n`;
    case 'credential-get':
      return renderCredential(result);
    case 'object-list':
      return result.items.length === 0
        ? 'The bucket is empty.\n'
        : `${renderObjectTable(result.items)}\n`;
    case 'object-delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted ${result.object_name}.\n`;
    case 'object-upload':
      return `Uploaded ${result.object_name} (${formatBytes(result.size_bytes)}).\n`;
    case 'object-download':
      return `Saved ${result.object_name} to ${result.path} (${formatBytes(result.size_bytes)}).\n`;
  }
}

function renderTable(items: TirModelItem[]): string {
  const table = buildTable({
    head: ['ID', 'Name', 'Model Type', 'Score', 'Updated']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.model_type ?? '',
      formatScore(item.score),
      item.updated_at ?? ''
    ]);
  }
  return table.toString();
}

function renderDetail(item: TirModelItem): string {
  const lines = [
    `ID: ${item.id}`,
    `Name: ${item.name}`,
    `Model type: ${item.model_type ?? ''}`,
    `Storage: ${storageLabel(item.storage_type)}`,
    `Status: ${item.status ?? ''}`,
    `Bucket: ${item.bucket.bucket_name ?? ''}`,
    `Bucket URL: ${item.bucket.bucket_url ?? ''}`,
    `Created: ${item.created_at ?? ''}`,
    `Updated: ${item.updated_at ?? ''}`
  ];
  if (item.credential_hint !== undefined) {
    lines.push(
      `Credentials: \`${formatTirCommand(`model credential get ${item.id}`)}\``
    );
  }
  return `${lines.join('\n')}\n`;
}

function renderCredential(result: TirModelCredentialCommandResult): string {
  const { access_key, bucket_name, bucket_url, endpoint, secret_key } =
    result.item;
  const alias = `model-${result.model_id}`;
  return [
    `Endpoint:   ${endpoint}`,
    `Bucket:     ${bucket_name}`,
    `Bucket URL: ${bucket_url}`,
    `Access key: ${access_key}`,
    `Secret key: ${secret_key}`,
    '',
    `Next: mc alias set ${alias} ${endpoint}`,
    `      mc cp -r ./weights ${alias}/${bucket_name}`,
    ''
  ].join('\n');
}

function renderObjectTable(items: TirModelObjectItem[]): string {
  const table = buildTable({ head: ['Name', 'Size', 'Modified', 'Folder'] });
  for (const item of items) {
    table.push([
      item.name,
      item.size === null ? '' : String(item.size),
      item.last_modified ?? '',
      item.is_dir ? 'yes' : ''
    ]);
  }
  return table.toString();
}

function storageLabel(storageType: string | null): string {
  switch (storageType) {
    case 'managed':
      return 'new (managed bucket)';
    case 'e2e_s3':
      return 'existing EOS bucket';
    case 'external':
      return 'external bucket';
    default:
      return storageType ?? '';
  }
}

function formatScore(score: Record<string, unknown>): string {
  return Object.keys(score).length === 0 ? '' : JSON.stringify(score);
}
