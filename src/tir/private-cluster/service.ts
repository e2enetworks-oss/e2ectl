import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  formatApiMemory,
  formatTirCommand,
  formatUpfrontChargeQuestion,
  isOutcomeUnknown,
  parseApiCount,
  rebuildError,
  requirePlanPrice,
  tirApiText,
  toTirStatus
} from '../api.js';
import {
  toTirPlanItem,
  type TirPlanApiGroups,
  type TirPlanApiItem,
  type TirPlanClient
} from '../plan/index.js';
import type { TirPrivateClusterClient } from './client.js';
import type {
  TirPostCommitBehavior,
  TirPrivateClusterAllocationCommandResult,
  TirPrivateClusterAllocationOptions,
  TirPrivateClusterApiItem,
  TirPrivateClusterApiNode,
  TirPrivateClusterApiPrice,
  TirPrivateClusterApiSpecs,
  TirPrivateClusterContextOptions,
  TirPrivateClusterCreateBody,
  TirPrivateClusterCreateCommandResult,
  TirPrivateClusterCreateOptions,
  TirPrivateClusterDeleteCommandResult,
  TirPrivateClusterForceOptions,
  TirPrivateClusterGetCommandResult,
  TirPrivateClusterItem,
  TirPrivateClusterListCommandResult,
  TirPrivateClusterNodeItem,
  TirPrivateClusterNodeListCommandResult,
  TirPrivateClusterPlanListCommandResult,
  TirPrivateClusterReference
} from './types.js';

export const POST_COMMIT_BEHAVIORS: TirPostCommitBehavior[] = [
  'auto-renew',
  'hourly',
  'delete'
];

const POLICY_TO_API: Record<TirPostCommitBehavior, string> = {
  'auto-renew': 'auto_renew',
  delete: 'auto_terminate',
  hourly: 'convert_to_hourly_billing'
};

const POLICY_FROM_API: Record<string, TirPostCommitBehavior> = {
  auto_renew: 'auto-renew',
  auto_terminate: 'delete',
  convert_to_hourly_billing: 'hourly'
};

// The console's name limit; the API allows more.
const NAME_MAX_LENGTH = 50;

// The plan groups the console offers for a private cluster.
const PLAN_GROUPS = ['GPU', 'INDIAAI'];

export interface TirPrivateClusterServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirPlanClient(credentials: ResolvedTirCredentials): TirPlanClient;
  createTirPrivateClusterClient(
    credentials: ResolvedTirCredentials
  ): TirPrivateClusterClient;
  isInteractive: boolean;
  prompt(message: string): Promise<string>;
  store: CredentialResolutionStore;
}

interface Context {
  client: TirPrivateClusterClient;
  credentials: ResolvedTirCredentials;
}

type BillingChoice =
  | { planId: number; type: 'hourly' }
  | {
      behavior: TirPostCommitBehavior;
      committedPlanId: number;
      planId: number | undefined;
      type: 'committed';
    };

// Before the plan is looked up, the end-of-term policy may be omitted; an
// IndiaAI plan's default needs the standard counterpart, which is a read.
type ParsedBilling =
  | { planId: number; type: 'hourly' }
  | {
      behavior: TirPostCommitBehavior | undefined;
      committedPlanId: number;
      planId: number | undefined;
      type: 'committed';
    };

export class TirPrivateClusterService {
  constructor(
    private readonly dependencies: TirPrivateClusterServiceDependencies
  ) {}

  async list(
    options: TirPrivateClusterContextOptions
  ): Promise<TirPrivateClusterListCommandResult> {
    const { client } = await this.context(options);
    const clusters = await call(() => client.listClusters(), {});
    return { action: 'list', items: clusters.map(toPrivateClusterItem) };
  }

