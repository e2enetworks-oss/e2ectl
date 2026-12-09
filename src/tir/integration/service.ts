import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  toApiIntegrationType,
  type TirIntegrationClient
} from './client.js';
import type {
  TirIntegrationApiItem,
  TirIntegrationItem,
  TirIntegrationListCommandResult,
  TirIntegrationListOptions
} from './types.js';

export interface TirIntegrationServiceDependencies {
  createTirIntegrationClient(
    credentials: ResolvedTirCredentials
  ): TirIntegrationClient;
  store: CredentialResolutionStore;
}

export class TirIntegrationService {
  constructor(private readonly dependencies: TirIntegrationServiceDependencies) {}

  async list(
    options: TirIntegrationListOptions
  ): Promise<TirIntegrationListCommandResult> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    const client = this.dependencies.createTirIntegrationClient(credentials);
    const rows = await client.listIntegrations(
      toApiIntegrationType(options.type)
    );

    return {
      action: 'list',
      items: rows.map(toTirIntegrationItem)
    };
  }
}

// Only the three fields the caller needs. created_by and
// integration_details (and any token inside them) never reach output.
function toTirIntegrationItem(
  row: TirIntegrationApiItem
): TirIntegrationItem {
  return {
    id: row.id,
    name: row.name,
    type: (row.integration_type ?? 'hugging_face').replaceAll('_', '-')
  };
}
