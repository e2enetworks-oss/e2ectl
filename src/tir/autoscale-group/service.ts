import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { normalizeListFilter } from '../../core/normalize.js';
import { waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatAddedCost,
  formatTirCommand,
  tirWaitTimeoutError,
  waitForDeleted
} from '../api.js';
import { resolveSshKeys } from '../ssh-key/index.js';
import type { TirAutoscaleGroupClient } from './client.js';
import {
  AUTOSCALE_GROUP_CREATE_WAIT_TIMEOUT,
  AUTOSCALE_GROUP_DELETE_WAIT_TIMEOUT,
  AUTOSCALE_GROUP_START_WAIT_TIMEOUT,
  AUTOSCALE_GROUP_STOP_WAIT_TIMEOUT,
  EDITABLE,
  FAST_INTERVAL_MS,
  NOUN,
  PRODUCT,
  SLOW_INTERVAL_MS
} from './constants.js';
import {
  assertStatus,
  confirm,
  loadContext,
  loadGroup,
  pollInterval,
  resolveCredentials,
  type GroupContext
} from './context.js';
import {
  explainCreateError,
  listGroupPlans,
  parseCreate,
  vpcFields
} from './create.js';
import {
  explainError,
  explainForbidden,
  groupError,
  launchFailure,
  read,
  uncertainWrite,
  usageError
} from './errors.js';
import {
  billingWarning,
  describeStatus,
  rateText,
  toActivityRow,
  toAutoscaleGroupItem,
  toGroupMetrics,
  toLoadBalancerItem,
  toNode,
  toNodeMetrics,
  toTerminatedNode
} from './mappers.js';
import { assertSchedulesSaved } from './schedule.js';
import {
  hasUpdateFlags,
  normalizeGroupId,
  parseInteger,
  readTimeout,
  toApiRange,
  toApiStatuses,
  updatePlan
} from './settings.js';
import type {
  TirAutoscaleGroupActivityListCommandResult,
  TirAutoscaleGroupActivityOptions,
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupApiReplica,
  TirAutoscaleGroupApiTerminatedNode,
  TirAutoscaleGroupContextOptions,
  TirAutoscaleGroupCreateCommandResult,
  TirAutoscaleGroupCreateOptions,
  TirAutoscaleGroupDeleteCommandResult,
  TirAutoscaleGroupDeleteOptions,
  TirAutoscaleGroupGetCommandResult,
  TirAutoscaleGroupItem,
  TirAutoscaleGroupListCommandResult,
  TirAutoscaleGroupListOptions,
  TirAutoscaleGroupLoadBalancerListCommandResult,
  TirAutoscaleGroupMetricListCommandResult,
  TirAutoscaleGroupMetricOptions,
  TirAutoscaleGroupVmListCommandResult,
  TirAutoscaleGroupVmListOptions,
  TirAutoscaleGroupVmMetricListCommandResult,
  TirAutoscaleGroupVmMetricOptions,
  TirAutoscaleGroupPlanListCommandResult,
  TirAutoscaleGroupPoolRef,
  TirAutoscaleGroupScaleCommandResult,
  TirAutoscaleGroupScaleOptions,
  TirAutoscaleGroupRuntime,
  TirAutoscaleGroupSnapshotRef,
  TirAutoscaleGroupStateCommandResult,
  TirAutoscaleGroupUpdateCommandResult,
  TirAutoscaleGroupUpdateOptions,
  TirAutoscaleGroupWaitOptions
} from './types.js';
import { chooseSshSecurityGroup } from '../security-group/index.js';

const MAX_ACTIVITY_LIMIT = 200;
const STOP_WARNING =
  'Compute billing stops; disks above the free 30 GB keep billing.';

type Goal = 'running' | 'stopped';

export class TirAutoscaleGroupService {
  constructor(private readonly runtime: TirAutoscaleGroupRuntime) {}