  async get(
    clusterId: string,
    options: TirPrivateClusterContextOptions
  ): Promise<TirPrivateClusterGetCommandResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options);
    return {
      action: 'get',
      item: toPrivateClusterItem(await readCluster(context, id))
    };
  }

  // The nodes the current project holds in the cluster.
  async nodeList(
    clusterId: string,
    options: TirPrivateClusterContextOptions
  ): Promise<TirPrivateClusterNodeListCommandResult> {
    const id = assertClusterId(clusterId);
    const { client, credentials } = await this.context(options);
    const reference = await resolveTirPrivateClusterReference(client, id, {
      location: credentials.location,
      projectId: credentials.project_id
    });
    const nodes = await client.listNodes(reference.private_cloud_id);
    return {
      action: 'node-list',
      items: nodes.map((node) =>
        toTirPrivateClusterNodeItem(node, reference.has_local_storage)
      ),
      private_cluster_id: id
    };
  }

  async planList(
    options: TirPrivateClusterContextOptions
  ): Promise<TirPrivateClusterPlanListCommandResult> {
    const credentials = await this.credentials(options);
    const groups = await this.listPlans(credentials);
    return {
      action: 'plan-list',
      items: privateClusterPlans(groups).map((plan) => toTirPlanItem(plan))
    };
  }

  async create(
    options: TirPrivateClusterCreateOptions
  ): Promise<TirPrivateClusterCreateCommandResult> {
    const name = assertName(options.name);
    const nodes = normalizeMinimumInteger(
      options.nodes,
      'Node count',
      '--nodes',
      1
    );
    const parsedBilling = parseCreateBilling(options);
    const context = await this.context(options);

    const plans = privateClusterPlans(
      await this.listPlans(context.credentials)
    );
    const sku = findSku(plans, parsedBilling);
    assertCapacity(sku, nodes);
    // The console picks the policy from the plan when the user does not:
    // auto-renew normally, and hourly/delete on an IndiaAI plan.
    const billing: BillingChoice =
      parsedBilling.type === 'committed'
        ? {
            ...parsedBilling,
            behavior:
              parsedBilling.behavior ??
              (await defaultCommittedBehavior(context, sku))
          }
        : parsedBilling;

    const body: TirPrivateClusterCreateBody = {
      is_mig_enabled: false,
      name,
      nodes_count: nodes,
      sku_item_price_id:
        billing.type === 'committed' ? billing.committedPlanId : billing.planId
    };
    let question: string;
    if (billing.type === 'committed') {
      const terms = await committedTerms(context, sku, billing);
      body.committed_instance_policy = terms.policy;
      body.next_sku_item_price_id = terms.next;
      question = committedQuestion(
        sku,
        billing.committedPlanId,
        nodes,
        billing.behavior
      );
    } else {
      question = hourlyQuestion(sku, billing.planId, nodes);
    }

    const result = {
      action: 'create' as const,
      billing: createBilling(billing),
      waited: false as const
    };
    const confirmed = await confirmCharge(this.dependencies, options.force, {
      committed: billing.type === 'committed',
      question
    });
    if (!confirmed) {
      return { ...result, cancelled: true, items: [] };
    }

    const created = await call(() => context.client.createCluster(body), {
      location: context.credentials.location,
      name
    });
    return {
      ...result,
      cancelled: false,
      items: [toPrivateClusterItem(created)]
    };
  }

  async allocationAdd(
    clusterId: string,
    options: TirPrivateClusterAllocationOptions
  ): Promise<TirPrivateClusterAllocationCommandResult> {
    return await this.moveNodes(clusterId, options, 'add');
  }

  async allocationRemove(
    clusterId: string,
    options: TirPrivateClusterAllocationOptions
  ): Promise<TirPrivateClusterAllocationCommandResult> {
    return await this.moveNodes(clusterId, options, 'remove');
  }

  async delete(
    clusterId: string,
    options: TirPrivateClusterForceOptions
  ): Promise<TirPrivateClusterDeleteCommandResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options);
    const cluster = toPrivateClusterItem(await readCluster(context, id));
    const committed = cluster.billing.billing_type === 'committed';
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      [
        `Delete private cluster ${cluster.name} (${id})?`,
        `Its ${cluster.nodes.total ?? '?'} nodes go back to E2E and billing stops.`,
        ...(committed
          ? ['The committed charge already paid is not refunded.']
          : []),
        'This cannot be undone.'
      ].join(' '),
      'cluster name',
      cluster.name
    );
    const result = {
      action: 'delete' as const,
      private_cluster_id: id,
      waited: false as const
    };
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await call(() => context.client.deleteCluster(id), {
      id,
      location: context.credentials.location
    });
    return { ...result, cancelled: false };
  }

  private async moveNodes(
    clusterId: string,
    options: TirPrivateClusterAllocationOptions,
    direction: 'add' | 'remove'
  ): Promise<TirPrivateClusterAllocationCommandResult> {
    const id = assertClusterId(clusterId);
    const nodes = normalizeMinimumInteger(
      options.nodes,
      'Node count',
      '--nodes',
      1
    );
    const context = await this.context(options);
    // 'project' credentials always carry the project.
    const projectId = Number(context.credentials.project_id);
    const cluster = toPrivateClusterItem(await readCluster(context, id));
    const share = cluster.allocations.find(
      (allocation) => allocation.project_id === projectId
    );
    const current = share?.nodes ?? 0;

    if (direction === 'add') {
      assertUnallocated(cluster, nodes);
    } else {
      assertRemovable(cluster, projectId, share, nodes);
    }

    const total = direction === 'add' ? current + nodes : current - nodes;
    const updated = await call(
      () => context.client.setProjectNodes(id, projectId, total),
      { id, location: context.credentials.location }
    );
    return {
      action: direction === 'add' ? 'allocation-add' : 'allocation-remove',
      allocated_nodes: total,
      item: toPrivateClusterItem(updated),
      private_cluster_id: id,
      project_id: projectId
    };
  }

  private async listPlans(
    credentials: ResolvedTirCredentials
  ): Promise<TirPlanApiGroups> {
    return await this.dependencies
      .createTirPlanClient(credentials)
      .listPlans({ service: 'private_cloud' });
  }

  private async credentials(
    options: TirPrivateClusterContextOptions
  ): Promise<ResolvedTirCredentials> {
    // Private clusters belong to the account; the routes read only the
    // location, but the project is the one allocations go to.
    return await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
  }

  private async context(
    options: TirPrivateClusterContextOptions
  ): Promise<Context> {
    const credentials = await this.credentials(options);
    return {
      client: this.dependencies.createTirPrivateClusterClient(credentials),
      credentials
    };
  }
}

