import { ConfigStore } from '../../../../src/config/store.js';
import {
  renderTirVectorDbResult,
  toDetailVectorDbItem,
  TirVectorDbService
} from '../../../../src/tir/vector-db/index.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';
import {
  apiError,
  createHarness,
  DETAIL,
  fakeClient,
  PLAN_GROUPS,
  SNAPSHOTS
} from './harness.js';

function failureOf(promise: Promise<unknown>): Promise<{
  code: string;
  doneIds?: number[];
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

async function serviceWith(
  client = fakeClient(),
  pollIntervalMs?: number
): Promise<TirVectorDbService> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-vector-db-service-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
  });
  return new TirVectorDbService({
    confirm: () => Promise.resolve(true),
    createTirPlanClient: () => ({
      listPlans: vi.fn(() => Promise.resolve(PLAN_GROUPS))
    }),
    createTirVectorDbClient: () => client,
    isInteractive: false,
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
    progress: () => undefined,
    prompt: () => Promise.resolve(''),
    store
  });
}

describe('tir vector-db read failures', () => {
  it('maps a metric read failure', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getMetric: () =>
          Promise.reject(apiError(502, 'Server Connection Error'))
      })
    });
    const error = await failureOf(
      harness.run([
        'tir',
        'vector-db',
        'metric',
        'get',
        '7001',
        '--metric',
        'rest_requests'
      ])
    );
    expect(error.message).toBe(
      'Metrics are not available right now. Try again.'
    );
  });

  it('maps a 404 on the snapshot list to the database', async () => {
    const harness = await createHarness({
      client: fakeClient({
        listSnapshots: () => Promise.reject(apiError(404, 'Not found'))
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'snapshot', 'list', '7001'])
    );
    expect(error).toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Vector database 7001 was not found in project 91011 (Delhi).'
    });
  });

  it('leaves a 404 on list alone, as there is no id to name', async () => {
    const harness = await createHarness({
      client: fakeClient({
        listVectorDbs: () => Promise.reject(apiError(404, 'Not found'))
      })
    });
    const error = await failureOf(harness.run(['tir', 'vector-db', 'list']));
    expect(error).toMatchObject({
      code: 'API_REQUEST_FAILED',
      message: 'TIR API request failed: Not found'
    });
  });

  it('passes a non-API failure through untouched', async () => {
    const boom = new Error('socket hang up');
    const harness = await createHarness({
      client: fakeClient({ listVectorDbs: () => Promise.reject(boom) })
    });
    await expect(harness.run(['tir', 'vector-db', 'list'])).rejects.toBe(boom);
  });

  it('reads per-node series when the API returns an array', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getMetric: () =>
          Promise.resolve([
            { time_series: ['09:00'], value_series: [4] }
          ] as never)
      })
    });
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'metric',
      'get',
      '7001',
      '--metric',
      'rest_requests'
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      items: [{ node: '0', points: [{ label: '09:00', value: 4 }] }]
    });
  });
});

describe('tir vector-db state refusals from the backend', () => {
  it('maps NOT in STOPPED state on start', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' }),
        startVectorDb: () =>
          Promise.reject(apiError(400, 'VectorDB is NOT in STOPPED state'))
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'start', '7001'])
    );
    expect(error).toMatchObject({
      code: 'TIR_VECTOR_DB_NOT_STOPPED',
      message:
        'Vector database 7001 is not stopped; it can be started only when stopped.'
    });
    expect(error.suggestion).toContain('vector-db get 7001');
  });

  it('maps NOT in RUNNING state on stop', async () => {
    const harness = await createHarness({
      client: fakeClient({
        stopVectorDb: () =>
          Promise.reject(apiError(400, 'VectorDB is NOT in RUNNING state'))
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'stop', '7001'])
    );
    expect(error).toMatchObject({
      code: 'TIR_NOT_RUNNING',
      message: 'Vector database 7001 is not running; this needs it running.'
    });
  });

  it('times out a start wait with the id done', async () => {
    let reads = 0;
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => {
          reads += 1;
          return Promise.resolve({
            ...DETAIL,
            status: reads === 1 ? 'Stopped' : 'Starting'
          });
        }
      })
    });
    const error = await failureOf(
      harness.run([
        'tir',
        'vector-db',
        'start',
        '7001',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );
    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toContain(7001);
  });
});

describe('tir vector-db snapshot edges', () => {
  it('keeps waiting while the new snapshot is not listed yet', async () => {
    let reads = 0;
    const harness = await createHarness({
      client: fakeClient({
        listSnapshots: () => {
          reads += 1;
          return Promise.resolve(
            reads === 1 ? [] : [{ ...SNAPSHOTS[1]!, id: 9001 }]
          );
        }
      })
    });
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'snapshot',
      'create',
      '7001',
      '--wait'
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      items: [{ id: 9001, status: 'created' }],
      waited: true
    });
    expect(reads).toBe(2);
  });

  const deleteArgs = [
    'tir',
    'vector-db',
    'snapshot',
    'delete',
    '7001',
    '9001',
    '--force'
  ];

  it('maps a raced 404 on delete to the missing snapshot', async () => {
    const harness = await createHarness({
      client: fakeClient({
        deleteSnapshot: () =>
          Promise.reject(apiError(404, 'Snapshot does not exist'))
      })
    });
    const error = await failureOf(harness.run(deleteArgs));
    expect(error).toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Snapshot 9001 was not found on vector database 7001.'
    });
  });

  it('keeps an uncertain delete as the transport left it', async () => {
    const harness = await createHarness({
      client: fakeClient({
        deleteSnapshot: () =>
          Promise.reject(
            apiError(502, 'Bad gateway', { code: 'TIR_WRITE_UNCERTAIN' })
          )
      })
    });
    const error = await failureOf(harness.run(deleteArgs));
    expect(error).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      message: 'TIR API request failed: Bad gateway'
    });
  });
});

