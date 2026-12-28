// Input checks, plan resolution, billing rules and error wording that the
// Kubernetes commands share.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  formatTirCommand,
  rebuildError,
  tirApiText,
  toTirStatus
} from '../api.js';
import { TIR_COMMITTED_POLICIES } from '../notebook/index.js';
import type { TirPostCommitBehavior } from '../notebook/index.js';
import {
  toTirPlanItem,
  type TirPlanApiGroups,
  type TirPlanClient,
  type TirPlanItem
} from '../plan/index.js';
import type { TirKubernetesStoragePrice } from './types.js';

export const KUBERNETES_PLAN_LIST = 'kubernetes plan list';
export const KUBERNETES_VERSION_LIST = 'kubernetes version list';

const CLUSTER_NAME_MAX = 128;
const POOL_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/;
const KEY_PATTERN = /^[A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?$/;
const KEY_PREFIX = 'node.e2enetworks.com/';
const LABEL_LIMIT = 20;
const TAINT_LIMIT = 10;
const TAINT_EFFECTS = ['NoSchedule', 'PreferNoSchedule', 'NoExecute'];
const NODE_MAX = 25;

export interface KubernetesPlans {
  items: TirPlanItem[];
  storage: TirKubernetesStoragePrice | null;
}

// The plans a Kubernetes cluster can use: compute plans without free SKUs or
// monthly prices, then the storage price per GB-month.
export async function listKubernetesPlans(
  client: TirPlanClient
): Promise<KubernetesPlans> {
  const groups = await client.listPlans({ service: 'kubernetes' });
  const items = flattenKubernetesPlans(groups);
  const storageGroups = await client.listPlans({
    kind: 'storage',
    service: 'kubernetes'
  });

  return { items, storage: firstStoragePrice(storageGroups) };
}

export function flattenKubernetesPlans(
  groups: TirPlanApiGroups
): TirPlanItem[] {
  return Object.entries(groups).flatMap(([series, plans]) =>
    Array.isArray(plans)
      ? plans
          .filter((plan) => plan.is_free !== true)
          .map((plan) =>
            toTirPlanItem(
              {
                ...plan,
                plans: (plan.plans ?? []).filter(
                  (price) => price.sku_type !== 'monthly'
                )
              },
              series
            )
          )
          .filter((item) => item.hourly !== null || item.committed.length > 0)
      : []
  );
}

function firstStoragePrice(
  groups: TirPlanApiGroups
): TirKubernetesStoragePrice | null {
  const rows = groups.STORAGE;
  const price = Array.isArray(rows) ? rows[0]?.plans?.[0] : undefined;
  if (price === undefined) {
    return null;
  }

  return {
    currency: price.currency ?? null,
    plan_id: price.sku_item_price_id,
    price: price.unit_price ?? null,
    unit: 'GB-month'
  };
}

export interface HourlyPlanChoice {
  item: TirPlanItem;
  // The hourly id the caller passed.
  planId: number;
}

// The plan flag takes an hourly id only. A committed id is refused with the
// frozen trio's flags.
export function findHourlyPlan(
  plans: TirPlanItem[],
  planId: number,
  location: string | null,
  flagPrefix: string
): HourlyPlanChoice {
  const item = plans.find((candidate) => candidate.hourly?.plan_id === planId);
  if (item !== undefined) {
    return { item, planId };
  }

  const committed = plans.find((candidate) =>
    candidate.committed.some((price) => price.plan_id === planId)
  );
  if (committed !== undefined) {
    const hourly = committed.hourly?.plan_id;
    throw usage(
      `Plan ${planId} is a committed plan. Pass the hourly plan id and ${trioFlags(flagPrefix)} instead.`,
      hourly === undefined
        ? `Pick the hourly id of that plan from \`${formatTirCommand(`${KUBERNETES_PLAN_LIST} --json`)}\`.`
        : `For that plan the hourly id is ${hourly}.`
    );
  }

  throw usage(
    `Plan ${planId} is not a Kubernetes plan${location === null ? '' : ` in ${location}`}.`,
    `Run \`${formatTirCommand(KUBERNETES_PLAN_LIST)}\` and pass a listed hourly plan id.`
  );
}

function trioFlags(flagPrefix: string): string {
  return `--${flagPrefix}billing-type committed --${flagPrefix}committed-plan-id <id>`;
}

export function assertControlPlanePlan(choice: HourlyPlanChoice): void {
  if (choice.item.series.toUpperCase() !== 'CPU') {
    throw usage(
      `The control plane needs a CPU plan. Plan ${choice.planId} is a ${choice.item.series} plan.`,
      `Pick a CPU plan from \`${formatTirCommand(KUBERNETES_PLAN_LIST)}\`.`
    );
  }
}

export interface CommittedChoice {
  committedPlanId: number;
  currency: string | null;
  days: number | null;
  hourlyPlanId: number | null;
  postCommitBehavior: TirPostCommitBehavior;
  price: number | null;
}

export function findCommittedPrice(
  plan: TirPlanItem,
  committedPlanId: number,
  postCommitBehavior: TirPostCommitBehavior
): CommittedChoice {
  const price = plan.committed.find(
    (candidate) => candidate.plan_id === committedPlanId
  );
  if (price === undefined) {
    throw usage(
      `Plan ${committedPlanId} is not a committed plan for ${plan.name}.`,
      `Pick one from \`${formatTirCommand(`${KUBERNETES_PLAN_LIST} --json`)}\`.`
    );
  }

  return {
    committedPlanId,
    currency: plan.currency,
    days: price.days,
    hourlyPlanId: plan.hourly?.plan_id ?? null,
    postCommitBehavior,
    price: price.price
  };
}

export interface PoolBilling {
  billingType: 'committed' | 'hourly';
  committedPlanId: number | undefined;
  // True when any billing flag was given; create prints its billing then.
  given: boolean;
  postCommitBehavior: TirPostCommitBehavior;
}

export interface BillingFlagOptions {
  billingType?: 'committed' | 'hourly' | undefined;
  committedPlanId?: string | undefined;
  postCommitBehavior?: TirPostCommitBehavior | undefined;
}

// The frozen trio for one pool. An hourly pool sends no policy at all, so a
// --post-commit-behavior beside hourly billing is ignored, as the other TIR
// products do.
export function normalizePoolBilling(
  options: BillingFlagOptions,
  flagPrefix: string
): PoolBilling {
  const given =
    options.billingType !== undefined ||
    options.committedPlanId !== undefined ||
    options.postCommitBehavior !== undefined;
  const billingType = options.billingType ?? 'hourly';
  const billingFlag = `--${flagPrefix}billing-type`;
  const committedFlag = `--${flagPrefix}committed-plan-id`;

  if (billingType === 'hourly') {
    if (options.committedPlanId !== undefined) {
      throw usage(
        `Committed plan ID can only be used with ${billingFlag} committed.`,
        `Pass ${billingFlag} committed with ${committedFlag}, or leave both out for hourly billing.`
      );
    }
    return {
      billingType,
      committedPlanId: undefined,
      given,
      postCommitBehavior: 'auto-renew'
    };
  }

  if (options.committedPlanId === undefined) {
    throw usage(
      `Committed plan ID is required when ${billingFlag} committed is used.`,
      `Pick a committed[].plan_id from \`${formatTirCommand(`${KUBERNETES_PLAN_LIST} --json`)}\` and pass ${committedFlag} <id>.`
    );
  }
  const postCommitBehavior = options.postCommitBehavior ?? 'auto-renew';
  if (postCommitBehavior === 'delete') {
    throw usage(
      'Kubernetes pools have no delete-at-end-of-term option.',
      'Use --post-commit-behavior auto-renew or --post-commit-behavior hourly.'
    );
  }

  return {
    billingType,
    committedPlanId: normalizePositiveId(
      options.committedPlanId,
      'Committed plan ID',
      committedFlag
    ),
    given,
    postCommitBehavior
  };
}

// The next_sku_item_price_id for a convert, from the pool's current hourly
// plan when the user chose hourly.
export function nextPlanIdForConvert(
  choice: CommittedChoice,
  hourlyPlanId: number | null
): number {
  if (choice.postCommitBehavior === 'auto-renew') {
    return choice.committedPlanId;
  }
  if (hourlyPlanId === null) {
    throw usage(
      `Plan ${choice.committedPlanId} has no hourly plan to continue on.`,
      'Use --post-commit-behavior auto-renew.'
    );
  }
  return hourlyPlanId;
}

export function committedPolicy(policy: TirPostCommitBehavior): string {
  return TIR_COMMITTED_POLICIES[policy];
}

// --- names and counts ------------------------------------------------------

export function normalizeClusterName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (name.length > CLUSTER_NAME_MAX) {
    throw usage(
      `Cluster names are at most ${CLUSTER_NAME_MAX} characters.`,
      'Pass a shorter --name.'
    );
  }
  return name;
}

