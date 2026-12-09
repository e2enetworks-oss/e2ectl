// API quirks the service and formatter absorb:
// - Every list and detail read re-syncs the status from the platform; a
//   platform outage answers 412 instead of data. Restoring and Restore Failed
//   are never overwritten by a read.
// - A create answers "Creating"; the first list or get reports "Deploying",
//   then "Running". The platform object exists before the reply, so a
//   transient 412 on a wait read is covered by the shared waiter's retries.
// - The action endpoints answer a string in data; delete answers {} plus a
//   message. Re-read for state.
// - The detail serializer carries both API keys (from the key store); the list
//   does not. A key-store failure turns a detail GET, and a create reply, into
//   a 412.
// - dashboard_url is "" before an endpoint exists; endpoint_url is a bare
//   hostname.
// - Snapshot rows have no size and no detail route; the list is the read.
// - The gauge and the monitor series can fail upstream, wrapped as a 4xx; the
//   CLI treats that as a retryable read.
// - Hardware metrics are one series per node-<n>; service metrics are one
//   time_series/value_series pair. The interval "30d" is sent as "1mn".
import type {
  ApiEnvelope,
  ApiTransport,
  HttpMethod
} from '../../http/index.js';
import { asUpstreamFailure } from '../api.js';
import type {
  TirVectorDbApiGauge,
  TirVectorDbApiItem,
  TirVectorDbApiMetric,
  TirVectorDbApiSnapshot,
  TirVectorDbApiSnapshotCreated
} from './types.js';

const VECTOR_DB_PATH = '/vector_db/';

// Backend 4xx replies that wrap an upstream call that failed. On a read they
// exit 5 so a script retries and a wait can absorb one; on a write they are
// TIR_WRITE_UNCERTAIN. Deterministic refusals (name taken, not running, no
// capacity, no credit, snapshot in progress, a missing snapshot) are not here
// and keep their own codes in the service.
export const TIR_VECTOR_DB_UPSTREAM_FAILURES: readonly RegExp[] = [
  /Error while fetching VectorDB details/i,
  // The metrics backend could not be reached.
  /server connection error/i,
  /couldn't complete your request right now/i,
  /VectorDB creation failed/i,
  /VectorDB updation failed/i,
  /VectorDB deletion failed/i,
  /Failed to start Vector DB/i,
  /Failed to stop Vector DB/i,
  /Qdrant Disk Size updation failed/i,
  /Snapshot Creation Failed/i,
  /Snapshot Restoration Failed/i
];

export interface TirVectorDbClient {
  createSnapshot(id: number): Promise<TirVectorDbApiSnapshotCreated>;
  createVectorDb(body: TirVectorDbCreateBody): Promise<TirVectorDbApiItem>;
  deleteSnapshot(id: number, snapshotId: number): Promise<void>;
  deleteVectorDb(id: number): Promise<void>;
  getGauge(id: number, metricName: string): Promise<TirVectorDbApiGauge>;
  getGaugeAll(id: number): Promise<TirVectorDbApiGauge>;
  getMetric(
    id: number,
    metricName: string,
    interval: string
  ): Promise<TirVectorDbApiMetric>;
  getVectorDb(id: number): Promise<TirVectorDbApiItem>;
  listSnapshots(id: number): Promise<TirVectorDbApiSnapshot[]>;
  listVectorDbs(): Promise<TirVectorDbApiItem[]>;
  restoreSnapshot(id: number, snapshotId: number): Promise<void>;
  startVectorDb(id: number): Promise<void>;
  stopVectorDb(id: number): Promise<void>;
  updateDisk(id: number, diskSize: number): Promise<TirVectorDbApiItem>;
  updateReplicas(id: number, replicas: number): Promise<TirVectorDbApiItem>;
}

export interface TirVectorDbCreateCollectionBody {
  collection_name: string;
  replication_factor: number;
  shard_number: number;
  sharding_method: 'auto';
  vectors: { distance: string; size: number };
}

export interface TirVectorDbCreateBody {
  collections: TirVectorDbCreateCollectionBody;
  disk_size: number;
  is_pvc_encrypted: boolean;
  name: string;
  replicas: number;
  // The hourly plan; without it the API falls back to a custom plan.
  sku_item_price_id: number;
  vectordb_type: 'Qdrant';
}

export class TirVectorDbApiClient implements TirVectorDbClient {
  constructor(private readonly transport: ApiTransport) {}

