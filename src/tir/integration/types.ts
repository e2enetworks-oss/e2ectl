import type { TirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';

// The command name below `tir`. Help, errors and other products' hints build
// their command text from it, so a rename is one change here.
export const TIR_INTEGRATION_COMMAND = 'integration';

// formatTirIntegrationCommand('list') gives "e2ectl tir integration list".
export function formatTirIntegrationCommand(argumentsText: string): string {
  return formatTirCommand(`${TIR_INTEGRATION_COMMAND} ${argumentsText}`);
}

// The types the console offers a customer, in CLI spelling. The API spells
// them with underscores (hugging_face, weights_biases).
export const TIR_INTEGRATION_TYPES = [
  'hugging-face',
  'github',
  'weights-biases'
] as const;

export type TirIntegrationType = (typeof TIR_INTEGRATION_TYPES)[number];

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
  // hugging-face, github or weights-biases.
  type: string;
}

export type TirIntegrationContextOptions = TirContextOptions;

export interface TirIntegrationListOptions extends TirContextOptions {
  type: TirIntegrationType;
}

// The credential flags of create and update. The token itself is never a
// flag value: it comes from --token-file or a hidden prompt.
export interface TirIntegrationCredentialOptions {
  tokenFile?: string;
  wandbProject?: string;
  wandbUsername?: string;
}

export interface TirIntegrationCreateOptions
  extends TirContextOptions, TirIntegrationCredentialOptions {
  name: string;
  type: TirIntegrationType;
}

export interface TirIntegrationUpdateOptions
  extends TirContextOptions, TirIntegrationCredentialOptions {
  name?: string;
}

export interface TirIntegrationDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirIntegrationListCommandResult {
  action: 'list';
  items: TirIntegrationItem[];
}

export interface TirIntegrationCreateCommandResult {
  action: 'create';
  items: TirIntegrationItem[];
}

export interface TirIntegrationUpdateCommandResult {
  action: 'update';
  changed: true;
  items: TirIntegrationItem[];
}

export interface TirIntegrationDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  integration_id: number;
  waited: false;
}

export type TirIntegrationCommandResult =
  | TirIntegrationCreateCommandResult
  | TirIntegrationDeleteCommandResult
  | TirIntegrationListCommandResult
  | TirIntegrationUpdateCommandResult;
