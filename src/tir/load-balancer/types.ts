import type { TirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import type { TirPlanItem } from '../plan/index.js';

// ---------------------------------------------------------------------------
// API shapes. Only the fields the CLI reads are listed; created_by,
// description, websocket_timeout, vpc_id and the router fields are never read.
// ---------------------------------------------------------------------------

export interface TirLoadBalancerApiTarget {
  id?: number | null;
  ip_address?: string | null;
  name?: string | null;
  port?: number | null;
  resource_ref?: string | null;
  weight?: number | null;
}

export interface TirLoadBalancerApiHealthCheck {
  expected_statuses?: number[] | null;
  healthy_threshold?: number | null;
  interval_seconds?: number | null;
  path?: string | null;
  protocol?: string | null;
  timeout_seconds?: number | null;
  unhealthy_threshold?: number | null;
}

export interface TirLoadBalancerApiGroup {
  algorithm?: string | null;
  backend_type?: string | null;
  created_at?: string | null;
  health_check_config?: TirLoadBalancerApiHealthCheck | null;
  id: number;
  name: string;
  port?: number | null;
  protocol?: string | null;
  request_timeout_seconds?: number | null;
  retry_attempts?: number | null;
  targets?: TirLoadBalancerApiTarget[] | null;
  updated_at?: string | null;
}

export interface TirLoadBalancerApiCondition {
  name: string;
  type?: string;
  value?: string;
}

export interface TirLoadBalancerApiMatch {
  headers?: TirLoadBalancerApiCondition[] | null;
  method?: string | null;
  methods?: string[] | null;
  path?: { type?: string; value?: string } | null;
  query_params?: TirLoadBalancerApiCondition[] | null;
}

export interface TirLoadBalancerApiForward {
  target_group_id: number;
  weight?: number | null;
}

// The stored rule body: the match, the weighted groups and the priority all
// live inside it. Other keys are kept as they are on an update.
export interface TirLoadBalancerApiRuleBody {
  [key: string]: unknown;
  groups?: TirLoadBalancerApiForward[] | null;
  match?: TirLoadBalancerApiMatch | null;
  priority?: number | null;
}

// A rule as the rules routes answer it.
export interface TirLoadBalancerApiRule {
  created_at?: string | null;
  id: number;
  route_name: string;
  rules?: TirLoadBalancerApiRuleBody | null;
  status?: string | null;
  updated_at?: string | null;
}

// A rule as the load balancer detail nests it.
export interface TirLoadBalancerApiDetailRule {
  groups?: TirLoadBalancerApiForward[] | null;
  id: number;
  match?: TirLoadBalancerApiMatch | null;
  name: string;
  priority?: number | null;
  status?: string | null;
}

export interface TirLoadBalancerApiCertificate {
  days_remaining?: number | null;
  domains?: string[] | null;
  fingerprint?: string | null;
  id: number;
  in_use_by?: number[] | null;
  is_expired?: boolean | null;
  issuer?: string | null;
  key_type?: string | null;
  name: string;
  not_after?: string | null;
  not_before?: string | null;
  source?: string | null;
  status?: string | null;
}

export interface TirLoadBalancerApiCertificateSummary {
  days_remaining?: number | null;
  domains?: string[] | null;
  managed?: boolean | null;
  name?: string | null;
  not_after?: string | null;
  source?: string | null;
}

export interface TirLoadBalancerApiProgressStep {
  completed_at?: string | null;
  duration_seconds?: number | null;
  key: string;
  label?: string | null;
  message?: string | null;
  started_at?: string | null;
  status?: string | null;
}

export interface TirLoadBalancerApiItem {
  // The L4/network tier's capacity; the web tiers use rate and connection limits.
  bandwidth_mbps?: number | null;
  became_ready_at?: string | null;
  certificate?: TirLoadBalancerApiCertificateSummary | null;
  client_timeout?: number | null;
  committed_days?: number | null;
  committed_info?: {
    end_date?: string | null;
    // auto_renew, convert_to_hourly_billing or auto_terminate.
    updation_policy?: string | null;
  } | null;
  configuration_state?: { detail?: string | null; state?: string } | null;
  connection_limit?: number | null;
  connection_timeout?: number | null;
  created_at?: string | null;
  domain?: string | null;
  eta_seconds?: number | null;
  failure_reason?: string | null;
  frontend_protocols?: string[] | null;
  http_keep_alive_timeout?: number | null;
  http_redirect?: boolean | null;
  id: number;
  lb_type?: string | null;
  listener_port?: number | null;
  name: string;
  node_count?: number | null;
  plan?: string | null;
  plan_type?: string | null;
  progress_steps?: TirLoadBalancerApiProgressStep[] | null;
  public_ip?: string | null;
  rate_limit?: number | null;
  rules?: TirLoadBalancerApiDetailRule[] | null;
  scheme?: string | null;
  server_timeout?: number | null;
  sku_item_price_id?: number | null;
  stage?: string | null;
  stage_message?: string | null;
  stage_percent?: number | null;
  status: string;
  target_groups?: TirLoadBalancerApiGroup[] | null;
  updated_at?: string | null;
}

export interface TirLoadBalancerApiDomain {
  certificate?: TirLoadBalancerApiCertificate | null;
  cname_target?: string | null;
  dns_verified?: boolean | null;
  domain?: string | null;
  reason?: string | null;
  status?: string | null;
}

export interface TirLoadBalancerApiMetricSummary {
  current_value?: string | number | null;
  description?: string | null;
  metric_name?: string | null;
  unit?: string | null;
}

export interface TirLoadBalancerApiSeries {
  time_series?: string[] | null;
  value_series?: (string | number | null)[] | null;
}

export interface TirLoadBalancerApiSecurityGroupRule {
  ports?: number[] | null;
  protocol_type?: string | null;
  rule_type?: string | null;
}

export interface TirLoadBalancerApiSecurityGroup {
  description?: string | null;
  id: number;
  name: string;
  rules?: TirLoadBalancerApiSecurityGroupRule[] | null;
}

export interface TirLoadBalancerApiAlertAttachment {
  alert?: {
    id?: number | null;
    metric_type?: string | null;
    metric_type_unit?: string | null;
    name?: string | null;
    operator?: string | null;
    severity?: string | null;
    threshold_value?: number | string | null;
  } | null;
  id: number;
}

// ---------------------------------------------------------------------------
// Output items.
// ---------------------------------------------------------------------------

export interface TirLoadBalancerBilling {
  billing_type: string | null;
  committed_days: number | null;
  committed_end_date: string | null;
  instances: number;
  plan: string | null;
  plan_id: number | null;
  post_commit_behavior: string | null;
}

export interface TirLoadBalancerCertificateSummary {
  days_remaining: number | null;
  domains: string[];
  managed: boolean;
  name: string | null;
  not_after: string | null;
  source: string | null;
}

export interface TirLoadBalancerProgressStep {
  completed_at: string | null;
  duration_seconds: number | null;
  key: string;
  label: string | null;
  message: string | null;
  started_at: string | null;
  status: string | null;
}

export interface TirLoadBalancerItem {
  backend_group_count: number;
  backend_groups?: TirLoadBalancerGroupItem[];
  billing: TirLoadBalancerBilling;
  capacity: {
    bandwidth_mbps: number | null;
    connection_limit: number | null;
    rate_limit: number | null;
  };
  certificate: TirLoadBalancerCertificateSummary | null;
  configuration_state: { detail: string; state: string } | null;
  created_at: string | null;
  domain: string | null;
  frontend_protocols: string[];
  http_redirect: boolean;
  id: number;
  listener_port: number | null;
  name: string;
  node_count: number;
  progress: {
    eta_seconds: number | null;
    message: string;
    percent: number | null;
    stage: string | null;
    steps: TirLoadBalancerProgressStep[];
  };
  public_ip: string | null;
  rule_count: number;
  rules?: TirLoadBalancerRuleItem[];
  scheme: string | null;
  status: string;
  timeouts: {
    client: number | null;
    connection: number | null;
    keep_alive: number | null;
    server: number | null;
  };
  type: string | null;
  updated_at: string | null;
}

export interface TirLoadBalancerTargetItem {
  autoscale_group_id: number | null;
  endpoint_id: number | null;
  id: number | null;
  ip_address: string | null;
  name: string | null;
  port: number | null;
  resource_ref: string | null;
  vm_id: number | null;
  weight: number | null;
}

export interface TirLoadBalancerHealthCheck {
  expected_statuses: number[] | null;
  healthy_threshold: number | null;
  interval_seconds: number | null;
  path: string | null;
  protocol: string | null;
  timeout_seconds: number | null;
  unhealthy_threshold: number | null;
}

export interface TirLoadBalancerGroupItem {
  algorithm: string | null;
  backend_type: string | null;
  created_at: string | null;
  health_check: TirLoadBalancerHealthCheck | null;
  id: number;
  name: string;
  port: number | null;
  protocol: string | null;
  request_timeout_seconds: number | null;
  retry_attempts: number | null;
  targets: TirLoadBalancerTargetItem[];
  updated_at: string | null;
}

export interface TirLoadBalancerCondition {
  name: string;
  type: string;
  value: string;
}

export interface TirLoadBalancerRuleMatch {
  headers?: TirLoadBalancerCondition[];
  methods?: string[];
  path?: { type: string; value: string };
  query_params?: TirLoadBalancerCondition[];
}

export interface TirLoadBalancerRuleItem {
  created_at: string | null;
  groups: {
    backend_group_id: number;
    backend_group_name: string | null;
    percent: number;
    weight: number;
  }[];
  id: number;
  match: TirLoadBalancerRuleMatch;
  name: string;
  priority: number | null;
  status: string | null;
  updated_at: string | null;
}

export interface TirLoadBalancerCertificateItem {
  days_remaining: number | null;
  domains: string[];
  fingerprint: string | null;
  id: number;
  in_use_by: number[];
  is_expired: boolean;
  issuer: string | null;
  key_type: string | null;
  name: string;
  not_after: string | null;
  not_before: string | null;
  source: string | null;
  status: string | null;
}

export interface TirLoadBalancerDomainItem {
  certificate: (TirLoadBalancerCertificateItem & { managed: boolean }) | null;
  cname_target: string | null;
  dns_verified: boolean | null;
  domain: string;
  reason: string;
  status: string | null;
}

export interface TirLoadBalancerMetricItem {
  description: string | null;
  key: string;
  name: string | null;
  unit: string | null;
  value: number | null;
}

export interface TirLoadBalancerMetricPoint {
  label: string;
  time: string | null;
  value: number | null;
}

export interface TirLoadBalancerLogItem {
  container?: string;
  lines: string[];
  pod: string;
}

export interface TirLoadBalancerSecurityGroupItem {
  description: string | null;
  id: number;
  inbound_ports: number[];
  name: string;
  rule_count: number;
}

export interface TirLoadBalancerAlertItem {
  alert_id: number | null;
  attachment_id: number;
  metric: string | null;
  name: string | null;
  operator: string | null;
  severity: string | null;
  threshold: number | string | null;
  unit: string | null;
}

// ---------------------------------------------------------------------------
// Command options.
// ---------------------------------------------------------------------------

export type TirLoadBalancerContextOptions = TirContextOptions;

export type TirLoadBalancerRuntime = Pick<
  CliRuntime,
  | 'confirm'
  | 'createTirAutoscaleGroupClient'
  | 'createTirEndpointClient'
  | 'createTirLoadBalancerClient'
  | 'createTirNotebookClient'
  | 'createTirPlanClient'
  | 'createTirSecurityGroupClient'
  | 'isInteractive'
  | 'prompt'
  | 'promptSecret'
  | 'stderr'
  | 'store'
> & {
  // Test-only: how often a --wait polls, in milliseconds.
  pollIntervalMs?: number;
};

export interface TirLoadBalancerForceOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirLoadBalancerListOptions extends TirContextOptions {
  name?: string;
  order?: string;
  sort?: string;
  status?: string[];
}

export interface TirLoadBalancerCreateOptions extends TirContextOptions {
  billingType: string;
  clientTimeout: string;
  committedPlanId?: string;
  connectionTimeout: string;
  force?: boolean;
  ha?: boolean;
  keepAliveTimeout: string;
  name: string;
  planId: string;
  postCommitBehavior?: string;
  protocol?: string[];
  redirectHttp?: boolean;
  securityGroupId?: string;
  serverTimeout: string;
  wait?: boolean;
  waitTimeout: string;
}

export interface TirLoadBalancerUpdateOptions extends TirContextOptions {
  name?: string;
}

export interface TirLoadBalancerUpgradeOptions extends TirContextOptions {
  force?: boolean;
  ha?: boolean;
  planId?: string;
}

export interface TirLoadBalancerDeleteOptions extends TirContextOptions {
  force?: boolean;
  wait?: boolean;
  waitTimeout: string;
}

export interface TirLoadBalancerGroupOptions extends TirContextOptions {
  algorithm?: string;
  autoscaleGroupId?: string[];
  endpointId?: string[];
  // false with --no-health-check.
  healthCheck?: boolean;
  healthCheckInterval?: string;
  healthCheckPath?: string;
  healthCheckProtocol?: string;
  healthCheckStatusCodes?: string;
  healthCheckTimeout?: string;
  healthyThreshold?: string;
  name?: string;
  port?: string;
  protocol?: string;
  requestTimeout?: string;
  retryAttempts?: string;
  unhealthyThreshold?: string;
  vmId?: string[];
}

export interface TirLoadBalancerRuleOptions extends TirContextOptions {
  clearConditions?: boolean;
  forward?: string[];
  header?: string[];
  headerPresent?: string[];
  headerRegex?: string[];
  method?: string[];
  name?: string;
  path?: string;
  pathType?: string;
  priority?: string;
  queryParam?: string[];
  queryParamRegex?: string[];
}

export interface TirLoadBalancerDomainGetOptions extends TirContextOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirLoadBalancerDomainAttachOptions extends TirContextOptions {
  certMode?: string;
  certificateId?: string;
  domain: string;
  force?: boolean;
}

export interface TirLoadBalancerCertificateCreateOptions extends TirContextOptions {
  certFile: string;
  name: string;
  privateKeyFile?: string;
}

export interface TirLoadBalancerMetricOptions extends TirContextOptions {
  interval: string;
  metric?: string;
}

export interface TirLoadBalancerLogOptions extends TirContextOptions {
  filter?: string;
  lines?: string;
  seconds?: string;
}

export interface TirLoadBalancerSecurityGroupOptions extends TirContextOptions {
  force?: boolean;
  securityGroupId: string[];
}

export interface TirLoadBalancerAlertOptions extends TirContextOptions {
  alertId: string[];
  force?: boolean;
}

// ---------------------------------------------------------------------------
// Results. Every one is a --json envelope.
// ---------------------------------------------------------------------------

export interface TirLoadBalancerListCommandResult {
  action: 'list';
  items: TirLoadBalancerItem[];
}

export interface TirLoadBalancerGetCommandResult {
  action: 'get';
  item: TirLoadBalancerItem;
}

export interface TirLoadBalancerCreateBilling {
  billing_type: 'committed';
  committed_days: number | null;
  committed_plan_id: number;
  currency: string | null;
  post_commit_behavior: string;
  upfront_amount: number | null;
}

export interface TirLoadBalancerCreateCommandResult {
  action: 'create';
  billing?: TirLoadBalancerCreateBilling;
  cancelled: boolean;
  // Human output only, never in --json: the plan's hourly rate times the
  // instances, for the line a create without --wait prints.
  hourly_total?: { currency: string | null; price: number };
  instances: number;
  items: TirLoadBalancerItem[];
  waited: boolean;
  warnings?: string[];
}

export interface TirLoadBalancerUpdateCommandResult {
  action: 'update';
  cancelled: false;
  change: 'name';
  changed: boolean;
  item: TirLoadBalancerItem;
  load_balancer_id: number;
  waited: false;
}

export interface TirLoadBalancerUpgradeCommandResult {
  action: 'upgrade';
  cancelled: boolean;
  changed: boolean;
  item: TirLoadBalancerItem;
  load_balancer_id: number;
  waited: false;
  warnings?: string[];
}

export interface TirLoadBalancerDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  load_balancer_id: number;
  waited: boolean;
}

