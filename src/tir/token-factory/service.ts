import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import {
  AppError,
  CliError,
  EXIT_CODES,
  isAppError
} from '../../core/errors.js';
import { normalizeRequiredString } from '../../core/normalize.js';
import { formatTirCommand, rebuildError, tirApiText } from '../api.js';
import type { TirTokenFactoryClient } from './client.js';
import {
  toAccount,
  toAnalytics,
  toCreatedKey,
  toKey,
  toMetrics,
  toModel
} from './normalize.js';
import type {
  TirTokenFactoryAnalyticsGetCommandResult,
  TirTokenFactoryAnalyticsOptions,
  TirTokenFactoryApiKey,
  TirTokenFactoryApiKeyBlockCommandResult,
  TirTokenFactoryApiKeyBlockOptions,
  TirTokenFactoryApiKeyCreateCommandResult,
  TirTokenFactoryApiKeyCreateOptions,
  TirTokenFactoryApiKeyDeleteCommandResult,
  TirTokenFactoryApiKeyDeleteOptions,
  TirTokenFactoryApiKeyListCommandResult,
  TirTokenFactoryApiKeyUnblockCommandResult,
  TirTokenFactoryAccountGetCommandResult,
  TirTokenFactoryContextOptions,
  TirTokenFactoryKey,
  TirTokenFactoryModel,
  TirTokenFactoryModelGetCommandResult,
  TirTokenFactoryModelListCommandResult,
  TirTokenFactoryModelListOptions,
  TirTokenFactoryModelMetricListCommandResult,
  TirTokenFactoryModelMetricOptions
} from './types.js';

const API_KEY_DIGEST = /^[0-9a-f]{64}$/u;
const API_KEY_NAME_MAX_LENGTH = 100;
const API_KEY_REASON_MAX_LENGTH = 200;
const MODEL_NAME_MAX_LENGTH = 128;
const MILLISECONDS_PER_DAY = 86_400_000;

const EXPIRY_DAYS: Record<string, number | undefined> = {
  '30d': 30,
  '90d': 90,
  '365d': 365
};

const ANALYTICS_RANGES: Record<string, string | undefined> = {
  '1d': '24h',
  '7d': '7d',
  '30d': '30d'
};

const MODEL_METRIC_RANGES: Record<string, string | undefined> = {
  '1h': '1h',
  '1d': '24h',
  '7d': '7d',
  '30d': '30d'
};

const MODEL_SORTS = new Set(['context-window', 'input-price']);
const MODEL_ORDERS = new Set(['asc', 'desc']);

const LOST_CREATE_SECRET_MESSAGE =
  'The API key may have been created, but its secret cannot be shown again.';

const KEY_LIST_COMMAND = formatTirCommand('token-factory api-key list');
const MODEL_LIST_COMMAND = formatTirCommand('token-factory model list');
const ACCOUNT_GET_COMMAND = formatTirCommand('token-factory account get');

export interface TirTokenFactoryServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirTokenFactoryClient(
    credentials: ResolvedTirCredentials
  ): TirTokenFactoryClient;
  isInteractive: boolean;
  // Notes for people: written to stderr, so --json keeps one document on stdout.
  note(message: string): void;
  prompt(message: string): Promise<string>;
  store: CredentialResolutionStore;
}

export class TirTokenFactoryService {
  constructor(
    private readonly dependencies: TirTokenFactoryServiceDependencies
  ) {}

  async listModels(
    options: TirTokenFactoryModelListOptions
  ): Promise<TirTokenFactoryModelListCommandResult> {
    const client = await this.client(options);
    const models = await this.visibleModels(client);
    const search = (options.search ?? '').trim().toLowerCase();
    const author = (options.author ?? '').trim();
    const sort = assertSort(options.sort);
    const order = assertOrder(options.order);

    let items = models;
    if (search !== '') {
      items = items.filter((model) => matchesSearch(model, search));
    }
    if (author !== '') {
      items = items.filter((model) => model.author === author);
    }

    return { action: 'model-list', items: sortModels(items, sort, order) };
  }

  async getModel(
    modelText: string,
    options: TirTokenFactoryContextOptions
  ): Promise<TirTokenFactoryModelGetCommandResult> {
    const name = normalizeRequiredString(modelText, 'Model', '<model>');
    const client = await this.client(options);
    const found = (await this.visibleModels(client)).find(
      (model) => model.name === name
    );
    if (found === undefined) {
      throw modelNotFoundError(name);
    }

    return { action: 'model-get', item: found };
  }

