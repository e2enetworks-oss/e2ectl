import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { afterTermLine } from '../api.js';
import { tcCommand } from './errors.js';
import { statusLabel } from './normalizers.js';
import { renderMetricGet, renderMetricList } from './observe-formatter.js';
import { onPrivateCluster, privateClusterName } from './private.js';
import type {
  TirTrainingClusterAlertItem,
  TirTrainingClusterCommandResult,
  TirTrainingClusterImageItem,
  TirTrainingClusterItem,
  TirTrainingClusterJobListResult,
  TirTrainingClusterLogListResult,
  TirTrainingClusterNodeItem,
  TirTrainingClusterPartitionItem,
  TirTrainingClusterPlanItem,
  TirTrainingClusterSlurmConfig,
  TirTrainingClusterSshKeyResult,
  TirTrainingClusterStorageChangeResult,
  TirTrainingClusterStorageListResult,
  TirTrainingClusterVpcIpItem,
  TirTrainingClusterVpcItem
} from './types.js';

const STORAGE_LABELS = { dataset: 'dataset', pfs: 'PFS', sfs: 'SFS' };

export function renderTirTrainingClusterResult(
  result: TirTrainingClusterCommandResult,
  json: boolean
): string {
  return json ? `${stableStringify(toJson(result))}\n` : renderHuman(result);
}

// The stderr note for a command that found nothing to change.
export function noChangeNote(
  result: TirTrainingClusterCommandResult
): string | undefined {
  if (
    !('changed' in result) ||
    result.changed ||
    ('cancelled' in result && result.cancelled)
  ) {
    return undefined;
  }

  const id = result.training_cluster_id;
  switch (result.action) {
    case 'terminate':
      return `Training cluster ${id} is already ${statusLabel(result.item?.status ?? null)}; nothing changed.`;
    case 'scale':
      return `Training cluster ${id} already has ${result.nodes.before} nodes; nothing changed.`;
    case 'update':
      return `Training cluster ${id} already runs image version ${result.item?.image?.version_id ?? ''}; nothing changed.`;
    default:
      return undefined;
  }
}

// --json is built from the result; a few results carry what only the human
// message needs.
function toJson(result: TirTrainingClusterCommandResult): JsonValue {
  switch (result.action) {
    case 'plan-list':
      return {
        action: result.action,
        items: result.items
      } as unknown as JsonValue;
    case 'ssh-key-attach':
    case 'ssh-key-detach': {
      const { keys: _keys, ...rest } = result;
      return rest;
    }
    case 'sfs-attach':
    case 'sfs-detach':
    case 'pfs-attach':
    case 'pfs-detach':
    case 'dataset-attach':
    case 'dataset-detach': {
      const { ids, type, ...rest } = result;
      return { ...rest, [`${type}_ids`]: ids };
    }
    default:
      return result as unknown as JsonValue;
  }
}

