import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeIdList,
  normalizeListFilter,
  normalizePositiveId
} from '../../core/normalize.js';
import { readTextInput } from '../../core/text-input.js';
import {
  parseWaitTimeout,
  waitForStatus,
  type WaitForStatusResult
} from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  toTirStatus,
  waitForDeleted
} from '../api.js';
import { getAutoscaleGroupPoolRef } from '../autoscale-group/index.js';
import { getEndpointRef } from '../endpoint/index.js';
import { listTirPlans, type TirPlanItem } from '../plan/index.js';
import { getVmRef, listVmRefs } from '../vm/index.js';
import type { TirLoadBalancerClient } from './client.js';
import {
  cmd,
  explainError,
  lbError,
  notSupportedMessage,
  publicText,
  usageError,
  withDoneIds,
  type ErrorContext
} from './errors.js';
import {
  hasBeenReady,
  inboundPorts,
  isLegacyOrL4,
  NO_REFS,
  POST_COMMIT_TO_API,
  toAlertItem,
  toCertificateItem,
  toDomainItem,
  toGroupItem,
  toLoadBalancerItem,
  toRuleItem,
  toSecurityGroupItem,
  type TargetRefs
} from './mappers.js';
import {
  filterLogItems,
  L4_METRIC_KEYS,
  METRIC_UNITS,
  toLogItems,
  toMetricItems,
  toSeriesPoints
} from './observe.js';
import {
  algorithm,
  assertDistinctMembers,
  buildHealthCheck,
  buildMatch,
  GROUP_DEFAULTS,
  groupProtocol,
  normalizeName,
  optionalNumber,
  parseForwards,
  parseMembers,
  priority,
  requiredText,
  wholeNumber,
  type MemberFlags
} from './settings.js';
import type {
  TirLoadBalancerAlertChangeCommandResult,
  TirLoadBalancerAlertListCommandResult,
  TirLoadBalancerAlertOptions,
  TirLoadBalancerApiGroup,
  TirLoadBalancerApiItem,
  TirLoadBalancerApiRule,
  TirLoadBalancerApiTarget,
  TirLoadBalancerCertificateCreateCommandResult,
  TirLoadBalancerCertificateCreateOptions,
  TirLoadBalancerCertificateDeleteCommandResult,
  TirLoadBalancerCertificateListCommandResult,
  TirLoadBalancerContextOptions,
  TirLoadBalancerCreateCommandResult,
  TirLoadBalancerCreateOptions,
  TirLoadBalancerDeleteCommandResult,
  TirLoadBalancerDeleteOptions,
  TirLoadBalancerDomainAttachCommandResult,
  TirLoadBalancerDomainAttachOptions,
  TirLoadBalancerDomainDeleteCommandResult,
  TirLoadBalancerDomainGetCommandResult,
  TirLoadBalancerDomainGetOptions,
  TirLoadBalancerDomainItem,
  TirLoadBalancerForceOptions,
  TirLoadBalancerGetCommandResult,
  TirLoadBalancerGroupCreateCommandResult,
  TirLoadBalancerGroupDeleteCommandResult,
  TirLoadBalancerGroupGetCommandResult,
  TirLoadBalancerGroupListCommandResult,
  TirLoadBalancerGroupOptions,
  TirLoadBalancerGroupUpdateCommandResult,
  TirLoadBalancerListCommandResult,
  TirLoadBalancerListOptions,
  TirLoadBalancerLogListCommandResult,
  TirLoadBalancerLogOptions,
  TirLoadBalancerMetricGetCommandResult,
  TirLoadBalancerMetricListCommandResult,
  TirLoadBalancerMetricOptions,
  TirLoadBalancerPlanListCommandResult,
  TirLoadBalancerRuleCreateCommandResult,
  TirLoadBalancerRuleDeleteCommandResult,
  TirLoadBalancerRuleGetCommandResult,
  TirLoadBalancerRuleListCommandResult,
  TirLoadBalancerRuleOptions,
  TirLoadBalancerRuleUpdateCommandResult,
  TirLoadBalancerRuntime,
  TirLoadBalancerSecurityGroupChangeCommandResult,
  TirLoadBalancerSecurityGroupListCommandResult,
  TirLoadBalancerSecurityGroupOptions,
  TirLoadBalancerUpdateCommandResult,
  TirLoadBalancerUpdateOptions,
  TirLoadBalancerUpgradeCommandResult,
  TirLoadBalancerUpgradeOptions
} from './types.js';

export const LOAD_BALANCER_CREATE_WAIT_TIMEOUT = '15m';
export const LOAD_BALANCER_DELETE_WAIT_TIMEOUT = '10m';
export const LOAD_BALANCER_DOMAIN_WAIT_TIMEOUT = '10m';

const STATE_INTERVAL_MS = 5_000;
const DNS_INTERVAL_MS = 30_000;
const ISSUING_INTERVAL_MS = 10_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const MAX_SECURITY_GROUPS = 5;
const MAX_KEY_LINES = 500;
const NOUN = 'Load balancer';
const LIST_STATUSES = [
  'initializing',
  'running',
  'stopped',
  'failed',
  'done',
  'deleting',
  'updating',
  'active',
  'error'
];
const ACME_LOCATION = 'Chennai';
const DOMAIN_PATTERN =
  /^(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,63}$/;
const PLATFORM_DOMAIN = /(?:^|\.)e2enetworks\.net$/;
const PEM_KEY_END = /-----END [A-Z0-9 ]*KEY-----/;

interface Context {
  client: TirLoadBalancerClient;
  credentials: ResolvedTirCredentials;
}

interface Balancer extends Context {
  id: number;
  raw: TirLoadBalancerApiItem;
}

// A backend group member, resolved to what the API addresses it by.
interface ResolvedMember {
  name: string;
  port: number | undefined;
  resource_ref: string;
  weight: number;
}

export class TirLoadBalancerService {
  constructor(private readonly runtime: TirLoadBalancerRuntime) {}

  // --- lifecycle -----------------------------------------------------------

  async list(
    options: TirLoadBalancerListOptions
  ): Promise<TirLoadBalancerListCommandResult> {
    const statuses =
      options.status === undefined
        ? undefined
        : normalizeListFilter(options.status).map(listStatus);
    // Commander has checked --sort and --order against their choices.
    const sort = options.sort as 'created-at' | 'name' | 'status' | undefined;
    const descending = options.order === 'desc';
    const name = options.name?.trim().toLowerCase() ?? '';
    const context = await this.context(options);
    // The API ignores name and status filters, so both are applied here.
    const rows = await read(
      () => context.client.listLoadBalancers(),
      errorContext(context)
    );
    const items = rows
      .map((row) => toLoadBalancerItem(row, { detail: false }))
      .filter(
        (item) =>
          (name === '' || item.name.toLowerCase().includes(name)) &&
          (statuses === undefined || statuses.includes(item.status))
      );
    if (sort !== undefined) {
      items.sort((a, b) => {
        const left =
          sort === 'created-at' ? (a.created_at ?? '') : a[sort].toLowerCase();
        const right =
          sort === 'created-at' ? (b.created_at ?? '') : b[sort].toLowerCase();
        const order = left < right ? -1 : left > right ? 1 : 0;
        return descending ? -order : order;
      });
    }
    return { action: 'list', items };
  }

