import type { TirContextOptions } from '../../app/context-options.js';

// Only Hugging Face integrations are listed in this release.
export type TirIntegrationType = 'hugging-face';

// What the API returns. created_by and integration_details carry no value
// here and are never read; the token never comes back in a list.
export interface TirIntegrationApiItem {
  created_by?: unknown;
  id: number;
  integration_details?: unknown;
  integration_type?: string | null;
  name: string;
}

export interface TirIntegrationItem {
  id: number;
  name: string;
  // hugging-face.
  type: string;
}

export type TirIntegrationContextOptions = TirContextOptions;

export interface TirIntegrationListOptions extends TirContextOptions {
  type: TirIntegrationType;
}

export interface TirIntegrationListCommandResult {
  action: 'list';
  items: TirIntegrationItem[];
}

export type TirIntegrationCommandResult = TirIntegrationListCommandResult;