  async listModelMetrics(
    modelText: string,
    options: TirTokenFactoryModelMetricOptions
  ): Promise<TirTokenFactoryModelMetricListCommandResult> {
    const model = assertModelName(modelText);
    const range = toRange(MODEL_METRIC_RANGES, options.interval, '1h');
    const client = await this.client(options);

    try {
      return {
        action: 'model-metric-list',
        item: toMetrics(await client.getMetrics(model, range))
      };
    } catch (error: unknown) {
      throw rewriteTokenFactoryError(error);
    }
  }

  async listApiKeys(
    options: TirTokenFactoryContextOptions
  ): Promise<TirTokenFactoryApiKeyListCommandResult> {
    const client = await this.client(options);
    return { action: 'api-key-list', items: await this.visibleKeys(client) };
  }

  async createApiKey(
    options: TirTokenFactoryApiKeyCreateOptions
  ): Promise<TirTokenFactoryApiKeyCreateCommandResult> {
    const name = assertApiKeyName(options.name);
    const expiresAt = buildExpiry(options.expiresIn);
    const client = await this.client(options);

    try {
      const created = await client.createApiKey({
        expires_at: expiresAt,
        name
      });
      return {
        action: 'api-key-create',
        items: [toCreatedKey(created)],
        waited: false
      };
    } catch (error: unknown) {
      throw rewriteWriteError(error, 'create');
    }
  }

  async blockApiKey(
    apiKeyIdText: string,
    options: TirTokenFactoryApiKeyBlockOptions
  ): Promise<TirTokenFactoryApiKeyBlockCommandResult> {
    const apiKeyId = assertApiKeyId(apiKeyIdText);
    const reason = assertReason(options.reason);
    const client = await this.client(options);
    const existing = await this.findKey(client, apiKeyId);
    if (existing === undefined) {
      throw keyNotFoundError(apiKeyId);
    }

    if (existing.status === 'blocked') {
      this.dependencies.note(alreadyBlockedNote(existing, reason));
      return {
        action: 'api-key-block',
        api_key_id: apiKeyId,
        changed: false,
        item: existing,
        waited: false
      };
    }

    try {
      const blocked = await client.blockApiKey(apiKeyId, reason);
      return {
        action: 'api-key-block',
        api_key_id: apiKeyId,
        changed: true,
        item: toKey(blocked),
        waited: false
      };
    } catch (error: unknown) {
      throw rewriteWriteError(error, 'change');
    }
  }

  async unblockApiKey(
    apiKeyIdText: string,
    options: TirTokenFactoryContextOptions
  ): Promise<TirTokenFactoryApiKeyUnblockCommandResult> {
    const apiKeyId = assertApiKeyId(apiKeyIdText);
    const client = await this.client(options);
    const existing = await this.findKey(client, apiKeyId);
    if (existing === undefined) {
      throw keyNotFoundError(apiKeyId);
    }

    if (existing.status === 'blocked' && existing.blocked_by === 'support') {
      throw supportBlockedError(apiKeyId);
    }

    if (existing.status !== 'blocked') {
      this.dependencies.note(notBlockedNote(existing));
      return {
        action: 'api-key-unblock',
        api_key_id: apiKeyId,
        changed: false,
        item: existing,
        waited: false
      };
    }

    try {
      const unblocked = await client.unblockApiKey(apiKeyId);
      return {
        action: 'api-key-unblock',
        api_key_id: apiKeyId,
        changed: true,
        item: toKey(unblocked),
        waited: false
      };
    } catch (error: unknown) {
      throw rewriteWriteError(error, 'change');
    }
  }

  async deleteApiKey(
    apiKeyIdText: string,
    options: TirTokenFactoryApiKeyDeleteOptions
  ): Promise<TirTokenFactoryApiKeyDeleteCommandResult> {
    const apiKeyId = assertApiKeyId(apiKeyIdText);
    const client = await this.client(options);

    // No terminal and no --force: fail before any call, named as a usage error.
    if (!(options.force ?? false) && !this.dependencies.isInteractive) {
      await confirmUnlessForced(
        this.dependencies,
        false,
        revokeQuestion(apiKeyId)
      );
    }

    if (!(options.force ?? false)) {
      const existing = await this.findKey(client, apiKeyId);
      if (existing === undefined) {
        throw keyNotFoundError(apiKeyId);
      }
      const confirmed = await confirmByTypingUnlessForced(
        this.dependencies,
        false,
        revokeQuestion(apiKeyId, existing),
        'API key name',
        existing.name
      );
      if (!confirmed) {
        return {
          action: 'api-key-delete',
          api_key_id: apiKeyId,
          cancelled: true,
          waited: false
        };
      }
    }

    try {
      await client.deleteApiKey(apiKeyId);
    } catch (error: unknown) {
      throw rewriteWriteError(error, 'delete');
    }

    return {
      action: 'api-key-delete',
      api_key_id: apiKeyId,
      cancelled: false,
      waited: false
    };
  }

