// Backend groups: the pools of VMs, model endpoints and Auto Scaling Groups
// that rules forward to, and the lookups that name each member.
import { AppError } from '../../core/errors.js';
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  toTirStatus
} from '../api.js';
import { getAutoscaleGroupPoolRef } from '../autoscale-group/index.js';
import { getEndpointRef } from '../endpoint/index.js';
import { getVmRef, listVmRefs } from '../vm/index.js';
import {
  assertBeenReady,
  assertWritable,
  confirm,
  errorContext,
  read,
  readBalancer,
  readContext,
  type Balancer,
  type Context
} from './balancer.js';
import {
  cmd,
  explainError,
  lbError,
  notReadyError,
  usageError
} from './errors.js';
import {
  hasBeenReady,
  NO_REFS,
  toGroupItem,
  type TargetRefs
} from './mappers.js';
import {
  algorithm,
  assertDistinctMembers,
  buildHealthCheck,
  GROUP_DEFAULTS,
  groupProtocol,
  normalizeGroupId,
  normalizeLoadBalancerId,
  optionalNumber,
  parseMembers,
  requiredText,
  sortKeys,
  type MemberFlags
} from './settings.js';
import type {
  TirLoadBalancerApiGroup,
  TirLoadBalancerApiTarget,
  TirLoadBalancerContextOptions,
  TirLoadBalancerForceOptions,
  TirLoadBalancerGroupCreateCommandResult,
  TirLoadBalancerGroupDeleteCommandResult,
  TirLoadBalancerGroupGetCommandResult,
  TirLoadBalancerGroupListCommandResult,
  TirLoadBalancerGroupOptions,
  TirLoadBalancerGroupUpdateCommandResult,
  TirLoadBalancerRuntime
} from './types.js';

// A backend group member, resolved to what the API addresses it by.
interface ResolvedMember {
  name: string;
  port: number | undefined;
  resource_ref: string;
  weight: number;
}

export class TirLoadBalancerGroupService {
  constructor(private readonly runtime: TirLoadBalancerRuntime) {}

  async groupList(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerGroupListCommandResult> {
    const context = await readContext(this.runtime, options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const rows = await read(
      () => context.client.listGroups(id),
      errorContext(context, id)
    );
    const refs = await targetRefs(this.runtime, context, rows);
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
    const context = await readContext(this.runtime, options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const gid = normalizeGroupId(groupId);
    const row = await read(() => context.client.getGroup(id, gid), {
      ...errorContext(context, id),
      childId: gid
    });
    return {
      action: 'backend-group-get',
      item: toGroupItem(row, await targetRefs(this.runtime, context, [row])),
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
      toGroupItem(created, await targetRefs(this.runtime, balancer, [created]))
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
        item: toGroupItem(
          current,
          await targetRefs(this.runtime, balancer, [current])
        )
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
      toGroupItem(updated, await targetRefs(this.runtime, balancer, [updated]))
    );
    return { ...result, changed: true, item };
  }

  async groupDelete(
    loadBalancerId: string,
    groupId: string,
    options: TirLoadBalancerForceOptions
  ): Promise<TirLoadBalancerGroupDeleteCommandResult> {
    const gid = normalizeGroupId(groupId);
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
      !(await confirm(
        this.runtime,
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
}

// Best effort: which VM and Auto Scaling Group each target is. One list per
// kind; a failed list or a deleted backend leaves the id null.
export async function targetRefs(
  runtime: TirLoadBalancerRuntime,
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
    ? await listVmRefs(runtime.createTirNotebookClient(credentials))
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
    ? await runtime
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