export interface TirLoadBalancerPlanListCommandResult {
  action: 'plan-list';
  items: TirPlanItem[];
}

export interface TirLoadBalancerGroupListCommandResult {
  action: 'backend-group-list';
  items: TirLoadBalancerGroupItem[];
  load_balancer_id: number;
}

export interface TirLoadBalancerGroupGetCommandResult {
  action: 'backend-group-get';
  item: TirLoadBalancerGroupItem;
  load_balancer_id: number;
}

export interface TirLoadBalancerGroupCreateCommandResult {
  action: 'backend-group-create';
  items: TirLoadBalancerGroupItem[];
  load_balancer_id: number;
  waited: false;
}

export interface TirLoadBalancerGroupUpdateCommandResult {
  action: 'backend-group-update';
  backend_group_id: number;
  changed: boolean;
  item: TirLoadBalancerGroupItem;
  load_balancer_id: number;
  waited: false;
}

export interface TirLoadBalancerGroupDeleteCommandResult {
  action: 'backend-group-delete';
  backend_group_id: number;
  cancelled: boolean;
  load_balancer_id: number;
  waited: false;
}

export interface TirLoadBalancerRuleListCommandResult {
  action: 'rule-list';
  items: TirLoadBalancerRuleItem[];
  load_balancer_id: number;
}

