import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeIdList,
  normalizeListFilter,
  normalizePositiveId
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  asUpstreamFailure,
  formatAddedCost,
  formatTirCommand,
  rebuildError,
  tirWaitTimeoutError,
  waitForDeleted,
  withDoneIds
} from '../api.js';
import { listTirPlans } from '../plan/index.js';
import { findSshGroup } from '../security-group/index.js';
import { resolveSshKeys } from '../ssh-key/index.js';
import { getVpc } from '../vpc/index.js';
import {
  AUTOSCALE_GROUP_UPSTREAM_PATTERNS,
  type TirAutoscaleGroupClient
} from './client.js';
import {
  explainError,
  explainForbidden,
  groupError,
  usageError,
  type ErrorContext
} from './errors.js';
import {
  failureText,
  publicText,
  toActivityRow,
  toAlertItem,
  toAutoscaleGroupItem,
  toGroupMetrics,
  toLoadBalancerItem,
  toNode,
  toNodeMetrics,
  toSchedule,
  toSecurityGroupItem,
  toSshKeyItem,
  toTerminatedNode,
  toVpcItem
} from './mappers.js';
import {
  createSettings,
  hasUpdateFlags,
  keptScheduleBody,
  MAX_DISK_GB,
  nextScheduleName,
  normalizeCron,
  normalizeGroupId,
  parseCount,
  parseHold,
  parseInteger,
  scheduleBody,
  DEFAULT_HOLD_SECONDS,
  toApiRange,
  toApiStatuses,
  updatePlan
} from './settings.js';
import type {
  TirAutoscaleGroupActivityListCommandResult,
  TirAutoscaleGroupActivityOptions,
  TirAutoscaleGroupAlertChangeCommandResult,
  TirAutoscaleGroupAlertListCommandResult,
  TirAutoscaleGroupAlertOptions,
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupApiReplica,
  TirAutoscaleGroupApiSchedule,
  TirAutoscaleGroupApiScheduleResult,
  TirAutoscaleGroupApiTerminatedNode,
  TirAutoscaleGroupContextOptions,
  TirAutoscaleGroupCreateCommandResult,
  TirAutoscaleGroupCreateOptions,
  TirAutoscaleGroupDeleteCommandResult,
  TirAutoscaleGroupDeleteOptions,
  TirAutoscaleGroupForceOptions,
  TirAutoscaleGroupGetCommandResult,
  TirAutoscaleGroupItem,
  TirAutoscaleGroupListCommandResult,
  TirAutoscaleGroupListOptions,
  TirAutoscaleGroupLoadBalancerListCommandResult,
  TirAutoscaleGroupMetricListCommandResult,
  TirAutoscaleGroupMetricOptions,
  TirAutoscaleGroupNodeListCommandResult,
  TirAutoscaleGroupNodeListOptions,
  TirAutoscaleGroupNodeMetricListCommandResult,
  TirAutoscaleGroupNodeMetricOptions,
  TirAutoscaleGroupPlanListCommandResult,
  TirAutoscaleGroupPoolRef,
  TirAutoscaleGroupResizeCommandResult,
  TirAutoscaleGroupResizeOptions,
  TirAutoscaleGroupRuntime,
  TirAutoscaleGroupScheduleCreateCommandResult,
  TirAutoscaleGroupScheduleDeleteCommandResult,
  TirAutoscaleGroupScheduleListCommandResult,
  TirAutoscaleGroupScheduleOptions,
  TirAutoscaleGroupScheduleUpdateCommandResult,
  TirAutoscaleGroupSecurityGroupChangeCommandResult,
  TirAutoscaleGroupSecurityGroupListCommandResult,
  TirAutoscaleGroupSecurityGroupOptions,
  TirAutoscaleGroupSnapshotRef,
  TirAutoscaleGroupSshKeyChangeCommandResult,
  TirAutoscaleGroupSshKeyListCommandResult,
  TirAutoscaleGroupSshKeyOptions,
  TirAutoscaleGroupStateCommandResult,
  TirAutoscaleGroupUpdateCommandResult,
  TirAutoscaleGroupUpdateOptions,
  TirAutoscaleGroupVpcChangeCommandResult,
  TirAutoscaleGroupVpcGetCommandResult,
  TirAutoscaleGroupVpcOptions,
  TirAutoscaleGroupWaitOptions
} from './types.js';

export const AUTOSCALE_GROUP_CREATE_WAIT_TIMEOUT = '30m';
export const AUTOSCALE_GROUP_START_WAIT_TIMEOUT = '20m';
export const AUTOSCALE_GROUP_STOP_WAIT_TIMEOUT = '5m';
export const AUTOSCALE_GROUP_DELETE_WAIT_TIMEOUT = '10m';
export const AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT = '20m';

const SLOW_INTERVAL_MS = 10_000;
const FAST_INTERVAL_MS = 5_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const MAX_SECURITY_GROUPS = 5;
const MAX_ACTIVITY_LIMIT = 200;
const NOUN = 'Auto Scaling Group';
const PRODUCT = 'autoscale-group';
const EDITABLE = ['running', 'stopped', 'failed'];
const STOP_WARNING =
  'Compute billing stops; disks above the free 30 GB keep billing.';

interface Context {
  client: TirAutoscaleGroupClient;
  credentials: ResolvedTirCredentials;
}

interface GroupContext extends Context {
  id: number;
  item: TirAutoscaleGroupItem;
  raw: TirAutoscaleGroupApiItem;
}

type Goal = 'running' | 'stopped';

export class TirAutoscaleGroupService {
  constructor(private readonly runtime: TirAutoscaleGroupRuntime) {}

  async planList(
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupPlanListCommandResult> {
    const credentials = await this.credentials(options);
    return {
      action: 'plan-list',
      items: await listGroupPlans(this.runtime, credentials)
    };
  }

  async list(
    options: TirAutoscaleGroupListOptions
  ): Promise<TirAutoscaleGroupListCommandResult> {
    const statuses =
      options.status === undefined
        ? undefined
        : toApiStatuses(normalizeListFilter(options.status));
    const name =
      options.name === undefined ? undefined : options.name.trim() || undefined;
    const { client } = await this.context(options);
    // The API filters on one status; more are filtered here.
    const raw = await client.listGroups({
      ...(name === undefined ? {} : { search: name }),
      ...(statuses?.length === 1 ? { status: statuses[0] } : {})
    });
    return {
      action: 'list',
      items: raw
        .filter(
          (group) =>
            statuses === undefined ||
            statuses.length === 1 ||
            statuses.includes(group.status)
        )
        .map(toAutoscaleGroupItem)
    };
  }

  async get(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupGetCommandResult> {
    const group = await this.group(groupId, options);
    return { action: 'get', item: group.item };
  }

  async create(
    options: TirAutoscaleGroupCreateOptions
  ): Promise<TirAutoscaleGroupCreateCommandResult> {
    const {
      disk,
      planId,
      securityGroupId,
      settings,
      source,
      sshKeyIds,
      timeoutMs,
      vpcId
    } = parseCreate(options);

    const { client, credentials } = await this.context(options);
    const plans = await listGroupPlans(this.runtime, credentials);
    if (!plans.some((plan) => plan.hourly?.plan_id === planId)) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_PLAN',
        `Plan ${planId} is not an hourly CPU VM plan.`,
        `Run \`${formatTirCommand(`${PRODUCT} plan list`)}\`.`
      );
    }
    await resolveSshKeys(
      this.runtime.createTirSshKeyClient(credentials),
      sshKeyIds
    );
    const warnings: string[] = [];
    const sshGroupId =
      securityGroupId ??
      (await this.defaultSecurityGroup(credentials, warnings));
    const vpc =
      vpcId === undefined
        ? {}
        : await this.vpcFields(credentials, vpcId, settings.max);

    const body = {
      ...settings.body,
      ...source,
      ...(disk === undefined ? {} : { disk_size_gb: disk }),
      security_group_id: sshGroupId,
      sku_item_price_id: planId,
      ssh_key_ids: sshKeyIds,
      ...vpc
    };
    const name = settings.body.name as string;
    let created: TirAutoscaleGroupApiItem;
    try {
      created =
        'vm_id' in source
          ? await client.createGroupFromVm(body)
          : await client.createGroup(body);
    } catch (error: unknown) {
      throw await this.explainCreateError(client, error, name, planId, source);
    }

    const id = created.id;
    // The snapshot is taken even when a schedule fails, so both paths name it.
    const snapshotNote =
      'vm_id' in source
        ? [
            `This takes a snapshot of VM ${source.vm_id}. It stays in the project and is billed as snapshot storage until you delete it with \`${formatTirCommand('vm snapshot delete')}\`. Relaunch and clone need it.`
          ]
        : [];
    assertSchedulesSaved(id, created.scheduled_policy_results, snapshotNote);
    warnings.push(...snapshotNote);
    warnings.push(billingWarning(created));
    const item =
      timeoutMs === undefined
        ? toAutoscaleGroupItem(created)
        : await afterWrite(id, () =>
            this.waitFor(
              client,
              id,
              'running',
              timeoutMs,
              SLOW_INTERVAL_MS,
              `If it is stuck creating and never ran, retry it with \`${formatTirCommand(`${PRODUCT} relaunch ${id}`)}\`.`
            )
          );
    return {
      action: 'create',
      items: [item],
      waited: timeoutMs !== undefined,
      warnings
    };
  }