export function normalizePoolName(
  value: string,
  flag: string,
  required: boolean,
  fallback: string
): string {
  if (!required && value.trim() === '') {
    return fallback;
  }
  const name = normalizeRequiredString(value, 'Node pool name', flag);
  if (!POOL_NAME_PATTERN.test(name)) {
    throw usage(
      'Node pool names use lowercase letters, digits and hyphens, start and end with a letter or digit, and are at most 128 characters.',
      `Pass a ${flag} such as workers.`
    );
  }
  return name;
}

export function normalizeNodeCount(
  value: string | undefined,
  fallback: number,
  label: string,
  flag: string
): number {
  if (value === undefined) {
    return fallback;
  }
  const text = value.trim();
  const count = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!(count >= 1 && count <= NODE_MAX)) {
    throw usage(
      `${label} must be a whole number from 1 to ${NODE_MAX}.`,
      `Pass ${flag} such as 2.`
    );
  }
  return count;
}

export function normalizeOptionalInteger(
  value: string | undefined,
  min: number,
  max: number,
  label: string,
  flag: string
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const text = value.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!(parsed >= min && parsed <= max)) {
    throw usage(
      `${label} must be a whole number from ${min} to ${max}.`,
      `Pass ${flag} inside that range.`
    );
  }
  return parsed;
}