  async getAnalytics(
    options: TirTokenFactoryAnalyticsOptions
  ): Promise<TirTokenFactoryAnalyticsGetCommandResult> {
    const range = toRange(ANALYTICS_RANGES, options.interval, '30d');
    const client = await this.client(options);

    try {
      return {
        action: 'analytics-get',
        item: toAnalytics(await client.getAnalytics(range))
      };
    } catch (error: unknown) {
      throw rewriteTokenFactoryError(error);
    }
  }

  async getAccount(
    options: TirTokenFactoryContextOptions
  ): Promise<TirTokenFactoryAccountGetCommandResult> {
    const client = await this.client(options);

    try {
      return {
        action: 'account-get',
        item: toAccount(await client.getAccount())
      };
    } catch (error: unknown) {
      throw rewriteTokenFactoryError(error);
    }
  }

  private async client(
    options: TirTokenFactoryContextOptions
  ): Promise<TirTokenFactoryClient> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return this.dependencies.createTirTokenFactoryClient(credentials);
  }

  // Active models only, internal ones removed: the console hides them from
  // every non-internal user, and the CLI has no flag to show them.
  private async visibleModels(
    client: TirTokenFactoryClient
  ): Promise<TirTokenFactoryModel[]> {
    let rows: Awaited<ReturnType<TirTokenFactoryClient['listModels']>>;
    try {
      rows = await client.listModels();
    } catch (error: unknown) {
      throw rewriteTokenFactoryError(error);
    }

    return rows
      .map(toModel)
      .filter((model) => model.is_active && !model.is_internal);
  }

  private async visibleKeys(
    client: TirTokenFactoryClient
  ): Promise<TirTokenFactoryKey[]> {
    let rows: TirTokenFactoryApiKey[];
    try {
      rows = await client.listApiKeys();
    } catch (error: unknown) {
      throw rewriteTokenFactoryError(error);
    }

    return rows.map(toKey);
  }

  private async findKey(
    client: TirTokenFactoryClient,
    apiKeyId: string
  ): Promise<TirTokenFactoryKey | undefined> {
    const keys = await this.visibleKeys(client);
    return keys.find((key) => key.id === apiKeyId);
  }
}

function matchesSearch(model: TirTokenFactoryModel, search: string): boolean {
  return `${model.display_name ?? ''} ${model.name} ${model.author ?? ''}`
    .toLowerCase()
    .includes(search);
}

function sortModels(
  models: TirTokenFactoryModel[],
  sort: string,
  order: string
): TirTokenFactoryModel[] {
  const decorated = models.map((model, index) => ({ index, model }));
  decorated.sort((left, right) => {
    const compared =
      sort === 'input-price'
        ? compareInputPrice(left.model, right.model, order)
        : compareContext(left.model, right.model, order);
    return compared !== 0 ? compared : left.index - right.index;
  });
  return decorated.map((entry) => entry.model);
}

function compareContext(
  left: TirTokenFactoryModel,
  right: TirTokenFactoryModel,
  order: string
): number {
  const difference =
    (left.additional_info.context_window ?? 0) -
    (right.additional_info.context_window ?? 0);
  return order === 'asc' ? difference : -difference;
}

// Models with no input price always sort last, in either direction.
function compareInputPrice(
  left: TirTokenFactoryModel,
  right: TirTokenFactoryModel,
  order: string
): number {
  const leftPrice = inputPricePerToken(left);
  const rightPrice = inputPricePerToken(right);
  if (leftPrice === null && rightPrice === null) {
    return 0;
  }
  if (leftPrice === null) {
    return 1;
  }
  if (rightPrice === null) {
    return -1;
  }

  const difference = leftPrice - rightPrice;
  return order === 'asc' ? difference : -difference;
}

