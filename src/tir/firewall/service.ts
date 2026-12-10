import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import type { TirFirewallClient } from './client.js';
import type {
  TirFirewallContextOptions,
  TirFirewallListCommandResult
} from './types.js';

export interface TirFirewallServiceDependencies {
  createTirFirewallClient(
    credentials: ResolvedTirCredentials
  ): TirFirewallClient;
  store: CredentialResolutionStore;
}

export class TirFirewallService {
  constructor(private readonly dependencies: TirFirewallServiceDependencies) {}

  async list(
    options: TirFirewallContextOptions
  ): Promise<TirFirewallListCommandResult> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    const client = this.dependencies.createTirFirewallClient(credentials);
    const items = await client.listItems();

    return { action: 'list', items };
  }
}
