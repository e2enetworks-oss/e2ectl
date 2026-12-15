import type { ApiTransport } from '../../../../src/http/index.js';
import { TirExternalIntegrationApiClient } from '../../../../src/tir/external-integration/client.js';

function ok(data: unknown, extra: Record<string, unknown> = {}) {
  return { code: 200, data, errors: {}, message: 'OK', ...extra };
}

function transport(get: unknown): ApiTransport {
  return {
    delete: vi.fn(),
    get,
    post: vi.fn(),
    request: vi.fn()
  } as unknown as ApiTransport;
}

describe('integration API client', () => {
  it('pages every integration and sends the type', async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: 'n'
    }));
    const get = vi
      .fn()
      .mockResolvedValueOnce(ok(page, { total_count: 101 }))
      .mockResolvedValueOnce(
        ok([{ id: 101, name: 'last' }], { total_count: 101 })
      );
    const client = new TirExternalIntegrationApiClient(transport(get));
    const rows = await client.listIntegrations('hugging_face');
    expect(rows).toHaveLength(101);
    expect(get.mock.calls[0]?.[1]).toMatchObject({
      query: expect.objectContaining({ integration_type: 'hugging_face' })
    });
    expect(get.mock.calls[1]?.[1]).toMatchObject({
      query: expect.objectContaining({ page_no: '2', per_page: '100' })
    });
  });

  it('stops at a short page', async () => {
    const get = vi.fn(() => Promise.resolve(ok([{ id: 1, name: 'x' }])));
    const client = new TirExternalIntegrationApiClient(transport(get));
    expect(await client.listIntegrations('hugging_face')).toEqual([
      { id: 1, name: 'x' }
    ]);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('integration client extras', () => {
  it('tolerates a non-array reply and stops at total_count', async () => {
    const nullClient = new TirExternalIntegrationApiClient(
      transport(vi.fn(() => Promise.resolve(ok(null))))
    );
    expect(await nullClient.listIntegrations('hugging_face')).toEqual([]);

    const hundred = Array.from({ length: 100 }, (_, index) => ({
      id: index,
      name: 'n'
    }));
    const get = vi.fn(() => Promise.resolve(ok(hundred, { total_count: 100 })));
    const client = new TirExternalIntegrationApiClient(transport(get));
    expect(await client.listIntegrations('hugging_face')).toHaveLength(100);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('integration client writes', () => {
  function writeTransport() {
    return {
      delete: vi.fn(() => Promise.resolve(ok({}))),
      get: vi.fn(() =>
        Promise.resolve(ok({ id: 812, name: 'hf-gated' }, { code: 201 }))
      ),
      post: vi.fn(() => Promise.resolve(ok({ id: 812, name: 'hf-gated' }))),
      request: vi.fn(() => Promise.resolve(ok({ id: 812, name: 'renamed' })))
    };
  }

  it('creates, reads, updates and deletes on the integration paths', async () => {
    const t = writeTransport();
    const client = new TirExternalIntegrationApiClient(
      t as unknown as ApiTransport
    );
    const body = { integration_type: 'hugging_face', name: 'hf-gated' };

    expect(await client.createIntegration(body)).toEqual({
      id: 812,
      name: 'hf-gated'
    });
    expect(t.post).toHaveBeenCalledWith('/integrations/', { body });

    expect(await client.getIntegration(812)).toEqual({
      id: 812,
      name: 'hf-gated'
    });
    expect(t.get).toHaveBeenCalledWith('/integrations/812/');

    expect(await client.updateIntegration(812, body)).toEqual({
      id: 812,
      name: 'renamed'
    });
    expect(t.request).toHaveBeenCalledWith({
      body,
      method: 'PUT',
      path: '/integrations/812/'
    });

    await client.deleteIntegration(812);
    expect(t.delete).toHaveBeenCalledWith('/integrations/812/');
  });
});
