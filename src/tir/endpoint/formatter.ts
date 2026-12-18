import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import { renderTirPlanTable } from '../plan/index.js';
import type {
  TirEndpointCommandResult,
  TirEndpointItem,
  TirEndpointReplicaDetail
} from './types.js';

// eslint-disable-next-line eslint/complexity
export function renderTirEndpointResult(
  result: TirEndpointCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'list':
      return result.items.length === 0
        ? 'No model endpoints in this project and location.\n'
        : `${formatList(result.items)}\n`;
    case 'get':
      return formatDetail(result.item);
    case 'create':
      if (result.cancelled === true) {
        return 'Cancelled.\n';
      }
      return `Created model endpoint ${result.items[0]!.id}.\n${formatDetail(result.items[0]!)}`;
    case 'update':
    case 'upgrade':
    case 'start':
    case 'stop':
    case 'restart':
    case 'autoscale-update':
    case 'autoscale-disable':
      return formatState(result);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted model endpoint ${result.endpoint_id}.\n`;
    case 'worker-restart':
      return result.cancelled
        ? 'Cancelled.\n'
        : `Restarting worker ${result.item.pod_name}; a new worker takes its place.\n`;
    case 'worker-list':
      return result.items.length === 0
        ? 'No workers found.\n'
        : `${formatReplicaTable(result.items)}\n`;
    case 'worker-get':
      return formatReplica(result.item);
    case 'vpc-ip-attach':
      return `VPC IP ${result.vpc_ip_ids[0]} attach scheduled for endpoint ${result.endpoint_id} (${result.connection_status ?? 'connecting'}).\n`;
    case 'vpc-ip-detach':
      return result.cancelled
        ? 'Cancelled.\n'
        : `Detached VPC IP ${result.vpc_ip_ids[0]} from endpoint ${result.endpoint_id}.\n`;
    case 'alert-list':
      return result.items.length === 0
        ? 'No alerts attached.\n'
        : `${formatAlertTable(result)}\n`;
    case 'security-group-list':
      return result.items.length === 0
        ? 'No security groups attached.\n'
        : `${formatSecurityGroupTable(result)}\n`;
    case 'alert-attach':
    case 'alert-detach':
    case 'security-group-attach':
    case 'security-group-detach':
      return formatAttach(result);
    case 'log-list':
      return formatLogs(result);
    case 'access-log-list':
      return result.items.length === 0
        ? 'No request-log files yet.\n'
        : `${formatAccessLogTable(result)}\n`;
    case 'access-log-get':
      return result.item.lines.length === 0
        ? 'The file is empty.\n'
        : `${result.item.lines.join('\n')}\n`;
    case 'metric-list':
      return formatMetricList(result);
    case 'metric-get':
      return formatMetricGet(result);
    case 'async-get':
    case 'async-update':
      return formatAsync(result);
    case 'async-request-list':
      return result.items.length === 0
        ? 'No async requests in this window.\n'
        : `${result.items.map((item) => JSON.stringify(item)).join('\n')}\n`;
    case 'framework-list':
      return `${formatFrameworks(result.items)}\n`;
    case 'plan-list':
      return renderTirPlanTable(result.items);
  }
}

function formatList(items: TirEndpointItem[]): string {
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Framework',
      'Plan',
      'Total GPUs',
      'Updated',
      'Status',
      'Async'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      item.framework ?? '',
      formatPlan(item),
      totalGpus(item),
      item.updated_at ?? '',
      `${item.status ?? ''} (${item.replicas.running}/${item.replicas.desired})`,
      item.async_enabled ? 'yes' : ''
    ]);
  }
  return table.toString();
}

// GPUs per worker times workers, and none while stopped or idle (the
// console's Total GPUs).
function totalGpus(item: TirEndpointItem): string {
  if (item.plan.gpu_count === null) {
    return '';
  }
  return item.status === 'stopped' || item.status === 'idle'
    ? '0'
    : String(item.plan.gpu_count * item.replicas.desired);
}

// eslint-disable-next-line eslint/complexity
function formatDetail(item: TirEndpointItem): string {
  const lines = [
    `ID: ${item.id}`,
    `Name: ${item.name}`,
    `Framework: ${item.framework ?? ''}`,
    `Status: ${item.status ?? ''}`,
    `Plan: ${formatPlan(item)}`,
    item.plan.price_per_hour === null
      ? ''
      : item.plan.sku_type === 'committed'
        ? `Price: ${item.plan.price_per_hour} ${item.plan.currency ?? ''} per worker for the committed term`
        : `Price: ${item.plan.price_per_hour} ${item.plan.currency ?? ''}/hour per worker`,
    `Workers: ${item.replicas.desired} desired, ${item.replicas.running} running`,
    item.replicas.committed > 0
      ? `Committed workers: ${item.replicas.committed}`
      : '',
    `URL: ${item.url ?? '(none: private endpoint)'}`,
    item.committed === undefined || item.committed === null
      ? ''
      : `Committed: until ${item.committed.end_up_to ?? '(unknown)'} (then ${item.committed.renewal ?? 'auto-renew'})`,
    item.storage === undefined
      ? ''
      : `Storage: ${item.storage.type} (${item.storage.disk_size_gb ?? '?'} GB)`,
    item.async_enabled ? 'Async: enabled' : ''
  ].filter((line) => line !== '');

  if (item.security_groups !== undefined && item.security_groups.length > 0) {
    lines.push(
      `Security groups: ${item.security_groups.map((group) => group.id).join(', ')}`
    );
  }
  if (item.env !== undefined && item.env.length > 0) {
    lines.push('Environment (values hidden; `--json --show-env` shows them):');
    for (const entry of item.env) {
      lines.push(`  ${entry.key}=***`);
    }
  }
  if (item.vpc_ips !== undefined && item.vpc_ips.length > 0) {
    lines.push(
      `VPC IPs: ${item.vpc_ips
        .map(
          (vpc) =>
            `${vpc.name ?? 'VPC'} ${vpc.ip_address ?? '-'} (${vpc.connection_status ?? 'unknown'})`
        )
        .join(', ')}`
    );
  }
  if (item.sample_request !== undefined && item.sample_request !== null) {
    lines.push(
      '',
      'Sample request (replace <auth-token> with the auth token that `e2ectl tir token create` prints):',
      `  ${item.sample_request}`
    );
  }
  return `${lines.join('\n')}\n`;
}

function formatPlan(item: TirEndpointItem): string {
  const plan = item.plan;
  const card =
    plan.gpu === null
      ? `${plan.cpu ?? '?'} vCPU`
      : `${plan.gpu} x${plan.gpu_count ?? 1}`;
  const billing = plan.sku_type === 'committed' ? 'Committed' : 'Hourly';
  return `${card} ${plan.sku_item_price_id ?? '?'} (${billing})`;
}

function formatState(
  result: Extract<
    TirEndpointCommandResult,
    {
      action:
        | 'update'
        | 'upgrade'
        | 'start'
        | 'stop'
        | 'restart'
        | 'autoscale-update'
        | 'autoscale-disable';
    }
  >
): string {
  if (result.cancelled === true) {
    return 'Cancelled.\n';
  }
  if (!result.changed) {
    return `Nothing changed for model endpoint ${result.endpoint_id}.\n`;
  }
  const verb =
    result.action === 'autoscale-update' ||
    result.action === 'autoscale-disable'
      ? 'Updated autoscaling on'
      : result.action === 'update'
        ? 'Updated'
        : result.action === 'upgrade'
          ? 'Upgraded'
          : `Performed ${result.action} on`;
  const head = `${verb} model endpoint ${result.endpoint_id}.\n`;
  if (result.item === null) {
    return head;
  }
  return `${head}${formatDetail(result.item)}`;
}

function formatReplicaTable(
  items: { name: string; node: string | null; status: string | null }[]
): string {
  // E2E names the node only on a private cluster; elsewhere the column
  // would always be empty.
  const withNode = items.some((item) => item.node !== null);
  const table = buildTable({
    head: withNode ? ['Worker', 'Status', 'Node'] : ['Worker', 'Status']
  });
  for (const item of items) {
    const row = [item.name, item.status ?? ''];
    table.push(withNode ? [...row, item.node ?? ''] : row);
  }
  return table.toString();
}

function formatReplica(item: TirEndpointReplicaDetail): string {
  const lines = [`Worker: ${item.name}`, `Status: ${item.status ?? 'unknown'}`];
  // E2E names the node only on a private cluster.
  if (item.node !== null) {
    lines.push(`Node: ${item.node}`);
  }
  if (item.message !== null) {
    lines.push(`Message: ${item.message}`);
  }
  if (item.events.length === 0) {
    lines.push('Events: none');
  } else {
    lines.push('Events:');
    for (const event of item.events) {
      const kind = [event.type, event.reason].filter(Boolean).join(' ');
      lines.push(
        `  ${kind} (${event.age ?? '?'}): ${event.message ?? ''}`.trimEnd()
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

function formatAlertTable(
  result: Extract<TirEndpointCommandResult, { action: 'alert-list' }>
): string {
  const table = buildTable({ head: ['Alert ID', 'Attachment ID'] });
  for (const item of result.items) {
    table.push([String(item.alert_id), String(item.attachment_id)]);
  }
  return table.toString();
}

function formatSecurityGroupTable(
  result: Extract<TirEndpointCommandResult, { action: 'security-group-list' }>
): string {
  const table = buildTable({ head: ['ID', 'Name'] });
  for (const item of result.items) {
    table.push([String(item.id), item.name ?? '']);
  }
  return table.toString();
}

function formatAttach(
  result: Extract<
    TirEndpointCommandResult,
    {
      action:
        | 'alert-attach'
        | 'alert-detach'
        | 'security-group-attach'
        | 'security-group-detach';
    }
  >
): string {
  if (result.cancelled) {
    return 'Cancelled.\n';
  }
  const what =
    result.alert_ids !== undefined
      ? `alert${result.alert_ids.length === 1 ? '' : 's'} ${result.alert_ids.join(', ')}`
      : `security group${(result.security_group_ids ?? []).length === 1 ? '' : 's'} ${(result.security_group_ids ?? []).join(', ')}`;
  const verb = result.action.endsWith('attach') ? 'Attached' : 'Detached';
  return `${verb} ${what} on model endpoint ${result.endpoint_id}.\n`;
}

// Each container's lines under its name, as the console shows one worker.
function formatLogs(
  result: Extract<TirEndpointCommandResult, { action: 'log-list' }>
): string {
  if (result.containers.every((group) => group.lines.length === 0)) {
    return 'No log lines.\n';
  }
  return result.containers
    .map(
      (group) =>
        `==> ${group.container_name || 'container'} <==\n${
          group.lines.length === 0 ? '(no lines)' : group.lines.join('\n')
        }\n`
    )
    .join('\n');
}

function formatAccessLogTable(
  result: Extract<TirEndpointCommandResult, { action: 'access-log-list' }>
): string {
  const table = buildTable({ head: ['File'] });
  for (const item of result.items) {
    table.push([item.name]);
  }
  return table.toString();
}

function formatMetricList(
  result: Extract<TirEndpointCommandResult, { action: 'metric-list' }>
): string {
  if (result.items.length === 0) {
    return 'No metrics are available for this window.\n';
  }
  const table = buildTable({ head: ['Metric', 'Value', 'Unit'] });
  for (const item of result.items) {
    table.push([
      item.metric,
      item.value === null ? '' : String(item.value),
      item.unit ?? ''
    ]);
  }
  return `${table.toString()}\nFor the series, run \`${formatTirCommand(`endpoint metric get ${result.endpoint_id} --metric <key>`)}\`.\n`;
}

