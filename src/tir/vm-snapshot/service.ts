import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import type { TirVmSnapshotClient } from './client.js';
import type {
  TirVmSnapshotContextOptions,
  TirVmSnapshotListCommandResult
} from './types.js';

export interface TirVmSnapshotServiceDependencies {
  createTirVmSnapshotClient(
    credentials: ResolvedTirCredentials
  ): TirVmSnapshotClient;
  store: CredentialResolutionStore;
}

export class TirVmSnapshotService {
  constructor(
    private readonly dependencies: TirVmSnapshotServiceDependencies
  ) {}

  async list(
    options: TirVmSnapshotContextOptions
  ): Promise<TirVmSnapshotListCommandResult> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    const client = this.dependencies.createTirVmSnapshotClient(credentials);
    const items = await client.listItems();

    return { action: 'list', items };
  }
}