function renderHuman(result: TirTrainingClusterCommandResult): string {
  switch (result.action) {
    case 'plan-list':
      return result.items.length === 0
        ? `No training cluster plans are offered in ${result.location} right now.\n`
        : renderPlans(result.items);
    case 'image-list':
      return result.items.length === 0
        ? 'No training cluster images found.\n'
        : renderImages(result.items);
    case 'list':
      return result.items.length === 0
        ? `No training clusters found. Create one with ${tcCommand('create')}.\n`
        : renderClusters(result.items);
    case 'get':
      return renderDetail(result.item);
    case 'create':
      return renderCreate(result);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted training cluster ${result.training_cluster_id}.\n`;
    default:
      return renderChange(result);
  }
}

function renderChange(result: TirTrainingClusterCommandResult): string {
  if ('cancelled' in result && result.cancelled === true) {
    return 'Cancelled; nothing changed.\n';
  }

  switch (result.action) {
    case 'terminate':
    case 'scale':
    case 'update':
    case 'restart':
      return renderStateChange(result);
    case 'ssh-key-attach':
    case 'ssh-key-detach':
      return renderSshKeys(result);
    case 'node-list':
      return result.items.length === 0
        ? 'No nodes reported yet.\n'
        : renderNodes(result.items);
    case 'node-reboot':
      return `${result.node_name} is rebooting. Run ${tcCommand(`node list ${result.training_cluster_id}`)} to see when it is back.\n`;
    case 'job-list':
      return renderJobs(result);
    default:
      return renderSlurmResult(result);
  }
}

function renderSlurmResult(result: TirTrainingClusterCommandResult): string {
  const id = 'training_cluster_id' in result ? result.training_cluster_id : 0;
  switch (result.action) {
    case 'slurm-config-get':
      return renderSlurmConfig(result.item);
    case 'slurm-config-update':
      return result.changed
        ? `Applied the Slurm configuration to training cluster ${id}; Slurm is reloading slurm.conf.\n`
        : `The Slurm configuration of training cluster ${id} already matches; nothing changed.\n`;
    case 'partition-list':
      return renderPartitions(result.items);
    case 'partition-add':
    case 'partition-update':
      return result.changed
        ? `${result.action === 'partition-add' ? 'Added' : 'Updated'} partition ${result.item.name} on training cluster ${id}; Slurm is reloading slurm.conf.\n`
        : `Partition ${result.item.name} of training cluster ${id} already has those settings; nothing changed.\n`;
    case 'partition-remove':
      return `Removed partition ${result.name} from training cluster ${id}; Slurm is reloading slurm.conf.\n`;
    case 'log-list':
      return renderLogs(result);
    case 'metric-list':
      return renderMetricList(result);
    case 'metric-get':
      return renderMetricGet(result);
    default:
      return renderNetworkResult(result);
  }
}

function renderNetworkResult(result: TirTrainingClusterCommandResult): string {
  const id = 'training_cluster_id' in result ? result.training_cluster_id : 0;
  switch (result.action) {
    case 'security-group-list':
      return result.items.length === 0
        ? `No security groups on training cluster ${id}.\n`
        : renderSecurityGroups(result.items);
    case 'security-group-attach':
    case 'security-group-detach':
      return result.done_ids.length === 0
        ? 'Nothing changed.\n'
        : `${result.action.endsWith('attach') ? 'Attached' : 'Detached'} security group${result.done_ids.length === 1 ? '' : 's'} ${result.done_ids.join(', ')} ${result.action.endsWith('attach') ? 'to' : 'from'} training cluster ${id}.\n`;
    case 'reserved-ip-attach':
      return `Attached reserved IP ${result.done_ids.join(', ')} to training cluster ${id}. Connect with ${tcCommand(`get ${id}`)}.\n`;
    case 'reserved-ip-detach':
      return `Detached reserved IP ${result.done_ids.join(', ')} from training cluster ${id}. It stays reserved; release it with \`e2ectl reserved-ip delete\`.\n`;
    case 'reconfigure':
      return `Reconfiguring training cluster ${id}.\n`;
    default:
      return renderAttachResult(result);
  }
}

function renderAttachResult(result: TirTrainingClusterCommandResult): string {
  switch (result.action) {
    case 'vpc-ip-list':
      return result.items.length === 0
        ? `No VPC IP on training cluster ${result.training_cluster_id}.\n`
        : renderVpcIps(result.items);
    case 'vpc-ip-detach':
      return `Detached VPC IP ${result.done_ids.join(', ')} from training cluster ${result.training_cluster_id}. It stays reserved; release it with \`e2ectl vpc-ip delete\`.\n`;
    case 'alert-list':
      return result.items.length === 0
        ? `No alerts attached to training cluster ${result.training_cluster_id}.\n`
        : renderAlerts(result.items);
    case 'alert-attach':
      return result.done_ids.length === 0
        ? 'Already attached; nothing changed.\n'
        : `Attached alert${result.done_ids.length === 1 ? '' : 's'} ${result.done_ids.join(', ')} to training cluster ${result.training_cluster_id}.\n`;
    case 'alert-detach':
      return `Detached alert${result.done_ids.length === 1 ? '' : 's'} ${result.done_ids.join(', ')} from training cluster ${result.training_cluster_id}.\n`;
    default:
      return renderVpcResult(result);
  }
}

function renderVpcResult(result: TirTrainingClusterCommandResult): string {
  switch (result.action) {
    case 'vpc-get':
      return result.item === null
        ? `No VPC on training cluster ${result.training_cluster_id}. Attach one with ${tcCommand(`vpc attach ${result.training_cluster_id} --vpc-id <id>`)}.\n`
        : renderVpc(result.item);
    case 'vpc-attach':
      return result.done_ids.length === 0
        ? `Training cluster ${result.training_cluster_id} is already on VPC ${result.vpc_ids.join(', ')}; nothing changed.\n`
        : `Attached VPC ${result.done_ids.join(', ')} to training cluster ${result.training_cluster_id}. Login node address: ${result.private_ip ?? 'not assigned yet'}. The login node is restarting.\n`;
    case 'vpc-detach':
      return `Detached VPC ${result.done_ids.join(', ')} from training cluster ${result.training_cluster_id}. The login node is restarting.\n`;
    default:
      return renderStorageResult(result);
  }
}

