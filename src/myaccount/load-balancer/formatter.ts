import { buildTable } from '../../core/table.js';

import { stableStringify, type JsonValue } from '../../core/json.js';
import { formatMyAccountCommand } from '../api.js';
import { getContextSslCertificateId } from './normalizers.js';
import type {
  LoadBalancerBackend,
  LoadBalancerBackendGroupCreateCommandResult,
  LoadBalancerBackendGroupDeleteCommandResult,
  LoadBalancerBackendGroupListCommandResult,
  LoadBalancerBackendGroupUpdateCommandResult,
  LoadBalancerBackendServerAddCommandResult,
  LoadBalancerBackendServerDeleteCommandResult,
  LoadBalancerCommittedPlan,
  LoadBalancerCommittedStatus,
  LoadBalancerContextPayload,
  LoadBalancerCreateCommandResult,
  LoadBalancerCommandResult,
  LoadBalancerDeleteCommandResult,
  LoadBalancerDetails,
  LoadBalancerGetCommandResult,
  LoadBalancerListCommandResult,
  LoadBalancerNetworkCommandResult,
  LoadBalancerPlansCommandResult,
  LoadBalancerServer,
  LoadBalancerTcpBackend,
  LoadBalancerUpdateCommandResult,
  LoadBalancerVpcAttachment
} from './types/index.js';

type LoadBalancerBackendOrNetworkResult = Extract<
  LoadBalancerCommandResult,
  {
    action:
      | 'backend-group-add'
      | 'backend-group-list'
      | 'backend-group-remove'
      | 'backend-group-update'
      | 'backend-server-add'
      | 'backend-server-remove'
      | 'vpc-attach'
      | 'vpc-detach';
  }
>;

export function renderLoadBalancerResult(
  result: LoadBalancerCommandResult,
  json: boolean
): string {
  return json
    ? renderLoadBalancerJson(result)
    : renderLoadBalancerHuman(result);
}

function renderLoadBalancerHuman(result: LoadBalancerCommandResult): string {
  switch (result.action) {
    case 'list':
      return renderLoadBalancerListHuman(result);

    case 'create':
      return renderLoadBalancerCreateHuman(result);

    case 'get':
      return renderLoadBalancerGetHuman(result);

    case 'delete':
      return renderLoadBalancerDeleteHuman(result);

    case 'update':
      return renderLoadBalancerUpdateHuman(result);

    case 'plan-list':
      return renderLoadBalancerPlansHuman(result);

    default:
      return renderBackendOrNetworkHuman(result);
  }
}

// Backend group, backend server and VPC actions live in their own switch
// so neither switch grows too long.
function renderBackendOrNetworkHuman(
  result: LoadBalancerBackendOrNetworkResult
): string {
  switch (result.action) {
    case 'backend-group-list':
      return renderBackendGroupListHuman(result);

    case 'backend-group-add':
      return renderBackendGroupCreateHuman(result);

    case 'backend-group-update':
      return renderBackendGroupUpdateHuman(result);

    case 'backend-group-remove':
      return renderBackendGroupRemoveHuman(result);

    case 'backend-server-add':
      return renderBackendServerAddHuman(result);

    case 'backend-server-remove':
      return renderBackendServerRemoveHuman(result);

    case 'vpc-attach':
    case 'vpc-detach':
      return renderNetworkChangeHuman(result);
  }
}

function renderLoadBalancerListHuman(
  result: LoadBalancerListCommandResult
): string {
  if (result.items.length === 0) {
    return (
      'No load balancers found.\n' +
      hint(
        `Run "${formatMyAccountCommand('lb plan list')}" to see available plans, then "${formatMyAccountCommand('lb create')}" to create one.`
      )
    );
  }
  return (
    `${formatLoadBalancerListTable(result.items)}\n` +
    hint(
      `Run "${formatMyAccountCommand('lb get <id>')}" to see full details of a load balancer.`
    )
  );
}

function renderLoadBalancerDeleteHuman(
  result: LoadBalancerDeleteCommandResult
): string {
  if (result.cancelled) return 'Deletion cancelled.\n';
  return (
    `Load balancer deleted.\n${formatFieldTable([['Load Balancer ID', result.lb_id]])}\n` +
    hint(
      `Run "${formatMyAccountCommand('lb list')}" to see your remaining load balancers.`
    )
  );
}

