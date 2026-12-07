// API quirks:
// - Create answers 200, not 201.
// - disk_size in replies is rounded ("1 TB" for 1500 GB); size_in_gb
//   ("1500 GB") is exact.
// - "In use" on delete is a 404, and resize failures are 400 or 412, so
//   the service reads the text, not the status.
// - The id in the path is not checked: a non-number is a 500.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirSfsApiItem } from './types.js';

const SFS_PATH = '/distributed_jobs/sfs/';

export interface TirSfsClient {
  createSfs(body: { disk_size: number; name: string }): Promise<TirSfsApiItem>;
  deleteSfs(id: number): Promise<void>;
  getSfs(id: number): Promise<TirSfsApiItem>;
  listSfs(): Promise<TirSfsApiItem[]>;
  updateSfs(id: number, diskSize: number): Promise<TirSfsApiItem>;
}

export class TirSfsApiClient implements TirSfsClient {
  constructor(private readonly transport: ApiTransport) {}

  async createSfs(body: {
    disk_size: number;
    name: string;
  }): Promise<TirSfsApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirSfsApiItem>>(
      SFS_PATH,
      { body }
    );
    return response.data;
  }

  async deleteSfs(id: number): Promise<void> {
    await this.transport.delete(`${SFS_PATH}${id}/`);
  }

  async getSfs(id: number): Promise<TirSfsApiItem> {
    const response = await this.transport.get<ApiEnvelope<TirSfsApiItem>>(
      `${SFS_PATH}${id}/`
    );
    return response.data;
  }

  async listSfs(): Promise<TirSfsApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirSfsApiItem[]>>(SFS_PATH);
    return response.data;
  }

  async updateSfs(id: number, diskSize: number): Promise<TirSfsApiItem> {
    const response = await this.transport.request<ApiEnvelope<TirSfsApiItem>>({
      body: { disk_size: diskSize },
      method: 'PUT',
      path: `${SFS_PATH}${id}/`
    });
    return response.data;
  }
}
