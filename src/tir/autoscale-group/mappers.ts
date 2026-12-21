// API rows to the printed shapes. Only the fields the console shows.
import {
  publicText as tirPublicText,
  TIR_MACHINE_NAMES,
  toTirStatus
} from '../api.js';
import type {
  TirAutoscaleGroupActivityRow,
  TirAutoscaleGroupAlertItem,
  TirAutoscaleGroupApiActivityRow,
  TirAutoscaleGroupApiAlertAttachment,
  TirAutoscaleGroupApiGroupMetrics,
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupApiLoadBalancerAttachment,
  TirAutoscaleGroupApiMonitoring,
  TirAutoscaleGroupApiPricing,
  TirAutoscaleGroupApiReplica,
  TirAutoscaleGroupApiSample,
  TirAutoscaleGroupApiSchedule,
  TirAutoscaleGroupApiSecurityGroup,
  TirAutoscaleGroupApiSshKey,
  TirAutoscaleGroupApiTerminatedNode,
  TirAutoscaleGroupApiVpc,
  TirAutoscaleGroupItem,
  TirAutoscaleGroupLoadBalancerItem,
  TirAutoscaleGroupMetricsItem,
  TirAutoscaleGroupMode,
  TirAutoscaleGroupNode,
  TirAutoscaleGroupVmMetricsItem,
  TirAutoscaleGroupPoint,
  TirAutoscaleGroupPricing,
  TirAutoscaleGroupSchedule,
  TirAutoscaleGroupSecurityGroupItem,
  TirAutoscaleGroupSshKeyItem,
  TirAutoscaleGroupTerminatedNode,
  TirAutoscaleGroupVpcItem
} from './types.js';

const BYTES_PER_MB = 1_000_000;

// The API's sentence when it is safe to show, else the fallback.
export function publicText(
  text: string | null | undefined,
  fallback: string | null
): string | null {
  return tirPublicText(text, fallback, TIR_MACHINE_NAMES);
}

const FAILURE_TEXT: Record<string, string> = {
  config: 'The platform refused the group settings.',
  credit: 'The account ran out of credit during the launch.',
  inventory: 'There was not enough capacity for this plan in this location.',
  quota: 'An account limit stopped the launch.',
  transient: 'The launch failed for a temporary reason.'
};

// Progress-step keys are stable ids for scripts; keep them, but use the product
// noun ("pool").
export function publicStepKey(key: string): string {
  return key.replace(/vmpool/gi, 'pool');
}

export function failureText(kind: string | null | undefined): string {
  return FAILURE_TEXT[kind ?? ''] ?? 'The launch failed.';
}

const MODES: Record<string, TirAutoscaleGroupMode> = {
  both: 'both',
  elastic: 'usage-based',
  scheduled: 'scheduled'
};

export function toMode(
  scaleMode: string | null | undefined
): TirAutoscaleGroupMode {
  return MODES[scaleMode ?? ''] ?? 'usage-based';
}

// An absent API field is printed as null.
function nul<T>(value: T | null | undefined): T | null {
  return value ?? null;
}

function statusOf(value: string | null | undefined): string | null {
  return value === null || value === undefined ? null : toTirStatus(value);
}

