// API quirks:
// - The list is paged; page_no and per_page fetch one page, and total_count
//   rides beside data in the reply.
// - A row carries created_by and integration_details; only id, name and
//   integration_type are used.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirIntegrationApiItem } from './types.js';

const INTEGRATIONS_PATH = '/integrations/';
const PAGE_SIZE = 100;

export interface TirIntegrationClient {
  // integrationType is the API spelling, such as hugging_face.
  listIntegrations(integrationType: string): Promise<TirIntegrationApiItem[]>;
}

// The CLI spelling to the API's.
export function toApiIntegrationType(type: string): string {
  return type.replaceAll('-', '_');
}

export class TirIntegrationApiClient implements TirIntegrationClient {
  constructor(private readonly transport: ApiTransport) {}

  async listIntegrations(
    integrationType: string
  ): Promise<TirIntegrationApiItem[]> {
    const items: TirIntegrationApiItem[] = [];
    for (let page = 1; page <= 100; page += 1) {
      const response = await this.transport.get<
        ApiEnvelope<TirIntegrationApiItem[]> & { total_count?: number }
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
}
