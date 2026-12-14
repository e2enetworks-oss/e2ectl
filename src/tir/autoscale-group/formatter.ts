import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirAutoscaleGroupActivityListCommandResult,
  TirAutoscaleGroupAlertItem,
  TirAutoscaleGroupCommandResult,
  TirAutoscaleGroupItem,
  TirAutoscaleGroupLoadBalancerItem,
  TirAutoscaleGroupMetricsItem,
  TirAutoscaleGroupNode,
  TirAutoscaleGroupNodeMetricsItem,
  TirAutoscaleGroupPoint,
  TirAutoscaleGroupSchedule,
  TirAutoscaleGroupStateCommandResult,
  TirAutoscaleGroupTerminatedNode,
  TirAutoscaleGroupVpcItem
} from './types.js';
import type { TirPlanItem } from '../plan/index.js';

const PRODUCT = 'autoscale-group';
const SERIES_NOTE = 'Use --json for the series.\n';

type Action = TirAutoscaleGroupCommandResult['action'];
type Renderers = {
  [A in Action]: (
    result: Extract<TirAutoscaleGroupCommandResult, { action: A }>
  ) => string;
};
type SideChange = Extract<
  TirAutoscaleGroupCommandResult,
  { done_ids: number[] }
>;

const RENDERERS: Renderers = {
  'activity-list': renderActivity,
  'alert-attach': renderSideChange,
  'alert-detach': renderSideChange,
  'alert-list': (result) => renderAlerts(result.items),
  create: (result) => {
    const item = result.items[0];
    return result.waited
      ? `Created ${describe(item)}.\n${renderGroup(item)}`
      : `Creating ${describe(item)}. Follow it with ${formatTirCommand(`${PRODUCT} get ${item.id}`)}, or wait with --wait.\n`;
  },
  delete: (result) =>
    result.cancelled
      ? 'Deletion cancelled.\n'
      : `${result.waited ? 'Deleted' : 'Deleting'} Auto Scaling Group ${result.autoscale_group_id}.\n`,
  get: (result) => renderGroup(result.item),
  list: (result) => renderList(result.items),
  'load-balancer-list': (result) => renderLoadBalancers(result.items),
  'metric-list': (result) => renderGroupMetrics(result.item),
  'node-list': (result) =>
    result.terminated
      ? renderTerminatedNodes(result.items as TirAutoscaleGroupTerminatedNode[])
      : renderNodes(result.items as TirAutoscaleGroupNode[], false),
  'node-metric-list': (result) => renderNodeMetrics(result.item),
  'plan-list': (result) => renderPlans(result.items),
  relaunch: renderState,
  resize: (result) =>
    result.changed
      ? `Resizing ${describe(result.item)}.\n`
      : `${describe(result.item)} was not resized.\n`,
  'schedule-create': (result) =>
    `Added schedule ${result.items[0].id} to Auto Scaling Group ${result.autoscale_group_id}.\n${renderSchedules(result.items)}`,
  'schedule-delete': (result) =>
    result.cancelled
      ? 'Deletion cancelled.\n'
      : `Deleted schedule ${result.schedule_id} from Auto Scaling Group ${result.autoscale_group_id}.\n`,
  'schedule-list': (result) => renderSchedules(result.items),
  'schedule-update': (result) =>
    result.changed
      ? `Updated schedule ${result.schedule_id}.\n${renderSchedules([result.item])}`
      : `Schedule ${result.schedule_id} was not changed.\n`,
  'security-group-attach': renderSideChange,
  'security-group-detach': renderSideChange,
  'security-group-list': (result) =>
    renderTable(
      ['ID', 'Name', 'SSH Port Open', 'Active'],
      result.items.map((group) => [
        String(group.id),
        group.name,
        yesNo(group.ssh_port_open),
        yesNo(group.active)
      ]),
      'No security groups are attached to this group.'
    ),
  'ssh-key-attach': renderSideChange,
  'ssh-key-detach': renderSideChange,
  'ssh-key-list': (result) =>
    renderTable(
      ['Label', 'Public Key'],
      result.items.map((key) => [key.label ?? '', key.public_key]),
      'No SSH keys are on this group.'
    ),
  start: renderState,
  stop: renderState,
  update: (result) =>
    result.changed
      ? `Updated ${describe(result.item)}.\n`
      : `${describe(result.item)} was not changed.\n`,
  'vpc-attach': renderSideChange,
  'vpc-detach': renderSideChange,
  'vpc-get': (result) => renderVpc(result.item)
};

