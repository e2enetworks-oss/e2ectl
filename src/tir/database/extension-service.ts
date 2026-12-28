// Extensions: list what the image can install, and add them to a database.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand } from '../api.js';
import { createClient, readItem } from './context.js';
import { explainExtensionError, notRunningError } from './errors.js';
import { toExtensionItem } from './normalizers.js';
import {
  DEFAULT_ENGINE,
  type TirDatabaseServiceDependencies
} from './service.js';
import type {
  TirDatabaseContextOptions,
  TirDatabaseExtensionAddCommandResult,
  TirDatabaseExtensionAddOptions,
  TirDatabaseExtensionListCommandResult
} from './types.js';
import { normalizeDatabaseId, usageError } from './validators.js';

export class TirDatabaseExtensionService {
  constructor(private readonly dependencies: TirDatabaseServiceDependencies) {}

  async listExtensions(
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseExtensionListCommandResult> {
    const { client } = await createClient(this.dependencies, options);
    const catalogue = await client.listExtensions(DEFAULT_ENGINE);
    return {
      action: 'extension-list',
      engine: catalogue.engine,
      items: catalogue.extensions.map(toExtensionItem)
    };
  }

  async extensionAdd(
    databaseId: string,
    options: TirDatabaseExtensionAddOptions
  ): Promise<TirDatabaseExtensionAddCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const names = (options.extension ?? []).map((name) => name.trim());
    if (names.length === 0 || names.some((name) => name === '')) {
      throw usageError(
        'Give at least one --extension.',
        'Pass --extension pg_trgm once or more.'
      );
    }
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const catalogue = await client.listExtensions(DEFAULT_ENGINE);
    const known = new Set(catalogue.extensions.map((entry) => entry.name));
    const unknown = names.filter((name) => !known.has(name));
    if (unknown.length > 0) {
      throw usageError(
        `Extension ${unknown.join(', ')} is not available for ${DEFAULT_ENGINE}.`,
        `Run \`${formatTirCommand('database extension list')}\` and pass a listed --extension.`
      );
    }
    let result;
    try {
      result = await client.addExtensions(id, names);
    } catch (error: unknown) {
      throw explainExtensionError(error, id);
    }
    const failed = result.failed ?? {};
    const installed = result.installed ?? [];
    if (Object.keys(failed).length > 0) {
      throw new CliError(`Some extensions were not installed.`, {
        code: 'TIR_DATABASE_EXTENSION_FAILED',
        details: [
          ...(installed.length > 0
            ? [`Installed: ${installed.join(', ')}`]
            : []),
          ...Object.entries(failed).map(
            ([name, reason]) => `${name}: ${reason}`
          )
        ],
        ...(installed.length > 0 ? { doneIds: [id] } : {}),
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` to see the installed set.`
      });
    }
    return {
      action: 'extension-add',
      already_installed: result.already_installed ?? [],
      database_id: id,
      extensions: names,
      failed,
      installed
    };
  }
}
