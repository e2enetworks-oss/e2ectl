import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type { TirPlanItem } from '../plan/index.js';
import type {
  TirLoadBalancerAlertChangeCommandResult,
  TirLoadBalancerCertificateItem,
  TirLoadBalancerCommandResult,
  TirLoadBalancerCreateCommandResult,
  TirLoadBalancerDomainItem,
  TirLoadBalancerGroupItem,
  TirLoadBalancerItem,
  TirLoadBalancerRuleItem,
  TirLoadBalancerRuleMatch,
  TirLoadBalancerSecurityGroupChangeCommandResult
} from './types.js';

const PRODUCT = 'load-balancer';

type Action = TirLoadBalancerCommandResult['action'];
type Renderers = {
  [A in Action]: (
    result: Extract<TirLoadBalancerCommandResult, { action: A }>
  ) => string;
};

const RENDERERS: Renderers = {
  'alert-attach': renderChange,
  'alert-detach': renderChange,
  'alert-list': (result) =>
    renderTable(
      ['Alert ID', 'Name', 'Metric', 'Condition', 'Severity'],
      result.items.map((alert) => [
        text(alert.alert_id),
        text(alert.name),
        text(alert.metric),
        `${text(alert.operator)} ${text(alert.threshold)}${alert.unit === null ? '' : ` ${alert.unit}`}`,
        text(alert.severity)
      ]),
      'No alerts are attached to this load balancer.'
    ),
  'backend-group-create': (result) =>
    `Created backend group ${result.items[0]?.id ?? ''} on load balancer ${result.load_balancer_id}.\n${renderGroup(result.items[0])}`,
  'backend-group-delete': (result) =>
    result.cancelled
      ? 'Deletion cancelled.\n'
      : `Deleted backend group ${result.backend_group_id} from load balancer ${result.load_balancer_id}.\n`,
  'backend-group-get': (result) => renderGroup(result.item),
  'backend-group-update': (result) =>
    result.changed
      ? `Updated backend group ${result.backend_group_id}.\n${renderGroup(result.item)}`
      : `Backend group ${result.backend_group_id} was not changed.\n`,
  'backend-group-list': (result) =>
    renderTable(
      [
        'ID',
        'Name',
        'Type',
        'Protocol',
        'Port',
        'Backends',
        'Health',
        'Algorithm'
      ],
      result.items.map((group) => [
        String(group.id),
        group.name,
        text(group.backend_type),
        text(group.protocol?.toUpperCase()),
        text(group.port),
        String(group.targets.length),
        healthSummary(group),
        text(group.algorithm)
      ]),
      'No backend groups on this load balancer.'
    ),
  'certificate-create': (result) =>
    `Uploaded certificate ${result.items[0]?.id ?? ''}.\n${renderCertificates(result.items)}`,
  'certificate-delete': (result) =>
    result.cancelled
      ? 'Deletion cancelled.\n'
      : `Deleted certificate ${result.certificate_id}.\n`,
  'certificate-list': (result) => renderCertificates(result.items),
  create: renderCreate,
  delete: (result) =>
    result.cancelled
      ? 'Deletion cancelled.\n'
      : result.waited
        ? `Deleted load balancer ${result.load_balancer_id}.\n`
        : `Deleting load balancer ${result.load_balancer_id}. It keeps billing until deletion finishes; check with ${formatTirCommand(`${PRODUCT} get ${result.load_balancer_id}`)}.\n`,
  'domain-attach': (result) => {
    if (result.cancelled) {
      return 'Cancelled.\n';
    }
    const next =
      result.item?.status === 'pending_dns'
        ? `Next: ${formatTirCommand(`${PRODUCT} domain get ${result.load_balancer_id} --wait`)}\n`
        : '';
    return `Attached ${result.item?.domain ?? 'the domain'} to load balancer ${result.load_balancer_id}.\n${renderDomain(result.item)}${next}`;
  },
  'domain-delete': (result) =>
    result.cancelled
      ? 'Cancelled.\n'
      : `Removed the custom domain from load balancer ${result.load_balancer_id}.\n`,
  'domain-get': (result) => renderDomain(result.item),
  get: (result) =>
    `${renderLoadBalancer(result.item)}\nNext: ${formatTirCommand(`${PRODUCT} domain get ${result.item.id}`)} for a custom domain, or ${formatTirCommand(`${PRODUCT} log list ${result.item.id}`)} for its output.\n`,
  list: (result) =>
    result.items.length === 0
      ? 'No load balancers found.\n'
      : `${renderTable(
          ['ID', 'Name', 'Type', 'Domain', 'Visibility', 'Status', 'Created'],
          result.items.map((item) => [
            String(item.id),
            item.name,
            typeLabel(item),
            text(item.domain),
            item.scheme === 'internal' ? 'Internal' : 'External',
            item.status,
            text(item.created_at)
          ]),
          ''
        )}Next: ${formatTirCommand(`${PRODUCT} get <id>`)}\n`,
  'log-list': (result) => {
    if (result.items.length === 0) {
      return 'No log lines.\n';
    }
    const many = result.items.length > 1;
    return result.items
      .map((item) => {
        const header = many
          ? `== ${item.pod}${item.container === undefined ? '' : ` / ${item.container}`} ==\n`
          : '';
        return `${header}${item.lines.map((line) => `${line}\n`).join('')}`;
      })
      .join('');
  },
  'metric-get': (result) => {
    const points = result.items[0]?.points ?? [];
    const last = [...points].reverse().find((point) => point.value !== null);
    const unit = result.unit === null ? '' : ` ${result.unit}`;
    return `${result.metric}: ${last === undefined ? 'no data' : `${last.value}${unit} at ${last.label}`}\nUse --json for the series.\n`;
  },
  'metric-list': (result) =>
    renderTable(
      ['Metric', 'Value', 'Unit'],
      result.items.map((metric) => [
        metric.name ?? metric.key,
        text(metric.value),
        text(metric.unit)
      ]),
      'No metrics.'
    ),
  'plan-list': (result) => renderPlans(result.items),
  'rule-create': (result) =>
    `Created rule ${result.items[0]?.id ?? ''} on load balancer ${result.load_balancer_id}.\n${renderRule(result.items[0])}`,
  'rule-delete': (result) =>
    result.cancelled
      ? 'Deletion cancelled.\n'
      : `Deleted rule ${result.rule_id} from load balancer ${result.load_balancer_id}.\n`,
  'rule-get': (result) => renderRule(result.item),
  'rule-list': (result) =>
    renderTable(
      ['ID', 'Name', 'When', 'Forwards', 'Priority', 'Status'],
      result.items.map((rule) => [
        String(rule.id),
        rule.name,
        matchSummary(rule.match),
        forwardSummary(rule),
        text(rule.priority),
        text(rule.status)
      ]),
      'No rules on this load balancer.'
    ),
  'rule-update': (result) =>
    result.changed
      ? `Updated rule ${result.rule_id}.\n${renderRule(result.item)}`
      : `Rule ${result.rule_id} was not changed.\n`,
  'security-group-attach': renderChange,
  'security-group-detach': renderChange,
  'security-group-list': (result) =>
    renderTable(
      ['ID', 'Name', 'Rules', 'Inbound Ports'],
      result.items.map((group) => [
        String(group.id),
        group.name,
        String(group.rule_count),
        group.inbound_ports.join(', ')
      ]),
      'No security groups are attached; the load balancer is open to anyone on its ports.'
    ),
  update: (result) =>
    result.changed
      ? `Renamed load balancer ${result.load_balancer_id} to ${result.item.name}.\n`
      : `Load balancer ${result.load_balancer_id} was not changed.\n`,
  upgrade: (result) =>
    result.cancelled
      ? 'Cancelled.\n'
      : result.changed
        ? `Changed load balancer ${result.load_balancer_id}: ${result.item.billing.plan ?? 'plan'} on ${result.item.node_count} instance(s).\n`
        : `Load balancer ${result.load_balancer_id} was not changed.\n`
};