function formatMetricGet(
  result: Extract<TirEndpointCommandResult, { action: 'metric-get' }>
): string {
  const lines: string[] = [];
  for (const series of result.items) {
    lines.push(`${series.node ?? 'all'}:`);
    for (const point of series.points) {
      lines.push(`  ${point.label} ${point.value ?? 'n/a'}`);
    }
  }
  return lines.length === 0
    ? 'No points in this window.\n'
    : `${lines.join('\n')}\n`;
}

function formatAsync(
  result: Extract<
    TirEndpointCommandResult,
    { action: 'async-get' | 'async-update' }
  >
): string {
  const config = result.item;
  return (
    [
      `Async: ${config.enabled ? 'enabled' : 'disabled'}`,
      `Dataset: ${config.dataset_id ?? ''}`,
      `Concurrent workers: ${config.concurrent_workers ?? ''}`,
      `Queues: ${config.queues.length === 0 ? 'none' : config.queues.join(', ')}`
    ].join('\n') + '\n'
  );
}

function formatFrameworks(
  items: Extract<
    TirEndpointCommandResult,
    { action: 'framework-list' }
  >['items']
): string {
  const table = buildTable({
    head: ['Framework', 'Display name', 'CLI create', 'Versions']
  });
  for (const item of items) {
    table.push([
      item.name,
      item.display_name ?? '',
      item.creatable ? 'yes' : 'no',
      item.versions
        .map((version) =>
          version.version === null
            ? String(version.id)
            : `${version.id} (${version.version})`
        )
        .join(', ')
    ]);
  }
  return table.toString();
}