function inputPricePerToken(model: TirTokenFactoryModel): number | null {
  const pricing = model.billable_model_parameters.find(
    (parameter) => parameter.parameter === 'input_tokens'
  )?.pricing;
  const cost = pricing?.cost_per_n_params;
  const per = pricing?.n_params;
  return cost === undefined || per === undefined || per <= 0
    ? null
    : cost / per;
}

function assertSort(value: string | undefined): string {
  const sort = value ?? 'context-window';
  if (!MODEL_SORTS.has(sort)) {
    throw new CliError(
      `Sort "${sort}" is not one of context-window, input-price.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass --sort context-window or --sort input-price.'
      }
    );
  }
  return sort;
}

function assertOrder(value: string | undefined): string {
  const order = value ?? 'asc';
  if (!MODEL_ORDERS.has(order)) {
    throw new CliError(`Order "${order}" is not asc or desc.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass --order asc or --order desc.'
    });
  }
  return order;
}

function assertApiKeyId(value: string): string {
  const id = value.trim();
  if (!API_KEY_DIGEST.test(id)) {
    throw new CliError('API key ID must be 64 lowercase hex characters.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass the key ID shown by \`${KEY_LIST_COMMAND}\`.`
    });
  }
  return id;
}

function assertApiKeyName(value: string): string {
  const name = value.trim();
  if (name.length === 0) {
    throw new CliError('Name is required', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass a name with --name.'
    });
  }
  if (name.length > API_KEY_NAME_MAX_LENGTH) {
    throw new CliError('Name must be at most 100 characters', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Shorten the name passed with --name.'
    });
  }
  return name;
}

function assertReason(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const reason = value.trim();
  if (reason.length > API_KEY_REASON_MAX_LENGTH) {
    throw new CliError('Reason must be at most 200 characters', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Shorten the reason passed with --reason.'
    });
  }
  return reason.length === 0 ? undefined : reason;
}

function assertModelName(value: string): string {
  const model = value.trim();
  if (model.length === 0 || model.length > MODEL_NAME_MAX_LENGTH) {
    throw new CliError('Model is required, at most 128 characters.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass a model ID from \`${MODEL_LIST_COMMAND}\`.`
    });
  }
  return model;
}

function toRange(
  ranges: Record<string, string | undefined>,
  interval: string | undefined,
  fallback: string
): string {
  const token = interval ?? fallback;
  const range = ranges[token];
  if (range === undefined) {
    throw new CliError(`Interval "${token}" is not one this command takes.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass --interval one of ${Object.keys(ranges).join(', ')}.`
    });
  }
  return range;
}