// ---- for container, VM, endpoint and training cluster creates ----

// The current project's slice of a private cluster, by the cluster id that
// private-cluster list shows. It fails unless the project holds nodes of
// that cluster, so a create never sends a slice of another account or
// project: the API checks only that the slice exists.
export async function resolveTirPrivateClusterReference(
  client: TirPrivateClusterClient,
  privateClusterId: number,
  context: { location?: string | undefined; projectId?: string | undefined }
): Promise<TirPrivateClusterReference> {
  const slices = await client.listProjectAllocations();
  const slice = slices.find(
    (candidate) =>
      candidate.parent_private_cluster_id === privateClusterId &&
      (candidate.nodes_count ?? 0) > 0
  );
  if (slice === undefined) {
    const project =
      context.projectId === undefined
        ? 'the current project'
        : `project ${context.projectId}`;
    throw new CliError(
      `Private cluster ${privateClusterId} has no nodes in ${project} (${context.location ?? 'this location'}).`,
      {
        code: 'TIR_PRIVATE_CLUSTER_NOT_IN_PROJECT',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`private-cluster get ${privateClusterId}`)}\` to see which projects hold its nodes, or have an Owner or Admin run \`${formatTirCommand(`private-cluster allocation add ${privateClusterId} --nodes <n>`)}\`.`
      }
    );
  }

  return {
    free_nodes: slice.free_nodes_count ?? null,
    gpu_type: blankToNull(slice.sku_details?.specs?.gpu_card_type),
    has_local_storage: slice.is_local_pv_enabled === true,
    private_cloud_id: slice.id,
    private_cluster_id: privateClusterId,
    private_cluster_name: slice.private_cluster_name ?? null
  };
}

