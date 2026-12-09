import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirTokenFactoryAccount,
  TirTokenFactoryAnalytics,
  TirTokenFactoryBillableParameter,
  TirTokenFactoryCommandResult,
  TirTokenFactoryCost,
  TirTokenFactoryCreatedKey,
  TirTokenFactoryKey,
  TirTokenFactoryMetrics,
  TirTokenFactoryModel,
  TirTokenFactoryPricing
} from './types.js';

const COUNT_FORMAT = new Intl.NumberFormat('en-US');

export function renderTirTokenFactoryResult(
  result: TirTokenFactoryCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  switch (result.action) {
    case 'model-list':
      return renderModels(result.items);
    case 'model-get':
      return renderModel(result.item);
    case 'model-metric-list':
      return renderMetrics(result.item);
    case 'api-key-list':
      return renderKeys(result.items);
    case 'api-key-create':
      return renderCreatedKey(result.items[0]);
    case 'api-key-block':
    case 'api-key-unblock':
      return renderKeyChange(result.action, result.changed, result.item);
    case 'api-key-delete':
      return result.cancelled
        ? 'Revoke cancelled.\n'
        : `Revoked API key ${result.api_key_id}.\n`;
    case 'analytics-get':
      return renderAnalytics(result.item);
    case 'account-get':
      return renderAccount(result.item);
  }
}

function renderModels(items: TirTokenFactoryModel[]): string {
  if (items.length === 0) {
    return 'No models found.\n';
  }

  const table = buildTable({
    head: [
      'MODEL ID',
      'NAME',
      'CREATOR',
      'CONTEXT',
      'MAX OUTPUT',
      'INPUT/OUTPUT per 1M (Cached)'
    ]
  });
  for (const item of items) {
    table.push([
      item.name,
      item.display_name ?? '-',
      item.author ?? '-',
      formatTokens(item.additional_info.context_window),
      formatTokens(item.additional_info.max_output_tokens),
      priceSummary(item)
    ]);
  }
  return `${table.toString()}\n`;
}

function renderModel(model: TirTokenFactoryModel): string {
  const info = model.additional_info;
  const line = (label: string, value: string): string =>
    `${`${label}:`.padEnd(19)}${value}`;

  return [
    line('Display name', model.display_name ?? '-'),
    line('Model ID', model.name),
    line('Category', model.category ?? '-'),
    line('Creator', model.author ?? '-'),
    line('Context window', formatTokens(info.context_window)),
    line('Max output tokens', formatTokens(info.max_output_tokens)),
    line('Rate limit', formatTokens(info.tpm_limit)),
    line('Capabilities', capabilities(info.capabilities)),
    line('Serving precision', info.quantization?.toUpperCase() ?? '-'),
    line('Input', priceLine(model, 'input_tokens')),
    line('Cached input', priceLine(model, 'cached_input_tokens')),
    line('Output', priceLine(model, 'output_tokens')),
    line('API base URL', model.base_url ?? '-'),
    line('Description', model.description ?? '-'),
    ''
  ].join('\n');
}

function renderKeys(items: TirTokenFactoryKey[]): string {
  if (items.length === 0) {
    return `No API keys yet. Create one with \`${formatTirCommand(
      'token-factory api-key create'
    )}\`.\n`;
  }

  const table = buildTable({
    head: ['ID', 'NAME', 'KEY', 'CREATED', 'EXPIRES', 'STATUS']
  });
  for (const item of items) {
    table.push([
      item.id,
      item.name,
      item.display ?? '-',
      item.created_at ?? '-',
      item.expires_at ?? 'Never',
      statusText(item)
    ]);
  }
  return `${table.toString()}\n`;
}

function renderCreatedKey(item: TirTokenFactoryCreatedKey): string {
  return (
    [
      `Created API key "${item.name}" (ID ${item.id}).`,
      `API key (shown once): ${item.key}`,
      `API base URL: ${item.base_url ?? '-'}`,
      'Copy the key now; Token Factory does not keep a copy.'
    ].join('\n') + '\n'
  );
}

