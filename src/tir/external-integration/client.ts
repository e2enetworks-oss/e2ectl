// API quirks:
// - The list is paged; page_no and per_page fetch one page, and total_count
//   rides beside data in the reply.
// - A row carries created_by and integration_details; only id, name and
//   integration_type are used. The token is stored apart and never returned.
// - The detail read answers 201, not 200.
// - Create and update check the token with Hugging Face, GitHub or W&B before
//   saving; a rejected token is a 400.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirExternalIntegrationApiItem } from './types.js';

const INTEGRATIONS_PATH = '/integrations/';
const PAGE_SIZE = 100;

export interface TirExternalIntegrationClient {
  createIntegration(
    body: Record<string, unknown>
  ): Promise<TirExternalIntegrationApiItem>;
  deleteIntegration(id: number): Promise<void>;
  getIntegration(id: number): Promise<TirExternalIntegrationApiItem>;
  // integrationType is the API spelling, such as hugging_face.
  listIntegrations(
    integrationType: string
  ): Promise<TirExternalIntegrationApiItem[]>;
  updateIntegration(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirExternalIntegrationApiItem>;
}

// The CLI spelling to the API's.
export function toApiIntegrationType(type: string): string {
  return type.replaceAll('-', '_');
}

export class TirExternalIntegrationApiClient implements TirExternalIntegrationClient {
  constructor(private readonly transport: ApiTransport) {}

  async createIntegration(
    body: Record<string, unknown>
  ): Promise<TirExternalIntegrationApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirExternalIntegrationApiItem>
    >(INTEGRATIONS_PATH, { body });
    return response.data;
  }

  async deleteIntegration(id: number): Promise<void> {
    await this.transport.delete(`${INTEGRATIONS_PATH}${id}/`);
  }

  async getIntegration(id: number): Promise<TirExternalIntegrationApiItem> {
    const response = await this.transport.get<
      ApiEnvelope<TirExternalIntegrationApiItem>
    >(`${INTEGRATIONS_PATH}${id}/`);
    return response.data;
  }

  async listIntegrations(
    integrationType: string
  ): Promise<TirExternalIntegrationApiItem[]> {
    const items: TirExternalIntegrationApiItem[] = [];
    for (let page = 1; page <= 100; page += 1) {
      const response = await this.transport.get<
        ApiEnvelope<TirExternalIntegrationApiItem[]> & { total_count?: number }
      >(INTEGRATIONS_PATH, {
        query: {
          integration_type: integrationType,
          page_no: String(page),
          per_page: String(PAGE_SIZE)
        }
      });
      const rows = Array.isArray(response.data) ? response.data : [];
      items.push(...rows);

      if (rows.length < PAGE_SIZE) {
        break;
      }
      if (
        response.total_count !== undefined &&
        items.length >= response.total_count
      ) {
        break;
      }
    }

    return items;
  }

  async updateIntegration(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirExternalIntegrationApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirExternalIntegrationApiItem>
    >({ body, method: 'PUT', path: `${INTEGRATIONS_PATH}${id}/` });
    return response.data;
  }
}
