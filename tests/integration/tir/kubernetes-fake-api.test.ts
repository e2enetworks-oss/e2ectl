import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

const PLANS = {
  CPU: [
    {
      cpu: '4',
      gpu: null,
      gpu_card_type: null,
      is_free: false,
      is_inventory_available: true,
      memory: '8GB',
      name: 'C3.8GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 4.7
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2699,
          sku_type: 'committed',
          unit_price: 3000
        }
      ],
      series: 'CPU',
      sku_id: 88
    }
  ],
  GPU: [
    {
      cpu: '8',
      gpu: '1',
      gpu_card_type: 'H100',
      is_free: false,
      is_inventory_available: true,
      memory: '120GB',
      name: 'GDC.H100',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 2301,
          sku_type: 'hourly',
          unit_price: 210
        }
      ],
      series: 'GPU',
      sku_id: 120
    }
  ]
};

const STORAGE = {
  STORAGE: [
    {
      cpu: null,
      gpu: null,
      is_free: false,
      is_inventory_available: true,
      memory: null,
      name: 'Ceph Block Storage',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 5001,
          sku_type: 'hourly',
          unit_price: 7
        }
      ],
      series: 'STORAGE',
      sku_id: 130
    }
  ]
};

const VPC = {
  available_ips: 200,
  cidr: '10.20.0.0/16',
  created_at: '2026-12-01T10:00:00Z',
  id: 55,
  location: 'Delhi',
  name: 'prod-vpc',
  status: 'Active',
  subnets: [{ id: 81, name: 'default' }]
};

const CONTROL_POOL = {
  autoscaling: null,
  committed_info: null,
  id: 411,
  labels: [],
  name: 'control-plane',
  ready_replicas: 3,
  replicas: 3,
  role: 'control_plane',
  sku_details: {
    plan: {
      currency: 'INR',
      sku_item_price_id: 1565,
      sku_type: 'hourly',
      unit_price: 4.7
    },
    specs: {
      cpu: 4,
      gpu: 0,
      memory: 8,
      name: 'C3.8GB',
      series: 'CPU',
      sku_id: 88
    }
  },
  status: 'ready',
  taints: []
};

const WORKER_POOL = {
  autoscaling: { max_replicas: 3, min_replicas: 3 },
  committed_info: null,
  id: 412,
  labels: [{ key: 'team', value: 'ml' }],
  name: 'workers',
  ready_replicas: 3,
  replicas: 3,
  role: 'worker',
  sku_details: {
    plan: {
      currency: 'INR',
      sku_item_price_id: 1565,
      sku_type: 'hourly',
      unit_price: 4.7
    },
    specs: {
      cpu: 4,
      gpu: 0,
      memory: 8,
      name: 'C3.8GB',
      series: 'CPU',
      sku_id: 88
    }
  },
  status: 'ready',
  taints: [{ effect: 'NoSchedule', key: 'gpu', value: 'true' }]
};

const CLUSTER = {
  addons: [],
  api_server_endpoint: 'https://203.0.113.10:6443',
  control_plane_replicas: 3,
  created_at: '2026-12-01T10:12:00Z',
  id: 103,
  name: 'prod',
  node_pools: [CONTROL_POOL, WORKER_POOL],
  nodes: [
    {
      hostname: 'cluster-103-np-412-abc12',
      id: 9001,
      ip: '10.20.0.15',
      k8s_ready: true,
      node_pool_id: 412,
      role: 'worker',
      state: 'ready'
    }
  ],
  ready_workers: 3,
  region: 'Delhi',
  status: 'ready',
  tenant_k8s_version: 'v1.31.4',
  tenant_k8s_version_id: 7,
  vpc: {
    cidr: '10.20.0.0/16',
    name: 'prod-vpc',
    subnet: { cidr: '10.20.0.0/24', name: 'default', subnet_id: 81 },
    vpc_id: 55
  },
  worker_replicas: 3
};

const KUBECONFIG_TEXT = [
  'apiVersion: v1',
  'clusters:',
  '- cluster:',
  '    server: https://203.0.113.10:6443',
  '  name: cluster-103',
  'contexts:',
  '- context:',
  '    cluster: cluster-103',
  '    user: cluster-103-admin',
  '  name: cluster-103',
  'current-context: cluster-103',
  'kind: Config',
  'preferences: {}',
  'users:',
  '- name: cluster-103-admin',
  '  user:',
  '    token: super-secret',
  ''
].join('\n');

