import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import { renderTirImageTable } from '../image/index.js';
import {
  tirNotebookStatusLabel,
  type TirNotebookItem
} from '../notebook/index.js';
import { renderTirPlanTable } from '../plan/index.js';
import type {
  TirContainerAlertAttachResult,
  TirContainerAlertListResult,
  TirContainerAttachResult,
  TirContainerCommandResult,
  TirContainerDatasetAttachResult,
  TirContainerMetric,
  TirContainerPfsAttachResult,
  TirContainerPublicIpDetachResult,
  TirContainerReservedIpAttachResult,
  TirContainerSecurityGroupAttachResult,
  TirContainerSecurityGroupListResult,
  TirContainerSfsAttachResult,
  TirContainerStateCommandResult,
  TirContainerSshKeyAttachResult,
  TirContainerStartupScriptAttachResult,
  TirContainerVpcIpAttachResult,
  TirSavedImageItem
} from './types.js';

export function renderTirContainerResult(
  result: TirContainerCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'image-list':
      return renderTirImageTable(result.items, 'container plan list');
    case 'plan-list':
      return renderTirPlanTable(result.items);
    case 'list':
      return renderList(result.items);
    case 'get':
      return renderContainer(result.item);
    case 'create':
      return renderCreate(result.items[0], result.waited, result.cancelled);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted container ${result.container_id}.${result.reserved_public_ip === null ? '' : ` ${result.reserved_public_ip} is kept as a reserved IP.`}\n`;
    case 'alert-list':
      return renderAttachedAlerts(result);
    case 'dataset-list':
      return renderMountList('datasets', result.items);
    case 'pfs-list':
      return renderMountList('PFS', result.items);
    case 'security-group-list':
      return renderSecurityGroups(result);
    case 'sfs-list':
      return renderMountList('SFS', result.items);
    default:
      return renderChildResult(result);
  }
}

// Logs, events, metrics, saved images, and the state verbs.
function isAttachResult(
  result: TirContainerCommandResult
): result is TirContainerAttachResult {
  return (
    result.action === 'public-ip-detach' ||
    result.action.endsWith('-attach') ||
    result.action.endsWith('-detach')
  );
}

function renderChildResult(
  result: Exclude<
    TirContainerCommandResult,
    {
      action:
        | 'alert-list'
        | 'create'
        | 'dataset-list'
        | 'delete'
        | 'get'
        | 'image-list'
        | 'list'
        | 'pfs-list'
        | 'plan-list'
        | 'security-group-list'
        | 'sfs-list';
    }
  >
): string {
  if (isAttachResult(result)) {
    return renderAttach(result);
  }
  switch (result.action) {
    case 'log-list':
      return result.items.map((item) => `${item.line}\n`).join('');
    case 'event-list':
      return renderEvents(result.items);
    case 'metric-list':
      return renderMetrics(result.items);
    case 'saved-image-list':
      return renderSavedImages(result.items);
    case 'saved-image-create':
      return renderSavedImageCreate(result.container_id, result.items[0]);
    case 'saved-image-restore':
      return result.cancelled
        ? 'Restore cancelled.\n'
        : `Restored saved image ${result.saved_image_id} on container ${result.container_id}.\n`;
    case 'saved-image-delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted saved image ${result.saved_image_id}.\n`;
    default:
      return renderState(result);
  }
}

function renderList(items: TirNotebookItem[]): string {
  if (items.length === 0) {
    return `No containers in this project and location. Create one with \`${formatTirCommand('container create')}\`.\n`;
  }
  const table = buildTable({
    head: ['ID', 'Name', 'Status', 'Image', 'Plan', 'Billing', 'App URL', 'SSH']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      tirNotebookStatusLabel(item.status),
      imageText(item),
      item.plan.name ?? '',
      item.plan.billing_type ?? '',
      item.app_url === null ? 'no' : 'yes',
      item.ssh.command === null ? 'no' : 'yes'
    ]);
  }
  return `${table.toString()}\nNext: ${formatTirCommand('container get <containerId>')}\n`;
}

