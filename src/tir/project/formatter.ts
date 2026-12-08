import { buildTable } from '../../core/table.js';

import { stableStringify, type JsonValue } from '../../core/json.js';
import { formatTirCommand } from '../api.js';
import type {
  TirProjectCommandResult,
  TirProjectListCommandResult,
  TirProjectMemberCommandResult,
  TirProjectMemberListCommandResult
} from './types.js';

export function renderTirProjectResult(
  result: TirProjectCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  return renderProjectList(result);
}

export function renderTirProjectMemberResult(
  result: TirProjectMemberCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  return renderMemberList(result);
}

function renderProjectList(result: TirProjectListCommandResult): string {
  if (result.items.length === 0) {
    return `No projects found in TIR account ${result.account_id}.\n`;
  }

  const table = buildTable({ head: ['ID', 'Name', 'Created'] });
  for (const item of result.items) {
    table.push([String(item.id), item.name, item.created_at]);
  }

  return `${table.toString()}\nNext: ${formatTirCommand(`configure --account-id ${result.account_id} --project-id <id> --location <Delhi|Chennai>`)}\n`;
}

function renderMemberList(result: TirProjectMemberListCommandResult): string {
  if (result.items.length === 0) {
    return `No members found in TIR project ${result.project_id}.\n`;
  }

  const table = buildTable({ head: ['ID', 'Name', 'Email', 'Role'] });
  for (const item of result.items) {
    table.push([String(item.id), item.name, item.email, item.role]);
  }

  return `${table.toString()}\n`;
}