function renderLoadBalancerUpdateHuman(
  result: LoadBalancerUpdateCommandResult
): string {
  const updateRows: Array<[string, string]> = [
    ['Load Balancer ID', result.lb_id],
    ['Name', result.lb_name]
  ];
  if (result.changes.name !== undefined)
    updateRows.push(['New Name', result.changes.name]);
  if (result.changes.protocol !== undefined)
    updateRows.push(['Protocol', result.changes.protocol]);
  if (result.changes.ssl_certificate_id !== undefined)
    updateRows.push([
      'SSL Certificate ID',
      String(result.changes.ssl_certificate_id)
    ]);
  if (result.changes.redirect_http_to_https !== undefined)
    updateRows.push([
      'HTTP→HTTPS Redirect',
      result.changes.redirect_http_to_https ? 'enabled' : 'disabled'
    ]);
  return (
    `${result.message}\n${formatFieldTable(updateRows)}\n` +
    hint(
      `Run "${formatMyAccountCommand(`lb get ${result.lb_id}`)}" to view the updated configuration.`
    )
  );
}

function renderBackendGroupUpdateHuman(
  result: LoadBalancerBackendGroupUpdateCommandResult
): string {
  const bgUpdateRows: Array<[string, string]> = [
    ['Load Balancer ID', result.lb_id],
    ['Name', result.lb_name],
    ['Backend Group', result.group_name]
  ];
  if (result.algorithm !== undefined)
    bgUpdateRows.push(['Algorithm', result.algorithm]);
  if (result.backend_protocol !== undefined)
    bgUpdateRows.push(['Backend Protocol', result.backend_protocol]);
  if (result.backend_group_name !== undefined)
    bgUpdateRows.push(['New Name', result.backend_group_name]);
  return (
    `${result.message}\n${formatFieldTable(bgUpdateRows)}\n` +
    hint(
      `Run "${formatMyAccountCommand(`lb get ${result.lb_id}`)}" to view the updated configuration.`
    )
  );
}

function renderBackendGroupRemoveHuman(
  result: LoadBalancerBackendGroupDeleteCommandResult
): string {
  return (
    `${result.message}\n${formatFieldTable([
      ['Load Balancer ID', result.lb_id],
      ['Name', result.lb_name],
      ['Backend Group', result.group_name]
    ])}\n` +
    hint(
      `Run "${formatMyAccountCommand(`lb backend group add ${result.lb_id} --backend-group-name <group> --backend-group-server <name:ip:port>`)}" to add a new group.`
    )
  );
}

function renderBackendServerAddHuman(
  result: LoadBalancerBackendServerAddCommandResult
): string {
  return (
    `${result.message}\n${formatFieldTable([
      ['Load Balancer ID', result.lb_id],
      ['Name', result.lb_name],
      ['Backend Group', result.group_name],
      ['Server', result.server_name]
    ])}\n` +
    hint(
      `Run "${formatMyAccountCommand(`lb get ${result.lb_id}`)}" to view the updated server list.`
    )
  );
}

function renderBackendServerRemoveHuman(
  result: LoadBalancerBackendServerDeleteCommandResult
): string {
  return (
    `${result.message}\n${formatFieldTable([
      ['Load Balancer ID', result.lb_id],
      ['Name', result.lb_name],
      ['Backend Group', result.group_name],
      ['Server', result.server_name]
    ])}\n` +
    hint(
      `Run "${formatMyAccountCommand(`lb backend server add ${result.lb_id} --backend-group-name ${result.group_name} --backend-group-server <name:ip:port>`)}" to add a replacement server.`
    )
  );
}

function renderNetworkChangeHuman(
  result: LoadBalancerNetworkCommandResult
): string {
  const netRows: Array<[string, string]> = [
    ['Load Balancer ID', result.lb_id],
    ['Name', result.lb_name]
  ];
  if (result.vpc_id !== undefined) netRows.push(['VPC ID', result.vpc_id]);
  if (result.subnet_id !== undefined)
    netRows.push(['Subnet ID', result.subnet_id]);
  return (
    `${result.message}\n${formatFieldTable(netRows)}\n` +
    hint(
      `Run "${formatMyAccountCommand(`lb get ${result.lb_id}`)}" to verify the network configuration.`
    )
  );
}