function renderCreate(
  item: TirNotebookItem | undefined,
  waited: boolean,
  cancelled: boolean
): string {
  if (cancelled || item === undefined) {
    return 'Creation cancelled; nothing was created.\n';
  }
  if (!waited) {
    return `Container ${item.id} (${item.name}) is starting. Check it with ${formatTirCommand(`container get ${item.id}`)}, or wait with --wait.\n`;
  }
  return `${renderContainer(item)}\nNext: ${formatTirCommand(`container get ${item.id}`)}\n`;
}

function renderState(result: TirContainerStateCommandResult): string {
  if (result.cancelled === true) {
    return 'Cancelled; nothing changed.\n';
  }
  const status = tirNotebookStatusLabel(result.item.status);
  const verb = result.changed ? 'Done' : 'Nothing changed';
  return `${verb}: container ${result.container_id} (${result.item.name}) is ${status}${result.disk_size_gb === undefined ? '' : `, workspace ${result.disk_size_gb} GB`}.\n`;
}

// The get view: one block per topic.
export function renderContainer(item: TirNotebookItem): string {
  const blocks: [string, [string, string][]][] = [
    ['Container', containerLines(item)],
    ['Image', imageLines(item)],
    ['Plan', planLines(item)],
    ['Workspace', workspaceLines(item)],
    ['Connect', connectLines(item)],
    ['Network', networkLines(item)],
    ['Access', accessLines(item)]
  ];
  return blocks
    .map(
      ([title, lines]) =>
        `${title}\n${lines.map(([key, value]) => `  ${key}: ${value}\n`).join('')}`
    )
    .join('\n');
}

function containerLines(item: TirNotebookItem): [string, string][] {
  return [
    ['ID', String(item.id)],
    ['Name', item.name],
    ['Status', tirNotebookStatusLabel(item.status)],
    ['Location', item.location ?? ''],
    ['Created', item.created_at ?? ''],
    ...(item.actions_locked
      ? ([
          ['Locked', 'Actions are locked by E2E Networks. Contact support.']
        ] as [string, string][])
      : []),
    ...(item.internet_blocked
      ? ([
          [
            'Blocked',
            'An abuse flag blocks it; only stop works. Contact support.'
          ]
        ] as [string, string][])
      : [])
  ];
}

function imageLines(item: TirNotebookItem): [string, string][] {
  return [
    ['Image', imageText(item)],
    ['Type', item.image.type ?? ''],
    ['App', item.image.app ?? ''],
    ...(item.image.url === null
      ? []
      : ([['URL', item.image.url]] as [string, string][]))
  ];
}

function planLines(item: TirNotebookItem): [string, string][] {
  const { plan } = item;
  const lines: [string, string][] = [
    ['Plan', `${plan.name ?? ''} (plan id ${plan.plan_id ?? '?'})`],
    ['vCPU', plan.vcpu === null ? '' : String(plan.vcpu)],
    ['Memory', plan.memory_gb === null ? '' : `${plan.memory_gb} GB`],
    [
      'GPU',
      plan.gpu === null
        ? 'none'
        : `${plan.gpu.count}x ${plan.gpu.type ?? ''}`.trim()
    ],
    ['Billing', `${plan.billing_type ?? ''}${plan.spot ? ' (spot)' : ''}`]
  ];
  if (item.committed !== null) {
    lines.push(
      ['Term ends', item.committed.ends_at ?? ''],
      ['At term end', item.committed.post_commit_behavior ?? '']
    );
  }
  return lines;
}

function workspaceLines(item: TirNotebookItem): [string, string][] {
  return [
    ['Size', item.disk_size_gb === null ? '' : `${item.disk_size_gb} GB`],
    // Not a second disk: the size up to which the workspace is not billed.
    [
      'Free up to',
      item.disk_free_gb === null
        ? ''
        : `${item.disk_free_gb} GB (no charge for the disk up to this size)`
    ],
    [
      'Local NVMe',
      item.local_storage_gb > 0
        ? `${item.local_storage_gb} GB at /mnt/local (erased on stop)`
        : 'none'
    ]
  ];
}

