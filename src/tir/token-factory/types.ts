import type { TirContextOptions } from '../../app/context-options.js';

export type JsonRecord = Record<string, unknown>;

// What the API sends. Fields are read defensively, because a model's
// additional_info and prices are optional.
export interface TirTokenFactoryApiModel {
  additional_info?: unknown;
  author?: unknown;
  base_url?: unknown;
  billable_model_parameters?: unknown;
  category?: unknown;
  description?: unknown;
  display_name?: unknown;
  icon?: unknown;
  id?: unknown;
  is_active?: unknown;
  is_internal?: unknown;
  name: string;
  url_info?: unknown;
}

export interface TirTokenFactoryApiKey {
  block_reason?: unknown;
  blocked_by?: unknown;
  created_at?: unknown;
  created_by?: unknown;
  display?: unknown;
  expires_at?: unknown;
  id?: unknown;
  name?: unknown;
  status?: unknown;
}

export interface TirTokenFactoryApiCreatedKey extends TirTokenFactoryApiKey {
  base_url?: unknown;
  key?: unknown;
}

export interface TirTokenFactoryApiAccount {
  blocked?: unknown;
  blocked_at?: unknown;
  blocked_by?: unknown;
}

export interface TirTokenFactoryApiAnalytics {
  bucket_seconds?: unknown;
  from?: unknown;
  models?: unknown;
  points?: unknown;
  previous?: unknown;
  to?: unknown;
  totals?: unknown;
}

export interface TirTokenFactoryApiMetrics {
  bucket_seconds?: unknown;
  cost?: unknown;
  from?: unknown;
  model?: unknown;
  points?: unknown;
  summary?: unknown;
  to?: unknown;
}

// A price as printed: only the keys the API gave are set, so an unpriced
// parameter is an empty object, as the API sends for a parameter with no price.
export interface TirTokenFactoryPricing {
  cost_per_n_params?: number;
  currency?: string;
  n_params?: number;
  param_count_per_unit_currency?: number;
}

export interface TirTokenFactoryBillableParameter {
  description: string | null;
  display_name: string | null;
  id: number | null;
  parameter: string;
  pricing: TirTokenFactoryPricing;
}

export interface TirTokenFactoryModelInfo {
  capabilities?: Record<string, boolean>;
  context_window?: number;
  max_output_tokens?: number;
  quantization?: string;
  tpm_limit?: number;
}

// One model as printed: every key is present, null when the model does not
// say, so a script can read the same shape every time.
export interface TirTokenFactoryModel {
  additional_info: TirTokenFactoryModelInfo;
  author: string | null;
  base_url: string | null;
  billable_model_parameters: TirTokenFactoryBillableParameter[];
  category: string | null;
  description: string | null;
  display_name: string | null;
  icon: string | null;
  id: number | null;
  is_active: boolean;
  is_internal: boolean;
  name: string;
  url_info: JsonRecord;
}

// A key as every command prints it. The creator is personal data and is
// never read (contract §3.6). The id is the 64-hex digest, a string.
export interface TirTokenFactoryKey {
  block_reason: string;
  blocked_by: 'project' | 'support' | null;
  created_at: string | null;
  display: string | null;
  expires_at: string | null;
  id: string;
  name: string;
  status: string;
}

// Create prints the secret once, with the public model API base.
export interface TirTokenFactoryCreatedKey extends TirTokenFactoryKey {
  base_url: string | null;
  key: string;
}

export interface TirTokenFactoryAnalyticsTotals {
  cached_tokens: number;
  completion_tokens: number;
  errors: number;
  prompt_tokens: number;
  requests: number;
  tokens: number;
}

// The API's points carry requests and the token split only; errors and
// cached tokens are in totals and previous alone.
export interface TirTokenFactoryAnalyticsPoint {
  completion_tokens: number;
  prompt_tokens: number;
  requests: number;
  t: number;
  tokens: number;
}

export interface TirTokenFactoryAnalyticsModel {
  display_name: string | null;
  model_id: string;
  requests: number;
  tokens: number;
}

export interface TirTokenFactoryAnalytics {
  bucket_seconds: number;
  from: number;
  models: TirTokenFactoryAnalyticsModel[];
  points: TirTokenFactoryAnalyticsPoint[];
  previous: TirTokenFactoryAnalyticsTotals;
  to: number;
  totals: TirTokenFactoryAnalyticsTotals;
}