function renderLoadBalancerPlansHuman(
  result: LoadBalancerPlansCommandResult
): string {
  return result.items.length === 0
    ? 'No load balancer plans available.\n'
    : `${formatLoadBalancerPlans(result.items)}\n`;
}

function hint(text: string): string {
  return `\nHint: ${text}\n`;
}

function renderLoadBalancerJson(result: LoadBalancerCommandResult): string {
  return `${stableStringify(normalizeLoadBalancerJson(result))}\n`;
}

function normalizeLoadBalancerJson(
  result: LoadBalancerCommandResult
): JsonValue {
  switch (result.action) {
    case 'list':
      return normalizeLoadBalancerListJson(result);

    case 'create':
      return normalizeLoadBalancerCreateJson(result);

    case 'get':
      return normalizeLoadBalancerGetJson(result);

    case 'delete':
      return normalizeLoadBalancerDeleteJson(result);

    case 'update':
      return {
        action: 'update',
        lb_id: result.lb_id,
        message: result.message
      };

    case 'plan-list':
      return normalizeLoadBalancerPlansJson(result);

    default:
      return normalizeBackendOrNetworkJson(result);
  }
}

function normalizeBackendOrNetworkJson(
  result: LoadBalancerBackendOrNetworkResult
): JsonValue {
  switch (result.action) {
    case 'backend-group-list':
      return {
        action: 'backend-group-list',
        items: normalizeBackendGroupsJson(result.backends, result.tcp_backends),
        lb_id: result.lb_id,
        lb_mode: result.lb_mode
      };

    case 'backend-group-add':
      return {
        action: 'backend-group-add',
        group: {
          backend_port: result.group.backend_port,
          health_check: result.group.health_check,
          name: result.group.name,
          protocol: result.group.protocol,
          routing_policy: result.group.routing_policy,
          servers: result.group.servers as unknown as JsonValue
        },
        lb_id: result.lb_id,
        message: result.message
      };

    case 'backend-group-update':
      return {
        action: 'backend-group-update',
        group_name: result.group_name,
        lb_id: result.lb_id,
        message: result.message
      };

    case 'backend-group-remove':
      return {
        action: 'backend-group-remove',
        group_name: result.group_name,
        lb_id: result.lb_id,
        message: result.message
      };

    case 'backend-server-add':
      return {
        action: 'backend-server-add',
        group_name: result.group_name,
        lb_id: result.lb_id,
        message: result.message,
        server_name: result.server_name
      };

    case 'backend-server-remove':
      return {
        action: 'backend-server-remove',
        group_name: result.group_name,
        lb_id: result.lb_id,
        message: result.message,
        server_name: result.server_name
      };

    case 'vpc-attach':
    case 'vpc-detach':
      return {
        action: result.action,
        lb_id: result.lb_id,
        message: result.message
      };
  }
}

function normalizeLoadBalancerListJson(
  result: LoadBalancerListCommandResult
): JsonValue {
  return {
    action: 'list',
    items: result.items.map((item) => ({
      id: item.id,
      appliance_name: item.appliance_name,
      status: item.status,
      lb_mode: item.lb_mode ?? null,
      lb_type: item.lb_type ?? null,
      public_ip: item.public_ip ?? null,
      public_ip_reserved: item.public_ip_reserved ?? false,
      private_ip: item.private_ip ?? null
    }))
  };
}

// Only named fields: the API detail object also carries secrets such as
// context[0].encryption_passphrase, so it must never be printed as-is.
function normalizeLoadBalancerGetJson(
  result: LoadBalancerGetCommandResult
): JsonValue {
  const item = result.item;
  const ctx = item.context?.[0];

  return {
    action: 'get',
    item: {
      ...normalizeGetBasicJson(item, ctx),
      ...normalizeGetNetworkJson(item, ctx),
      backend_groups: normalizeBackendGroupsJson(
        ctx?.backends ?? [],
        ctx?.tcp_backend ?? []
      )
    }
  };
}

