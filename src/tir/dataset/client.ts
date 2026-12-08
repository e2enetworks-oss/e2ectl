// API quirks:
// - Every object storage row in the list, and the detail, carries the
//   bucket's secret key. The service never reads it outside credential get.
// - The list syncs every dataset's status first; one failed lookup fails
//   the whole list with a 412.
// - Bucket names are shared by every E2E Object Storage customer, so create
//   checks the name first.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirBucketAvailability, TirDatasetApiItem } from './types.js';

const DATASETS_PATH = '/datasets/';

export interface TirDatasetClient {
  checkBucketName(name: string): Promise<TirBucketAvailability>;
  createDataset(body: Record<string, unknown>): Promise<TirDatasetApiItem>;
  deleteDataset(id: number): Promise<void>;
  getDataset(id: number): Promise<TirDatasetApiItem>;
  listDatasets(): Promise<TirDatasetApiItem[]>;
  resizeDataset(id: number, diskSize: number): Promise<void>;
}

export class TirDatasetApiClient implements TirDatasetClient {
  constructor(private readonly transport: ApiTransport) {}

  async checkBucketName(name: string): Promise<TirBucketAvailability> {
    const response = await this.transport.get<
      ApiEnvelope<TirBucketAvailability>
    >(`${DATASETS_PATH}bucket-name-availability/`, {
      query: { bucket_name: name }
    });
    return response.data;
  }

  async createDataset(
    body: Record<string, unknown>
  ): Promise<TirDatasetApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirDatasetApiItem>>(
      DATASETS_PATH,
      { body }
    );
    return response.data;
  }

  async deleteDataset(id: number): Promise<void> {
    await this.transport.delete(`${DATASETS_PATH}${id}/`);
  }

  async getDataset(id: number): Promise<TirDatasetApiItem> {
    const response = await this.transport.get<ApiEnvelope<TirDatasetApiItem>>(
      `${DATASETS_PATH}${id}/`
    );
    return response.data;
  }

  async listDatasets(): Promise<TirDatasetApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirDatasetApiItem[]>>(DATASETS_PATH);
    return response.data;
  }

  async resizeDataset(id: number, diskSize: number): Promise<void> {
    await this.transport.request({
      body: { pvc: { disk_size: diskSize } },
      method: 'PUT',
      path: `${DATASETS_PATH}${id}/`
    });
  }
}