function connectLines(item: TirNotebookItem): [string, string][] {
  const running = item.status === 'ready';
  return [
    ['App', item.app_url ?? (running ? 'none' : 'when running')],
    [
      'SSH',
      item.ssh.command ??
        (item.ssh.enabled
          ? running
            ? 'no address'
            : 'when running'
          : 'off (no SSH key)')
    ]
  ];
}

function networkLines(item: TirNotebookItem): [string, string][] {
  return [
    ['Public IP', item.public_ip ?? 'none'],
    ['Egress IP', item.egress_ip ?? 'none'],
    ['Reserved IPs', addressList(item.reserved_ips)],
    ['VPC IPs', addressList(item.vpc_ips)]
  ];
}

function accessLines(item: TirNotebookItem): [string, string][] {
  return [
    [
      'SSH keys',
      namedList(item.ssh_keys.map((key) => ({ id: key.id, name: key.label })))
    ],
    ['Startup scripts', namedList(item.startup_scripts)],
    [
      'Add-ons',
      item.add_ons.length === 0
        ? 'none'
        : item.add_ons.map((addOn) => addOn.name).join(', ')
    ]
  ];
}

function addressList(addresses: { ip_address: string }[]): string {
  return addresses.length === 0
    ? 'none'
    : addresses.map((address) => address.ip_address).join(', ');
}

function namedList(items: { id: number; name: string }[]): string {
  return items.length === 0
    ? 'none'
    : items.map((entry) => `${entry.name} (${entry.id})`).join(', ');
}

function imageText(item: TirNotebookItem): string {
  const { image } = item;
  if (image.name !== null) {
    return `${image.name} ${image.version ?? ''}`.trim();
  }
  return image.url ?? image.type ?? '';
}