function normalizeGetBasicJson(
  item: LoadBalancerDetails,
  ctx: LoadBalancerContextPayload | undefined
): { [key: string]: JsonValue } {
  return {
    id: item.id,
    appliance_name: item.appliance_name,
    status: item.status,
    lb_mode: item.lb_mode ?? null,
    lb_type: item.lb_type ?? null,
    lb_port: ctx?.lb_port ?? null,
    plan_name: item.node_detail?.plan_name ?? ctx?.plan_name ?? null,
    billing_type: item.node_detail?.billing_type ?? null,
    price: item.node_detail?.price ?? null,
    created_at: item.created_at ?? null
  };
}

function normalizeGetNetworkJson(
  item: LoadBalancerDetails,
  ctx: LoadBalancerContextPayload | undefined
): { [key: string]: JsonValue } {
  return {
    public_ip: item.public_ip ?? null,
    public_ip_reserved: item.public_ip_reserved ?? false,
    private_ip: item.private_ip ?? null,
    reserved_ip: ctx?.lb_reserve_ip ?? null,
    ssl_certificate_id:
      ctx === undefined ? null : getContextSslCertificateId(ctx),
    redirect_to_https: ctx?.ssl_context?.['redirect_to_https'] === true,
    vpcs: (ctx?.vpc_list ?? []).map((vpc) => ({
      vpc_name: vpc.vpc_name ?? null,
      network_id: vpc.network_id ?? null,
      ipv4_cidr: vpc.ipv4_cidr ?? null,
      ip: vpc.ip ?? null,
      subnet_id: vpc.subnet_id ?? null,
      subnet_name: vpc.subnet_name ?? null
    }))
  };
}

// HTTP(S) and TCP groups in one list with the same keys; protocol tells
// them apart and fields that do not apply to a kind are null. Every field
// read from the API falls back to null too, so a key never goes missing
// when an older load balancer's reply leaves it out.
function normalizeBackendGroupsJson(
  backends: LoadBalancerBackend[],
  tcpBackends: LoadBalancerTcpBackend[]
): JsonValue[] {
  return [
    ...backends.map((group) => ({
      name: group.name ?? null,
      protocol: group.backend_ssl ? 'HTTPS' : 'HTTP',
      balance: group.balance ?? null,
      port: null,
      http_check: group.http_check ?? null,
      check_url: group.check_url ?? null,
      domain_name: group.domain_name ?? null,
      servers: normalizeServersJson(group.servers ?? [])
    })),
    ...tcpBackends.map((group) => ({
      name: group.backend_name ?? null,
      protocol: 'TCP',
      balance: group.balance ?? null,
      port: group.port ?? null,
      http_check: null,
      check_url: null,
      domain_name: null,
      servers: normalizeServersJson(group.servers)
    }))
  ];
}

function normalizeServersJson(servers: LoadBalancerServer[]): JsonValue[] {
  return servers.map((server) => ({
    backend_name: server.backend_name ?? null,
    backend_ip: server.backend_ip ?? null,
    backend_port: server.backend_port ?? null
  }));
}

function normalizeLoadBalancerCreateJson(
  result: LoadBalancerCreateCommandResult
): JsonValue {
  return {
    action: 'create',
    backend: {
      backend_port: result.backend.backend_port,
      health_check: result.backend.health_check,
      name: result.backend.name,
      protocol: result.backend.protocol,
      routing_policy: result.backend.routing_policy,
      servers: result.backend.servers as unknown as JsonValue
    },
    billing: {
      committed_plan_id: result.billing.committed_plan_id,
      committed_plan_name: result.billing.committed_plan_name,
      post_commit_behavior: toCliPostCommitBehavior(
        result.billing.post_commit_behavior
      ),
      type: result.billing.type
    },
    requested: {
      frontend_port: result.requested.frontend_port,
      mode: result.requested.mode,
      name: result.requested.name,
      plan_name: result.requested.plan_name,
      type: result.requested.type
    },
    result: {
      appliance_id: result.result.appliance_id,
      id: result.result.id,
      label_id: result.result.label_id,
      resource_type: result.result.resource_type
    }
  };
}

function normalizeLoadBalancerDeleteJson(
  result: LoadBalancerDeleteCommandResult
): JsonValue {
  return result.cancelled
    ? { action: 'delete', cancelled: true, lb_id: result.lb_id }
    : {
        action: 'delete',
        cancelled: false,
        lb_id: result.lb_id,
        message: result.message ?? ''
      };
}