function renderKeyChange(
  action: 'api-key-block' | 'api-key-unblock',
  changed: boolean,
  key: TirTokenFactoryKey
): string {
  const subject = `API key ${key.name === '' ? key.id : key.name} (${key.id})`;
  if (!changed) {
    return action === 'api-key-block'
      ? `${subject} is already blocked; nothing changed.\n`
      : `${subject} is not blocked; nothing changed.\n`;
  }

  if (action === 'api-key-unblock') {
    return `Unblocked ${subject}.\n`;
  }

  const reason =
    key.blocked_by === 'project' && key.block_reason !== ''
      ? ` Reason: ${key.block_reason}.`
      : '';
  return `Blocked ${subject}.${reason}\n`;
}

function renderAnalytics(analytics: TirTokenFactoryAnalytics): string {
  const { totals, previous } = analytics;
  const lines = [
    `Requests: ${formatCount(totals.requests)} ${formatChange(totals.requests, previous.requests)}`,
    `Errors: ${formatCount(totals.errors)}`,
    `Tokens: ${formatCount(totals.tokens)} ${formatChange(totals.tokens, previous.tokens)}`,
    `Prompt tokens: ${formatCount(totals.prompt_tokens)}`,
    `Completion tokens: ${formatCount(totals.completion_tokens)}`,
    `Cached tokens: ${formatCount(totals.cached_tokens)}`,
    ''
  ];

  if (analytics.models.length === 0) {
    lines.push('No model usage in this interval.');
  } else {
    const table = buildTable({ head: ['MODEL', 'REQUESTS', 'TOKENS'] });
    for (const model of analytics.models) {
      table.push([
        model.display_name ?? model.model_id,
        formatCount(model.requests),
        formatCount(model.tokens)
      ]);
    }
    lines.push(table.toString());
  }

  lines.push('', 'Usage figures can be up to a minute old.');
  return `${lines.join('\n')}\n`;
}

function renderMetrics(metrics: TirTokenFactoryMetrics): string {
  const busy = metrics.points.filter((point) => point.total > 0).reverse();
  if (busy.length === 0) {
    return 'No requests to this model in this interval.\n';
  }

  const { summary } = metrics;
  const failed =
    summary.rejected + summary.unauthorized + summary.upstream_errors;
  const recorded = summary.routed + failed;
  const reachedModel = summary.mean_latency_ms !== null;
  const lines = [
    `Routed: ${formatCount(summary.routed)}`,
    `Failed or refused: ${formatCount(failed)}${
      recorded > 0 ? ` (${formatPercent(summary.error_rate)} of recorded)` : ''
    }`,
    `Tokens: ${formatCount(summary.tokens)}`,
    `Prompt tokens: ${formatCount(summary.prompt_tokens)}`,
    `Completion tokens: ${formatCount(summary.completion_tokens)}`,
    `Cost: ${formatCost(metrics.cost)}`,
    `Latency p50: ${formatLatency(summary.p50_ms, reachedModel)}`,
    `Latency p95: ${formatLatency(summary.p95_ms, reachedModel)}`,
    ''
  ];

  const table = buildTable({
    head: ['TIME', 'REQUESTS', 'FAILED', 'TOKENS', 'p50', 'p95']
  });
  for (const point of busy) {
    table.push([
      formatTime(point.t),
      formatCount(point.total),
      formatCount(point.total - point.routed),
      formatCount(point.tokens),
      formatLatency(point.p50_ms, point.routed > 0),
      formatLatency(point.p95_ms, point.routed > 0)
    ]);
  }
  lines.push(table.toString());
  return `${lines.join('\n')}\n`;
}

function renderAccount(account: TirTokenFactoryAccount): string {
  if (!account.blocked) {
    return 'Token Factory is not blocked for this project.\n';
  }

  const reason = blockReasonText(account.blocked_by);
  const since =
    account.blocked_at === null ? '' : ` Block started ${account.blocked_at}.`;
  return `${reason}${since}\n`;
}

function blockReasonText(blockedBy: string | null): string {
  switch (blockedBy) {
    case 'negative_balance':
      return 'Token Factory is blocked for this project: the account balance is negative. Add credit; keys work again within about 5 minutes.';
    case 'customer_suspended':
      return 'Token Factory is blocked for this project: the account is suspended. Contact support.';
    case 'support':
      return 'Token Factory is blocked for this project by Token Factory support. Contact support.';
    default:
      return 'Token Factory is blocked for this project. Contact support.';
  }
}