export function renderTirLoadBalancerResult(
  result: TirLoadBalancerCommandResult,
  json: boolean
): string {
  if (json) {
    // hourly_total is for the human line only.
    const { hourly_total: _hourly, ...envelope } =
      result as TirLoadBalancerCreateCommandResult;
    return `${stableStringify(envelope as unknown as JsonValue)}\n`;
  }
  const render = RENDERERS[result.action] as (
    value: TirLoadBalancerCommandResult
  ) => string;
  return render(result);
}

function renderCreate(result: TirLoadBalancerCreateCommandResult): string {
  if (result.cancelled) {
    return 'Cancelled.\n';
  }
  const item = result.items[0];
  if (item === undefined) {
    return '';
  }
  if (result.waited) {
    return `Created load balancer ${item.id}.\n${renderLoadBalancer(item)}\nNext: ${formatTirCommand(`${PRODUCT} backend-group create ${item.id} --name <name> --vm-id <id>`)}\n`;
  }
  const rate =
    result.hourly_total === undefined
      ? ` on plan ${item.billing.plan ?? ''}`.trimEnd()
      : ` at ${result.hourly_total.price} ${result.hourly_total.currency ?? ''}`.trimEnd() +
        ' per hour';
  return `Load balancer ${item.id} (${item.name}) on ${result.instances} instance(s) is starting${rate}. Check it with ${formatTirCommand(`${PRODUCT} get ${item.id}`)}, or wait with --wait.\n`;
}