// --- labels and taints -----------------------------------------------------

function strippedKey(key: string): string {
  return key.startsWith(KEY_PREFIX) ? key.slice(KEY_PREFIX.length) : key;
}

export interface ApiLabel {
  key: string;
  value: string;
}

export interface ApiTaint {
  effect: string;
  key: string;
  value: string;
}

export function parseLabels(values: string[] | undefined): ApiLabel[] {
  const list = values ?? [];
  if (list.length > LABEL_LIMIT) {
    throw usage(
      `A pool can have at most ${LABEL_LIMIT} labels.`,
      `Remove ${list.length - LABEL_LIMIT} --label value(s).`
    );
  }

  const seen = new Set<string>();
  return list.map((value) => {
    const separator = value.indexOf('=');
    if (separator <= 0) {
      throw usage(
        `Label "${value}" must be key=value.`,
        'Pass --label team=ml.'
      );
    }
    const key = strippedKey(value.slice(0, separator).trim());
    const labelValue = value.slice(separator + 1).trim();
    assertKey(key, value);
    if (labelValue === '') {
      throw usage(`Label "${value}" needs a value.`, 'Pass --label team=ml.');
    }
    if (!KEY_PATTERN.test(labelValue)) {
      throw usage(
        `Label "${value}" has an invalid value.`,
        'Use letters, digits, - _ and . in a label value.'
      );
    }
    if (seen.has(key)) {
      throw usage(
        `Label key ${key} is given more than once.`,
        'Pass each label key once.'
      );
    }
    seen.add(key);
    return { key, value: labelValue };
  });
}

export function parseTaints(values: string[] | undefined): ApiTaint[] {
  const list = values ?? [];
  if (list.length > TAINT_LIMIT) {
    throw usage(
      `A pool can have at most ${TAINT_LIMIT} taints.`,
      `Remove ${list.length - TAINT_LIMIT} --taint value(s).`
    );
  }

  const seen = new Set<string>();
  return list.map((value) => {
    const colon = value.lastIndexOf(':');
    if (colon <= 0) {
      throw usage(
        `Taint "${value}" must be key[=value]:Effect.`,
        'Pass --taint gpu=true:NoSchedule.'
      );
    }
    const effect = value.slice(colon + 1).trim();
    const left = value.slice(0, colon);
    const equals = left.indexOf('=');
    const key = strippedKey(
      (equals === -1 ? left : left.slice(0, equals)).trim()
    );
    const taintValue = equals === -1 ? '' : left.slice(equals + 1).trim();
    assertKey(key, value);
    if (!TAINT_EFFECTS.includes(effect)) {
      throw usage(
        `Taint effect "${effect}" is not one of ${TAINT_EFFECTS.join(', ')}.`,
        'Pass --taint gpu=true:NoSchedule.'
      );
    }
    if (taintValue !== '' && !KEY_PATTERN.test(taintValue)) {
      throw usage(
        `Taint "${value}" has an invalid value.`,
        'Use letters, digits, - _ and . in a taint value.'
      );
    }
    const identity = `${key}:${effect}`;
    if (seen.has(identity)) {
      throw usage(
        `Taint ${key} with effect ${effect} is given more than once.`,
        'Pass each key and effect pair once.'
      );
    }
    seen.add(identity);
    return { effect, key, value: taintValue };
  });
}

