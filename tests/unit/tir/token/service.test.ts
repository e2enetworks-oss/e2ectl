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
  options: { confirm?: boolean } = {}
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
    confirm: () => Promise.resolve(options.confirm ?? true),
    createTirTokenClient: () => fake,
    isInteractive: true,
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

  it('returns a token to delete as cancelled when declined', async () => {
    const deleteToken = vi.fn(() => Promise.resolve());
    const service = await createService(client({ deleteToken }), {
      confirm: false
    });
    expect(await service.delete('1', {})).toMatchObject({ cancelled: true });
    expect(deleteToken).not.toHaveBeenCalled();
  });

  it('warns when revoking the token in use', async () => {
    const service = await createService(client());
    expect(await service.delete('1', { force: true })).toMatchObject({
      warnings: [expect.stringContaining('token e2ectl is using now')]
    });
  });

  it('maps a create name clash and an uncertain create', async () => {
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

    const uncertain = await createService(
      client({
        createToken: vi.fn(() =>
          Promise.reject(
            new AppError('failed', {
              apiErrors: 'error in account creation in kubernetes',
              code: 'X',
              httpStatus: 400
            })
          )
        )
      })
    );
    await expect(uncertain.create({ name: 'main' })).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN'
    });

    const plain = new Error('boom');
    const quiet = await createService(
      client({ createToken: vi.fn(() => Promise.reject(plain)) })
    );
    await expect(quiet.create({ name: 'main' })).rejects.toBe(plain);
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

    const stale = await createService(
      client({ deleteToken: vi.fn(() => Promise.reject(error(409))) })
    );
    await expect(stale.delete('1', { force: true })).rejects.toMatchObject({
      code: 'TIR_TOKEN_STALE'
    });

    for (const status of [undefined, 401, 403, 429, 500]) {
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
