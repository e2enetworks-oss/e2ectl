// Routing rules: which requests go to which backend groups.
import { afterWrite, toTirStatus } from '../api.js';
import {
  assertBeenReady,
  assertWritable,
  confirm,
  errorContext,
  read,
  readBalancer,
  readContext
} from './balancer.js';
import { cmd, explainError, lbError, usageError } from './errors.js';
import { toRuleItem } from './mappers.js';
import {
  buildMatch,
  normalizeLoadBalancerId,
  normalizeRuleId,
  parseForwards,
  priority,
  requiredText,
  sortKeys
} from './settings.js';
import type {
  TirLoadBalancerApiGroup,
  TirLoadBalancerApiRule,
  TirLoadBalancerContextOptions,
  TirLoadBalancerForceOptions,
  TirLoadBalancerRuleCreateCommandResult,
  TirLoadBalancerRuleDeleteCommandResult,
  TirLoadBalancerRuleGetCommandResult,
  TirLoadBalancerRuleListCommandResult,
  TirLoadBalancerRuleOptions,
  TirLoadBalancerRuleUpdateCommandResult,
  TirLoadBalancerRuntime
} from './types.js';

export class TirLoadBalancerRuleService {
  constructor(private readonly runtime: TirLoadBalancerRuntime) {}

  async ruleList(
    loadBalancerId: string,
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerRuleListCommandResult> {
    const context = await readContext(this.runtime, options);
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
    const context = await readContext(this.runtime, options);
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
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
      !(await confirm(
        this.runtime,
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