  async update(
    groupId: string,
    options: TirAutoscaleGroupUpdateOptions
  ): Promise<TirAutoscaleGroupUpdateCommandResult> {
    const id = normalizeGroupId(groupId);
    if (!hasUpdateFlags(options)) {
      throw usageError(
        'Nothing to change.',
        `Pass at least one setting; see \`${formatTirCommand(`${PRODUCT} update --help`)}\`.`
      );
    }
    const group = await this.group(String(id), options);
    assertStatus(group, EDITABLE, 'edited');
    const plan = updatePlan(group.raw, options);
    if (Object.keys(plan.body).length === 0) {
      return {
        action: 'update',
        autoscale_group_id: id,
        changed: false,
        item: group.item,
        waited: false,
        warnings: ['Nothing changed: the group already has these settings.']
      };
    }
    for (const question of plan.questions) {
      if (!(await this.confirm(options.force, question))) {
        return {
          action: 'update',
          autoscale_group_id: id,
          changed: false,
          item: group.item,
          waited: false,
          warnings: ['Update cancelled; nothing changed.']
        };
      }
    }

    let saved: TirAutoscaleGroupApiItem;
    try {
      saved = await group.client.updateGroup(id, plan.body);
    } catch (error: unknown) {
      throw explainError(error, {
        id,
        ...(typeof plan.body.name === 'string' ? { name: plan.body.name } : {})
      });
    }
    assertSchedulesSaved(id, saved.scheduled_policy_results);
    return {
      action: 'update',
      autoscale_group_id: id,
      changed: true,
      item: toAutoscaleGroupItem(saved),
      waited: false,
      ...(plan.raisesBand
        ? {
            warnings: [
              `VMs added by this band or a schedule are billed${rateText(saved)}.`
            ]
          }
        : {})
    };
  }

  async delete(
    groupId: string,
    options: TirAutoscaleGroupDeleteOptions
  ): Promise<TirAutoscaleGroupDeleteCommandResult> {
    const id = normalizeGroupId(groupId);
    const timeoutMs = readTimeout(options, AUTOSCALE_GROUP_DELETE_WAIT_TIMEOUT);
    const group = await this.group(String(id), options);
    const vms = group.item.capacity.current ?? 0;
    const question =
      vms === 0
        ? `Deleting "${group.raw.name}" removes the group and every VM in it; their disks are deleted. This cannot be undone. Continue?`
        : `Deleting "${group.raw.name}" terminates its ${vms} VM(s) and removes the group. Anything stored on their disks is deleted. This cannot be undone. Continue?`;
    if (
      !(await confirmByTypingUnlessForced(
        this.runtime,
        options.force,
        question,
        'autoscale group name',
        group.raw.name
      ))
    ) {
      return {
        action: 'delete',
        autoscale_group_id: id,
        cancelled: true,
        waited: false
      };
    }

    try {
      await group.client.deleteGroup(id);
    } catch (error: unknown) {
      throw explainError(error, { id });
    }
    const warnings = deleteWarnings(group.raw);
    if (timeoutMs !== undefined) {
      await afterWrite(id, () =>
        waitForDeleted<TirAutoscaleGroupApiItem>({
          describe: (raw) => describeStatus(toAutoscaleGroupItem(raw)),
          label: `${NOUN} ${id}`,
          poll: { intervalMs: this.interval(FAST_INTERVAL_MS), timeoutMs },
          progress: (line) => {
            this.runtime.stderr.write(line);
          },
          read: () => group.client.getGroup(id),
          timeout: {
            message: `${NOUN} ${id} is still deleting.`,
            suggestion: `Its VMs stop billing as they are removed. Check \`${formatTirCommand(`${PRODUCT} get ${id}`)}\`; run \`${formatTirCommand(`${PRODUCT} delete ${id}`)}\` again if it stays in deleting.`
          }
        })
      );
    }
    return {
      action: 'delete',
      autoscale_group_id: id,
      cancelled: false,
      waited: timeoutMs !== undefined,
      ...(warnings.length === 0 ? {} : { warnings })
    };
  }

  async start(
    groupId: string,
    options: TirAutoscaleGroupWaitOptions
  ): Promise<TirAutoscaleGroupStateCommandResult> {
    const timeoutMs = readTimeout(options, AUTOSCALE_GROUP_START_WAIT_TIMEOUT);
    const group = await this.group(groupId, options);
    if (group.item.status === 'running') {
      return unchanged(
        'start',
        group,
        `${NOUN} ${group.id} is already running.`
      );
    }
    assertStatus(group, ['stopped'], 'started');
    return await this.lifecycle(
      group,
      'start',
      () => group.client.startGroup(group.id),
      'running',
      timeoutMs,
      SLOW_INTERVAL_MS,
      [billingWarning(group.raw)]
    );
  }

  async stop(
    groupId: string,
    options: TirAutoscaleGroupWaitOptions
  ): Promise<TirAutoscaleGroupStateCommandResult> {
    const timeoutMs = readTimeout(options, AUTOSCALE_GROUP_STOP_WAIT_TIMEOUT);
    const group = await this.group(groupId, options);
    if (group.item.status === 'stopped') {
      return unchanged(
        'stop',
        group,
        `${NOUN} ${group.id} is already stopped.`
      );
    }
    assertStatus(group, ['running'], 'stopped');
    return await this.lifecycle(
      group,
      'stop',
      () => group.client.stopGroup(group.id),
      'stopped',
      timeoutMs,
      FAST_INTERVAL_MS,
      [STOP_WARNING]
    );
  }