export interface TirLoadBalancerRuleGetCommandResult {
  action: 'rule-get';
  item: TirLoadBalancerRuleItem;
  load_balancer_id: number;
}

export interface TirLoadBalancerRuleCreateCommandResult {
  action: 'rule-create';
  items: TirLoadBalancerRuleItem[];
  load_balancer_id: number;
  waited: false;
}

export interface TirLoadBalancerRuleUpdateCommandResult {
  action: 'rule-update';
  changed: boolean;
  item: TirLoadBalancerRuleItem;
  load_balancer_id: number;
  rule_id: number;
  waited: false;
}

export interface TirLoadBalancerRuleDeleteCommandResult {
  action: 'rule-delete';
  cancelled: boolean;
  load_balancer_id: number;
  rule_id: number;
  waited: false;
}

export interface TirLoadBalancerDomainGetCommandResult {
  action: 'domain-get';
  item: TirLoadBalancerDomainItem | null;
  load_balancer_id: number;
  waited: boolean;
}

export interface TirLoadBalancerDomainAttachCommandResult {
  action: 'domain-attach';
  cancelled: boolean;
  changed: boolean;
  item: TirLoadBalancerDomainItem | null;
  load_balancer_id: number;
  waited: false;
  warnings?: string[];
}

export interface TirLoadBalancerDomainDeleteCommandResult {
  action: 'domain-delete';
  cancelled: boolean;
  load_balancer_id: number;
  waited: false;
}

