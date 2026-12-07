// API quirks:
// - GET /reserved_ips/ lists the public IPs only, with the limit and the
//   free count beside them, and is whole unless page_no and per_page are
//   sent.
// - Create takes an empty body; a stray service_id would be stored.
// - There is no get by id: <id>/ answers DELETE only.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirReservedIpApiItem, TirReservedIpApiList } from './types.js';

const RESERVED_IPS_PATH = '/reserved_ips/';

export interface TirReservedIpClient {
  createReservedIp(): Promise<TirReservedIpApiItem>;
  deleteReservedIp(id: number): Promise<void>;
  listReservedIps(): Promise<TirReservedIpApiList>;
}

export class TirReservedIpApiClient implements TirReservedIpClient {
  constructor(private readonly transport: ApiTransport) {}

  async createReservedIp(): Promise<TirReservedIpApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirReservedIpApiItem>
    >(RESERVED_IPS_PATH, { body: {} });

    return response.data;
  }

  async deleteReservedIp(id: number): Promise<void> {
    await this.transport.delete(`${RESERVED_IPS_PATH}${id}/`);
  }

  async listReservedIps(): Promise<TirReservedIpApiList> {
    const response =
      await this.transport.get<ApiEnvelope<TirReservedIpApiList>>(
        RESERVED_IPS_PATH
      );

    return response.data;
  }
}
