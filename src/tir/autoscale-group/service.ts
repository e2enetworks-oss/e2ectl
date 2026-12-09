import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import type { TirAutoscaleGroupClient } from './client.js';
import type {
  TirAutoscaleGroupContextOptions,
  TirAutoscaleGroupListCommandResult
} from './types.js';

export interface TirAutoscaleGroupServiceDependencies {
  createTirAutoscaleGroupClient(
    credentials: ResolvedTirCredentials
  ): TirAutoscaleGroupClient;
  store: CredentialResolutionStore;
}

export class TirAutoscaleGroupService {
  constructor(
    private readonly dependencies: TirAutoscaleGroupServiceDependencies
  ) {}

  async list(
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupListCommandResult> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    const client = this.dependencies.createTirAutoscaleGroupClient(credentials);
    const items = await client.listItems();

    return { action: 'list', items };
  }
}