export interface TirLoadBalancerCertificateListCommandResult {
  action: 'certificate-list';
  items: TirLoadBalancerCertificateItem[];
}

export interface TirLoadBalancerCertificateCreateCommandResult {
  action: 'certificate-create';
  items: TirLoadBalancerCertificateItem[];
  waited: false;
}

export interface TirLoadBalancerCertificateDeleteCommandResult {
  action: 'certificate-delete';
  cancelled: boolean;
  certificate_id: number;
  waited: false;
}

export interface TirLoadBalancerMetricListCommandResult {
  action: 'metric-list';
  interval: string;
  items: TirLoadBalancerMetricItem[];
  load_balancer_id: number;
}

export interface TirLoadBalancerMetricGetCommandResult {
  action: 'metric-get';
  interval: string;
  items: { node: string | null; points: TirLoadBalancerMetricPoint[] }[];
  load_balancer_id: number;
  metric: string;
  unit: string | null;
}

export interface TirLoadBalancerLogListCommandResult {
  action: 'log-list';
  items: TirLoadBalancerLogItem[];
  load_balancer_id: number;
}

export interface TirLoadBalancerSecurityGroupListCommandResult {
  action: 'security-group-list';
  items: TirLoadBalancerSecurityGroupItem[];
  load_balancer_id: number;
}

