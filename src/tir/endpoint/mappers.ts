// API endpoint records to the items and fields the commands return.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { toTirStatus } from '../api.js';
import { buildEndpointUrl } from './checks.js';
import type {
  TirEndpointAlertAttachment,
  TirEndpointApiItem,
  TirEndpointAsyncConfig,
  TirEndpointCommitted,
  TirEndpointItem,
  TirEndpointPlan,
  TirEndpointReplica,
  TirEndpointReplicaEvent,
  TirEndpointVpcIp
} from './types.js';

// eslint-disable-next-line eslint/complexity
export function toItem(
  raw: TirEndpointApiItem,
  credentials: ResolvedTirCredentials,
  detail: boolean,
  showEnv = false
): TirEndpointItem {
  const plan = toPlan(raw);
  const replicas = {
    committed: numberOr(raw.committed_replicas) ?? 0,
    desired:
      numberOr(raw.current_replica_state?.total_replicas) ??
      numberOr(raw.replica) ??
      0,
    running: numberOr(raw.current_replica_state?.running_replicas) ?? 0
  };
  const auto = raw.auto_scale_policy;
  // A private-cluster or internal-service endpoint has no public address.
  const url =
    (raw.private_cloud_id === undefined || raw.private_cloud_id === null) &&
    raw.custom_endpoint_details?.service_type !== 'internal'
      ? buildEndpointUrl(credentials.location, credentials.project_id, raw.id)
          .url
      : null;
  const base: TirEndpointItem = {
    async_enabled: raw.async_enabled === true,
    auto_scale: {
      enabled: raw.is_auto_scale_enabled === true,
      max: numberOr(auto?.max_replicas) ?? replicas.desired,
      min: numberOr(auto?.min_replicas) ?? replicas.desired
    },
    framework: raw.framework ?? null,
    id: raw.id,
    message: raw.message ?? null,
    name: raw.name,
    plan,
    replicas,
    status: normalizedStatus(raw) || null,
    url
  };
  if (detail) {
    const served = servedModel(raw);
    return {
      ...base,
      committed: toCommitted(raw),
      created_at: raw.created_at ?? null,
      curl_examples: raw.curl_examples ?? [],
      env: readEnv(raw, showEnv),
      sample_request:
        url === null || served === null ? null : sampleRequest(url, served),
      served_model: served,
      storage: toStorage(raw),
      updated_at: raw.updated_at ?? null,
      vpc_ips: readVpcIps(raw)
    };
  }
  return base;
}

function sampleRequest(url: string, model: string): string {
  return `curl ${url}/v1/chat/completions -H "Authorization: Bearer <auth-token>" -H 'Content-Type: application/json' -d '{"model": "${model}", "messages": [{"role": "user", "content": "Hello"}]}'`;
}

// The name vLLM and SGLang serve the model under, as the console's sample
// request uses it: the mount path for a repository, peft-model for an adapter,
// else the Hugging Face id.
function servedModel(raw: TirEndpointApiItem): string | null {
  if (raw.framework !== 'vllm' && raw.framework !== 'sglang') {
    return null;
  }
  const hfId = raw.detailed_info?.hugging_face_id;
  if (typeof hfId !== 'string' || hfId === '') {
    return '/mnt/models';
  }
  return raw.detailed_info?.model_serve_type === 'peft-model'
    ? 'peft-model'
    : hfId;
}

export function normalizedStatus(raw: TirEndpointApiItem): string {
  return typeof raw.status === 'string' ? toTirStatus(raw.status) : '';
}

// eslint-disable-next-line eslint/complexity
export function toPlan(raw: TirEndpointApiItem): TirEndpointPlan {
  const plan = raw.sku_details?.plan;
  const specs = raw.sku_details?.specs;
  return {
    cpu: numberOr(specs?.cpu) ?? null,
    currency: plan?.currency ?? null,
    gpu: specs?.gpu_card_type ?? null,
    gpu_count: numberOr(specs?.gpu) || null,
    memory_gb: numberOr(specs?.memory) ?? null,
    price_per_hour: numberOr(plan?.unit_price) ?? null,
    sku_item_price_id: numberOr(plan?.sku_item_price_id) ?? null,
    sku_type: plan?.sku_type ?? null
  };
}

// Committed by the endpoint's current plan, as the console decides.
// committed_info is the latest term record of any plan,
// so it stays after a term ends on hourly billing.
export function isCommitted(raw: TirEndpointApiItem): boolean {
  return raw.sku_details?.plan?.sku_type === 'committed';
}

