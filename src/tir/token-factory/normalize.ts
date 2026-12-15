import { isRecord } from '../../core/guards.js';
import { toTirStatus } from '../api.js';
import type {
  JsonRecord,
  TirTokenFactoryAccount,
  TirTokenFactoryAnalytics,
  TirTokenFactoryAnalyticsModel,
  TirTokenFactoryAnalyticsPoint,
  TirTokenFactoryAnalyticsTotals,
  TirTokenFactoryApiAccount,
  TirTokenFactoryApiAnalytics,
  TirTokenFactoryApiCreatedKey,
  TirTokenFactoryApiKey,
  TirTokenFactoryApiMetrics,
  TirTokenFactoryApiModel,
  TirTokenFactoryBillableParameter,
  TirTokenFactoryCost,
  TirTokenFactoryCreatedKey,
  TirTokenFactoryKey,
  TirTokenFactoryMetrics,
  TirTokenFactoryMetricsPoint,
  TirTokenFactoryMetricsSummary,
  TirTokenFactoryModel,
  TirTokenFactoryModelInfo,
  TirTokenFactoryPricing
} from './types.js';

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

export function asRecord(value: unknown): JsonRecord | undefined {
  return isRecord(value) ? value : undefined;
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

// The model list and get print the same object; internal and inactive
// models are removed before this runs.
export function toModel(value: TirTokenFactoryApiModel): TirTokenFactoryModel {
  return {
    additional_info: toModelInfo(value.additional_info),
    author: asString(value.author) ?? null,
    base_url: asString(value.base_url) ?? null,
    billable_model_parameters: asArray(value.billable_model_parameters)
      .map(toBillableParameter)
      .filter((parameter) => parameter.parameter !== ''),
    category: asString(value.category) ?? null,
    description: asString(value.description) ?? null,
    display_name: asString(value.display_name) ?? null,
    icon: asString(value.icon) ?? null,
    id: asNumber(value.id) ?? null,
    is_active: asBoolean(value.is_active) ?? true,
    is_internal: asBoolean(value.is_internal) ?? false,
    name: typeof value.name === 'string' ? value.name : '',
    url_info: asRecord(value.url_info) ?? {}
  };
}

function toModelInfo(value: unknown): TirTokenFactoryModelInfo {
  const record = asRecord(value);
  if (record === undefined) {
    return {};
  }

  const info: TirTokenFactoryModelInfo = {};
  const contextWindow = asNumber(record.context_window);
  if (contextWindow !== undefined) {
    info.context_window = contextWindow;
  }
  const maxOutput = asNumber(record.max_output_tokens);
  if (maxOutput !== undefined) {
    info.max_output_tokens = maxOutput;
  }
  const quantization = asString(record.quantization);
  if (quantization !== undefined) {
    info.quantization = quantization;
  }
  const tpmLimit = asNumber(record.tpm_limit);
  if (tpmLimit !== undefined) {
    info.tpm_limit = tpmLimit;
  }
  const capabilities = toCapabilities(record.capabilities);
  if (capabilities !== undefined) {
    info.capabilities = capabilities;
  }
  return info;
}

function toCapabilities(value: unknown): Record<string, boolean> | undefined {
  const record = asRecord(value);
  if (record === undefined) {
    return undefined;
  }

  const capabilities: Record<string, boolean> = {};
  for (const [name, entry] of Object.entries(record)) {
    if (typeof entry === 'boolean') {
      capabilities[name] = entry;
    }
  }
  return capabilities;
}

function toBillableParameter(value: unknown): TirTokenFactoryBillableParameter {
  const record = asRecord(value) ?? {};
  return {
    description: asString(record.description) ?? null,
    display_name: asString(record.display_name) ?? null,
    id: asNumber(record.id) ?? null,
    parameter: asString(record.parameter) ?? '',
    pricing: toPricing(record.pricing)
  };
}

function toPricing(value: unknown): TirTokenFactoryPricing {
  const record = asRecord(value);
  if (record === undefined) {
    return {};
  }

  const pricing: TirTokenFactoryPricing = {};
  const currency = asString(record.currency);
  if (currency !== undefined) {
    pricing.currency = currency;
  }
  const cost = asNumber(record.cost_per_n_params);
  if (cost !== undefined) {
    pricing.cost_per_n_params = cost;
  }
  const nParams = asNumber(record.n_params);
  if (nParams !== undefined) {
    pricing.n_params = nParams;
  }
  const perUnit = asNumber(record.param_count_per_unit_currency);
  if (perUnit !== undefined) {
    pricing.param_count_per_unit_currency = perUnit;
  }
  return pricing;
}

export function toKey(value: TirTokenFactoryApiKey): TirTokenFactoryKey {
  return {
    block_reason: asString(value.block_reason) ?? '',
    blocked_by: toBlockedBy(value.blocked_by),
    created_at: asString(value.created_at) ?? null,
    display: asString(value.display) ?? null,
    expires_at: asString(value.expires_at) ?? null,
    id: asString(value.id) ?? '',
    name: asString(value.name) ?? '',
    status: toTirStatus(asString(value.status) ?? '')
  };
}

function toBlockedBy(value: unknown): 'project' | 'support' | null {
  const blockedBy = asString(value);
  return blockedBy === 'project' || blockedBy === 'support' ? blockedBy : null;
}

export function toCreatedKey(
  value: TirTokenFactoryApiCreatedKey
): TirTokenFactoryCreatedKey {
  return {
    ...toKey(value),
    base_url: asString(value.base_url) ?? null,
    key: asString(value.key) ?? ''
  };
}

export function toAnalytics(
  value: TirTokenFactoryApiAnalytics
): TirTokenFactoryAnalytics {
  return {
    bucket_seconds: asNumber(value.bucket_seconds) ?? 0,
    from: asNumber(value.from) ?? 0,
    models: asArray(value.models).map(toAnalyticsModel),
    points: asArray(value.points).map(toAnalyticsPoint),
    previous: toAnalyticsTotals(value.previous),
    to: asNumber(value.to) ?? 0,
    totals: toAnalyticsTotals(value.totals)
  };
}

function toAnalyticsTotals(value: unknown): TirTokenFactoryAnalyticsTotals {
  const record = asRecord(value) ?? {};
  return {
    cached_tokens: asNumber(record.cached_tokens) ?? 0,
    completion_tokens: asNumber(record.completion_tokens) ?? 0,
    errors: asNumber(record.errors) ?? 0,
    prompt_tokens: asNumber(record.prompt_tokens) ?? 0,
    requests: asNumber(record.requests) ?? 0,
    tokens: asNumber(record.tokens) ?? 0
  };
}

function toAnalyticsPoint(value: unknown): TirTokenFactoryAnalyticsPoint {
  const record = asRecord(value) ?? {};
  return {
    completion_tokens: asNumber(record.completion_tokens) ?? 0,
    prompt_tokens: asNumber(record.prompt_tokens) ?? 0,
    requests: asNumber(record.requests) ?? 0,
    t: asNumber(record.t) ?? 0,
    tokens: asNumber(record.tokens) ?? 0
  };
}

function toAnalyticsModel(value: unknown): TirTokenFactoryAnalyticsModel {
  const record = asRecord(value) ?? {};
  return {
    display_name: asString(record.display_name) ?? null,
    model_id: asString(record.model_id) ?? '',
    requests: asNumber(record.requests) ?? 0,
    tokens: asNumber(record.tokens) ?? 0
  };
}

export function toMetrics(
  value: TirTokenFactoryApiMetrics
): TirTokenFactoryMetrics {
  return {
    bucket_seconds: asNumber(value.bucket_seconds) ?? 0,
    cost: toCost(value.cost),
    from: asNumber(value.from) ?? 0,
    model: asString(value.model) ?? '',
    points: asArray(value.points).map(toMetricsPoint),
    summary: toMetricsSummary(value.summary),
    to: asNumber(value.to) ?? 0
  };
}

function toMetricsSummary(value: unknown): TirTokenFactoryMetricsSummary {
  const record = asRecord(value) ?? {};
  return {
    completion_tokens: asNumber(record.completion_tokens) ?? 0,
    error_rate: asNumber(record.error_rate) ?? 0,
    mean_latency_ms: asNumber(record.mean_latency_ms) ?? null,
    p50_ms: asNumber(record.p50_ms) ?? null,
    p95_ms: asNumber(record.p95_ms) ?? null,
    prompt_tokens: asNumber(record.prompt_tokens) ?? 0,
    rejected: asNumber(record.rejected) ?? 0,
    routed: asNumber(record.routed) ?? 0,
    tokens: asNumber(record.tokens) ?? 0,
    unauthorized: asNumber(record.unauthorized) ?? 0,
    unmetered_requests: asNumber(record.unmetered_requests) ?? 0,
    upstream_errors: asNumber(record.upstream_errors) ?? 0
  };
}

function toMetricsPoint(value: unknown): TirTokenFactoryMetricsPoint {
  const record = asRecord(value) ?? {};
  return {
    completion_tokens: asNumber(record.completion_tokens) ?? 0,
    latency_n: asNumber(record.latency_n) ?? 0,
    mean_latency_ms: asNumber(record.mean_latency_ms) ?? null,
    p50_ms: asNumber(record.p50_ms) ?? null,
    p95_ms: asNumber(record.p95_ms) ?? null,
    prompt_tokens: asNumber(record.prompt_tokens) ?? 0,
    rejected: asNumber(record.rejected) ?? 0,
    routed: asNumber(record.routed) ?? 0,
    t: asNumber(record.t) ?? 0,
    tokens: asNumber(record.tokens) ?? 0,
    total: asNumber(record.total) ?? 0,
    unauthorized: asNumber(record.unauthorized) ?? 0,
    upstream_errors: asNumber(record.upstream_errors) ?? 0
  };
}

// null means the model has no price in the owner's currency; an object is
// present even with zero usage.
function toCost(value: unknown): TirTokenFactoryCost | null {
  const record = asRecord(value);
  if (record === undefined) {
    return null;
  }

  const amount = asNumber(record.amount);
  const currency = asString(record.currency);
  return amount === undefined || currency === undefined
    ? null
    : { amount, currency };
}

export function toAccount(
  value: TirTokenFactoryApiAccount
): TirTokenFactoryAccount {
  return {
    blocked: asBoolean(value.blocked) ?? false,
    blocked_at: asString(value.blocked_at) ?? null,
    blocked_by: asString(value.blocked_by) ?? null
  };
}
