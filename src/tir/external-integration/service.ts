import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { hideSecretsIn } from '../../http/index.js';
import { maskSecret } from '../../core/mask.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { isOutcomeUnknown, rebuildError, tirApiText } from '../api.js';
import {
  toApiIntegrationType,
  type TirExternalIntegrationClient
} from './client.js';
import {
  formatTirExternalIntegrationCommand,
  integrationTypeLabel,
  type TirExternalIntegrationApiItem,
  type TirExternalIntegrationContextOptions,
  type TirExternalIntegrationCreateCommandResult,
  type TirExternalIntegrationCreateOptions,
  type TirExternalIntegrationCredentialOptions,
  type TirExternalIntegrationDeleteCommandResult,
  type TirExternalIntegrationDeleteOptions,
  type TirExternalIntegrationItem,
  type TirExternalIntegrationListCommandResult,
  type TirExternalIntegrationListOptions,
  type TirExternalIntegrationUpdateCommandResult,
  type TirExternalIntegrationUpdateOptions
} from './types.js';

// The API's name rule (a full match). The API takes 50 characters, but the
// console allows 30 and cannot edit a longer name.
const NAME_PATTERN = /^[a-z](?:[-a-z0-9]*[a-z0-9])?$/;
const NAME_MAX_LENGTH = 30;

// What the token is called on the prompt and in errors.
const TOKEN_LABELS: Record<string, string> = {
  github: 'GitHub access token',
  'hugging-face': 'Hugging Face token',
  'weights-biases': 'W&B key'
};

// The console edits only these; a GitHub update fails on the API side.
const UPDATABLE_TYPES = new Set(['hugging-face', 'weights-biases']);

export interface TirExternalIntegrationServiceDependencies {
  confirm(message: string): Promise<boolean>;
  prompt(message: string): Promise<string>;
  createTirExternalIntegrationClient(
    credentials: ResolvedTirCredentials
  ): TirExternalIntegrationClient;
  isInteractive: boolean;
  promptSecret(message: string): Promise<string>;
  readText(path: string, flag: string): Promise<string>;
  store: CredentialResolutionStore;
}

export class TirExternalIntegrationService {
  constructor(
    private readonly dependencies: TirExternalIntegrationServiceDependencies
  ) {}

  async list(
    options: TirExternalIntegrationListOptions
  ): Promise<TirExternalIntegrationListCommandResult> {
    const client = await this.createClient(options);
    const rows = await client.listIntegrations(
      toApiIntegrationType(options.type)
    );

    return {
      action: 'list',
      items: rows.map(toTirExternalIntegrationItem)
    };
  }

  async create(
    options: TirExternalIntegrationCreateOptions
  ): Promise<TirExternalIntegrationCreateCommandResult> {
    const name = normalizeName(options.name);
    const type = options.type;
    // The project first, so the token is not asked for a request that cannot run.
    const client = await this.createClient(options);
    const { details, token } = await this.readCredentials(type, options);

    let created: TirExternalIntegrationApiItem;
    try {
      created = await client.createIntegration({
        integration_details: details,
        integration_type: toApiIntegrationType(type),
        name
      });
    } catch (error: unknown) {
      throw explainWriteError(error, { name, token, type });
    }

    return { action: 'create', items: [toTirExternalIntegrationItem(created)] };
  }

  async update(
    integrationId: string,
    options: TirExternalIntegrationUpdateOptions
  ): Promise<TirExternalIntegrationUpdateCommandResult> {
    const id = normalizeIntegrationId(integrationId);
    const name =
      options.name === undefined ? undefined : normalizeName(options.name);
    const client = await this.createClient(options);
    const current = await readIntegration(client, id);
    const type = toTirExternalIntegrationItem(current).type;
    if (!UPDATABLE_TYPES.has(type)) {
      throw usage(
        `External integration ${id} is a ${integrationTypeLabel(type)} one, which cannot be updated.`,
        `Only Hugging Face and Weights & Biases external integrations can be updated. Create a new one with a different --name, then delete this one with \`${formatTirExternalIntegrationCommand(`delete ${id}`)}\`.`
      );
    }

    const { details, token } = await this.readCredentials(
      type,
      options,
      currentWandbProject(current)
    );
    const newName = name ?? current.name;

    let updated: TirExternalIntegrationApiItem;
    try {
      updated = await client.updateIntegration(id, {
        integration_details: details,
        integration_type: toApiIntegrationType(type),
        name: newName
      });
    } catch (error: unknown) {
      throw explainWriteError(error, { id, name: newName, token, type });
    }

    return {
      action: 'update',
      changed: true,
      items: [toTirExternalIntegrationItem(updated)]
    };
  }