export function renderTirAutoscaleGroupResult(
  result: TirAutoscaleGroupCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }
  const render = RENDERERS[result.action] as (
    value: TirAutoscaleGroupCommandResult
  ) => string;
  return render(result);
}

function renderState(result: TirAutoscaleGroupStateCommandResult): string {
  return result.changed
    ? `${verbText(result.action, result.waited)} ${describe(result.item)}; status ${result.item.status}.\n`
    : `${describe(result.item)} was not changed.\n`;
}

function renderSideChange(result: SideChange): string {
  if (result.cancelled === true) {
    return 'Cancelled; nothing changed.\n';
  }
  const verb = result.action.endsWith('attach') ? 'Attached' : 'Detached';
  return result.done_ids.length === 0
    ? 'Nothing changed.\n'
    : `${verb}: ${result.done_ids.join(', ')}.\n`;
}

function describe(item: TirAutoscaleGroupItem): string {
  return `Auto Scaling Group ${item.id} (${item.name})`;
}

function verbText(
  action: 'relaunch' | 'start' | 'stop',
  waited: boolean
): string {
  if (action === 'start') {
    return waited ? 'Started' : 'Starting';
  }
  if (action === 'stop') {
    return waited ? 'Stopped' : 'Stopping';
  }
  return waited ? 'Relaunched' : 'Relaunching';
}

function renderTable(head: string[], rows: string[][], empty: string): string {
  if (rows.length === 0) {
    return `${empty}\n`;
  }
  const table = buildTable({ head });
  for (const row of rows) {
    table.push(row);
  }
  return `${table.toString()}\n`;
}

function renderPlans(items: TirPlanItem[]): string {
  return renderTable(
    ['Plan ID', 'Name', 'vCPU', 'Memory', 'Hourly', 'Available'],
    items.map((plan) => [
      String(plan.hourly?.plan_id ?? ''),
      plan.name,
      plan.vcpu === null ? '' : String(plan.vcpu),
      plan.memory ?? '',
      plan.hourly?.price === null || plan.hourly === null
        ? ''
        : `${plan.hourly.price} ${plan.currency ?? ''}`.trim(),
      yesNo(plan.available)
    ]),
    'No hourly CPU VM plans are offered here.'
  );
}

function renderList(items: TirAutoscaleGroupItem[]): string {
  return renderTable(
    [
      'ID',
      'Name',
      'Group',
      'Status',
      'Plan',
      'Capacity',
      'VMs',
      'Image',
      'Created'
    ],
    items.map((item) => [
      String(item.id),
      item.name,
      item.pool_name ?? '',
      item.status,
      item.plan.size ?? String(item.plan.id ?? ''),
      `${item.capacity.min}-${item.capacity.max}`,
      vmCount(item),
      item.image.name ?? '',
      item.created_at ?? ''
    ]),
    'No Auto Scaling Groups match.'
  );
}

function vmCount(item: TirAutoscaleGroupItem): string {
  const { current, ready } = item.capacity;
  if (current === null) {
    return '';
  }
  return ready === null || ready === current
    ? String(current)
    : `${current}/${ready}`;
}

