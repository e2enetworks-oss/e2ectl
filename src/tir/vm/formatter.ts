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
  TirVmCommandResult,
  TirVmSecurityGroupListCommandResult,
  TirVmSideChangeCommandResult,
  TirVmSideListCommandResult,
  TirVmStateCommandResult
} from './types.js';

export function renderTirVmResult(
  result: TirVmCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }
  if (isSideList(result)) {
    return renderSideList(result);
  }
  switch (result.action) {
    case 'image-list':
      return renderTirImageTable(result.items, 'vm plan list');
    case 'plan-list':
      return renderTirPlanTable(result.items);
    case 'list':
      return renderList(result.items);
    case 'get':
      return renderVm(result.item);
    case 'create':
      return renderCreate(result.items[0], result.waited, result.cancelled);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted VM ${result.vm_id}.${result.reserved_public_ip === null ? '' : ` ${result.reserved_public_ip} is kept as a reserved IP.`}\n`;
    case 'security-group-list':
      return renderSecurityGroups(result);
  }
  if ('changed' in result) {
    return renderState(result);
  }
  if (isChangeAction(result.action)) {
    return renderChange(
      result as Extract<TirVmCommandResult, { action: ChangeAction }>
    );
  }
  return renderSideChange(result as TirVmSideChangeCommandResult);
}

function isSideList(
  result: TirVmCommandResult
): result is TirVmSideListCommandResult {
  return /^(alert|dataset|pfs|sfs)-list$/.test(result.action);
}

function renderSideList(result: TirVmSideListCommandResult): string {
  const [noun, head, rows]: [string, string[], string[][]] = (() => {
    switch (result.action) {
      case 'alert-list':
        return [
          'alerts',
          ['Alert ID', 'Name'],
          result.items.map((item) => [String(item.alert_id), item.name])
        ];
      case 'dataset-list':
        return [
          'datasets',
          ['ID', 'Name', 'Mount Path', 'Disk Serial'],
          result.items.map((item) => [
            String(item.id),
            item.name,
            item.mount_path ?? '',
            item.disk_serial ?? ''
          ])
        ];
      case 'pfs-list':
        return [
          'PFS',
          ['ID', 'Name', 'Mount Path', 'Read Only'],
          result.items.map((item) => [
            String(item.id),
            item.name,
            item.mount_path ?? '',
            item.read_only ? 'yes' : 'no'
          ])
        ];
      case 'sfs-list':
        return [
          'SFS',
          ['ID', 'Name', 'Mount Path'],
          result.items.map((item) => [
            String(item.id),
            item.name,
            item.mount_path ?? ''
          ])
        ];
    }
  })();
  if (rows.length === 0) {
    return `No ${noun} attached.\n`;
  }
  const table = buildTable({ head });
  table.push(...rows);
  return `${table.toString()}\n`;
}

type ChangeAction =
  | 'public-ip-detach'
  | 'reserved-ip-attach'
  | 'reserved-ip-detach'
  | 'security-group-attach'
  | 'security-group-detach'
  | 'ssh-key-attach'
  | 'ssh-key-detach'
  | 'vpc-attach'
  | 'vpc-detach';

const CHANGE_ACTIONS: ChangeAction[] = [
  'public-ip-detach',
  'reserved-ip-attach',
  'reserved-ip-detach',
  'security-group-attach',
  'security-group-detach',
  'ssh-key-attach',
  'ssh-key-detach',
  'vpc-attach',
  'vpc-detach'
];

function isChangeAction(action: string): action is ChangeAction {
  return (CHANGE_ACTIONS as string[]).includes(action);
}

function renderList(items: TirNotebookItem[]): string {
  if (items.length === 0) {
    return `No VMs in this project and location. Create one with \`${formatTirCommand('vm create')}\`.\n`;
  }
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Status',
      'Plan',
      'GPU',
      'Public IP',
      'Private IP',
      'Created'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      `${vmStatusLabel(item)}${item.recovery_mode ? ' (recovery mode)' : ''}`,
      item.plan.name ?? '',
      item.plan.gpu === null
        ? ''
        : `${item.plan.gpu.count ?? ''}x ${item.plan.gpu.type ?? ''}`.trim(),
      item.public_ip ?? '',
      item.private_ip ?? '',
      item.created_at ?? ''
    ]);
  }
  return `${table.toString()}\nNext: ${formatTirCommand('vm get <vmId>')}\n`;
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
    return `VM ${item.id} (${item.name}) is starting. Check it with ${formatTirCommand(`vm get ${item.id}`)}, or wait with --wait.\n`;
  }
  return `${renderVm(item)}\nNext: ${formatTirCommand(`vm get ${item.id}`)}\n`;
}

function renderState(result: TirVmStateCommandResult): string {
  if (result.cancelled === true) {
    return 'Cancelled; nothing changed.\n';
  }
  const status = vmStatusLabel(result.item);
  const verb = result.changed ? 'Done' : 'Nothing changed';
  return `${verb}: VM ${result.vm_id} (${result.item.name}) is ${status}${result.disk_size_gb === undefined ? '' : `, disk ${result.disk_size_gb} GB`}.\n`;
}

function renderSecurityGroups(
  result: TirVmSecurityGroupListCommandResult
): string {
  if (result.items.length === 0) {
    return `VM ${result.vm_id} has no security groups.\n`;
  }
  const table = buildTable({ head: ['ID', 'Name', 'SSH Port Open'] });
  for (const item of result.items) {
    table.push([String(item.id), item.name, item.ssh_port_open ? 'yes' : 'no']);
  }
  return `${table.toString()}\n`;
}

