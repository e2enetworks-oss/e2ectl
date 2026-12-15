import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirParameterGroupCommandResult,
  TirParameterGroupTemplateParameter
} from './types.js';

export function renderTirParameterGroupResult(
  result: TirParameterGroupCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return renderList(result.items);
    case 'get':
      return renderGet(result.item);
    case 'create':
      return `Created parameter group ${result.items[0]!.id} (${result.items[0]!.name}).\n`;
    case 'update': {
      const head = result.changed
        ? `Updated parameter group ${result.parameter_group_id}.\n`
        : `Parameter group ${result.parameter_group_id} is already up to date; nothing changed.\n`;
      return result.apply_failed.length === 0
        ? head
        : `${head}${renderApplyFailed(result.apply_failed)}`;
    }
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted parameter group ${result.parameter_group_id}.\n`;
    case 'template-list':
      return renderTemplateList(result.items);
    case 'template-get':
      return renderTemplateGet(result.item.parameters);
  }
}

function renderList(
  items: Extract<TirParameterGroupCommandResult, { action: 'list' }>['items']
): string {
  if (items.length === 0) {
    return `No parameter groups of yours in this project and location. Create one with \`${formatTirCommand('parameter-group create --name <name> --template-id <id>')}\`.\n`;
  }

  const table = buildTable({
    head: ['ID', 'Name', 'Family', 'Overrides', 'Attached']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.family,
      String(Object.keys(item.parameters).length),
      item.attached_databases.map((database) => database.name).join(', ')
    ]);
  }
  return `${table.toString()}\n`;
}

function renderGet(
  item: Extract<TirParameterGroupCommandResult, { action: 'get' }>['item']
): string {
  const lines = [
    `ID: ${item.id}`,
    `Name: ${item.name}`,
    `Family: ${item.family}`,
    `Description: ${item.description === '' ? '-' : item.description}`,
    `Attached: ${
      item.attached_databases.length === 0
        ? 'no'
        : item.attached_databases
            .map((database) => `${database.name} (${database.id})`)
            .join(', ')
    }`
  ];
  const overrides = Object.entries(item.parameters);
  if (overrides.length > 0) {
    const table = buildTable({ head: ['Parameter', 'Value'] });
    for (const [name, value] of overrides) {
      table.push([name, value]);
    }
    lines.push('', 'Overrides:', table.toString());
  } else {
    lines.push('Overrides: none (engine defaults).');
  }
  return `${lines.join('\n')}\n`;
}

function renderApplyFailed(names: readonly string[]): string {
  return `Not applied to: ${names.join(', ')}. Re-attach after the database is running.\n`;
}

function renderTemplateList(
  items: Extract<
    TirParameterGroupCommandResult,
    { action: 'template-list' }
  >['items']
): string {
  if (items.length === 0) {
    return 'No parameter group templates are available.\n';
  }
  const table = buildTable({ head: ['ID', 'Family', 'Engine', 'Version'] });
  for (const item of items) {
    table.push([
      String(item.id),
      item.family,
      item.engine,
      item.engine_version
    ]);
  }
  return `${table.toString()}\n`;
}

function renderTemplateGet(
  parameters: readonly TirParameterGroupTemplateParameter[]
): string {
  const table = buildTable({
    head: ['Name', 'Default', 'Type', 'Allowed values', 'Modifiable', 'Section']
  });
  for (const parameter of parameters) {
    table.push([
      parameter.parameterName,
      formatDefault(parameter.parameterValue),
      parameter.dataType ?? '',
      parameter.allowedValues ?? '',
      parameter.isModifiable === false ? 'no' : 'yes',
      parameter.source ?? parameter.applyType ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function formatDefault(value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}