// ---- mapping ----

export function toTirPrivateClusterNodeItem(
  node: TirPrivateClusterApiNode,
  hasLocalStorage: boolean
): TirPrivateClusterNodeItem {
  // A node has at most one; the console reads the first.
  const storage = hasLocalStorage ? node.local_pv?.[0] : undefined;
  return {
    free: {
      gpu: node.free_gpu ?? null,
      memory_gb: node.free_memory ?? null,
      vcpu: node.free_cpu ?? null
    },
    local_storage:
      storage === undefined
        ? null
        : {
            available: storage.is_local_pv_available === true,
            id: storage.id,
            name: storage.pv_display_name ?? null,
            size_gb: storage.size ?? null,
            usage: blankToNull(storage.local_pv_usage_info)
          },
    name: node.name
  };
}

function toPrivateClusterItem(
  cluster: TirPrivateClusterApiItem
): TirPrivateClusterItem {
  const total = cluster.nodes_count ?? null;
  const unallocated = cluster.unassigned_nodes_count ?? null;

  return {
    allocations: (cluster.nodes_distribution ?? []).map((share) => ({
      free_nodes: share.private_cloud?.free_nodes_count ?? null,
      nodes: share.private_cloud?.nodes_count ?? 0,
      project_id: share.project?.project_id ?? null,
      project_name: share.project?.project_name ?? null,
      used_nodes: share.private_cloud?.used_nodes_count ?? null
    })),
    billing: toBilling(cluster),
    created_at: cluster.created_at ?? null,
    id: cluster.id,
    location: cluster.location ?? null,
    name: cluster.name,
    nodes: {
      allocated:
        total === null || unallocated === null ? null : total - unallocated,
      total,
      unallocated
    },
    plan: toPlan(cluster.sku_details?.specs ?? {}),
    status: toTirStatus(cluster.status ?? '')
  };
}

function toBilling(
  cluster: TirPrivateClusterApiItem
): TirPrivateClusterItem['billing'] {
  const price: TirPrivateClusterApiPrice = cluster.sku_details?.plan ?? {};
  const info = cluster.committed_info ?? {};
  const committed = price.sku_type === 'committed';

  return {
    billing_type: price.sku_type ?? null,
    committed_days: committed ? (price.committed_days ?? null) : null,
    committed_until: committed ? (info.end_date ?? null) : null,
    currency: price.currency ?? null,
    plan_id: price.sku_item_price_id ?? null,
    post_commit_behavior: committed
      ? (POLICY_FROM_API[info.updation_policy ?? ''] ?? null)
      : null,
    unit_price: price.unit_price ?? null
  };
}

function toPlan(
  specs: TirPrivateClusterApiSpecs
): TirPrivateClusterItem['plan'] {
  const type = blankToNull(specs.gpu_card_type);
  return {
    gpu:
      type === null
        ? null
        : {
            count: parseApiCount(specs.gpu),
            memory: formatApiMemory(specs.gpu_memory),
            type
          },
    memory: formatApiMemory(specs.memory),
    name: specs.name ?? null,
    vcpu: parseApiCount(specs.cpu)
  };
}

// Paid GPU plans in the groups the console shows. The group is the series:
// an IndiaAI plan's own series is the standard one (GPU).
function privateClusterPlans(groups: TirPlanApiGroups): TirPlanApiItem[] {
  return PLAN_GROUPS.flatMap((group) => {
    const plans = groups[group];
    return Array.isArray(plans)
      ? plans
          .filter((plan) => plan.is_free !== true)
          .map((plan) => ({ ...plan, series: group }))
      : [];
  });
}

// ---- input ----

function assertClusterId(value: string): number {
  return normalizePositiveId(value, 'Private cluster ID', '<clusterId>');
}

