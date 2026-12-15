import { AppError } from '../../../../src/core/errors.js';
import type { ApiTransport } from '../../../../src/http/index.js';
import { TirModelLibraryApiClient } from '../../../../src/tir/model-library/client.js';

function ok(data: unknown) {
  return { code: 200, data, errors: {}, message: 'OK' };
}

function transport(get: unknown): ApiTransport {
  return {
    delete: vi.fn(),
    get,
    post: vi.fn(),
    request: vi.fn()
  } as unknown as ApiTransport;
}

describe('model-library API client', () => {
  it('reads the list and one slug', async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(ok([{ slug: 'a' }]))
      .mockResolvedValueOnce(ok({ slug: 'a b' }));
    const client = new TirModelLibraryApiClient(transport(get));
    expect(await client.listModels()).toEqual([{ slug: 'a' }]);
    expect(await client.getModel('a b')).toEqual({ slug: 'a b' });
    expect(get.mock.calls[1]?.[0]).toBe(
      '/serving/inference/model-library/a%20b/'
    );
  });

  it('maps a wrapped 412 to exit 5 and keeps a 404', async () => {
    const wrapped = new TirModelLibraryApiClient(
      transport(
        vi.fn(() =>
          Promise.reject(
            new AppError('Model library is not configured', {
              apiErrors: 'Model library is not configured',
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      )
    );
    await expect(wrapped.listModels()).rejects.toMatchObject({ exitCode: 5 });

    const notFound = new TirModelLibraryApiClient(
      transport(
        vi.fn(() =>
          Promise.reject(
            new AppError('missing', { code: 'NOT_FOUND', httpStatus: 404 })
          )
        )
      )
    );
    await expect(notFound.getModel('x')).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });
});

describe('model-library client extras', () => {
  it('returns an empty list for a non-array reply', async () => {
    const client = new TirModelLibraryApiClient(
      transport(vi.fn(() => Promise.resolve(ok(null))))
    );
    expect(await client.listModels()).toEqual([]);
  });
});