function normalizeLoadBalancerPlansJson(
  result: LoadBalancerPlansCommandResult
): JsonValue {
  return {
    action: 'plan-list',
    items: result.items.map((item) => ({
      committed_sku: (item.committed_sku ?? []).map((plan) => ({
        committed_days: plan.committed_days ?? null,
        committed_node_message: plan.committed_node_message ?? null,
        committed_sku_id: plan.committed_sku_id,
        committed_sku_name: plan.committed_sku_name,
        committed_sku_price: plan.committed_sku_price,
        committed_upto_date: plan.committed_upto_date ?? null
      })),
      disk: item.disk ?? null,
      hourly: item.hourly ?? null,
      name: item.name,
      price: item.price ?? null,
      ram: item.ram ?? null,
      template_id: item.template_id,
      vcpu: item.vcpu ?? null
    }))
  };
}

function formatPublicIp(
  publicIp: string | null | undefined,
  reserved: boolean | undefined
): string {
  if (publicIp === undefined || publicIp === null || publicIp.length === 0) {
    return '--';
  }

  return reserved === true ? `${publicIp} (Reserved)` : publicIp;
}

function formatLoadBalancerListTable(
  items: LoadBalancerListCommandResult['items']
): string {
  const table = buildTable({
    head: ['ID', 'Name', 'Status', 'Mode', 'Type', 'Public IP', 'Private IP']
  });

  for (const item of items) {
    table.push([
      String(item.id),
      item.appliance_name,
      item.status,
      item.lb_mode ?? '--',
      item.lb_type ?? '--',
      formatPublicIp(item.public_ip, item.public_ip_reserved),
      item.private_ip ?? '--'
    ]);
  }

  return table.toString();
}

function renderBackendGroupListHuman(
  result: LoadBalancerBackendGroupListCommandResult
): string {
  const isTcp = result.tcp_backends.length > 0;

  if (!isTcp && result.backends.length === 0) {
    return (
      `No backend groups configured for load balancer ${result.lb_id}.\n` +
      hint(
        `Run "${formatMyAccountCommand(`lb backend group add ${result.lb_id} --backend-group-name <group> --backend-group-server <name:ip:port>`)}" to add one.`
      )
    );
  }

  const table = buildTable({
    head: [
      'Backend Group',
      'Routing Policy',
      'Protocol',
      'Health Check',
      'Servers'
    ]
  });

  if (isTcp) {
    for (const g of result.tcp_backends) {
      table.push([
        g.backend_name,
        g.balance,
        'TCP',
        `Port: ${g.port}`,
        formatServerList(g.servers)
      ]);
    }
  } else {
    for (const g of result.backends) {
      table.push([
        g.name,
        g.balance,
        g.backend_ssl ? 'HTTPS' : 'HTTP',
        g.http_check ? 'enabled' : 'disabled',
        formatServerList(g.servers ?? [])
      ]);
    }
  }

  return table.toString() + '\n';
}

function renderLoadBalancerCreateHuman(
  result: LoadBalancerCreateCommandResult
): string {
  const billing =
    result.billing.type === 'committed' && result.billing.committed_plan_name
      ? `Committed (${result.billing.committed_plan_name})`
      : 'Hourly';

  const serverSummary = result.backend.servers
    .map(formatServerEntry)
    .join(', ');

  const rows: Array<[string, string]> = [
    ['Load Balancer ID', result.result.id],
    ['Name', result.requested.name],
    ['Mode', result.requested.mode],
    ['Plan', result.requested.plan_name],
    ['Port', String(result.requested.frontend_port)],
    ['Billing', billing],
    ['Backend', result.backend.name]
  ];

  if (serverSummary) {
    rows.push(['Servers', serverSummary]);
  }

  return (
    `Load balancer created.\n${formatFieldTable(rows)}\n` +
    hint(
      `Run "${formatMyAccountCommand(`lb get ${result.result.id}`)}" to view details, or ` +
        `"${formatMyAccountCommand(`lb backend group add ${result.result.id} --backend-group-name <group> --backend-group-server <name:ip:port>`)}" to add more backend groups.`
    )
  );
}