function assertName(value: string): string {
  const name = normalizeRequiredString(value, 'Private cluster name', '--name');
  if (name.length > NAME_MAX_LENGTH) {
    throw usageError(
      `Private cluster name is ${name.length} characters; the most is ${NAME_MAX_LENGTH}.`,
      'Pass a shorter --name.'
    );
  }
  return name;
}

function parseCreateBilling(
  options: TirPrivateClusterCreateOptions
): ParsedBilling {
  const planId =
    options.planId === undefined
      ? undefined
      : normalizePositiveId(options.planId, 'Plan ID', '--plan-id');

  if ((options.billingType ?? 'hourly') === 'committed') {
    if (options.committedPlanId === undefined) {
      throw usageError(
        '--billing-type committed needs --committed-plan-id.',
        `Pick a committed plan from \`${formatTirCommand('private-cluster plan list --json')}\`.`
      );
    }
    return {
      behavior:
        options.postCommitBehavior === undefined
          ? undefined
          : parseBehavior(options.postCommitBehavior),
      committedPlanId: normalizePositiveId(
        options.committedPlanId,
        'Committed plan ID',
        '--committed-plan-id'
      ),
      planId,
      type: 'committed'
    };
  }

  if (options.committedPlanId !== undefined) {
    throw usageError(
      '--committed-plan-id needs --billing-type committed.',
      'Add --billing-type committed, or drop --committed-plan-id.'
    );
  }
  if (options.postCommitBehavior !== undefined) {
    throw usageError(
      '--post-commit-behavior needs --billing-type committed.',
      'Add --billing-type committed, or drop --post-commit-behavior.'
    );
  }
  if (planId === undefined) {
    throw usageError(
      `Pass --plan-id (the Hourly Plan ID from \`${formatTirCommand('private-cluster plan list')}\`).`,
      'Or pass --billing-type committed --committed-plan-id <id>.'
    );
  }
  return { planId, type: 'hourly' };
}

function parseBehavior(value: string | undefined): TirPostCommitBehavior {
  const behavior = (value ?? 'auto-renew') as TirPostCommitBehavior;
  if (!POST_COMMIT_BEHAVIORS.includes(behavior)) {
    throw usageError(
      `--post-commit-behavior "${value ?? ''}" is not one of ${POST_COMMIT_BEHAVIORS.join(', ')}.`,
      'Pass auto-renew, hourly or delete.'
    );
  }
  return behavior;
}

// ---- checks against what the API returned ----

function findSku(
  plans: TirPlanApiItem[],
  billing: ParsedBilling
): TirPlanApiItem {
  const owner = (planId: number, skuType: string) =>
    plans.find((plan) =>
      (plan.plans ?? []).some(
        (price) =>
          price.sku_item_price_id === planId && price.sku_type === skuType
      )
    );

  const wanted =
    billing.type === 'committed' ? billing.committedPlanId : billing.planId;
  const sku = owner(wanted, billing.type);
  if (sku === undefined) {
    throw usageError(
      `Plan ${wanted} is not ${billing.type === 'hourly' ? 'an hourly' : 'a committed'} private cluster plan in this location.`,
      `Run \`${formatTirCommand('private-cluster plan list')}\` (committed plan ids are in --json).`
    );
  }

  if (
    billing.type === 'committed' &&
    billing.planId !== undefined &&
    owner(billing.planId, 'hourly') !== sku
  ) {
    throw usageError(
      `Plan ${billing.planId} and committed plan ${billing.committedPlanId} are different machine types.`,
      `Pick both from the same row of \`${formatTirCommand('private-cluster plan list --json')}\`, or drop --plan-id.`
    );
  }
  return sku;
}

function assertCapacity(sku: TirPlanApiItem, nodes: number): void {
  const free = sku.available_inventory_count;
  if (free !== undefined && free !== null && nodes > free) {
    throw new CliError(
      `Plan ${sku.name} has only ${free} free nodes right now.`,
      {
        code: 'TIR_NO_CAPACITY',
        exitCode: EXIT_CODES.general,
        suggestion: 'Ask for fewer nodes or another plan, or try later.'
      }
    );
  }
}