export function toCommitted(
  raw: TirEndpointApiItem
): TirEndpointCommitted | null {
  const info = raw.committed_info;
  if (info === undefined || info === null || !isCommitted(raw)) {
    return null;
  }
  return {
    end_up_to: info.end_date ?? null,
    renewal: policyToCli(info.updation_policy)
  };
}

function policyToCli(value: string | null | undefined): string | null {
  switch (value) {
    case 'auto_terminate':
      return 'delete';
    case 'convert_to_hourly_billing':
      return 'hourly';
    case 'auto_renew':
      return 'auto-renew';
    default:
      return value ?? null;
  }
}

function toStorage(raw: TirEndpointApiItem): {
  disk_size_gb: number | null;
  type: string;
} {
  const resourceDetails = raw.custom_endpoint_details?.resource_details;
  const disk =
    typeof resourceDetails === 'object' && resourceDetails !== null
      ? numberOr((resourceDetails as Record<string, unknown>).disk_size)
      : undefined;
  return {
    disk_size_gb: disk ?? numberOr(raw.disk_size) ?? null,
    type: raw.storage_type ?? ''
  };
}

function readEnv(
  raw: TirEndpointApiItem,
  showEnv: boolean
): { key: string; value: string | null }[] {
  const resourceDetails = raw.custom_endpoint_details?.resource_details;
  const list =
    typeof resourceDetails === 'object' && resourceDetails !== null
      ? (resourceDetails as Record<string, unknown>).env_variables
      : undefined;
  if (!Array.isArray(list)) {
    return [];
  }
  return list
    .filter(
      (entry): entry is { key: string; value?: unknown } =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as Record<string, unknown>).key === 'string' &&
        (entry as Record<string, unknown>).key !== 'E2E_TIR_AUTH_TOKEN' &&
        (entry as Record<string, unknown>).key !== 'E2E_TIR_API_KEY'
    )
    .map((entry) => ({
      key: entry.key,
      value: showEnv && typeof entry.value === 'string' ? entry.value : null
    }));
}

export function toAlertAttachment(
  row: Record<string, unknown>
): TirEndpointAlertAttachment {
  const alert = (row.alert ?? {}) as Record<string, unknown>;
  return {
    alert_id: numberOr(row.alert_id) ?? numberOr(alert.id) ?? 0,
    attachment_id: numberOr(row.id) ?? 0,
    ...(typeof row.alias === 'string' ? { alias: row.alias } : {})
  };
}

export function toReplicaEvents(value: unknown): TirEndpointReplicaEvent[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter(
      (event): event is Record<string, unknown> =>
        typeof event === 'object' && event !== null
    )
    .map((event) => ({
      age: stringField(event.age) || null,
      message: stringField(event.message) || null,
      reason: stringField(event.reason) || null,
      type: stringField(event.type) || null
    }));
}

export function toReplica(row: Record<string, unknown>): TirEndpointReplica {
  return {
    name: stringField(row.name) || stringField(row.pod_name),
    node: stringField(row.node_name) || null,
    status: replicaPhase(row)
  };
}

// A worker's status is an object whose phase is the state to show; the
// node name is returned only for a private cluster.
function replicaPhase(row: Record<string, unknown>): string | null {
  const status = row.status;
  const phase =
    typeof status === 'string'
      ? status
      : typeof status === 'object' && status !== null
        ? stringField((status as Record<string, unknown>).phase)
        : stringField(row.phase);
  return phase === '' ? null : toTirStatus(phase);
}

export function toAsyncConfig(
  row: Record<string, unknown>
): TirEndpointAsyncConfig {
  const routes = Array.isArray(row.async_target_routes)
    ? (row.async_target_routes as Record<string, unknown>[]).map(
        (route) =>
          `${stringField(route.route_name)}:${stringField(route.route_value)}`
      )
    : [];
  return {
    concurrent_workers: numberOr(row.async_concurrent_workers) ?? null,
    dataset_id: numberOr(row.async_dataset_id) ?? null,
    enabled: row.async_enabled === true,
    queues: routes
  };
}

export function stringField(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function numberOr(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

export function readVpcIps(raw: TirEndpointApiItem): TirEndpointVpcIp[] {
  const rows: unknown[] = Array.isArray(raw.vpc_ips) ? raw.vpc_ips : [];
  return rows.map((value) => {
    const row = asRecord(value);
    const details = asRecord(row.vpc_details);
    return {
      connection_status:
        toTirStatus(stringField(row.connection_status)) || null,
      egress_ip: stringField(row.egress_ip) || null,
      id: numberOr(row.id) ?? 0,
      ip_address: stringField(row.ip_address) || null,
      name: stringField(details.name) || null
    };
  });
}