function renderLoadBalancerGetHuman(
  result: Extract<LoadBalancerCommandResult, { action: 'get' }>
): string {
  const item = result.item;
  const ctx = item.context?.[0];

  return (
    `Load balancer details.\n${formatFieldTable(buildGetBasicRows(item, ctx))}\n` +
    `Network\n${formatFieldTable(buildGetNetworkRows(item, ctx))}\n\n` +
    renderGetBackendSection(ctx) +
    hint(
      `Run "${formatMyAccountCommand(`lb update ${item.id} --name <name>`)}" to rename, ` +
        `"${formatMyAccountCommand(`lb backend group add ${item.id} --backend-group-name <group> --backend-group-server <name:ip:port>`)}" to add a backend group, ` +
        `or "${formatMyAccountCommand(`lb delete ${item.id}`)}" to delete.`
    )
  );
}

function buildGetBasicRows(
  item: LoadBalancerDetails,
  ctx: LoadBalancerContextPayload | undefined
): Array<[string, string]> {
  return [
    ['ID', String(item.id)],
    ['Name', item.appliance_name],
    ['Status', item.status],
    ['Protocol', item.lb_mode ?? '--'],
    ['Type', item.lb_type ?? '--'],
    ['Port', ctx?.lb_port ?? '--'],
    ['Plan', item.node_detail?.plan_name ?? ctx?.plan_name ?? '--'],
    ['Billing', item.node_detail?.billing_type ?? '--'],
    ['Price', item.node_detail?.price ?? '--'],
    ['Created', item.created_at ?? '--']
  ];
}

function buildGetNetworkRows(
  item: LoadBalancerDetails,
  ctx: LoadBalancerContextPayload | undefined
): Array<[string, string]> {
  const sslCtx = ctx?.ssl_context as
    | { ssl_certificate_id?: number | null; redirect_to_https?: boolean }
    | undefined;

  const networkRows: Array<[string, string]> = [
    ['Public IP', formatPublicIp(item.public_ip, item.public_ip_reserved)],
    ['Private IP', item.private_ip ?? '--']
  ];
  const reservedIp = ctx?.lb_reserve_ip;
  if (reservedIp) networkRows.push(['Reserved IP', String(reservedIp)]);
  const sslId = sslCtx?.ssl_certificate_id;
  if (sslId != null) networkRows.push(['SSL Certificate ID', String(sslId)]);
  if (sslCtx?.redirect_to_https)
    networkRows.push(['HTTP→HTTPS Redirect', 'yes']);
  for (const vpc of ctx?.vpc_list ?? []) {
    networkRows.push(['VPC', formatVpcEntry(vpc)]);
  }

  return networkRows;
}

function formatVpcEntry(vpc: LoadBalancerVpcAttachment): string {
  return `${vpc.vpc_name} [ID: ${vpc.network_id}] (${vpc.ipv4_cidr})${vpc.ip ? ` · IP: ${vpc.ip}` : ''}${vpc.subnet_name ? ` · Subnet: ${vpc.subnet_name}` : ''}`;
}

function renderGetBackendSection(
  ctx: LoadBalancerContextPayload | undefined
): string {
  const backends = ctx?.backends ?? [];
  const tcpBackends = ctx?.tcp_backend ?? [];

  if (backends.length === 0 && tcpBackends.length === 0) {
    return '';
  }

  const bgTable = buildTable({
    head: ['Group', 'Protocol', 'Algorithm', 'Servers']
  });
  for (const bg of backends) {
    bgTable.push([
      bg.name,
      bg.backend_mode ?? 'http',
      bg.balance,
      formatServerList(bg.servers ?? [])
    ]);
  }
  for (const bg of tcpBackends) {
    bgTable.push([
      bg.backend_name,
      'tcp',
      bg.balance,
      formatServerList(bg.servers)
    ]);
  }
  return `Backend Groups (${backends.length + tcpBackends.length})\n${bgTable.toString()}\n\n`;
}

function renderBackendGroupCreateHuman(
  result: LoadBalancerBackendGroupCreateCommandResult
): string {
  const serverSummary = result.group.servers.map(formatServerEntry).join(', ');

  const rows: Array<[string, string]> = [
    ['Load Balancer ID', result.lb_id],
    ['Name', result.lb_name],
    ['Backend Group', result.group.name],
    ['Protocol', result.group.protocol],
    ['Routing Policy', result.group.routing_policy]
  ];

  if (result.group.backend_port !== null) {
    rows.push(['Backend Port', String(result.group.backend_port)]);
  }

  if (serverSummary) {
    rows.push(['Servers', serverSummary]);
  }

  return (
    `${result.message}\n${formatFieldTable(rows)}\n` +
    hint(
      `Run "${formatMyAccountCommand(`lb backend server add ${result.lb_id} --backend-group-name ${result.group.name} --backend-group-server <name:ip:port>`)}" to add more servers.`
    )
  );
}

