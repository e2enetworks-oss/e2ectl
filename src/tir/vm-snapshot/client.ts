// API quirks: none known yet. List each one here as you find it.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirVmSnapshotItem } from './types.js';

const VM_SNAPSHOT_PATH = '/vm-snapshot/';

export interface TirVmSnapshotClient {
  listItems(): Promise<TirVmSnapshotItem[]>;
}

export class TirVmSnapshotApiClient implements TirVmSnapshotClient {
  constructor(private readonly transport: ApiTransport) {}

  async listItems(): Promise<TirVmSnapshotItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirVmSnapshotItem[]>>(
        VM_SNAPSHOT_PATH
      );

    return response.data;
  }
}