function renderVpc(item: TirTrainingClusterVpcItem): string {
  const table = buildTable({
    head: ['ID', 'VPC', 'Subnet', 'Status', 'Login Node IP']
  });
  table.push([
    String(item.id),
    item.name,
    item.subnet_cidr ?? '',
    statusLabel(item.status),
    item.private_ip ?? ''
  ]);
  return `${table.toString()}\n`;
}

function renderVpcIps(items: TirTrainingClusterVpcIpItem[]): string {
  const table = buildTable({
    head: ['ID', 'VPC', 'Status', 'Inbound IP', 'Outbound IP']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.vpc_name ?? '',
      statusLabel(item.connection_status ?? ''),
      item.ip_address,
      item.egress_ip ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function renderAlerts(items: TirTrainingClusterAlertItem[]): string {
  const table = buildTable({ head: ['ID', 'Name', 'Rule', 'Severity'] });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      [item.metric, item.operator, item.threshold, item.unit]
        .filter((part) => part !== null)
        .join(' '),
      item.severity
    ]);
  }
  return `${table.toString()}\n`;
}

function renderStorageResult(result: TirTrainingClusterCommandResult): string {
  switch (result.action) {
    case 'sfs-list':
    case 'pfs-list':
    case 'dataset-list':
      return renderStorage(result);
    case 'sfs-attach':
    case 'sfs-detach':
    case 'pfs-attach':
    case 'pfs-detach':
    case 'dataset-attach':
    case 'dataset-detach':
      return renderStorageChange(result);
    default:
      return '';
  }
}

function renderStateChange(
  result: Extract<
    TirTrainingClusterCommandResult,
    { action: 'scale' | 'restart' | 'terminate' | 'update' }
  >
): string {
  const id = result.training_cluster_id;
  if (!result.changed) {
    return `Training cluster ${id} is ${statusLabel(result.item?.status ?? null)}.\n`;
  }

  switch (result.action) {
    case 'terminate':
      return renderTerminate(id, result.item, result.waited);
    case 'scale':
      return result.waited
        ? `Training cluster ${id} now has ${result.nodes.after} nodes.\n`
        : `Scaling training cluster ${id} from ${result.nodes.before} to ${result.nodes.after} nodes. Watch it with ${tcCommand(`get ${id}`)}.\n`;
    case 'restart':
      return `Restarting the ${result.scope === 'login' ? 'login service' : result.scope} of training cluster ${id}.\n`;
    case 'update':
      return result.change === 'image'
        ? `Updating the image of training cluster ${id}; nodes restart in turn.\n`
        : `Training cluster ${id} is now on committed billing.\n`;
  }
}

function renderTerminate(
  id: number,
  item: TirTrainingClusterItem | null,
  waited: boolean
): string {
  if (waited) {
    return `Training cluster ${id} is terminated. Delete the record with ${tcCommand(`delete ${id}`)}.\n`;
  }
  const effect =
    item !== null && onPrivateCluster(item)
      ? `Its nodes go back to ${privateClusterName(item)}.`
      : 'Billing has stopped.';
  return `Terminating training cluster ${id}. ${effect}\n`;
}

function renderCreate(
  result: Extract<TirTrainingClusterCommandResult, { action: 'create' }>
): string {
  const [item] = result.items;
  if (result.cancelled || item === undefined) {
    return 'Create cancelled.\n';
  }

  const status = result.waited
    ? renderDetail(item)
    : `Training cluster ${item.name} (${item.id}) is ${statusLabel(item.status)}.\nWatch it with ${tcCommand(`get ${item.id}`)}, or pass --wait next time.\n`;
  return `${status}${afterTermLine(result.billing, 'training cluster')}`;
}

function renderDetail(item: TirTrainingClusterItem): string {
  const table = buildTable();
  const rows: [string, string][] = [
    ['ID', String(item.id)],
    ['Name', item.name],
    ['Status', statusLabel(item.status)],
    ['Workers', `${item.workers.ready}/${item.workers.total} ready`],
    [
      'Plan',
      onPrivateCluster(item)
        ? upperFirst(privateClusterName(item))
        : (item.plan.name ?? '')
    ],
    ['GPU per node', formatGpu(item.plan.gpu)],
    ['vCPU per node', item.plan.vcpu === null ? '' : String(item.plan.vcpu)],
    ['Memory per node', item.plan.memory ?? ''],
    ['Billing', formatBilling(item)],
    ['Image', formatImage(item.image)],
    [
      'SSH keys',
      (item.ssh_keys ?? []).map((key) => `${key.label} (${key.id})`).join(', ')
    ],
    ['Created', item.created_at ?? '']
  ];
  for (const row of rows) {
    table.push(row);
  }

  const commands = item.ssh?.commands ?? [];
  const connect =
    commands.length === 0
      ? `The login address is not ready yet; run ${tcCommand(`get ${item.id}`)} again shortly.\n`
      : `Connect:\n${commands.map((command) => `  ${command}`).join('\n')}\n`;
  return `${table.toString()}\n${connect}`;
}

