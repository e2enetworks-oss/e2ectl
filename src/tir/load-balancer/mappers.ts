// API rows to the CLI's --json items. Nothing here calls the API.
import { toTirStatus } from '../api.js';
import { publicText } from './errors.js';
import type {
  TirLoadBalancerAlertItem,
  TirLoadBalancerApiAlertAttachment,
  TirLoadBalancerApiCertificate,
  TirLoadBalancerApiCondition,
  TirLoadBalancerApiDetailRule,
  TirLoadBalancerApiDomain,
  TirLoadBalancerApiGroup,
  TirLoadBalancerApiItem,
  TirLoadBalancerApiMatch,
  TirLoadBalancerApiRule,
  TirLoadBalancerApiSecurityGroup,
  TirLoadBalancerCertificateItem,
  TirLoadBalancerCondition,
  TirLoadBalancerDomainItem,
  TirLoadBalancerGroupItem,
  TirLoadBalancerItem,
  TirLoadBalancerRuleItem,
  TirLoadBalancerRuleMatch,
  TirLoadBalancerSecurityGroupItem
} from './types.js';

// The end-of-term words the API stores, as the --post-commit-behavior choices.
export const POST_COMMIT_TO_API: Record<string, string> = {
  'auto-renew': 'auto_renew',
  delete: 'auto_terminate',
  hourly: 'convert_to_hourly_billing'
};

const POST_COMMIT_FROM_API: Record<string, string> = Object.fromEntries(
  Object.entries(POST_COMMIT_TO_API).map(([cli, api]) => [api, cli])
);

// The --algorithm choices and the API values they stand for.
export const ALGORITHM_TO_API: Record<string, string> = {
  'least-connection': 'LEAST_CONNECTION',
  'round-robin': 'ROUND_ROBIN',
  'source-ip-hash': 'SOURCE_IP_HASH'
};

const NEEDS_BACKENDS =
  'No backends are configured, so this load balancer answers 503 to every request. Add a backend group and a rule that forwards to it.';

// Backend ids a target can be shown with, found by the caller from one
// list per kind: VM slug -> VM id, pool name -> Auto Scaling Group id.
export interface TargetRefs {
  autoscaleGroups: Map<string, number>;
  vms: Map<string, number>;
}

export const NO_REFS: TargetRefs = {
  autoscaleGroups: new Map(),
  vms: new Map()
};

function nul<T>(value: T | null | undefined): T | null {
  return value ?? null;
}

function lower(value: string | null | undefined): string | null {
  return value === null || value === undefined || value === ''
    ? null
    : value.toLowerCase();
}

export function isLegacyOrL4(raw: TirLoadBalancerApiItem): boolean {
  return (
    raw.sku_item_price_id === null ||
    raw.sku_item_price_id === undefined ||
    (raw.lb_type ?? '').toUpperCase() === 'L4'
  );
}

export function hasBeenReady(raw: TirLoadBalancerApiItem): boolean {
  return raw.became_ready_at !== null && raw.became_ready_at !== undefined;
}

// eslint-disable-next-line eslint/complexity
export function toLoadBalancerItem(
  raw: TirLoadBalancerApiItem,
  options: { detail: boolean; refs?: TargetRefs }
): TirLoadBalancerItem {
  const groups = raw.target_groups ?? [];
  const rules = raw.rules ?? [];
  const status = toTirStatus(raw.status);
  const committed = (raw.plan_type ?? '').toLowerCase() === 'committed';
  const policy = raw.committed_info?.updation_policy ?? null;
  const steps =
    status === 'initializing' || status === 'failed'
      ? (raw.progress_steps ?? [])
      : [];
  const item: TirLoadBalancerItem = {
    backend_group_count: groups.length,
    billing: {
      billing_type: lower(raw.plan_type),
      committed_days: committed ? nul(raw.committed_days) : null,
      committed_end_date: committed ? nul(raw.committed_info?.end_date) : null,
      instances: raw.node_count ?? 1,
      plan: nul(raw.plan),
      plan_id: nul(raw.sku_item_price_id),
      post_commit_behavior:
        committed && policy !== null
          ? (POST_COMMIT_FROM_API[policy] ?? policy)
          : null
    },
    capacity: {
      bandwidth_mbps: nul(raw.bandwidth_mbps),
      connection_limit: nul(raw.connection_limit),
      rate_limit: nul(raw.rate_limit)
    },
    certificate:
      raw.certificate === null || raw.certificate === undefined
        ? null
        : {
            days_remaining: nul(raw.certificate.days_remaining),
            domains: raw.certificate.domains ?? [],
            managed: raw.certificate.managed === true,
            name: nul(raw.certificate.name),
            not_after: nul(raw.certificate.not_after),
            source: lower(raw.certificate.source)
          },
    configuration_state: toConfigurationState(raw),
    created_at: nul(raw.created_at),
    domain: nul(raw.domain) || null,
    frontend_protocols: raw.frontend_protocols ?? [],
    http_redirect: raw.http_redirect === true,
    id: raw.id,
    listener_port: nul(raw.listener_port),
    name: raw.name,
    node_count: raw.node_count ?? 1,
    progress: {
      eta_seconds: nul(raw.eta_seconds),
      message: publicText(raw.stage_message, ''),
      percent: nul(raw.stage_percent),
      stage: nul(raw.stage),
      steps: steps.map((step) => ({
        completed_at: nul(step.completed_at),
        duration_seconds: nul(step.duration_seconds),
        key: step.key,
        label: nul(step.label),
        message: publicText(step.message, '') || null,
        started_at: nul(step.started_at),
        status: nul(step.status)
      }))
    },
    public_ip: nul(raw.public_ip) || null,
    rule_count: rules.length,
    scheme: nul(raw.scheme),
    status,
    timeouts: {
      client: nul(raw.client_timeout),
      connection: nul(raw.connection_timeout),
      keep_alive: nul(raw.http_keep_alive_timeout),
      server: nul(raw.server_timeout)
    },
    type: lower(raw.lb_type),
    updated_at: nul(raw.updated_at)
  };
  if (!options.detail) {
    return item;
  }
  return {
    ...item,
    backend_groups: groups.map((group) =>
      toGroupItem(group, options.refs ?? NO_REFS)
    ),
    rules: rules.map((rule) => toRuleItem(fromDetailRule(rule), groups))
  };
}

