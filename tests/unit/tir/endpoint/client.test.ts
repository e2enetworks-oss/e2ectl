import { AppError } from '../../../../src/core/errors.js';
import type { ApiTransport } from '../../../../src/http/index.js';
import { TirEndpointApiClient } from '../../../../src/tir/endpoint/client.js';

function ok(data: unknown, extra: Record<string, unknown> = {}) {
  return { code: 200, data, errors: {}, message: 'OK', ...extra };
}

function transport(
  overrides: Partial<Record<keyof ApiTransport, unknown>> = {}
): ApiTransport {
  const base = {
    delete: vi.fn(() => Promise.resolve(ok({}))),
    get: vi.fn(() => Promise.resolve(ok([]))),
    post: vi.fn(() => Promise.resolve(ok({}))),
    request: vi.fn(() => Promise.resolve(ok({})))
  };
  return { ...base, ...overrides } as unknown as ApiTransport;
}

describe('endpoint API client', () => {
  it('fetches one endpoint and remaps a wrapped 412 on a read', async () => {
    const client = new TirEndpointApiClient(
      transport({ get: vi.fn(() => Promise.resolve(ok({ id: 1, name: 'e' }))) })
    );
    await expect(client.getEndpoint(1)).resolves.toMatchObject({ id: 1 });

    const failing = new TirEndpointApiClient(
      transport({
        get: vi.fn(() =>
          Promise.reject(
            new AppError('UPDATION_FAILED', {
              apiErrors: 'UPDATION_FAILED',
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      })
    );
    await expect(failing.getEndpoint(1)).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 5
    });
  });

  it('reports a wrapped 412 on an update as an uncertain write', async () => {
    const failing = new TirEndpointApiClient(
      transport({
        request: vi.fn(() =>
          Promise.reject(
            new AppError('Error while updating the inference', {
              apiErrors: 'Error while updating the inference',
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      })
    );
    await expect(
      failing.endpointAction(1, { action: 'patch' })
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
  });

  it('lists every page and sends the filters', async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: `n${index + 1}`
    }));
    const get = vi
      .fn()
      .mockResolvedValueOnce(ok(page, { total_count: 101 }))
      .mockResolvedValueOnce(
        ok([{ id: 101, name: 'last' }], { total_count: 101 })
      );
    const client = new TirEndpointApiClient(transport({ get }));
    const rows = await client.listEndpoints({
      framework: 'vllm',
      orderBy: '-name',
      status: 'ready'
    });
    expect(rows).toHaveLength(101);
    expect(rows[100]?.id).toBe(101);
    expect(get.mock.calls[0]?.[1]).toMatchObject({
      query: expect.objectContaining({
        framework: 'vllm',
        is_advanced_search: 'true',
        order_by: '-name',
        status: 'ready'
      })
    });
  });

  it('lists without advanced search when there is no filter', async () => {
    const get = vi.fn((_path: string, _options?: unknown) =>
      Promise.resolve(ok([{ id: 1, name: 'a' }]))
    );
    const client = new TirEndpointApiClient(transport({ get }));
    await client.listEndpoints({});
    expect(get.mock.calls[0]?.[1]).toMatchObject({
      query: expect.not.objectContaining({ is_advanced_search: 'true' })
    });
  });

  it('wraps every write and action', async () => {
    const post = vi.fn(() => Promise.resolve(ok({ id: 1 })));
    const del = vi.fn(() => Promise.resolve(undefined));
    const request = vi.fn(() => Promise.resolve(ok({})));
    const client = new TirEndpointApiClient(
      transport({ delete: del, post, request })
    );

    await client.createEndpoint({ name: 'e' });
    await client.attachAlert(1, 2);
    await client.attachSecurityGroup(1, 3);
    await client.attachVpcIp(1, 4);
    await client.deleteEndpoint(1);
    await client.deleteReplica(1, 'pod');
    await client.detachAlert(1, 2);
    await client.detachSecurityGroup(1, 3);
    await client.detachVpcIp(1, 4);
    await client.endpointAction(1, { action: 'start' });
    await client.endpointAction(1, { action: 'x' }, '/custom/');
    await client.updateEndpoint(1, { name: 'n' });

    expect(post).toHaveBeenCalledWith('/serving/inference/1/alerts/', {
      body: { alert_id: 2 }
    });
    expect(post).toHaveBeenCalledWith(
      '/serving/inference/1/security-groups/3/'
    );
    expect(post).toHaveBeenCalledWith('/serving/inference/1/vpc_ips/4/', {
      body: {}
    });
    expect(del).toHaveBeenCalledWith('/serving/inference/1/vpc_ips/4/');
    expect(request).toHaveBeenCalledWith({
      body: { action: 'x' },
      method: 'PUT',
      path: '/custom/'
    });
  });

  // The pod-log reply is the cluster's JSON with no envelope.
  it('reads pod logs grouped by container', async () => {
    const request = vi.fn(
      (options: { parseResponse: (payload: unknown) => unknown }) =>
        Promise.resolve(
          options.parseResponse({
            logs: [
              { container_name: 'main-container', logs: ['a', 'b'] },
              { container_name: 'sidecar', logs: 'c\nd\n' }
            ]
          })
        )
    );
    const client = new TirEndpointApiClient(transport({ request }));
    expect(await client.getLogs(1, 'is-1-0', { lines: 10 })).toEqual([
      { container_name: 'main-container', lines: ['a', 'b'] },
      { container_name: 'sidecar', lines: ['c', 'd'] }
    ]);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/serving/inference/1/logs/is-1-0/',
        query: { last_n_lines: '10' }
      })
    );
    await client.getLogs(1, 'is-1-0', { seconds: 30 });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: { last_n_seconds: '30' } })
    );

    const parse = request.mock.calls[0]![0].parseResponse;
    expect(
      parse(ok({ logs: [{ container_name: 'main-container', logs: ['x'] }] }))
    ).toEqual([{ container_name: 'main-container', lines: ['x'] }]);
    expect(() => parse(ok(['x']))).toThrow('Expected a logs list.');
  });

  it('reads logs, monitoring and objects, normalising lines', async () => {
    const get = vi.fn((path: string) => {
      if (path.includes('monitoring/gpu-compute')) {
        return Promise.resolve(ok({ charts: { cpu: [] } }));
      }
      if (path.includes('monitoring/overview')) {
        return Promise.resolve(ok({ cards: [] }));
      }
      if (path.endsWith('/access-logs/')) {
        return Promise.resolve(ok('x\ny'));
      }
      if (path.endsWith('/list-per-hour/')) {
        return Promise.resolve(ok(['2026-12-01-05', '', '2026-12-01-06']));
      }
      if (path.endsWith('/async_config/')) {
        return Promise.resolve(ok({ async_enabled: true }));
      }
      return Promise.resolve(ok([{ name: 'f' }]));
    });
    const client = new TirEndpointApiClient(transport({ get }));
    expect(
      await client.getMonitoring(1, 'gpu', { interval: '1h' })
    ).toMatchObject({
      charts: {}
    });
    expect(
      await client.getMonitoring(1, 'overview', {
        interval: '1h',
        replica: 'p'
      })
    ).toMatchObject({
      cards: []
    });
    expect(await client.listAccessLogFiles(1)).toEqual([
      '2026-12-01-05',
      '2026-12-01-06'
    ]);
    expect(await client.listReplicas(1)).toEqual([{ name: 'f' }]);
    expect(await client.getReplica(1, 'pod')).toEqual([{ name: 'f' }]);
    expect(await client.listSecurityGroups(1)).toEqual([{ name: 'f' }]);
    expect(await client.listAlertAttachments(1)).toEqual([{ name: 'f' }]);
    expect(await client.getAccessLog(1, 'file')).toEqual(['x', 'y']);
    expect(await client.getAsyncConfig(1)).toMatchObject({
      async_enabled: true
    });
  });

  it('pages async statuses', async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({ id: index + 1 }));
    const get = vi
      .fn()
      .mockResolvedValueOnce(ok(page, { total_count: 101 }))
      .mockResolvedValueOnce(ok([{ id: 101 }], { total_count: 101 }));
    const client = new TirEndpointApiClient(transport({ get }));
    const result = await client.listAsyncStatus(1, {
      date_filter: 'last_hour'
    });
    expect(result.rows).toHaveLength(101);
    expect(result.total).toBe(101);
  });

  it('lists frameworks and tolerates a non-array reply', async () => {
    const get = vi.fn(() => Promise.resolve(ok(null)));
    const client = new TirEndpointApiClient(transport({ get }));
    expect(await client.listFrameworks()).toEqual([]);
    expect(await client.listEndpoints({})).toEqual([]);
  });
});