  async listVectorDbs(): Promise<TirVectorDbApiItem[]> {
    return await this.read(async () => {
      const response =
        await this.transport.get<ApiEnvelope<TirVectorDbApiItem[]>>(
          VECTOR_DB_PATH
        );
      return response.data;
    });
  }

  async getVectorDb(id: number): Promise<TirVectorDbApiItem> {
    return await this.read(async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirVectorDbApiItem>
      >(`${VECTOR_DB_PATH}${id}/`);
      return response.data;
    });
  }

  async createVectorDb(
    body: TirVectorDbCreateBody
  ): Promise<TirVectorDbApiItem> {
    return await this.write(async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirVectorDbApiItem>
      >(VECTOR_DB_PATH, { body });
      return response.data;
    });
  }

  async updateReplicas(
    id: number,
    replicas: number
  ): Promise<TirVectorDbApiItem> {
    return await this.write(async () => {
      const response = await this.transport.request<
        ApiEnvelope<TirVectorDbApiItem>
      >({
        body: { replicas },
        method: 'PUT',
        path: `${VECTOR_DB_PATH}${id}/`
      });
      return response.data;
    });
  }

  async updateDisk(id: number, diskSize: number): Promise<TirVectorDbApiItem> {
    return await this.write(async () => {
      const response = await this.transport.request<
        ApiEnvelope<TirVectorDbApiItem>
      >({
        body: { disk_size: diskSize },
        method: 'PUT',
        path: `${VECTOR_DB_PATH}${id}/pvcs/`
      });
      return response.data;
    });
  }

  async startVectorDb(id: number): Promise<void> {
    await this.write(async () => {
      await this.transport.request({
        method: 'PUT',
        path: `${VECTOR_DB_PATH}${id}/actions/`,
        query: { action: 'start' }
      });
    });
  }

  async stopVectorDb(id: number): Promise<void> {
    await this.write(async () => {
      await this.transport.request({
        method: 'PUT',
        path: `${VECTOR_DB_PATH}${id}/actions/`,
        query: { action: 'stop' }
      });
    });
  }

  async deleteVectorDb(id: number): Promise<void> {
    await this.write(async () => {
      await this.transport.delete(`${VECTOR_DB_PATH}${id}/`);
    });
  }

  async listSnapshots(id: number): Promise<TirVectorDbApiSnapshot[]> {
    return await this.read(async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirVectorDbApiSnapshot[]>
      >(`${VECTOR_DB_PATH}${id}/snapshot/`);
      return response.data;
    });
  }

  async createSnapshot(id: number): Promise<TirVectorDbApiSnapshotCreated> {
    return await this.write(async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirVectorDbApiSnapshotCreated>
      >(`${VECTOR_DB_PATH}${id}/snapshot/`);
      return response.data;
    });
  }

  async restoreSnapshot(id: number, snapshotId: number): Promise<void> {
    await this.write(async () => {
      await this.transport.request({
        method: 'PUT',
        path: `${VECTOR_DB_PATH}${id}/snapshot/${snapshotId}/restore/`
      });
    });
  }

  async deleteSnapshot(id: number, snapshotId: number): Promise<void> {
    await this.write(async () => {
      await this.transport.delete(
        `${VECTOR_DB_PATH}${id}/snapshot/${snapshotId}/`
      );
    });
  }

  async getGauge(id: number, metricName: string): Promise<TirVectorDbApiGauge> {
    return await this.read(async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirVectorDbApiGauge>
      >(`${VECTOR_DB_PATH}${id}/metrics/gauge/${metricName}/`);
      return response.data;
    });
  }

  async getGaugeAll(id: number): Promise<TirVectorDbApiGauge> {
    return await this.getGauge(id, 'all');
  }

  async getMetric(
    id: number,
    metricName: string,
    interval: string
  ): Promise<TirVectorDbApiMetric> {
    return await this.read(async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirVectorDbApiMetric>
      >(`${VECTOR_DB_PATH}${id}/metrics/${metricName}/`, {
        query: { interval }
      });
      return response.data;
    });
  }

  private async read<T>(call: () => Promise<T>): Promise<T> {
    return await this.run('GET', call);
  }

  private async write<T>(call: () => Promise<T>): Promise<T> {
    return await this.run('POST', call);
  }

  private async run<T>(method: HttpMethod, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error: unknown) {
      throw asUpstreamFailure(error, method, TIR_VECTOR_DB_UPSTREAM_FAILURES);
    }
  }
}