function toConfigurationState(
  raw: TirLoadBalancerApiItem
): TirLoadBalancerItem['configuration_state'] {
  const state = raw.configuration_state;
  if (state === null || state === undefined || state.state === undefined) {
    return null;
  }
  return {
    detail:
      state.state === 'needs_backends'
        ? NEEDS_BACKENDS
        : publicText(state.detail, ''),
    state: state.state
  };
}

export function toGroupItem(
  raw: TirLoadBalancerApiGroup,
  refs: TargetRefs
): TirLoadBalancerGroupItem {
  const health = raw.health_check_config;
  const hasHealth =
    health !== null && health !== undefined && Object.keys(health).length > 0;
  const type = raw.backend_type ?? null;
  return {
    algorithm: toCliAlgorithm(raw.algorithm),
    backend_type: type,
    created_at: nul(raw.created_at),
    health_check: hasHealth
      ? {
          expected_statuses: nul(health.expected_statuses),
          healthy_threshold: nul(health.healthy_threshold),
          interval_seconds: nul(health.interval_seconds),
          path: nul(health.path),
          protocol: lower(health.protocol),
          timeout_seconds: nul(health.timeout_seconds),
          unhealthy_threshold: nul(health.unhealthy_threshold)
        }
      : null,
    id: raw.id,
    name: raw.name,
    port: nul(raw.port),
    protocol: lower(raw.protocol),
    request_timeout_seconds: nul(raw.request_timeout_seconds),
    retry_attempts: nul(raw.retry_attempts),
    targets: (raw.targets ?? []).map((target) => {
      const ref = target.resource_ref || null;
      return {
        autoscale_group_id:
          type === 'autoscale' && ref !== null
            ? (refs.autoscaleGroups.get(ref) ?? null)
            : null,
        endpoint_id:
          type === 'inference' && ref !== null && /^\d+$/.test(ref)
            ? Number(ref)
            : null,
        id: nul(target.id),
        ip_address: target.ip_address || null,
        name: target.name || null,
        port: nul(target.port),
        resource_ref: ref,
        vm_id:
          type === 'vm' && ref !== null ? (refs.vms.get(ref) ?? null) : null,
        weight: nul(target.weight)
      };
    }),
    updated_at: nul(raw.updated_at)
  };
}

function toCliAlgorithm(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const known = Object.entries(ALGORITHM_TO_API).find(
    ([, api]) => api === value.toUpperCase()
  );
  return known?.[0] ?? value.toLowerCase();
}

// The detail nests rules flat; the rules routes keep them in `rules`.
export function fromDetailRule(
  rule: TirLoadBalancerApiDetailRule
): TirLoadBalancerApiRule {
  return {
    created_at: null,
    id: rule.id,
    route_name: rule.name,
    rules: {
      groups: rule.groups ?? [],
      match: rule.match ?? {},
      priority: rule.priority ?? null
    },
    status: rule.status ?? null,
    updated_at: null
  };
}