function renderLoadBalancer(item: TirLoadBalancerItem): string {
  const lines: [string, string][] = [
    ['Load Balancer', `${item.name} (${item.id})`],
    ['Type', typeLabel(item)],
    ['Status', item.status],
    ['Public IP', text(item.public_ip)],
    ['Domain', text(item.domain)],
    ['Created', text(item.created_at)],
    ['Updated', text(item.updated_at)],
    ...(item.type === 'l4'
      ? ([
          [
            'Throughput',
            item.capacity.bandwidth_mbps === null
              ? ''
              : `${item.capacity.bandwidth_mbps} Mbps`
          ]
        ] as [string, string][])
      : ([
          ['Requests/sec', text(item.capacity.rate_limit)],
          ['Connections', text(item.capacity.connection_limit)]
        ] as [string, string][])),
    ['Instances', String(item.node_count)],
    ['Billing', text(item.billing.billing_type)],
    ['Plan', `${text(item.billing.plan)} (${text(item.billing.plan_id)})`],
    ...(item.billing.billing_type === 'committed'
      ? ([
          ['Term Ends', text(item.billing.committed_end_date)],
          ['End Of Term', text(item.billing.post_commit_behavior)]
        ] as [string, string][])
      : []),
    ['Protocols', protocolsLabel(item)],
    [
      'Timeouts',
      `connect ${text(item.timeouts.connection)}s, client ${text(item.timeouts.client)}s, server ${text(item.timeouts.server)}s, keep-alive ${text(item.timeouts.keep_alive)}s`
    ],
    ['Backend Groups', String(item.backend_group_count)],
    ['Rules', String(item.rule_count)]
  ];
  if (item.configuration_state?.state === 'needs_backends') {
    lines.push(['Note', item.configuration_state.detail]);
  }
  if (item.progress.steps.length > 0 || item.status === 'initializing') {
    lines.push([
      'Progress',
      `${text(item.progress.percent)}%${item.progress.message === '' ? '' : ` ${item.progress.message}`}`
    ]);
  }
  return renderPairs(lines);
}