describe('endpoint API client reads', () => {
  const wrapped412 = () =>
    Promise.reject(
      new AppError('UPDATION_FAILED', {
        apiErrors: 'UPDATION_FAILED',
        code: 'API_REQUEST_FAILED',
        httpStatus: 412
      })
    );

  it('maps a wrapped 412 on every read to exit 5', async () => {
    const client = new TirEndpointApiClient(
      transport({ get: vi.fn(wrapped412), request: vi.fn(wrapped412) })
    );
    for (const read of [
      () => client.getLogs(1, 'is-1-0', { lines: 5 }),
      () => client.getMonitoring(1, 'gpu', { interval: '1h' }),
      () => client.listAsyncStatus(1, {}),
      () => client.listEndpoints({}),
      () => client.listFrameworks(),
      () => client.getAccessLog(1, 'f'),
      () => client.getAsyncConfig(1),
      () => client.listReplicas(1)
    ]) {
      await expect(read()).rejects.toMatchObject({
        code: 'API_REQUEST_FAILED',
        exitCode: 5
      });
    }
  });

  it('stops paging async statuses and endpoints once total_count is reached', async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({ id: index + 1 }));
    const get = vi.fn(() => Promise.resolve(ok(page, { total_count: 100 })));
    const client = new TirEndpointApiClient(transport({ get }));
    expect((await client.listAsyncStatus(1, {})).rows).toHaveLength(100);
    expect(await client.listEndpoints({})).toHaveLength(100);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('stops reading async statuses once it has more rows than asked for', async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({ id: index + 1 }));
    const get = vi.fn(() => Promise.resolve(ok(page, { total_count: 900 })));
    const client = new TirEndpointApiClient(transport({ get }));
    await client.listAsyncStatus(1, {}, 50);
    expect(get).toHaveBeenCalledTimes(1);
    // Exactly one full page: one more read tells whether the list was cut.
    await client.listAsyncStatus(1, {}, 100);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('reads a non-array or empty reply as nothing', async () => {
    const get = vi.fn(() => Promise.resolve(ok({ unexpected: true })));
    const client = new TirEndpointApiClient(transport({ get }));
    expect(await client.listAsyncStatus(1, {})).toEqual({
      rows: [],
      total: undefined
    });
    expect(await client.listReplicas(1)).toEqual([]);
    // An object is neither a log string nor a list of lines.
    expect(await client.getAccessLog(1, 'f')).toEqual([]);

    const empty = new TirEndpointApiClient(
      transport({ get: vi.fn(() => Promise.resolve(ok(null))) })
    );
    expect(await empty.getAsyncConfig(1)).toEqual({});
  });

  it('returns the framework list as sent', async () => {
    const frameworks = [{ name: 'vllm', versions: [] }];
    const get = vi.fn(() => Promise.resolve(ok(frameworks)));
    const client = new TirEndpointApiClient(transport({ get }));
    expect(await client.listFrameworks()).toEqual(frameworks);
    expect(get).toHaveBeenCalledWith('/serving/inference/framework-details/');
  });
});