  async planList(
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupPlanListCommandResult> {
    const credentials = await resolveCredentials(this.runtime, options);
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
    const { client } = await loadContext(this.runtime, options);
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
    const group = await loadGroup(this.runtime, groupId, options);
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

    const { client, credentials } = await loadContext(this.runtime, options);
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
    const group = await chooseSshSecurityGroup(
      this.runtime.createTirSecurityGroupClient(credentials),
      securityGroupId
    );
    if (group.warning !== undefined) {
      warnings.push(group.warning);
    }
    const sshGroupId = group.id;
    const vpc =
      vpcId === undefined
        ? {}
        : await vpcFields(this.runtime, credentials, vpcId, settings.max);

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
      throw await explainCreateError(client, error, name, planId, source);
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
    const group = await loadGroup(this.runtime, String(id), options);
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
      if (!(await confirm(this.runtime, options.force, question))) {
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
    const group = await loadGroup(this.runtime, String(id), options);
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
          poll: {
            intervalMs: pollInterval(this.runtime, FAST_INTERVAL_MS),
            timeoutMs
          },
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
    const group = await loadGroup(this.runtime, groupId, options);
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
    const group = await loadGroup(this.runtime, groupId, options);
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
    const group = await loadGroup(this.runtime, groupId, options);
    // A relaunch needs a Creating or Failed group that never ran.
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

  async scale(
    groupId: string,
    options: TirAutoscaleGroupScaleOptions
  ): Promise<TirAutoscaleGroupScaleCommandResult> {
    const id = normalizeGroupId(groupId);
    const nodes = parseInteger(options.vms, 'VM count', '--vms', 1);
    const group = await loadGroup(this.runtime, String(id), options);
    assertStatus(group, ['running'], 'scaled');
    const { min, max } = group.item.capacity;
    if (nodes < min || nodes > max) {
      throw usageError(
        `--vms must be from ${min} to ${max}, the group's current band.`,
        `To go outside it, change the band with \`${formatTirCommand(`${PRODUCT} update ${id} --min-vms <n> --max-vms <n>`)}\`.`
      );
    }
    const current = group.item.capacity.desired ?? group.item.capacity.current;
    if (current === nodes) {
      return {
        action: 'scale',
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
      !(await confirm(this.runtime, options.force, question))
    ) {
      return {
        action: 'scale',
        autoscale_group_id: id,
        changed: false,
        item: group.item,
        waited: false,
        warnings: ['Scaling cancelled; nothing changed.']
      };
    }

    let resized: TirAutoscaleGroupApiItem;
    try {
      resized = await group.client.resizeGroup(id, nodes);
    } catch (error: unknown) {
      throw uncertainWrite(explainError(error, { id }), id);
    }
    const warnings = [
      `This holds ${nodes} VMs for a few minutes, then the group scales on its own again. To keep ${nodes}, run \`${formatTirCommand(`${PRODUCT} update ${id} --min-vms ${nodes}`)}\`.`
    ];
    if (current === null || nodes > current) {
      warnings.push(billingWarning(resized));
    }
    return {
      action: 'scale',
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

  async vmList(
    groupId: string,
    options: TirAutoscaleGroupVmListOptions
  ): Promise<TirAutoscaleGroupVmListCommandResult> {
    const id = normalizeGroupId(groupId);
    const terminated = options.terminated === true;
    const { client } = await loadContext(this.runtime, options);
    if (terminated) {
      const rows = await read(() => client.listNodes(id, true), { id });
      return {
        action: 'vm-list',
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
      action: 'vm-list',
      autoscale_group_id: id,
      items: (rows as TirAutoscaleGroupApiReplica[]).map((row) =>
        toNode({ ...row, vpc_ip: row.vpc_ip || vpcIps.get(row.name) || null })
      ),
      terminated
    };
  }

  async vmMetricList(
    groupId: string,
    options: TirAutoscaleGroupVmMetricOptions
  ): Promise<TirAutoscaleGroupVmMetricListCommandResult> {
    const id = normalizeGroupId(groupId);
    const node =
      options.vmName === undefined
        ? undefined
        : options.vmName.trim() || undefined;
    const { client } = await loadContext(this.runtime, options);
    const raw = await read(
      () => client.getMonitoring(id, toApiRange(options.interval), node),
      { id }
    );
    return {
      action: 'vm-metric-list',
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
    const { client } = await loadContext(this.runtime, options);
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
    const { client } = await loadContext(this.runtime, options);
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

  async loadBalancerList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupLoadBalancerListCommandResult> {
    const group = await loadGroup(this.runtime, groupId, options);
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
      poll: { intervalMs: pollInterval(this.runtime, intervalMs), timeoutMs },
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

function deleteWarnings(raw: TirAutoscaleGroupApiItem): string[] {
  return raw.backup_snapshot_id === null || raw.backup_snapshot_id === undefined
    ? []
    : [
        `The source snapshot ${raw.backup_snapshot_id} is not deleted. Delete it with \`${formatTirCommand('vm snapshot delete')}\` if you do not need it; it is billed while it exists.`
      ];
}
