import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

const DETAIL = {
  api_key: 'secret-api-key',
  created_at: '2026-12-08T09:00:00Z',
  custom_sku: null,
  dashboard_url: 'https://db-7001.example.test:6333/dashboard',
  disk_size: 30,
  endpoint_url: 'db-7001.example.test',
  id: 7001,
  location: 'Delhi',
  name: 'qdrant-search',
  private_cloud_id: null,
  private_cloud_name: null,
  read_only_api_key: 'secret-read-only-key',
  replicas: 3,
  sku_details: {
    plan: {
      currency: 'INR',
      sku_item_price_id: 4101,
      sku_type: 'hourly',
      unit_price: '12.50'
    },
    specs: {
      cpu: '8',
      gpu: '0',
      gpu_memory: '0',
      memory: '8',
      name: 'C3.8GB',
      series: 'CPU'
    }
  },
  status: 'Running',
  updated_at: '2026-12-08T09:04:11Z',
  vectordb_type: 'Qdrant'
};

const LIST_ROW = {
  created_at: '2026-12-08T09:00:00Z',
  custom_sku: null,
  dashboard_url: 'https://db-7001.example.test:6333/dashboard',
  disk_size: 30,
  id: 7001,
  name: 'qdrant-search',
  status: 'Running',
  updated_at: '2026-12-08T09:04:11Z',
  vectordb_type: 'Qdrant'
};

const PLAN = {
  CPU: [
    {
      cpu: '8',
      memory: '8',
      name: 'C3.8GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 4101,
          sku_type: 'hourly',
          unit_price: 12.5
        }
      ],
      series: 'CPU',
      sku_id: 1
    }
  ]
};

function envelope(data: unknown, status = 200, errors: unknown = {}) {
  return {
    body: { code: status, data, errors, message: 'OK' },
    status
  };
}

