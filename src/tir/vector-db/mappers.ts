// API rows to the printed vector database, snapshot, plan and credential
// shapes.
import { toTirStatus } from '../api.js';
import type {
  TirVectorDbApiItem,
  TirVectorDbApiPrice,
  TirVectorDbApiSnapshot,
  TirVectorDbCredentialItem,
  TirVectorDbCustomSku,
  TirVectorDbDetailItem,
  TirVectorDbListItem,
  TirVectorDbPlan,
  TirVectorDbSnapshotItem
} from './types.js';

export function toListVectorDbItem(
  raw: TirVectorDbApiItem
): TirVectorDbListItem {
  return {
    created_at: raw.created_at ?? null,
    dashboard_url: raw.dashboard_url ?? '',
    disk_size_gb: toNumber(raw.disk_size),
    id: raw.id,
    name: raw.name,
    status: toTirStatus(raw.status ?? ''),
    type: raw.vectordb_type ?? 'Qdrant',
    updated_at: raw.updated_at ?? null
  };
}

export function toDetailVectorDbItem(
  raw: TirVectorDbApiItem
): TirVectorDbDetailItem {
  const isPrivate =
    raw.private_cloud_id !== null && raw.private_cloud_id !== undefined;
  return {
    cluster_type: isPrivate ? 'private' : 'e2e',
    created_at: raw.created_at ?? null,
    custom_sku: isPrivate ? toCustomSku(raw.custom_sku) : null,
    dashboard_url: raw.dashboard_url ?? '',
    disk_size_gb: toNumber(raw.disk_size),
    endpoint_url: raw.endpoint_url ?? null,
    id: raw.id,
    location: raw.location ?? null,
    name: raw.name,
    node_count: toNumber(raw.replicas),
    plan: isPrivate ? null : toPlan(raw),
    private_cloud_name: raw.private_cloud_name ?? null,
    status: toTirStatus(raw.status ?? ''),
    type: raw.vectordb_type ?? 'Qdrant',
    updated_at: raw.updated_at ?? null
  };
}

export function toSnapshotItem(
  raw: TirVectorDbApiSnapshot
): TirVectorDbSnapshotItem {
  return {
    id: raw.id,
    name: `Snapshot-${raw.id}`,
    restoring: raw.restoring_status === true,
    snapshot_time: raw.snapshot_time ?? null,
    status: toTirStatus(raw.status ?? '')
  };
}

export function toCredentialItem(
  raw: TirVectorDbApiItem & {
    api_key?: string | null;
    read_only_api_key?: string | null;
  }
): TirVectorDbCredentialItem {
  return {
    api_key: raw.api_key ?? '',
    dashboard_url: raw.dashboard_url ?? '',
    endpoint_url: raw.endpoint_url ?? null,
    read_only_api_key: raw.read_only_api_key ?? ''
  };
}

function toPlan(raw: TirVectorDbApiItem): TirVectorDbPlan | null {
  const specs = raw.sku_details?.specs;
  const price = raw.sku_details?.plan;
  if (specs === undefined || specs === null) {
    return price === undefined || price === null
      ? null
      : toPlanFromPrice(price);
  }
  return toPlanFromSpecs(specs, price);
}

function toPlanFromSpecs(
  specs: NonNullable<NonNullable<TirVectorDbApiItem['sku_details']>['specs']>,
  price: TirVectorDbApiPrice | null | undefined
): TirVectorDbPlan {
  return {
    currency: price?.currency ?? null,
    gpu: toNumber(specs.gpu) ?? 0,
    gpu_memory_gb: toNumber(specs.gpu_memory) ?? 0,
    memory_gb: toNumber(specs.memory),
    name: specs.name ?? null,
    plan_id: toNumber(price?.sku_item_price_id),
    series: specs.series ?? null,
    sku_type: price?.sku_type ?? null,
    unit_price: toNumber(price?.unit_price),
    vcpu: toNumber(specs.cpu)
  };
}

function toPlanFromPrice(price: TirVectorDbApiPrice): TirVectorDbPlan {
  return {
    currency: price.currency ?? null,
    gpu: 0,
    gpu_memory_gb: 0,
    memory_gb: null,
    name: null,
    plan_id: toNumber(price.sku_item_price_id),
    series: null,
    sku_type: price.sku_type ?? null,
    unit_price: toNumber(price.unit_price),
    vcpu: null
  };
}

function toCustomSku(
  raw: TirVectorDbApiItem['custom_sku']
): TirVectorDbCustomSku | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  return {
    memory_gb: toNumber(raw.memory_gb ?? raw.memory),
    vcpu: toNumber(raw.vcpu ?? raw.cpu)
  };
}

export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