export function toAutoscaleGroupItem(
  raw: TirAutoscaleGroupApiItem
): TirAutoscaleGroupItem {
  const status = toTirStatus(raw.status);
  const pricing = toPricing(raw.pricing);
  return {
    can_relaunch: raw.can_relaunch === true,
    capacity: capacityOf(raw),
    cooldown: {
      active: raw.in_cooldown === true,
      seconds_remaining: nul(raw.cooldown_seconds_remaining)
    },
    cost: costOf(pricing, raw),
    created_at: nul(raw.created_at),
    disk_gb: nul(raw.disk_size_gb),
    failure:
      status === 'failed'
        ? {
            kind: nul(raw.failure_kind),
            reason:
              publicText(raw.failure_reason, null) ??
              failureText(raw.failure_kind)
          }
        : null,
    has_ever_reached_running_state: raw.has_ever_reached_running_state === true,
    health: healthOf(raw),
    id: raw.id,
    image: {
      name: nul(raw.image_name),
      os: nul(raw.image_os),
      snapshot_id: nul(raw.backup_snapshot_id)
    },
    location: nul(raw.location),
    manual_hold:
      raw.manual_override_min_replicas === null ||
      raw.manual_override_min_replicas === undefined
        ? null
        : {
            ends_at: nul(raw.manual_override_ends_at),
            min: raw.manual_override_min_replicas
          },
    name: raw.name,
    ...(raw.replicas === undefined ? {} : { nodes: raw.replicas.map(toNode) }),
    plan: { id: nul(raw.sku_item_price_id), size: nul(raw.machine_size) },
    policy: policyOf(raw),
    pool_name: nul(raw.vmpool_name),
    pricing,
    progress:
      status === 'creating' || status === 'failed' ? progressOf(raw) : null,
    schedules: (raw.scheduled_policies ?? []).map(toSchedule),
    source_vm:
      raw.source_vm_id === null || raw.source_vm_id === undefined
        ? null
        : { id: raw.source_vm_id, name: nul(raw.source_vm_name) },
    ssh_key_ids: raw.ssh_key_ids ?? [],
    status,
    utilization: {
      cpu_percent: nul(raw.current_cpu_percent),
      memory_percent: nul(raw.current_memory_percent)
    },
    vpc_id: nul(raw.vpc_id),
    window: { ends_at: nul(raw.active_window_ends_at) }
  };
}

// The live band (min/max), the standing band (base_*), the autoscaler's
// target, the VM rows (live on get, open rows on list) and the ready count.
function capacityOf(
  raw: TirAutoscaleGroupApiItem
): TirAutoscaleGroupItem['capacity'] {
  return {
    base_max: raw.base_max_replicas ?? raw.max_replicas,
    base_min: raw.base_min_replicas ?? raw.min_replicas,
    current:
      raw.replicas === undefined
        ? nul(raw.active_node_count)
        : raw.replicas.length,
    desired: nul(raw.desired_replicas),
    max: raw.max_replicas,
    min: raw.min_replicas,
    ready: nul(raw.ready_count)
  };
}

function healthOf(
  raw: TirAutoscaleGroupApiItem
): TirAutoscaleGroupItem['health'] {
  const type = nul(raw.health_check_type);
  const http = type === 'http';
  return {
    auto_replace_unhealthy: nul(raw.auto_replace_unhealthy),
    healthy_threshold: nul(raw.health_check_healthy_threshold),
    interval_seconds: nul(raw.health_check_interval_seconds),
    path: http ? nul(raw.health_check_path) : null,
    port: http || type === 'tcp' ? nul(raw.health_check_port) : null,
    protocol: http ? (raw.health_check_protocol ?? 'HTTP') : null,
    startup_grace_seconds: nul(raw.startup_grace_period_seconds),
    timeout_seconds: nul(raw.health_check_timeout_seconds),
    type,
    unhealthy_threshold: nul(raw.health_check_unhealthy_threshold)
  };
}

function policyOf(
  raw: TirAutoscaleGroupApiItem
): TirAutoscaleGroupItem['policy'] {
  const network = nul(raw.network_threshold_bytes_per_sec);
  return {
    cpu_threshold_percent: nul(raw.cpu_threshold_percent),
    memory_threshold_percent: nul(raw.memory_threshold_percent),
    mode: toMode(raw.scale_mode),
    network_threshold_mbps:
      network === null ? null : round2(network / BYTES_PER_MB),
    scale_in_stabilization_seconds: nul(raw.scale_in_stabilization_seconds),
    scale_out_stabilization_seconds: nul(raw.scale_out_stabilization_seconds),
    type: nul(raw.policy_type)
  };
}

