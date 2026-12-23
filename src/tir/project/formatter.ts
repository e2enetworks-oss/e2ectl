import { buildTable } from '../../core/table.js';

import { stableStringify, type JsonValue } from '../../core/json.js';
import { formatTirSetupCommand } from '../api.js';
import type {
  TirProjectCommandResult,
  TirProjectDetailItem,
  TirProjectListCommandResult,
  TirProjectMemberAddCommandResult,
  TirProjectMemberCommandResult,
  TirProjectMemberGetCommandResult,
  TirProjectMemberItem,
  TirProjectMemberListCommandResult
} from './types.js';

export function renderTirProjectResult(
  result: TirProjectCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return renderProjectList(result);
    case 'create': {
      const project = result.items[0];
      return `Created TIR project ${project.id} (${project.name}).\n${renderProjectTable(project)}Next: ${formatTirSetupCommand(`--tir-account-id ${result.account_id} --tir-project-id ${project.id} --tir-location <Delhi|Chennai|Chennai3>`)}\n`;
    }
    case 'update':
      return result.changed
        ? `Updated TIR project ${result.project_id}.\n${renderProjectTable(result.item)}`
        : `TIR project ${result.project_id} already has those values; nothing changed.\n${renderProjectTable(result.item)}`;
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted TIR project ${result.project_id}. Its resources are being deleted in the background, in every location.\n`;
  }
}

export function renderTirProjectMemberResult(
  result: TirProjectMemberCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'member-list':
      return renderMemberList(result);
    case 'member-get':
      return renderMemberGet(result);
    case 'member-add':
      return renderMemberAdd(result);
    case 'member-update':
      return result.changed
        ? `Updated member ${result.item.id} of TIR project ${result.project_id}.\n${renderMemberTable([result.item])}`
        : `Member ${result.item.id} already has that access; nothing changed.\n${renderMemberTable([result.item])}`;
    case 'member-remove':
      return result.cancelled
        ? 'Removal cancelled.\n'
        : `Removed member ${result.member_id} from TIR project ${result.project_id}.\n`;
  }
}

function renderProjectList(result: TirProjectListCommandResult): string {
  if (result.items.length === 0) {
    return `No projects found in TIR account ${result.account_id}.\n`;
  }

  const table = buildTable({ head: ['ID', 'Name', 'Created'] });
  for (const item of result.items) {
    table.push([String(item.id), item.name, item.created_at]);
  }

  return `${table.toString()}\nNext: ${formatTirSetupCommand(`--tir-account-id ${result.account_id} --tir-project-id <id> --tir-location <Delhi|Chennai|Chennai3>`)}\n`;
}

function renderProjectTable(project: TirProjectDetailItem): string {
  const table = buildTable({ head: ['ID', 'Name', 'Description'] });
  table.push([String(project.id), project.name, project.description]);
  return `${table.toString()}\n`;
}

function renderMemberAdd(result: TirProjectMemberAddCommandResult): string {
  if (result.invited) {
    return `Invited ${result.email} to TIR project ${result.project_id} as ${result.role}. No user in this account has that email, so E2E sent an invitation; they join the project once they accept it.\n`;
  }

  return `Added ${result.email} to TIR project ${result.project_id} as ${result.role} (member ${result.member_id}).\n`;
}

function renderMemberGet(result: TirProjectMemberGetCommandResult): string {
  const { item } = result;
  const policies =
    item.policies.length === 0
      ? 'none'
      : item.policies
          .map((policy) => `${policy.name} (${policy.id})`)
          .join(', ');
  return `Member ${item.id} of TIR project ${result.project_id}\n  Name: ${item.name}\n  Email: ${item.email}\n  Role: ${item.role}\n  Policies: ${policies}\n`;
}

function renderMemberList(result: TirProjectMemberListCommandResult): string {
  if (result.items.length === 0) {
    return `No members found in TIR project ${result.project_id}.\n`;
  }

  return renderMemberTable(result.items);
}

function renderMemberTable(items: TirProjectMemberItem[]): string {
  const table = buildTable({ head: ['ID', 'Name', 'Email', 'Role'] });
  for (const item of items) {
    table.push([String(item.id), item.name, item.email, item.role]);
  }

  return `${table.toString()}\n`;
}
