// API quirks:
// - GET /reserved_ips/ lists the public IPs only, with the limit and the
//   free count beside them, and is whole unless page_no and per_page are
//   sent.
// - Create takes an empty body; a stray service_id would be stored.
// - There is no get by id: <id>/ answers DELETE only.
// - A training cluster keeps its address through the cluster's own action
//   route; the reply is the new reserved IP, already attached.
// - VPC IPs have their own list, private-ip/, which /reserved_ips/ leaves
//   out. Reserving one takes the MyAccount VPC's network id and project;
//   private-ip/<id>/ releases it.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirReservedIpApiItem,
  TirReservedIpApiList,
  TirVpcIpApiItem,
  TirVpcIpCreateBody
} from './types.js';

const RESERVED_IPS_PATH = '/reserved_ips/';
const VPC_IPS_PATH = `${RESERVED_IPS_PATH}private-ip/`;

export interface TirReservedIpClient {
  createReservedIp(): Promise<TirReservedIpApiItem>;
  createVpcIp(body: TirVpcIpCreateBody): Promise<TirVpcIpApiItem>;
  deleteReservedIp(id: number): Promise<void>;
  deleteVpcIp(id: number): Promise<void>;
  listReservedIps(): Promise<TirReservedIpApiList>;
  listVpcIps(): Promise<TirVpcIpApiItem[]>;
  reserveNotebookIp(notebookId: number): Promise<TirReservedIpApiItem>;
  reserveTrainingClusterIp(clusterId: number): Promise<TirReservedIpApiItem>;
}

export class TirReservedIpApiClient implements TirReservedIpClient {
  constructor(private readonly transport: ApiTransport) {}

  async createReservedIp(): Promise<TirReservedIpApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirReservedIpApiItem>
    >(RESERVED_IPS_PATH, { body: {} });

    return response.data;
  }

  async createVpcIp(body: TirVpcIpCreateBody): Promise<TirVpcIpApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirVpcIpApiItem>>(
      VPC_IPS_PATH,
      { body: { ...body } }
    );

    return response.data;
  }

  async deleteReservedIp(id: number): Promise<void> {
    await this.transport.delete(`${RESERVED_IPS_PATH}${id}/`);
  }

  async deleteVpcIp(id: number): Promise<void> {
    await this.transport.delete(`${VPC_IPS_PATH}${id}/`);
  }

  async listReservedIps(): Promise<TirReservedIpApiList> {
    const response =
      await this.transport.get<ApiEnvelope<TirReservedIpApiList>>(
        RESERVED_IPS_PATH
      );

    return response.data;
  }

  async listVpcIps(): Promise<TirVpcIpApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirVpcIpApiItem[]>>(VPC_IPS_PATH);

    return response.data;
  }

  async reserveNotebookIp(notebookId: number): Promise<TirReservedIpApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirReservedIpApiItem>
    >({
      body: {},
      method: 'PUT',
      path: `/notebooks/${notebookId}/reserve-ip/`
    });

    return response.data;
  }

  async reserveTrainingClusterIp(
    clusterId: number
  ): Promise<TirReservedIpApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirReservedIpApiItem>
    >({
      body: { action: 'reserve_ip' },
      method: 'PUT',
      path: `/distributed_jobs_v2/cluster/${clusterId}/`
    });

    return response.data;
  }
}
