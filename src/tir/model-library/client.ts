// API quirks:
// - The catalogue list is whole; there is no server-side search. The
//   console filters the loaded rows, so the service does the same.
// - A detail 404 names an unknown slug.
// - The recipe framework/version id on a row is not the framework-mode vLLM
//   version, so it is never used to build a deploy command.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import { asUpstreamFailure } from '../api.js';
import type { TirModelLibraryApiItem } from './types.js';

const MODEL_LIBRARY_PATH = '/serving/inference/model-library/';

// A catalogue read whose backend wraps a failed upstream call. A read is
// retried by the waiter, so it exits 5 rather than looking like a refusal.
const UPSTREAM_PATTERNS = [
  /model library is not configured/i,
  /updation_failed/i,
  /temporarily unavailable/i
];

export interface TirModelLibraryClient {
  getModel(slug: string): Promise<TirModelLibraryApiItem>;
  listModels(): Promise<TirModelLibraryApiItem[]>;
}

export class TirModelLibraryApiClient implements TirModelLibraryClient {
  constructor(private readonly transport: ApiTransport) {}

  async getModel(slug: string): Promise<TirModelLibraryApiItem> {
    try {
      const response = await this.transport.get<
        ApiEnvelope<TirModelLibraryApiItem>
      >(`${MODEL_LIBRARY_PATH}${encodeURIComponent(slug)}/`);
      return response.data;
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }

  async listModels(): Promise<TirModelLibraryApiItem[]> {
    try {
      const response =
        await this.transport.get<ApiEnvelope<TirModelLibraryApiItem[]>>(
          MODEL_LIBRARY_PATH
        );
      return Array.isArray(response.data) ? response.data : [];
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }
}