function statusText(key: TirTokenFactoryKey): string {
  if (key.status === 'blocked') {
    return key.blocked_by === 'support'
      ? 'Blocked (Token Factory support)'
      : 'Blocked (this project)';
  }
  return key.status === ''
    ? '-'
    : key.status.charAt(0).toUpperCase() + key.status.slice(1);
}

function capabilities(value: Record<string, boolean> | undefined): string {
  const enabled = Object.entries(value ?? {})
    .filter(([, present]) => present)
    .map(([name]) => name)
    .sort();
  return enabled.length === 0 ? '-' : enabled.join(', ');
}

function parameter(
  model: TirTokenFactoryModel,
  name: string
): TirTokenFactoryBillableParameter | undefined {
  return model.billable_model_parameters.find(
    (entry) => entry.parameter === name
  );
}

function hasPrice(
  entry: TirTokenFactoryBillableParameter | undefined
): boolean {
  return entry !== undefined && entry.pricing.cost_per_n_params !== undefined;
}

function priceSummary(model: TirTokenFactoryModel): string {
  const input = parameter(model, 'input_tokens');
  const output = parameter(model, 'output_tokens');
  const cached = parameter(model, 'cached_input_tokens');
  if (!hasPrice(input) && !hasPrice(output) && !hasPrice(cached)) {
    return '-';
  }

  const prices = `${formatUnitPrice(input)} / ${formatUnitPrice(output)}`;
  return hasPrice(cached)
    ? `${prices} (Cached Input: ${formatUnitPrice(cached)})`
    : prices;
}

function priceLine(model: TirTokenFactoryModel, name: string): string {
  const entry = parameter(model, name);
  const cost = entry?.pricing.cost_per_n_params;
  if (entry === undefined || cost === undefined) {
    return '-';
  }
  // formatUnitPrice names any block other than 1M itself.
  const price = formatUnitPrice(entry);
  return blockSize(entry.pricing) === '1M' ? `${price} / 1M tokens` : price;
}

function formatUnitPrice(
  entry: TirTokenFactoryBillableParameter | undefined
): string {
  const pricing = entry?.pricing;
  const cost = pricing?.cost_per_n_params;
  if (pricing === undefined || cost === undefined) {
    return '-';
  }

  const amount = `${cost.toFixed(2)}${
    pricing.currency === undefined ? '' : ` ${pricing.currency}`
  }`;
  const block = blockSize(pricing);
  return block === '1M' ? amount : `${amount} / ${block} tokens`;
}

function blockSize(pricing: TirTokenFactoryPricing): string {
  const per = pricing.n_params;
  if (per === undefined) {
    return '1M';
  }
  return per === 1_000_000 ? '1M' : formatCompact(per);
}

function formatCost(cost: TirTokenFactoryCost | null): string {
  if (cost === null) {
    return 'no price for this model';
  }
  const amount =
    cost.amount > 0 && cost.amount < 0.01 ? `< 0.01` : cost.amount.toFixed(2);
  return `${amount} ${cost.currency} (estimate at this project's prices; the bill is final)`;
}

function formatLatency(ms: number | null, reachedModel: boolean): string {
  if (ms !== null) {
    return formatDuration(ms);
  }
  return reachedModel ? '> 60s' : '-';
}

function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`;
  }
  if (ms < 60_000) {
    return `${Number((ms / 1000).toFixed(1))}s`;
  }
  return `${Number((ms / 60_000).toFixed(1))}m`;
}

function formatTokens(value: number | undefined): string {
  return value === undefined ? '-' : formatCount(value);
}

function formatCount(value: number): string {
  return COUNT_FORMAT.format(value);
}

function formatPercent(fraction: number): string {
  return `${(fraction * 100).toFixed(1)}%`;
}

function formatCompact(value: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 1,
    notation: 'compact'
  }).format(value);
}

function formatChange(current: number, previous: number): string {
  if (previous === 0) {
    return current === 0
      ? '(no change vs previous window)'
      : '(no usage in the previous window)';
  }
  const change = ((current - previous) / previous) * 100;
  const sign = change > 0 ? '+' : '';
  return `(${sign}${change.toFixed(1)}% vs previous window)`;
}

function formatTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}
