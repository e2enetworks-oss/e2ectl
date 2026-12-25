// Turning the API's cluster, pool, node and metric replies into the objects
// every command prints.
import { toTirStatus } from '../api.js';
import type { TirPostCommitBehavior } from '../notebook/index.js';
import type {
  TirKubernetesApiAutoscaling,
  TirKubernetesApiCluster,
  TirKubernetesApiClusterHealth,
  TirKubernetesApiCommittedInfo,
  TirKubernetesApiMonitorNode,
  TirKubernetesApiNode,
  TirKubernetesApiNodePool,
  TirKubernetesApiSkuDetails,
  TirKubernetesApiSkuSpecs,
  TirKubernetesApiTrigger,
  TirKubernetesApiVpc,
  TirKubernetesCluster,
  TirKubernetesCommitment,
  TirKubernetesLabel,
  TirKubernetesMetricNode,
  TirKubernetesNode,
  TirKubernetesNodePool,
  TirKubernetesNodePoolSize,
  TirKubernetesPlan,
  TirKubernetesTaint,
  TirKubernetesVpc
} from './types.js';

const KEY_PREFIX = 'node.e2enetworks.com/';

export function toTirKubernetesCluster(
  raw: TirKubernetesApiCluster,
  detail: boolean
): TirKubernetesCluster {
  const nodePools = (raw.node_pools ?? []).map(toTirKubernetesNodePool);
  const cluster: TirKubernetesCluster = {
    control_plane_nodes: raw.control_plane_replicas ?? 0,
    created_at: raw.created_at ?? null,
    failed_node_pool_ids: nodePools
      .filter((pool) => pool.role === 'worker' && pool.status === 'failed')
      .map((pool) => pool.id),
    id: raw.id,
    location: raw.region ?? null,
    name: raw.name,
    node_pools: nodePools,
    ready_worker_nodes: raw.ready_workers ?? 0,
    status: toTirStatus(raw.status),
    version: raw.tenant_k8s_version ?? null,
    vpc: toVpc(raw.vpc),
    worker_nodes: raw.worker_replicas ?? 0
  };

  if (detail) {
    cluster.api_server_endpoint = raw.api_server_endpoint ?? null;
    cluster.version_id = raw.tenant_k8s_version_id ?? null;
    cluster.nodes = (raw.nodes ?? []).map(toTirKubernetesNode);
  }

  return cluster;
}

function toVpc(
  raw: TirKubernetesApiVpc | null | undefined
): TirKubernetesVpc | null {
  if (raw === null || raw === undefined) {
    return null;
  }

  return {
    cidr: raw.cidr ?? null,
    id: raw.vpc_id ?? null,
    name: raw.name ?? null,
    subnet:
      raw.subnet === null || raw.subnet === undefined
        ? null
        : {
            cidr: raw.subnet.cidr ?? null,
            id: raw.subnet.subnet_id ?? null,
            name: raw.subnet.name ?? null
          }
  };
}

export function toTirKubernetesNodePool(
  raw: TirKubernetesApiNodePool
): TirKubernetesNodePool {
  const plan = toPlan(raw.sku_details);
  const autoscaling = raw.autoscaling;
  const dynamic =
    autoscaling !== null &&
    autoscaling !== undefined &&
    (autoscaling.max_replicas ?? 0) > (autoscaling.min_replicas ?? 0);

  return {
    autoscaling: dynamic
      ? {
          max_nodes: autoscaling.max_replicas ?? 0,
          min_nodes: autoscaling.min_replicas ?? 0
        }
      : null,
    commitment: toCommitment(plan?.billing_type ?? null, raw.committed_info),
    created_at: raw.created_at ?? null,
    id: raw.id,
    labels: toLabels(raw.labels),
    name: raw.name,
    nodes: raw.replicas ?? 0,
    plan,
    ready_nodes: raw.ready_replicas ?? 0,
    role: toPoolRole(raw.role),
    status: toTirStatus(raw.status ?? ''),
    taints: toTaints(raw.taints)
  };
}

function toPoolRole(
  role: string | null | undefined
): 'control_plane' | 'worker' {
  return role === 'control_plane' || role === 'master'
    ? 'control_plane'
    : 'worker';
}

function toNodeRole(
  role: string | null | undefined
): 'control_plane' | 'worker' {
  return role === 'control_plane' || role === 'master'
    ? 'control_plane'
    : 'worker';
}

function toPlan(
  raw: TirKubernetesApiSkuDetails | null | undefined
): TirKubernetesPlan | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const specs = raw.specs ?? {};
  const price = raw.plan ?? null;

  return {
    billing_type: billingTypeOf(price?.sku_type),
    committed_days: n(price?.committed_days),
    currency: n(price?.currency),
    gpu: gpuOf(specs),
    memory: memoryText(specs.memory),
    name: n(specs.name),
    plan_id: n(price?.sku_item_price_id),
    price: n(price?.unit_price),
    series: n(specs.series),
    vcpu: countOf(specs.cpu)
  };
}

function gpuOf(
  specs: TirKubernetesApiSkuSpecs
): { count: number; type: string | null } | null {
  const count = countOf(specs.gpu);
  return count === null || count === 0
    ? null
    : { count, type: n(specs.gpu_card_type) };
}