function renderEvents(
  items: {
    age: string | null;
    message: string | null;
    reason: string | null;
    type: string | null;
  }[]
): string {
  if (items.length === 0) {
    return 'No recent events.\n';
  }
  const table = buildTable({ head: ['Age', 'Type', 'Reason', 'Message'] });
  for (const item of items) {
    table.push([
      item.age ?? '',
      item.type ?? '',
      item.reason ?? '',
      item.message ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function renderMetrics(items: TirContainerMetric[]): string {
  const table = buildTable({ head: ['Metric', 'Value'] });
  for (const item of items) {
    if (item.value === null) {
      continue;
    }
    table.push([item.name, formatMetric(item)]);
  }
  return `${table.toString()}\n`;
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function formatMetric(metric: TirContainerMetric): string {
  const { value } = metric;
  if (value === null) {
    return '-';
  }
  switch (metric.unit) {
    case 'percent':
      return `${round(value)}%`;
    case 'bytes':
      return `${round(value / GB)} GB`;
    case 'bytes_per_second':
      return `${round(value / MB)} MB/s`;
    case 'seconds':
      return formatDuration(value);
    case 'celsius':
      return `${round(value)} °C`;
    case 'watts':
      return `${round(value)} W`;
    default:
      return String(value);
  }
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function formatDuration(seconds: number): string {
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return days > 0
    ? `${days}d ${hours}h`
    : hours > 0
      ? `${hours}h ${minutes}m`
      : `${minutes}m ${total % 60}s`;
}

function renderSavedImages(items: TirSavedImageItem[]): string {
  if (items.length === 0) {
    return 'No images saved from this container.\n';
  }
  const table = buildTable({
    head: ['ID', 'Image', 'Tag', 'Registry', 'Status', 'Size', 'Created']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.tag ?? '',
      item.registry_namespace ?? String(item.registry_id ?? ''),
      tirNotebookStatusLabel(item.status),
      item.size_mb === null ? '' : `${item.size_mb} MB`,
      item.created_at ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function renderSavedImageCreate(
  containerId: number,
  item: TirSavedImageItem | undefined
): string {
  if (item === undefined) {
    return '';
  }
  return `Saved image ${item.id} (${item.name}:${item.tag ?? 'latest'}) from container ${containerId}: ${tirNotebookStatusLabel(item.status)}.${item.status === 'succeeded' ? '' : ` Follow it with ${formatTirCommand(`container saved-image list ${containerId}`)}.`}\n`;
}

function renderSecurityGroups(
  result: TirContainerSecurityGroupListResult
): string {
  if (result.items.length === 0) {
    return 'No security groups attached.\n';
  }
  const table = buildTable({ head: ['ID', 'Name'] });
  for (const item of result.items) {
    table.push([String(item.id), item.name]);
  }
  return `${table.toString()}\n`;
}

function renderMountList(
  noun: string,
  items: {
    id: number;
    mount_path: string | null;
    name: string;
    read_only?: boolean;
  }[]
): string {
  if (items.length === 0) {
    return `No ${noun} attached.\n`;
  }
  const withReadOnly = items.some((item) => item.read_only !== undefined);
  const table = buildTable({
    head: withReadOnly
      ? ['ID', 'Name', 'Mount Path', 'Read Only']
      : ['ID', 'Name', 'Mount Path']
  });
  for (const item of items) {
    table.push(
      withReadOnly
        ? [
            String(item.id),
            item.name,
            item.mount_path ?? '',
            item.read_only === true ? 'yes' : 'no'
          ]
        : [String(item.id), item.name, item.mount_path ?? '']
    );
  }
  return `${table.toString()}\n`;
}

function renderAttachedAlerts(result: TirContainerAlertListResult): string {
  if (result.items.length === 0) {
    return 'No alerts attached.\n';
  }
  const table = buildTable({ head: ['Alert ID', 'Name'] });
  for (const item of result.items) {
    table.push([String(item.alert_id), item.name]);
  }
  return `${table.toString()}\n`;
}

function renderAttach(
  result:
    | TirContainerAlertAttachResult
    | TirContainerDatasetAttachResult
    | TirContainerPfsAttachResult
    | TirContainerPublicIpDetachResult
    | TirContainerReservedIpAttachResult
    | TirContainerSecurityGroupAttachResult
    | TirContainerSfsAttachResult
    | TirContainerSshKeyAttachResult
    | TirContainerStartupScriptAttachResult
    | TirContainerVpcIpAttachResult
): string {
  if (result.cancelled === true) {
    return 'Cancelled; nothing changed.\n';
  }
  if (result.action === 'public-ip-detach') {
    return `Gave back the floating public IP of container ${result.container_id}.\n`;
  }
  const noun = attachNoun(result.action);
  const sideIds = attachIds(result);
  const verb = result.action.endsWith('-attach') ? 'Attached' : 'Detached';
  const direction = verb === 'Attached' ? 'to' : 'from';
  const connection =
    result.action === 'vpc-ip-attach' && result.connection_status
      ? ` Connection: ${result.connection_status}.`
      : '';
  return `${verb} ${noun} ${sideIds.join(', ')} ${direction} container ${result.container_id}.${connection}\n`;
}

const ATTACH_NOUNS: Record<string, string> = {
  alert: 'alert',
  dataset: 'dataset',
  pfs: 'PFS',
  'reserved-ip': 'reserved IP',
  'security-group': 'security group',
  sfs: 'SFS',
  'ssh-key': 'SSH key',
  'startup-script': 'startup script',
  'vpc-ip': 'VPC IP'
};

function attachNoun(action: TirContainerAttachResult['action']): string {
  const side = action.replace(/-attach$|-detach$/, '');
  return ATTACH_NOUNS[side] ?? side.replace(/-/g, ' ');
}

function attachIds(result: TirContainerAttachResult): number[] {
  const key = `${result.action.replace(/-attach$|-detach$/, '').replace(/-/g, '_')}_ids`;
  return (result as unknown as Record<string, number[]>)[key] ?? [];
}
