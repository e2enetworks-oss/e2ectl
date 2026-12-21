// Security groups on a load balancer, and the warning for listener ports
// they leave closed.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError } from '../../core/errors.js';
import { normalizeIdList } from '../../core/normalize.js';
import { formatTirCommand, withDoneIds } from '../api.js';
import {
  assertBeenReady,
  assertWritable,
  confirm,
  errorContext,
  read,
  readBalancer,
  readContext
} from './balancer.js';
import { cmd, explainError, lbError } from './errors.js';
import { inboundPorts, toSecurityGroupItem } from './mappers.js';
import { normalizeLoadBalancerId } from './settings.js';
import type {
  TirLoadBalancerApiItem,
  TirLoadBalancerContextOptions,
  TirLoadBalancerRuntime,
  TirLoadBalancerSecurityGroupChangeCommandResult,
  TirLoadBalancerSecurityGroupListCommandResult,
  TirLoadBalancerSecurityGroupOptions
} from './types.js';

const MAX_SECURITY_GROUPS = 5;

export class TirLoadBalancerSecurityGroupService {
  constructor(private readonly runtime: TirLoadBalancerRuntime) {}

  async securityGroupList(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerSecurityGroupListCommandResult> {
    const context = await readContext(this.runtime, options);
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
        ? await portWarnings(
            this.runtime,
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
        // After a failed attach, read which groups are attached and say so.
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
    if (!(await confirm(this.runtime, options.force, question))) {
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
}

// The warning a first security group earns: one per listener port that no
// inbound rule of the given groups opens.
export async function portWarnings(
  runtime: TirLoadBalancerRuntime,
  credentials: ResolvedTirCredentials,
  ids: number[],
  ports: number[]
): Promise<string[]> {
  const client = runtime.createTirSecurityGroupClient(credentials);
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
