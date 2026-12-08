import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import type {
  TirRegistryCommandResult,
  TirRegistryCredentialCommandResult,
  TirRegistryDeleteImageCommandResult,
  TirRegistryItem,
  TirRegistryRepositoryItem,
  TirRegistryTagItem
} from './types.js';

export function renderTirRegistryResult(
  result: TirRegistryCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? 'No registries found.\n'
        : renderRegistries(result.items);
    case 'get':
      return renderRegistries([result.item]);
    case 'create':
      return `Created registry.\n${renderRegistries(result.items)}`;
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deletion of registry ${result.registry_id} started.\n`;
    case 'credential-get':
      return renderCredential(result);
    case 'repository-list':
      return result.items.length === 0
        ? 'No repositories found.\n'
        : renderRepositories(result.items);
    case 'tag-list':
      return result.items.length === 0
        ? 'No tags found.\n'
        : renderTags(result.items);
    case 'repository-delete':
    case 'tag-delete':
      return renderImageDelete(result);
  }
}

function renderCredential(result: TirRegistryCredentialCommandResult): string {
  const { host, password, username } = result.item;
  return [
    `Host:     ${host}`,
    `Username: ${username}`,
    `Password: ${password}`,
    '',
    `Next: docker login ${host} -u ${username} --password-stdin   (paste the password above)`,
    ''
  ].join('\n');
}

function renderImageDelete(
  result: TirRegistryDeleteImageCommandResult
): string {
  if (result.cancelled) {
    return 'Deletion cancelled.\n';
  }

  return result.tag === undefined
    ? `Deleted repository ${result.repository}.\n`
    : `Deleted ${result.repository}:${result.tag} and its image.\n`;
}

function renderRegistries(items: TirRegistryItem[]): string {
  const table = buildTable({
    head: ['ID', 'Name', 'Host', 'Username', 'Size (GB)']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.host ?? '',
      item.username ?? '',
      item.size_gb === null ? '' : String(item.size_gb)
    ]);
  }

  return `${table.toString()}\n`;
}

function renderRepositories(items: TirRegistryRepositoryItem[]): string {
  const table = buildTable({
    head: ['Name', 'Image', 'Tags', 'Pulls', 'Updated']
  });
  for (const item of items) {
    table.push([
      item.name,
      item.image,
      item.tag_count === null ? '' : String(item.tag_count),
      item.pull_count === null ? '' : String(item.pull_count),
      item.updated_at ?? ''
    ]);
  }

  return `${table.toString()}\n`;
}

function renderTags(items: TirRegistryTagItem[]): string {
  const table = buildTable({
    head: ['Tag', 'Digest', 'Size (MB)', 'Pushed']
  });
  for (const item of items) {
    table.push([
      item.tag ?? '(untagged)',
      item.digest,
      item.size_mb === null ? '' : String(item.size_mb),
      item.pushed_at ?? ''
    ]);
  }

  return `${table.toString()}\n`;
}