export function toRuleItem(
  raw: TirLoadBalancerApiRule,
  groups: TirLoadBalancerApiGroup[]
): TirLoadBalancerRuleItem {
  const body = raw.rules ?? {};
  const forwards = body.groups ?? [];
  const total = forwards.reduce((sum, group) => sum + (group.weight ?? 0), 0);
  return {
    created_at: nul(raw.created_at),
    groups: forwards.map((forward) => {
      const weight = forward.weight ?? 0;
      return {
        backend_group_id: forward.target_group_id,
        backend_group_name:
          groups.find((group) => group.id === forward.target_group_id)?.name ??
          null,
        percent: total > 0 ? Math.round((weight / total) * 100) : 0,
        weight
      };
    }),
    id: raw.id,
    match: toRuleMatch(body.match ?? {}),
    name: raw.route_name,
    priority: nul(body.priority),
    status:
      raw.status === null || raw.status === undefined
        ? null
        : toTirStatus(raw.status),
    updated_at: nul(raw.updated_at)
  };
}

// eslint-disable-next-line eslint/complexity
export function toRuleMatch(
  match: TirLoadBalancerApiMatch
): TirLoadBalancerRuleMatch {
  const methods =
    match.methods ??
    (match.method === null || match.method === undefined ? [] : [match.method]);
  const path = match.path;
  return {
    ...(match.headers === null ||
    match.headers === undefined ||
    match.headers.length === 0
      ? {}
      : { headers: match.headers.map(toCondition) }),
    ...(methods.length === 0
      ? {}
      : { methods: methods.map((method) => method.toUpperCase()) }),
    ...(path === null || path === undefined || (path.value ?? '') === ''
      ? {}
      : { path: { type: path.type ?? 'prefix', value: path.value ?? '' } }),
    ...(match.query_params === null ||
    match.query_params === undefined ||
    match.query_params.length === 0
      ? {}
      : { query_params: match.query_params.map(toCondition) })
  };
}

function toCondition(
  condition: TirLoadBalancerApiCondition
): TirLoadBalancerCondition {
  return {
    name: condition.name,
    type: condition.type ?? 'Exact',
    value: condition.value ?? ''
  };
}

export function toCertificateItem(
  raw: TirLoadBalancerApiCertificate
): TirLoadBalancerCertificateItem {
  // cert_chain and the private key are never read.
  return {
    days_remaining: nul(raw.days_remaining),
    domains: raw.domains ?? [],
    fingerprint: nul(raw.fingerprint),
    id: raw.id,
    in_use_by: raw.in_use_by ?? [],
    is_expired: raw.is_expired === true,
    issuer: nul(raw.issuer),
    key_type: nul(raw.key_type),
    name: raw.name,
    not_after: nul(raw.not_after),
    not_before: nul(raw.not_before),
    source: lower(raw.source),
    status:
      raw.status === null || raw.status === undefined
        ? null
        : toTirStatus(raw.status)
  };
}

export function toDomainItem(
  raw: TirLoadBalancerApiDomain | null
): TirLoadBalancerDomainItem | null {
  if (raw === null || (raw.domain ?? '') === '') {
    return null;
  }
  const certificate =
    raw.certificate === null || raw.certificate === undefined
      ? null
      : toCertificateItem(raw.certificate);
  return {
    certificate:
      certificate === null
        ? null
        : { ...certificate, managed: certificate.source !== 'uploaded' },
    cname_target: raw.cname_target || null,
    dns_verified: nul(raw.dns_verified),
    domain: raw.domain ?? '',
    reason: publicText(
      raw.reason,
      'The certificate could not be issued. Check that the domain points at the CNAME target.'
    ),
    status: raw.status ?? null
  };
}

export function toSecurityGroupItem(
  raw: TirLoadBalancerApiSecurityGroup
): TirLoadBalancerSecurityGroupItem {
  return {
    description: raw.description || null,
    id: raw.id,
    inbound_ports: inboundPorts(raw),
    name: raw.name,
    rule_count: (raw.rules ?? []).length
  };
}

// The ports a group's inbound rules open, for the 80/443 warning.
export function inboundPorts(raw: {
  rules?: TirLoadBalancerApiSecurityGroup['rules'];
}): number[] {
  const ports = new Set<number>();
  for (const rule of raw.rules ?? []) {
    if ((rule.rule_type ?? '').toLowerCase() !== 'inbound') {
      continue;
    }
    for (const port of rule.ports ?? []) {
      ports.add(port);
    }
  }
  return [...ports].sort((a, b) => a - b);
}

export function toAlertItem(
  raw: TirLoadBalancerApiAlertAttachment
): TirLoadBalancerAlertItem {
  const alert = raw.alert ?? undefined;
  return {
    alert_id: nul(alert?.id),
    attachment_id: raw.id,
    metric: nul(alert?.metric_type),
    name: nul(alert?.name),
    operator: nul(alert?.operator),
    severity: nul(alert?.severity),
    threshold: nul(alert?.threshold_value),
    unit: nul(alert?.metric_type_unit)
  };
}
