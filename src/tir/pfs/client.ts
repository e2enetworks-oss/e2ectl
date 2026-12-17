// API quirks:
// - No route for one PFS: get and --wait read the list.
// - location goes in the query, never in the create body.
// - Update does not send name.
// - The service reads the text of a 404, not only the status.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirPfsApiItem } from './types.js';

const PFS_PATH = '/pfs/';

export interface TirPfsClient {
  createPfs(body: { disk_size: number; name: string }): Promise<TirPfsApiItem>;
  deletePfs(id: number): Promise<void>;
  listPfs(): Promise<TirPfsApiItem[]>;
  updatePfs(id: number, diskSize: number): Promise<void>;
}

export class TirPfsApiClient implements TirPfsClient {
  constructor(private readonly transport: ApiTransport) {}

  async createPfs(body: {
    disk_size: number;
    name: string;
  }): Promise<TirPfsApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirPfsApiItem>>(
      PFS_PATH,
      { body: { disk_size: body.disk_size, name: body.name } }
    );
    return response.data;
  }

  async deletePfs(id: number): Promise<void> {
    await this.transport.delete(`${PFS_PATH}${id}/`);
  }

  async listPfs(): Promise<TirPfsApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirPfsApiItem[]>>(PFS_PATH);
    return response.data;
  }

  async updatePfs(id: number, diskSize: number): Promise<void> {
    await this.transport.request({
      body: { disk_size: diskSize },
      method: 'PUT',
      path: `${PFS_PATH}${id}/`
    });
  }
}