function assertUnallocated(cluster: TirPrivateClusterItem, nodes: number) {
  const free = cluster.nodes.unallocated;
  if (free !== null && nodes > free) {
    throw new CliError(
      `Private cluster ${cluster.name} (${cluster.id}) has ${free} unallocated node${free === 1 ? '' : 's'}.`,
      {
        code: 'TIR_NO_CAPACITY',
        exitCode: EXIT_CODES.general,
        suggestion:
          free === 0
            ? `Remove nodes from another project first with \`${formatTirCommand(`private-cluster allocation remove ${cluster.id} --nodes <n> --project-id <id>`)}\`.`
            : `Pass --nodes ${free} or fewer.`
      }
    );
  }
}

function assertRemovable(
  cluster: TirPrivateClusterItem,
  projectId: number,
  share: TirPrivateClusterItem['allocations'][number] | undefined,
  nodes: number
): void {
  const held = share?.nodes ?? 0;
  if (held === 0) {
    throw usageError(
      `Project ${projectId} holds no nodes of private cluster ${cluster.name} (${cluster.id}).`,
      `Run \`${formatTirCommand(`private-cluster get ${cluster.id}`)}\` to see which projects hold its nodes, and pass that --project-id.`
    );
  }
  if (nodes > held) {
    throw usageError(
      `Project ${projectId} holds ${held} node${held === 1 ? '' : 's'} of private cluster ${cluster.id}.`,
      `Pass --nodes ${held} or fewer.`
    );
  }
  const free = share?.free_nodes ?? null;
  if (free !== null && nodes > free) {
    throw new CliError(
      `Only ${free} of project ${projectId}'s ${held} nodes in private cluster ${cluster.id} are free; nodes running services cannot be removed.`,
      {
        code: 'TIR_PRIVATE_CLUSTER_NODES_IN_USE',
        exitCode: EXIT_CODES.general,
        suggestion:
          free === 0
            ? 'Delete or stop the services on those nodes first.'
            : `Pass --nodes ${free} or fewer, or delete the services on the other nodes first.`
      }
    );
  }
}

// The console's default end-of-term policy when the flag is omitted: IndiaAI
// plans cannot renew, so use the counterpart's hourly plan if it exists, else
// terminate.
async function defaultCommittedBehavior(
  context: Context,
  sku: TirPlanApiItem
): Promise<TirPostCommitBehavior> {
  if (sku.variant?.toLowerCase() !== 'indiaai') {
    return 'auto-renew';
  }
  const counterpart =
    sku.sku_id === undefined || sku.sku_id === null
      ? null
      : await call(() => context.client.getIndiaAiCounterpart(sku.sku_id!), {});
  return counterpart?.plans?.some((plan) => plan.sku_type === 'hourly')
    ? 'hourly'
    : 'delete';
}

// What happens at the end of the term, as the API spells it.
async function committedTerms(
  context: Context,
  sku: TirPlanApiItem,
  billing: { behavior: TirPostCommitBehavior; committedPlanId: number }
): Promise<{ next: number | null; policy: string }> {
  const policy = POLICY_TO_API[billing.behavior];
  const indiaAi = sku.variant?.toLowerCase() === 'indiaai';

  if (billing.behavior === 'delete') {
    return { next: null, policy };
  }
  if (billing.behavior === 'auto-renew') {
    if (indiaAi) {
      throw usageError(
        'IndiaAI plans cannot renew automatically; use --post-commit-behavior hourly or delete.',
        'Pass --post-commit-behavior hourly or delete.'
      );
    }
    return { next: billing.committedPlanId, policy };
  }

  // hourly: the same machine type's hourly plan; for IndiaAI, the hourly
  // plan of its standard counterpart.
  const hourlySource =
    indiaAi && sku.sku_id !== undefined && sku.sku_id !== null
      ? await call(() => context.client.getIndiaAiCounterpart(sku.sku_id!), {})
      : sku;
  const hourly = hourlySource?.plans?.find(
    (plan) => plan.sku_type === 'hourly'
  );
  if (hourly === undefined) {
    throw usageError(
      'This plan has no hourly plan to switch to; use --post-commit-behavior delete.',
      'Pass --post-commit-behavior delete.'
    );
  }
  return { next: hourly.sku_item_price_id, policy };
}