function toPricing(
  raw: TirAutoscaleGroupApiPricing | null | undefined
): TirAutoscaleGroupPricing | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return {
    billable_disk_gb: nul(raw.billable_disk_gb),
    compute_hourly_per_vm: nul(raw.compute_hourly_per_vm),
    currency: nul(raw.currency),
    disk_hourly_per_vm: nul(raw.disk_hourly_per_vm),
    free_disk_gb: nul(raw.free_disk_gb),
    hourly_per_vm: nul(raw.hourly_per_vm),
    hours_per_month_basis: nul(raw.hours_per_month_basis),
    monthly_per_vm: nul(raw.monthly_per_vm)
  };
}

// An estimate at list prices across the live band, not the invoice.
function costOf(
  pricing: TirAutoscaleGroupPricing | null,
  raw: TirAutoscaleGroupApiItem
): TirAutoscaleGroupItem['cost'] {
  if (pricing === null || pricing.hourly_per_vm === null) {
    return null;
  }
  return {
    currency: pricing.currency,
    hourly_at_max: round2(pricing.hourly_per_vm * raw.max_replicas),
    hourly_at_min: round2(pricing.hourly_per_vm * raw.min_replicas),
    monthly_at_max:
      pricing.monthly_per_vm === null
        ? null
        : round2(pricing.monthly_per_vm * raw.max_replicas)
  };
}

function progressOf(
  raw: TirAutoscaleGroupApiItem
): TirAutoscaleGroupItem['progress'] {
  const failed = toTirStatus(raw.status) === 'failed';
  return {
    delayed_message: publicText(raw.delayed_message, null),
    eta_seconds: nul(raw.eta_seconds),
    is_delayed: raw.is_delayed === true,
    message: publicText(
      raw.stage_message,
      failed ? failureText(raw.failure_kind) : null
    ),
    percent: nul(raw.stage_percent),
    stage: nul(raw.stage),
    steps: (raw.progress_steps ?? []).map((step) => ({
      completed_at: nul(step.completed_at),
      duration_seconds: nul(step.duration_seconds),
      key: publicStepKey(step.key),
      label: publicText(step.label, null),
      message: publicText(
        step.message,
        step.status === 'error' ? failureText(raw.failure_kind) : null
      ),
      started_at: nul(step.started_at),
      status: nul(step.status)
    }))
  };
}

export function toSchedule(
  raw: TirAutoscaleGroupApiSchedule
): TirAutoscaleGroupSchedule {
  return {
    created_at: nul(raw.created_at),
    cron: raw.cron_expression,
    enabled: raw.enabled !== false,
    hold_seconds: nul(raw.duration_seconds),
    id: raw.id,
    last_run_at: nul(raw.last_run_at),
    max_replicas: raw.target_max_replicas,
    min_replicas: raw.target_min_replicas,
    name: raw.name ?? '',
    next_run_at: nul(raw.next_run_at),
    timezone: raw.timezone_name ?? 'UTC',
    window_ends_at: nul(raw.window_ends_at)
  };
}

export function toNode(
  raw: TirAutoscaleGroupApiReplica
): TirAutoscaleGroupNode {
  const metrics = raw.latest_metrics;
  return {
    created_at: nul(raw.created_at),
    creation_reason: nul(raw.creation_reason),
    creation_trigger: nul(raw.creation_trigger),
    metrics:
      metrics === null || metrics === undefined
        ? null
        : {
            cpu_percent: nul(metrics.cpu_percent),
            memory_percent: nul(metrics.memory_percent),
            network_bytes_per_sec: nul(metrics.network_bytes_per_sec),
            observed_at: nul(metrics.observed_at)
          },
    name: raw.name,
    observed_at: nul(raw.observed_at),
    ordinal: nul(raw.ordinal),
    phase: nul(raw.phase),
    // The VM's private address is its VPC IP, as in the console.
    public_ip: nul(raw.public_ip),
    ready: raw.ready === true,
    status: statusOf(raw.status),
    status_reason: publicText(raw.status_reason, null),
    vpc_ip: nul(raw.vpc_ip)
  };
}

export function toTerminatedNode(
  raw: TirAutoscaleGroupApiTerminatedNode
): TirAutoscaleGroupTerminatedNode {
  return {
    created_at: nul(raw.start_date),
    name: raw.name,
    terminated_at: nul(raw.end_date),
    termination_reason: nul(raw.termination_reason)
  };
}

