// What every database service does first: build the clients for the call,
// read the database, and read a password from a file or the terminal.
import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import type { TirPlanClient } from '../plan/index.js';
import type { TirParameterGroupClient } from '../parameter-group/index.js';
import type { TirDatabaseClient } from './client.js';
import { explainDatabaseError } from './errors.js';
import { toDatabaseItem, toProvisioning } from './normalizers.js';
import type { TirDatabaseServiceDependencies } from './service.js';
import type { TirDatabaseContextOptions, TirDatabaseItem } from './types.js';

interface DatabaseContext {
  credentials: ResolvedTirCredentials;
  client: TirDatabaseClient;
  parameterGroupClient: TirParameterGroupClient;
  planClient: TirPlanClient;
  projectId: string;
}

export async function createClient(
  dependencies: TirDatabaseServiceDependencies,
  options: TirDatabaseContextOptions
): Promise<DatabaseContext> {
  const credentials = await resolveStoredTirCredentials(
    dependencies.store,
    options,
    'project'
  );
  return {
    credentials,
    client: dependencies.createTirDatabaseClient(credentials),
    parameterGroupClient:
      dependencies.createTirParameterGroupClient(credentials),
    planClient: dependencies.createTirPlanClient(credentials),
    projectId: credentials.project_id ?? ''
  };
}

export async function readItem(
  client: TirDatabaseClient,
  id: number
): Promise<TirDatabaseItem> {
  let api;
  try {
    api = await client.getDatabase(id);
  } catch (error: unknown) {
    throw explainDatabaseError(error, id, 'read');
  }
  const item = toDatabaseItem(api);
  item.extensions = api.extensions ?? [];
  if (
    item.status === 'creating' ||
    (item.status === 'failed' && item.endpoint === null)
  ) {
    try {
      item.provisioning = toProvisioning(await client.getProvisioning(id));
    } catch {
      // The launch timeline is best effort; the database facts are not.
    }
  }
  if (item.status === 'running') {
    try {
      const live = liveExtensions(await client.getConfiguration(id));
      if (live !== undefined) {
        item.extensions = live;
      }
    } catch {
      // A configuration hiccup must not fail a get.
    }
  }
  return item;
}

export async function readSecret(
  dependencies: TirDatabaseServiceDependencies,
  file: string | undefined,
  flag: string,
  prompt: string
): Promise<string> {
  if (file !== undefined) {
    const text = await dependencies.readText(file, flag);
    return text.replace(/\r?\n$/u, '');
  }
  if (dependencies.isInteractive) {
    return await dependencies.promptSecret(prompt);
  }
  throw new CliError(`No password given.`, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Pass ${flag} <path|-> in a script, or run in a terminal to be asked.`
  });
}

export function liveExtensions(configuration: {
  extensions?:
    string[] | { data?: { extensions?: string[] | null } | null } | null;
}): string[] | undefined {
  const value = configuration.extensions;
  if (Array.isArray(value)) {
    return value;
  }
  if (
    value !== null &&
    value !== undefined &&
    Array.isArray(value.data?.extensions)
  ) {
    return value.data.extensions;
  }
  return undefined;
}