  async get(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerGetCommandResult> {
    const balancer = await this.balancer(loadBalancerId, options);
    return {
      action: 'get',
      item: toLoadBalancerItem(balancer.raw, {
        detail: true,
        refs: await this.targetRefs(balancer, balancer.raw.target_groups ?? [])
      })
    };
  }

  async planList(
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerPlanListCommandResult> {
    const credentials = await this.credentials(options);
    return { action: 'plan-list', items: await this.plans(credentials) };
  }

  // eslint-disable-next-line eslint/complexity
  async create(
    options: TirLoadBalancerCreateOptions
  ): Promise<TirLoadBalancerCreateCommandResult> {
    const name = normalizeName(options.name);
    const planId = normalizePositiveId(options.planId, 'Plan ID', '--plan-id');
    const committed = options.billingType === 'committed';
    const committedPlanId =
      options.committedPlanId === undefined
        ? undefined
        : normalizePositiveId(
            options.committedPlanId,
            'Committed plan ID',
            '--committed-plan-id'
          );
    if (committed && committedPlanId === undefined) {
      throw usageError(
        'A committed load balancer needs --committed-plan-id.',
        `Pass a committed price id of the same plan from ${cmd('plan list --json')}.`
      );
    }
    if (!committed && committedPlanId !== undefined) {
      throw usageError(
        '--committed-plan-id needs --billing-type committed.',
        'Pass --billing-type committed, or leave --committed-plan-id out.'
      );
    }
    if (!committed && options.postCommitBehavior !== undefined) {
      throw usageError(
        '--post-commit-behavior needs --billing-type committed.',
        'Pass --billing-type committed, or leave --post-commit-behavior out.'
      );
    }
    const postCommit = options.postCommitBehavior ?? 'auto-renew';
    const protocols = frontendProtocols(options.protocol);
    const both = protocols.length === 2;
    if (options.redirectHttp !== undefined && !both) {
      throw usageError(
        'The HTTP redirect needs both protocols.',
        'Pass --protocol http --protocol https with --redirect-http or --no-redirect-http.'
      );
    }
    const timeouts = {
      client_timeout: wholeNumber(options.clientTimeout, '--client-timeout', 1),
      connection_timeout: wholeNumber(
        options.connectionTimeout,
        '--connection-timeout',
        1
      ),
      http_keep_alive_timeout: wholeNumber(
        options.keepAliveTimeout,
        '--keep-alive-timeout',
        1
      ),
      server_timeout: wholeNumber(options.serverTimeout, '--server-timeout', 1)
    };
    const securityGroupId =
      options.securityGroupId === undefined
        ? undefined
        : normalizePositiveId(
            options.securityGroupId,
            'Security group ID',
            '--security-group-id'
          );
    const timeoutMs = readTimeout(options, LOAD_BALANCER_CREATE_WAIT_TIMEOUT);
    const instances = options.ha === false ? 1 : 2;

    const context = await this.context(options);
    const plan = findHourlyPlan(
      await this.plans(context.credentials),
      planId,
      context.credentials,
      true
    );
    const committedRow =
      committedPlanId === undefined
        ? undefined
        : plan.committed.find((row) => row.plan_id === committedPlanId);
    if (committedPlanId !== undefined && committedRow === undefined) {
      throw lbError(
        'TIR_LOAD_BALANCER_PLAN_NOT_OFFERED',
        `Price ${committedPlanId} is not a committed price of plan ${plan.name}.`,
        `Pick a committed price of plan ${planId} from ${cmd('plan list --json')}.`,
        2
      );
    }
    const listenerPorts = protocols.map((protocol) =>
      protocol === 'HTTPS' ? 443 : 80
    );
    const warnings =
      securityGroupId === undefined
        ? []
        : await this.portWarnings(
            context.credentials,
            [securityGroupId],
            listenerPorts
          );

    const upfront =
      committedRow?.price === null || committedRow?.price === undefined
        ? null
        : committedRow.price * instances;
    if (committedRow !== undefined) {
      const amount =
        upfront === null
          ? `the committed price of plan ${plan.name}`
          : `${Math.round(upfront * 100) / 100} ${plan.currency ?? ''}`.trim();
      const term =
        committedRow.days === null ? 'its term' : `${committedRow.days} days`;
      const question = `This charges ${amount} for ${term} for ${instances} instance(s) when the load balancer first starts serving, and is not refunded. Continue?`;
      if (!(await this.confirm(options.force, question))) {
        return {
          action: 'create',
          cancelled: true,
          instances,
          items: [],
          waited: false
        };
      }
    }

    const body: Record<string, unknown> = {
      algorithm: 'ROUND_ROBIN',
      backend_protocol: 'HTTP',
      frontend_protocols: protocols,
      ha: instances === 2,
      health_check: true,
      lb_type: 'L7',
      listener_port: protocols.includes('HTTPS') ? 443 : 80,
      name,
      scheme: 'internet-facing',
      sku_item_price_id: committedRow?.plan_id ?? planId,
      ...timeouts,
      ...(both ? { http_redirect: options.redirectHttp ?? true } : {}),
      ...(securityGroupId === undefined
        ? {}
        : { security_group_id: String(securityGroupId) }),
      ...(committedRow === undefined
        ? {}
        : {
            committed_instance_policy: POST_COMMIT_TO_API[postCommit],
            next_sku_item_price_id:
              postCommit === 'auto-renew'
                ? committedRow.plan_id
                : postCommit === 'hourly'
                  ? planId
                  : null
          })
    };
    let created: { id: number };
    try {
      created = await context.client.createLoadBalancer(body);
    } catch (error: unknown) {
      throw explainError(error, { ...errorContext(context), name, planId });
    }
    const id = created.id;

    const item = await afterWrite(id, async () => {
      const raw =
        timeoutMs === undefined
          ? await read(
              () => context.client.getLoadBalancer(id),
              errorContext(context, id)
            )
          : await this.waitUntilRunning({ ...context, id }, timeoutMs);
      if (securityGroupId !== undefined) {
        const attached = await read(
          () => context.client.listSecurityGroups(id),
          errorContext(context, id)
        );
        if (!attached.some((group) => group.id === securityGroupId)) {
          warnings.push(
            `The load balancer was created, but security group ${securityGroupId} may not be attached. Check ${cmd(`security-group list ${id}`)}.`
          );
        }
      }
      return toLoadBalancerItem(raw, { detail: false });
    });

    const hourly = plan.hourly?.price;
    return {
      action: 'create',
      ...(committedRow === undefined
        ? {}
        : {
            billing: {
              billing_type: 'committed' as const,
              committed_days: committedRow.days,
              committed_plan_id: committedRow.plan_id,
              currency: plan.currency,
              post_commit_behavior: postCommit,
              upfront_amount: upfront
            }
          }),
      cancelled: false,
      ...(committedRow === undefined && hourly !== null && hourly !== undefined
        ? {
            hourly_total: {
              currency: plan.currency,
              price: Math.round(hourly * instances * 100) / 100
            }
          }
        : {}),
      instances,
      items: [item],
      waited: timeoutMs !== undefined,
      ...(warnings.length === 0 ? {} : { warnings })
    };
  }

  async update(
    loadBalancerId: string,
    options: TirLoadBalancerUpdateOptions
  ): Promise<TirLoadBalancerUpdateCommandResult> {
    if (options.name === undefined) {
      throw usageError('Nothing to change.', 'Pass --name with the new name.');
    }
    const name = normalizeName(options.name);
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'renamed');
    const result = {
      action: 'update' as const,
      cancelled: false as const,
      change: 'name' as const,
      load_balancer_id: balancer.id,
      waited: false as const
    };
    if (balancer.raw.name === name) {
      return {
        ...result,
        changed: false,
        item: toLoadBalancerItem(balancer.raw, { detail: false })
      };
    }
    try {
      await balancer.client.updateLoadBalancer(balancer.id, { name });
    } catch (error: unknown) {
      throw explainError(error, {
        ...errorContext(balancer, balancer.id),
        name
      });
    }
    const item = await afterWrite(balancer.id, async () =>
      toLoadBalancerItem(await this.reread(balancer), { detail: false })
    );
    return { ...result, changed: true, item };
  }

  // eslint-disable-next-line eslint/complexity
  async upgrade(
    loadBalancerId: string,
    options: TirLoadBalancerUpgradeOptions
  ): Promise<TirLoadBalancerUpgradeCommandResult> {
    if (options.planId === undefined && options.ha === undefined) {
      throw usageError(
        'Nothing to change.',
        'Pass --plan-id, or --ha / --no-ha.'
      );
    }
    const planId =
      options.planId === undefined
        ? undefined
        : normalizePositiveId(options.planId, 'Plan ID', '--plan-id');
    const balancer = await this.balancer(loadBalancerId, options);
    const { id, raw } = balancer;
    assertWritable(balancer);
    if (toTirStatus(raw.status) !== 'running') {
      throw lbError(
        'TIR_NOT_RUNNING',
        `Load balancer ${id} is ${toTirStatus(raw.status)}; it must be running to change its plan.`,
        `Check it with ${cmd(`get ${id}`)}.`
      );
    }
    if ((raw.plan_type ?? '').toLowerCase() === 'committed') {
      const end = raw.committed_info?.end_date ?? 'the end of its term';
      throw lbError(
        'TIR_LOAD_BALANCER_COMMITTED',
        `The plan of load balancer ${id} is fixed until ${end}.`,
        'Change it after the committed term ends.'
      );
    }
    const currentNodes = raw.node_count ?? 1;
    const nodes = options.ha === undefined ? currentNodes : options.ha ? 2 : 1;
    const plans = await this.plans(balancer.credentials);
    const target =
      planId === undefined || planId === raw.sku_item_price_id
        ? plans.find((plan) => plan.hourly?.plan_id === raw.sku_item_price_id)
        : findHourlyPlan(plans, planId, balancer.credentials, false);
    const planChanges =
      planId !== undefined && planId !== raw.sku_item_price_id;
    const nodesChange = nodes !== currentNodes;
    const result = {
      action: 'upgrade' as const,
      load_balancer_id: id,
      waited: false as const
    };
    if (!planChanges && !nodesChange) {
      return {
        ...result,
        cancelled: false,
        changed: false,
        item: toLoadBalancerItem(raw, { detail: false }),
        warnings: ['Plan and instance count are unchanged.']
      };
    }
    const rate =
      target?.hourly?.price === null || target?.hourly?.price === undefined
        ? `the hourly rate of plan ${target?.name ?? raw.plan ?? planId ?? ''}`.trimEnd()
        : `${target.hourly.price} ${target.currency ?? ''}`.trimEnd();
    if (nodesChange) {
      const capacity =
        target === undefined
          ? (raw.plan ?? 'the current plan')
          : `${target.name}${target.lb_capacity?.requests === undefined ? '' : ` (${target.lb_capacity.requests} requests/sec)`}`;
      const question = `Change load balancer ${id} to ${nodes} instance(s) on ${capacity}? It is billed at ${rate} per instance per hour from now; the time so far is billed at the old rate, and traffic moves as instances change. Continue?`;
      if (!(await this.confirm(options.force, question))) {
        return {
          ...result,
          cancelled: true,
          changed: false,
          item: toLoadBalancerItem(raw, { detail: false })
        };
      }
    }
    const body: Record<string, unknown> = {
      ...(planChanges ? { sku_item_price_id: planId } : {}),
      ...(nodesChange ? { ha: nodes === 2 } : {})
    };
    let updated: TirLoadBalancerApiItem;
    try {
      updated = await balancer.client.resizeLoadBalancer(id, body);
    } catch (error: unknown) {
      throw explainError(error, {
        ...errorContext(balancer, id),
        ...(planId === undefined ? {} : { planId })
      });
    }
    return {
      ...result,
      cancelled: false,
      changed: true,
      item: toLoadBalancerItem(updated, { detail: false }),
      ...(planChanges && !nodesChange
        ? {
            warnings: [
              `Load balancer ${id} is now billed at ${rate} per instance per hour from now; the time so far is billed at the old rate.`
            ]
          }
        : {})
    };
  }

  async delete(
    loadBalancerId: string,
    options: TirLoadBalancerDeleteOptions
  ): Promise<TirLoadBalancerDeleteCommandResult> {
    const timeoutMs = readTimeout(options, LOAD_BALANCER_DELETE_WAIT_TIMEOUT);
    const balancer = await this.balancer(loadBalancerId, options);
    const { id, raw } = balancer;
    const status = toTirStatus(raw.status);
    const question = [
      `Delete load balancer ${id} (${raw.name}) with its listeners, backend groups and routing rules? This cannot be undone and it keeps billing until deletion finishes.`,
      ...((raw.plan_type ?? '').toLowerCase() === 'committed'
        ? ['The remaining committed term is not refunded.']
        : []),
      ...(status === 'initializing'
        ? [
            `It is still starting; if it reaches running before deletion finishes, check ${cmd(`get ${id}`)} and your usage.`
          ]
        : [])
    ].join(' ');
    const result = { action: 'delete' as const, load_balancer_id: id };
    if (!(await this.confirm(options.force, question))) {
      return { ...result, cancelled: true, waited: false };
    }
    try {
      await balancer.client.deleteLoadBalancer(id);
    } catch (error: unknown) {
      throw explainError(error, errorContext(balancer, id));
    }
    if (timeoutMs === undefined) {
      return { ...result, cancelled: false, waited: false };
    }
    await afterWrite(id, () =>
      waitForDeleted({
        // The status does not change while it is torn down.
        describe: (value: TirLoadBalancerApiItem) =>
          `deleting (shows ${toTirStatus(value.status)} until deletion finishes)`,
        label: `${NOUN} ${id}`,
        poll: { intervalMs: this.interval(STATE_INTERVAL_MS), timeoutMs },
        progress: (line) => {
          this.runtime.stderr.write(line);
        },
        read: () => balancer.client.getLoadBalancer(id),
        timeout: {
          message: `Load balancer ${id} is still being deleted, and it keeps billing until deletion finishes.`,
          suggestion: `Check ${cmd(`get ${id}`)} in a few minutes.`
        }
      })
    );
    return { ...result, cancelled: false, waited: true };
  }

  // --- backend groups --------------------------------------------------------

  async groupList(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerGroupListCommandResult> {
    const context = await this.context(options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const rows = await read(
      () => context.client.listGroups(id),
      errorContext(context, id)
    );
    const refs = await this.targetRefs(context, rows);
    return {
      action: 'backend-group-list',
      items: rows.map((row) => toGroupItem(row, refs)),
      load_balancer_id: id
    };
  }

  async groupGet(
    loadBalancerId: string,
    groupId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerGroupGetCommandResult> {
    const context = await this.context(options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const gid = normalizeGroupId(groupId);
    const row = await read(() => context.client.getGroup(id, gid), {
      ...errorContext(context, id),
      childId: gid
    });
    return {
      action: 'backend-group-get',
      item: toGroupItem(row, await this.targetRefs(context, [row])),
      load_balancer_id: id
    };
  }

  async groupCreate(
    loadBalancerId: string,
    options: TirLoadBalancerGroupOptions
  ): Promise<TirLoadBalancerGroupCreateCommandResult> {
    const name = requiredText(options.name, '--name');
    const protocol = groupProtocol(options.protocol) ?? 'HTTP';
    const port =
      optionalNumber(options.port, '--port', 1, 65535) ?? GROUP_DEFAULTS.port;
    const members = parseMembers(options);
    if (members === undefined) {
      throw usageError(
        'A backend group needs at least one backend; with none it answers 503.',
        'Pass --vm-id, --endpoint-id or --autoscale-group-id.'
      );
    }
    assertDistinctMembers(members, port);
    const body: Record<string, unknown> = {
      algorithm: algorithm(options.algorithm) ?? 'ROUND_ROBIN',
      health_check_config: buildHealthCheck(options, protocol, undefined),
      name,
      port,
      protocol,
      request_timeout_seconds:
        optionalNumber(options.requestTimeout, '--request-timeout', 1) ??
        GROUP_DEFAULTS.requestTimeout,
      retry_attempts:
        optionalNumber(options.retryAttempts, '--retry-attempts', 0) ??
        GROUP_DEFAULTS.retryAttempts
    };
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    // A new balancer takes groups while it starts; only a first launch that
    // failed is refused.
    if (
      toTirStatus(balancer.raw.status) === 'failed' &&
      !hasBeenReady(balancer.raw)
    ) {
      throw lbError(
        'TIR_NOT_RUNNING',
        `Load balancer ${balancer.id} failed to start, so it cannot take backend groups.`,
        `Delete it and create a new one: ${cmd(`delete ${balancer.id}`)}.`
      );
    }
    body.backend_type = members.kind;
    body.targets = toTargets(await this.resolveMembers(balancer, members));
    let created: TirLoadBalancerApiGroup;
    try {
      created = await balancer.client.createGroup(balancer.id, body);
    } catch (error: unknown) {
      throw explainError(error, {
        ...errorContext(balancer, balancer.id),
        kind: 'backend group',
        name
      });
    }
    const item = await afterWrite(created.id, async () =>
      toGroupItem(created, await this.targetRefs(balancer, [created]))
    );
    return {
      action: 'backend-group-create',
      items: [item],
      load_balancer_id: balancer.id,
      waited: false
    };
  }

  // eslint-disable-next-line eslint/complexity
  async groupUpdate(
    loadBalancerId: string,
    groupId: string,
    options: TirLoadBalancerGroupOptions
  ): Promise<TirLoadBalancerGroupUpdateCommandResult> {
    const gid = normalizeGroupId(groupId);
    const name =
      options.name === undefined
        ? undefined
        : requiredText(options.name, '--name');
    const protocol = groupProtocol(options.protocol);
    const port = optionalNumber(options.port, '--port', 1, 65535);
    const members = parseMembers(options);
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const current = await read(
      () => balancer.client.getGroup(balancer.id, gid),
      {
        ...errorContext(balancer, balancer.id),
        childId: gid
      }
    );
    const currentProtocol = (current.protocol ?? 'HTTP').toUpperCase();
    const body: Record<string, unknown> = {};
    if (name !== undefined && name !== current.name) {
      body.name = name;
    }
    if (protocol !== undefined && protocol !== currentProtocol) {
      body.protocol = protocol;
    }
    if (port !== undefined && port !== current.port) {
      body.port = port;
    }
    const api = algorithm(options.algorithm);
    if (api !== undefined && api !== (current.algorithm ?? '').toUpperCase()) {
      body.algorithm = api;
    }
    const requestTimeout = optionalNumber(
      options.requestTimeout,
      '--request-timeout',
      1
    );
    if (
      requestTimeout !== undefined &&
      requestTimeout !== current.request_timeout_seconds
    ) {
      body.request_timeout_seconds = requestTimeout;
    }
    const retries = optionalNumber(
      options.retryAttempts,
      '--retry-attempts',
      0
    );
    if (retries !== undefined && retries !== current.retry_attempts) {
      body.retry_attempts = retries;
    }
    // The health check is replaced whole: every flag left out keeps its
    // current value. A protocol change re-checks the probe it allows.
    const healthGiven = [
      options.healthCheckProtocol,
      options.healthCheckPath,
      options.healthCheckStatusCodes,
      options.healthCheckInterval,
      options.healthCheckTimeout,
      options.healthyThreshold,
      options.unhealthyThreshold
    ].some((value) => value !== undefined);
    if (healthGiven || body.protocol !== undefined) {
      const health = buildHealthCheck(
        options,
        protocol ?? currentProtocol,
        current.health_check_config
      );
      if (
        JSON.stringify(sortKeys(health)) !==
        JSON.stringify(sortKeys(current.health_check_config ?? {}))
      ) {
        body.health_check_config = health;
      }
    }
    const currentTargets = current.targets ?? [];
    if (members !== undefined) {
      const type = current.backend_type ?? null;
      if (currentTargets.length > 0 && type !== members.kind) {
        throw usageError(
          `Backend group ${gid} holds ${kindWord(type)} backends; it cannot take ${kindWord(members.kind)} ones.`,
          `Pass ${memberFlagFor(type)}, or create another backend group.`
        );
      }
      assertDistinctMembers(
        members,
        port ?? current.port ?? GROUP_DEFAULTS.port
      );
      body.backend_type = members.kind;
      body.targets = toTargets(await this.resolveMembers(balancer, members));
    } else if (body.port !== undefined && currentTargets.length > 0) {
      // A member stores the port it was saved with, so members that used the
      // group port move with it; explicit overrides stay.
      body.targets = currentTargets.map((target) =>
        resendTarget(target, current.port ?? null, port ?? null)
      );
    }
    const result = {
      action: 'backend-group-update' as const,
      backend_group_id: gid,
      load_balancer_id: balancer.id,
      waited: false as const
    };
    if (Object.keys(body).length === 0) {
      return {
        ...result,
        changed: false,
        item: toGroupItem(current, await this.targetRefs(balancer, [current]))
      };
    }
    let updated: TirLoadBalancerApiGroup;
    try {
      updated = await balancer.client.updateGroup(balancer.id, gid, body);
    } catch (error: unknown) {
      throw explainError(error, {
        ...errorContext(balancer, balancer.id),
        childId: gid,
        kind: 'backend group',
        ...(name === undefined ? {} : { name })
      });
    }
    const item = await afterWrite(gid, async () =>
      toGroupItem(updated, await this.targetRefs(balancer, [updated]))
    );
    return { ...result, changed: true, item };
  }

  async groupDelete(
    loadBalancerId: string,
    groupId: string,
    options: TirLoadBalancerForceOptions
  ): Promise<TirLoadBalancerGroupDeleteCommandResult> {
    const gid = normalizeGroupId(groupId);
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const group = await read(() => balancer.client.getGroup(balancer.id, gid), {
      ...errorContext(balancer, balancer.id),
      childId: gid
    });
    const user = (balancer.raw.rules ?? []).find((rule) =>
      (rule.groups ?? []).some((forward) => forward.target_group_id === gid)
    );
    if (user !== undefined) {
      throw lbError(
        'TIR_LOAD_BALANCER_IN_USE',
        `Backend group ${gid} is used by rule ${user.name}. Update or delete that rule first.`,
        `Run ${cmd(`rule list ${balancer.id}`)}.`
      );
    }
    const result = {
      action: 'backend-group-delete' as const,
      backend_group_id: gid,
      load_balancer_id: balancer.id,
      waited: false as const
    };
    if (
      !(await this.confirm(
        options.force,
        `Delete backend group ${group.name} and its ${(group.targets ?? []).length} backends from load balancer ${balancer.id}? Continue?`
      ))
    ) {
      return { ...result, cancelled: true };
    }
    try {
      await balancer.client.deleteGroup(balancer.id, gid);
    } catch (error: unknown) {
      throw explainError(error, {
        ...errorContext(balancer, balancer.id),
        childId: gid
      });
    }
    return { ...result, cancelled: false };
  }

  // --- rules -----------------------------------------------------------------

  async ruleList(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerRuleListCommandResult> {
    const context = await this.context(options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const rows = await read(
      () => context.client.listRules(id),
      errorContext(context, id)
    );
    const groups = await read(
      () => context.client.listGroups(id),
      errorContext(context, id)
    );
    return {
      action: 'rule-list',
      items: rows.map((row) => toRuleItem(row, groups)),
      load_balancer_id: id
    };
  }

  async ruleGet(
    loadBalancerId: string,
    ruleId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerRuleGetCommandResult> {
    const context = await this.context(options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const rid = normalizeRuleId(ruleId);
    const row = await read(() => context.client.getRule(id, rid), {
      ...errorContext(context, id),
      childId: rid
    });
    const groups = await read(
      () => context.client.listGroups(id),
      errorContext(context, id)
    );
    return {
      action: 'rule-get',
      item: toRuleItem(row, groups),
      load_balancer_id: id
    };
  }

  async ruleCreate(
    loadBalancerId: string,
    options: TirLoadBalancerRuleOptions
  ): Promise<TirLoadBalancerRuleCreateCommandResult> {
    const name = requiredText(options.name, '--name');
    if (options.forward === undefined || options.forward.length === 0) {
      throw usageError(
        'A rule needs at least one --forward.',
        'Pass --forward <backendGroupId>[:weight].'
      );
    }
    const forwards = parseForwards(options.forward);
    const match = buildMatch(options, {});
    const rulePriority = priority(options.priority);
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    const status = toTirStatus(balancer.raw.status);
    if (status !== 'running') {
      throw lbError(
        'TIR_NOT_RUNNING',
        `Load balancer ${balancer.id} is ${status}. Add rules once it is running.`,
        `Wait with ${cmd(`get ${balancer.id}`)}, then try again.`
      );
    }
    const groups = balancer.raw.target_groups ?? [];
    assertForwards(balancer.id, forwards, groups);
    const body = {
      route_name: name,
      rules: {
        groups: forwards,
        match,
        ...(rulePriority === undefined ? {} : { priority: rulePriority })
      }
    };
    let created: TirLoadBalancerApiRule;
    try {
      created = await balancer.client.createRule(balancer.id, body);
    } catch (error: unknown) {
      throw explainError(error, {
        ...errorContext(balancer, balancer.id),
        kind: 'rule',
        name
      });
    }
    const item = await afterWrite(created.id, () =>
      Promise.resolve(toRuleItem(created, groups))
    );
    return {
      action: 'rule-create',
      items: [item],
      load_balancer_id: balancer.id,
      waited: false
    };
  }

  // eslint-disable-next-line eslint/complexity
  async ruleUpdate(
    loadBalancerId: string,
    ruleId: string,
    options: TirLoadBalancerRuleOptions
  ): Promise<TirLoadBalancerRuleUpdateCommandResult> {
    const rid = normalizeRuleId(ruleId);
    const name =
      options.name === undefined
        ? undefined
        : requiredText(options.name, '--name');
    const forwards =
      options.forward === undefined
        ? undefined
        : parseForwards(options.forward);
    const rulePriority = priority(options.priority);
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const current = await read(
      () => balancer.client.getRule(balancer.id, rid),
      {
        ...errorContext(balancer, balancer.id),
        childId: rid
      }
    );
    const groups = balancer.raw.target_groups ?? [];
    if (forwards !== undefined) {
      assertForwards(balancer.id, forwards, groups);
    }
    // The rules object is replaced whole: start from the stored one.
    const stored = current.rules ?? {};
    const rules = {
      ...stored,
      groups: forwards ?? stored.groups ?? [],
      match: buildMatch(options, stored.match ?? {}),
      ...(rulePriority === undefined ? {} : { priority: rulePriority })
    };
    const body: Record<string, unknown> = {};
    if (name !== undefined && name !== current.route_name) {
      body.route_name = name;
    }
    if (JSON.stringify(sortKeys(rules)) !== JSON.stringify(sortKeys(stored))) {
      body.rules = rules;
    }
    const result = {
      action: 'rule-update' as const,
      load_balancer_id: balancer.id,
      rule_id: rid,
      waited: false as const
    };
    if (Object.keys(body).length === 0) {
      return { ...result, changed: false, item: toRuleItem(current, groups) };
    }
    let updated: TirLoadBalancerApiRule;
    try {
      updated = await balancer.client.updateRule(balancer.id, rid, body);
    } catch (error: unknown) {
      throw explainError(error, {
        ...errorContext(balancer, balancer.id),
        childId: rid,
        kind: 'rule',
        ...(name === undefined ? {} : { name })
      });
    }
    const item = await afterWrite(rid, () =>
      Promise.resolve(toRuleItem(updated, groups))
    );
    return { ...result, changed: true, item };
  }

  async ruleDelete(
    loadBalancerId: string,
    ruleId: string,
    options: TirLoadBalancerForceOptions
  ): Promise<TirLoadBalancerRuleDeleteCommandResult> {
    const rid = normalizeRuleId(ruleId);
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const rule = await read(() => balancer.client.getRule(balancer.id, rid), {
      ...errorContext(balancer, balancer.id),
      childId: rid
    });
    const result = {
      action: 'rule-delete' as const,
      load_balancer_id: balancer.id,
      rule_id: rid,
      waited: false as const
    };
    if (
      !(await this.confirm(
        options.force,
        `Delete rule ${rule.route_name}? Requests it matched will fall through to the remaining rules. Continue?`
      ))
    ) {
      return { ...result, cancelled: true };
    }
    try {
      await balancer.client.deleteRule(balancer.id, rid);
    } catch (error: unknown) {
      throw explainError(error, {
        ...errorContext(balancer, balancer.id),
        childId: rid
      });
    }
    return { ...result, cancelled: false };
  }

  // --- custom domain and certificates ---------------------------------------

  async domainGet(
    loadBalancerId: string,
    options: TirLoadBalancerDomainGetOptions
  ): Promise<TirLoadBalancerDomainGetCommandResult> {
    const timeoutMs = readTimeout(options, LOAD_BALANCER_DOMAIN_WAIT_TIMEOUT);
    const context = await this.context(options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const readDomain = async (): Promise<TirLoadBalancerDomainItem | null> =>
      toDomainItem(
        await read(
          () => context.client.getDomain(id),
          errorContext(context, id)
        )
      );
    const item = await readDomain();
    const result = { action: 'domain-get' as const, load_balancer_id: id };
    if (
      timeoutMs === undefined ||
      item === null ||
      item.status === 'active' ||
      item.status === 'failed'
    ) {
      return {
        ...result,
        item,
        waited:
          timeoutMs !== undefined && item !== null && isDomainDone(item, id)
      };
    }
    // Each read is what moves the domain on: it checks the DNS and asks for
    // the certificate once the CNAME points here.
    const deadline = Date.now() + timeoutMs;
    let latest: TirLoadBalancerDomainItem | null = item;
    for (const phase of ['pending_dns', 'issuing'] as const) {
      if (latest?.status !== phase) {
        continue;
      }
      const waited:
        WaitForStatusResult<TirLoadBalancerDomainItem | null> | undefined =
        await waitForStatus<TirLoadBalancerDomainItem | null>({
          describe: (value) => value?.status ?? 'removed',
          isDone: (value) => value?.status !== phase,
          isFailed: () => false,
          label: `Domain ${item.domain}`,
          poll: {
            intervalMs: this.interval(
              phase === 'pending_dns' ? DNS_INTERVAL_MS : ISSUING_INTERVAL_MS
            ),
            timeoutMs: Math.max(deadline - Date.now(), 1)
          },
          progress: (line) => {
            this.runtime.stderr.write(line);
          },
          read: readDomain
        });
      if (waited === undefined) {
        throw lbError(
          'TIR_WAIT_TIMEOUT',
          `Domain ${item.domain} on load balancer ${id} is still ${phase}.`,
          phase === 'pending_dns'
            ? `Check that ${item.domain} is a CNAME for ${item.cname_target ?? 'the load balancer address'}, then run ${cmd(`domain get ${id} --wait`)} again.`
            : `Run ${cmd(`domain get ${id} --wait`)} again in a few minutes.`
        );
      }
      latest = waited.value;
    }
    return {
      ...result,
      item: latest,
      waited: latest !== null && isDomainDone(latest, id)
    };
  }

  // eslint-disable-next-line eslint/complexity
  async domainAttach(
    loadBalancerId: string,
    options: TirLoadBalancerDomainAttachOptions
  ): Promise<TirLoadBalancerDomainAttachCommandResult> {
    const domain = normalizeDomain(options.domain);
    const certificateId =
      options.certificateId === undefined
        ? undefined
        : normalizePositiveId(
            options.certificateId,
            'Certificate ID',
            '--certificate-id'
          );
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'given a custom domain');
    const location = balancer.credentials.location ?? '';
    const mode =
      options.certMode ?? (location === ACME_LOCATION ? 'acme' : 'upload');
    if (mode === 'acme' && location !== ACME_LOCATION) {
      throw usageError(
        `A free certificate is offered in ${ACME_LOCATION} only.`,
        `Upload your own with ${cmd('certificate create')}, then pass --cert-mode upload --certificate-id <id>.`
      );
    }
    if (mode === 'upload' && certificateId === undefined) {
      throw usageError(
        '--cert-mode upload needs --certificate-id.',
        `Pass a certificate id from ${cmd('certificate list')}.`
      );
    }
    if (mode === 'acme' && certificateId !== undefined) {
      throw usageError(
        '--certificate-id is for --cert-mode upload.',
        'Leave --certificate-id out for a free certificate.'
      );
    }
    const context = errorContext(balancer, balancer.id);
    if (certificateId !== undefined) {
      const certificates = await read(
        () => balancer.client.listCertificates(),
        context
      );
      const certificate = certificates.find((row) => row.id === certificateId);
      if (certificate === undefined) {
        throw lbError(
          'TIR_NOT_FOUND',
          `Certificate ${certificateId} was not found in this project.`,
          `Run ${cmd('certificate list')}.`
        );
      }
      if (certificate.is_expired === true) {
        throw usageError(
          `Certificate ${certificateId} has expired.`,
          `Upload a current one with ${cmd('certificate create')}.`
        );
      }
      if (!covers(certificate.domains ?? [], domain)) {
        throw usageError(
          `Certificate ${certificateId} does not cover ${domain}.`,
          `Pick a certificate for ${domain} from ${cmd('certificate list')}.`
        );
      }
    }
    const existing = toDomainItem(
      await read(() => balancer.client.getDomain(balancer.id), context)
    );
    const questions: string[] = [];
    if (existing !== null && existing.domain !== domain) {
      questions.push(
        `Replace ${existing.domain} with ${domain}? Traffic to ${existing.domain} stops and any certificate issued for it is removed.`
      );
    }
    const protocols = (balancer.raw.frontend_protocols ?? []).map((value) =>
      value.toUpperCase()
    );
    if (
      mode === 'acme' &&
      protocols.length > 0 &&
      !protocols.includes('HTTP')
    ) {
      questions.push(
        'Adding a free certificate turns on HTTP (port 80) and redirects it to HTTPS, and keeps it on while this domain is attached.'
      );
    }
    const result = {
      action: 'domain-attach' as const,
      load_balancer_id: balancer.id,
      waited: false as const
    };
    if (
      questions.length > 0 &&
      !(await this.confirm(options.force, `${questions.join(' ')} Continue?`))
    ) {
      return { ...result, cancelled: true, changed: false, item: existing };
    }
    let raw: Awaited<ReturnType<TirLoadBalancerClient['setDomain']>>;
    try {
      raw = await balancer.client.setDomain(balancer.id, {
        cert_mode: mode,
        domain,
        ...(certificateId === undefined
          ? {}
          : { certificate_id: certificateId })
      });
    } catch (error: unknown) {
      const explained = explainError(error, { ...context, name: domain });
      throw explained instanceof AppError &&
        explained.code === 'TIR_WRITE_UNCERTAIN'
        ? withDoneIds(explained, [balancer.id])
        : explained;
    }
    const item = toDomainItem(raw);
    const warnings =
      item?.status === 'pending_dns'
        ? [
            `Create a CNAME from ${domain} to ${item.cname_target ?? balancer.raw.domain ?? 'the load balancer address'}, then run \`${formatTirCommand(`load-balancer domain get ${balancer.id}`)}\`; the certificate is requested when that check sees your DNS.`
          ]
        : [];
    return {
      ...result,
      cancelled: false,
      changed: true,
      item,
      ...(warnings.length === 0 ? {} : { warnings })
    };
  }

  async domainDelete(
    loadBalancerId: string,
    options: TirLoadBalancerForceOptions
  ): Promise<TirLoadBalancerDomainDeleteCommandResult> {
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const context = errorContext(balancer, balancer.id);
    const existing = toDomainItem(
      await read(() => balancer.client.getDomain(balancer.id), context)
    );
    if (existing === null) {
      throw lbError(
        'TIR_NOT_FOUND',
        `Load balancer ${balancer.id} has no custom domain.`,
        `Check ${cmd(`domain get ${balancer.id}`)}.`
      );
    }
    const result = {
      action: 'domain-delete' as const,
      load_balancer_id: balancer.id,
      waited: false as const
    };
    if (
      !(await this.confirm(
        options.force,
        `Remove custom domain ${existing.domain} from load balancer ${balancer.id}? Traffic to it stops; the balancer keeps answering on ${balancer.raw.domain ?? existing.cname_target ?? 'its own address'}. Continue?`
      ))
    ) {
      return { ...result, cancelled: true };
    }
    try {
      await balancer.client.deleteDomain(balancer.id);
    } catch (error: unknown) {
      throw explainError(error, context);
    }
    return { ...result, cancelled: false };
  }

  async certificateList(
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerCertificateListCommandResult> {
    const context = await this.context(options);
    const rows = await read(
      () => context.client.listCertificates(),
      errorContext(context)
    );
    return { action: 'certificate-list', items: rows.map(toCertificateItem) };
  }

  async certificateCreate(
    options: TirLoadBalancerCertificateCreateOptions
  ): Promise<TirLoadBalancerCertificateCreateCommandResult> {
    const name = requiredText(options.name, '--name');
    const chain = (await readTextInput(options.certFile, '--cert-file')).trim();
    if (chain === '') {
      throw usageError(
        'The --cert-file is empty.',
        'Pass the PEM certificate chain with --cert-file.'
      );
    }
    const key = await this.privateKey(options.privateKeyFile);
    const context = await this.context(options);
    let created: Awaited<
      ReturnType<TirLoadBalancerClient['createCertificate']>
    >;
    try {
      // The body omits source, so the upload default applies.
      created = await context.client.createCertificate({
        cert_chain: chain,
        name,
        private_key: key
      });
    } catch (error: unknown) {
      throw certificateError(
        explainError(error, {
          ...errorContext(context),
          kind: 'certificate',
          name
        })
      );
    }
    const item = await afterWrite(created.id, () =>
      Promise.resolve(toCertificateItem(created))
    );
    return { action: 'certificate-create', items: [item], waited: false };
  }

  async certificateDelete(
    certificateId: string,
    options: TirLoadBalancerForceOptions
  ): Promise<TirLoadBalancerCertificateDeleteCommandResult> {
    const id = normalizePositiveId(
      certificateId,
      'Certificate ID',
      '<certificateId>'
    );
    const context = await this.context(options);
    const certificate = (
      await read(() => context.client.listCertificates(), errorContext(context))
    ).find((row) => row.id === id);
    if (certificate === undefined) {
      throw lbError(
        'TIR_NOT_FOUND',
        `Certificate ${id} was not found in this project.`,
        `Run ${cmd('certificate list')}.`
      );
    }
    const users = certificate.in_use_by ?? [];
    if (users.length > 0) {
      throw lbError(
        'TIR_LOAD_BALANCER_CERT_IN_USE',
        `Certificate ${id} is used by load balancer ${users.join(', ')}.`,
        `Remove the custom domain that uses it first: ${cmd(`domain delete ${users[0] ?? ''}`)}.`
      );
    }
    const result = {
      action: 'certificate-delete' as const,
      certificate_id: id,
      waited: false as const
    };
    if (
      !(await this.confirm(
        options.force,
        `Delete certificate ${certificate.name}? The private key cannot be recovered. Continue?`
      ))
    ) {
      return { ...result, cancelled: true };
    }
    try {
      await context.client.deleteCertificate(id);
    } catch (error: unknown) {
      throw explainError(error, errorContext(context));
    }
    return { ...result, cancelled: false };
  }

  // --- metrics and logs ------------------------------------------------------

  async metricList(
    loadBalancerId: string,
    options: TirLoadBalancerMetricOptions
  ): Promise<TirLoadBalancerMetricListCommandResult> {
    const { interval } = options;
    const balancer = await this.readyBalancer(loadBalancerId, options);
    const summary = await read(
      () => balancer.client.getMetricSummary(balancer.id, interval),
      errorContext(balancer, balancer.id)
    );
    return {
      action: 'metric-list',
      interval,
      items: toMetricItems(summary),
      load_balancer_id: balancer.id
    };
  }

  async metricGet(
    loadBalancerId: string,
    options: TirLoadBalancerMetricOptions
  ): Promise<TirLoadBalancerMetricGetCommandResult> {
    const { interval } = options;
    // A required option, checked against the metric keys by Commander.
    const metric = options.metric ?? '';
    const balancer = await this.readyBalancer(loadBalancerId, options);
    // An HTTP metric on an L4/network load balancer has no query on the
    // server: it answers 412, which reads as a retryable upstream failure.
    if (
      isLegacyOrL4(balancer.raw) &&
      !(L4_METRIC_KEYS as readonly string[]).includes(metric)
    ) {
      throw usageError(
        `${metric} is an HTTP metric; load balancer ${balancer.id} is an L4/network load balancer.`,
        `Choose one of ${L4_METRIC_KEYS.join(', ')}.`
      );
    }
    const requestedAt = new Date();
    const series = await read(
      () => balancer.client.getMetric(balancer.id, metric, interval),
      errorContext(balancer, balancer.id)
    );
    return {
      action: 'metric-get',
      interval,
      items: [{ node: null, points: toSeriesPoints(series, requestedAt) }],
      load_balancer_id: balancer.id,
      metric,
      unit: METRIC_UNITS[metric] ?? null
    };
  }

  async logList(
    loadBalancerId: string,
    options: TirLoadBalancerLogOptions
  ): Promise<TirLoadBalancerLogListCommandResult> {
    if (options.lines !== undefined && options.seconds !== undefined) {
      throw usageError(
        'Pass --lines or --seconds, not both.',
        'Pass --lines 200, or --seconds 300.'
      );
    }
    const query =
      options.seconds === undefined
        ? {
            last_n_lines: String(
              optionalNumber(options.lines, '--lines', 1) ?? 1000
            )
          }
        : {
            last_n_seconds: String(wholeNumber(options.seconds, '--seconds', 1))
          };
    const balancer = await this.readyBalancer(loadBalancerId, options);
    const payload = await read(
      () => balancer.client.getLogs(balancer.id, query),
      errorContext(balancer, balancer.id)
    );
    return {
      action: 'log-list',
      items: filterLogItems(toLogItems(payload), options.filter),
      load_balancer_id: balancer.id
    };
  }

  // --- security groups -------------------------------------------------------

  async securityGroupList(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerSecurityGroupListCommandResult> {
    const context = await this.context(options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const rows = await read(
      () => context.client.listSecurityGroups(id),
      errorContext(context, id)
    );
    return {
      action: 'security-group-list',
      items: rows.map(toSecurityGroupItem),
      load_balancer_id: id
    };
  }

  async securityGroupAttach(
    loadBalancerId: string,
    options: TirLoadBalancerSecurityGroupOptions
  ): Promise<TirLoadBalancerSecurityGroupChangeCommandResult> {
    const ids = normalizeIdList(
      options.securityGroupId,
      'Security group ID',
      '--security-group-id'
    );
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'given security groups');
    const context = errorContext(balancer, balancer.id);
    const attached = await read(
      () => balancer.client.listSecurityGroups(balancer.id),
      context
    );
    const toAttach = ids.filter(
      (sg) => !attached.some((group) => group.id === sg)
    );
    // The first group closes the open access the balancer starts with.
    const warnings =
      attached.length === 0 && toAttach.length > 0
        ? await this.portWarnings(
            balancer.credentials,
            toAttach,
            listenerPorts(balancer.raw)
          )
        : [];
    const result = {
      action: 'security-group-attach' as const,
      load_balancer_id: balancer.id,
      security_group_ids: ids,
      ...(warnings.length === 0 ? {} : { warnings })
    };
    for (let start = 0; start < toAttach.length; start += MAX_SECURITY_GROUPS) {
      const chunk = toAttach.slice(start, start + MAX_SECURITY_GROUPS);
      try {
        await balancer.client.attachSecurityGroups(balancer.id, chunk);
      } catch (error: unknown) {
        // A failed bulk attach is not rolled back: see what landed.
        const landed = await balancer.client
          .listSecurityGroups(balancer.id)
          .then((rows) =>
            toAttach.filter((sg) => rows.some((row) => row.id === sg))
          )
          .catch(() => toAttach.slice(0, start));
        throw withDoneIds(explainError(error, context), landed);
      }
    }
    return { ...result, done_ids: toAttach };
  }

  async securityGroupDetach(
    loadBalancerId: string,
    options: TirLoadBalancerSecurityGroupOptions
  ): Promise<TirLoadBalancerSecurityGroupChangeCommandResult> {
    const ids = normalizeIdList(
      options.securityGroupId,
      'Security group ID',
      '--security-group-id'
    );
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const context = errorContext(balancer, balancer.id);
    const attached = await read(
      () => balancer.client.listSecurityGroups(balancer.id),
      context
    );
    const missing = ids.find(
      (sg) => !attached.some((group) => group.id === sg)
    );
    if (missing !== undefined) {
      throw lbError(
        'TIR_NOT_FOUND',
        `Security group ${missing} is not attached to load balancer ${balancer.id}.`,
        `Run ${cmd(`security-group list ${balancer.id}`)}.`
      );
    }
    const last = attached.every((group) => ids.includes(group.id));
    const result = {
      action: 'security-group-detach' as const,
      load_balancer_id: balancer.id,
      security_group_ids: ids
    };
    const question = `Detach security group(s) ${ids.join(', ')} from load balancer ${balancer.id}?${last ? ' The load balancer will then accept traffic from anyone on its open ports.' : ''} Continue?`;
    if (!(await this.confirm(options.force, question))) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    const done: number[] = [];
    for (const sg of ids) {
      try {
        await balancer.client.detachSecurityGroup(balancer.id, sg);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, context), done);
      }
      done.push(sg);
    }
    return { ...result, cancelled: false, done_ids: done };
  }

  // --- alerts ----------------------------------------------------------------

  // The alert routes do not check the project themselves, so every alert
  // command reads the load balancer first.
  async alertList(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerAlertListCommandResult> {
    const balancer = await this.balancer(loadBalancerId, options);
    const rows = await read(
      () => balancer.client.listAlerts(balancer.id),
      errorContext(balancer, balancer.id)
    );
    return {
      action: 'alert-list',
      items: rows.map(toAlertItem),
      load_balancer_id: balancer.id
    };
  }

  async alertAttach(
    loadBalancerId: string,
    options: TirLoadBalancerAlertOptions
  ): Promise<TirLoadBalancerAlertChangeCommandResult> {
    const ids = normalizeIdList(options.alertId, 'Alert ID', '--alert-id');
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    const status = toTirStatus(balancer.raw.status);
    if (status !== 'running') {
      throw lbError(
        'TIR_NOT_RUNNING',
        `Load balancer ${balancer.id} is ${status}. Alerts can be attached once it is running.`,
        `Check it with ${cmd(`get ${balancer.id}`)}.`
      );
    }
    const context = errorContext(balancer, balancer.id);
    const attached = await read(
      () => balancer.client.listAlerts(balancer.id),
      context
    );
    const already = ids.find((alertId) =>
      attached.some((row) => row.alert?.id === alertId)
    );
    if (already !== undefined) {
      throw lbError(
        'TIR_LOAD_BALANCER_ALERT_MISMATCH',
        `Alert ${already} is already attached to load balancer ${balancer.id}.`,
        `Run ${cmd(`alert list ${balancer.id}`)}.`
      );
    }
    const done: number[] = [];
    for (const alertId of ids) {
      try {
        await balancer.client.attachAlert(balancer.id, alertId);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, context), done);
      }
      done.push(alertId);
    }
    return {
      action: 'alert-attach',
      alert_ids: ids,
      done_ids: done,
      load_balancer_id: balancer.id
    };
  }

  async alertDetach(
    loadBalancerId: string,
    options: TirLoadBalancerAlertOptions
  ): Promise<TirLoadBalancerAlertChangeCommandResult> {
    const ids = normalizeIdList(options.alertId, 'Alert ID', '--alert-id');
    const balancer = await this.balancer(loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const context = errorContext(balancer, balancer.id);
    const attachments = await read(
      () => balancer.client.listAlerts(balancer.id),
      context
    );
    // Detach takes the attachment, not the alert.
    const attachmentIds = ids.map((alertId) => {
      const attachment = attachments.find((row) => row.alert?.id === alertId);
      if (attachment === undefined) {
        throw lbError(
          'TIR_NOT_FOUND',
          `Alert ${alertId} is not attached to load balancer ${balancer.id}.`,
          `Run ${cmd(`alert list ${balancer.id}`)}.`
        );
      }
      return attachment.id;
    });
    const result = {
      action: 'alert-detach' as const,
      alert_ids: ids,
      load_balancer_id: balancer.id
    };
    if (
      !(await this.confirm(
        options.force,
        `Detach alert(s) ${ids.join(', ')} from load balancer ${balancer.id}? The alerts are kept. Continue?`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    const done: number[] = [];
    for (const [index, attachmentId] of attachmentIds.entries()) {
      try {
        await balancer.client.detachAlert(balancer.id, attachmentId);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, context), done);
      }
      done.push(ids[index] ?? attachmentId);
    }
    return { ...result, cancelled: false, done_ids: done };
  }

  // --- helpers ---------------------------------------------------------------

  private async waitUntilRunning(
    balancer: Context & { id: number },
    timeoutMs: number
  ): Promise<TirLoadBalancerApiItem> {
    const { id } = balancer;
    const result = await waitForStatus<TirLoadBalancerApiItem>({
      describe: (raw) => {
        const status = toTirStatus(raw.status);
        const stage = publicText(raw.stage_message, '');
        const percent =
          raw.stage_percent === null || raw.stage_percent === undefined
            ? ''
            : ` ${raw.stage_percent}%`;
        return stage === ''
          ? `${status}${percent}`
          : `${status}${percent} (${stage})`;
      },
      isDone: (raw) => toTirStatus(raw.status) === 'running',
      isFailed: (raw) => toTirStatus(raw.status) === 'failed',
      label: `${NOUN} ${id}`,
      poll: { intervalMs: this.interval(STATE_INTERVAL_MS), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: () => balancer.client.getLoadBalancer(id)
    });
    if (result === undefined) {
      throw lbError(
        'TIR_WAIT_TIMEOUT',
        `Load balancer ${id} is still starting. It is not billed yet; billing starts when it reaches running.`,
        `Check with ${cmd(`get ${id}`)}, or delete it if you no longer want it.`
      );
    }
    if (result.failed) {
      const reason = publicText(result.value.failure_reason, '');
      throw lbError(
        'TIR_LOAD_BALANCER_FAILED',
        `Load balancer ${id} failed to start${reason === '' ? '' : `: ${reason}`}. A failed first launch is not billed.`,
        `Delete it with ${cmd(`delete ${id}`)}, then create a new one.`
      );
    }
    return result.value;
  }

  // The warning a first security group earns: one per listener port that no
  // inbound rule of the given groups opens.
  private async portWarnings(
    credentials: ResolvedTirCredentials,
    ids: number[],
    ports: number[]
  ): Promise<string[]> {
    const client = this.runtime.createTirSecurityGroupClient(credentials);
    const open = new Set<number>();
    for (const sg of ids) {
      let group: Awaited<ReturnType<typeof client.getSecurityGroup>>;
      try {
        group = await client.getSecurityGroup(sg);
      } catch (error: unknown) {
        throw error instanceof AppError && error.httpStatus === 404
          ? lbError(
              'TIR_NOT_FOUND',
              `Security group ${sg} was not found in project ${credentials.project_id ?? ''} (${credentials.location ?? 'no location'}).`,
              `Run \`${formatTirCommand('security-group list')}\`.`
            )
          : error;
      }
      for (const port of inboundPorts(group)) {
        open.add(port);
      }
    }
    return ports
      .filter((port) => !open.has(port))
      .map(
        (port) =>
          `Security group ${ids.join(', ')} has no inbound rule for port ${port}; the load balancer may stop receiving public traffic on that port.`
      );
  }

  // Each member id, checked with the product that owns it and turned into
  // the reference the load balancer sends traffic to.
  private async resolveMembers(
    balancer: Balancer,
    members: MemberFlags
  ): Promise<ResolvedMember[]> {
    const { credentials } = balancer;
    const resolved: ResolvedMember[] = [];
    for (const member of members.members) {
      const base = { port: member.port, weight: member.weight };
      if (members.kind === 'vm') {
        const vm = await getVmRef(
          this.runtime.createTirNotebookClient(credentials),
          {
            id: member.id,
            location: credentials.location ?? '',
            projectId: credentials.project_id ?? ''
          }
        );
        if (vm.status !== 'ready' || vm.slug_name === null) {
          throw notReadyError(`VM ${member.id} is ${vm.status}`, 'ready', 'vm');
        }
        resolved.push({ ...base, name: vm.name, resource_ref: vm.slug_name });
      } else if (members.kind === 'inference') {
        let endpoint: Awaited<ReturnType<typeof getEndpointRef>>;
        try {
          endpoint = await getEndpointRef(
            this.runtime.createTirEndpointClient(credentials),
            member.id
          );
        } catch (error: unknown) {
          throw error instanceof AppError &&
            error.code === 'TIR_ENDPOINT_NOT_READY'
            ? rebuildError(error, {
                code: error.code,
                exitCode: EXIT_CODES.usage,
                suggestion: `Wait until it is ready; see \`${formatTirCommand('endpoint list')}\`.`
              })
            : error;
        }
        resolved.push({ ...base, ...endpoint });
      } else {
        const pool = await getAutoscaleGroupPoolRef(
          this.runtime.createTirAutoscaleGroupClient(credentials),
          member.id
        );
        if (pool.status !== 'running' || pool.pool_name === null) {
          throw notReadyError(
            `Auto Scaling Group ${member.id} is ${pool.status}`,
            'running',
            'autoscale-group'
          );
        }
        resolved.push({
          ...base,
          name: pool.name,
          resource_ref: pool.pool_name
        });
      }
    }
    return resolved;
  }

  // Best effort: which VM and Auto Scaling Group each target is. One list per
  // kind; a failed list or a deleted backend leaves the id null.
  private async targetRefs(
    context: Context,
    groups: TirLoadBalancerApiGroup[]
  ): Promise<TargetRefs> {
    const kinds = new Set(
      groups
        .filter((group) => (group.targets ?? []).length > 0)
        .map((group) => group.backend_type)
    );
    if (!kinds.has('vm') && !kinds.has('autoscale')) {
      return NO_REFS;
    }
    const { credentials } = context;
    const vms = kinds.has('vm')
      ? await listVmRefs(this.runtime.createTirNotebookClient(credentials))
          .then(
            (refs) =>
              new Map(
                refs
                  .filter((ref) => ref.slug_name !== null)
                  .map((ref) => [ref.slug_name ?? '', ref.id])
              )
          )
          .catch(() => new Map<string, number>())
      : new Map<string, number>();
    const autoscaleGroups = kinds.has('autoscale')
      ? await this.runtime
          .createTirAutoscaleGroupClient(credentials)
          .listGroups({})
          .then(
            (rows) =>
              new Map(
                rows
                  .filter((row) => (row.vmpool_name ?? '') !== '')
                  .map((row) => [row.vmpool_name ?? '', row.id])
              )
          )
          .catch(() => new Map<string, number>())
      : new Map<string, number>();
    return { autoscaleGroups, vms };
  }

  private async privateKey(path: string | undefined): Promise<string> {
    if (path !== undefined) {
      const key = (await readTextInput(path, '--private-key-file')).trim();
      if (key === '') {
        throw usageError(
          'The --private-key-file is empty.',
          'Pass the PEM private key with --private-key-file <path|->.'
        );
      }
      return key;
    }
    if (!this.runtime.isInteractive) {
      throw usageError(
        'A certificate needs its private key.',
        'Pass --private-key-file <path|-> (never the key on the command line).'
      );
    }
    // A PEM key spans many lines: read hidden lines until its END line.
    const lines: string[] = [];
    for (let count = 0; count < MAX_KEY_LINES; count += 1) {
      const line = await this.runtime.promptSecret(
        count === 0 ? 'Private key (PEM, ends at its END line): ' : ''
      );
      if (count === 0 && line.trim() === '') {
        throw usageError(
          'The private key cannot be empty.',
          'Paste the PEM private key, or pass --private-key-file <path|->.'
        );
      }
      lines.push(line);
      if (PEM_KEY_END.test(line)) {
        return lines.join('\n').trim();
      }
    }
    throw usageError(
      'The private key has no END line.',
      'Pass the key with --private-key-file <path|-> instead.'
    );
  }

  private async plans(
    credentials: ResolvedTirCredentials
  ): Promise<TirPlanItem[]> {
    const plans = await listTirPlans(
      this.runtime.createTirPlanClient(credentials),
      { service: 'gateway_service' },
      'load-balancer plan list'
    );
    // Web plans carry a request rate; a plan with no price row is dropped.
    return plans.filter(
      (plan) =>
        plan.lb_capacity?.requests !== undefined &&
        (plan.hourly !== null || plan.committed.length > 0)
    );
  }

  private async readyBalancer(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<Balancer> {
    const balancer = await this.balancer(loadBalancerId, options);
    assertBeenReady(balancer, 'read');
    return balancer;
  }

  private async balancer(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<Balancer> {
    const id = normalizeLoadBalancerId(loadBalancerId);
    const context = await this.context(options);
    const raw = await read(
      () => context.client.getLoadBalancer(id),
      errorContext(context, id)
    );
    return { ...context, id, raw };
  }

  private async reread(balancer: Balancer): Promise<TirLoadBalancerApiItem> {
    return await read(
      () => balancer.client.getLoadBalancer(balancer.id),
      errorContext(balancer, balancer.id)
    );
  }

  private async context(
    options: TirLoadBalancerContextOptions
  ): Promise<Context> {
    const credentials = await this.credentials(options);
    return {
      client: this.runtime.createTirLoadBalancerClient(credentials),
      credentials
    };
  }

  private async credentials(
    options: TirLoadBalancerContextOptions
  ): Promise<ResolvedTirCredentials> {
    return await resolveStoredTirCredentials(
      this.runtime.store,
      options,
      'project'
    );
  }

  private async confirm(
    force: boolean | undefined,
    question: string
  ): Promise<boolean> {
    return await confirmUnlessForced(this.runtime, force, question);
  }

  private interval(defaultMs: number): number {
    return this.runtime.pollIntervalMs ?? readTestPollIntervalMs(defaultMs);
  }
}

// ---------------------------------------------------------------------------

async function read<T>(
  call: () => Promise<T>,
  context: ErrorContext
): Promise<T> {
  try {
    return await call();
  } catch (error: unknown) {
    throw explainError(error, context);
  }
}

function errorContext(
  context: { credentials: ResolvedTirCredentials },
  id?: number
): ErrorContext {
  return {
    ...(id === undefined ? {} : { id }),
    ...(context.credentials.location === undefined
      ? {}
      : { location: context.credentials.location }),
    ...(context.credentials.project_id === undefined
      ? {}
      : { projectId: context.credentials.project_id })
  };
}

function normalizeLoadBalancerId(value: string): number {
  return normalizePositiveId(value, 'Load balancer ID', '<loadBalancerId>');
}

function normalizeGroupId(value: string): number {
  return normalizePositiveId(value, 'Backend group ID', '<backendGroupId>');
}

function normalizeRuleId(value: string): number {
  return normalizePositiveId(value, 'Rule ID', '<ruleId>');
}

// Legacy gateways and L4 rows can only be read.
function assertWritable(balancer: Balancer): void {
  if (isLegacyOrL4(balancer.raw)) {
    throw lbError(
      'TIR_LOAD_BALANCER_NOT_SUPPORTED',
      notSupportedMessage(balancer.id),
      `Check it with ${cmd(`get ${balancer.id}`)}.`,
      2
    );
  }
}

// The console shows a balancer's tabs once it has been ready.
function assertBeenReady(balancer: Balancer, verb: string): void {
  if (!hasBeenReady(balancer.raw)) {
    throw lbError(
      'TIR_NOT_RUNNING',
      `Load balancer ${balancer.id} is ${toTirStatus(balancer.raw.status)} and has not been ready yet, so it cannot be ${verb}.`,
      `Wait with ${cmd(`get ${balancer.id}`)}, then try again.`
    );
  }
}

function assertForwards(
  id: number,
  forwards: { target_group_id: number }[],
  groups: TirLoadBalancerApiGroup[]
): void {
  const protocols = new Set<string>();
  for (const forward of forwards) {
    const group = groups.find((row) => row.id === forward.target_group_id);
    if (group === undefined) {
      throw lbError(
        'TIR_NOT_FOUND',
        `Backend group ${forward.target_group_id} is not on load balancer ${id}.`,
        `Run ${cmd(`backend-group list ${id}`)}.`
      );
    }
    protocols.add((group.protocol ?? 'HTTP').toUpperCase());
  }
  if (protocols.size > 1) {
    throw lbError(
      'TIR_LOAD_BALANCER_PROTOCOL_MIX',
      `The backend groups in one rule must share a protocol; these use ${[...protocols].join(', ')}.`,
      'Forward to groups of one protocol.'
    );
  }
}

function notReadyError(
  what: string,
  wanted: string,
  product: string
): CliError {
  return lbError(
    'USAGE',
    `${what}; only a ${wanted} one can be a backend.`,
    `Pick a ${wanted} one from \`${formatTirCommand(`${product} list`)}\`.`,
    2
  );
}

function toTargets(members: ResolvedMember[]): Record<string, unknown>[] {
  return members.map((member) => ({
    name: member.name,
    ...(member.port === undefined ? {} : { port: member.port }),
    resource_ref: member.resource_ref,
    weight: member.weight
  }));
}

function resendTarget(
  target: TirLoadBalancerApiTarget,
  oldPort: number | null,
  newPort: number | null
): Record<string, unknown> {
  const port =
    target.port === null || target.port === undefined || target.port === oldPort
      ? newPort
      : target.port;
  return {
    ...(target.id === null || target.id === undefined ? {} : { id: target.id }),
    ...(target.ip_address ? { ip_address: target.ip_address } : {}),
    name: target.name ?? '',
    port,
    ...(target.resource_ref ? { resource_ref: target.resource_ref } : {}),
    weight: target.weight ?? 1
  };
}

function kindWord(kind: string | null): string {
  switch (kind) {
    case 'vm':
      return 'VM';
    case 'inference':
      return 'model endpoint';
    case 'autoscale':
      return 'Auto Scaling Group';
    default:
      return kind ?? 'other';
  }
}

function memberFlagFor(kind: string | null): string {
  switch (kind) {
    case 'inference':
      return '--endpoint-id';
    case 'autoscale':
      return '--autoscale-group-id';
    default:
      return '--vm-id';
  }
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])])
    );
  }
  return value;
}

// create names the committed price with its own flags; upgrade has none.
function findHourlyPlan(
  plans: TirPlanItem[],
  planId: number,
  credentials: ResolvedTirCredentials,
  billingFlags: boolean
): TirPlanItem {
  const plan = plans.find((row) => row.hourly?.plan_id === planId);
  if (plan !== undefined) {
    return plan;
  }
  const committed = plans.find((row) =>
    row.committed.some((price) => price.plan_id === planId)
  );
  throw lbError(
    'TIR_LOAD_BALANCER_PLAN_NOT_OFFERED',
    committed === undefined
      ? `Plan ${planId} is not a web load balancer plan in ${credentials.location ?? 'this location'}.`
      : `Plan ${planId} is a committed price; --plan-id takes the plan's hourly price id.`,
    committed === undefined
      ? `Pick a plan id from ${cmd('plan list')}.`
      : `Pass --plan-id ${committed.hourly?.plan_id ?? '<hourly id>'}${committed.hourly === null || !billingFlags ? '' : ` with --billing-type committed --committed-plan-id ${planId}`}.`,
    2
  );
}

function listenerPorts(raw: TirLoadBalancerApiItem): number[] {
  const protocols = (raw.frontend_protocols ?? []).map((value) =>
    value.toUpperCase()
  );
  // An empty list means both.
  if (protocols.length === 0) {
    return [80, 443];
  }
  return protocols.map((protocol) => (protocol === 'HTTPS' ? 443 : 80));
}

function frontendProtocols(values: string[] | undefined): string[] {
  const protocols: string[] = [];
  for (const value of values ?? ['https']) {
    const protocol = value.trim().toUpperCase();
    if (protocol !== 'HTTP' && protocol !== 'HTTPS') {
      throw usageError(
        '--protocol must be http or https.',
        'Pass --protocol https, --protocol http, or both.'
      );
    }
    if (!protocols.includes(protocol)) {
      protocols.push(protocol);
    }
  }
  return protocols;
}

function listStatus(value: string): string {
  const status = toTirStatus(value);
  if (!LIST_STATUSES.includes(status)) {
    throw usageError(
      `"${value}" is not a load balancer status.`,
      `Pass --status with ${LIST_STATUSES.join(', ')}.`
    );
  }
  return status;
}

function normalizeDomain(value: string): string {
  const domain = value.trim().toLowerCase().replace(/\.$/, '');
  if (PLATFORM_DOMAIN.test(domain)) {
    throw usageError(
      'The E2E address is already served; a custom domain is your own.',
      'Pass a domain you own, such as api.example.com.'
    );
  }
  if (!DOMAIN_PATTERN.test(domain)) {
    throw usageError(
      `"${value}" is not a domain name.`,
      'Pass a domain you own, such as api.example.com.'
    );
  }
  return domain;
}

// A certificate covers a name exactly, or through a one-level wildcard.
function covers(domains: string[], domain: string): boolean {
  return domains.some((entry) => {
    const san = entry.toLowerCase();
    if (san === domain) {
      return true;
    }
    return (
      san.startsWith('*.') &&
      domain.endsWith(san.slice(1)) &&
      domain.split('.').length === san.split('.').length
    );
  });
}

// A finished domain is active; a failed one is an error.
function isDomainDone(item: TirLoadBalancerDomainItem, id: number): boolean {
  if (item.status === 'failed') {
    throw lbError(
      'TIR_LOAD_BALANCER_DOMAIN_FAILED',
      `The certificate for ${item.domain} could not be issued${item.reason === '' ? '' : `: ${item.reason}`}`,
      `Check the CNAME, then attach the domain again with ${cmd(`domain attach ${id} --domain ${item.domain}`)}.`
    );
  }
  return item.status === 'active';
}

// A refused upload names the field, never the key; say how to fix it.
function certificateError(error: unknown): unknown {
  if (
    error instanceof AppError &&
    error.code === 'API_REQUEST_FAILED' &&
    error.httpStatus === 400
  ) {
    return rebuildError(error, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Check that --cert-file is the PEM chain (leaf first) and --private-key-file is its unencrypted key.'
    });
  }
  return error;
}

function readTimeout(
  options: { wait?: boolean; waitTimeout: string },
  fallback: string
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout || fallback)
    : undefined;
}

function readTestPollIntervalMs(fallback: number): number {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : fallback;
}