async function runWith(
  handlers: Record<string, HttpRouteHandler>,
  args: string[]
) {
  const server = await startTestHttpServer(handlers);
  const tempHome = await createTempHome();

  try {
    await tempHome.writeConfig({
      default: 'work',
      profiles: {
        work: {
          api_key: 'work-key',
          auth_token: 'work-token',
          tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
        }
      }
    });
    const result = await runBuiltCli(args, {
      env: {
        E2ECTL_TEST_TIR_POLL_INTERVAL_MS: '1000',
        HOME: tempHome.path,
        [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
      }
    });
    return { ...result, requests: server.requests };
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

const PLAN_ROUTE: HttpRouteHandler = () => envelope(PLAN);

describe('tir vector-db against a fake TIR API', () => {
  it('lists with the project context and no paging', async () => {
    const result = await runWith(
      {
        'GET /gpu/vector_db/': () => envelope([LIST_ROW])
      },
      ['--json', 'tir', 'vector-db', 'list']
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'list',
      items: [{ id: 7001, status: 'running' }]
    });
    expect(result.stdout).not.toContain('secret-api-key');
    expect(result.requests[0]?.pathname).toBe('/gpu/vector_db/');
    expect(result.requests[0]?.query).toMatchObject({
      active_iam: '1234',
      location: 'Delhi',
      project_id: '91011'
    });
    expect(result.requests[0]?.query).not.toHaveProperty('page_no');
    expect(result.requests[0]?.query).not.toHaveProperty('per_page');
  });

  it('keeps both keys out of a malformed detail reply', async () => {
    const result = await runWith(
      {
        // Not an API envelope: the transport rejects it with a preview.
        'GET /gpu/vector_db/7001/': () => ({
          body: {
            data: {
              api_key: 'secret-api-key',
              read_only_api_key: 'secret-read-key'
            }
          },
          status: 200
        })
      },
      ['--json', 'tir', 'vector-db', 'get', '7001']
    );

    expect(result.exitCode).not.toBe(0);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).not.toContain('secret-api-key');
    expect(output).not.toContain('secret-read-key');
    expect(output).toContain('INVALID_API_RESPONSE');
  }, 30_000);

  it('gets one database without its keys', async () => {
    const result = await runWith(
      { 'GET /gpu/vector_db/7001/': () => envelope(DETAIL) },
      ['--json', 'tir', 'vector-db', 'get', '7001']
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'get',
      item: { id: 7001, node_count: 3, plan: { plan_id: 4101 } }
    });
    expect(result.stdout).not.toContain('secret-api-key');
  });

  it('creates, absorbs one transient 412 and waits until running', async () => {
    let detailReads = 0;
    const result = await runWith(
      {
        'GET /gpu/gpu_service/sku/': PLAN_ROUTE,
        'GET /gpu/vector_db/7001/': () => {
          detailReads += 1;
          if (detailReads === 1) {
            return {
              body: {
                code: 412,
                data: {},
                errors: 'Error while fetching VectorDB details',
                message: 'Precondition Failed'
              },
              status: 412
            };
          }
          return envelope({
            ...DETAIL,
            status: detailReads === 2 ? 'Deploying' : 'Running'
          });
        },
        'POST /gpu/vector_db/': () =>
          envelope({ ...DETAIL, status: 'Creating' }, 201)
      },
      [
        '--json',
        'tir',
        'vector-db',
        'create',
        '--name',
        'qdrant-search',
        '--plan-id',
        '4101',
        '--wait'
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'create',
      items: [{ status: 'running' }],
      waited: true
    });
    const create = result.requests.find((request) => request.method === 'POST');
    expect(JSON.parse(create?.body ?? '{}')).toEqual({
      collections: {
        collection_name: 'default-collection',
        replication_factor: 3,
        shard_number: 1,
        sharding_method: 'auto',
        vectors: { distance: 'Cosine', size: 1 }
      },
      disk_size: 30,
      is_pvc_encrypted: false,
      name: 'qdrant-search',
      replicas: 3,
      sku_item_price_id: 4101,
      vectordb_type: 'Qdrant'
    });
  }, 30_000);

  it('refuses a committed plan id before any POST', async () => {
    const result = await runWith(
      {
        'GET /gpu/gpu_service/sku/': () =>
          envelope({
            CPU: [
              {
                cpu: '8',
                memory: '8',
                name: 'C3.8GB',
                plans: [
                  {
                    currency: 'INR',
                    sku_item_price_id: 4102,
                    sku_type: 'committed',
                    unit_price: 8000
                  }
                ],
                series: 'CPU',
                sku_id: 1
              }
            ]
          })
      },
      [
        '--json',
        'tir',
        'vector-db',
        'create',
        '--name',
        'qdrant-search',
        '--plan-id',
        '4102'
      ]
    );

    expect(result.exitCode).toBe(2);
    expect(result.requests.some((request) => request.method === 'POST')).toBe(
      false
    );
  });

  it('adds nodes and grows the disk', async () => {
    const updates: string[] = [];
    const result = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => envelope(DETAIL),
        'PUT /gpu/vector_db/7001/': (request) => {
          updates.push(request.body);
          return envelope({ ...DETAIL, replicas: 5 });
        },
        'PUT /gpu/vector_db/7001/pvcs/': (request) => {
          updates.push(request.body);
          return envelope({ ...DETAIL, disk_size: 100 });
        }
      },
      [
        '--json',
        'tir',
        'vector-db',
        'resize',
        '7001',
        '--nodes',
        '5',
        '--force'
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ node_count: 5 });
    expect(JSON.parse(updates[0] ?? '{}')).toEqual({ replicas: 5 });

    const disk = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => envelope(DETAIL),
        'PUT /gpu/vector_db/7001/pvcs/': () =>
          envelope({ ...DETAIL, disk_size: 100 })
      },
      ['--json', 'tir', 'vector-db', 'resize', '7001', '--disk', '100']
    );
    expect(disk.exitCode).toBe(0);
    expect(JSON.parse(disk.stdout)).toMatchObject({
      disk_size_gb: 100,
      warnings: [expect.stringContaining('from 30 to 100 GB')]
    });
  });

  it('starts, stops and deletes', async () => {
    const start = await runWith(
      {
        'GET /gpu/vector_db/7001/': () =>
          envelope({ ...DETAIL, status: 'Stopped' }),
        'PUT /gpu/vector_db/7001/actions/': () => envelope('started')
      },
      ['--json', 'tir', 'vector-db', 'start', '7001']
    );
    expect(start.exitCode).toBe(0);
    expect(
      start.requests.find(
        (request) => request.pathname === '/gpu/vector_db/7001/actions/'
      )?.query
    ).toMatchObject({ action: 'start' });

    const stop = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => envelope(DETAIL),
        'PUT /gpu/vector_db/7001/actions/': () => envelope('stopped')
      },
      ['--json', 'tir', 'vector-db', 'stop', '7001']
    );
    expect(stop.exitCode).toBe(0);
    expect(
      stop.requests.find(
        (request) => request.pathname === '/gpu/vector_db/7001/actions/'
      )?.query
    ).toMatchObject({ action: 'stop' });

    const remove = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => envelope(DETAIL),
        'DELETE /gpu/vector_db/7001/': () => envelope({})
      },
      ['--json', 'tir', 'vector-db', 'delete', '7001', '--force']
    );
    expect(remove.exitCode).toBe(0);
    expect(JSON.parse(remove.stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      vector_db_id: 7001,
      waited: false
    });
  });

  it('deletes when the detail GET answers 412, using the list row', async () => {
    const result = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => ({
          body: {
            code: 412,
            data: {},
            errors: "We couldn't complete your request right now.",
            message: 'Precondition Failed'
          },
          status: 412
        }),
        'GET /gpu/vector_db/': () => envelope([LIST_ROW]),
        'DELETE /gpu/vector_db/7001/': () => envelope({})
      },
      ['--json', 'tir', 'vector-db', 'delete', '7001', '--force']
    );

    expect(result.exitCode).toBe(0);
    expect(result.requests.some((request) => request.method === 'DELETE')).toBe(
      true
    );
  });

  it('takes and restores snapshots, polling the right reads', async () => {
    let listReads = 0;
    let detailReads = 0;
    const result = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => {
          detailReads += 1;
          return envelope({
            ...DETAIL,
            status: detailReads === 1 ? 'Running' : 'Running'
          });
        },
        'GET /gpu/vector_db/7001/snapshot/': () => {
          listReads += 1;
          return envelope([
            {
              id: 9001,
              restoring_status: false,
              snapshot_time: '2026-12-08T10:00:00Z',
              status: listReads === 1 ? 'Creating' : 'Created',
              vector_db_id: 7001
            }
          ]);
        },
        'GET /gpu/vector_db/7001/metrics/gauge/collections_total/': () =>
          envelope({ collections_total: '2' }),
        'POST /gpu/vector_db/7001/snapshot/': () =>
          envelope(
            { snapshot_id: 9001, snapshot_time: '2026-12-08T10:00:00Z' },
            201
          )
      },
      ['--json', 'tir', 'vector-db', 'snapshot', 'create', '7001', '--wait']
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      items: [{ id: 9001, status: 'created' }],
      waited: true
    });

    const restore = await runWith(
      {
        'GET /gpu/vector_db/7001/': () =>
          envelope({ ...DETAIL, status: 'Running' }),
        'GET /gpu/vector_db/7001/snapshot/': () =>
          envelope([
            {
              id: 9001,
              restoring_status: true,
              snapshot_time: '2026-12-08T10:00:00Z',
              status: 'Created',
              vector_db_id: 7001
            }
          ]),
        'PUT /gpu/vector_db/7001/snapshot/9001/restore/': () => envelope({})
      },
      [
        '--json',
        'tir',
        'vector-db',
        'snapshot',
        'restore',
        '7001',
        '9001',
        '--force'
      ]
    );
    expect(restore.exitCode).toBe(0);
    expect(JSON.parse(restore.stdout)).toMatchObject({
      action: 'snapshot-restore',
      snapshot_id: 9001
    });
  }, 30_000);

  it('reads the overview and one metric series', async () => {
    const list = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => envelope(DETAIL),
        'GET /gpu/vector_db/7001/metrics/gauge/all/': () =>
          envelope({
            cluster_peers_total: '3',
            collections_total: '2',
            collections_vector_total: '10'
          })
      },
      ['--json', 'tir', 'vector-db', 'metric', 'list', '7001']
    );
    expect(list.exitCode).toBe(0);
    expect(JSON.parse(list.stdout)).toMatchObject({
      items: [
        { name: 'cluster_peers', value: 3 },
        { name: 'collections', value: 2 },
        { name: 'vectors', value: 10 }
      ]
    });

    const series = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => envelope(DETAIL),
        'GET /gpu/vector_db/7001/metrics/rest_responses_total/': (request) =>
          envelope({
            time_series: ['09:00'],
            value_series: [2.5],
            interval: request.query.interval
          })
      },
      [
        '--json',
        'tir',
        'vector-db',
        'metric',
        'get',
        '7001',
        '--metric',
        'rest_requests',
        '--interval',
        '30d'
      ]
    );
    expect(series.exitCode).toBe(0);
    expect(JSON.parse(series.stdout)).toMatchObject({
      interval: '30d',
      items: [{ node: null, points: [{ time: null, value: 2.5 }] }],
      unit: 'count'
    });
    expect(
      series.requests.find((request) => request.pathname.includes('metrics'))
        ?.query
    ).toMatchObject({ interval: '1mn' });
  });

  it('prints credentials only through the credential command', async () => {
    const result = await runWith(
      { 'GET /gpu/vector_db/7001/': () => envelope(DETAIL) },
      ['--json', 'tir', 'vector-db', 'credential', 'get', '7001']
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'credential-get',
      item: {
        api_key: 'secret-api-key',
        read_only_api_key: 'secret-read-only-key'
      }
    });
  });

  it('maps a 404, an upstream 412, a 500 write and a 403', async () => {
    const notFound = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => ({
          body: {
            code: 404,
            data: {},
            errors: 'Invalid request! VectorDB Not Found',
            message: 'Bad Request'
          },
          status: 404
        })
      },
      ['--json', 'tir', 'vector-db', 'get', '7001']
    );
    expect(notFound.exitCode).toBe(1);
    expect(JSON.parse(notFound.stderr)).toMatchObject({
      error: { code: 'TIR_NOT_FOUND' }
    });

    const upstream = await runWith(
      {
        'GET /gpu/vector_db/7001/': () => ({
          body: {
            code: 412,
            data: {},
            errors: 'Error while fetching VectorDB details',
            message: 'Precondition Failed'
          },
          status: 412
        })
      },
      ['--json', 'tir', 'vector-db', 'get', '7001']
    );
    expect(upstream.exitCode).toBe(5);
    expect(JSON.parse(upstream.stderr)).toMatchObject({
      error: { code: 'API_REQUEST_FAILED' }
    });

    const uncertain = await runWith(
      {
        'GET /gpu/gpu_service/sku/': PLAN_ROUTE,
        'POST /gpu/vector_db/': () => ({
          body: {
            code: 500,
            data: {},
            errors: 'boom',
            message: 'Server error'
          },
          status: 500
        })
      },
      [
        '--json',
        'tir',
        'vector-db',
        'create',
        '--name',
        'qdrant-search',
        '--plan-id',
        '4101'
      ]
    );
    expect(uncertain.exitCode).toBe(1);
    expect(uncertain.stdout).toBe('');
    expect(JSON.parse(uncertain.stderr)).toMatchObject({
      error: { code: 'TIR_WRITE_UNCERTAIN' }
    });

    const forbidden = await runWith(
      {
        'GET /gpu/vector_db/': () => ({
          body: {
            code: 403,
            data: {},
            errors: "You don't have permission to access this service.",
            message: 'Forbidden'
          },
          status: 403
        })
      },
      ['--json', 'tir', 'vector-db', 'list']
    );
    expect(forbidden.exitCode).toBe(1);
    expect(JSON.parse(forbidden.stderr)).toMatchObject({
      error: { code: 'TIR_FORBIDDEN' }
    });
  });
});
