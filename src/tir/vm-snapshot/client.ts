// API quirks:
// - There is no read by snapshot id: the lists are the reads, and every wait
//   polls a list.
// - The project list returns every tier unless `tier=local` is sent; the
//   object-storage copies it would add are not offered here.
// - The project list and delete work after the VM is deleted; every route
//   under the VM id answers 404 once it is.
// - The schedule is read at snapshots/schedule/ but saved with a PUT on
//   snapshots/, as a full replace.
// - A restore answers {id: snapshot, restore_id: run}, except the
//   object-storage fallback, which answers the run as `id`.
import { asUpstreamFailure } from '../api.js';
import type {
  ApiEnvelope,
  ApiTransport,
  HttpMethod
} from '../../http/index.js';
import type {
  TirVmSnapshotApiItem,
  TirVmSnapshotApiRestore,
  TirVmSnapshotApiRestoreStart,
  TirVmSnapshotApiSchedule,
  TirVmSnapshotScheduleRequest
} from './types.js';

const PROJECT_SNAPSHOTS_PATH = '/notebooks/vm/snapshots/';
const LOCAL_TIER = { tier: 'local' };

// Backend 4xx texts that mean the platform failed to cut or delete the
// snapshot, not that the request was refused: a read exits 5 and a write is
// uncertain.
export const VM_SNAPSHOT_UPSTREAM_PATTERNS: readonly RegExp[] = [
  /Failed to delete snapshot on /i,
  /Snapshot create failed/i
];

export interface TirVmSnapshotClient {
  createSnapshot(
    vmId: number,
    body: { snapshot_name?: string }
  ): Promise<TirVmSnapshotApiItem>;
  // Answers the API's message, which says when the VM was already gone.
  deleteSnapshot(snapshotId: number): Promise<string>;
  getSchedule(vmId: number): Promise<TirVmSnapshotApiSchedule>;
  listProjectSnapshots(): Promise<TirVmSnapshotApiItem[]>;
  listRestores(vmId: number): Promise<TirVmSnapshotApiRestore[]>;
  listVmSnapshots(vmId: number): Promise<TirVmSnapshotApiItem[]>;
  renameSnapshot(
    vmId: number,
    snapshotId: number,
    name: string
  ): Promise<TirVmSnapshotApiItem>;
  restoreSnapshot(
    vmId: number,
    snapshotId: number
  ): Promise<TirVmSnapshotApiRestoreStart>;
  updateSchedule(
    vmId: number,
    body: TirVmSnapshotScheduleRequest
  ): Promise<TirVmSnapshotApiSchedule>;
}

export class TirVmSnapshotApiClient implements TirVmSnapshotClient {
  constructor(private readonly transport: ApiTransport) {}

  async createSnapshot(
    vmId: number,
    body: { snapshot_name?: string }
  ): Promise<TirVmSnapshotApiItem> {
    return (
      await this.send<TirVmSnapshotApiItem>('POST', snapshotsPath(vmId), body)
    ).data;
  }

  async deleteSnapshot(snapshotId: number): Promise<string> {
    return (
      await this.send<unknown>(
        'DELETE',
        `${PROJECT_SNAPSHOTS_PATH}${snapshotId}/`
      )
    ).message;
  }

  async getSchedule(vmId: number): Promise<TirVmSnapshotApiSchedule> {
    return await this.read(`${snapshotsPath(vmId)}schedule/`);
  }

  async listProjectSnapshots(): Promise<TirVmSnapshotApiItem[]> {
    return await this.read(PROJECT_SNAPSHOTS_PATH, LOCAL_TIER);
  }

  async listRestores(vmId: number): Promise<TirVmSnapshotApiRestore[]> {
    return await this.read(`${snapshotsPath(vmId)}restores/`);
  }

  async listVmSnapshots(vmId: number): Promise<TirVmSnapshotApiItem[]> {
    return await this.read(snapshotsPath(vmId), LOCAL_TIER);
  }

  async renameSnapshot(
    vmId: number,
    snapshotId: number,
    name: string
  ): Promise<TirVmSnapshotApiItem> {
    return (
      await this.send<TirVmSnapshotApiItem>(
        'PUT',
        `${snapshotsPath(vmId)}${snapshotId}/`,
        { name }
      )
    ).data;
  }

  async restoreSnapshot(
    vmId: number,
    snapshotId: number
  ): Promise<TirVmSnapshotApiRestoreStart> {
    return (
      await this.send<TirVmSnapshotApiRestoreStart>(
        'POST',
        `${snapshotsPath(vmId)}${snapshotId}/restore/`,
        {}
      )
    ).data;
  }

  async updateSchedule(
    vmId: number,
    body: TirVmSnapshotScheduleRequest
  ): Promise<TirVmSnapshotApiSchedule> {
    return (
      await this.send<TirVmSnapshotApiSchedule>('PUT', snapshotsPath(vmId), {
        ...body
      })
    ).data;
  }

  private async read<T>(
    path: string,
    query: Record<string, string> = {}
  ): Promise<T> {
    try {
      const response = await this.transport.get<ApiEnvelope<T>>(path, {
        query
      });
      return response.data;
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', VM_SNAPSHOT_UPSTREAM_PATTERNS);
    }
  }

  private async send<T>(
    method: Exclude<HttpMethod, 'GET'>,
    path: string,
    body?: Record<string, unknown>
  ): Promise<ApiEnvelope<T>> {
    try {
      return await this.transport.request<ApiEnvelope<T>>({
        ...(body === undefined ? {} : { body }),
        method,
        path
      });
    } catch (error: unknown) {
      throw asUpstreamFailure(error, method, VM_SNAPSHOT_UPSTREAM_PATTERNS);
    }
  }
}

function snapshotsPath(vmId: number): string {
  return `/notebooks/${vmId}/snapshots/`;
}
