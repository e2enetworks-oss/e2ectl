// API quirks:
// - Everything is below /token_factory/ and project-scoped.
// - An upstream timeout, a busy upstream and an unreachable upstream come back
//   as 412, not 5xx: a read must stay retryable (exit 5), a write is uncertain
//   unless it is busy (busy refused before acting).
// - The models route always serves the Delhi catalog, whatever --location says.
// - A key's id is its 64-hex SHA-256, a string, not a number.
// - Create returns the full secret once; read it before anything else, so a
//   malformed answer never becomes an error that echoes it.
import type {
  ApiEnvelope,
  ApiTransport,
  HttpMethod
} from '../../http/index.js';
import { asUpstreamFailure } from '../api.js';
import { asArray, asRecord, asString } from './normalize.js';
import type {
  TirTokenFactoryApiAccount,
  TirTokenFactoryApiAnalytics,
  TirTokenFactoryApiCreatedKey,
  TirTokenFactoryApiKey,
  TirTokenFactoryApiMetrics,
  TirTokenFactoryApiModel
} from './types.js';

const TOKEN_FACTORY_PATH = '/token_factory/';
const MODELS_PATH = `${TOKEN_FACTORY_PATH}models/`;
const MODEL_METRICS_PATH = `${TOKEN_FACTORY_PATH}analytics/model/`;
const ANALYTICS_PATH = `${TOKEN_FACTORY_PATH}analytics/`;
const API_KEYS_PATH = `${TOKEN_FACTORY_PATH}api-keys/`;
const ACCOUNT_PATH = `${TOKEN_FACTORY_PATH}account/`;

const UNAVAILABLE_PATTERN = /Token Factory is unavailable right now/i;
const BUSY_PATTERN = /Token Factory is busy right now/i;

// A read retries both upstream failures; a write treats only an unavailable
// upstream as uncertain, because a busy upstream refused before acting.
export const TIR_TOKEN_FACTORY_READ_UPSTREAM_PATTERNS = [
  UNAVAILABLE_PATTERN,
  BUSY_PATTERN
] as const;
export const TIR_TOKEN_FACTORY_WRITE_UPSTREAM_PATTERNS = [
  UNAVAILABLE_PATTERN
] as const;

export interface TirTokenFactoryCreateInput {
  expires_at: string | null;
  name: string;
}

export interface TirTokenFactoryClient {
  blockApiKey(
    id: string,
    reason: string | undefined
  ): Promise<TirTokenFactoryApiKey>;
  createApiKey(
    input: TirTokenFactoryCreateInput
  ): Promise<TirTokenFactoryApiCreatedKey>;
  deleteApiKey(id: string): Promise<void>;
  getAccount(): Promise<TirTokenFactoryApiAccount>;
  getAnalytics(range: string): Promise<TirTokenFactoryApiAnalytics>;
  getMetrics(model: string, range: string): Promise<TirTokenFactoryApiMetrics>;
  listApiKeys(): Promise<TirTokenFactoryApiKey[]>;
  listModels(): Promise<TirTokenFactoryApiModel[]>;
  unblockApiKey(id: string): Promise<TirTokenFactoryApiKey>;
}

export class TirTokenFactoryApiClient implements TirTokenFactoryClient {
  constructor(private readonly transport: ApiTransport) {}

  async listModels(): Promise<TirTokenFactoryApiModel[]> {
    const response = await this.read(() =>
      this.transport.get<ApiEnvelope<unknown>>(MODELS_PATH)
    );
    return asArray(response.data) as TirTokenFactoryApiModel[];
  }

  async getMetrics(
    model: string,
    range: string
  ): Promise<TirTokenFactoryApiMetrics> {
    const response = await this.read(() =>
      this.transport.get<ApiEnvelope<TirTokenFactoryApiMetrics>>(
        MODEL_METRICS_PATH,
        { query: { model, range } }
      )
    );
    return response.data;
  }

