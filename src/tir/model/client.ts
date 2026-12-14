// API quirks:
// - Every repository row, and the detail, carries the bucket secret key.
//   Only the service's credential get reads it.
// - Lists are paged; page_no and per_page fetch one page.
// - A repository read can wrap a failed status sync in a 412.
// - objects/ answers with a presigned link (a credential) as data.
import { AppError, EXIT_CODES } from '../../core/errors.js';
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import { asUpstreamFailure } from '../api.js';
import type { TirModelApiItem, TirModelObjectApiItem } from './types.js';

const MODELS_PATH = '/serving/model/';
const PAGE_SIZE = 100;

const UPSTREAM_PATTERNS = [
  /unable to fetch model/i,
  /model service/i,
  /temporarily unavailable/i
];

export interface TirModelClient {
  createModel(body: Record<string, unknown>): Promise<TirModelApiItem>;
  deleteModel(id: number): Promise<void>;
  deleteObject(id: number, objectName: string): Promise<void>;
  getModel(id: number): Promise<TirModelApiItem>;
  getObjectUrl(
    id: number,
    objectName: string,
    direction: 'download' | 'upload'
  ): Promise<string>;
  listModels(): Promise<TirModelApiItem[]>;
  listObjects(
    id: number,
    prefix: string | undefined
  ): Promise<TirModelObjectApiItem[]>;
}

export class TirModelApiClient implements TirModelClient {
  constructor(private readonly transport: ApiTransport) {}

  async createModel(body: Record<string, unknown>): Promise<TirModelApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirModelApiItem>>(
      MODELS_PATH,
      { body }
    );
    return response.data;
  }

  async deleteModel(id: number): Promise<void> {
    await this.transport.delete(`${MODELS_PATH}${id}/`);
  }

  async deleteObject(id: number, objectName: string): Promise<void> {
    await this.transport.delete(`${MODELS_PATH}${id}/bucket/`, {
      query: { object_name: objectName }
    });
  }

  async getModel(id: number): Promise<TirModelApiItem> {
    try {
      const response = await this.transport.get<ApiEnvelope<TirModelApiItem>>(
        `${MODELS_PATH}${id}/`
      );
      return response.data;
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }

  async getObjectUrl(
    id: number,
    objectName: string,
    direction: 'download' | 'upload'
  ): Promise<string> {
    const response = await this.transport.get<ApiEnvelope<string>>(
      `${MODELS_PATH}${id}/objects/`,
      { query: { action: direction, file_name: objectName } }
    );
    return response.data;
  }

  async listModels(): Promise<TirModelApiItem[]> {
    const items: TirModelApiItem[] = [];
    for (let page = 1; page <= 1000; page += 1) {
      let rows: TirModelApiItem[];
      let total: number | undefined;
      try {
        const response = await this.transport.get<
          ApiEnvelope<TirModelApiItem[]> & { total_count?: number }
        >(MODELS_PATH, {
          query: { page_no: String(page), per_page: String(PAGE_SIZE) }
        });
        rows = Array.isArray(response.data) ? response.data : [];
        total = response.total_count;
      } catch (error: unknown) {
        throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
      }

      items.push(...rows);
      if (rows.length < PAGE_SIZE) {
        break;
      }
      if (total !== undefined && items.length >= total) {
        break;
      }
    }

    return items;
  }

  async listObjects(
    id: number,
    prefix: string | undefined
  ): Promise<TirModelObjectApiItem[]> {
    // A repository with more keys than this is not something a customer should
    // page through; a folder prefix brings it back under the bound.
    const MAX_PAGES = 1000;
    const items: TirModelObjectApiItem[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let rows: TirModelObjectApiItem[];
      let total: number | undefined;
      try {
        const response = await this.transport.get<
          ApiEnvelope<TirModelObjectApiItem[]> & { total_count?: number }
        >(`${MODELS_PATH}${id}/bucket/`, {
          query: {
            ...(prefix === undefined || prefix === '' ? {} : { prefix }),
            page_no: String(page),
            per_page: String(PAGE_SIZE)
          }
        });
        rows = Array.isArray(response.data) ? response.data : [];
        total = response.total_count;
      } catch (error: unknown) {
        throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
      }

      items.push(...rows);
      if (rows.length < PAGE_SIZE) {
        return items;
      }
      if (total !== undefined && items.length >= total) {
        return items;
      }
    }

    throw new AppError(
      'This model repository or folder has too many objects to list at once.',
      {
        code: 'TIR_MODEL_LIST_TOO_LARGE',
        exitCode: EXIT_CODES.general,
        suggestion: 'List a folder with --prefix, or use the console.'
      }
    );
  }
}