export interface TirLoadBalancerSecurityGroupChangeCommandResult {
  action: 'security-group-attach' | 'security-group-detach';
  cancelled?: boolean;
  done_ids: number[];
  load_balancer_id: number;
  security_group_ids: number[];
  warnings?: string[];
}

export interface TirLoadBalancerAlertListCommandResult {
  action: 'alert-list';
  items: TirLoadBalancerAlertItem[];
  load_balancer_id: number;
}

export interface TirLoadBalancerAlertChangeCommandResult {
  action: 'alert-attach' | 'alert-detach';
  alert_ids: number[];
  cancelled?: boolean;
  done_ids: number[];
  load_balancer_id: number;
}

export type TirLoadBalancerCommandResult =
  | TirLoadBalancerAlertChangeCommandResult
  | TirLoadBalancerAlertListCommandResult
  | TirLoadBalancerCertificateCreateCommandResult
  | TirLoadBalancerCertificateDeleteCommandResult
  | TirLoadBalancerCertificateListCommandResult
  | TirLoadBalancerCreateCommandResult
  | TirLoadBalancerDeleteCommandResult
  | TirLoadBalancerDomainAttachCommandResult
  | TirLoadBalancerDomainDeleteCommandResult
  | TirLoadBalancerDomainGetCommandResult
  | TirLoadBalancerGetCommandResult
  | TirLoadBalancerGroupCreateCommandResult
  | TirLoadBalancerGroupDeleteCommandResult
  | TirLoadBalancerGroupGetCommandResult
  | TirLoadBalancerGroupListCommandResult
  | TirLoadBalancerGroupUpdateCommandResult
  | TirLoadBalancerListCommandResult
  | TirLoadBalancerLogListCommandResult
  | TirLoadBalancerMetricGetCommandResult
  | TirLoadBalancerMetricListCommandResult
  | TirLoadBalancerPlanListCommandResult
  | TirLoadBalancerRuleCreateCommandResult
  | TirLoadBalancerRuleDeleteCommandResult
  | TirLoadBalancerRuleGetCommandResult
  | TirLoadBalancerRuleListCommandResult
  | TirLoadBalancerRuleUpdateCommandResult
  | TirLoadBalancerSecurityGroupChangeCommandResult
  | TirLoadBalancerSecurityGroupListCommandResult
  | TirLoadBalancerUpdateCommandResult
  | TirLoadBalancerUpgradeCommandResult;