// ---- prompts ----

function priceOf(
  sku: TirPlanApiItem,
  planId: number
): { committed_days?: number; currency?: string; unit_price?: number } {
  return (
    (sku.plans ?? []).find((price) => price.sku_item_price_id === planId) ?? {}
  );
}

function hourlyQuestion(
  sku: TirPlanApiItem,
  planId: number,
  nodes: number
): string {
  const price = priceOf(sku, planId);
  const unit = requirePlanPrice(price, planId, 'private-cluster plan list');
  const total = Math.round(unit * nodes * 100) / 100;
  const amount = `${total} ${price.currency ?? ''}`.trim();
  return `This bills ${amount} per hour for ${nodes} ${sku.name} node${nodes === 1 ? '' : 's'}, from now until you delete the private cluster, whether or not anything runs on them. Continue?`;
}

const AFTER_TERM: Record<TirPostCommitBehavior, string> = {
  'auto-renew': 'At the end of the term it renews and charges again.',
  delete: 'At the end of the term the private cluster is deleted.',
  hourly: 'At the end of the term it moves to hourly billing.'
};

function committedQuestion(
  sku: TirPlanApiItem,
  planId: number,
  nodes: number,
  behavior: TirPostCommitBehavior
): string {
  const price = priceOf(sku, planId);
  const charge = formatUpfrontChargeQuestion(
    {
      currency: price.currency ?? null,
      days: price.committed_days ?? 0,
      nodes,
      price:
        requirePlanPrice(price, planId, 'private-cluster plan list') * nodes
    },
    { question: false }
  );
  return `${charge} ${AFTER_TERM[behavior]} Continue?`;
}

async function confirmCharge(
  io: { confirm(message: string): Promise<boolean>; isInteractive: boolean },
  force: boolean | undefined,
  charge: { committed: boolean; question: string }
): Promise<boolean> {
  try {
    return await confirmUnlessForced(io, force, charge.question);
  } catch (error: unknown) {
    if (error instanceof AppError && error.code === 'CONFIRMATION_REQUIRED') {
      throw new CliError(
        charge.committed
          ? 'This charges for the full committed term now. Add --force to confirm.'
          : 'This starts hourly billing for every node. Add --force to confirm.',
        {
          code: error.code,
          details: error.details,
          exitCode: error.exitCode,
          suggestion: 'Re-run the command with --force.'
        }
      );
    }
    throw error;
  }
}

function createBilling(
  billing: BillingChoice
): TirPrivateClusterCreateCommandResult['billing'] {
  return billing.type === 'committed'
    ? {
        billing_type: 'committed',
        committed_plan_id: billing.committedPlanId,
        post_commit_behavior: billing.behavior
      }
    : { billing_type: 'hourly' };
}

// ---- API failures ----

async function readCluster(
  context: Context,
  id: number
): Promise<TirPrivateClusterApiItem> {
  return await call(() => context.client.getCluster(id), {
    id,
    location: context.credentials.location
  });
}

async function call<T>(
  run: () => Promise<T>,
  context: ErrorContext
): Promise<T> {
  try {
    return await run();
  } catch (error: unknown) {
    throw rewriteError(error, context);
  }
}

interface ErrorContext {
  id?: number;
  location?: string | undefined;
  name?: string;
}

interface ErrorRule {
  code: string;
  // Replaces the API text; omitted keeps it.
  message?: (context: ErrorContext, match: RegExpExecArray) => string;
  pattern: RegExp;
  suggestion: (context: ErrorContext) => string;
}

function clusterRef(context: ErrorContext): string {
  return context.id === undefined ? '' : ` ${context.id}`;
}