function assertKey(key: string, source: string): void {
  if (!KEY_PATTERN.test(key)) {
    throw usage(
      `"${source}" has an invalid key.`,
      'Keys start and end with a letter or digit and use letters, digits, - _ and . (up to 63).'
    );
  }
}

// A NoExecute taint evicts pods that do not tolerate it, which is worth a
// warning even when the command is forced.
export function noExecuteWarning(taints: ApiTaint[]): string | undefined {
  return taints.some((taint) => taint.effect === 'NoExecute')
    ? 'A NoExecute taint evicts pods that do not tolerate it.'
    : undefined;
}

export function warningsOf(...lines: (string | undefined)[]): {
  warnings?: string[];
} {
  const warnings = lines.filter((line): line is string => line !== undefined);
  return warnings.length === 0 ? {} : { warnings };
}

// --- scale ----------------------------------------------------------------

export interface ScalePlan {
  cpuTarget: number | undefined;
  maxNodes: number | undefined;
  memoryTarget: number | undefined;
  minNodes: number | undefined;
  mode: 'autoscale' | 'fixed';
  nodes: number | undefined;
  pollingInterval: number | undefined;
  scaleDownWindow: number | undefined;
  scaleUpWindow: number | undefined;
}

export function readScalePlan(options: {
  cpuTarget?: string;
  maxNodes?: string;
  memoryTarget?: string;
  minNodes?: string;
  nodes?: string;
  pollingInterval?: string;
  scaleDownWindow?: string;
  scaleUpWindow?: string;
}): ScalePlan {
  const autoscaleFlags = [
    options.minNodes,
    options.maxNodes,
    options.cpuTarget,
    options.memoryTarget,
    options.pollingInterval,
    options.scaleUpWindow,
    options.scaleDownWindow
  ];

  if (options.nodes !== undefined) {
    if (autoscaleFlags.some((value) => value !== undefined)) {
      throw usage(
        'Pass either --nodes or the autoscaling flags, not both.',
        'Use --nodes <n> for a fixed size, or --min-nodes/--max-nodes with a target.'
      );
    }
    return {
      cpuTarget: undefined,
      maxNodes: undefined,
      memoryTarget: undefined,
      minNodes: undefined,
      mode: 'fixed',
      nodes: normalizeNodeCount(options.nodes, 1, '--nodes', '--nodes'),
      pollingInterval: undefined,
      scaleDownWindow: undefined,
      scaleUpWindow: undefined
    };
  }

  if (options.minNodes === undefined || options.maxNodes === undefined) {
    throw usage(
      'Make a fixed size with --nodes, or autoscale with --min-nodes and --max-nodes.',
      'Pass --nodes 3, or --min-nodes 2 --max-nodes 8 --cpu-target 70.'
    );
  }
  const minNodes = normalizeOptionalInteger(
    options.minNodes,
    1,
    NODE_MAX,
    '--min-nodes',
    '--min-nodes'
  )!;
  const maxNodes = normalizeOptionalInteger(
    options.maxNodes,
    1,
    NODE_MAX,
    '--max-nodes',
    '--max-nodes'
  )!;
  if (minNodes >= maxNodes) {
    throw usage(
      '--min-nodes must be below --max-nodes.',
      'Pass equal bounds as a fixed size with --nodes instead.'
    );
  }
  const cpuTarget = normalizeOptionalInteger(
    options.cpuTarget,
    20,
    90,
    '--cpu-target',
    '--cpu-target'
  );
  const memoryTarget = normalizeOptionalInteger(
    options.memoryTarget,
    20,
    90,
    '--memory-target',
    '--memory-target'
  );
  if (cpuTarget === undefined && memoryTarget === undefined) {
    throw usage(
      'Autoscaling needs a --cpu-target or a --memory-target.',
      'Pass --cpu-target 70, --memory-target 70, or both.'
    );
  }

  return {
    cpuTarget,
    maxNodes,
    memoryTarget,
    minNodes,
    mode: 'autoscale',
    nodes: undefined,
    pollingInterval: normalizeOptionalInteger(
      options.pollingInterval,
      15,
      300,
      '--polling-interval',
      '--polling-interval'
    ),
    scaleDownWindow: normalizeOptionalInteger(
      options.scaleDownWindow,
      0,
      3600,
      '--scale-down-window',
      '--scale-down-window'
    ),
    scaleUpWindow: normalizeOptionalInteger(
      options.scaleUpWindow,
      0,
      3600,
      '--scale-up-window',
      '--scale-up-window'
    )
  };
}