// now + N days, in UTC ISO with Z. Omitted means the key never expires.
function buildExpiry(expiresIn: string | undefined): string | null {
  if (expiresIn === undefined) {
    return null;
  }
  const days = EXPIRY_DAYS[expiresIn];
  if (days === undefined) {
    throw new CliError(`Expiry "${expiresIn}" is not one of 30d, 90d, 365d.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Pass --expires-in 30d, 90d or 365d, or leave it out for never.'
    });
  }
  return new Date(Date.now() + days * MILLISECONDS_PER_DAY).toISOString();
}

function revokeQuestion(apiKeyId: string, key?: TirTokenFactoryKey): string {
  const subject =
    key === undefined
      ? `API key ${apiKeyId}`
      : `API key "${key.name}" (${key.display ?? apiKeyId})`;
  return `Revoke ${subject}? Requests using it fail as soon as it is revoked. This can't be undone; create a new key to restore access.`;
}

function alreadyBlockedNote(
  key: TirTokenFactoryKey,
  reason: string | undefined
): string {
  const note = 'Already blocked (by this project, or by Token Factory support)';
  return key.blocked_by === 'project' && reason !== undefined
    ? `${note}; reason not changed`
    : note;
}

function notBlockedNote(key: TirTokenFactoryKey): string {
  return key.status === 'expired'
    ? 'This key is not blocked. It has expired; create a new key.'
    : 'This key is not blocked.';
}

function modelNotFoundError(model: string): AppError {
  return new AppError(
    `Model "${model}" is not in this Token Factory catalog.`,
    {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${MODEL_LIST_COMMAND}\`.`
    }
  );
}

function keyNotFoundError(apiKeyId: string): AppError {
  return new AppError(
    `API key ${apiKeyId} was not found in this project. It may already be revoked.`,
    {
      code: 'TIR_NOT_FOUND',
      details: [`API key ID: ${apiKeyId}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Pass an id from \`${KEY_LIST_COMMAND}\`.`
    }
  );
}

function supportBlockedError(apiKeyId: string): AppError {
  return new AppError(
    `API key ${apiKeyId} is blocked by Token Factory support.`,
    {
      code: 'TIR_TOKEN_FACTORY_KEY_SUPPORT_BLOCKED',
      exitCode: EXIT_CODES.general,
      suggestion: 'Contact support to unblock it.'
    }
  );
}

function rewriteTokenFactoryError(error: unknown): unknown {
  if (!isAppError(error)) {
    return error;
  }

  // The shared client already decided these: a read's 412 is retryable, and a
  // write's uncertain outcome keeps its own handling.
  if (
    error.code === 'TIR_WRITE_UNCERTAIN' ||
    error.exitCode === EXIT_CODES.network
  ) {
    return error;
  }

  const text = `${error.message}\n${tirApiText(error)}`;
  const status = error.httpStatus;

  if (
    status === 403 &&
    /Token Factory is blocked for this project/i.test(text)
  ) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_FACTORY_BLOCKED',
      message: 'Token Factory is blocked for this project. Contact support.',
      suggestion: `Run \`${ACCOUNT_GET_COMMAND}\` to see why, or contact support.`
    });
  }

  if (status === 409) {
    const conflict = rewriteConflict(error, text);
    if (conflict !== undefined) {
      return conflict;
    }
  }

  if (status === 412) {
    const unavailable = rewritePrecondition(error, text);
    if (unavailable !== undefined) {
      return unavailable;
    }
  }

  if (status === 404) {
    if (/This model is not in Token Factory/i.test(text)) {
      return rebuildError(error, {
        code: 'TIR_NOT_FOUND',
        suggestion: `Check \`${MODEL_LIST_COMMAND}\`.`
      });
    }
    if (/API key not found/i.test(text)) {
      return rebuildError(error, {
        code: 'TIR_NOT_FOUND',
        suggestion: `Pass an id from \`${KEY_LIST_COMMAND}\`.`
      });
    }
  }

  return error;
}

function rewriteConflict(error: AppError, text: string): AppError | undefined {
  if (/already has 25 active API keys/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_FACTORY_KEY_LIMIT',
      suggestion: `Run \`${KEY_LIST_COMMAND}\`, then revoke a key you no longer need before creating another.`
    });
  }
  if (/This API key is revoked/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_FACTORY_KEY_REVOKED',
      suggestion: 'Create a new key; a revoked key cannot be changed.'
    });
  }
  if (/blocked by Token Factory support/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_FACTORY_KEY_SUPPORT_BLOCKED',
      suggestion: 'Contact support to unblock it.'
    });
  }
  return undefined;
}

function rewritePrecondition(
  error: AppError,
  text: string
): AppError | undefined {
  if (/Add credit to your account/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_INSUFFICIENT_CREDIT',
      suggestion: 'Add credit in MyAccount, then retry.'
    });
  }
  if (/Could not check your account's credit/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_FACTORY_CREDIT_CHECK',
      suggestion: 'Try again.'
    });
  }
  if (/Token Factory pricing is not available/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_FACTORY_PRICING_UNAVAILABLE',
      suggestion: 'Try again later.'
    });
  }
  // A write's busy upstream refused before acting, so this is a plain refusal.
  if (/Token Factory is busy right now/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_FACTORY_BUSY',
      suggestion: 'Try again in a minute.'
    });
  }
  return undefined;
}

// A write that may have run: create's secret cannot be recovered, so say so;
// the others can be checked with a key list.
function rewriteWriteError(
  error: unknown,
  kind: 'change' | 'create' | 'delete'
): unknown {
  const rewritten = rewriteTokenFactoryError(error);
  if (!isAppError(rewritten) || rewritten.code !== 'TIR_WRITE_UNCERTAIN') {
    return rewritten;
  }

  if (kind === 'create') {
    return rebuildError(rewritten, {
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general,
      message: LOST_CREATE_SECRET_MESSAGE,
      suggestion: `Run \`${KEY_LIST_COMMAND}\`, revoke any key you did not receive, then create another.`
    });
  }

  return rebuildError(rewritten, {
    code: 'TIR_WRITE_UNCERTAIN',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${KEY_LIST_COMMAND}\` to check the key before retrying.`
  });
}