describe('tir vector-db create and resize edges', () => {
  it('rejects a non-numeric vector size', async () => {
    const harness = await createHarness();
    const error = await failureOf(
      harness.run([
        'tir',
        'vector-db',
        'create',
        '--name',
        'qdrant-search',
        '--plan-id',
        '4101',
        '--vector-size',
        'abc'
      ])
    );
    expect(error).toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: 'Vector size must be a whole number of at least 1.'
    });
    expect(harness.client.createVectorDb).not.toHaveBeenCalled();
  });

  it('asks without a price or current count when neither is known', async () => {
    const { replicas: _replicas, sku_details: _sku, ...bare } = DETAIL;
    const harness = await createHarness({
      client: fakeClient({ getVectorDb: () => Promise.resolve(bare) })
    });
    await harness.run(['tir', 'vector-db', 'resize', '7001', '--nodes', '4']);
    expect(harness.confirm).toHaveBeenCalledWith(
      'Growing vector database 7001 to 4 node(s) starts billing for them now, and nodes cannot be removed later. New nodes start empty; existing data is not moved to them. Continue?'
    );
    expect(harness.client.updateReplicas).toHaveBeenCalledWith(7001, 4);
  });

  it('warns with ? when the current disk size is unknown', async () => {
    const { disk_size: _disk, ...bare } = DETAIL;
    const harness = await createHarness({
      client: fakeClient({ getVectorDb: () => Promise.resolve(bare) })
    });
    const { stderr } = await harness.run([
      'tir',
      'vector-db',
      'resize',
      '7001',
      '--disk',
      '50'
    ]);
    expect(stderr).toContain("Growing every node's disk from ? to 50 GB");
    expect(harness.client.updateDisk).toHaveBeenCalledWith(7001, 50);
  });
});

describe('TirVectorDbService guards behind the parser', () => {
  it('rejects a distance, metric or interval the parser would block', async () => {
    const service = await serviceWith();
    await expect(
      service.create({
        distance: 'hamming',
        name: 'db',
        planId: '4101',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: 'Distance "hamming" is not allowed.'
    });
    await expect(
      service.metricGet('7001', { interval: '1h', metric: 'nope' })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Metric "nope" is not known.'
    });
    await expect(
      service.metricGet('7001', { interval: '2h', metric: 'rest_requests' })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Interval "2h" is not allowed.'
    });
  });
});

describe('TirVectorDbService test poll interval', () => {
  afterEach(() => {
    delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
  });

  it('polls no faster than one second from the environment', async () => {
    process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = '1';
    let reads = 0;
    const client = fakeClient({
      getVectorDb: () => {
        reads += 1;
        return Promise.resolve({
          ...DETAIL,
          status: reads <= 2 ? 'Stopped' : 'Running'
        });
      }
    });
    const service = await serviceWith(client);
    const started = Date.now();
    const result = await service.start('7001', {
      wait: true,
      waitTimeout: '1m'
    });
    expect(result).toMatchObject({ changed: true, waited: true });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  });

  it('ignores a value that is not a positive whole number', async () => {
    process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = 'abc';
    let reads = 0;
    const client = fakeClient({
      getVectorDb: () => {
        reads += 1;
        return Promise.resolve({
          ...DETAIL,
          status: reads === 1 ? 'Stopped' : 'Running'
        });
      }
    });
    const service = await serviceWith(client);
    await expect(
      service.start('7001', { wait: true, waitTimeout: '1m' })
    ).resolves.toMatchObject({ item: { status: 'running' }, waited: true });
  });
});

describe('tir vector-db mapping and rendering edges', () => {
  it('maps a private database with no custom sku and a non-finite size', () => {
    const { custom_sku: _sku, ...rest } = DETAIL;
    const item = toDetailVectorDbItem({
      ...rest,
      disk_size: Number.POSITIVE_INFINITY,
      private_cloud_id: 12,
      private_cloud_name: 'pc-1'
    });
    expect(item).toMatchObject({
      cluster_type: 'private',
      custom_sku: null,
      disk_size_gb: null
    });
  });

  it('renders a scheduled snapshot with no row and a blank status', () => {
    expect(
      renderTirVectorDbResult(
        {
          action: 'snapshot-create',
          items: [],
          vector_db_id: 7001,
          waited: false,
          warnings: []
        },
        false
      )
    ).toBe('Snapshot  scheduled for vector database 7001.\n');
    expect(
      renderTirVectorDbResult(
        {
          action: 'start',
          changed: true,
          item: toDetailVectorDbItem({ ...DETAIL, status: '' }),
          vector_db_id: 7001,
          waited: false
        },
        false
      )
    ).toContain('Vector database 7001');
  });

  it('prints help for every group run without a command', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      for (const group of [
        [],
        ['plan'],
        ['snapshot'],
        ['metric'],
        ['credential']
      ]) {
        const harness = await createHarness();
        await harness.run(['tir', 'vector-db', ...group]);
        expect(write).toHaveBeenLastCalledWith(
          expect.stringContaining('Usage: e2ectl tir vector-db')
        );
      }
    } finally {
      write.mockRestore();
    }
  });
});
