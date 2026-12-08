// API quirks:
// - Lists are whole unless page_no and per_page are sent, so none are sent.
// - get reconciles a Creating row, so --wait polls it.
// - create checks the CIDR on cidr/validate/ first; the free ranges come
//   from cidr/available/ only when the check refuses.
// - Attach and detach validate with a raw DRF body (no envelope); the
//   transport flattens it.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirVpcApiItem,
  TirVpcCidrAvailability,
  TirVpcCidrValidation
} from './types.js';

const VPC_PATH = '/vpc/';

export interface TirVpcClient {
  // What a VM joins a VPC with: attach is keyed by the VPC, and needs the
  // subnet id.
  attachResource(vpcId: number, body: Record<string, unknown>): Promise<void>;
  createVpc(body: { cidr: string; name: string }): Promise<TirVpcApiItem>;
  deleteVpc(id: number): Promise<void>;
  detachResource(vpcId: number, body: Record<string, unknown>): Promise<void>;
  getCidrAvailability(): Promise<TirVpcCidrAvailability>;
  getVpc(id: number): Promise<TirVpcApiItem>;
  listVpcs(): Promise<TirVpcApiItem[]>;
  updateVpc(id: number, body: { name: string }): Promise<TirVpcApiItem>;
  validateCidr(cidr: string): Promise<TirVpcCidrValidation>;
}

export class TirVpcApiClient implements TirVpcClient {
  constructor(private readonly transport: ApiTransport) {}

  async attachResource(
    vpcId: number,
    body: Record<string, unknown>
  ): Promise<void> {
    await this.transport.post(`${VPC_PATH}${vpcId}/attach/`, { body });
  }

  async createVpc(body: {
    cidr: string;
    name: string;
  }): Promise<TirVpcApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirVpcApiItem>>(
      VPC_PATH,
      { body }
    );
    return response.data;
  }

  async deleteVpc(id: number): Promise<void> {
    await this.transport.delete(`${VPC_PATH}${id}/`);
  }

  async detachResource(
    vpcId: number,
    body: Record<string, unknown>
  ): Promise<void> {
    await this.transport.post(`${VPC_PATH}${vpcId}/detach/`, { body });
  }

  async getCidrAvailability(): Promise<TirVpcCidrAvailability> {
    const response = await this.transport.get<
      ApiEnvelope<TirVpcCidrAvailability>
    >(`${VPC_PATH}cidr/available/`);
    return response.data;
  }

  async getVpc(id: number): Promise<TirVpcApiItem> {
    const response = await this.transport.get<ApiEnvelope<TirVpcApiItem>>(
      `${VPC_PATH}${id}/`
    );
    return response.data;
  }

  async listVpcs(): Promise<TirVpcApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirVpcApiItem[]>>(VPC_PATH);
    return response.data;
  }

  async updateVpc(id: number, body: { name: string }): Promise<TirVpcApiItem> {
    const response = await this.transport.request<ApiEnvelope<TirVpcApiItem>>({
      body,
      method: 'PUT',
      path: `${VPC_PATH}${id}/`
    });
    return response.data;
  }

  async validateCidr(cidr: string): Promise<TirVpcCidrValidation> {
    const response = await this.transport.get<
      ApiEnvelope<TirVpcCidrValidation>
    >(`${VPC_PATH}cidr/validate/`, { query: { cidr } });
    return response.data;
  }
}