  async relaunch(
    groupId: string,
    options: TirAutoscaleGroupWaitOptions
  ): Promise<TirAutoscaleGroupStateCommandResult> {
    const timeoutMs = readTimeout(options, AUTOSCALE_GROUP_CREATE_WAIT_TIMEOUT);
    const group = await this.group(groupId, options);
    // The platform relaunches a stuck launch that is still Creating as well as
    // a Failed one, but only while the group never ran.
    const stuckOrFailed =
      group.item.status === 'failed' || group.item.status === 'creating';
    if (
      !stuckOrFailed ||
      !group.item.can_relaunch ||
      group.item.has_ever_reached_running_state
    ) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_NOT_RELAUNCHABLE',
        `${NOUN} ${group.id} cannot be relaunched: only a stuck Creating group or a failed group that never ran can be.`,
        `Delete it with \`${formatTirCommand(`${PRODUCT} delete ${group.id}`)}\` and create it again.`
      );
    }
    return await this.lifecycle(
      group,
      'relaunch',
      () => group.client.relaunchGroup(group.id),
      'running',
      timeoutMs,
      SLOW_INTERVAL_MS,
      [billingWarning(group.raw)]
    );
  }

  async resize(
    groupId: string,
    options: TirAutoscaleGroupResizeOptions
  ): Promise<TirAutoscaleGroupResizeCommandResult> {
    const id = normalizeGroupId(groupId);
    const nodes = parseInteger(options.nodes, 'VM count', '--nodes', 1);
    const group = await this.group(String(id), options);
    assertStatus(group, ['running'], 'resized');
    const { min, max } = group.item.capacity;
    if (nodes < min || nodes > max) {
      throw usageError(
        `--nodes must be from ${min} to ${max}, the group's current band.`,
        `To go outside it, change the band with \`${formatTirCommand(`${PRODUCT} update ${id} --min-replicas <n> --max-replicas <n>`)}\`.`
      );
    }
    const current = group.item.capacity.desired ?? group.item.capacity.current;
    if (current === nodes) {
      return {
        action: 'resize',
        autoscale_group_id: id,
        changed: false,
        item: group.item,
        waited: false,
        warnings: [`${NOUN} ${id} is already at ${nodes} VMs.`]
      };
    }

    const question = holdQuestion(group.raw, nodes, current);
    if (
      question !== undefined &&
      !(await this.confirm(options.force, question))
    ) {
      return {
        action: 'resize',
        autoscale_group_id: id,
        changed: false,
        item: group.item,
        waited: false,
        warnings: ['Resize cancelled; nothing changed.']
      };
    }

    let resized: TirAutoscaleGroupApiItem;
    try {
      resized = await group.client.resizeGroup(id, nodes);
    } catch (error: unknown) {
      throw uncertainWrite(explainError(error, { id }), id);
    }
    const warnings = [
      `This holds ${nodes} VMs for a few minutes, then the group scales on its own again. To keep ${nodes}, run \`${formatTirCommand(`${PRODUCT} update ${id} --min-replicas ${nodes}`)}\`.`
    ];
    if (current === null || nodes > current) {
      warnings.push(billingWarning(resized));
    }
    return {
      action: 'resize',
      autoscale_group_id: id,
      changed: true,
      item: toAutoscaleGroupItem(resized),
      ...(resized.resize === undefined
        ? {}
        : {
            resize: {
              durable: resized.resize.durable === true,
              reverts_at: resized.resize.reverts_at ?? null,
              reverts_to_min_replicas:
                resized.resize.reverts_to_min_replicas ?? null,
              reverts_within_seconds:
                resized.resize.reverts_within_seconds ?? null
            }
          }),
      waited: false,
      warnings
    };
  }

  async nodeList(
    groupId: string,
    options: TirAutoscaleGroupNodeListOptions
  ): Promise<TirAutoscaleGroupNodeListCommandResult> {
    const id = normalizeGroupId(groupId);
    const terminated = options.terminated === true;
    const { client } = await this.context(options);
    if (terminated) {
      const rows = await read(() => client.listNodes(id, true), { id });
      return {
        action: 'node-list',
        autoscale_group_id: id,
        items: (rows as TirAutoscaleGroupApiTerminatedNode[]).map(
          toTerminatedNode
        ),
        terminated
      };
    }
    // The live roster carries no VPC IP; the group's own replica rows do, so
    // take each VM's VPC IP from there, as the console's VM table does.
    const [rows, group] = await Promise.all([
      read(() => client.listNodes(id, false), { id }),
      read(() => client.getGroup(id), { id })
    ]);
    const vpcIps = new Map(
      (group.replicas ?? []).map((replica) => [replica.name, replica.vpc_ip])
    );
    return {
      action: 'node-list',
      autoscale_group_id: id,
      items: (rows as TirAutoscaleGroupApiReplica[]).map((row) =>
        toNode({ ...row, vpc_ip: row.vpc_ip || vpcIps.get(row.name) || null })
      ),
      terminated
    };
  }

  async nodeMetricList(
    groupId: string,
    options: TirAutoscaleGroupNodeMetricOptions
  ): Promise<TirAutoscaleGroupNodeMetricListCommandResult> {
    const id = normalizeGroupId(groupId);
    const node =
      options.nodeName === undefined
        ? undefined
        : options.nodeName.trim() || undefined;
    const { client } = await this.context(options);
    const raw = await read(
      () => client.getMonitoring(id, toApiRange(options.interval), node),
      { id }
    );
    return {
      action: 'node-metric-list',
      autoscale_group_id: id,
      interval: options.interval,
      item: toNodeMetrics(raw, options.interval)
    };
  }

  async metricList(
    groupId: string,
    options: TirAutoscaleGroupMetricOptions
  ): Promise<TirAutoscaleGroupMetricListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await this.context(options);
    const raw = await read(
      () => client.getGroupMetrics(id, toApiRange(options.interval)),
      { id }
    );
    return {
      action: 'metric-list',
      autoscale_group_id: id,
      interval: options.interval,
      item: toGroupMetrics(raw, options.interval)
    };
  }

  async activityList(
    groupId: string,
    options: TirAutoscaleGroupActivityOptions
  ): Promise<TirAutoscaleGroupActivityListCommandResult> {
    const id = normalizeGroupId(groupId);
    const limit = parseInteger(
      options.limit,
      'Limit',
      '--limit',
      0,
      MAX_ACTIVITY_LIMIT
    );
    const { client } = await this.context(options);
    const page = await read(
      () => client.listActivity(id, limit === 0 ? undefined : limit),
      { id }
    );
    return {
      action: 'activity-list',
      autoscale_group_id: id,
      items: page.rows.map(toActivityRow),
      limit,
      truncated: page.next !== null
    };
  }

  async scheduleList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupScheduleListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await this.context(options);
    const rows = await read(() => client.listSchedules(id), { id });
    return {
      action: 'schedule-list',
      autoscale_group_id: id,
      items: rows.map(toSchedule)
    };
  }

  async scheduleCreate(
    groupId: string,
    options: TirAutoscaleGroupScheduleOptions
  ): Promise<TirAutoscaleGroupScheduleCreateCommandResult> {
    const id = normalizeGroupId(groupId);
    const cron = normalizeCron(options.cron ?? '', '--cron');
    const hold =
      options.hold === undefined
        ? DEFAULT_HOLD_SECONDS
        : parseHold(options.hold, '--hold');
    const group = await this.group(String(id), options);
    assertStatus(group, EDITABLE, 'edited');
    const schedules = group.raw.scheduled_policies ?? [];
    if (group.raw.scale_mode === 'elastic' && schedules.length === 0) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_SCHEDULE',
        `${NOUN} ${id} scales on usage, so it takes no schedules.`,
        `Switch it with \`${formatTirCommand(`${PRODUCT} update ${id} --scaling scheduled --schedule "<cron>|<count>[|<hold>]"`)}\`.`
      );
    }
    const max = group.item.capacity.base_max;
    const count = parseCount(options.count ?? '', '--count', max);
    const name =
      options.name === undefined
        ? nextScheduleName(schedules)
        : normalizeScheduleName(options.name, schedules, undefined);

    const results = await this.saveSchedules(group, [
      ...schedules.map((schedule) => keptScheduleBody(schedule)),
      scheduleBody({ count, cron, hold }, name, max)
    ]);
    const created = results.at(-1)?.data;
    if (created === null || created === undefined) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED',
        `${NOUN} ${id} was saved, but the new schedule did not come back.`,
        `Check with \`${formatTirCommand(`${PRODUCT} schedule list ${id}`)}\`.`
      );
    }
    return {
      action: 'schedule-create',
      autoscale_group_id: id,
      items: [toSchedule(created)],
      waited: false,
      warnings: [
        `VMs added by this band or a schedule are billed${rateText(group.raw)}.`
      ]
    };
  }

  async scheduleUpdate(
    groupId: string,
    scheduleId: string,
    options: TirAutoscaleGroupScheduleOptions
  ): Promise<TirAutoscaleGroupScheduleUpdateCommandResult> {
    const id = normalizeGroupId(groupId);
    const policyId = normalizePositiveId(
      scheduleId,
      'Schedule ID',
      '<scheduleId>'
    );
    const edit = parseScheduleEdit(options);
    const group = await this.group(String(id), options);
    assertStatus(group, EDITABLE, 'edited');
    const schedules = group.raw.scheduled_policies ?? [];
    const target = findSchedule(id, schedules, policyId);
    const edited = applyScheduleEdit(target, schedules, options, edit);
    const result = {
      action: 'schedule-update' as const,
      autoscale_group_id: id,
      schedule_id: policyId,
      waited: false as const
    };
    if (sameSchedule(edited, target)) {
      return { ...result, changed: false, item: toSchedule(target) };
    }

    const results = await this.saveSchedules(
      group,
      schedules.map((schedule) =>
        keptScheduleBody(schedule.id === policyId ? edited : schedule)
      )
    );
    const saved = results.find((row) => row.data?.id === policyId)?.data;
    return {
      ...result,
      changed: true,
      item: toSchedule(saved ?? edited),
      warnings: [
        `VMs added by this band or a schedule are billed${rateText(group.raw)}.`
      ]
    };
  }

  async scheduleDelete(
    groupId: string,
    scheduleId: string,
    options: TirAutoscaleGroupForceOptions
  ): Promise<TirAutoscaleGroupScheduleDeleteCommandResult> {
    const id = normalizeGroupId(groupId);
    const policyId = normalizePositiveId(
      scheduleId,
      'Schedule ID',
      '<scheduleId>'
    );
    const group = await this.group(String(id), options);
    assertStatus(group, EDITABLE, 'edited');
    const schedules = group.raw.scheduled_policies ?? [];
    const target = findSchedule(id, schedules, policyId);
    if (group.raw.scale_mode === 'scheduled' && schedules.length === 1) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_SCHEDULE',
        `Schedule ${policyId} is the last one, and a scheduled group needs at least one.`,
        `Add another first, or switch the group with \`${formatTirCommand(`${PRODUCT} update ${id} --scaling usage-based`)}\`.`
      );
    }
    const result = {
      action: 'schedule-delete' as const,
      autoscale_group_id: id,
      schedule_id: policyId,
      waited: false as const
    };
    if (
      !(await this.confirm(
        options.force,
        `Delete schedule ${policyId} ("${target.name ?? ''}")? It will no longer change the group's size.`
      ))
    ) {
      return { ...result, cancelled: true };
    }

    await this.saveSchedules(
      group,
      schedules
        .filter((schedule) => schedule.id !== policyId)
        .map((schedule) => keptScheduleBody(schedule))
    );
    return { ...result, cancelled: false };
  }

  async sshKeyList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupSshKeyListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await this.context(options);
    const keys = await read(() => client.getSshKeys(id), { id });
    return {
      action: 'ssh-key-list',
      autoscale_group_id: id,
      items: keys.map(toSshKeyItem)
    };
  }

  async sshKeyAttach(
    groupId: string,
    options: TirAutoscaleGroupSshKeyOptions
  ): Promise<TirAutoscaleGroupSshKeyChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = normalizeIdList(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
    const group = await this.group(String(id), options);
    assertSshStatus(group);
    const attached = new Set(group.item.ssh_key_ids);
    const toAdd = ids.filter((keyId) => !attached.has(keyId));
    const result = {
      action: 'ssh-key-attach' as const,
      autoscale_group_id: id,
      ssh_key_ids: ids
    };
    if (toAdd.length === 0) {
      return {
        ...result,
        done_ids: [],
        warnings: [`SSH keys ${ids.join(', ')} are already on ${NOUN} ${id}.`]
      };
    }
    const groups = await read(() => group.client.listSecurityGroups(id), {
      id
    });
    if (groups.length === 0) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_SSH',
        `${NOUN} ${id} has no security group, so SSH keys cannot be added.`,
        `Attach one first: \`${formatTirCommand(`${PRODUCT} security-group attach ${id} --security-group-id <id>`)}\`.`
      );
    }
    const keys = await resolveSshKeys(
      this.runtime.createTirSshKeyClient(group.credentials),
      toAdd
    );
    try {
      await group.client.updateSshKeys(id, {
        ssh_keys_to_add: keys.map((key) => key.text)
      });
    } catch (error: unknown) {
      throw withDoneIds(sshError(error, id), []);
    }
    return { ...result, done_ids: toAdd };
  }

  async sshKeyDetach(
    groupId: string,
    options: TirAutoscaleGroupSshKeyOptions
  ): Promise<TirAutoscaleGroupSshKeyChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = normalizeIdList(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
    const group = await this.group(String(id), options);
    assertSshStatus(group);
    const attached = new Set(group.item.ssh_key_ids);
    const toRemove = ids.filter((keyId) => attached.has(keyId));
    const result = {
      action: 'ssh-key-detach' as const,
      autoscale_group_id: id,
      ssh_key_ids: ids
    };
    if (toRemove.length === 0) {
      return {
        ...result,
        cancelled: false,
        done_ids: [],
        warnings: [`SSH keys ${ids.join(', ')} are not on ${NOUN} ${id}.`]
      };
    }
    const keys = await resolveSshKeys(
      this.runtime.createTirSshKeyClient(group.credentials),
      toRemove
    );
    if (
      !(await this.confirm(
        options.force,
        `Remove SSH key(s) ${toRemove.join(', ')} from "${group.raw.name}"? You may lose access.`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    try {
      await group.client.updateSshKeys(id, {
        ssh_keys_to_remove: keys.map((key) => key.text)
      });
    } catch (error: unknown) {
      throw withDoneIds(sshError(error, id), []);
    }
    return { ...result, cancelled: false, done_ids: toRemove };
  }

  async securityGroupList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupSecurityGroupListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await this.context(options);
    const rows = await read(() => client.listSecurityGroups(id), { id });
    return {
      action: 'security-group-list',
      autoscale_group_id: id,
      items: rows.map(toSecurityGroupItem)
    };
  }

  async securityGroupAttach(
    groupId: string,
    options: TirAutoscaleGroupSecurityGroupOptions
  ): Promise<TirAutoscaleGroupSecurityGroupChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = securityGroupIds(options.securityGroupId);
    const { client } = await this.context(options);
    const attached = new Set(
      (await read(() => client.listSecurityGroups(id), { id })).map(
        (group) => group.id
      )
    );
    const done: number[] = [];
    for (const securityGroupId of ids.filter((sg) => !attached.has(sg))) {
      try {
        await client.attachSecurityGroup(id, securityGroupId);
      } catch (error: unknown) {
        throw withDoneIds(
          explainError(error, { id, operation: 'security-group' }),
          done
        );
      }
      done.push(securityGroupId);
    }
    return {
      action: 'security-group-attach',
      autoscale_group_id: id,
      done_ids: done,
      security_group_ids: ids
    };
  }

  async securityGroupDetach(
    groupId: string,
    options: TirAutoscaleGroupSecurityGroupOptions
  ): Promise<TirAutoscaleGroupSecurityGroupChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = securityGroupIds(options.securityGroupId);
    const group = await this.group(String(id), options);
    const result = {
      action: 'security-group-detach' as const,
      autoscale_group_id: id,
      security_group_ids: ids
    };
    if (
      !(await this.confirm(
        options.force,
        `Detach security group(s) ${ids.join(', ')} from "${group.raw.name}"?`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    const done: number[] = [];
    for (const securityGroupId of ids) {
      try {
        await group.client.detachSecurityGroup(id, securityGroupId);
      } catch (error: unknown) {
        throw withDoneIds(
          explainError(error, { id, operation: 'security-group' }),
          done
        );
      }
      done.push(securityGroupId);
    }
    return { ...result, cancelled: false, done_ids: done };
  }

  async vpcGet(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupVpcGetCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await this.context(options);
    const raw = await read(() => client.getVpc(id), { id });
    return { action: 'vpc-get', autoscale_group_id: id, item: toVpcItem(raw) };
  }

  async vpcAttach(
    groupId: string,
    options: TirAutoscaleGroupVpcOptions
  ): Promise<TirAutoscaleGroupVpcChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
    const timeoutMs = readTimeout(options, AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT);
    const group = await this.group(String(id), options);
    const result = {
      action: 'vpc-attach' as const,
      autoscale_group_id: id,
      vpc_ids: [vpcId]
    };
    if (group.item.vpc_id === vpcId) {
      return {
        ...result,
        done_ids: [],
        vpc: toVpcItem(await read(() => group.client.getVpc(id), { id })),
        waited: false,
        warnings: [`${NOUN} ${id} is already on VPC ${vpcId}.`]
      };
    }
    assertStatus(group, ['running', 'stopped'], 'moved to another VPC');
    const fields = await this.vpcFields(
      group.credentials,
      vpcId,
      peakOf(group.raw)
    );
    const running = group.item.status === 'running';
    if (
      running &&
      !(await this.confirm(
        options.force,
        `This moves "${group.raw.name}" to VPC ${vpcId} and restarts every VM in it. Continue?`
      ))
    ) {
      return {
        ...result,
        cancelled: true,
        done_ids: [],
        vpc: null,
        waited: false
      };
    }
    await this.changeVpc(group, vpcId, 'attach', fields.subnet_id ?? null);
    return {
      ...result,
      ...(await this.afterVpcChange(group, vpcId, vpcId, running, timeoutMs)),
      cancelled: false,
      done_ids: [vpcId]
    };
  }

  async vpcDetach(
    groupId: string,
    options: TirAutoscaleGroupVpcOptions
  ): Promise<TirAutoscaleGroupVpcChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
    const timeoutMs = readTimeout(options, AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT);
    const group = await this.group(String(id), options);
    if (group.item.vpc_id !== vpcId) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_VPC',
        `${NOUN} ${id} is not on VPC ${vpcId}.`,
        `Check with \`${formatTirCommand(`${PRODUCT} vpc get ${id}`)}\`.`
      );
    }
    assertStatus(group, ['running', 'stopped'], 'moved to another VPC');
    const result = {
      action: 'vpc-detach' as const,
      autoscale_group_id: id,
      vpc_ids: [vpcId]
    };
    if (
      !(await this.confirm(
        options.force,
        `This detaches "${group.raw.name}" from VPC ${vpcId}, moves it to the project's default network and restarts every VM in it. Continue?`
      ))
    ) {
      return {
        ...result,
        cancelled: true,
        done_ids: [],
        vpc: null,
        waited: false
      };
    }
    await this.changeVpc(group, vpcId, 'detach', null);
    const running = group.item.status === 'running';
    return {
      ...result,
      ...(await this.afterVpcChange(group, vpcId, null, running, timeoutMs)),
      cancelled: false,
      done_ids: [vpcId]
    };
  }

  async alertList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupAlertListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await this.context(options);
    const rows = await read(() => client.listAlerts(id), { id });
    return {
      action: 'alert-list',
      autoscale_group_id: id,
      items: rows.map(toAlertItem)
    };
  }

  async alertAttach(
    groupId: string,
    options: TirAutoscaleGroupAlertOptions
  ): Promise<TirAutoscaleGroupAlertChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = normalizeIdList(options.alertId, 'Alert ID', '--alert-id');
    const group = await this.group(String(id), options);
    assertStatus(group, ['running'], 'given alerts');
    const attached = new Set(
      (await read(() => group.client.listAlerts(id), { id })).map(
        (row) => row.alert?.id
      )
    );
    const done: number[] = [];
    for (const alertId of ids.filter((alert) => !attached.has(alert))) {
      try {
        await group.client.attachAlert(id, alertId);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, { id }), done);
      }
      done.push(alertId);
    }
    return {
      action: 'alert-attach',
      alert_ids: ids,
      autoscale_group_id: id,
      done_ids: done
    };
  }

  async alertDetach(
    groupId: string,
    options: TirAutoscaleGroupAlertOptions
  ): Promise<TirAutoscaleGroupAlertChangeCommandResult> {
    const id = normalizeGroupId(groupId);
    const ids = normalizeIdList(options.alertId, 'Alert ID', '--alert-id');
    const group = await this.group(String(id), options);
    const attachments = await read(() => group.client.listAlerts(id), { id });
    // Detach takes the attachment, not the alert rule.
    const attachmentIds = ids.map((alertId) => {
      const attachment = attachments.find((row) => row.alert?.id === alertId);
      if (attachment === undefined) {
        throw groupError(
          'TIR_NOT_FOUND',
          `Alert ${alertId} is not attached to ${NOUN} ${id}.`,
          `Run \`${formatTirCommand(`${PRODUCT} alert list ${id}`)}\`.`
        );
      }
      return attachment.id;
    });
    const result = {
      action: 'alert-detach' as const,
      alert_ids: ids,
      autoscale_group_id: id
    };
    if (
      !(await this.confirm(
        options.force,
        `Detach alert(s) ${ids.join(', ')} from "${group.raw.name}"?`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }
    const done: number[] = [];
    for (const [index, attachmentId] of attachmentIds.entries()) {
      try {
        await group.client.detachAlert(id, attachmentId);
      } catch (error: unknown) {
        throw withDoneIds(explainError(error, { id }), done);
      }
      done.push(ids[index] ?? attachmentId);
    }
    return { ...result, cancelled: false, done_ids: done };
  }

  async loadBalancerList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupLoadBalancerListCommandResult> {
    const group = await this.group(groupId, options);
    const poolName = group.item.pool_name;
    let rows: Awaited<
      ReturnType<TirAutoscaleGroupClient['listLoadBalancers']>
    > = [];
    if (poolName !== null) {
      try {
        rows = await group.client.listLoadBalancers(poolName);
      } catch (error: unknown) {
        throw explainForbidden(
          error,
          'Your role cannot read load balancers in this project.',
          'Ask a project Owner or Admin for load balancer access; the group itself is unaffected.'
        );
      }
    }
    return {
      action: 'load-balancer-list',
      autoscale_group_id: group.id,
      items: rows.map(toLoadBalancerItem),
      pool_name: poolName
    };
  }

  // ---------------------------------------------------------------------

  private async lifecycle(
    group: GroupContext,
    action: 'relaunch' | 'start' | 'stop',
    write: () => Promise<TirAutoscaleGroupApiItem>,
    goal: Goal,
    timeoutMs: number | undefined,
    intervalMs: number,
    warnings: string[]
  ): Promise<TirAutoscaleGroupStateCommandResult> {
    let written: TirAutoscaleGroupApiItem;
    try {
      written = await write();
    } catch (error: unknown) {
      throw uncertainWrite(explainError(error, { id: group.id }), group.id);
    }
    const item =
      timeoutMs === undefined
        ? toAutoscaleGroupItem(written)
        : await afterWrite(group.id, () =>
            this.waitFor(group.client, group.id, goal, timeoutMs, intervalMs)
          );
    return {
      action,
      autoscale_group_id: group.id,
      changed: true,
      item,
      waited: timeoutMs !== undefined,
      warnings
    };
  }

  // Reads until the goal status. A failed status, or a launch rolling back
  // while it still says creating, ends the wait as a failure.
  private async waitFor(
    client: TirAutoscaleGroupClient,
    id: number,
    goal: Goal,
    timeoutMs: number,
    intervalMs: number,
    timeoutNote?: string
  ): Promise<TirAutoscaleGroupItem> {
    let snapshotShown = false;
    const result = await waitForStatus<TirAutoscaleGroupItem>({
      describe: describeStatus,
      isDone: (item) => item.status === goal,
      isFailed: (item) =>
        item.status === 'failed' ||
        (item.status === 'creating' &&
          ['compensating', 'failed'].includes(item.progress?.stage ?? '')),
      label: `${NOUN} ${id}`,
      poll: { intervalMs: this.interval(intervalMs), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: async () => {
        const item = toAutoscaleGroupItem(await client.getGroup(id));
        if (!snapshotShown && item.image.snapshot_id !== null) {
          snapshotShown = true;
          this.runtime.stderr.write(
            `${NOUN} ${id}: source snapshot ${item.image.snapshot_id}\n`
          );
        }
        return item;
      }
    });
    if (result === undefined) {
      if (goal === 'stopped') {
        throw groupError(
          'TIR_WAIT_TIMEOUT',
          `${NOUN} ${id} is still stopping.`,
          `Compute billing stopped when the stop began. Check \`${formatTirCommand(`${PRODUCT} get ${id}`)}\`.`
        );
      }
      throw tirWaitTimeoutError({
        id,
        noun: NOUN,
        product: PRODUCT,
        ...(timeoutNote === undefined ? {} : { note: timeoutNote })
      });
    }
    if (result.failed) {
      throw launchFailure(result.value);
    }
    return result.value;
  }

  private async changeVpc(
    group: GroupContext,
    vpcId: number,
    side: 'attach' | 'detach',
    subnetId: number | null
  ): Promise<void> {
    const client = this.runtime.createTirVpcClient(group.credentials);
    const body = {
      resource_id: group.id,
      resource_type: 'autoscale_group',
      ...(subnetId === null ? {} : { subnet_id: subnetId })
    };
    try {
      await (side === 'attach'
        ? client.attachResource(vpcId, body)
        : client.detachResource(vpcId, body));
    } catch (error: unknown) {
      const mapped = explainForbidden(
        asUpstreamFailure(error, 'POST', AUTOSCALE_GROUP_UPSTREAM_PATTERNS),
        'Your role cannot change VPCs in this project.',
        `Ask a project Owner or Admin for VPC access, or check with \`${formatTirCommand('vpc list')}\`.`
      );
      // A refusal moved nothing; an upstream failure may have moved the pool.
      throw uncertainWrite(
        withDoneIds(explainError(mapped, { id: group.id }), []),
        vpcId
      );
    }
  }

  private async afterVpcChange(
    group: GroupContext,
    changedVpcId: number,
    vpcId: number | null,
    running: boolean,
    timeoutMs: number | undefined
  ): Promise<{
    vpc: TirAutoscaleGroupVpcChangeCommandResult['vpc'];
    waited: boolean;
    warnings: string[];
  }> {
    const { client, id } = group;
    return await afterWrite(changedVpcId, async () => {
      if (timeoutMs !== undefined) {
        const result = await waitForStatus<TirAutoscaleGroupItem>({
          describe: describeStatus,
          isDone: (item) =>
            item.vpc_id === vpcId && (!running || item.status === 'running'),
          isFailed: (item) => item.status === 'failed',
          label: `${NOUN} ${id}`,
          poll: {
            intervalMs: this.interval(SLOW_INTERVAL_MS),
            timeoutMs
          },
          progress: (line) => {
            this.runtime.stderr.write(line);
          },
          read: async () => toAutoscaleGroupItem(await client.getGroup(id))
        });
        if (result === undefined) {
          throw tirWaitTimeoutError({ id, noun: NOUN, product: PRODUCT });
        }
        if (result.failed) {
          throw launchFailure(result.value);
        }
      }
      return {
        vpc: toVpcItem(await client.getVpc(id)),
        waited: timeoutMs !== undefined,
        warnings: running ? ['Every VM in the group restarts.'] : []
      };
    });
  }

  // Every schedule write is a save of the whole group's list: only that path
  // re-arms the hold release and recomputes the live band.
  private async saveSchedules(
    group: GroupContext,
    schedules: Record<string, unknown>[]
  ): Promise<TirAutoscaleGroupApiScheduleResult[]> {
    let saved: TirAutoscaleGroupApiItem;
    try {
      saved = await group.client.updateGroup(group.id, {
        scheduled_policies: schedules
      });
    } catch (error: unknown) {
      throw explainError(error, { id: group.id });
    }
    const results = saved.scheduled_policy_results ?? [];
    assertSchedulesSaved(group.id, results);
    return results;
  }

  private async defaultSecurityGroup(
    credentials: ResolvedTirCredentials,
    warnings: string[]
  ): Promise<number> {
    const group = await findSshGroup(
      this.runtime.createTirSecurityGroupClient(credentials)
    );
    if (group === undefined) {
      throw usageError(
        'The project has no SSH security group, and SSH keys need one.',
        `Pass --security-group-id with a group from \`${formatTirCommand('security-group list')}\` that opens port 22.`
      );
    }
    warnings.push(
      `Using security group ${group.id} (the project's SSH group).`
    );
    return group.id;
  }

  // The VPC fields of a create or attach: an Active VPC with a free IP for
  // every VM the group can grow to.
  private async vpcFields(
    credentials: ResolvedTirCredentials,
    vpcId: number,
    peak: number
  ): Promise<{ subnet_id?: number; vpc_id: number }> {
    const vpc = await getVpc(
      this.runtime.createTirVpcClient(credentials),
      vpcId
    );
    if (vpc.item.status !== 'active') {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_VPC',
        `VPC ${vpcId} is ${vpc.item.status}, not active.`,
        `Wait until it is active; check with \`${formatTirCommand(`vpc get ${vpcId}`)}\`.`
      );
    }
    if (vpc.item.available_ips !== null && vpc.item.available_ips < peak) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_VPC',
        `VPC ${vpcId} has ${vpc.item.available_ips} free IPs, and the group can grow to ${peak} VMs.`,
        'Lower --max-replicas, or choose a VPC with more free IPs.'
      );
    }
    return {
      vpc_id: vpcId,
      ...(vpc.subnet_id === null ? {} : { subnet_id: vpc.subnet_id })
    };
  }

  // A create that may have run: the name is unique in the project, so one
  // list finds the row a lost or failed reply left behind.
  private async explainCreateError(
    client: TirAutoscaleGroupClient,
    error: unknown,
    name: string,
    planId: number,
    source: { backup_snapshot_id: number } | { vm_id: number }
  ): Promise<unknown> {
    let mapped = explainError(error, { name, planId });
    if (
      'vm_id' in source &&
      mapped instanceof AppError &&
      mapped.code === 'TIR_LOCKED'
    ) {
      mapped = rebuildError(mapped, {
        code: mapped.code,
        message: `Actions on VM ${source.vm_id} are locked by E2E Networks.`,
        suggestion: 'Contact E2E support.'
      });
    }
    if (
      !(mapped instanceof AppError) ||
      mapped.code !== 'TIR_WRITE_UNCERTAIN'
    ) {
      return mapped;
    }
    const found = await client
      .listGroups({ search: name })
      .then((groups) => groups.find((group) => group.name === name))
      .catch(() => undefined);
    if (found === undefined) {
      return mapped;
    }
    const failed = found.status.toLowerCase() === 'failed';
    return rebuildError(mapped, {
      code: failed ? 'TIR_AUTOSCALE_GROUP_FAILED' : 'TIR_WRITE_UNCERTAIN',
      doneIds: [found.id],
      exitCode: EXIT_CODES.general,
      message: failed
        ? `${NOUN} ${found.id} (${name}) was created, but its launch did not start.`
        : `The create reply was lost, but ${NOUN} ${found.id} (${name}) exists.`,
      suggestion: failed
        ? `It may bill. Relaunch it with \`${formatTirCommand(`${PRODUCT} relaunch ${found.id}`)}\`, or delete it with \`${formatTirCommand(`${PRODUCT} delete ${found.id}`)}\`.`
        : `Check it with \`${formatTirCommand(`${PRODUCT} get ${found.id}`)}\` before creating it again.`
    });
  }

  private async group(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<GroupContext> {
    const id = normalizeGroupId(groupId);
    const context = await this.context(options);
    const raw = await read(() => context.client.getGroup(id), { id });
    return { ...context, id, item: toAutoscaleGroupItem(raw), raw };
  }

  private async context(
    options: TirAutoscaleGroupContextOptions
  ): Promise<Context> {
    const credentials = await this.credentials(options);
    return {
      client: this.runtime.createTirAutoscaleGroupClient(credentials),
      credentials
    };
  }

  private async credentials(
    options: TirAutoscaleGroupContextOptions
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
// Reads other products use, through index.ts.
// ---------------------------------------------------------------------------

// For load-balancer targets: a group's pool name, which the load balancer
// keys an autoscale backend on. The caller checks the status.
export async function getAutoscaleGroupPoolRef(
  client: TirAutoscaleGroupClient,
  id: number
): Promise<TirAutoscaleGroupPoolRef> {
  const raw = await read(() => client.getGroup(id), { id });
  return {
    id: raw.id,
    name: raw.name,
    pool_name: raw.vmpool_name ?? null,
    status: toAutoscaleGroupItem(raw).status
  };
}

// For the VM snapshot delete guard: every group with the snapshot it was
// cloned from.
export async function listAutoscaleGroupSnapshotRefs(
  client: TirAutoscaleGroupClient
): Promise<TirAutoscaleGroupSnapshotRef[]> {
  return (await client.listGroups({})).map((raw) => ({
    id: raw.id,
    name: raw.name,
    snapshot_id: raw.backup_snapshot_id ?? null,
    status: toAutoscaleGroupItem(raw).status
  }));
}

// ---------------------------------------------------------------------------

interface CreateInput {
  disk: number | undefined;
  planId: number;
  securityGroupId: number | undefined;
  settings: ReturnType<typeof createSettings>;
  source: { backup_snapshot_id: number } | { vm_id: number };
  sshKeyIds: number[];
  timeoutMs: number | undefined;
  vpcId: number | undefined;
}

// Every create flag, checked before any call.
function parseCreate(options: TirAutoscaleGroupCreateOptions): CreateInput {
  if ((options.snapshotId === undefined) === (options.vmId === undefined)) {
    throw usageError(
      'Pass exactly one of --snapshot-id and --vm-id.',
      `Take a snapshot id from ${formatTirCommand('vm snapshot list')}, or a running VM from ${formatTirCommand('vm list')}.`
    );
  }
  const source =
    options.snapshotId === undefined
      ? { vm_id: normalizePositiveId(options.vmId ?? '', 'VM ID', '--vm-id') }
      : {
          backup_snapshot_id: normalizePositiveId(
            options.snapshotId,
            'Snapshot ID',
            '--snapshot-id'
          )
        };
  if ((options.sshKeyId ?? []).length === 0) {
    throw usageError(
      'An Auto Scaling Group needs an SSH key: pass --ssh-key-id <id>.',
      `Add one with \`${formatTirCommand('ssh-key create --name <name> --public-key-file <path>')}\` if \`${formatTirCommand('ssh-key list')}\` is empty.`
    );
  }
  return {
    disk: optional(options.disk, (value) =>
      parseInteger(value, 'Disk', '--disk', 1, MAX_DISK_GB)
    ),
    planId: normalizePositiveId(options.planId, 'Plan ID', '--plan-id'),
    securityGroupId: optional(options.securityGroupId, (value) =>
      normalizePositiveId(value, 'Security group ID', '--security-group-id')
    ),
    settings: createSettings(options),
    source,
    sshKeyIds: normalizeIdList(
      options.sshKeyId ?? [],
      'SSH key ID',
      '--ssh-key-id'
    ),
    timeoutMs:
      options.wait === true ? parseWaitTimeout(options.waitTimeout) : undefined,
    vpcId: optional(options.vpcId, (value) =>
      normalizePositiveId(value, 'VPC ID', '--vpc-id')
    )
  };
}

function optional<T>(
  value: string | undefined,
  parse: (value: string) => T
): T | undefined {
  return value === undefined ? undefined : parse(value);
}

async function listGroupPlans(
  runtime: TirAutoscaleGroupRuntime,
  credentials: ResolvedTirCredentials
): Promise<TirAutoscaleGroupPlanListCommandResult['items']> {
  const plans = await listTirPlans(
    runtime.createTirPlanClient(credentials),
    { service: 'vm' },
    'vm image list'
  );
  // Hourly CPU plans only: a group is billed by the VM-hour and takes no GPU.
  return plans
    .filter(
      (plan) =>
        plan.gpu === null && plan.hourly !== null && !/spot/i.test(plan.series)
    )
    .map((plan) => ({ ...plan, committed: [] }));
}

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

function assertStatus(
  group: GroupContext,
  allowed: string[],
  verb: string
): void {
  if (!allowed.includes(group.item.status)) {
    throw groupError(
      'TIR_AUTOSCALE_GROUP_STATE',
      `${NOUN} ${group.id} is ${group.item.status}; only a ${allowed.join(', ')} group can be ${verb}.`,
      `Check it with \`${formatTirCommand(`${PRODUCT} get ${group.id}`)}\`.`
    );
  }
}

function assertSshStatus(group: GroupContext): void {
  assertStatus(group, ['running', 'stopped'], 'given SSH key changes');
}

// Any schedule the API could not save is a failure, even when the group write
// itself went through: the group exists and bills but will not scale as asked.
function assertSchedulesSaved(
  id: number,
  results: TirAutoscaleGroupApiScheduleResult[] | undefined,
  notes: string[] = []
): void {
  const failed = (results ?? []).filter((result) => !result.success);
  if (failed.length === 0) {
    return;
  }
  const lines = failed.map((result) => {
    const name = result.input?.name ?? 'a schedule';
    return `${name}: ${scheduleErrorText(result.errors)}`;
  });
  throw new AppError(
    `${NOUN} ${id} was saved, but ${failed.length} schedule(s) failed. The group is billed and will not scale as asked.`,
    {
      code: 'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED',
      details: [...lines, ...notes],
      doneIds: [id],
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`${PRODUCT} schedule list ${id}`)}\` and add what is missing with \`${formatTirCommand(`${PRODUCT} schedule create ${id}`)}\`.`
    }
  );
}