function renderGroup(group: TirLoadBalancerGroupItem | undefined): string {
  if (group === undefined) {
    return '';
  }
  const pairs = renderPairs([
    ['Backend Group', `${group.name} (${group.id})`],
    ['Type', text(group.backend_type)],
    ['Protocol', text(group.protocol?.toUpperCase())],
    ['Port', text(group.port)],
    ['Algorithm', text(group.algorithm)],
    ['Request Timeout', `${text(group.request_timeout_seconds)}s`],
    ['Retries', text(group.retry_attempts)],
    ['Health', healthSummary(group)]
  ]);
  const targets = renderTable(
    ['Kind', 'Ref', 'IP', 'Port', 'Weight', 'Name'],
    group.targets.map((target) => [
      kindLabel(group.backend_type),
      targetRef(target),
      text(target.ip_address),
      text(target.port),
      text(target.weight),
      text(target.name)
    ]),
    'No backends; this group answers 503.'
  );
  return `${pairs}${targets}`;
}

function renderRule(rule: TirLoadBalancerRuleItem | undefined): string {
  if (rule === undefined) {
    return '';
  }
  const pairs = renderPairs([
    ['Rule', `${rule.name} (${rule.id})`],
    ['When', matchSummary(rule.match)],
    ['Priority', text(rule.priority)],
    ['Status', text(rule.status)]
  ]);
  const forwards = renderTable(
    ['Backend Group', 'Name', 'Weight', 'Share'],
    rule.groups.map((group) => [
      String(group.backend_group_id),
      text(group.backend_group_name),
      String(group.weight),
      `${group.percent}%`
    ]),
    'No destinations.'
  );
  return `${pairs}${forwards}`;
}

function renderDomain(item: TirLoadBalancerDomainItem | null): string {
  if (item === null) {
    return 'No custom domain.\n';
  }
  return renderPairs([
    ['Platform Address', text(item.cname_target)],
    ['Custom Domain', item.domain],
    ['Status', text(item.status)],
    ['CNAME Target', text(item.cname_target)],
    ...(item.reason === ''
      ? []
      : ([['Reason', item.reason]] as [string, string][])),
    [
      'Certificate',
      item.certificate === null
        ? '-'
        : `${item.certificate.name} (${text(item.certificate.source)}, expires ${text(item.certificate.not_after)})`
    ]
  ]);
}

function renderCertificates(items: TirLoadBalancerCertificateItem[]): string {
  return renderTable(
    ['ID', 'Name', 'Source', 'Domains', 'Expiry', 'In use by'],
    items.map((certificate) => [
      String(certificate.id),
      certificate.name,
      text(certificate.source),
      certificate.domains.join(', '),
      `${text(certificate.not_after)}${certificate.is_expired ? ' (expired)' : ''}`,
      certificate.in_use_by.join(', ')
    ]),
    'No certificates in this project.'
  );
}

function renderPlans(items: TirPlanItem[]): string {
  const currency = items.find((plan) => plan.currency !== null)?.currency;
  const unit =
    currency === undefined || currency === null ? '' : ` ${currency}`;
  return renderTable(
    [
      'Plan ID',
      'Plan',
      'Capacity',
      `Hourly${unit} (per instance)`,
      `Committed${unit} (per instance)`
    ],
    items.map((plan) => [
      text(plan.hourly?.plan_id),
      plan.name,
      `${text(plan.lb_capacity?.requests)} req/s, ${text(plan.lb_capacity?.connections)} connections`,
      text(plan.hourly?.price),
      plan.committed
        .map(
          (price) =>
            `${text(price.price)} for ${text(price.days)} days (id ${price.plan_id})`
        )
        .join('\n')
    ]),
    'No load balancer plans in this location.'
  );
}