// The private cluster texts worth a clearer message. The API answers "not
// found" with a 400 and most refusals with 400 or 412, so the text decides,
// not the status. The first match wins.
const ERROR_RULES: ErrorRule[] = [
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      `Private cluster${clusterRef(context)} was not found in ${context.location ?? 'this location'}.`,
    pattern: /Private cluster not found/i,
    suggestion: () =>
      `Run \`${formatTirCommand('private-cluster list')}\` to see the private clusters in this location.`
  },
  {
    code: 'TIR_PRIVATE_CLUSTER_IN_USE',
    message: (context, match) =>
      `Private cluster${clusterRef(context)} still runs: ${(match[1] ?? '').trim()}.`,
    pattern:
      /Cannot delete Private Cluster with existing services:\s*([^\n]*?)\.?\s*(?:\n|$)/i,
    suggestion: () =>
      'Delete those services first, then delete the private cluster.'
  },
  {
    code: 'TIR_PRIVATE_CLUSTER_IN_USE',
    pattern: /Cannot remove the final node while/i,
    suggestion: () =>
      "Delete the project's stopped services on this private cluster first."
  },
  {
    code: 'TIR_PRIVATE_CLUSTER_NODES_IN_USE',
    pattern: /Cannot reduce by \d+ nodes/i,
    suggestion: () => 'Nodes running services cannot be removed. Remove fewer.'
  },
  {
    code: 'TIR_NO_CAPACITY',
    pattern: /Not enough free nodes to assign/i,
    suggestion: (context) =>
      `Run \`${formatTirCommand(`private-cluster get${clusterRef(context)}`)}\` to see how many nodes are unallocated.`
  },
  {
    code: 'TIR_NO_CAPACITY',
    pattern: /Inventory temporarily unavailable/i,
    suggestion: () => 'Ask for fewer nodes or another plan, or try later.'
  },
  {
    code: 'TIR_INSUFFICIENT_CREDIT',
    message: (_context, match) =>
      match[1] === undefined
        ? 'The account does not have enough credit for this private cluster.'
        : `The account needs ${match[1]} more credits to create this private cluster.`,
    pattern:
      /Insufficient Credits(?:! Please buy additional (\d+(?:\.\d+)?))?/i,
    suggestion: () => 'Add credits in the TIR console, then retry.'
  },
  {
    code: 'TIR_PRIVATE_CLUSTER_NAME_TAKEN',
    message: (context) =>
      `A private cluster named "${context.name ?? ''}" already exists in this account.`,
    pattern: /name is already in use/i,
    suggestion: () => 'Choose another --name.'
  },
  {
    code: 'TIR_FORBIDDEN',
    message: () =>
      'Your TIR role does not allow this. Creating, deleting and allocating private cluster nodes needs an account Owner or Admin.',
    pattern: /don.t have permission to access this service/i,
    suggestion: () => 'Ask an Owner or Admin of the TIR account.'
  },
  {
    code: 'TIR_WRITE_UNCERTAIN',
    pattern: /Failed to (create private cluster|reshuffle nodes)/i,
    suggestion: (context) =>
      `Check \`${formatTirCommand(context.id === undefined ? 'private-cluster list' : `private-cluster get ${context.id}`)}\` before running it again.`
  }
];

function rewriteError(error: unknown, context: ErrorContext): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  const text = `${tirApiText(error)}\n${error.message}`;
  for (const rule of ERROR_RULES) {
    const match = rule.pattern.exec(text);
    if (
      match !== null &&
      (rule.code === 'TIR_WRITE_UNCERTAIN' || !isOutcomeUnknown(error))
    ) {
      return rebuildError(error, {
        code: rule.code,
        ...(rule.message === undefined
          ? {}
          : { message: rule.message(context, match) }),
        suggestion: rule.suggestion(context)
      });
    }
  }
  return error;
}

// ---- small helpers ----

function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

function blankToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === ''
    ? null
    : value;
}