// [unix seconds, value] samples as {time, label, value} points, in UTC.
export function toPoints(
  samples: TirAutoscaleGroupApiSample[] | null | undefined
): TirAutoscaleGroupPoint[] {
  return (samples ?? []).map(([seconds, value]) => {
    const date = new Date(Number(seconds) * 1000);
    const valid = Number.isFinite(date.getTime());
    const number = value === null ? Number.NaN : Number(value);
    return {
      label: valid ? date.toISOString().slice(0, 16).replace('T', ' ') : null,
      time: valid ? date.toISOString() : null,
      value: Number.isFinite(number) ? number : null
    };
  });
}

export function toNodeMetrics(
  raw: TirAutoscaleGroupApiMonitoring,
  interval: string
): TirAutoscaleGroupVmMetricsItem {
  return {
    cpu_load: toPoints(raw.cpu_load),
    cpu_utilization: toPoints(raw.cpu_utilization),
    disk_read_iops: toPoints(raw.disk_read_iops),
    disk_write_iops: toPoints(raw.disk_write_iops),
    interval,
    memory: toPoints(raw.memory),
    metrics_pending: raw.metrics_pending === true,
    network_traffic: toPoints(raw.network_traffic),
    nodes: (raw.nodes ?? []).map((node) => ({
      name: node.name,
      public_ip: nul(node.public_ip),
      status: statusOf(node.status)
    })),
    selected_node: nul(raw.selected_node),
    step_seconds: nul(raw.step_seconds),
    storage: toPoints(raw.storage)
  };
}

export function toGroupMetrics(
  raw: TirAutoscaleGroupApiGroupMetrics,
  interval: string
): TirAutoscaleGroupMetricsItem {
  return {
    cpu_utilization: toPoints(raw.cpu_utilization),
    current_cpu_percent: nul(raw.current_cpu_percent),
    current_memory_percent: nul(raw.current_memory_percent),
    current_network_bytes_per_sec: nul(raw.current_network_bytes_per_sec),
    generated_at: nul(raw.generated_at),
    instance_count: toPoints(raw.instance_count),
    interval,
    memory: toPoints(raw.memory),
    memory_unit: nul(raw.memory_unit),
    network: toPoints(raw.network),
    window_avg_peak: nul(raw.window_avg_peak)
  };
}

// The reason a row happened, when the API recorded one as a plain code.
function reasonOf(detail: unknown): { reason?: string } {
  if (typeof detail !== 'object' || detail === null) {
    return {};
  }
  const reason = (detail as Record<string, unknown>).reason;
  return typeof reason === 'string' && /^[a-z0-9_]+$/.test(reason)
    ? { reason }
    : {};
}

export function toActivityRow(
  raw: TirAutoscaleGroupApiActivityRow
): TirAutoscaleGroupActivityRow {
  if (raw.kind !== 'scale_event') {
    return {
      action: nul(raw.action),
      description: publicText(raw.description, null),
      id: raw.id,
      kind: 'audit_log',
      message: publicText(raw.message, nul(raw.action)),
      occurred_at: nul(raw.occurred_at),
      ...reasonOf(raw.detail)
    };
  }
  const policy = raw.scheduled_policy;
  return {
    band_after: nul(raw.band_after),
    band_before: nul(raw.band_before),
    completed_at: nul(raw.completed_at),
    duration_seconds: nul(raw.duration_seconds),
    event_type: nul(raw.event_type),
    from_replicas: nul(raw.from_replicas),
    id: raw.id,
    kind: 'scale_event',
    occurred_at: nul(raw.occurred_at),
    ...reasonOf(raw.detail),
    scheduled_policy:
      policy === null || policy === undefined
        ? null
        : { id: nul(policy.id), name: nul(policy.name) },
    to_replicas: nul(raw.to_replicas),
    trigger_metric: nul(raw.trigger_metric),
    trigger_target: nul(raw.trigger_target),
    trigger_value: nul(raw.trigger_value),
    triggered_by: nul(raw.triggered_by)
  };
}

