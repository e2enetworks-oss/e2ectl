import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirFirewallCommandResult,
  TirFirewallCredentialCommandResult,
  TirFirewallDeleteCommandResult,
  TirFirewallItem,
  TirFirewallPlanItem,
  TirFirewallPorts,
  TirFirewallStateCommandResult
} from './types.js';

// What each plan's licence includes, in the console's words.
const PROTECTION_LABELS: Record<string, string> = {
  ATP: 'Advanced Threat Protection',
  ENTP: 'Enterprise Protection',
  FC: 'FortiCare support',
  UTP: 'Unified Threat Protection'
};

const DONE: Record<TirFirewallStateCommandResult['action'], string> = {
  rebuild: 'Rebuilding',
  start: 'Starting',
  stop: 'Stopping',
  update: 'Updated'
};

export function renderTirFirewallResult(
  result: TirFirewallCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'plan-list':
      return renderPlans(result.items);
    case 'list':
      return renderList(result.items);
    case 'get':
      return renderFirewall(result.item);
    case 'create':
      return renderCreate(result.items[0], result.waited);
    case 'rebuild':
    case 'start':
    case 'stop':
    case 'update':
      return renderState(result);
    case 'delete':
      return renderDelete(result);
    case 'port-add':
    case 'port-remove':
      return result.item === null
        ? 'Removal cancelled.\n'
        : renderPorts(result.item);
    case 'credential-get':
      return renderCredential(result);
  }
}

function renderCreate(
  item: TirFirewallItem | undefined,
  waited: boolean
): string {
  if (item === undefined) {
    return '';
  }
  return waited
    ? `Created firewall ${item.id}.\n${renderFirewall(item)}`
    : `Firewall ${item.id} (${item.name}) is being created; follow it with ${formatTirCommand(`firewall get ${item.id}`)}, or wait with --wait.\n`;
}

function renderDelete(result: TirFirewallDeleteCommandResult): string {
  if (result.cancelled) {
    return 'Deletion cancelled.\n';
  }
  return result.waited
    ? `Deleted firewall ${result.firewall_id}.\n`
    : `Firewall ${result.firewall_id} is being deleted.\n`;
}

function renderCredential(result: TirFirewallCredentialCommandResult): string {
  if (result.item === null) {
    return 'Nothing was shown; the password is still available.\n';
  }
  return [
    `URL: ${result.item.url ?? ''}`,
    `Username: ${result.item.username}`,
    `Password: ${result.item.password}`,
    'This password is shown only once and TIR keeps no copy. Save it now, and add a second admin of your own in the FortiGate UI.'
  ]
    .join('\n')
    .concat('\n');
}

function renderState(result: TirFirewallStateCommandResult): string {
  if (result.item === null) {
    return 'Cancelled; nothing changed.\n';
  }
  if (!result.changed) {
    return renderFirewall(result.item);
  }
  const head =
    result.waited || result.action === 'update'
      ? `${DONE[result.action]} firewall ${result.firewall_id}: ${result.item.status}.\n`
      : `${DONE[result.action]} firewall ${result.firewall_id}; follow it with ${formatTirCommand(`firewall get ${result.firewall_id}`)}, or wait with --wait.\n`;
  return result.action === 'update'
    ? `${head}Allowed sources: ${sources(result.item)}\n`
    : head;
}

function renderPlans(items: TirFirewallPlanItem[]): string {
  if (items.length === 0) {
    return 'No firewall plans in this location.\n';
  }
  const table = buildTable({
    head: ['Name', 'vCPU', 'Memory', 'Protection', 'Plan ID', 'Price/Hour']
  });
  for (const item of items) {
    table.push([
      item.name,
      item.vcpu === null ? '' : String(item.vcpu),
      item.memory ?? '',
      protection(item.protection),
      item.hourly === null ? '' : String(item.hourly.plan_id),
      item.hourly?.price === null || item.hourly?.price === undefined
        ? ''
        : `${item.hourly.price} ${item.currency ?? ''}`.trim()
    ]);
  }
  return `${table.toString()}\n`;
}

function renderList(items: TirFirewallItem[]): string {
  if (items.length === 0) {
    return `No firewalls in this project and location. Create one with \`${formatTirCommand('firewall create')}\`.\n`;
  }
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Status',
      'VPC ID',
      'Public IP',
      'Egress IP',
      'Plan',
      'Created'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.status,
      item.vpc_id === null ? '' : String(item.vpc_id),
      item.public_ip ?? '',
      item.egress_ip ?? '',
      item.plan?.name ?? '',
      item.created_at ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

// eslint-disable-next-line eslint/complexity
function renderFirewall(item: TirFirewallItem): string {
  const access = item.admin_access;
  const plan = item.plan;
  const price =
    plan?.hourly_price === null || plan?.hourly_price === undefined
      ? ''
      : ` (${`${plan.hourly_price} ${plan.currency ?? ''}`.trim()} per hour)`;
  return [
    `Firewall ${item.id} (${item.name})`,
    `  Status: ${item.status}${item.stage === null ? '' : ` (${item.stage})`}`,
    ...(item.failure_reason === null
      ? []
      : [`  Failure: ${item.failure_reason}`]),
    `  VPC ID: ${item.vpc_id ?? ''}`,
    `  Location: ${item.location ?? ''}`,
    `  Plan: ${plan?.name ?? ''}${price}`,
    `  Protection: ${protection(plan?.protection ?? null)}`,
    `  Size: ${item.vcpu ?? '?'} vCPU, ${item.memory_gb ?? '?'} GB RAM`,
    `  FortiOS version: ${item.fortios_version ?? ''}`,
    `  Public IP: ${item.public_ip ?? ''}`,
    `  Egress IP: ${item.egress_ip ?? ''}`,
    `  FortiGate UI: ${access.url ?? 'not assigned yet'}`,
    `  Username: ${access.username ?? ''}`,
    `  Admin password: ${access.password_available ? `not shown yet; show it once with ${formatTirCommand(`firewall credential get ${item.id}`)}` : 'not available (already shown, or the firewall is not running)'}`,
    `  Allowed sources: ${sources(item)}`,
    `  Published ports: ${
      item.published_ports === null || item.published_ports.length === 0
        ? 'none'
        : item.published_ports
            .map((port) => `${port.port}/${port.protocol.toUpperCase()}`)
            .join(', ')
    }`,
    `  Created: ${item.created_at ?? ''}${item.created_by === null ? '' : ` by ${item.created_by}`}`
  ]
    .join('\n')
    .concat('\n');
}

function renderPorts(item: TirFirewallPorts): string {
  if (item.ports.length === 0) {
    return `No ports published on ${item.ip}.\n`;
  }
  const table = buildTable({ head: ['Port', 'Protocol'] });
  for (const port of item.ports) {
    table.push([String(port.port), port.protocol.toUpperCase()]);
  }
  return `Published on ${item.ip}:\n${table.toString()}\n`;
}

function sources(item: TirFirewallItem): string {
  const list = item.admin_access.allowed_sources;
  return list.length === 0
    ? 'none (the FortiGate UI is closed)'
    : list.join(', ');
}

function protection(code: string | null): string {
  const key = (code ?? 'FC').toUpperCase();
  return PROTECTION_LABELS[key] ?? key;
}
