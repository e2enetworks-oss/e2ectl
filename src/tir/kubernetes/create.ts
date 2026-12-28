// Checks and request bodies for creating a cluster and adding a node pool.
import { formatTirCommand, toTirStatus } from '../api.js';
import type { TirVpcItem } from '../vpc/index.js';
import { chargeBody, requireSkuId } from './billing.js';
import {
  committedPolicy,
  kubernetesError,
  nextPlanIdForConvert,
  normalizeNodeCount,
  usage,
  type CommittedChoice,
  type HourlyPlanChoice,
  type PoolBilling
} from './checks.js';
import type { TirKubernetesApiCluster } from './types.js';

export const VPC_PREREQUISITE = `Create one: \`${formatTirCommand('vpc create --name <n> --cidr 10.20.0.0/16 --wait')}\` (billed).`;
export const GPU_WARNING = 'GPU nodes will bill but cannot run GPU pods.';

export function normalizeControlPlaneNodes(value: string | undefined): number {
  const nodes = normalizeNodeCount(
    value,
    3,
    '--control-plane-nodes',
    '--control-plane-nodes'
  );
  if (![1, 3, 5].includes(nodes)) {
    throw usage(
      '--control-plane-nodes must be 1, 3 or 5.',
      'Pass --control-plane-nodes 3.'
    );
  }
  return nodes;
}

export function checkVpc(
  vpc: { item: TirVpcItem; subnet_id: number | null },
  vpcId: number
): void {
  if (toTirStatus(vpc.item.status) !== 'active') {
    throw kubernetesError(
      'TIR_KUBERNETES_VPC_NOT_READY',
      `VPC ${vpcId} is ${vpc.item.status}; it must be Active.`,
      `Wait for it with \`${formatTirCommand(`vpc get ${vpcId}`)}\`. ${VPC_PREREQUISITE}`
    );
  }
  if (vpc.subnet_id === null) {
    throw usage(
      `VPC ${vpcId} has no subnet.`,
      'The selected VPC has no available subnet.'
    );
  }
}

interface CreateBodyInput {
  controlBilling: PoolBilling;
  controlCommitted: CommittedChoice | undefined;
  controlNodes: number;
  controlPlan: HourlyPlanChoice;
  labels: { key: string; value: string }[];
  name: string;
  poolBilling: PoolBilling;
  poolCommitted: CommittedChoice | undefined;
  poolName: string;
  poolPlan: HourlyPlanChoice;
  poolNodes: number;
  taints: { effect: string; key: string; value: string }[];
  versionId: number;
  vpc: { item: TirVpcItem; subnet_id: number | null };
  vpcId: number;
}

export function buildCreateBody(
  input: CreateBodyInput
): Record<string, unknown> {
  return {
    ...(input.controlCommitted === undefined
      ? {}
      : {
          control_plane_committed_instance_policy: committedPolicy(
            input.controlCommitted.postCommitBehavior
          ),
          control_plane_next_sku_item_price_id: nextPlanIdForConvert(
            input.controlCommitted,
            input.controlPlan.item.hourly?.plan_id ?? null
          )
        }),
    control_plane_replicas: input.controlNodes,
    control_plane_sku_id: requireSkuId(input.controlPlan),
    control_plane_sku_item_price_id:
      input.controlBilling.committedPlanId ?? input.controlPlan.planId,
    name: input.name,
    subnet_id: input.vpc.subnet_id,
    tenant_k8s_version_id: input.versionId,
    vpc_id: input.vpcId,
    worker_pools: [
      {
        ...(input.poolCommitted === undefined
          ? {}
          : {
              committed_instance_policy: committedPolicy(
                input.poolCommitted.postCommitBehavior
              ),
              next_sku_item_price_id: nextPlanIdForConvert(
                input.poolCommitted,
                input.poolPlan.item.hourly?.plan_id ?? null
              )
            }),
        labels: input.labels,
        name: input.poolName,
        replicas: input.poolNodes,
        sku_id: requireSkuId(input.poolPlan),
        sku_item_price_id:
          input.poolBilling.committedPlanId ?? input.poolPlan.planId,
        taints: input.taints
      }
    ]
  };
}

export function poolCreateQuestions(
  committed: CommittedChoice | undefined,
  nodes: number,
  gpuWithoutOperator: boolean
): string | undefined {
  const parts = [
    chargeBody(committed === undefined ? [] : [{ choice: committed, nodes }]),
    gpuWithoutOperator ? GPU_WARNING : undefined
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? undefined : `${parts.join(' ')} Continue?`;
}

interface PoolCreateBodyInput {
  billing: PoolBilling;
  committed: CommittedChoice | undefined;
  hourly: HourlyPlanChoice;
  labels: { key: string; value: string }[];
  name: string;
  nodes: number;
  taints: { effect: string; key: string; value: string }[];
}

export function buildPoolCreateBody(
  input: PoolCreateBodyInput
): Record<string, unknown> {
  const base = {
    labels: input.labels,
    name: input.name,
    replicas: input.nodes,
    sku_id: requireSkuId(input.hourly),
    sku_item_price_id: input.billing.committedPlanId ?? input.hourly.planId,
    taints: input.taints
  };
  if (input.committed === undefined) {
    return base;
  }
  return {
    ...base,
    committed_instance_policy: committedPolicy(
      input.committed.postCommitBehavior
    ),
    next_sku_item_price_id: nextPlanIdForConvert(
      input.committed,
      input.hourly.item.hourly?.plan_id ?? null
    )
  };
}

export function hasGpuOperator(raw: TirKubernetesApiCluster): boolean {
  return (raw.addons ?? []).some((addon) =>
    (addon.addon_service_name ?? '').includes('gpu-operator')
  );
}