interface ScheduleEdit {
  cron: string | undefined;
  // undefined: unchanged; null: permanent.
  hold: number | null | undefined;
}

function parseScheduleEdit(
  options: TirAutoscaleGroupScheduleOptions
): ScheduleEdit {
  if (
    options.cron === undefined &&
    options.count === undefined &&
    options.hold === undefined &&
    options.name === undefined
  ) {
    throw usageError(
      'Nothing to change.',
      'Pass at least one of --cron, --count, --hold and --name.'
    );
  }
  return {
    cron: optional(options.cron, (value) => normalizeCron(value, '--cron')),
    hold: optional(options.hold, (value) => parseHold(value, '--hold'))
  };
}

function applyScheduleEdit(
  target: TirAutoscaleGroupApiSchedule,
  schedules: TirAutoscaleGroupApiSchedule[],
  options: TirAutoscaleGroupScheduleOptions,
  edit: ScheduleEdit
): TirAutoscaleGroupApiSchedule {
  return {
    ...target,
    cron_expression: edit.cron ?? target.cron_expression,
    duration_seconds:
      edit.hold === undefined ? (target.duration_seconds ?? null) : edit.hold,
    name:
      options.name === undefined
        ? (target.name ?? '')
        : normalizeScheduleName(options.name, schedules, target.id),
    target_min_replicas:
      options.count === undefined
        ? target.target_min_replicas
        : parseCount(options.count, '--count', target.target_max_replicas)
  };
}

