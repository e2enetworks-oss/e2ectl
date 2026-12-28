import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import { formatTirExternalIntegrationCommand } from '../external-integration/index.js';
import type {
  TirModelLibraryCommandResult,
  TirModelLibraryItem
} from './types.js';

export function renderTirModelLibraryResult(
  result: TirModelLibraryCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? 'No catalogue models found.\n'
        : renderList(result.items);
    case 'get':
      return renderDetail(result.item);
  }
}

function renderList(items: TirModelLibraryItem[]): string {
  const table = buildTable({
    head: [
      'Name',
      'Slug',
      'Provider',
      'Modality',
      'GPUs',
      'Params',
      'Context',
      'Min VRAM',
      'Features'
    ]
  });
  for (const item of items) {
    table.push([
      item.name,
      item.slug,
      item.provider ?? '',
      item.modality ?? '',
      item.runs_on.join(', '),
      fact(item, /param/i),
      fact(item, /context/i),
      fact(item, /vram|memory/i),
      item.tags.join(', ')
    ]);
  }

  return `${table.toString()}\n`;
}

function renderDetail(item: TirModelLibraryItem): string {
  const lines = [
    `Name: ${item.name}`,
    `Slug: ${item.slug}`,
    `Provider: ${item.provider ?? ''}`,
    `Modality: ${item.modality ?? ''}`,
    `HF model: ${item.hf_model_id ?? 'none'}`,
    `Gated on Hugging Face: ${item.requires_hf_integration ? 'yes' : 'no'}`,
    'Every Hugging Face model needs a Hugging Face integration; gated means your token must also have access to the model.',
    `Fitting GPU sizes: ${item.runs_on.length === 0 ? 'any GPU plan' : item.runs_on.join(', ')}`
  ];
  if (item.description !== null && item.description !== '') {
    lines.push(`Description: ${item.description}`);
  }
  if (item.facts.length > 0) {
    lines.push('Facts:');
    for (const entry of item.facts) {
      lines.push(`  ${entry.label}: ${entry.value}`);
    }
  }
  lines.push(
    '',
    'Next steps:',
    `  ${formatTirCommand('endpoint framework list')}   # pick a framework and version`,
    `  ${formatTirCommand('endpoint plan list --framework vllm')}   # pick a GPU plan`,
    // endpoint create downloads any Hugging Face model with an integration.
    `  ${formatTirExternalIntegrationCommand('list --type hugging-face')}   # find --hf-integration-id`
  );
  return `${lines.join('\n')}\n`;
}

function fact(item: TirModelLibraryItem, pattern: RegExp): string {
  return item.facts.find((entry) => pattern.test(entry.label))?.value ?? '';
}
