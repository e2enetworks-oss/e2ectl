import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { tcCommand } from './errors.js';
import { statusLabel } from './normalizers.js';
import type {
  TirTrainingClusterCommandResult,
  TirTrainingClusterImageItem,
  TirTrainingClusterItem,
  TirTrainingClusterJobListResult,
  TirTrainingClusterNodeItem,
  TirTrainingClusterPlanItem,
  TirTrainingClusterSshKeyResult,
  TirTrainingClusterStorageChangeResult,
  TirTrainingClusterStorageListResult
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
  if (!('changed' in result) || result.changed || result.cancelled) {
    return undefined;
  }

  const id = result.training_cluster_id;
  switch (result.action) {
    case 'terminate':
      return `Training cluster ${id} is already ${statusLabel(result.item?.status ?? null)}; nothing changed.`;
    case 'resize':
      return `Training cluster ${id} already has ${result.nodes.before} nodes; nothing changed.`;
    case 'update':
      return `Training cluster ${id} already runs image version ${result.item?.image?.version_id ?? ''}; nothing changed.`;
    case 'restart':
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
    case 'resize':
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
      return renderStorageResult(result);
  }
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
    { action: 'resize' | 'restart' | 'terminate' | 'update' }
  >
): string {
  const id = result.training_cluster_id;
  if (!result.changed) {
    return `Training cluster ${id} is ${statusLabel(result.item?.status ?? null)}.\n`;
  }

  switch (result.action) {
    case 'terminate':
      return result.waited
        ? `Training cluster ${id} is terminated. Delete the record with ${tcCommand(`delete ${id}`)}.\n`
        : `Terminating training cluster ${id}. Billing has stopped.\n`;
    case 'resize':
      return result.waited
        ? `Training cluster ${id} now has ${result.nodes.after} nodes.\n`
        : `Resizing training cluster ${id} from ${result.nodes.before} to ${result.nodes.after} nodes. Watch it with ${tcCommand(`get ${id}`)}.\n`;
    case 'restart':
      return `Restarting the ${result.scope === 'login' ? 'login service' : result.scope} of training cluster ${id}.\n`;
    case 'update':
      return result.change === 'image'
        ? `Updating the image of training cluster ${id}; nodes restart in turn.\n`
        : `Training cluster ${id} is now on committed billing.\n`;
  }
}

function renderCreate(
  result: Extract<TirTrainingClusterCommandResult, { action: 'create' }>
): string {
  const [item] = result.items;
  if (result.cancelled || item === undefined) {
    return 'Create cancelled.\n';
  }

  return result.waited
    ? renderDetail(item)
    : `Training cluster ${item.name} (${item.id}) is ${statusLabel(item.status)}.\nWatch it with ${tcCommand(`get ${item.id}`)}, or pass --wait next time.\n`;
}

function renderDetail(item: TirTrainingClusterItem): string {
  const table = buildTable();
  const rows: [string, string][] = [
    ['ID', String(item.id)],
    ['Name', item.name],
    ['Status', statusLabel(item.status)],
    ['Workers', `${item.workers.ready}/${item.workers.total} ready`],
    ['Plan', item.plan.name ?? ''],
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
      item.billing.billing_type ?? '',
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
      'Committed Options',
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

function renderNodes(items: TirTrainingClusterNodeItem[]): string {
  const table = buildTable({
    head: ['Node', 'Slurm Name', 'State', 'Status', 'GPUs (free/total)', 'XID']
  });
  for (const item of items) {
    table.push([
      item.name,
      item.slurm_name ?? '',
      item.state ?? '',
      statusLabel(item.status),
      `${item.gpu.available ?? '?'}/${item.gpu.total ?? '?'}`,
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
  return gpu.count === null ? gpu.type : `${gpu.count}x ${gpu.type}`;
}

function formatImage(image: TirTrainingClusterItem['image']): string {
  return image === null
    ? ''
    : `${image.name ?? ''} ${image.version ?? ''} (${image.version_id})`.trim();
}

function formatBilling(item: TirTrainingClusterItem): string {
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