export interface TirTokenFactoryMetricsSummary {
  completion_tokens: number;
  error_rate: number;
  mean_latency_ms: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  prompt_tokens: number;
  rejected: number;
  routed: number;
  tokens: number;
  unauthorized: number;
  unmetered_requests: number;
  upstream_errors: number;
}

export interface TirTokenFactoryMetricsPoint {
  completion_tokens: number;
  latency_n: number;
  mean_latency_ms: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  prompt_tokens: number;
  rejected: number;
  routed: number;
  t: number;
  tokens: number;
  total: number;
  unauthorized: number;
  upstream_errors: number;
}

export interface TirTokenFactoryCost {
  amount: number;
  currency: string;
}

export interface TirTokenFactoryMetrics {
  bucket_seconds: number;
  cost: TirTokenFactoryCost | null;
  from: number;
  model: string;
  points: TirTokenFactoryMetricsPoint[];
  summary: TirTokenFactoryMetricsSummary;
  to: number;
}

export interface TirTokenFactoryAccount {
  blocked: boolean;
  blocked_at: string | null;
  blocked_by: string | null;
}

export type TirTokenFactoryContextOptions = TirContextOptions;

export interface TirTokenFactoryModelListOptions extends TirTokenFactoryContextOptions {
  author?: string;
  order?: string;
  search?: string;
  sort?: string;
}

export interface TirTokenFactoryModelMetricOptions extends TirTokenFactoryContextOptions {
  interval?: string;
}

export interface TirTokenFactoryAnalyticsOptions extends TirTokenFactoryContextOptions {
  interval?: string;
}

export interface TirTokenFactoryApiKeyCreateOptions extends TirTokenFactoryContextOptions {
  expiresIn?: string;
  name: string;
}

export interface TirTokenFactoryApiKeyBlockOptions extends TirTokenFactoryContextOptions {
  reason?: string;
}

export interface TirTokenFactoryApiKeyDeleteOptions extends TirTokenFactoryContextOptions {
  force?: boolean;
}

export interface TirTokenFactoryModelListCommandResult {
  action: 'model-list';
  items: TirTokenFactoryModel[];
}

export interface TirTokenFactoryModelGetCommandResult {
  action: 'model-get';
  item: TirTokenFactoryModel;
}

export interface TirTokenFactoryModelMetricListCommandResult {
  action: 'model-metric-list';
  item: TirTokenFactoryMetrics;
}

export interface TirTokenFactoryApiKeyListCommandResult {
  action: 'api-key-list';
  items: TirTokenFactoryKey[];
}

export interface TirTokenFactoryApiKeyCreateCommandResult {
  action: 'api-key-create';
  items: [TirTokenFactoryCreatedKey];
  waited: false;
}

export interface TirTokenFactoryApiKeyBlockCommandResult {
  action: 'api-key-block';
  api_key_id: string;
  changed: boolean;
  item: TirTokenFactoryKey;
  waited: false;
}

export interface TirTokenFactoryApiKeyUnblockCommandResult {
  action: 'api-key-unblock';
  api_key_id: string;
  changed: boolean;
  item: TirTokenFactoryKey;
  waited: false;
}

export interface TirTokenFactoryApiKeyDeleteCommandResult {
  action: 'api-key-delete';
  api_key_id: string;
  cancelled: boolean;
  waited: false;
}

export interface TirTokenFactoryAnalyticsGetCommandResult {
  action: 'analytics-get';
  item: TirTokenFactoryAnalytics;
}

export interface TirTokenFactoryAccountGetCommandResult {
  action: 'account-get';
  item: TirTokenFactoryAccount;
}

export type TirTokenFactoryCommandResult =
  | TirTokenFactoryAnalyticsGetCommandResult
  | TirTokenFactoryApiKeyBlockCommandResult
  | TirTokenFactoryApiKeyCreateCommandResult
  | TirTokenFactoryApiKeyDeleteCommandResult
  | TirTokenFactoryApiKeyListCommandResult
  | TirTokenFactoryApiKeyUnblockCommandResult
  | TirTokenFactoryAccountGetCommandResult
  | TirTokenFactoryModelGetCommandResult
  | TirTokenFactoryModelListCommandResult
  | TirTokenFactoryModelMetricListCommandResult;