function formatServerEntry(s: {
  backend_name: string;
  backend_ip: string;
  backend_port: number;
}): string {
  return `${s.backend_name} (${s.backend_ip}:${s.backend_port})`;
}

function formatServerList(
  servers: { backend_name: string; backend_ip: string; backend_port: number }[]
): string {
  if (servers.length === 0) return '--';
  return servers.map(formatServerEntry).join('\n');
}

function formatLoadBalancerPlans(
  items: LoadBalancerPlansCommandResult['items']
): string {
  const basePlansSection = `Base Plans\n${formatLoadBalancerBasePlansTable(items)}\n`;
  const hourlyHint =
    'To create a load balancer (hourly billing):\n' +
    `  ${formatMyAccountCommand('lb create')} --name <name> --plan <Plan> --billing-type hourly \\\n` +
    '    --frontend-protocol <protocol> --port <port> \\\n' +
    '    --backend-group-name <group> --backend-group-server <name:ip:port>';
  const committedSection = formatLoadBalancerCommittedPlansSection(items);
  const committedHint =
    'To create a load balancer (committed billing):\n' +
    `  ${formatMyAccountCommand('lb create')} --name <name> --plan <Plan> --billing-type committed \\\n` +
    '    --committed-plan-id <Plan ID> --post-commit-behavior auto-renew \\\n' +
    '    --frontend-protocol <protocol> --port <port> \\\n' +
    '    --backend-group-name <group> --backend-group-server <name:ip:port>';

  return `${basePlansSection}\n${hourlyHint}\n\n${committedSection}\n${committedHint}`;
}

function formatLoadBalancerBasePlansTable(
  items: LoadBalancerPlansCommandResult['items']
): string {
  const table = buildTable({
    head: ['Plan', 'vCPU', 'RAM (GB)', 'Disk (GB)', 'Price/Hour', 'Price/Month']
  });

  for (const item of items) {
    table.push([
      item.name,
      formatPlanValue(item.vcpu),
      formatPlanValue(item.ram),
      formatPlanValue(item.disk),
      formatPlanValue(item.hourly),
      formatPlanValue(item.price)
    ]);
  }

  return table.toString();
}

function formatLoadBalancerCommittedPlansSection(
  items: LoadBalancerPlansCommandResult['items']
): string {
  const committedPlans = items.flatMap((item) =>
    (item.committed_sku ?? []).map((plan) => ({
      basePlanName: item.name,
      plan
    }))
  );

  if (committedPlans.length === 0) {
    return 'Committed Options\nNo committed plans found.\n';
  }

  const table = buildTable({
    head: ['Base Plan', 'Plan ID', 'Name', 'Term (Days)', 'Total Price']
  });

  for (const item of committedPlans) {
    table.push([
      item.basePlanName,
      String(item.plan.committed_sku_id),
      item.plan.committed_sku_name,
      formatCommittedPlanDays(item.plan),
      formatPlanValue(item.plan.committed_sku_price)
    ]);
  }

  return `Committed Options\n${table.toString()}\n`;
}

function formatCommittedPlanDays(plan: LoadBalancerCommittedPlan): string {
  return plan.committed_days === undefined ? '--' : String(plan.committed_days);
}

function formatPlanValue(value: number | undefined): string {
  return value === undefined || value < 0 ? '--' : String(value);
}

function formatFieldTable(rows: Array<[string, string]>): string {
  const table = buildTable({ head: ['Field', 'Value'] });

  for (const [field, value] of rows) {
    table.push([field, value]);
  }

  return table.toString();
}

// --json uses the flag's spelling (auto-renew, hourly), like node, volume
// and vpc, not the API's (auto_renew, hourly_billing).
function toCliPostCommitBehavior(
  status: LoadBalancerCommittedStatus | null
): 'auto-renew' | 'hourly' | null {
  if (status === null) {
    return null;
  }

  return status === 'hourly_billing' ? 'hourly' : 'auto-renew';
}
