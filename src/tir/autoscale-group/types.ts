import type { TirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import type { TirPlanItem } from '../plan/index.js';

// ---------------------------------------------------------------------------
// API shapes. Only the fields the CLI reads are listed; created_by, namespace,
// the source VM's internal name and the raw audit detail are never read.
// ---------------------------------------------------------------------------

export interface TirAutoscaleGroupApiSchedule {
  created_at?: string | null;
  cron_expression: string;
  duration_seconds?: number | null;
  enabled?: boolean;
  id: number;
  last_run_at?: string | null;
  name?: string | null;
  next_run_at?: string | null;
  target_max_replicas: number;
  target_min_replicas: number;
  timezone_name?: string | null;
  window_ends_at?: string | null;
}

// One per-item answer of a schedule write, on a create or a group save.
export interface TirAutoscaleGroupApiScheduleResult {
  data?: TirAutoscaleGroupApiSchedule | null;
  errors?: unknown;
  input?: { id?: number; name?: string } | null;
  success: boolean;
}

export interface TirAutoscaleGroupApiPricing {
  billable_disk_gb?: number | null;
  compute_hourly_per_vm?: number | null;
  currency?: string | null;
  disk_hourly_per_vm?: number | null;
  free_disk_gb?: number | null;
  hourly_per_vm?: number | null;
  hours_per_month_basis?: number | null;
  monthly_per_vm?: number | null;
}

export interface TirAutoscaleGroupApiStep {
  completed_at?: string | null;
  duration_seconds?: number | null;
  key: string;
  label?: string | null;
  message?: string | null;
  started_at?: string | null;
  status?: string | null;
}

export interface TirAutoscaleGroupApiNodeMetrics {
  cpu_percent?: number | null;
  memory_percent?: number | null;
  network_bytes_per_sec?: number | null;
  observed_at?: string | null;
}

// A live VM in the pool: from get (stored readings) or node list (live).
export interface TirAutoscaleGroupApiReplica {
  created_at?: string | null;
  creation_reason?: string | null;
  creation_trigger?: string | null;
  latest_metrics?: TirAutoscaleGroupApiNodeMetrics | null;
  name: string;
  observed_at?: string | null;
  ordinal?: number | null;
  phase?: string | null;
  private_ip?: string | null;
  public_ip?: string | null;
  ready?: boolean | null;
  status?: string | null;
  status_reason?: string | null;
  vpc_ip?: string | null;
}

// A removed VM, from node list with terminated=1.
export interface TirAutoscaleGroupApiTerminatedNode {
  end_date?: string | null;
  name: string;
  start_date?: string | null;
  termination_reason?: string | null;
}

export interface TirAutoscaleGroupApiResize {
  durable?: boolean;
  reverts_at?: string | null;
  reverts_to_min_replicas?: number | null;
  reverts_within_seconds?: number | null;
}

export interface TirAutoscaleGroupApiItem {
  active_node_count?: number | null;
  active_window_ends_at?: string | null;
  auto_replace_unhealthy?: boolean | null;
  backup_snapshot_id?: number | null;
  base_max_replicas?: number | null;
  base_min_replicas?: number | null;
  can_relaunch?: boolean | null;
  cooldown_seconds_remaining?: number | null;
  cpu_threshold_percent?: number | null;
  created_at?: string | null;
  current_cpu_percent?: number | null;
  current_memory_percent?: number | null;
  delayed_message?: string | null;
  desired_replicas?: number | null;
  disk_size_gb?: number | null;
  eta_seconds?: number | null;
  failure_kind?: string | null;
  failure_reason?: string | null;
  has_ever_reached_running_state?: boolean | null;
  health_check_healthy_threshold?: number | null;
  health_check_interval_seconds?: number | null;
  health_check_path?: string | null;
  health_check_port?: number | null;
  health_check_protocol?: string | null;
  health_check_timeout_seconds?: number | null;
  health_check_type?: string | null;
  health_check_unhealthy_threshold?: number | null;
  id: number;
  image_name?: string | null;
  image_os?: string | null;
  in_cooldown?: boolean | null;
  is_delayed?: boolean | null;
  location?: string | null;
  machine_size?: string | null;
  manual_override_ends_at?: string | null;
  manual_override_min_replicas?: number | null;
  max_replicas: number;
  memory_threshold_percent?: number | null;
  min_replicas: number;
  name: string;
  network_threshold_bytes_per_sec?: number | null;
  policy_type?: string | null;
  pricing?: TirAutoscaleGroupApiPricing | null;
  progress_steps?: TirAutoscaleGroupApiStep[] | null;
  ready_count?: number | null;
  // Only on get.
  replicas?: TirAutoscaleGroupApiReplica[];
  resize?: TirAutoscaleGroupApiResize;
  scale_in_stabilization_seconds?: number | null;
  scale_mode?: string | null;
  scale_out_stabilization_seconds?: number | null;
  scheduled_policies?: TirAutoscaleGroupApiSchedule[] | null;
  // Only on a create or a save that carried schedules.
  scheduled_policy_results?: TirAutoscaleGroupApiScheduleResult[];
  sku_item_price_id?: number | null;
  source_vm_id?: number | null;
  source_vm_name?: string | null;
  ssh_key_ids?: number[] | null;
  stage?: string | null;
  stage_message?: string | null;
  stage_percent?: number | null;
  startup_grace_period_seconds?: number | null;
  status: string;
  vmpool_name?: string | null;
  vpc_id?: number | null;
}

// A list with page and page_size sent.
export interface TirAutoscaleGroupApiPage<T> {
  count?: number;
  next?: number | null;
  results: T[];
}

export interface TirAutoscaleGroupApiActivityRow {
  action?: string | null;
  band_after?: unknown;
  band_before?: unknown;
  completed_at?: string | null;
  description?: string | null;
  detail?: unknown;
  duration_seconds?: number | null;
  event_type?: string | null;
  from_replicas?: number | null;
  id: number;
  kind: string;
  message?: string | null;
  occurred_at?: string | null;
  scheduled_policy?: { id?: number | null; name?: string | null } | null;
  to_replicas?: number | null;
  trigger_metric?: string | null;
  trigger_target?: number | null;
  trigger_value?: number | null;
  triggered_by?: string | null;
}

// A series sample as the API sends it: [unix seconds, value].
export type TirAutoscaleGroupApiSample = [number, number | string | null];

export interface TirAutoscaleGroupApiMonitoring {
  cpu_load?: TirAutoscaleGroupApiSample[];
  cpu_utilization?: TirAutoscaleGroupApiSample[];
  disk_read_iops?: TirAutoscaleGroupApiSample[];
  disk_write_iops?: TirAutoscaleGroupApiSample[];
  memory?: TirAutoscaleGroupApiSample[];
  metrics_pending?: boolean;
  network_traffic?: TirAutoscaleGroupApiSample[];
  nodes?: {
    name: string;
    private_ip?: string | null;
    public_ip?: string | null;
    status?: string | null;
  }[];
  selected_node?: string | null;
  step_seconds?: number | null;
  storage?: TirAutoscaleGroupApiSample[];
}

export interface TirAutoscaleGroupApiGroupMetrics {
  cpu_utilization?: TirAutoscaleGroupApiSample[];
  current_cpu_percent?: number | null;
  current_memory_percent?: number | null;
  current_network_bytes_per_sec?: number | null;
  generated_at?: string | null;
  instance_count?: TirAutoscaleGroupApiSample[];
  memory?: TirAutoscaleGroupApiSample[];
  memory_unit?: string | null;
  network?: TirAutoscaleGroupApiSample[];
  window_avg_peak?: Record<string, unknown> | null;
}

export interface TirAutoscaleGroupApiSshKey {
  label?: string | null;
  pk?: number | null;
  ssh_key: string;
}

export interface TirAutoscaleGroupApiSecurityGroup {
  id: number;
  is_active?: boolean | null;
  is_ssh_port_enabled?: boolean | null;
  is_ssh_security_group?: boolean | null;
  name: string;
}

export interface TirAutoscaleGroupApiVpc {
  replicas?: { ip_address?: string | null; name: string }[];
  replicas_loaded?: boolean;
  status?: string | null;
  subnet_cidr?: string | null;
  subnet_name?: string | null;
  vpc_id: number;
  vpc_name?: string | null;
}

export interface TirAutoscaleGroupApiAlertAttachment {
  alert?: {
    id: number;
    metric_type?: string | null;
    name?: string | null;
    operator?: string | null;
    severity?: string | null;
    threshold_value?: number | string | null;
  } | null;
  created_at?: string | null;
  firing_since?: string | null;
  id: number;
  is_firing?: boolean | null;
}

export interface TirAutoscaleGroupApiLoadBalancerAttachment {
  load_balancer?: { id: number; name?: string | null; status?: string | null };
  serving?: boolean;
  target_group?: { id: number; name?: string | null };
}

// ---------------------------------------------------------------------------
// Printed shapes.
// ---------------------------------------------------------------------------

export interface TirAutoscaleGroupSchedule {
  created_at: string | null;
  cron: string;
  enabled: boolean;
  hold_seconds: number | null;
  id: number;
  last_run_at: string | null;
  max_replicas: number;
  min_replicas: number;
  name: string;
  next_run_at: string | null;
  timezone: string;
  window_ends_at: string | null;
}

export interface TirAutoscaleGroupNodeMetrics {
  cpu_percent: number | null;
  memory_percent: number | null;
  network_bytes_per_sec: number | null;
  observed_at: string | null;
}

export interface TirAutoscaleGroupNode {
  created_at: string | null;
  creation_reason: string | null;
  creation_trigger: string | null;
  metrics: TirAutoscaleGroupNodeMetrics | null;
  name: string;
  observed_at: string | null;
  ordinal: number | null;
  phase: string | null;
  private_ip: string | null;
  public_ip: string | null;
  ready: boolean;
  status: string | null;
  status_reason: string | null;
  vpc_ip: string | null;
}

export interface TirAutoscaleGroupTerminatedNode {
  created_at: string | null;
  name: string;
  terminated_at: string | null;
  termination_reason: string | null;
}

export interface TirAutoscaleGroupProgress {
  delayed_message: string | null;
  eta_seconds: number | null;
  is_delayed: boolean;
  message: string | null;
  percent: number | null;
  stage: string | null;
  steps: {
    completed_at: string | null;
    duration_seconds: number | null;
    key: string;
    label: string | null;
    message: string | null;
    started_at: string | null;
    status: string | null;
  }[];
}

export interface TirAutoscaleGroupPricing {
  billable_disk_gb: number | null;
  compute_hourly_per_vm: number | null;
  currency: string | null;
  disk_hourly_per_vm: number | null;
  free_disk_gb: number | null;
  hourly_per_vm: number | null;
  hours_per_month_basis: number | null;
  monthly_per_vm: number | null;
}

export interface TirAutoscaleGroupCost {
  currency: string | null;
  hourly_at_max: number | null;
  hourly_at_min: number | null;
  monthly_at_max: number | null;
}

export type TirAutoscaleGroupMode = 'both' | 'scheduled' | 'usage-based';

export interface TirAutoscaleGroupItem {
  can_relaunch: boolean;
  capacity: {
    base_max: number;
    base_min: number;
    current: number | null;
    desired: number | null;
    max: number;
    min: number;
    ready: number | null;
  };
  cooldown: { active: boolean; seconds_remaining: number | null };
  cost: TirAutoscaleGroupCost | null;
  created_at: string | null;
  disk_gb: number | null;
  failure: { kind: string | null; reason: string | null } | null;
  has_ever_reached_running_state: boolean;
  health: {
    auto_replace_unhealthy: boolean | null;
    healthy_threshold: number | null;
    interval_seconds: number | null;
    path: string | null;
    port: number | null;
    protocol: string | null;
    startup_grace_seconds: number | null;
    timeout_seconds: number | null;
    type: string | null;
    unhealthy_threshold: number | null;
  };
  id: number;
  image: { name: string | null; os: string | null; snapshot_id: number | null };
  location: string | null;
  manual_hold: { ends_at: string | null; min: number | null } | null;
  name: string;
  // The pool's VMs; only get has them.
  nodes?: TirAutoscaleGroupNode[];
  plan: { id: number | null; size: string | null };
  policy: {
    cpu_threshold_percent: number | null;
    memory_threshold_percent: number | null;
    mode: TirAutoscaleGroupMode;
    network_threshold_mbps: number | null;
    scale_in_stabilization_seconds: number | null;
    scale_out_stabilization_seconds: number | null;
    type: string | null;
  };
  pool_name: string | null;
  pricing: TirAutoscaleGroupPricing | null;
  progress: TirAutoscaleGroupProgress | null;
  schedules: TirAutoscaleGroupSchedule[];
  source_vm: { id: number; name: string | null } | null;
  ssh_key_ids: number[];
  status: string;
  utilization: { cpu_percent: number | null; memory_percent: number | null };
  vpc_id: number | null;
  window: { ends_at: string | null };
}

export interface TirAutoscaleGroupPoint {
  label: string | null;
  time: string | null;
  value: number | null;
}

export interface TirAutoscaleGroupNodeMetricsItem {
  cpu_load: TirAutoscaleGroupPoint[];
  cpu_utilization: TirAutoscaleGroupPoint[];
  disk_read_iops: TirAutoscaleGroupPoint[];
  disk_write_iops: TirAutoscaleGroupPoint[];
  interval: string;
  memory: TirAutoscaleGroupPoint[];
  metrics_pending: boolean;
  network_traffic: TirAutoscaleGroupPoint[];
  nodes: {
    name: string;
    private_ip: string | null;
    public_ip: string | null;
    status: string | null;
  }[];
  selected_node: string | null;
  step_seconds: number | null;
  storage: TirAutoscaleGroupPoint[];
}

export interface TirAutoscaleGroupMetricsItem {
  cpu_utilization: TirAutoscaleGroupPoint[];
  current_cpu_percent: number | null;
  current_memory_percent: number | null;
  current_network_bytes_per_sec: number | null;
  generated_at: string | null;
  instance_count: TirAutoscaleGroupPoint[];
  interval: string;
  memory: TirAutoscaleGroupPoint[];
  memory_unit: string | null;
  network: TirAutoscaleGroupPoint[];
  window_avg_peak: Record<string, unknown> | null;
}

export type TirAutoscaleGroupActivityRow =
  | {
      band_after: unknown;
      band_before: unknown;
      completed_at: string | null;
      duration_seconds: number | null;
      event_type: string | null;
      from_replicas: number | null;
      id: number;
      kind: 'scale_event';
      occurred_at: string | null;
      reason?: string;
      scheduled_policy: { id: number | null; name: string | null } | null;
      to_replicas: number | null;
      trigger_metric: string | null;
      trigger_target: number | null;
      trigger_value: number | null;
      triggered_by: string | null;
    }
  | {
      action: string | null;
      description: string | null;
      id: number;
      kind: 'audit_log';
      message: string | null;
      occurred_at: string | null;
      reason?: string;
    };

export interface TirAutoscaleGroupSshKeyItem {
  id?: number;
  label: string | null;
  public_key: string;
}

export interface TirAutoscaleGroupSecurityGroupItem {
  active: boolean;
  id: number;
  name: string;
  ssh_group: boolean;
  ssh_port_open: boolean;
}

export interface TirAutoscaleGroupVpcItem {
  replicas: { ip_address: string | null; name: string }[];
  replicas_loaded: boolean;
  status: string | null;
  subnet_cidr: string | null;
  subnet_name: string | null;
  vpc_id: number;
  vpc_name: string | null;
}

export interface TirAutoscaleGroupAlertItem {
  alert: {
    id: number | null;
    metric_type: string | null;
    name: string | null;
    operator: string | null;
    severity: string | null;
    threshold_value: number | string | null;
  };
  created_at: string | null;
  firing_since: string | null;
  id: number;
  is_firing: boolean;
}

export interface TirAutoscaleGroupLoadBalancerItem {
  load_balancer: {
    id: number | null;
    name: string | null;
    status: string | null;
  };
  serving: boolean;
  backend_group: { id: number | null; name: string | null };
}

// What another product reads about a group (load-balancer targets).
export interface TirAutoscaleGroupPoolRef {
  id: number;
  name: string;
  pool_name: string | null;
  status: string;
}

// What the VM snapshot delete guard reads: each group and its source snapshot.
export interface TirAutoscaleGroupSnapshotRef {
  id: number;
  name: string;
  snapshot_id: number | null;
  status: string;
}

// ---------------------------------------------------------------------------
// Options.
// ---------------------------------------------------------------------------

export type TirAutoscaleGroupRuntime = Pick<
  CliRuntime,
  | 'confirm'
  | 'createTirAutoscaleGroupClient'
  | 'createTirPlanClient'
  | 'createTirSecurityGroupClient'
  | 'createTirSshKeyClient'
  | 'createTirVpcClient'
  | 'isInteractive'
  | 'stderr'
  | 'store'
> & {
  // Test-only: how often a --wait polls, in milliseconds.
  pollIntervalMs?: number;
};

export type TirAutoscaleGroupContextOptions = TirContextOptions;

export interface TirAutoscaleGroupWaitOptions extends TirContextOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirAutoscaleGroupForceOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirAutoscaleGroupListOptions extends TirContextOptions {
  name?: string;
  status?: string[];
}

// The flags create and update share.
export interface TirAutoscaleGroupPolicyFlags {
  healthCheckInterval?: string;
  healthCheckPath?: string;
  healthCheckPort?: string;
  healthCheckProtocol?: string;
  healthCheckTimeout?: string;
  healthyThreshold?: string;
  maxReplicas?: string;
  memoryThreshold?: string;
  metric?: string;
  minReplicas?: string;
  name?: string;
  scaleInStabilization?: string;
  scaleOutStabilization?: string;
  scaling?: string;
  schedule?: string[];
  startupGrace?: string;
  threshold?: string;
  unhealthyThreshold?: string;
}

export interface TirAutoscaleGroupCreateOptions
  extends TirAutoscaleGroupWaitOptions, TirAutoscaleGroupPolicyFlags {
  disk?: string;
  planId: string;
  securityGroupId?: string;
  snapshotId?: string;
  sshKeyId?: string[];
  vmId?: string;
  vpcId?: string;
}

export interface TirAutoscaleGroupUpdateOptions
  extends TirAutoscaleGroupForceOptions, TirAutoscaleGroupPolicyFlags {}

export type TirAutoscaleGroupDeleteOptions = TirAutoscaleGroupForceOptions &
  TirAutoscaleGroupWaitOptions;

export interface TirAutoscaleGroupResizeOptions extends TirContextOptions {
  nodes: string;
}

export interface TirAutoscaleGroupNodeListOptions extends TirContextOptions {
  terminated?: boolean;
}

export interface TirAutoscaleGroupNodeMetricOptions extends TirContextOptions {
  interval: string;
  nodeName?: string;
}

export interface TirAutoscaleGroupMetricOptions extends TirContextOptions {
  interval: string;
}

export interface TirAutoscaleGroupActivityOptions extends TirContextOptions {
  limit: string;
}

export interface TirAutoscaleGroupScheduleOptions extends TirAutoscaleGroupForceOptions {
  count?: string;
  cron?: string;
  hold?: string;
  name?: string;
}

export interface TirAutoscaleGroupSshKeyOptions extends TirAutoscaleGroupForceOptions {
  sshKeyId: string[];
}

export interface TirAutoscaleGroupSecurityGroupOptions extends TirAutoscaleGroupForceOptions {
  securityGroupId: string[];
}

export interface TirAutoscaleGroupAlertOptions extends TirAutoscaleGroupForceOptions {
  alertId: string[];
}

export interface TirAutoscaleGroupVpcOptions
  extends TirAutoscaleGroupForceOptions, TirAutoscaleGroupWaitOptions {
  vpcId: string;
}

// ---------------------------------------------------------------------------
// Results.
// ---------------------------------------------------------------------------

interface Warned {
  warnings?: string[];
}

export interface TirAutoscaleGroupPlanListCommandResult {
  action: 'plan-list';
  items: TirPlanItem[];
}

export interface TirAutoscaleGroupListCommandResult {
  action: 'list';
  items: TirAutoscaleGroupItem[];
}

export interface TirAutoscaleGroupGetCommandResult {
  action: 'get';
  item: TirAutoscaleGroupItem;
}

export interface TirAutoscaleGroupCreateCommandResult extends Warned {
  action: 'create';
  items: [TirAutoscaleGroupItem];
  waited: boolean;
}

export interface TirAutoscaleGroupUpdateCommandResult extends Warned {
  action: 'update';
  autoscale_group_id: number;
  changed: boolean;
  item: TirAutoscaleGroupItem;
  waited: false;
}

export interface TirAutoscaleGroupResizeCommandResult extends Warned {
  action: 'resize';
  autoscale_group_id: number;
  changed: boolean;
  item: TirAutoscaleGroupItem;
  resize?: {
    durable: boolean;
    reverts_at: string | null;
    reverts_to_min_replicas: number | null;
    reverts_within_seconds: number | null;
  };
  waited: false;
}

export interface TirAutoscaleGroupStateCommandResult extends Warned {
  action: 'relaunch' | 'start' | 'stop';
  autoscale_group_id: number;
  changed: boolean;
  item: TirAutoscaleGroupItem;
  waited: boolean;
}

export interface TirAutoscaleGroupDeleteCommandResult extends Warned {
  action: 'delete';
  autoscale_group_id: number;
  cancelled: boolean;
  waited: boolean;
}

export interface TirAutoscaleGroupNodeListCommandResult {
  action: 'node-list';
  autoscale_group_id: number;
  items: (TirAutoscaleGroupNode | TirAutoscaleGroupTerminatedNode)[];
  terminated: boolean;
}

export interface TirAutoscaleGroupNodeMetricListCommandResult {
  action: 'node-metric-list';
  autoscale_group_id: number;
  interval: string;
  item: TirAutoscaleGroupNodeMetricsItem;
}

export interface TirAutoscaleGroupMetricListCommandResult {
  action: 'metric-list';
  autoscale_group_id: number;
  interval: string;
  item: TirAutoscaleGroupMetricsItem;
}

export interface TirAutoscaleGroupActivityListCommandResult {
  action: 'activity-list';
  autoscale_group_id: number;
  items: TirAutoscaleGroupActivityRow[];
  limit: number;
  truncated: boolean;
}

export interface TirAutoscaleGroupScheduleListCommandResult {
  action: 'schedule-list';
  autoscale_group_id: number;
  items: TirAutoscaleGroupSchedule[];
}

export interface TirAutoscaleGroupScheduleCreateCommandResult extends Warned {
  action: 'schedule-create';
  autoscale_group_id: number;
  items: [TirAutoscaleGroupSchedule];
  waited: false;
}

export interface TirAutoscaleGroupScheduleUpdateCommandResult extends Warned {
  action: 'schedule-update';
  autoscale_group_id: number;
  changed: boolean;
  item: TirAutoscaleGroupSchedule;
  schedule_id: number;
  waited: false;
}

export interface TirAutoscaleGroupScheduleDeleteCommandResult {
  action: 'schedule-delete';
  autoscale_group_id: number;
  cancelled: boolean;
  schedule_id: number;
  waited: false;
}

export interface TirAutoscaleGroupSshKeyListCommandResult {
  action: 'ssh-key-list';
  autoscale_group_id: number;
  items: TirAutoscaleGroupSshKeyItem[];
}

export interface TirAutoscaleGroupSecurityGroupListCommandResult {
  action: 'security-group-list';
  autoscale_group_id: number;
  items: TirAutoscaleGroupSecurityGroupItem[];
}

export interface TirAutoscaleGroupVpcGetCommandResult {
  action: 'vpc-get';
  autoscale_group_id: number;
  item: TirAutoscaleGroupVpcItem | null;
}

export interface TirAutoscaleGroupAlertListCommandResult {
  action: 'alert-list';
  autoscale_group_id: number;
  items: TirAutoscaleGroupAlertItem[];
}

export interface TirAutoscaleGroupLoadBalancerListCommandResult {
  action: 'load-balancer-list';
  autoscale_group_id: number;
  items: TirAutoscaleGroupLoadBalancerItem[];
  pool_name: string | null;
}

export interface TirAutoscaleGroupSshKeyChangeCommandResult extends Warned {
  action: 'ssh-key-attach' | 'ssh-key-detach';
  autoscale_group_id: number;
  cancelled?: boolean;
  done_ids: number[];
  ssh_key_ids: number[];
}

export interface TirAutoscaleGroupSecurityGroupChangeCommandResult extends Warned {
  action: 'security-group-attach' | 'security-group-detach';
  autoscale_group_id: number;
  cancelled?: boolean;
  done_ids: number[];
  security_group_ids: number[];
}

export interface TirAutoscaleGroupAlertChangeCommandResult extends Warned {
  action: 'alert-attach' | 'alert-detach';
  alert_ids: number[];
  autoscale_group_id: number;
  cancelled?: boolean;
  done_ids: number[];
}

export interface TirAutoscaleGroupVpcChangeCommandResult extends Warned {
  action: 'vpc-attach' | 'vpc-detach';
  autoscale_group_id: number;
  cancelled?: boolean;
  done_ids: number[];
  vpc: TirAutoscaleGroupVpcItem | null;
  vpc_ids: number[];
  waited: boolean;
}

export type TirAutoscaleGroupCommandResult =
  | TirAutoscaleGroupActivityListCommandResult
  | TirAutoscaleGroupAlertChangeCommandResult
  | TirAutoscaleGroupAlertListCommandResult
  | TirAutoscaleGroupCreateCommandResult
  | TirAutoscaleGroupDeleteCommandResult
  | TirAutoscaleGroupGetCommandResult
  | TirAutoscaleGroupListCommandResult
  | TirAutoscaleGroupLoadBalancerListCommandResult
  | TirAutoscaleGroupMetricListCommandResult
  | TirAutoscaleGroupNodeListCommandResult
  | TirAutoscaleGroupNodeMetricListCommandResult
  | TirAutoscaleGroupPlanListCommandResult
  | TirAutoscaleGroupResizeCommandResult
  | TirAutoscaleGroupScheduleCreateCommandResult
  | TirAutoscaleGroupScheduleDeleteCommandResult
  | TirAutoscaleGroupScheduleListCommandResult
  | TirAutoscaleGroupScheduleUpdateCommandResult
  | TirAutoscaleGroupSecurityGroupChangeCommandResult
  | TirAutoscaleGroupSecurityGroupListCommandResult
  | TirAutoscaleGroupSshKeyChangeCommandResult
  | TirAutoscaleGroupSshKeyListCommandResult
  | TirAutoscaleGroupStateCommandResult
  | TirAutoscaleGroupUpdateCommandResult
  | TirAutoscaleGroupVpcChangeCommandResult
  | TirAutoscaleGroupVpcGetCommandResult;
