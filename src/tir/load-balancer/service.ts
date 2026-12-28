// The load balancer itself: list, create, change and delete it, and read its
// plans, metrics and logs.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import {
  normalizeListFilter,
  normalizePositiveId
} from '../../core/normalize.js';
import { waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatHourlyRate,
  toTirStatus,
  waitForDeleted,
  withAfterTerm
} from '../api.js';
import { listTirPlans, type TirPlanItem } from '../plan/index.js';
import {
  assertBeenReady,
  assertWritable,
  confirm,
  errorContext,
  pollInterval,
  read,
  readBalancer,
  readContext,
  readCredentials,
  type Balancer,
  type Context
} from './balancer.js';
import {
  cmd,
  explainError,
  lbError,
  publicText,
  usageError
} from './errors.js';
import { targetRefs } from './group-service.js';
import { POST_COMMIT_TO_API, toLoadBalancerItem } from './mappers.js';
import {
  filterLogItems,
  METRIC_UNITS,
  toLogItems,
  toMetricItems,
  toSeriesPoints
} from './observe.js';
import { portWarnings } from './security-group-service.js';
import {
  frontendProtocols,
  listStatus,
  normalizeName,
  optionalNumber,
  readTimeout,
  wholeNumber
} from './settings.js';
import type {
  TirLoadBalancerApiItem,
  TirLoadBalancerContextOptions,
  TirLoadBalancerCreateCommandResult,
  TirLoadBalancerCreateOptions,
  TirLoadBalancerDeleteCommandResult,
  TirLoadBalancerDeleteOptions,
  TirLoadBalancerGetCommandResult,
  TirLoadBalancerListCommandResult,
  TirLoadBalancerListOptions,
  TirLoadBalancerLogListCommandResult,
  TirLoadBalancerLogOptions,
  TirLoadBalancerMetricGetCommandResult,
  TirLoadBalancerMetricListCommandResult,
  TirLoadBalancerMetricOptions,
  TirLoadBalancerPlanListCommandResult,
  TirLoadBalancerRuntime,
  TirLoadBalancerUpdateCommandResult,
  TirLoadBalancerUpdateOptions,
  TirLoadBalancerUpgradeCommandResult,
  TirLoadBalancerUpgradeOptions
} from './types.js';

export const LOAD_BALANCER_CREATE_WAIT_TIMEOUT = '15m';
export const LOAD_BALANCER_DELETE_WAIT_TIMEOUT = '10m';

const STATE_INTERVAL_MS = 5_000;
const NOUN = 'Load balancer';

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
    const context = await readContext(this.runtime, options);
    // The name and status filters are applied here.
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
    return {
      action: 'get',
      item: toLoadBalancerItem(balancer.raw, {
        detail: true,
        refs: await targetRefs(
          this.runtime,
          balancer,
          balancer.raw.target_groups ?? []
        )
      })
    };
  }

  async planList(
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerPlanListCommandResult> {
    const credentials = await readCredentials(this.runtime, options);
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

    const context = await readContext(this.runtime, options);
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
      throw usageError(
        `Price ${committedPlanId} is not a committed price of plan ${plan.name}.`,
        `Pick a committed price of plan ${planId} from ${cmd('plan list --json')}.`
      );
    }
    const listenerPorts = protocols.map((protocol) =>
      protocol === 'HTTPS' ? 443 : 80
    );
    const warnings =
      securityGroupId === undefined
        ? []
        : await portWarnings(
            this.runtime,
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
      const question = withAfterTerm(
        `This charges ${amount} for ${term} for ${instances} instance(s) when the load balancer first starts serving, and is not refunded. Continue?`,
        'load balancer',
        postCommit
      );
      if (!(await confirm(this.runtime, options.force, question))) {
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
    const rate = formatHourlyRate(
      target?.hourly?.price,
      target?.currency,
      'instance'
    );
    const question = `Change load balancer ${id} to ${nodes} instance${nodes === 1 ? '' : 's'} on ${capacityText(target, raw)}? It is billed at ${rate} from now; the time so far is billed at the old rate.${nodesChange ? ' Traffic moves as instances change.' : ''} Continue?`;
    if (!(await confirm(this.runtime, options.force, question))) {
      return {
        ...result,
        cancelled: true,
        changed: false,
        item: toLoadBalancerItem(raw, { detail: false })
      };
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
              `Load balancer ${id} is billed at ${rate} from now; the time so far is billed at the old rate.`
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
    if (
      !(await confirmByTypingUnlessForced(
        this.runtime,
        options.force,
        question,
        'load balancer name',
        raw.name
      ))
    ) {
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
        poll: {
          intervalMs: pollInterval(this.runtime, STATE_INTERVAL_MS),
          timeoutMs
        },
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
      poll: {
        intervalMs: pollInterval(this.runtime, STATE_INTERVAL_MS),
        timeoutMs
      },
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
    assertBeenReady(balancer, 'read');
    return balancer;
  }

  private async reread(balancer: Balancer): Promise<TirLoadBalancerApiItem> {
    return await read(
      () => balancer.client.getLoadBalancer(balancer.id),
      errorContext(balancer, balancer.id)
    );
  }
}

function capacityText(
  plan: TirPlanItem | undefined,
  raw: TirLoadBalancerApiItem
): string {
  if (plan === undefined) {
    return raw.plan ?? 'the current plan';
  }
  const requests = plan.lb_capacity?.requests;
  return requests === undefined
    ? plan.name
    : `${plan.name} (${requests} requests/sec)`;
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
  throw usageError(
    committed === undefined
      ? `Plan ${planId} is not a web load balancer plan in ${credentials.location ?? 'this location'}.`
      : `Plan ${planId} is a committed price; --plan-id takes the plan's hourly price id.`,
    committed === undefined
      ? `Pick a plan id from ${cmd('plan list')}.`
      : `Pass --plan-id ${committed.hourly?.plan_id ?? '<hourly id>'}${committed.hourly === null || !billingFlags ? '' : ` with --billing-type committed --committed-plan-id ${planId}`}.`
  );
}