function sameSchedule(
  a: TirAutoscaleGroupApiSchedule,
  b: TirAutoscaleGroupApiSchedule
): boolean {
  return (
    a.cron_expression === b.cron_expression &&
    (a.duration_seconds ?? null) === (b.duration_seconds ?? null) &&
    (a.name ?? '') === (b.name ?? '') &&
    a.target_min_replicas === b.target_min_replicas
  );
}

// A per-rule refusal in the CLI's words; the API names its fields.
const SCHEDULE_ERRORS: [RegExp, (match: RegExpExecArray) => string][] = [
  [
    /could not parse cron_expression '([^']*)'/i,
    (match) => `the cron "${match[1] ?? ''}" is not valid`
  ],
  [
    /target_max_replicas must be greater|target_min_replicas/i,
    () => 'the count must be below the group maximum'
  ],
  [
    /target_max_replicas cannot exceed/i,
    () => 'the maximum is above the limit of 60'
  ],
  [/duration_seconds/i, () => 'the hold must be from 1m to 30d, or permanent'],
  [/cron_expression is required/i, () => 'a cron is required'],
  [/timezone_name/i, () => 'the time zone is not valid']
];

function scheduleErrorText(errors: unknown): string {
  if (typeof errors !== 'string') {
    return 'refused';
  }
  for (const [pattern, text] of SCHEDULE_ERRORS) {
    const match = pattern.exec(errors);
    if (match !== null) {
      return text(match);
    }
  }
  return publicText(errors, 'refused') ?? 'refused';
}

