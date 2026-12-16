import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import { TirTokenService } from '../../../../src/tir/token/service.js';
import type { TirTokenClient } from '../../../../src/tir/token/client.js';
import type { TirTokenApiItem } from '../../../../src/tir/token/types.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';

const TOKEN: TirTokenApiItem = {
  api_key: 'key',
  auth_token: 'auth',
  expiry: null,
  id: 1,
  token_name: 'main'
};

function client(overrides: Partial<TirTokenClient> = {}): TirTokenClient {
  return {
    createToken: vi.fn(() => Promise.resolve(TOKEN)),
    deleteToken: vi.fn(() => Promise.resolve()),
    listTokens: vi.fn(() => Promise.resolve([TOKEN])),
    ...overrides
  };
}

async function createService(
  fake: TirTokenClient,
  options: { typed?: string } = {}
): Promise<TirTokenService> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-token-service-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  return new TirTokenService({
    confirm: () => Promise.resolve(true),
    createTirTokenClient: () => fake,
    isInteractive: true,
    prompt: () => Promise.resolve(options.typed ?? ''),
    store
  });
}

function error(httpStatus: number | undefined, message = 'failed'): AppError {
  return new AppError(message, {
    apiErrors: message,
    code: 'API_REQUEST_FAILED',
    ...(httpStatus === undefined ? {} : { httpStatus })
  });
}

describe('TirTokenService', () => {
  it('lists tokens, with a missing expiry as null', async () => {
    const service = await createService(client());
    expect((await service.list({})).items[0]).toMatchObject({
      expires_on: null,
      name: 'main'
    });
  });

  it('returns a token to delete as cancelled when a wrong name is typed', async () => {
    const deleteToken = vi.fn(() => Promise.resolve());
    const service = await createService(client({ deleteToken }), {
      typed: 'mai'
    });
    expect(await service.delete('1', {})).toMatchObject({ cancelled: true });
    expect(deleteToken).not.toHaveBeenCalled();
  });

  it('revokes once the token name is typed', async () => {
    const deleteToken = vi.fn(() => Promise.resolve());
    const service = await createService(client({ deleteToken }), {
      typed: 'main'
    });
    expect(await service.delete('1', {})).toMatchObject({ cancelled: false });
    expect(deleteToken).toHaveBeenCalledWith(1);
  });

  it('warns when revoking the token in use', async () => {
    const service = await createService(client());
    expect(await service.delete('1', { force: true })).toMatchObject({
      warnings: [expect.stringContaining('token e2ectl is using now')]
    });
  });

  it('maps a create name clash and a failed API access setup', async () => {
    const clash = await createService(
      client({
        createToken: vi.fn(() =>
          Promise.reject(
            new AppError('failed', {
              apiErrors: 'token with same name already exist',
              code: 'X',
              httpStatus: 412
            })
          )
        )
      })
    );
    await expect(clash.create({ name: 'main' })).rejects.toMatchObject({
      code: 'TIR_TOKEN_NAME_TAKEN'
    });

    // E2E removes the new key before answering: a definite failure, and the
    // API's internal wording reaches neither the message nor the details.
    const setup = await createService(
      client({
        createToken: vi.fn(() =>
          Promise.reject(
            new AppError(
              'TIR API request failed: Error in Account Creation in Kubernetes',
              {
                apiErrors: 'Error in Account Creation in Kubernetes',
                code: 'API_REQUEST_FAILED',
                details: [
                  'HTTP status: 400 ',
                  'Path: /auth-token/',
                  'API code: 400',
                  'Errors: "Error in Account Creation in Kubernetes"'
                ],
                exitCode: 1,
                httpStatus: 400
              }
            )
          )
        )
      })
    );
    const failure = (await setup
      .create({ name: 'main' })
      .catch((caught: unknown) => caught)) as AppError;
    expect(failure).toMatchObject({
      code: 'TIR_TOKEN_SETUP_FAILED',
      details: ['HTTP status: 400 ', 'Path: /auth-token/', 'API code: 400'],
      exitCode: 1,
      message:
        'E2E could not set up API access for this project, so no token was created.',
      suggestion:
        'Nothing was saved; `e2ectl tir token list` will not show it. Try again later with a new name, and contact E2E support if it keeps failing.'
    });
    expect(
      `${failure.message} ${failure.details.join(' ')} ${failure.suggestion ?? ''}`
    ).not.toMatch(/kubernetes|account creation/i);

    const plain = new Error('boom');
    const quiet = await createService(
      client({ createToken: vi.fn(() => Promise.reject(plain)) })
    );
    await expect(quiet.create({ name: 'main' })).rejects.toBe(plain);
  });

  it('says the secret is lost when a create may have gone through', async () => {
    const service = await createService(
      client({
        createToken: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed: Internal server error', {
              code: 'TIR_WRITE_UNCERTAIN',
              exitCode: 1
            })
          )
        )
      })
    );
    await expect(service.create({ name: 'main' })).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1,
      message:
        'The token may have been created, but its API key and auth token cannot be shown again.',
      suggestion:
        'Run `e2ectl tir token list`, delete any token you did not receive with `e2ectl tir token delete <tokenId>`, then create another under a new name.'
    });
  });

  it('leaves create refusals it cannot improve unchanged', async () => {
    const service = await createService(
      client({
        createToken: vi.fn(() => Promise.reject(error(400, 'other')))
      })
    );
    await expect(service.create({ name: 'main' })).rejects.toMatchObject({
      httpStatus: 400
    });
  });

  it('maps delete refusals by status', async () => {
    const notFound = await createService(
      client({ deleteToken: vi.fn(() => Promise.reject(error(404))) })
    );
    await expect(notFound.delete('1', { force: true })).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });

    for (const status of [undefined, 400, 401, 403, 409, 412, 429, 500]) {
      const service = await createService(
        client({ deleteToken: vi.fn(() => Promise.reject(error(status))) })
      );
      await expect(service.delete('1', { force: true })).rejects.toMatchObject({
        code: 'API_REQUEST_FAILED'
      });
    }

    const plain = new Error('boom');
    const quiet = await createService(
      client({ deleteToken: vi.fn(() => Promise.reject(plain)) })
    );
    await expect(quiet.delete('1', { force: true })).rejects.toBe(plain);
  });

  it('refuses an id that is not one of the listed tokens', async () => {
    const service = await createService(client());
    await expect(service.delete('9', { force: true })).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
  });
});
