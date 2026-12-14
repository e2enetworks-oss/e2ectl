import type { TirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';

// The command name below `tir`. Help, errors and other products' hints build
// their command text from it, so a rename is one change here.
export const TIR_EXTERNAL_INTEGRATION_COMMAND = 'external-integration';

// formatTirExternalIntegrationCommand('list') gives "e2ectl tir external-integration list".
export function formatTirExternalIntegrationCommand(
  argumentsText: string
): string {
  return formatTirCommand(
    `${TIR_EXTERNAL_INTEGRATION_COMMAND} ${argumentsText}`
  );
}

// The types the console offers a customer, in CLI spelling. The API spells
// them with underscores (hugging_face, weights_biases).
export const TIR_EXTERNAL_INTEGRATION_TYPES = [
  'hugging-face',
  'github',
  'weights-biases'
] as const;

export type TirExternalIntegrationType =
  (typeof TIR_EXTERNAL_INTEGRATION_TYPES)[number];

const TYPE_LABELS: Record<string, string> = {
  github: 'GitHub',
  'hugging-face': 'Hugging Face',
  'weights-biases': 'Weights & Biases'
};

// The console's name for a type; any other type as the API spells it.
export function integrationTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

// What the API returns. created_by and integration_details carry no value
// here and are never read; the token never comes back.
export interface TirExternalIntegrationApiItem {
  created_by?: unknown;
  id: number;
  integration_details?: unknown;
  integration_type?: string | null;
  name: string;
}

export interface TirExternalIntegrationItem {
  id: number;
  name: string;
  // hugging-face, github or weights-biases.
  type: string;
}

export type TirExternalIntegrationContextOptions = TirContextOptions;

export interface TirExternalIntegrationListOptions extends TirContextOptions {
  type: TirExternalIntegrationType;
}

// The credential flags of create and update. The token itself is never a
// flag value: it comes from --token-file or a hidden prompt.
export interface TirExternalIntegrationCredentialOptions {
  tokenFile?: string;
  wandbProject?: string;
  wandbUsername?: string;
}

export interface TirExternalIntegrationCreateOptions
  extends TirContextOptions, TirExternalIntegrationCredentialOptions {
  name: string;
  type: TirExternalIntegrationType;
}

export interface TirExternalIntegrationUpdateOptions
  extends TirContextOptions, TirExternalIntegrationCredentialOptions {
  name?: string;
}

export interface TirExternalIntegrationDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirExternalIntegrationListCommandResult {
  action: 'list';
  items: TirExternalIntegrationItem[];
}

export interface TirExternalIntegrationCreateCommandResult {
  action: 'create';
  items: TirExternalIntegrationItem[];
}

export interface TirExternalIntegrationUpdateCommandResult {
  action: 'update';
  changed: true;
  items: TirExternalIntegrationItem[];
}

export interface TirExternalIntegrationDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  integration_id: number;
  waited: false;
}

export type TirExternalIntegrationCommandResult =
  | TirExternalIntegrationCreateCommandResult
  | TirExternalIntegrationDeleteCommandResult
  | TirExternalIntegrationListCommandResult
  | TirExternalIntegrationUpdateCommandResult;
