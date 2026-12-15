import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { formatTirCommand } from '../api.js';
import type { TirStartupScriptClient } from './client.js';
import type {
  TirStartupScriptApiItem,
  TirStartupScriptContextOptions,
  TirStartupScriptCreateCommandResult,
  TirStartupScriptCreateOptions,
  TirStartupScriptDeleteCommandResult,
  TirStartupScriptDeleteOptions,
  TirStartupScriptGetCommandResult,
  TirStartupScriptItem,
  TirStartupScriptListCommandResult,
  TirStartupScriptTextOptions,
  TirStartupScriptUpdateCommandResult,
  TirStartupScriptUpdateOptions,
  TirStartupScriptWriteRequest
} from './types.js';

// Starts with a letter, ends with a letter or digit; letters, digits, -
// and _ between.
const NAME_PATTERN = /^[A-Za-z]([A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const MAX_NAME_LENGTH = 50;
const SCRIPT_CHANGED_WARNING =
  'Containers and VMs that use this script get the new text; it runs at their next start.';

export interface TirStartupScriptServiceDependencies {
  confirm(message: string): Promise<boolean>;
  prompt(message: string): Promise<string>;
  createTirStartupScriptClient(
    credentials: ResolvedTirCredentials
  ): TirStartupScriptClient;
  isInteractive: boolean;
  readText(path: string, flag: string): Promise<string>;
  store: CredentialResolutionStore;
}

interface ScriptContext {
  client: TirStartupScriptClient;
  projectId: string;
}

export class TirStartupScriptService {
  constructor(
    private readonly dependencies: TirStartupScriptServiceDependencies
  ) {}

  async list(
    options: TirStartupScriptContextOptions
  ): Promise<TirStartupScriptListCommandResult> {
    const { client } = await this.createClient(options);

    return {
      action: 'list',
      items: (await client.listStartupScripts()).map((script) => ({
        id: script.id,
        name: script.name
      }))
    };
  }

  async get(
    startupScriptId: string,
    options: TirStartupScriptContextOptions
  ): Promise<TirStartupScriptGetCommandResult> {
    const id = normalizeStartupScriptId(startupScriptId);
    const context = await this.createClient(options);

    return { action: 'get', item: await findScript(context, id) };
  }

  async create(
    options: TirStartupScriptCreateOptions
  ): Promise<TirStartupScriptCreateCommandResult> {
    const name = normalizeName(options.name);
    const script = await this.readScript(options);
    if (script === undefined) {
      throw new CliError('Give the script with --file or --script.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass --file <path> (or - for stdin), or --script <text>.'
      });
    }
    const { client } = await this.createClient(options);

    let created: TirStartupScriptApiItem;
    try {
      created = await client.createStartupScript({ init_script: script, name });
    } catch (error: unknown) {
      if (
        error instanceof AppError &&
        error.httpStatus === 400 &&
        isRecord(error.apiErrors) &&
        'name' in error.apiErrors
      ) {
        throw nameTakenError(name, error);
      }
      throw error;
    }

    return { action: 'create', items: [toItem(created)], waited: false };
  }

  async update(
    startupScriptId: string,
    options: TirStartupScriptUpdateOptions
  ): Promise<TirStartupScriptUpdateCommandResult> {
    const id = normalizeStartupScriptId(startupScriptId);
    const name =
      options.name === undefined ? undefined : normalizeName(options.name);
    const script = await this.readScript(options);
    if (name === undefined && script === undefined) {
      throw new CliError('Nothing to update.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass --name, --file or --script.'
      });
    }
    const context = await this.createClient(options);
    const scripts = await context.client.listStartupScripts();
    const current = findIn(scripts, id, context.projectId);

    const change: TirStartupScriptWriteRequest = {};
    if (name !== undefined && name !== current.name) {
      // A rename does not check the name, so check it here.
      if (scripts.some((other) => other.id !== id && other.name === name)) {
        throw nameTakenError(name);
      }
      change.name = name;
    }
    if (script !== undefined && script !== current.script) {
      change.init_script = script;
    }

    if (Object.keys(change).length === 0) {
      return {
        action: 'update',
        changed: false,
        item: current,
        startup_script_id: id,
        waited: false
      };
    }

    let updated: TirStartupScriptApiItem;
    try {
      updated = await context.client.updateStartupScript(id, change);
    } catch (error: unknown) {
      throw explainUpdateFailure(error);
    }
    return {
      action: 'update',
      changed: true,
      item: toItem(updated),
      startup_script_id: id,
      waited: false,
      ...(change.init_script === undefined
        ? {}
        : { warnings: [SCRIPT_CHANGED_WARNING] })
    };
  }

  async delete(
    startupScriptId: string,
    options: TirStartupScriptDeleteOptions
  ): Promise<TirStartupScriptDeleteCommandResult> {
    const id = normalizeStartupScriptId(startupScriptId);
    const context = await this.createClient(options);
    const script = await findScript(context, id);

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete startup script ${id} (${script.name})?`,
      'startup script name',
      script.name
    );
    if (!confirmed) {
      return deleteResult(id, true);
    }

    try {
      await context.client.deleteStartupScript(id);
    } catch (error: unknown) {
      throw explainDeleteRefusal(error, id, context.projectId);
    }

    return deleteResult(id, false);
  }

  private async createClient(
    options: TirStartupScriptContextOptions
  ): Promise<ScriptContext> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );

    return {
      client: this.dependencies.createTirStartupScriptClient(credentials),
      projectId: credentials.project_id ?? ''
    };
  }

  // The script from --file or --script; undefined when neither is given.
  private async readScript(
    options: TirStartupScriptTextOptions
  ): Promise<string | undefined> {
    if (options.file !== undefined && options.script !== undefined) {
      throw new CliError('Give the script with --file or --script, not both.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass only one of --file and --script.'
      });
    }

    const script =
      options.file === undefined
        ? options.script
        : await this.dependencies.readText(
            normalizeRequiredString(options.file, 'Script file', '--file'),
            '--file'
          );
    if (script !== undefined && script.trim() === '') {
      throw new CliError('The startup script is empty.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass a script with some commands in it.'
      });
    }
    return script;
  }
}

async function findScript(
  context: ScriptContext,
  id: number
): Promise<TirStartupScriptItem> {
  return findIn(
    await context.client.listStartupScripts(),
    id,
    context.projectId
  );
}

function findIn(
  scripts: TirStartupScriptApiItem[],
  id: number,
  projectId: string
): TirStartupScriptItem {
  const script = scripts.find((candidate) => candidate.id === id);
  if (script === undefined) {
    throw notFoundError(id, projectId);
  }
  return toItem(script);
}

function toItem(script: TirStartupScriptApiItem): TirStartupScriptItem {
  return { id: script.id, name: script.name, script: script.init_script };
}

// New text goes to each attached container or VM in turn; a failure part way
// leaves some with the new text while the saved script keeps the old one.
function explainUpdateFailure(error: unknown): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 412 &&
    /Failed to update init-script/i.test(error.message)
  ) {
    return new CliError(
      'Some containers or VMs may already have the new text, but the update did not finish.',
      {
        apiErrors: error.apiErrors,
        cause: error,
        code: 'TIR_WRITE_UNCERTAIN',
        details: error.details,
        exitCode: EXIT_CODES.general,
        httpStatus: 412,
        suggestion: 'Run the update again to finish it.'
      }
    );
  }
  return error;
}

function explainDeleteRefusal(
  error: unknown,
  id: number,
  projectId: string
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return notFoundError(id, projectId, error);
  }
  // In use by a container or VM: keep the API's text, say how to unlink it.
  if (error.httpStatus === 412) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: error.code,
      details: error.details,
      exitCode: error.exitCode,
      httpStatus: 412,
      suggestion: `Detach it first: \`${formatTirCommand(`container startup-script detach <containerId> --startup-script-id ${id}`)}\` (or \`tir vm\` for a VM).`
    });
  }
  return error;
}

function notFoundError(
  id: number,
  projectId: string,
  cause?: AppError
): CliError {
  return new CliError(
    `Startup script ${id} was not found in project ${projectId}.`,
    {
      cause,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('startup-script list')}\` to see the scripts in this project.`
    }
  );
}

function nameTakenError(name: string, cause?: AppError): CliError {
  return new CliError(
    `A startup script named "${name}" already exists in this project.`,
    {
      cause,
      code: 'TIR_STARTUP_SCRIPT_NAME_TAKEN',
      exitCode: EXIT_CODES.general,
      suggestion: 'Pick another --name.'
    }
  );
}

function deleteResult(
  id: number,
  cancelled: boolean
): TirStartupScriptDeleteCommandResult {
  return { action: 'delete', cancelled, startup_script_id: id, waited: false };
}

function normalizeName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (name.length > MAX_NAME_LENGTH || !NAME_PATTERN.test(name)) {
    throw new CliError(
      'Startup script names start with a letter, end with a letter or digit, and use letters, digits, - and _ (up to 50).',
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass a --name such as setup-env.'
      }
    );
  }
  return name;
}

function normalizeStartupScriptId(value: string): number {
  return normalizePositiveId(value, 'Startup script ID', '<startupScriptId>');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