// --- errors ----------------------------------------------------------------

export function usage(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

export function kubernetesError(
  code: string,
  message: string,
  suggestion: string | undefined
): CliError {
  return new CliError(message, {
    code,
    exitCode: EXIT_CODES.general,
    ...(suggestion === undefined ? {} : { suggestion })
  });
}

export function assertClusterSettled(status: string, clusterId: number): void {
  const normalized = toTirStatus(status);
  if (normalized === 'ready' || normalized === 'worker_joined') {
    return;
  }
  throw kubernetesError(
    'TIR_KUBERNETES_NOT_SETTLED',
    `Cluster ${clusterId} is ${normalized}; pools can change once it is worker_joined or ready.`,
    `Check it with \`${formatTirCommand(`kubernetes get ${clusterId}`)}\`.`
  );
}

export function assertKubeconfigReady(status: string, clusterId: number): void {
  const normalized = toTirStatus(status);
  if (normalized === 'ready' || normalized === 'worker_joined') {
    return;
  }
  throw kubernetesError(
    'TIR_NOT_RUNNING',
    `Cluster ${clusterId} is ${normalized}; its kubeconfig is available once it is worker_joined or ready.`,
    `Check it with \`${formatTirCommand(`kubernetes get ${clusterId}`)}\` or wait for it with \`${formatTirCommand(`kubernetes create ... --wait`)}\`.`
  );
}

export interface KubernetesErrorContext {
  clusterId?: number;
  command: string;
  hostname?: string;
  location?: string | null;
  nodePoolId?: number;
  projectId?: string;
  reservedIpId?: number;
}

interface Rewrite {
  code: string;
  message: (context: KubernetesErrorContext) => string;
  pattern: RegExp;
  statuses?: number[];
  suggestion?: (context: KubernetesErrorContext) => string;
}

const CLUSTER_LIST = formatTirCommand('kubernetes list');

const REWRITES: Rewrite[] = [
  {
    code: 'TIR_KUBERNETES_UNAVAILABLE',
    message: (context) =>
      `Kubernetes is not available in ${context.location ?? 'this location'}.`,
    pattern: /tenant cluster is not available in the requested region/i,
    statuses: [412],
    suggestion: () =>
      'Kubernetes is offered in Delhi, Chennai and Chennai3. Pass --location with one of them.'
  },
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      `Kubernetes cluster ${idText(context.clusterId)} was not found in project ${context.projectId ?? '<project>'} (${context.location ?? 'no location'}).`,
    pattern: /tenant cluster not found/i,
    statuses: [404],
    suggestion: () => `Run \`${CLUSTER_LIST}\`.`
  },
  {
    code: 'TIR_KUBERNETES_NAME_TAKEN',
    message: () =>
      'A Kubernetes cluster with this name already exists in this project. A cluster that is being deleted, or has failed and not been deleted, keeps its name.',
    pattern: /tenant cluster with this name already exists/i,
    statuses: [400],
    suggestion: () => `Run \`${CLUSTER_LIST}\` and pick another name.`
  },
  {
    code: 'TIR_KUBERNETES_VERSION_UNAVAILABLE',
    message: () => 'That Kubernetes version is not offered.',
    pattern:
      /invalid tenant k8s version id|kubernetes version is not available/i,
    statuses: [400],
    suggestion: () => `Run \`${formatTirCommand(KUBERNETES_VERSION_LIST)}\`.`
  },
  {
    code: 'TIR_KUBERNETES_VPC_NOT_READY',
    message: () => 'The VPC is not ready for a Kubernetes cluster.',
    pattern:
      /vpc_id and subnet_id are required|vpc not found|vpc is not active|vpc subnet not found/i,
    statuses: [400],
    suggestion: () =>
      `A Kubernetes cluster needs an Active TIR VPC: \`${formatTirCommand('vpc create --name <n> --cidr 10.20.0.0/16 --wait')}\` (billed).`
  },
  {
    code: 'TIR_KUBERNETES_ADDON_UNSUPPORTED',
    message: () =>
      'An add-on has no supported version for that Kubernetes version.',
    pattern: /addon .* has no supported version/i,
    statuses: [412],
    suggestion: () =>
      `Pick another version with \`${formatTirCommand(KUBERNETES_VERSION_LIST)}\`.`
  },
  {
    code: 'TIR_NO_CAPACITY',
    message: () => 'Inventory is temporarily unavailable for this request.',
    pattern: /inventory temporarily unavailable/i,
    statuses: [412],
    suggestion: () =>
      `Try again later, or pick a plan with free capacity from \`${formatTirCommand(KUBERNETES_PLAN_LIST)}\`.`
  },
  {
    code: 'TIR_INSUFFICIENT_CREDIT',
    message: () => 'There is not enough credit for this request.',
    pattern: /insufficient credits/i,
    statuses: [412],
    suggestion: () =>
      'Add credit in the TIR console, then run the command again.'
  },
  {
    code: 'TIR_KUBERNETES_PRECHECK_FAILED',
    message: () =>
      'Could not check credit and capacity for this request, so nothing was changed.',
    pattern:
      /error occurred during launch pre-checks|unable to fetch customer credit balance/i,
    statuses: [400, 412],
    suggestion: () =>
      'Try again in a few minutes; contact support if it keeps failing.'
  },
  {
    code: 'TIR_KUBERNETES_POOL_NAME_TAKEN',
    message: (context) =>
      `A node pool with this name already exists on cluster ${idText(context.clusterId)}.`,
    pattern: /node pool with this name already exists/i,
    statuses: [400],
    suggestion: () => 'Pick another --name.'
  },
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      `Node pool ${idText(context.nodePoolId)} was not found on cluster ${idText(context.clusterId)}.`,
    pattern: /tenant cluster node pool not found/i,
    statuses: [404],
    suggestion: (context) =>
      `Run \`${formatTirCommand(`kubernetes node-pool list ${idText(context.clusterId)}`)}\`.`
  },
  {
    code: 'TIR_KUBERNETES_LAST_POOL',
    message: (context) =>
      `Pool ${idText(context.nodePoolId)} is the cluster's last worker pool.`,
    pattern: /last worker node pool of a cluster cannot be removed/i,
    statuses: [412],
    suggestion: (context) =>
      `Delete the cluster instead: \`${formatTirCommand(`kubernetes delete ${idText(context.clusterId)}`)}\`.`
  },
  {
    code: 'TIR_KUBERNETES_POOL_BUSY',
    message: () => 'The node pool cannot be changed in its current state.',
    pattern:
      /node pool'?s size can only be changed|node pool is scaling|node pool is being resized|labels and taints can only be changed|node pool can only be moved to a committed plan|node pool is autoscaled/i,
    statuses: [400, 412],
    suggestion: (context) =>
      `Check it with \`${formatTirCommand(`kubernetes node-pool get ${idText(context.clusterId)} ${idText(context.nodePoolId)}`)}\`.`
  },
  {
    code: 'TIR_KUBERNETES_AUTOSCALE_UNAVAILABLE',
    message: () =>
      'CPU or memory autoscaling is not available in this region or for this plan.',
    pattern:
      /autoscaling are not available in this region|does not state its vCPUs/i,
    statuses: [412],
    suggestion: () => 'Use a fixed size with --nodes instead.'
  },
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      `Reserved IP ${idText(context.reservedIpId)} is not attached to cluster ${idText(context.clusterId)}.`,
    pattern: /that ip is not attached to this cluster/i,
    statuses: [404]
  },
  {
    code: 'TIR_NOT_FOUND',
    message: () => 'A reserved IP was not found in this project and location.',
    pattern: /reserved ip\(s\) .* were not found/i,
    statuses: [404],
    suggestion: () => `Run \`${formatTirCommand('reserved-ip list')}\`.`
  },
  {
    code: 'TIR_KUBERNETES_IP_UNUSABLE',
    message: () =>
      'A reserved IP cannot be used as a LoadBalancer IP for this cluster.',
    pattern:
      /is a vpc ip and cannot be used|reserved ip .* is already in use|reserved ip .* is already attached to cluster/i,
    statuses: [412]
  },
  {
    code: 'TIR_KUBERNETES_LB_POOL_FAILED',
    message: () =>
      "Could not update the cluster's LoadBalancer IP pool. Nothing was attached. Try again.",
    pattern:
      /could not update the loadbalancer ip pool|no reserve ip pool is configured/i,
    statuses: [412]
  },
  {
    code: 'TIR_KUBERNETES_IP_IN_USE',
    message: () => 'A reserved IP is still in use, so it was not released.',
    pattern:
      /is still in use by the service|could not confirm whether .* is still in use/i,
    statuses: [412],
    suggestion: () =>
      'Delete the Service that uses it from your cluster first, then retry.'
  },
  {
    code: 'TIR_KUBERNETES_NOT_SETTLED',
    message: (context) =>
      `Cluster ${idText(context.clusterId)} is not in a settled state for this change.`,
    pattern:
      /cluster is not in a settled state|node pools can only be changed once the cluster has settled/i,
    statuses: [412]
  },
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      context.hostname === undefined
        ? `Cluster ${idText(context.clusterId)} has no nodes reporting yet.`
        : `Node ${context.hostname} is not in cluster ${idText(context.clusterId)}.`,
    pattern:
      /no nodes found for this tenant cluster|node does not belong to this tenant cluster/i,
    statuses: [404],
    suggestion: (context) =>
      context.hostname === undefined
        ? `Check again once nodes are up with \`${formatTirCommand(`kubernetes get ${idText(context.clusterId)}`)}\`.`
        : `Run \`${formatTirCommand(`kubernetes metric list ${idText(context.clusterId)}`)}\` for its node names.`
  }
];

