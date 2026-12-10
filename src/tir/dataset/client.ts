// API quirks:
// - Every object storage row in the list, and the detail, carries the
//   bucket's secret key. The service never reads it outside credential get.
// - The list syncs every dataset's status first; one failed lookup fails
//   the whole list with a 412.
// - Bucket names are shared by every E2E Object Storage customer, so create
//   checks the name first.
// - Object lists are paged; page_no and per_page fetch one page.
// - objects/urls/ answers with a presigned link (a credential) as data.
// - Emptying a bucket is queued; the reply only acknowledges it.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirBucketAvailability,
  TirDatasetApiItem,
  TirDatasetObjectApiItem
} from './types.js';

const DATASETS_PATH = '/datasets/';
const OBJECT_PAGE_SIZE = 100;

export interface TirDatasetClient {
  checkBucketName(name: string): Promise<TirBucketAvailability>;
  createDataset(body: Record<string, unknown>): Promise<TirDatasetApiItem>;
  deleteDataset(id: number): Promise<void>;
  deleteObject(id: number, objectName: string): Promise<void>;
  emptyDataset(id: number): Promise<void>;
  getDataset(id: number): Promise<TirDatasetApiItem>;
  getObjectUrl(
    id: number,
    objectName: string,
    direction: 'download' | 'upload'
  ): Promise<string>;
  listDatasets(): Promise<TirDatasetApiItem[]>;
  listObjects(
    id: number,
    prefix: string | undefined
  ): Promise<TirDatasetObjectApiItem[]>;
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

  async deleteObject(id: number, objectName: string): Promise<void> {
    await this.transport.delete(`${DATASETS_PATH}${id}/objects/`, {
      query: { object_name: objectName }
    });
  }

  async emptyDataset(id: number): Promise<void> {
    await this.transport.request({
      body: {},
      method: 'PUT',
      path: `${DATASETS_PATH}${id}/objects/empty/`
    });
  }

  async getObjectUrl(
    id: number,
    objectName: string,
    direction: 'download' | 'upload'
  ): Promise<string> {
    const response = await this.transport.get<ApiEnvelope<string>>(
      `${DATASETS_PATH}${id}/objects/urls/`,
      { query: { action: direction, file_name: objectName } }
    );
    return response.data;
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

  async listObjects(
    id: number,
    prefix: string | undefined
  ): Promise<TirDatasetObjectApiItem[]> {
    const items: TirDatasetObjectApiItem[] = [];
    for (let page = 1; page <= 1000; page += 1) {
      const response = await this.transport.get<
        ApiEnvelope<TirDatasetObjectApiItem[]> & { total_count?: number }
      >(`${DATASETS_PATH}${id}/objects/`, {
        query: {
          ...(prefix === undefined || prefix === '' ? {} : { prefix }),
          page_no: String(page),
          per_page: String(OBJECT_PAGE_SIZE)
        }
      });
      const rows = Array.isArray(response.data) ? response.data : [];
      items.push(...rows);
      if (
        rows.length < OBJECT_PAGE_SIZE ||
        (response.total_count !== undefined &&
          items.length >= response.total_count)
      ) {
        break;
      }
    }

    return items;
  }

  async resizeDataset(id: number, diskSize: number): Promise<void> {
    await this.transport.request({
      body: { pvc: { disk_size: diskSize } },
      method: 'PUT',
      path: `${DATASETS_PATH}${id}/`
    });
  }
}