function renderClusters(items: TirTrainingClusterItem[]): string {
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Status',
      'Workers',
      'GPU per node',
      'Billing',
      'Created'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      statusLabel(item.status),
      `${item.workers.ready}/${item.workers.total}`,
      formatGpu(item.plan.gpu),
      onPrivateCluster(item)
        ? privateClusterName(item)
        : (item.billing.billing_type ?? ''),
      item.created_at ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function renderPlans(items: TirTrainingClusterPlanItem[]): string {
  const table = buildTable({
    head: [
      'Name',
      'Variant',
      'GPU',
      'vCPU',
      'Memory',
      'Hourly Plan ID',
      'Price/Hour',
      'Committed Terms',
      'Free Nodes'
    ]
  });
  for (const item of items) {
    table.push([
      item.name,
      item.variant ?? '',
      formatGpu(item.gpu),
      item.vcpu === null ? '' : String(item.vcpu),
      item.memory ?? '',
      item.hourly === null ? '' : String(item.hourly.plan_id),
      item.hourly?.price === null || item.hourly === null
        ? ''
        : `${item.hourly.price} ${item.currency ?? ''}`.trim(),
      item.committed
        .map(
          (plan) =>
            `${plan.plan_id}: ${plan.days ?? '?'} days, ${plan.price ?? '?'}`
        )
        .join('\n'),
      item.available_nodes === null ? '' : String(item.available_nodes)
    ]);
  }
  return `${table.toString()}\nPrices are per node. Free Nodes is the most nodes one cluster can get right now.\n`;
}

function renderImages(items: TirTrainingClusterImageItem[]): string {
  const table = buildTable({
    head: ['Image', 'Version', 'Version ID', 'Description']
  });
  for (const item of items) {
    table.push([
      item.image_name,
      item.version,
      String(item.version_id),
      item.description
    ]);
  }
  return `${table.toString()}\n`;
}

function renderSlurmConfig(config: TirTrainingClusterSlurmConfig): string {
  const block = (label: string, text: string) =>
    text === ''
      ? `${label}: not set\n`
      : `${label}:\n${text
          .split('\n')
          .map((line) => `  ${line}`)
          .join('\n')}\n`;
  return [
    `Default partition: ${config.default_partition || 'all'}\n`,
    `Partitions: ${config.partitions.map((partition) => partition.name).join(', ') || 'none'} (see partition list)\n`,
    block('Extra slurm.conf', config.extra_slurm_conf),
    block('Worker prolog', config.worker_prolog_script),
    block('Worker epilog', config.worker_epilog_script),
    block('Controller prolog', config.controller_prolog_script),
    block('Controller epilog', config.controller_epilog_script)
  ].join('');
}

function renderPartitions(items: TirTrainingClusterPartitionItem[]): string {
  if (items.length === 0) {
    return 'No partitions reported.\n';
  }
  const table = buildTable({
    head: ['Name', 'State', 'Nodes', 'Node Count', 'Default Time', 'Max Time']
  });
  for (const item of items) {
    const notes = [
      item.default ? 'default' : '',
      item.platform ? 'platform' : '',
      item.enabled ? '' : 'disabled',
      item.live ? '' : 'not live'
    ].filter((note) => note !== '');
    table.push([
      notes.length === 0 ? item.name : `${item.name} (${notes.join(', ')})`,
      item.state ?? '',
      item.nodes.join(', '),
      item.node_count === null ? '' : String(item.node_count),
      item.default_time ?? '',
      item.max_time ?? ''
    ]);
  }
  return `${table.toString()}\n`;
}

function renderLogs(result: TirTrainingClusterLogListResult): string {
  if (result.replica === null) {
    return `Training cluster ${result.training_cluster_id} reports no replicas yet.\n`;
  }
  const others =
    result.replicas.length > 1
      ? `Replicas: ${result.replicas.join(', ')}. Pick one with --replica-name.\n`
      : '';
  const lines =
    result.lines.length === 0 ? '(no log lines)' : result.lines.join('\n');
  return `${others}==> ${result.replica} <==\n${lines}\n`;
}

function renderSecurityGroups(items: { id: number; name: string }[]): string {
  const table = buildTable({ head: ['ID', 'Name'] });
  for (const item of items) {
    table.push([String(item.id), item.name]);
  }
  return `${table.toString()}\n`;
}

function renderNodes(items: TirTrainingClusterNodeItem[]): string {
  const table = buildTable({
    head: ['Node', 'Slurm Name', 'State', 'Status', 'GPUs', 'XID']
  });
  for (const item of items) {
    table.push([
      item.name,
      item.slurm_name ?? '',
      item.state ?? '',
      statusLabel(item.status),
      item.gpu.total === null ? '' : String(item.gpu.total),
      item.xid_errors.map((xid) => `${xid.gpu}: ${xid.code}`).join('\n')
    ]);
  }
  return `${table.toString()}\n`;
}

function renderJobs(result: TirTrainingClusterJobListResult): string {
  const counts = Object.entries(result.counts)
    .map(([state, count]) => `${state} ${count}`)
    .join(', ');
  if (result.items.length === 0) {
    return `No jobs.${counts === '' ? '' : ` (${counts})`}\n`;
  }

  const table = buildTable({
    head: [
      'Job ID',
      'Name',
      'User',
      'Partition',
      'State',
      'Nodes',
      'GPUs',
      'Run Time',
      'Time Limit'
    ]
  });
  for (const job of result.items) {
    table.push([
      String(job.job_id),
      job.platform_health_check ? `Platform check (${job.name})` : job.name,
      job.user ?? '',
      job.partition ?? '',
      job.state ?? '',
      job.nodes ?? '',
      job.gpus === null ? '' : String(job.gpus),
      job.run_time ?? '',
      job.time_limit ?? ''
    ]);
  }
  return `${table.toString()}\n${counts}\n`;
}

function renderStorage(result: TirTrainingClusterStorageListResult): string {
  const type = result.action.replace(
    '-list',
    ''
  ) as keyof typeof STORAGE_LABELS;
  if (result.items.length === 0) {
    return `No ${STORAGE_LABELS[type]} mounted on training cluster ${result.training_cluster_id}.\n`;
  }

  const table = buildTable({
    head: ['ID', 'Name', 'Mount Path', 'Read Only']
  });
  for (const item of result.items) {
    table.push([
      String(item.id),
      item.name,
      item.mount_path ?? '',
      item.read_only ? 'yes' : 'no'
    ]);
  }
  return `${table.toString()}\n`;
}

function renderStorageChange(
  result: TirTrainingClusterStorageChangeResult
): string {
  const label = STORAGE_LABELS[result.type];
  const ids = result.done_ids.join(', ');
  return result.action.endsWith('-attach')
    ? `Attached ${label} ${ids} to training cluster ${result.training_cluster_id}.\n`
    : `Detached ${label} ${ids} from training cluster ${result.training_cluster_id}.\n`;
}

function renderSshKeys(result: TirTrainingClusterSshKeyResult): string {
  const keys = result.keys.map((key) => `${key.label} (${key.id})`).join(', ');
  const done =
    result.done_ids.length === 0
      ? 'Nothing changed.'
      : `${result.action === 'ssh-key-attach' ? 'Attached' : 'Detached'} SSH keys ${result.done_ids.join(', ')}.`;
  return `${done} Keys on training cluster ${result.training_cluster_id}: ${keys}\n`;
}

function formatGpu(gpu: TirTrainingClusterItem['plan']['gpu']): string {
  if (gpu === null) {
    return '';
  }
  const card = gpu.count === null ? gpu.type : `${gpu.count}x ${gpu.type}`;
  return gpu.memory === null ? card : `${card} ${gpu.memory}`;
}

function formatImage(image: TirTrainingClusterItem['image']): string {
  return image === null
    ? ''
    : `${image.name ?? ''} ${image.version ?? ''} (${image.version_id})`.trim();
}

function upperFirst(text: string): string {
  return text[0]!.toUpperCase() + text.slice(1);
}

function formatBilling(item: TirTrainingClusterItem): string {
  if (onPrivateCluster(item)) {
    return 'included in the private cluster plan';
  }
  const { billing } = item;
  const price =
    billing.unit_price === null
      ? ''
      : ` at ${billing.unit_price} ${billing.currency ?? ''}`.trimEnd();
  const term =
    billing.billing_type === 'committed'
      ? `, until ${billing.committed_until ?? '?'}, then ${billing.post_commit_behavior ?? '?'}`
      : '';
  return `${billing.billing_type ?? ''} (plan ${billing.plan_id ?? '?'})${price}${term}`;
}
