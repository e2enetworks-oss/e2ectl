import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { AppError, EXIT_CODES, isAppError } from '../../core/errors.js';
import { maskSecret } from '../../core/mask.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { formatTirCommand, rebuildError } from '../api.js';
import type { TirTokenClient } from './client.js';
import type {
  TirTokenApiItem,
  TirTokenContextOptions,
  TirTokenCreateCommandResult,
  TirTokenCreateOptions,
  TirTokenDeleteCommandResult,
  TirTokenDeleteOptions,
  TirTokenItem,
  TirTokenListCommandResult
} from './types.js';

export const TIR_TOKEN_IN_USE_WARNING =
  'This is the token e2ectl is using now. Later commands fail until you configure another.';

export interface TirTokenServiceDependencies {
  confirm(message: string): Promise<boolean>;
  prompt(message: string): Promise<string>;
  createTirTokenClient(credentials: ResolvedTirCredentials): TirTokenClient;
  isInteractive: boolean;
  store: CredentialResolutionStore;
}

export class TirTokenService {
  constructor(private readonly dependencies: TirTokenServiceDependencies) {}

  async list(
    options: TirTokenContextOptions
  ): Promise<TirTokenListCommandResult> {
    const { client } = await this.connect(options);
    const rows = await client.listTokens();

    return { action: 'list', items: rows.map(toTirTokenItem) };
  }

  async create(
    options: TirTokenCreateOptions
  ): Promise<TirTokenCreateCommandResult> {
    const name = normalizeRequiredString(options.name, 'Token name', '--name');
    const { client } = await this.connect(options);

    let row: TirTokenApiItem;
    try {
      row = await client.createToken(name);
    } catch (error: unknown) {
      throw mapCreateError(error);
    }

    return {
      action: 'create',
      items: [
        {
          ...toTirTokenItem(row),
          api_key: row.api_key,
          auth_token: row.auth_token
        }
      ],
      waited: false
    };
  }

  async delete(
    tokenIdText: string,
    options: TirTokenDeleteOptions
  ): Promise<TirTokenDeleteCommandResult> {
    const tokenId = normalizePositiveId(tokenIdText, 'Token ID', '<tokenId>');
    const { client, credentials } = await this.connect(options);
    const token = (await client.listTokens()).find((row) => row.id === tokenId);
    if (token === undefined) {
      throw notFoundError(tokenId);
    }

    // Not a refusal: the caller may mean to revoke the token in use.
    const warnings =
      token.api_key === credentials.api_key ? [TIR_TOKEN_IN_USE_WARNING] : [];
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      [
        `Revoke token ${tokenId} (${token.token_name})? Anything using it stops working.`,
        ...warnings
      ].join(' '),
      'token name',
      token.token_name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        token_id: tokenId,
        waited: false
      };
    }

    try {
      await client.deleteToken(tokenId);
    } catch (error: unknown) {
      throw mapDeleteError(error, tokenId);
    }

    return {
      action: 'delete',
      cancelled: false,
      token_id: tokenId,
      waited: false,
      ...(warnings.length === 0 ? {} : { warnings })
    };
  }

  private async connect(options: TirTokenContextOptions): Promise<{
    client: TirTokenClient;
    credentials: ResolvedTirCredentials;
  }> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      client: this.dependencies.createTirTokenClient(credentials),
      credentials
    };
  }
}

function toTirTokenItem(row: TirTokenApiItem): TirTokenItem {
  return {
    api_key: maskSecret(row.api_key),
    expires_on: row.expiry ?? null,
    id: row.id,
    name: row.token_name
  };
}

const SETUP_FAILED = /error in account creation in kubernetes/i;

function mapCreateError(error: unknown): unknown {
  if (!isAppError(error)) {
    return error;
  }

  const apiText = JSON.stringify(error.apiErrors ?? null);
  if (
    error.httpStatus === 412 &&
    /token with same name already exist/i.test(apiText)
  ) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_NAME_TAKEN',
      suggestion:
        'Token names are unique across E2E, revoked tokens included. Pick another name.'
    });
  }

  // E2E made the key, could not give it access to the project's endpoints,
  // and removed it again before answering, so nothing was created. The
  // API's text names an internal step; it is replaced, details included.
  if (error.httpStatus === 400 && SETUP_FAILED.test(apiText)) {
    return rebuildError(error, {
      code: 'TIR_TOKEN_SETUP_FAILED',
      details: error.details.filter((line) => !SETUP_FAILED.test(line)),
      message:
        'E2E could not set up API access for this project, so no token was created.',
      suggestion: `Nothing was saved; \`${formatTirCommand('token list')}\` will not show it. Try again later with a new name, and contact E2E support if it keeps failing.`
    });
  }

  if (error.code === 'TIR_WRITE_UNCERTAIN') {
    return rebuildError(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      message:
        'The token may have been created, but its API key and auth token cannot be shown again.',
      suggestion: `Run \`${formatTirCommand('token list')}\`, delete any token you did not receive with \`${formatTirCommand('token delete <tokenId>')}\`, then create another under a new name.`
    });
  }

  return error;
}

// The token was in the list. Only a 404 means it is gone; after any other
// refusal it may still work, so the API's own error stays.
function mapDeleteError(error: unknown, tokenId: number): unknown {
  if (!isAppError(error) || error.code === 'TIR_WRITE_UNCERTAIN') {
    return error;
  }
  if (error.httpStatus === 404) {
    return notFoundError(tokenId);
  }
  if (error.httpStatus === 400 || error.httpStatus === 412) {
    return rebuildError(error, {
      code: error.code,
      suggestion:
        'The token may still work. Check the API tokens in MyAccount, then try again.'
    });
  }
  return error;
}

function notFoundError(tokenId: number): AppError {
  return new AppError(
    `Token ${tokenId} was not found among your tokens in this project.`,
    {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Pick an id from \`${formatTirCommand('token list')}\`.`
    }
  );
}
