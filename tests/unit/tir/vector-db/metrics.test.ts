import { apiError, createHarness, DETAIL, fakeClient } from './harness.js';

function failureOf(promise: Promise<unknown>): Promise<{
  code: string;
  exitCode: number;
  message: string;
  suggestion?: string;
}> {
  return promise.then(
    () => {
      throw new Error('Expected the command to fail.');
    },
    (error: unknown) => error as never
  );
}

describe('tir vector-db metric list', () => {
  it('shows the three overview counts', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'metric',
      'list',
      '7001'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'metric-list',
      items: [
        { name: 'cluster_peers', unit: 'count', value: 3 },
        { name: 'collections', unit: 'count', value: 2 },
        { name: 'vectors', unit: 'count', value: 10 }
      ],
      vector_db_id: 7001
    });
  });

  it('shows a table with a dash for a missing value', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getGaugeAll: () =>
          Promise.resolve({
            cluster_peers_total: '',
            collections_total: 'abc',
            collections_vector_total: '5'
          })
      })
    });
    const { stdout } = await harness.run([
      'tir',
      'vector-db',
      'metric',
      'list',
      '7001'
    ]);

    expect(stdout).toContain('cluster_peers');
    expect(stdout).toContain('-');
  });

  it('requires a running database', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' })
      })
    });
    await expect(
      harness.run(['tir', 'vector-db', 'metric', 'list', '7001'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('maps an upstream Prometheus failure to a retryable read', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getGaugeAll: () =>
          Promise.reject(
            apiError(412, 'Prometheus server connection error', {
              code: 'API_REQUEST_FAILED',
              exitCode: 5
            })
          )
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'metric', 'list', '7001'])
    );
    expect(error).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });
    expect(error.message).toContain('Metrics are not available');
  });
});

describe('tir vector-db metric get', () => {
  const args = ['tir', 'vector-db', 'metric', 'get', '7001'];

  it('returns one service series with no node', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      ...args,
      '--metric',
      'rest_requests',
      '--interval',
      '1h'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'metric-get',
      interval: '1h',
      items: [
        {
          node: null,
          points: [
            { label: '09:00', time: null, value: 1 },
            { label: '09:05', time: null, value: 2.5 }
          ]
        }
      ],
      metric: 'rest_requests',
      unit: 'count',
      vector_db_id: 7001
    });
    expect(harness.client.getMetric).toHaveBeenCalledWith(
      7001,
      'rest_responses_total',
      '1h'
    );
  });

  it('returns one series per node for a hardware metric', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getMetric: () =>
          Promise.resolve({
            'node-1': { time_series: ['09:00'], value_series: [1] },
            'node-2': { time_series: ['09:00'], value_series: [2] }
          })
      })
    });
    const { stdout } = await harness.run([
      '--json',
      ...args,
      '--metric',
      'cpu_utilization'
    ]);

    const body = JSON.parse(stdout) as {
      items: unknown;
      unit: string;
    };
    expect(body.unit).toBe('percent');
    expect(body.items).toEqual([
      { node: 'node-1', points: [{ label: '09:00', time: null, value: 1 }] },
      { node: 'node-2', points: [{ label: '09:00', time: null, value: 2 }] }
    ]);
  });

  it('sends 30d as 1mn and echoes 30d', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      ...args,
      '--metric',
      'rest_requests',
      '--interval',
      '30d'
    ]);

    expect(harness.client.getMetric).toHaveBeenCalledWith(
      7001,
      'rest_responses_total',
      '1mn'
    );
    expect((JSON.parse(stdout) as { interval: string }).interval).toBe('30d');
  });

  it('requires a running database', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' })
      })
    });
    await expect(
      harness.run([...args, '--metric', 'rest_requests'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('rejects an unknown metric and interval at the parser', async () => {
    const metric = await createHarness();
    await expect(metric.run([...args, '--metric', 'nope'])).rejects.toThrow();

    const interval = await createHarness();
    await expect(
      interval.run([...args, '--metric', 'rest_requests', '--interval', '1mn'])
    ).rejects.toThrow();
  });

  it('prints the last value and points at --json', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getMetric: () =>
          Promise.resolve({
            time_series: ['09:00', '09:05'],
            value_series: [0, 2147483648]
          })
      })
    });
    const { stdout } = await harness.run([...args, '--metric', 'memory_used']);

    expect(stdout).toContain('2 GB');
    expect(stdout).toContain('Use --json for the series.');
  });
});

describe('tir vector-db credential get', () => {
  it('prints both keys in --json only here', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'credential',
      'get',
      '7001'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'credential-get',
      item: {
        api_key: 'secret-api-key',
        dashboard_url: 'https://db-7001.example.test:6333/dashboard',
        endpoint_url: 'db-7001.example.test',
        read_only_api_key: 'secret-read-only-key'
      },
      vector_db_id: 7001
    });
  });

  it('prints the endpoint, keys and a client hint in human mode', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      'tir',
      'vector-db',
      'credential',
      'get',
      '7001'
    ]);

    expect(stdout).toContain('secret-api-key');
    expect(stdout).toContain('secret-read-only-key');
    expect(stdout).toContain('QdrantClient');
    expect(stdout).toContain('<your-api-key>');
  });

  it('maps a key-store 412 to a retryable read', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () =>
          Promise.reject(
            apiError(
              412,
              "We couldn't complete your request right now. Please try again in a few minutes.",
              { code: 'API_REQUEST_FAILED', exitCode: 5 }
            )
          )
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'credential', 'get', '7001'])
    );
    expect(error).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });
    expect(error.message).toContain('API keys could not be read');
  });

  it('maps a 404 to not found', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () =>
          Promise.reject(apiError(404, 'Invalid request! VectorDB Not Found'))
      })
    });
    await expect(
      harness.run(['tir', 'vector-db', 'credential', 'get', '7001'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });
});
