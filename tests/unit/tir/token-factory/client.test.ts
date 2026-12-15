import type { ApiTransport } from '../../../../src/http/index.js';
import { AppError, EXIT_CODES } from '../../../../src/core/errors.js';
import { TirTokenFactoryApiClient } from '../../../../src/tir/token-factory/client.js';

const DIGEST = 'c'.repeat(64);

interface Call {
  method: 'DELETE' | 'GET' | 'POST';
  options: unknown;
  path: string;
}

function ok(data: unknown) {
  return { code: 200, data, errors: {}, message: 'OK' };
}

function stub(data: unknown = []) {
  const calls: Call[] = [];
  const reply = () => Promise.resolve(ok(data));
  const transport = {
    delete: (path: string, options?: unknown) => {
      calls.push({ method: 'DELETE', options, path });
      return reply();
    },
    get: (path: string, options?: unknown) => {
      calls.push({ method: 'GET', options, path });
      return reply();
    },
    post: (path: string, options?: unknown) => {
      calls.push({ method: 'POST', options, path });
      return reply();
    },
    request: () => reply()
  } as unknown as ApiTransport;
  return { calls, transport };
}

describe('TirTokenFactoryApiClient', () => {
  it('uses the token-factory routes and query arguments', async () => {
    const { calls, transport } = stub();
    const client = new TirTokenFactoryApiClient(transport);

    await client.listModels();
    await client.getMetrics('google/gemma-4-31b-it', '24h');
    await client.listApiKeys();
    await client.blockApiKey(DIGEST, 'leaked');
    await client.blockApiKey(DIGEST, undefined);
    await client.unblockApiKey(DIGEST);
    await client.deleteApiKey(DIGEST);
    await client.getAnalytics('7d');
    await client.getAccount();

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/token_factory/models/' },
      {
        method: 'GET',
        options: {
          query: { model: 'google/gemma-4-31b-it', range: '24h' }
        },
        path: '/token_factory/analytics/model/'
      },
      { method: 'GET', options: undefined, path: '/token_factory/api-keys/' },
      {
        method: 'POST',
        options: { body: { reason: 'leaked' } },
        path: `/token_factory/api-keys/${DIGEST}/block/`
      },
      {
        method: 'POST',
        options: { body: {} },
        path: `/token_factory/api-keys/${DIGEST}/block/`
      },
      {
        method: 'POST',
        options: { body: {} },
        path: `/token_factory/api-keys/${DIGEST}/unblock/`
      },
      {
        method: 'DELETE',
        options: undefined,
        path: `/token_factory/api-keys/${DIGEST}/`
      },
      {
        method: 'GET',
        options: { query: { range: '7d' } },
        path: '/token_factory/analytics/'
      },
      { method: 'GET', options: undefined, path: '/token_factory/account/' }
    ]);
  });

  it('sends the create body and reads the secret first', async () => {
    const { calls, transport } = stub();
    const client = new TirTokenFactoryApiClient(transport);

    await client.createApiKey({ expires_at: null, name: 'production' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      options: { body: { expires_at: null, name: 'production' } },
      path: '/token_factory/api-keys/'
    });

    const options = calls[0]?.options as
      { parseResponse?: (payload: unknown) => unknown } | undefined;
    const parse = options?.parseResponse;
    expect(typeof parse).toBe('function');

    // A partial answer that still carries the secret is kept.
    expect(
      parse?.({
        code: 201,
        data: { key: 'blz_secret' },
        errors: {},
        message: 'OK'
      })
    ).toEqual({
      base_url: null,
      block_reason: '',
      blocked_by: null,
      created_at: null,
      display: null,
      expires_at: null,
      id: null,
      key: 'blz_secret',
      name: null,
      status: null
    });

    // No envelope is fine as long as the secret is there.
    expect(parse?.({ key: 'blz_secret' })).toMatchObject({ key: 'blz_secret' });
    // Without the secret the answer is unusable.
    expect(() => parse?.({ data: { name: 'production' } })).toThrow(
      'did not include the API key'
    );
  });

  it('keeps a read upstream failure retryable', async () => {
    for (const text of [
      'Token Factory is unavailable right now. Please try again in a few minutes.',
      'Token Factory is busy right now. Please try again in a minute.'
    ]) {
      const failing = rejectTransport(failure(412, text));
      const client = new TirTokenFactoryApiClient(failing);
      await expect(client.listModels()).rejects.toMatchObject({
        code: 'API_REQUEST_FAILED',
        exitCode: EXIT_CODES.network
      });
    }
  });

  it('treats a write unavailable as uncertain and a write busy as a refusal', async () => {
    const unavailable = new TirTokenFactoryApiClient(
      rejectTransport(
        failure(
          412,
          'Token Factory is unavailable right now. Please try again in a few minutes.'
        )
      )
    );
    await expect(
      unavailable.createApiKey({ expires_at: null, name: 'x' })
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general
    });

    const busy = new TirTokenFactoryApiClient(
      rejectTransport(
        failure(
          412,
          'Token Factory is busy right now. Please try again in a minute.'
        )
      )
    );
    await expect(
      busy.createApiKey({ expires_at: null, name: 'x' })
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: EXIT_CODES.general
    });
  });

  it('never remaps permission, not-found or non-API errors', async () => {
    for (const error of [
      failure(403, 'Token Factory is unavailable right now'),
      failure(404, 'Token Factory is unavailable right now'),
      failure(401, 'Token Factory is unavailable right now')
    ]) {
      const client = new TirTokenFactoryApiClient(rejectTransport(error));
      await expect(client.listModels()).rejects.toBe(error);
    }

    const plain = new Error('boom');
    const client = new TirTokenFactoryApiClient(rejectTransport(plain));
    await expect(client.listModels()).rejects.toBe(plain);
  });

  it('wraps a thrown value that is not an Error', async () => {
    // A rejection that is not an Error, as a broken transport could give.
    // eslint-disable-next-line typescript/prefer-promise-reject-errors
    const reject = () => Promise.reject('socket closed');
    const client = new TirTokenFactoryApiClient({
      delete: reject,
      get: reject,
      post: reject,
      request: reject
    });
    await expect(client.listModels()).rejects.toThrow(
      'The Token Factory request failed.'
    );
  });
});

function failure(httpStatus: number, text: string): AppError {
  return new AppError(`TIR API request failed: ${text}`, {
    apiErrors: text,
    code: 'API_REQUEST_FAILED',
    exitCode: EXIT_CODES.general,
    httpStatus
  });
}

function rejectTransport(error: Error): ApiTransport {
  const reject = () => Promise.reject(error);
  return {
    delete: reject,
    get: reject,
    post: reject,
    request: reject
  };
}