const RESERVED_IPS = {
  available_reserved_ip: 2,
  reserved_ip_limit: 5,
  reserved_ips: [
    {
      created_at: '2026-12-01T10:00:00Z',
      id: 901,
      ip_address: '203.0.113.21',
      location: 'Delhi',
      service_id: null,
      service_name: '',
      service_type: '',
      status: 'Available'
    },
    {
      created_at: '2026-12-01T10:00:00Z',
      id: 902,
      ip_address: '203.0.113.22',
      location: 'Delhi',
      service_id: null,
      service_name: '',
      service_type: '',
      status: 'Available'
    }
  ]
};

function ok(data: unknown, status = 200): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data, errors: {}, message: 'OK' }, status };
}

function failed(status: number, errors: unknown): ReturnType<HttpRouteHandler> {
  return {
    body: { code: status, data: {}, errors, message: 'Bad Request' },
    status
  };
}

function clusterWith(
  overrides: Record<string, unknown>
): Record<string, unknown> {
  return { ...CLUSTER, ...overrides };
}

function sequence(...replies: Record<string, unknown>[]): HttpRouteHandler {
  const queue = [...replies];
  return () =>
    ok({
      ...CLUSTER,
      ...(queue.length > 1 ? queue.shift() : queue[0])
    });
}

interface Fixture {
  home: TempHome;
  run(
    args: string[],
    env?: Record<string, string>
  ): ReturnType<typeof runBuiltCli>;
  server: TestHttpServer;
}