  async delete(
    integrationId: string,
    options: TirExternalIntegrationDeleteOptions
  ): Promise<TirExternalIntegrationDeleteCommandResult> {
    const id = normalizeIntegrationId(integrationId);
    const client = await this.createClient(options);
    const integration = toTirExternalIntegrationItem(
      await readIntegration(client, id)
    );
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete ${integrationTypeLabel(integration.type)} external integration ${integration.name}? E2E does not check whether an endpoint or job still uses it, and the name cannot be used again in this project.`,
      'integration name',
      integration.name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        integration_id: id,
        waited: false
      };
    }

    try {
      await client.deleteIntegration(id);
    } catch (error: unknown) {
      throw explainNotFound(error, id);
    }

    return {
      action: 'delete',
      cancelled: false,
      integration_id: id,
      waited: false
    };
  }

  // The integration_details body of a type, with the token kept apart so an
  // error can be scrubbed of it. Plain flags are checked before the token is
  // asked for.
  private async readCredentials(
    type: string,
    options: TirExternalIntegrationCredentialOptions,
    currentWandbProject?: string
  ): Promise<{ details: Record<string, string>; token: string }> {
    if (type !== 'weights-biases') {
      if (
        options.wandbUsername !== undefined ||
        options.wandbProject !== undefined
      ) {
        throw usage(
          '--wandb-username and --wandb-project are for Weights & Biases only.',
          'Drop them.'
        );
      }
      const token = await this.readToken(type, options.tokenFile);
      return {
        details:
          type === 'github'
            ? { github_token: token }
            : { hugging_face_token: token },
        token
      };
    }

    const username = normalizeRequiredString(
      options.wandbUsername ?? '',
      'W&B username',
      '--wandb-username'
    );
    const project = normalizeRequiredString(
      options.wandbProject ?? currentWandbProject ?? '',
      'W&B project name',
      '--wandb-project'
    );
    const token = await this.readToken(type, options.tokenFile);
    return {
      details: {
        wandB_key: token,
        wandB_project_name: project,
        wandB_username: username
      },
      token
    };
  }

  // From --token-file (a path, or - for stdin), or a hidden prompt on a
  // terminal. Never from a flag value.
  private async readToken(
    type: string,
    tokenFile: string | undefined
  ): Promise<string> {
    const label = TOKEN_LABELS[type] ?? 'Token';
    let token: string;
    if (tokenFile !== undefined) {
      token = (
        await this.dependencies.readText(
          normalizeRequiredString(tokenFile, 'Token file', '--token-file'),
          '--token-file'
        )
      ).trim();
      if (token === '') {
        throw usage(
          'The token file is empty.',
          `Put the ${label} in the file, or use - to pipe it in.`
        );
      }
    } else if (!this.dependencies.isInteractive) {
      throw usage(
        `The ${label} is required.`,
        'Pass --token-file <path>, or --token-file - to pipe it in. Never put the token itself on the command line.'
      );
    } else {
      token = (await this.dependencies.promptSecret(`${label}: `)).trim();
      if (token === '') {
        throw usage(`The ${label} cannot be empty.`, `Type the ${label}.`);
      }
    }

    // The console refuses a token with spaces; a W&B key is not checked.
    if (type !== 'weights-biases' && /\s/.test(token)) {
      throw usage(
        `The ${label} contains spaces.`,
        'Check that the file holds only the token.'
      );
    }
    return token;
  }

  private async createClient(
    options: TirExternalIntegrationContextOptions
  ): Promise<TirExternalIntegrationClient> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return this.dependencies.createTirExternalIntegrationClient(credentials);
  }
}

async function readIntegration(
  client: TirExternalIntegrationClient,
  id: number
): Promise<TirExternalIntegrationApiItem> {
  try {
    return await client.getIntegration(id);
  } catch (error: unknown) {
    throw explainNotFound(error, id);
  }
}

// Only the three fields the caller needs. created_by and
// integration_details never reach output.
function toTirExternalIntegrationItem(
  row: TirExternalIntegrationApiItem
): TirExternalIntegrationItem {
  return {
    id: row.id,
    name: row.name,
    type: (row.integration_type ?? 'hugging_face').replaceAll('_', '-')
  };
}

// The project name is kept in integration_details; the username and key are not.
function currentWandbProject(
  row: TirExternalIntegrationApiItem
): string | undefined {
  const details = row.integration_details;
  if (typeof details !== 'object' || details === null) {
    return undefined;
  }
  const project = (details as Record<string, unknown>).wandB_project_name;
  return typeof project === 'string' ? project : undefined;
}

function normalizeName(value: string): string {
  const name = normalizeRequiredString(
    value,
    'External integration name',
    '--name'
  );
  if (name.length > NAME_MAX_LENGTH || !NAME_PATTERN.test(name)) {
    throw usage(
      `External integration name "${name}" is not allowed.`,
      `Use 1-${NAME_MAX_LENGTH} characters: a lowercase letter first, then lowercase letters, digits or dashes, ending in a letter or digit.`
    );
  }
  return name;
}

function normalizeIntegrationId(value: string): number {
  return normalizePositiveId(
    value,
    'External integration ID',
    '<integrationId>'
  );
}

function usage(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

function explainNotFound(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || error.httpStatus !== 404) {
    return error;
  }
  return new CliError(`External integration ${id} was not found.`, {
    cause: error,
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirExternalIntegrationCommand('list --type <type>')}\` to see the external integrations in this project.`
  });
}