function findSchedule(
  id: number,
  schedules: TirAutoscaleGroupApiSchedule[],
  policyId: number
): TirAutoscaleGroupApiSchedule {
  const schedule = schedules.find((candidate) => candidate.id === policyId);
  if (schedule === undefined) {
    throw groupError(
      'TIR_NOT_FOUND',
      `Schedule ${policyId} is not on ${NOUN} ${id}.`,
      `Run \`${formatTirCommand(`${PRODUCT} schedule list ${id}`)}\`.`
    );
  }
  return schedule;
}

const MAX_SCHEDULE_NAME_LENGTH = 128;

// A rule name no other rule uses: a save matches an unnamed new rule to an
// existing one by name.
function normalizeScheduleName(
  value: string,
  schedules: TirAutoscaleGroupApiSchedule[],
  ownId: number | undefined
): string {
  const name = value.trim();
  if (name === '') {
    throw usageError('A schedule name cannot be empty.', 'Pass a --name.');
  }
  if (name.length > MAX_SCHEDULE_NAME_LENGTH) {
    throw usageError(
      `A schedule name can have up to ${MAX_SCHEDULE_NAME_LENGTH} characters.`,
      'Pass a shorter --name.'
    );
  }
  if (
    schedules.some(
      (schedule) => schedule.name === name && schedule.id !== ownId
    )
  ) {
    throw usageError(
      `Another schedule on this group is already named "${name}".`,
      'Pass a different --name.'
    );
  }
  return name;
}