function idText(id: number | undefined): string {
  return id === undefined ? '<id>' : String(id);
}

// Pools and LoadBalancer addresses are changed through the update permission,
// not the delete permission, so name the one the command needs.
const UPDATE_COMMANDS = new Set([
  'node-pool-create',
  'node-pool-scale',
  'node-pool-update',
  'node-pool-delete',
  'reserved-ip-attach',
  'reserved-ip-detach'
]);

function permissionHint(command: string): string {
  if (command === 'create') {
    return 'This command needs the Kubernetes create permission in the project.';
  }
  if (command === 'delete') {
    return 'This command needs the Kubernetes delete permission in the project.';
  }
  return UPDATE_COMMANDS.has(command)
    ? 'This command needs the Kubernetes update permission in the project.'
    : 'This command needs the Kubernetes read permission in the project.';
}

// Rewrites the domain texts this product knows; everything else passes through
// with "Tenant cluster" made public. Control flow never depends on the text.
export function explainKubernetesError(
  error: unknown,
  context: KubernetesErrorContext
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  const text = `${tirApiText(error)} ${error.message}`;
  const status = error.httpStatus;
  const match = REWRITES.find(
    (rule) =>
      (rule.statuses === undefined ||
        (status !== undefined && rule.statuses.includes(status))) &&
      rule.pattern.test(text)
  );
  if (match !== undefined) {
    return rebuildError(error, {
      code: match.code,
      message: match.message(context),
      suggestion: match.suggestion?.(context)
    });
  }

  if (status === 403) {
    return rebuildError(error, {
      code: error.code,
      details: [...error.details, permissionHint(context.command)],
      suggestion: error.suggestion
    });
  }

  const renamed = error.message.replace(
    /tenant cluster/gi,
    'Kubernetes cluster'
  );
  return renamed === error.message
    ? error
    : rebuildError(error, {
        code: error.code,
        message: renamed,
        suggestion: error.suggestion
      });
}