function billingTypeOf(
  skuType: string | null | undefined
): 'committed' | 'hourly' | null {
  if (skuType === 'committed') {
    return 'committed';
  }
  return skuType === 'hourly' ? 'hourly' : null;
}

function toCommitment(
  billingType: 'committed' | 'hourly' | null,
  info: TirKubernetesApiCommittedInfo | null | undefined
): TirKubernetesCommitment | null {
  if (billingType !== 'committed') {
    return null;
  }

  return {
    end_date: info?.end_date ?? null,
    next_plan_id: info?.next_sku_item_price?.plan?.sku_item_price_id ?? null,
    post_commit_behavior: policyOf(info?.updation_policy)
  };
}

function policyOf(
  policy: string | null | undefined
): TirPostCommitBehavior | null {
  if (policy === 'auto_renew') {
    return 'auto-renew';
  }
  if (policy === 'convert_to_hourly_billing') {
    return 'hourly';
  }
  if (policy === 'auto_terminate') {
    return 'delete';
  }
  return null;
}

export function toTirKubernetesNode(
  raw: TirKubernetesApiNode
): TirKubernetesNode {
  return {
    hostname: raw.hostname ?? null,
    id: raw.id,
    ip: raw.ip ?? null,
    kubernetes_ready: raw.k8s_ready === true,
    message: raw.status_message ?? null,
    node_pool_id: raw.node_pool_id ?? null,
    role: toNodeRole(raw.role),
    state: toTirStatus(raw.state ?? '')
  };
}

function toLabels(
  labels: { key: string; value: string }[] | null | undefined
): TirKubernetesLabel[] {
  return (labels ?? []).map((label) => ({
    key: prefixedKey(label.key),
    value: label.value
  }));
}

function toTaints(
  taints:
    { effect: string; key: string; value?: string | null }[] | null | undefined
): TirKubernetesTaint[] {
  return (taints ?? []).map((taint) => ({
    effect: taint.effect,
    key: prefixedKey(taint.key),
    value: taint.value ?? ''
  }));
}

// The stored key has no prefix; users see the key pods select on.
function prefixedKey(key: string): string {
  return key.startsWith(KEY_PREFIX) ? key : `${KEY_PREFIX}${key}`;
}

function memoryText(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      return null;
    }
    return /^\d+$/.test(trimmed) ? `${trimmed}GB` : trimmed;
  }
  return `${value}GB`;
}

function countOf(value: number | string | null | undefined): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

export function toMetricNode(
  raw: TirKubernetesApiMonitorNode
): TirKubernetesMetricNode {
  return {
    cpu_utilization: raw.cpu_utilization ?? null,
    disk_utilization: raw.disk_utilization ?? null,
    gpu_metrics: raw.gpu_metrics ?? null,
    gpu_performance_metrics: raw.gpu_performance_metrics ?? null,
    hostname: raw.hostname,
    load_average: raw.load_average ?? null,
    memory_utilization: raw.memory_utilization ?? null,
    pool_name: raw.pool_name ?? null,
    role: raw.role ?? '',
    state: toTirStatus(raw.state ?? ''),
    total_gpu: raw.total_gpu ?? 0,
    total_gpu_memory: raw.total_gpu_memory ?? 0,
    uptime: raw.uptime ?? null
  };
}

export function toClusterHealth(
  raw: TirKubernetesApiClusterHealth | null | undefined
): TirKubernetesApiClusterHealth {
  const health = raw ?? {};
  return {
    gpu_metrics: n(health.gpu_metrics),
    gpu_performance_metrics: n(health.gpu_performance_metrics),
    metrics: n(health.metrics),
    nodes_role_count: n(health.nodes_role_count),
    nodes_state_count: n(health.nodes_state_count),
    provisioned_cpu: n(health.provisioned_cpu),
    ready_nodes: n(health.ready_nodes),
    total_disk: n(health.total_disk),
    total_gpu: n(health.total_gpu),
    total_gpu_memory: n(health.total_gpu_memory),
    total_memory: n(health.total_memory),
    total_nodes: n(health.total_nodes)
  };
}

// The one null rule for optional API fields.
function n<T>(value: T | null | undefined): T | null {
  return value ?? null;
}

export function poolSize(
  autoscaling: TirKubernetesApiAutoscaling | null
): TirKubernetesNodePoolSize {
  const triggers = autoscaling?.triggers ?? [];
  const live = autoscaling?.live ?? null;
  return {
    cpu_target: triggerTarget(triggers, 'cpu'),
    live:
      live === null
        ? null
        : {
            desired_nodes: n(live.desired_replicas),
            message: n(live.message),
            metrics_unavailable: n(live.metrics_unavailable),
            ready: n(live.scaled_object_ready),
            ready_nodes: n(live.ready_replicas)
          },
    max_nodes: n(autoscaling?.max_replicas),
    memory_target: triggerTarget(triggers, 'memory'),
    min_nodes: n(autoscaling?.min_replicas),
    polling_interval: n(autoscaling?.polling_interval_seconds),
    scale_down_window: n(autoscaling?.scale_down_stabilization_window_seconds),
    scale_up_window: n(autoscaling?.scale_up_stabilization_window_seconds)
  };
}

function triggerTarget(
  triggers: TirKubernetesApiTrigger[],
  type: string
): number | null {
  return (
    triggers.find((trigger) => trigger.type === type)
      ?.target_utilization_percent ?? null
  );
}