function securityGroupIds(values: string[]): number[] {
  const ids = normalizeIdList(
    values,
    'Security group ID',
    '--security-group-id'
  );
  if (ids.length > MAX_SECURITY_GROUPS) {
    throw usageError(
      `Pass at most ${MAX_SECURITY_GROUPS} security groups at a time.`,
      'Run the command again for the rest.'
    );
  }
  return ids;
}

// A write that may have run names the group it was for; a refusal does not.
function uncertainWrite(error: unknown, id: number): unknown {
  return error instanceof AppError && error.code === 'TIR_WRITE_UNCERTAIN'
    ? withDoneIds(error, [id])
    : error;
}

function sshError(error: unknown, id: number): unknown {
  const mapped = explainError(error, { id });
  return mapped instanceof AppError && mapped.code === 'TIR_WRITE_UNCERTAIN'
    ? rebuildError(mapped, {
        code: mapped.code,
        suggestion: `The previous keys are kept when the push fails. Check \`${formatTirCommand(`${PRODUCT} ssh-key list ${id}`)}\` before trying again.`
      })
    : mapped;
}

// The highest VM count the group can reach: the band and every schedule.
function peakOf(raw: TirAutoscaleGroupApiItem): number {
  return Math.max(
    raw.max_replicas,
    raw.base_max_replicas ?? 0,
    ...(raw.scheduled_policies ?? []).map(
      (schedule) => schedule.target_max_replicas
    )
  );
}