async function start(
  routes: Record<string, HttpRouteHandler>
): Promise<Fixture> {
  const server = await startTestHttpServer({
    'GET /gpu/gpu_service/sku/': (request) =>
      ok(request.query.kind === 'storage' ? STORAGE : PLANS),
    'GET /gpu/reserved_ips/': () => ok(RESERVED_IPS),
    'GET /gpu/tenant_clusters/': () => ok([CLUSTER]),
    'GET /gpu/tenant_clusters/103/': () => ok(CLUSTER),
    'GET /gpu/tenant_clusters/103/kubeconfig/': () =>
      ok({
        cluster_name: 'cluster-103',
        kubeconfig: KUBECONFIG_TEXT,
        tenant_cluster_id: 103
      }),
    'GET /gpu/tenant_clusters/k8s_versions/': () =>
      ok([{ created_at: '2026-12-01T00:00:00Z', id: 7, version: 'v1.31.4' }]),
    'GET /gpu/vpc/55/': () => ok(VPC),
    ...routes
  });
  const home = await createTempHome();
  await home.writeConfig({
    default: 'work',
    profiles: {
      work: {
        api_key: 'work-key',
        auth_token: 'work-token',
        tir: { account_id: '1234', location: 'Delhi', project_id: '4242' }
      }
    }
  });
  return {
    home,
    run: (args, env = {}) =>
      runBuiltCli(args, {
        env: {
          E2ECTL_TEST_TIR_POLL_INTERVAL_MS: '1000',
          HOME: home.path,
          [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`,
          ...env
        }
      }),
    server
  };
}

async function stop(fixture: Fixture): Promise<void> {
  await fixture.server.close();
  await fixture.home.cleanup();
}

function writes(server: TestHttpServer): string[] {
  return server.requests
    .filter((request) => request.method !== 'GET')
    .map((request) => `${request.method} ${request.pathname}`);
}

describe('tir kubernetes against a fake TIR API', () => {
  it('lists versions and plans with the Kubernetes service and storage kind', async () => {
    const fixture = await start({});
    try {
      const versions = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'version',
        'list'
      ]);
      expect(versions.exitCode).toBe(0);
      expect(JSON.parse(versions.stdout)).toEqual({
        action: 'version-list',
        items: [{ id: 7, version: 'v1.31.4' }]
      });
      expect(fixture.server.requests[0]?.query).toMatchObject({
        kind: 'soft_isolation',
        location: 'Delhi',
        project_id: '4242'
      });

      const plans = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'plan',
        'list'
      ]);
      expect(plans.exitCode).toBe(0);
      const planQueries = fixture.server.requests
        .filter((request) => request.pathname === '/gpu/gpu_service/sku/')
        .map((request) => request.query);
      expect(planQueries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ service: 'kubernetes' }),
          expect.objectContaining({ kind: 'storage', service: 'kubernetes' })
        ])
      );
      expect(JSON.parse(plans.stdout)).toMatchObject({
        action: 'plan-list',
        storage: { plan_id: 5001, unit: 'GB-month' }
      });
    } finally {
      await stop(fixture);
    }
  });

  it('creates and waits: one JSON document, progress on stderr, subnet 81', async () => {
    const fixture = await start({
      'GET /gpu/tenant_clusters/103/': sequence(
        { status: 'cluster_provisioning' },
        { status: 'worker_joining', ready_workers: 0 },
        { status: 'worker_joined', ready_workers: 0 },
        { status: 'ready', ready_workers: 3 }
      ),
      'POST /gpu/tenant_clusters/': () =>
        ok(clusterWith({ status: 'queued' }), 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--control-plane-nodes',
        '3',
        '--node-pool-name',
        'workers',
        '--node-pool-plan-id',
        '1565',
        '--node-pool-nodes',
        '3',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ id: 103, status: 'ready' }],
        waited: true
      });
      expect(result.stderr).toContain('Cluster 103: cluster_provisioning');
      expect(result.stderr).toContain('Cluster 103: ready');
      const post = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(post?.query).toMatchObject({ kind: 'soft_isolation' });
      expect(JSON.parse(post?.body ?? '{}')).toMatchObject({
        control_plane_sku_id: 88,
        control_plane_sku_item_price_id: 1565,
        name: 'prod',
        subnet_id: 81,
        tenant_k8s_version_id: 7,
        vpc_id: 55,
        worker_pools: [
          expect.objectContaining({ name: 'workers', replicas: 3, sku_id: 88 })
        ]
      });
      expect(
        fixture.server.requests.some(
          (request) => request.pathname === '/gpu/vpc/55/'
        )
      ).toBe(true);
    } finally {
      await stop(fixture);
    }
  }, 15_000);

  it('fails a wait when the cluster fails, naming delete 103', async () => {
    const fixture = await start({
      'GET /gpu/tenant_clusters/103/': () =>
        ok(clusterWith({ status: 'failed' })),
      'POST /gpu/tenant_clusters/': () =>
        ok(clusterWith({ status: 'queued' }), 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--wait'
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('TIR_KUBERNETES_FAILED');
      expect(result.stderr).toContain('kubernetes delete 103');
    } finally {
      await stop(fixture);
    }
  });

  it('fails a wait when the cluster is ready but a pool failed', async () => {
    const failedPool = { ...WORKER_POOL, status: 'failed' };
    const fixture = await start({
      'GET /gpu/tenant_clusters/103/': () =>
        ok(
          clusterWith({
            node_pools: [CONTROL_POOL, failedPool],
            ready_workers: 0
          })
        ),
      'POST /gpu/tenant_clusters/': () =>
        ok(clusterWith({ status: 'queued' }), 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--wait'
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('Node pool 412');
      expect(result.stderr).toContain('kubernetes delete 103');
    } finally {
      await stop(fixture);
    }
  });

  it('prints the renamed kubeconfig and names a not-ready status', async () => {
    const fixture = await start({});
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'kubeconfig',
        'get',
        '103'
      ]);
      expect(result.exitCode).toBe(0);
      const body = JSON.parse(result.stdout) as {
        action: string;
        context: string;
        kubeconfig: string;
      };
      expect(body.action).toBe('kubeconfig-get');
      expect(body.context).toBe('tir-prod-103');
      expect(body.kubeconfig).toContain('tir-prod-103');
      expect(body.kubeconfig).toContain('token: super-secret');
    } finally {
      await stop(fixture);
    }

    const notReady = await start({
      'GET /gpu/tenant_clusters/103/': () =>
        ok(clusterWith({ status: 'cluster_provisioning' }))
    });
    try {
      const result = await notReady.run([
        '--json',
        'tir',
        'kubernetes',
        'kubeconfig',
        'get',
        '103'
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('cluster_provisioning');
    } finally {
      await stop(notReady);
    }
  });

  it('merges into a kubeconfig file 0600, is idempotent, and refuses a foreign entry', async () => {
    const fixture = await start({});
    try {
      const target = path.join(fixture.home.path, 'kube', 'config');
      const first = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ]);
      expect(first.exitCode).toBe(0);
      expect(JSON.parse(first.stdout)).toMatchObject({
        action: 'kubeconfig-update',
        current_context: 'tir-prod-103',
        entries: { cluster: 'added', context: 'added', user: 'added' }
      });
      expect((await stat(target)).mode & 0o777).toBe(0o600);

      const second = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ]);
      expect(
        (JSON.parse(second.stdout) as { entries: unknown }).entries
      ).toEqual({
        cluster: 'unchanged',
        context: 'unchanged',
        user: 'unchanged'
      });

      const content = await readFile(target, 'utf8');
      await writeFile(
        target,
        content.replace(
          'https://203.0.113.10:6443',
          'https://198.51.100.9:6443'
        )
      );
      const foreign = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ]);
      expect(foreign.exitCode).toBe(2);
      expect(foreign.stderr).toContain('CONFIRMATION_REQUIRED');
      expect(await readFile(target, 'utf8')).toContain(
        'https://198.51.100.9:6443'
      );
    } finally {
      await stop(fixture);
    }
  });

  it('creates a pool and waits for it to be ready', async () => {
    const newPool = {
      ...WORKER_POOL,
      id: 413,
      name: 'system',
      ready_replicas: 0,
      replicas: 1,
      status: 'queued'
    };
    const fixture = await start({
      'GET /gpu/tenant_clusters/103/': sequence(
        {},
        {
          status: 'worker_joining',
          node_pools: [
            CONTROL_POOL,
            WORKER_POOL,
            { ...newPool, status: 'joining' }
          ]
        },
        {
          status: 'ready',
          node_pools: [
            CONTROL_POOL,
            WORKER_POOL,
            { ...newPool, status: 'ready', ready_replicas: 1 }
          ]
        }
      ),
      'POST /gpu/tenant_clusters/103/node-pools/': () => ok(newPool, 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565',
        '--nodes',
        '1',
        '--wait'
      ]);
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'node-pool-create',
        cluster_id: 103,
        waited: true,
        items: [{ id: 413, status: 'ready' }]
      });
      expect(result.stderr).toContain('Node pool 413');
    } finally {
      await stop(fixture);
    }
  });

  it('resizes: asks on shrink, no-ops the same size, and sends autoscaling', async () => {
    const fixture = await start({
      'PUT /gpu/tenant_clusters/103/node-pools/412/autoscaling/': () => ok({})
    });
    try {
      const ask = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'resize',
        '103',
        '412',
        '--nodes',
        '2'
      ]);
      expect(ask.exitCode).toBe(2);
      expect(writes(fixture.server)).toEqual([]);

      const same = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'resize',
        '103',
        '412',
        '--nodes',
        '3'
      ]);
      expect(JSON.parse(same.stdout)).toMatchObject({ changed: false });
      expect(writes(fixture.server)).toEqual([]);

      const forced = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'resize',
        '103',
        '412',
        '--nodes',
        '2',
        '--force'
      ]);
      expect(forced.exitCode).toBe(0);
      const put = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(put?.body ?? '{}')).toEqual({
        max_replicas: 2,
        min_replicas: 2,
        triggers: []
      });
    } finally {
      await stop(fixture);
    }
  });

  it('converts a pool only with the trio and after confirmation', async () => {
    const fixture = await start({
      'PUT /gpu/tenant_clusters/103/node-pools/412/committed-plan/': () =>
        ok({})
    });
    try {
      const refused = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--post-commit-behavior',
        'hourly'
      ]);
      expect(refused.exitCode).toBe(2);
      expect(writes(fixture.server)).toEqual([]);

      const converted = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--post-commit-behavior',
        'hourly',
        '--force'
      ]);
      expect(converted.exitCode).toBe(0);
      expect(JSON.parse(converted.stdout)).toMatchObject({
        action: 'node-pool-update',
        change: 'convert',
        changed: true
      });
      const put = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(put?.body ?? '{}')).toEqual({
        next_sku_item_price_id: 1565,
        sku_item_price_id: 2699,
        updation_policy: 'convert_to_hourly_billing'
      });
    } finally {
      await stop(fixture);
    }
  });

  it('attaches and partially detaches reserved IPs, carrying done_ids', async () => {
    let detaches = 0;
    const fixture = await start({
      'DELETE /gpu/tenant_clusters/103/lb-ips/901/': () =>
        ok({ id: 901, ip_address: '203.0.113.21' }),
      'DELETE /gpu/tenant_clusters/103/lb-ips/902/': () => {
        detaches += 1;
        return failed(
          412,
          '203.0.113.22 is still in use by the service web in cluster 103.'
        );
      },
      'POST /gpu/tenant_clusters/103/lb-ips/': () =>
        ok(
          {
            lb_ips: [
              { id: 901, ip_address: '203.0.113.21' },
              { id: 902, ip_address: '203.0.113.22' }
            ]
          },
          201
        )
    });
    try {
      const attach = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'reserved-ip',
        'attach',
        '103',
        '--reserved-ip-id',
        '901',
        '--reserved-ip-id',
        '902'
      ]);
      expect(attach.exitCode).toBe(0);
      expect(JSON.parse(attach.stdout)).toMatchObject({
        action: 'reserved-ip-attach',
        done_ids: [901, 902],
        reserved_ip_ids: [901, 902]
      });
      const post = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(post?.body ?? '{}')).toEqual({
        reserved_ip_ids: [901, 902]
      });

      const detach = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'reserved-ip',
        'detach',
        '103',
        '--reserved-ip-id',
        '901',
        '--reserved-ip-id',
        '902',
        '--force'
      ]);
      expect(detach.exitCode).toBe(1);
      const error = JSON.parse(detach.stderr) as {
        error: { code: string; done_ids: number[] };
      };
      expect(error.error.done_ids).toEqual([901]);
      expect(error.error.code).toBe('TIR_KUBERNETES_IP_IN_USE');
      expect(detaches).toBe(1);
    } finally {
      await stop(fixture);
    }
  });

  it('deletes and waits until the cluster is gone', async () => {
    let reads = 0;
    const fixture = await start({
      'GET /gpu/tenant_clusters/103/': () => {
        reads += 1;
        return reads === 1
          ? ok(clusterWith({ status: 'deleting' }))
          : failed(404, 'Tenant cluster not found.');
      },
      'DELETE /gpu/tenant_clusters/103/': () =>
        ok({ id: 103, name: 'prod', status: 'deleting' })
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'delete',
        '103',
        '--force',
        '--wait'
      ]);
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'delete',
        cluster_id: 103,
        status: 'deleting',
        waited: true
      });
      expect(result.stderr).toContain('Cluster 103: deleted');
    } finally {
      await stop(fixture);
    }
  });

  it('maps 30d to 1mn and a node 404 to the node text', async () => {
    const fixture = await start({
      'GET /gpu/tenant_clusters/103/monitoring/': () =>
        ok({
          cluster_health: {
            nodes_state_count: { ready: 1 },
            ready_nodes: 1,
            total_nodes: 1
          },
          nodes: [
            {
              cpu_utilization: 12.5,
              hostname: 'cluster-103-np-412-abc12',
              role: 'worker',
              state: 'ready',
              total_gpu: 0,
              total_gpu_memory: 0
            }
          ]
        }),
      'GET /gpu/tenant_clusters/103/nodes/missing/monitoring/': () =>
        failed(404, 'Node does not belong to this tenant cluster.')
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'metric',
        'list',
        '103',
        '--interval',
        '30d'
      ]);
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'metric-list',
        interval: '30d',
        items: [{ hostname: 'cluster-103-np-412-abc12' }]
      });
      const monitor = fixture.server.requests.find(
        (request) => request.pathname === '/gpu/tenant_clusters/103/monitoring/'
      );
      expect(monitor?.query).toMatchObject({ interval: '1mn' });

      const node = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'metric',
        'list',
        '103',
        '--node-name',
        'missing'
      ]);
      expect(node.exitCode).toBe(1);
      expect(node.stderr).toContain('missing is not in cluster 103');
    } finally {
      await stop(fixture);
    }
  });

  it('sends a 403 through the TIR forbidden mapping', async () => {
    const fixture = await start({
      'GET /gpu/tenant_clusters/': () =>
        failed(
          403,
          "You don't have permission to access this service. Please verify your policy or project."
        )
    });
    try {
      const result = await fixture.run(['--json', 'tir', 'kubernetes', 'list']);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('TIR_FORBIDDEN');
      expect(result.stderr).toContain('project list');
    } finally {
      await stop(fixture);
    }
  });

  it('prints backend labels and resends them unchanged on a taint-only update', async () => {
    const fixture = await start({
      'PUT /gpu/tenant_clusters/103/node-pools/412/config/': () =>
        ok(WORKER_POOL)
    });
    try {
      const list = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'list',
        '103'
      ]);
      expect(list.exitCode).toBe(0);
      const body = JSON.parse(list.stdout) as {
        items: { labels: { key: string; value: string }[] }[];
      };
      expect(body.items[1]?.labels).toEqual([
        { key: 'node.e2enetworks.com/team', value: 'ml' }
      ]);

      const update = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'update',
        '103',
        '412',
        '--taint',
        'a=b:NoSchedule'
      ]);
      expect(update.exitCode).toBe(0);
      const put = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(put?.body ?? '{}')).toEqual({
        labels: [{ key: 'team', value: 'ml' }],
        taints: [{ effect: 'NoSchedule', key: 'a', value: 'b' }]
      });
    } finally {
      await stop(fixture);
    }
  });

  it('names the real project and location in a 404', async () => {
    const fixture = await start({
      'GET /gpu/tenant_clusters/999/': () =>
        failed(404, 'Tenant cluster not found.')
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'get',
        '999'
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(
        'Kubernetes cluster 999 was not found in project 4242 (Delhi).'
      );
    } finally {
      await stop(fixture);
    }
  });

  it('passes a hard-isolation 412 through as an API failure', async () => {
    const fixture = await start({
      'POST /gpu/tenant_clusters/103/node-pools/': () =>
        failed(
          412,
          'Node pools can only be managed on soft isolation clusters.'
        )
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565'
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('API_REQUEST_FAILED');
      expect(result.stderr).toContain('soft isolation');
    } finally {
      await stop(fixture);
    }
  });

  it('times out a cluster wait and a pool wait', async () => {
    const cluster = await start({
      'GET /gpu/tenant_clusters/103/': () =>
        ok(clusterWith({ status: 'cluster_provisioning' })),
      'POST /gpu/tenant_clusters/': () =>
        ok(clusterWith({ status: 'queued' }), 201)
    });
    try {
      const result = await cluster.run([
        '--json',
        'tir',
        'kubernetes',
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--wait',
        '--wait-timeout',
        '1s'
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('TIR_WAIT_TIMEOUT');
      expect(result.stderr).toContain('Kubernetes cluster 103');
      const error = JSON.parse(
        result.stderr.slice(result.stderr.indexOf('{'))
      ) as { error: { done_ids: number[] } };
      expect(error.error.done_ids).toEqual([103]);
    } finally {
      await stop(cluster);
    }

    const newPool = { ...WORKER_POOL, id: 413, status: 'queued' };
    let reads = 0;
    const pool = await start({
      'GET /gpu/tenant_clusters/103/': () => {
        reads += 1;
        return reads === 1
          ? ok(CLUSTER)
          : ok(
              clusterWith({
                node_pools: [CONTROL_POOL, WORKER_POOL, newPool]
              })
            );
      },
      'POST /gpu/tenant_clusters/103/node-pools/': () => ok(newPool, 201)
    });
    try {
      const result = await pool.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565',
        '--wait',
        '--wait-timeout',
        '1s'
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('TIR_WAIT_TIMEOUT');
      expect(result.stderr).toContain('Node pool 413');
      const error = JSON.parse(
        result.stderr.slice(result.stderr.indexOf('{'))
      ) as { error: { done_ids: number[] } };
      expect(error.error.done_ids).toEqual([413]);
    } finally {
      await stop(pool);
    }
  });

  it('deletes a node pool and waits until it is gone', async () => {
    let deleted = false;
    const fixture = await start({
      'DELETE /gpu/tenant_clusters/103/node-pools/412/': () => {
        deleted = true;
        return ok({});
      },
      'GET /gpu/tenant_clusters/103/': () =>
        ok(deleted ? clusterWith({ node_pools: [CONTROL_POOL] }) : CLUSTER)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'delete',
        '103',
        '412',
        '--force',
        '--wait'
      ]);
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'node-pool-delete',
        node_pool_id: 412,
        waited: true
      });
      expect(result.stderr).toContain('Node pool 412: deleted');
    } finally {
      await stop(fixture);
    }
  });

  it('sends a committed renewal change as a PUT', async () => {
    const committedPool = {
      ...WORKER_POOL,
      committed_info: {
        end_date: '2027-01-01T00:00:00Z',
        next_sku_item_price: { plan: { sku_item_price_id: 2699 } },
        updation_policy: 'auto_renew'
      },
      sku_details: {
        plan: {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2699,
          sku_type: 'committed',
          unit_price: 3000
        },
        specs: WORKER_POOL.sku_details.specs
      }
    };
    const fixture = await start({
      'GET /gpu/tenant_clusters/103/': () =>
        ok(clusterWith({ node_pools: [CONTROL_POOL, committedPool] })),
      'PUT /gpu/tenant_clusters/103/node-pools/412/committed-plan/': () =>
        ok({})
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'node-pool',
        'update',
        '103',
        '412',
        '--post-commit-behavior',
        'hourly'
      ]);
      expect(result.exitCode).toBe(0);
      const put = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(put?.body ?? '{}')).toEqual({
        next_sku_item_price_id: 1565,
        updation_policy: 'convert_to_hourly_billing'
      });
    } finally {
      await stop(fixture);
    }
  });

  it('keeps every context when several updates run at once', async () => {
    const fixture = await start({});
    try {
      const target = path.join(fixture.home.path, 'kube', 'config');
      const contexts = ['alpha', 'beta', 'gamma', 'delta'];

      await Promise.all(
        contexts.map(async (context) => {
          for (let attempt = 0; attempt < 60; attempt += 1) {
            const result = await fixture.run([
              '--json',
              'tir',
              'kubernetes',
              'kubeconfig',
              'update',
              '103',
              '--kubeconfig',
              target,
              '--context',
              context
            ]);
            if (result.exitCode === 0) {
              return;
            }
            if (!result.stderr.includes('KUBECONFIG_LOCKED')) {
              throw new Error(result.stderr);
            }
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          throw new Error(`could not update ${context}`);
        })
      );

      const text = await readFile(target, 'utf8');
      for (const context of contexts) {
        expect(text).toContain(`name: ${context}\n`);
        expect(text).toContain(`name: ${context}-admin`);
      }
    } finally {
      await stop(fixture);
    }
  });

  it('carries billing and the committed body for a forced committed create', async () => {
    const fixture = await start({
      'POST /gpu/tenant_clusters/': () =>
        ok(clusterWith({ status: 'queued' }), 201)
    });
    try {
      const refused = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--node-pool-billing-type',
        'committed',
        '--node-pool-committed-plan-id',
        '2699'
      ]);
      expect(refused.exitCode).toBe(2);
      expect(
        fixture.server.requests.some((request) => request.method === 'POST')
      ).toBe(false);

      const forced = await fixture.run([
        '--json',
        'tir',
        'kubernetes',
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--node-pool-billing-type',
        'committed',
        '--node-pool-committed-plan-id',
        '2699',
        '--force'
      ]);
      expect(forced.exitCode).toBe(0);
      expect(JSON.parse(forced.stdout)).toMatchObject({
        billing: {
          node_pool: {
            billing_type: 'committed',
            committed_plan_id: 2699,
            plan_id: 1565
          }
        }
      });
      const post = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      const body = JSON.parse(post?.body ?? '{}') as {
        worker_pools: Record<string, unknown>[];
      };
      expect(body.worker_pools[0]).toMatchObject({
        committed_instance_policy: 'auto_renew',
        next_sku_item_price_id: 2699,
        sku_item_price_id: 2699
      });
    } finally {
      await stop(fixture);
    }
  });
});