export function toSshKeyItem(
  raw: TirAutoscaleGroupApiSshKey
): TirAutoscaleGroupSshKeyItem {
  return {
    ...(typeof raw.pk === 'number' ? { id: raw.pk } : {}),
    label: nul(raw.label),
    public_key: raw.ssh_key
  };
}

export function toSecurityGroupItem(
  raw: TirAutoscaleGroupApiSecurityGroup
): TirAutoscaleGroupSecurityGroupItem {
  return {
    active: raw.is_active !== false,
    id: raw.id,
    name: raw.name,
    ssh_group: raw.is_ssh_security_group === true,
    ssh_port_open: raw.is_ssh_port_enabled === true
  };
}

export function toVpcItem(
  raw: TirAutoscaleGroupApiVpc | null
): TirAutoscaleGroupVpcItem | null {
  if (raw === null) {
    return null;
  }
  return {
    replicas: (raw.replicas ?? []).map((replica) => ({
      ip_address: nul(replica.ip_address),
      name: replica.name
    })),
    replicas_loaded: raw.replicas_loaded !== false,
    status: statusOf(raw.status),
    subnet_cidr: nul(raw.subnet_cidr),
    subnet_name: nul(raw.subnet_name),
    vpc_id: raw.vpc_id,
    vpc_name: nul(raw.vpc_name)
  };
}

export function toAlertItem(
  raw: TirAutoscaleGroupApiAlertAttachment
): TirAutoscaleGroupAlertItem {
  const alert = raw.alert ?? undefined;
  return {
    alert: {
      id: nul(alert?.id),
      metric_type: nul(alert?.metric_type),
      name: nul(alert?.name),
      operator: nul(alert?.operator),
      severity: nul(alert?.severity),
      threshold_value: nul(alert?.threshold_value)
    },
    created_at: nul(raw.created_at),
    firing_since: nul(raw.firing_since),
    id: raw.id,
    is_firing: raw.is_firing === true
  };
}

export function toLoadBalancerItem(
  raw: TirAutoscaleGroupApiLoadBalancerAttachment
): TirAutoscaleGroupLoadBalancerItem {
  return {
    load_balancer: {
      id: nul(raw.load_balancer?.id),
      name: nul(raw.load_balancer?.name),
      status: statusOf(raw.load_balancer?.status)
    },
    serving: raw.serving === true,
    backend_group: {
      id: nul(raw.target_group?.id),
      name: nul(raw.target_group?.name)
    }
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function describeStatus(item: TirAutoscaleGroupItem): string {
  const progress = item.progress;
  if (item.status !== 'creating' || progress === null) {
    return item.status;
  }
  const parts = [
    progress.message ?? item.status,
    ...(progress.percent === null ? [] : [`${progress.percent}%`])
  ];
  return parts.join(' · ');
}

export function rateText(raw: TirAutoscaleGroupApiItem): string {
  const pricing = raw.pricing;
  if (
    pricing === null ||
    pricing === undefined ||
    typeof pricing.hourly_per_vm !== 'number'
  ) {
    return '';
  }
  const currency =
    pricing.currency === null || pricing.currency === undefined
      ? ''
      : ` ${pricing.currency}`;
  return ` at ${roundMoney(pricing.hourly_per_vm)}${currency} per VM-hour`;
}

// The money line every action that can add VMs prints.
export function billingWarning(raw: TirAutoscaleGroupApiItem): string {
  const item = toAutoscaleGroupItem(raw);
  const cost = item.cost;
  if (
    cost === null ||
    cost.hourly_at_min === null ||
    cost.hourly_at_max === null
  ) {
    return `Scaling out adds billed VMs${rateText(raw)}.`;
  }
  const currency = cost.currency === null ? '' : ` ${cost.currency}`;
  return `Scaling out adds billed VMs${rateText(raw)}: ${cost.hourly_at_min} to ${cost.hourly_at_max}${currency} an hour at ${item.capacity.min} to ${item.capacity.max} VMs, an estimate at list prices.`;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