function unchanged(
  action: 'start' | 'stop',
  group: GroupContext,
  note: string
): TirAutoscaleGroupStateCommandResult {
  return {
    action,
    autoscale_group_id: group.id,
    changed: false,
    item: group.item,
    waited: false,
    warnings: [note]
  };
}

function describeStatus(item: TirAutoscaleGroupItem): string {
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

function launchFailure(item: TirAutoscaleGroupItem): AppError {
  const kind = item.failure?.kind ?? null;
  const reason =
    item.failure?.reason ?? item.progress?.message ?? failureText(kind);
  return groupError(
    'TIR_AUTOSCALE_GROUP_FAILED',
    `${NOUN} ${item.id} failed: ${reason}`,
    nextStepFor(item.id, kind)
  );
}

function nextStepFor(id: number, kind: string | null): string {
  const relaunch = `\`${formatTirCommand(`${PRODUCT} relaunch ${id}`)}\``;
  const remove = `\`${formatTirCommand(`${PRODUCT} delete ${id}`)}\``;
  switch (kind) {
    case 'credit':
      return `Add credit in the console, then run ${relaunch}.`;
    case 'inventory':
      return `Try a smaller --min-replicas or another plan, or wait and run ${relaunch}.`;
    case 'config':
      return `Check the settings with \`${formatTirCommand(`${PRODUCT} get ${id}`)}\`, fix them with update, then run ${relaunch}.`;
    case 'quota':
      return `Ask for less with update, then run ${relaunch}.`;
    default:
      return `Run ${relaunch}, or delete it with ${remove}.`;
  }
}

// A hold above the current count adds billed VMs, so it asks first.
function holdQuestion(
  raw: TirAutoscaleGroupApiItem,
  nodes: number,
  current: number | null
): string | undefined {
  if (current !== null && nodes <= current) {
    return undefined;
  }
  const cost = formatAddedCost({
    added: nodes - (current ?? 0),
    currency: raw.pricing?.currency,
    price: raw.pricing?.hourly_per_vm,
    unit: 'VM',
    upTo: current === null
  });
  return `Hold "${raw.name}" at ${nodes} VMs for a few minutes? ${cost} Continue?`;
}

function rateText(raw: TirAutoscaleGroupApiItem): string {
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
function billingWarning(raw: TirAutoscaleGroupApiItem): string {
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

function deleteWarnings(raw: TirAutoscaleGroupApiItem): string[] {
  return raw.backup_snapshot_id === null || raw.backup_snapshot_id === undefined
    ? []
    : [
        `The source snapshot ${raw.backup_snapshot_id} is not deleted. Delete it with \`${formatTirCommand('vm snapshot delete')}\` if you do not need it; it is billed while it exists.`
      ];
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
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