  async listApiKeys(): Promise<TirTokenFactoryApiKey[]> {
    const response = await this.read(() =>
      this.transport.get<ApiEnvelope<unknown>>(API_KEYS_PATH)
    );
    return asArray(response.data) as TirTokenFactoryApiKey[];
  }

  async createApiKey(
    input: TirTokenFactoryCreateInput
  ): Promise<TirTokenFactoryApiCreatedKey> {
    const response = await this.write('POST', () =>
      this.transport.post<TirTokenFactoryApiCreatedKey>(API_KEYS_PATH, {
        body: input,
        parseResponse: parseCreatedKey
      })
    );
    return response;
  }

  async blockApiKey(
    id: string,
    reason: string | undefined
  ): Promise<TirTokenFactoryApiKey> {
    const response = await this.write('POST', () =>
      this.transport.post<ApiEnvelope<TirTokenFactoryApiKey>>(
        `${API_KEYS_PATH}${id}/block/`,
        { body: reason === undefined ? {} : { reason } }
      )
    );
    return response.data;
  }

  async unblockApiKey(id: string): Promise<TirTokenFactoryApiKey> {
    const response = await this.write('POST', () =>
      this.transport.post<ApiEnvelope<TirTokenFactoryApiKey>>(
        `${API_KEYS_PATH}${id}/unblock/`,
        { body: {} }
      )
    );
    return response.data;
  }

  async deleteApiKey(id: string): Promise<void> {
    await this.write('DELETE', () =>
      this.transport.delete(`${API_KEYS_PATH}${id}/`)
    );
  }

  async getAnalytics(range: string): Promise<TirTokenFactoryApiAnalytics> {
    const response = await this.read(() =>
      this.transport.get<ApiEnvelope<TirTokenFactoryApiAnalytics>>(
        ANALYTICS_PATH,
        { query: { range } }
      )
    );
    return response.data;
  }

  async getAccount(): Promise<TirTokenFactoryApiAccount> {
    const response = await this.read(() =>
      this.transport.get<ApiEnvelope<TirTokenFactoryApiAccount>>(ACCOUNT_PATH)
    );
    return response.data;
  }

  private async read<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error: unknown) {
      throw toUpstreamFailure(
        error,
        'GET',
        TIR_TOKEN_FACTORY_READ_UPSTREAM_PATTERNS
      );
    }
  }

  private async write<T>(
    method: HttpMethod,
    run: () => Promise<T>
  ): Promise<T> {
    try {
      return await run();
    } catch (error: unknown) {
      throw toUpstreamFailure(
        error,
        method,
        TIR_TOKEN_FACTORY_WRITE_UPSTREAM_PATTERNS
      );
    }
  }
}

function toUpstreamFailure(
  error: unknown,
  method: HttpMethod,
  patterns: readonly RegExp[]
): Error {
  const mapped = asUpstreamFailure(error, method, patterns);
  return mapped instanceof Error
    ? mapped
    : new Error('The Token Factory request failed.');
}

// Read the secret first: if the answer carries one, return a partial object
// for every other field that is missing, rather than fail and let the shared
// response preview describe a body that holds it.
function parseCreatedKey(payload: unknown): TirTokenFactoryApiCreatedKey {
  const record = asRecord(payload);
  const data = asRecord(record?.data) ?? record;
  const key = asString(data?.key);
  if (key === undefined || key === '') {
    throw new Error('The create answer did not include the API key.');
  }

  return {
    base_url: optionalString(data, 'base_url'),
    block_reason: asString(data?.block_reason) ?? '',
    blocked_by: optionalString(data, 'blocked_by'),
    created_at: optionalString(data, 'created_at'),
    display: optionalString(data, 'display'),
    expires_at: optionalString(data, 'expires_at'),
    id: optionalString(data, 'id'),
    key,
    name: optionalString(data, 'name'),
    status: optionalString(data, 'status')
  };
}

function optionalString(
  record: Record<string, unknown> | undefined,
  name: string
): string | null {
  return asString(record?.[name]) ?? null;
}