function renderChange(
  result:
    | TirLoadBalancerAlertChangeCommandResult
    | TirLoadBalancerSecurityGroupChangeCommandResult
): string {
  if (result.cancelled === true) {
    return 'Cancelled.\n';
  }
  const noun = result.action.startsWith('alert')
    ? 'alert(s)'
    : 'security group(s)';
  const verb = result.action.endsWith('attach') ? 'Attached' : 'Detached';
  const direction = result.action.endsWith('attach') ? 'to' : 'from';
  return result.done_ids.length === 0
    ? `Nothing to change on load balancer ${result.load_balancer_id}.\n`
    : `${verb} ${noun} ${result.done_ids.join(', ')} ${direction} load balancer ${result.load_balancer_id}.\n`;
}

function typeLabel(item: TirLoadBalancerItem): string {
  if (item.billing.plan_id === null) {
    return 'Legacy';
  }
  return item.type === 'l4'
    ? 'Network Traffic (TCP)'
    : 'Web Traffic (HTTP/HTTPS)';
}

function protocolsLabel(item: TirLoadBalancerItem): string {
  const protocols =
    item.frontend_protocols.length === 0
      ? ['HTTP', 'HTTPS']
      : item.frontend_protocols;
  const both = protocols.includes('HTTP') && protocols.includes('HTTPS');
  return `${protocols.join(', ')}${both && item.http_redirect ? ' (HTTP redirects to HTTPS)' : ''}`;
}

function healthSummary(group: TirLoadBalancerGroupItem): string {
  const health = group.health_check;
  if (health === null) {
    return 'Off';
  }
  const every = `every ${text(health.interval_seconds)}s`;
  return health.protocol === 'http'
    ? `HTTP ${health.path ?? '/'} ${every}`
    : `${text(health.protocol?.toUpperCase())} ${every}`;
}

function kindLabel(type: string | null): string {
  switch (type) {
    case 'vm':
      return 'VM';
    case 'inference':
      return 'Endpoint';
    case 'autoscale':
      return 'Autoscale group';
    default:
      return text(type);
  }
}

function targetRef(
  target: TirLoadBalancerGroupItem['targets'][number]
): string {
  const id = target.vm_id ?? target.endpoint_id ?? target.autoscale_group_id;
  const ref = text(target.resource_ref);
  return id === null || String(id) === ref ? ref : `${id} (${ref})`;
}

function matchSummary(match: TirLoadBalancerRuleMatch): string {
  const parts = [
    ...(match.path === undefined
      ? []
      : [`path ${match.path.type} ${match.path.value}`]),
    ...(match.methods === undefined ? [] : [match.methods.join('|')]),
    ...(match.headers ?? []).map((header) =>
      header.type === 'Present'
        ? `header ${header.name} present`
        : `header ${header.name}${header.type === 'Exact' ? '=' : '~'}${header.value}`
    ),
    ...(match.query_params ?? []).map(
      (query) =>
        `query ${query.name}${query.type === 'Exact' ? '=' : '~'}${query.value}`
    )
  ];
  return parts.length === 0 ? 'All requests' : parts.join(' and ');
}

function forwardSummary(rule: TirLoadBalancerRuleItem): string {
  return rule.groups
    .map(
      (group) =>
        `${group.backend_group_name ?? group.backend_group_id} ${group.percent}%`
    )
    .join(' · ');
}

function renderPairs(lines: [string, string][]): string {
  const width = Math.max(...lines.map(([label]) => label.length));
  return lines
    .map(([label, value]) => `${`${label}:`.padEnd(width + 2)}${value}\n`)
    .join('');
}

function renderTable(head: string[], rows: string[][], empty: string): string {
  if (rows.length === 0) {
    return empty === '' ? '' : `${empty}\n`;
  }
  const table = buildTable({ head });
  for (const row of rows) {
    table.push(row);
  }
  return `${table.toString()}\n`;
}

function text(value: number | string | null | undefined): string {
  return value === null || value === undefined || value === ''
    ? '-'
    : String(value);
}