function show(value: number | string | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function renderGroup(item: TirAutoscaleGroupItem): string {
  const vms =
    item.nodes === undefined || item.nodes.length === 0
      ? ''
      : `\nVMs\n${renderNodes(item.nodes, item.vpc_id != null)}`;
  return `${[...sourceLines(item), ...settingLines(item)].join('\n')}\n${vms}`;
}

function sourceLines(item: TirAutoscaleGroupItem): string[] {
  const { image, plan, source_vm: sourceVm } = item;
  return [
    `Auto Scaling Group ${item.id}`,
    `  Name: ${item.name}`,
    `  Group name: ${show(item.pool_name)}`,
    `  Status: ${statusLine(item)}`,
    `  Plan: ${show(plan.size)}${plan.id === null ? '' : ` (plan ${plan.id})`}`,
    `  Image: ${[image.name, image.os].filter(Boolean).join(', ')}${image.snapshot_id === null ? '' : ` (snapshot ${image.snapshot_id})`}`,
    `  Source VM: ${sourceVm === null ? '' : `${sourceVm.id} (${show(sourceVm.name)})`}`,
    `  Disk: ${item.disk_gb === null ? '' : `${item.disk_gb} GB`}`
  ];
}

function settingLines(item: TirAutoscaleGroupItem): string[] {
  const { capacity, cost, manual_hold: hold } = item;
  return [
    `  Capacity: ${capacity.min}-${capacity.max} VMs (standing ${capacity.base_min}-${capacity.base_max}); ${show(capacity.current)} running, ${show(capacity.ready)} ready, target ${show(capacity.desired)}`,
    ...(item.window.ends_at === null
      ? []
      : [`  Schedule window ends: ${item.window.ends_at}`]),
    ...(hold === null
      ? []
      : [`  Manual hold: ${show(hold.min)} VMs until ${show(hold.ends_at)}`]),
    `  Scaling: ${scalingLine(item)}`,
    `  Health: ${healthLine(item.health)}`,
    `  Utilization: CPU ${percent(item.utilization.cpu_percent)}, memory ${percent(item.utilization.memory_percent)}`,
    `  Cooldown: ${item.cooldown.active ? `active, ${show(item.cooldown.seconds_remaining)}s left` : 'no'}`,
    `  Cost: ${cost === null ? '' : `${show(cost.hourly_at_min)} to ${show(cost.hourly_at_max)} ${show(cost.currency)} an hour; up to ${show(cost.monthly_at_max)} a month (estimate)`}`,
    `  SSH key IDs: ${item.ssh_key_ids.join(', ')}`,
    `  VPC ID: ${show(item.vpc_id)}`,
    `  Schedules: ${item.schedules.length}`,
    `  Created: ${show(item.created_at)}`
  ];
}

function statusLine(item: TirAutoscaleGroupItem): string {
  const progress = item.progress;
  if (item.status === 'creating' && progress !== null) {
    return `${item.status} (${progress.message ?? progress.stage ?? ''}${progress.percent === null ? '' : `, ${progress.percent}%`})`;
  }
  if (item.failure !== null) {
    return `${item.status}: ${item.failure.reason ?? item.failure.kind ?? ''}`;
  }
  return item.status;
}

const METRIC_LABELS: Record<string, string> = {
  elastic_combined: 'CPU + memory',
  elastic_cpu: 'CPU',
  elastic_memory: 'memory',
  elastic_network: 'network'
};

function scalingLine(item: TirAutoscaleGroupItem): string {
  const { policy } = item;
  if (policy.mode === 'scheduled') {
    return 'Scheduled';
  }
  const thresholds = [
    policy.cpu_threshold_percent === null
      ? ''
      : `CPU ${policy.cpu_threshold_percent}%`,
    policy.memory_threshold_percent === null
      ? ''
      : `memory ${policy.memory_threshold_percent}%`,
    policy.network_threshold_mbps === null
      ? ''
      : `network ${policy.network_threshold_mbps} MB/s`
  ].filter((part) => part !== '');
  const mode =
    policy.mode === 'both' ? 'Usage-based and scheduled' : 'Usage-based';
  return `${mode} · ${METRIC_LABELS[policy.type ?? ''] ?? policy.type ?? ''}; target ${thresholds.join(', ')}; stabilization out ${policy.scale_out_stabilization_seconds ?? ''}s, in ${policy.scale_in_stabilization_seconds ?? ''}s`;
}

function healthLine(health: TirAutoscaleGroupItem['health']): string {
  const target =
    health.type === 'http'
      ? ` ${health.protocol ?? 'HTTP'} port ${health.port ?? ''} ${health.path ?? ''}`
      : health.type === 'tcp'
        ? ` port ${health.port ?? ''}`
        : '';
  return `${health.type ?? ''}${target}; every ${health.interval_seconds ?? ''}s, ${health.unhealthy_threshold ?? ''} failures to replace`;
}

function percent(value: number | null): string {
  return value === null ? '-' : `${value}%`;
}

function yesNo(value: boolean): string {
  return value ? 'yes' : 'no';
}

function renderNodes(items: TirAutoscaleGroupNode[], onVpc: boolean): string {
  return renderTable(
    [
      'Name',
      'Status',
      '#',
      'Private IP',
      'Public IP',
      'CPU%',
      'Memory%',
      'Created'
    ],
    items.map((node) => [
      node.name,
      node.status ?? '',
      node.ordinal === null ? '' : String(node.ordinal),
      privateIpOf(node, onVpc),
      node.public_ip ?? '',
      node.metrics?.cpu_percent === null || node.metrics === null
        ? ''
        : String(round(node.metrics.cpu_percent)),
      node.metrics?.memory_percent === null || node.metrics === null
        ? ''
        : String(round(node.metrics.memory_percent)),
      node.created_at ?? ''
    ]),
    'No VMs are running in this group.'
  );
}

// The private address to show, as the console does: on a VPC it is the VPC IP;
// on the default network it is the VPC IP when the row has one, else the pod's
// private IP. An unassigned "" counts as absent. The public IP is its own column.
function privateIpOf(node: TirAutoscaleGroupNode, onVpc: boolean): string {
  const value = onVpc ? node.vpc_ip : node.vpc_ip || node.private_ip;
  return value || '';
}

function renderTerminatedNodes(
  items: TirAutoscaleGroupTerminatedNode[]
): string {
  return renderTable(
    ['Name', 'Created', 'Terminated', 'Reason'],
    items.map((node) => [
      node.name,
      node.created_at ?? '',
      node.terminated_at ?? '',
      node.termination_reason ?? ''
    ]),
    'No VMs have been removed from this group.'
  );
}

function lastValue(points: TirAutoscaleGroupPoint[]): string {
  const value = points.at(-1)?.value;
  return value === undefined || value === null ? '-' : String(round(value));
}

function renderNodeMetrics(item: TirAutoscaleGroupNodeMetricsItem): string {
  const roster = renderTable(
    ['Name', 'Status', 'Private IP', 'Public IP'],
    item.nodes.map((node) => [
      node.name,
      node.status ?? '',
      node.private_ip ?? '',
      node.public_ip ?? ''
    ]),
    'No VMs are running in this group.'
  );
  if (item.selected_node === null) {
    return roster;
  }
  const values = item.metrics_pending
    ? 'Charts are not ready yet; try again in a minute.\n'
    : [
        `Last values for ${item.selected_node} over ${item.interval}:`,
        `  CPU: ${lastValue(item.cpu_utilization)}%`,
        `  CPU load: ${lastValue(item.cpu_load)}`,
        `  Memory: ${lastValue(item.memory)}%`,
        `  Storage: ${lastValue(item.storage)}`,
        `  Disk read IOPS: ${lastValue(item.disk_read_iops)}`,
        `  Disk write IOPS: ${lastValue(item.disk_write_iops)}`,
        `  Network: ${lastValue(item.network_traffic)}`,
        SERIES_NOTE
      ].join('\n');
  return `${roster}${values}`;
}

function renderGroupMetrics(item: TirAutoscaleGroupMetricsItem): string {
  return [
    `Group averages over ${item.interval}:`,
    `  CPU: ${percent(item.current_cpu_percent)}`,
    `  Memory: ${percent(item.current_memory_percent)}`,
    `  Network: ${item.current_network_bytes_per_sec === null ? '-' : `${round(item.current_network_bytes_per_sec)} bytes/s per VM`}`,
    `  VMs: ${lastValue(item.instance_count)}`,
    SERIES_NOTE
  ].join('\n');
}

function renderActivity(
  result: TirAutoscaleGroupActivityListCommandResult
): string {
  const table = renderTable(
    ['Time', 'Kind', 'Event/Message', 'From→To', 'Trigger'],
    result.items.map((row) =>
      row.kind === 'scale_event'
        ? [
            row.occurred_at ?? '',
            'scale',
            row.event_type ?? '',
            `${row.from_replicas ?? ''}→${row.to_replicas ?? ''}`,
            row.triggered_by ?? ''
          ]
        : [
            row.occurred_at ?? '',
            'change',
            [row.message, row.description].filter(Boolean).join(': '),
            '',
            ''
          ]
    ),
    'No activity yet.'
  );
  return result.truncated
    ? `${table}Showing the most recent ${result.limit}; use \`--limit 0\` for all.\n`
    : table;
}

function holdText(seconds: number | null): string {
  if (seconds === null) {
    return 'permanent';
  }
  if (seconds % 86400 === 0) {
    return `${seconds / 86400}d`;
  }
  if (seconds % 3600 === 0) {
    return `${seconds / 3600}h`;
  }
  return seconds % 60 === 0 ? `${seconds / 60}m` : `${seconds}s`;
}

function renderSchedules(items: TirAutoscaleGroupSchedule[]): string {
  return renderTable(
    ['ID', 'Name', 'Cron (UTC)', 'Count', 'Hold', 'Next Run', 'Status'],
    items.map((schedule) => [
      String(schedule.id),
      schedule.name,
      schedule.cron,
      String(schedule.min_replicas),
      holdText(schedule.hold_seconds),
      schedule.next_run_at ?? '',
      schedule.enabled ? 'enabled' : 'paused'
    ]),
    'No schedules on this group.'
  );
}

function renderVpc(item: TirAutoscaleGroupVpcItem | null): string {
  if (item === null) {
    return "This group is on the project's default network.\n";
  }
  const block = [
    `VPC ${item.vpc_id} (${item.vpc_name ?? ''})`,
    `  Subnet: ${item.subnet_name ?? ''}`,
    `  CIDR: ${item.subnet_cidr ?? ''}`,
    `  Status: ${item.status ?? ''}`
  ].join('\n');
  const vms = item.replicas_loaded
    ? renderTable(
        ['VM', 'IP'],
        item.replicas.map((vm) => [vm.name, vm.ip_address ?? '']),
        'No VMs have an address on it yet.'
      )
    : 'The VM addresses could not be read just now.\n';
  return `${block}\n${vms}`;
}

function renderAlerts(items: TirAutoscaleGroupAlertItem[]): string {
  return renderTable(
    [
      'Attachment ID',
      'Alert ID',
      'Name',
      'Metric',
      'Condition',
      'Severity',
      'Firing'
    ],
    items.map((row) => [
      String(row.id),
      row.alert.id === null ? '' : String(row.alert.id),
      row.alert.name ?? '',
      row.alert.metric_type ?? '',
      `${row.alert.operator ?? ''} ${row.alert.threshold_value ?? ''}`.trim(),
      row.alert.severity ?? '',
      yesNo(row.is_firing)
    ]),
    'No alerts are attached to this group.'
  );
}

function renderLoadBalancers(
  items: TirAutoscaleGroupLoadBalancerItem[]
): string {
  return renderTable(
    [
      'LB ID',
      'LB Name',
      'Status',
      'Backend Group ID',
      'Backend Group',
      'Serving'
    ],
    items.map((row) => [
      row.load_balancer.id === null ? '' : String(row.load_balancer.id),
      row.load_balancer.name ?? '',
      row.load_balancer.status ?? '',
      row.backend_group.id === null ? '' : String(row.backend_group.id),
      row.backend_group.name ?? '',
      yesNo(row.serving)
    ]),
    'No load balancer sends traffic to this group.'
  );
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
