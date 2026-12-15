import { AppError } from '../../../../src/core/errors.js';
import type { ApiTransport } from '../../../../src/http/index.js';
import { TirModelApiClient } from '../../../../src/tir/model/client.js';

function ok(data: unknown, extra: Record<string, unknown> = {}) {
  return { code: 200, data, errors: {}, message: 'OK', ...extra };
}

function transport(
  overrides: Partial<Record<keyof ApiTransport, unknown>> = {}
): ApiTransport {
  return {
    delete: vi.fn(() => Promise.resolve(ok({}))),
    get: vi.fn(() => Promise.resolve(ok([]))),
    post: vi.fn(() => Promise.resolve(ok({ id: 1 }))),
    request: vi.fn(() => Promise.resolve(ok({}))),
    ...overrides
  } as unknown as ApiTransport;
}

describe('model API client', () => {
  it('pages repositories and objects', async () => {
    const repoPage = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: `n${index}`
    }));
    const get = vi
      .fn()
      .mockResolvedValueOnce(ok(repoPage, { total_count: 101 }))
      .mockResolvedValueOnce(
        ok([{ id: 101, name: 'last' }], { total_count: 101 })
      );
    const client = new TirModelApiClient(transport({ get }));
    const models = await client.listModels();
    expect(models).toHaveLength(101);

    const objectPage = Array.from({ length: 100 }, (_, index) => ({
      name: `o${index}`
    }));
    const objectGet = vi
      .fn()
      .mockResolvedValueOnce(ok(objectPage, { total_count: 101 }))
      .mockResolvedValueOnce(ok([{ name: 'last' }], { total_count: 101 }));
    const objectClient = new TirModelApiClient(transport({ get: objectGet }));
    expect(await objectClient.listObjects(1, 'weights/')).toHaveLength(101);
    expect(objectGet.mock.calls[0]?.[1]).toMatchObject({
      query: expect.objectContaining({ prefix: 'weights/' })
    });
  });

  it('writes repositories and objects', async () => {
    const post = vi.fn(() => Promise.resolve(ok({ id: 1 })));
    const del = vi.fn(() => Promise.resolve(undefined));
    const client = new TirModelApiClient(transport({ delete: del, post }));
    await client.createModel({ name: 'm' });
    await client.deleteModel(1);
    await client.deleteObject(1, 'a.bin');
    expect(post).toHaveBeenCalledWith('/serving/model/', {
      body: { name: 'm' }
    });
    expect(del).toHaveBeenCalledWith('/serving/model/1/bucket/', {
      query: { object_name: 'a.bin' }
    });
  });

  it('maps a wrapped 412 read to exit 5 and keeps a 404', async () => {
    const wrapped = new TirModelApiClient(
      transport({
        get: vi.fn(() =>
          Promise.reject(
            new AppError('Unable to fetch model details', {
              apiErrors: 'Unable to fetch model details',
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      })
    );
    await expect(wrapped.getModel(1)).rejects.toMatchObject({ exitCode: 5 });

    const notFound = new TirModelApiClient(
      transport({
        get: vi.fn(() =>
          Promise.reject(
            new AppError('not found', { code: 'NOT_FOUND', httpStatus: 404 })
          )
        )
      })
    );
    await expect(notFound.getModel(1)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });
});

describe('model client extras', () => {
  it('tolerates a non-array reply and stops when total_count is reached', async () => {
    const get = vi.fn(() => Promise.resolve(ok(null)));
    const client = new TirModelApiClient(transport({ get }));
    expect(await client.listModels()).toEqual([]);

    const hundred = Array.from({ length: 100 }, (_, index) => ({
      name: `o${index}`
    }));
    const objectGet = vi.fn(() =>
      Promise.resolve(ok(hundred, { total_count: 100 }))
    );
    const objectClient = new TirModelApiClient(transport({ get: objectGet }));
    expect(await objectClient.listObjects(1, undefined)).toHaveLength(100);
    expect(objectGet).toHaveBeenCalledTimes(1);
  });

  it('fails instead of silently truncating a repository past the page cap', async () => {
    const hundred = Array.from({ length: 100 }, (_, index) => ({
      name: `o${index}`
    }));
    // No total_count, and every page full: the count never proves the end.
    const objectGet = vi.fn(() => Promise.resolve(ok(hundred)));
    const objectClient = new TirModelApiClient(transport({ get: objectGet }));
    await expect(objectClient.listObjects(1, undefined)).rejects.toMatchObject({
      code: 'TIR_MODEL_LIST_TOO_LARGE'
    });
    expect(objectGet).toHaveBeenCalledTimes(1000);
  });
});

describe('model client reads', () => {
  const wrapped412 = () =>
    Promise.reject(
      new AppError('Unable to fetch model details', {
        apiErrors: 'Unable to fetch model details',
        code: 'API_REQUEST_FAILED',
        httpStatus: 412
      })
    );

  it('returns the repository detail from data', async () => {
    const get = vi.fn(() => Promise.resolve(ok({ id: 7, name: 'm' })));
    const client = new TirModelApiClient(transport({ get }));
    expect(await client.getModel(7)).toEqual({ id: 7, name: 'm' });
    expect(get).toHaveBeenCalledWith('/serving/model/7/');
  });

  it('stops paging repositories once total_count is reached', async () => {
    const hundred = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: `n${index}`
    }));
    const get = vi.fn(() => Promise.resolve(ok(hundred, { total_count: 100 })));
    const client = new TirModelApiClient(transport({ get }));
    expect(await client.listModels()).toHaveLength(100);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('maps a wrapped 412 on either list to exit 5', async () => {
    const client = new TirModelApiClient(transport({ get: vi.fn(wrapped412) }));
    await expect(client.listModels()).rejects.toMatchObject({ exitCode: 5 });
    await expect(client.listObjects(1, undefined)).rejects.toMatchObject({
      exitCode: 5
    });
  });

  it('treats a non-array object reply as an empty folder', async () => {
    const get = vi.fn((_path: string, _options?: unknown) =>
      Promise.resolve(ok({ unexpected: true }))
    );
    const client = new TirModelApiClient(transport({ get }));
    expect(await client.listObjects(1, '')).toEqual([]);
    // An empty prefix is not sent.
    expect(get.mock.calls[0]?.[1]).toEqual({
      query: { page_no: '1', per_page: '100' }
    });
  });
});