const TOKEN_REJECTED: Record<string, { message: string; suggestion: string }> =
  {
    github: {
      message: 'GitHub did not accept the access token.',
      suggestion:
        'Check the token at https://github.com/settings/tokens, then retry with a valid one.'
    },
    'hugging-face': {
      message: 'Hugging Face did not accept the token.',
      suggestion:
        'Check the token at https://huggingface.co/settings/tokens, then retry with a valid one.'
    },
    'weights-biases': {
      message:
        'W&B did not accept the credentials, or the project was not found for that username.',
      suggestion:
        'Check the W&B username, key and project name, then retry. The project must already exist in W&B.'
    }
  };

const TOKEN_REJECTED_PATTERN =
  /failed to validate huggingface token|github token is either invalid|invalid wandb credentials/i;

function explainWriteError(
  error: unknown,
  input: { id?: number; name: string; token: string; type: string }
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const safe = withoutToken(error, input.token);
  if (isOutcomeUnknown(safe)) {
    return safe;
  }
  if (input.id !== undefined && safe.httpStatus === 404) {
    return explainNotFound(safe, input.id);
  }
  const text = tirApiText(safe);
  if (/same name already exists/i.test(text)) {
    return new CliError(
      `An external integration named "${input.name}" already exists in this project.`,
      {
        cause: safe,
        code: 'TIR_EXTERNAL_INTEGRATION_NAME_TAKEN',
        exitCode: EXIT_CODES.general,
        suggestion:
          'Choose another --name. A deleted external integration keeps its name, so it cannot be reused.'
      }
    );
  }
  const rejected = TOKEN_REJECTED[input.type];
  if (rejected !== undefined && TOKEN_REJECTED_PATTERN.test(text)) {
    return new CliError(rejected.message, {
      cause: safe,
      code: 'TIR_EXTERNAL_INTEGRATION_TOKEN_REJECTED',
      exitCode: EXIT_CODES.general,
      suggestion: rejected.suggestion
    });
  }
  return safe;
}

// The API is not expected to echo the token, but if a reply ever does, the
// message, details and raw API errors show it masked.
function withoutToken(error: AppError, token: string): AppError {
  const hide = (text: string): string =>
    text.split(token).join(maskSecret(token));
  const message = hide(error.message);
  const details = error.details.map(hide);
  const apiErrors = hideSecretsIn(error.apiErrors, [token]);
  if (
    message === error.message &&
    details.every((line, index) => line === error.details[index]) &&
    JSON.stringify(apiErrors) === JSON.stringify(error.apiErrors)
  ) {
    return error;
  }
  return rebuildError(error, {
    apiErrors,
    code: error.code,
    details,
    message,
    suggestion: error.suggestion
  });
}