function renderChange(
  result: Extract<TirVmCommandResult, { action: ChangeAction }>
): string {
  if ('cancelled' in result && result.cancelled === true) {
    return 'Cancelled; nothing changed.\n';
  }
  switch (result.action) {
    case 'ssh-key-attach':
      return `Attached SSH keys ${result.done_ids.join(', ')} to VM ${result.vm_id}.\n`;
    case 'ssh-key-detach':
      return result.done_ids.length === 0
        ? `Those SSH keys were not on VM ${result.vm_id}.\n`
        : `Detached SSH keys ${result.done_ids.join(', ')} from VM ${result.vm_id}.\n`;
    case 'security-group-attach':
      return `Attached security groups ${result.done_ids.join(', ')} to VM ${result.vm_id}.\n`;
    case 'security-group-detach':
      return `Detached security groups ${result.done_ids.join(', ')} from VM ${result.vm_id}.\n`;
    case 'reserved-ip-attach':
      return `Attached reserved IP ${result.done_ids.join(', ')} to VM ${result.vm_id}.\n`;
    case 'reserved-ip-detach':
      return `Detached reserved IP ${result.done_ids.join(', ')} from VM ${result.vm_id}.\n`;
    case 'vpc-attach':
      return `Attached VPC ${result.vpc_ids.join(', ')} to VM ${result.vm_id}${result.private_ip === null ? '' : `; private IP ${result.private_ip}`}.\n`;
    case 'vpc-detach':
      return `Detached VPC ${result.vpc_ids.join(', ')} from VM ${result.vm_id}.\n`;
    case 'public-ip-detach':
      return `Released the public IP of VM ${result.vm_id}.\n`;
    default:
      return '';
  }
}

function renderSideChange(result: TirVmSideChangeCommandResult): string {
  const idsKey =
    result.dataset_ids ??
    result.sfs_ids ??
    result.pfs_ids ??
    result.alert_ids ??
    result.startup_script_ids ??
    result.done_ids;
  const noun = result.action.startsWith('dataset')
    ? 'datasets'
    : result.action.startsWith('sfs')
      ? 'SFS'
      : result.action.startsWith('pfs')
        ? 'PFS'
        : result.action.startsWith('startup-script')
          ? 'startup scripts'
          : 'alerts';
  if (result.cancelled === true) {
    return 'Cancelled; nothing changed.\n';
  }
  const mounted =
    result.mounts === undefined || result.mounts.length === 0
      ? ''
      : ` at ${result.mounts.map((mount) => mount.path).join(', ')}`;
  const verb = result.action.endsWith('-attach') ? 'Attached' : 'Detached';
  return `${verb} ${noun} ${idsKey.join(', ')} ${result.action.endsWith('-attach') ? 'to' : 'from'} VM ${result.vm_id}${mounted}.\n`;
}

// The get view: one block per topic.
export function renderVm(item: TirNotebookItem): string {
  const blocks: [string, [string, string][]][] = [
    ['VM', vmLines(item)],
    ['Image', imageLines(item)],
    ['Plan', planLines(item)],
    ['Disk', diskLines(item)],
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

function vmLines(item: TirNotebookItem): [string, string][] {
  const progress = item.progress;
  return [
    ['ID', String(item.id)],
    ['Name', item.name],
    ['Status', vmStatusLabel(item)],
    ...(progress?.stage === null || progress?.stage === undefined
      ? []
      : ([
          [
            'Stage',
            `${progress.stage}${progress.percent === null ? '' : ` (${progress.percent}%)`}`
          ]
        ] as [string, string][])),
    ...(progress?.reason === null || progress?.reason === undefined
      ? []
      : ([['Reason', progress.reason]] as [string, string][])),
    ['Recovery mode', item.recovery_mode ? 'on' : 'off'],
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
  const name =
    item.image.name === null
      ? (item.image.version ?? '')
      : `${item.image.name} ${item.image.version ?? ''}`.trim();
  return [['Image', name]];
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
        : `${plan.gpu.count ?? ''}x ${plan.gpu.type ?? ''}`.trim()
    ],
    ['Billing', plan.billing_type ?? '']
  ];
  if (item.committed !== null) {
    lines.push(
      ['Term ends', item.committed.ends_at ?? ''],
      ['At term end', item.committed.post_commit_behavior ?? '']
    );
  }
  return lines;
}

function diskLines(item: TirNotebookItem): [string, string][] {
  return [
    ['Size', item.disk_size_gb === null ? '' : `${item.disk_size_gb} GB`],
    ['Included', item.disk_free_gb === null ? '' : `${item.disk_free_gb} GB`],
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
    [
      'Reserved IP',
      item.reserved_ips.length === 0
        ? 'none'
        : item.reserved_ips.map((address) => address.ip_address).join(', ')
    ],
    ['Private IP', item.private_ip ?? 'none'],
    [
      'VPC',
      item.vpc === null
        ? 'the project private network'
        : `${item.vpc.name ?? ''} (${item.vpc.id}), ${tirNotebookStatusLabel(item.vpc.status)}`
    ]
  ];
}

function accessLines(item: TirNotebookItem): [string, string][] {
  return [
    [
      'SSH keys',
      item.ssh_keys.length === 0
        ? 'none'
        : item.ssh_keys.map((key) => `${key.label} (${key.id})`).join(', ')
    ],
    [
      'Startup scripts',
      item.startup_scripts.length === 0
        ? 'none'
        : item.startup_scripts
            .map((script) => `${script.name} (${script.id})`)
            .join(', ')
    ]
  ];
}

function vmStatusLabel(item: TirNotebookItem): string {
  return item.status === 'terminating' || item.status === 'stopped'
    ? item.progress?.stage === 'deleting'
      ? 'Deleting'
      : tirNotebookStatusLabel(item.status)
    : tirNotebookStatusLabel(item.status);
}
