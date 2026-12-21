import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

const TC = '/gpu/distributed_jobs_v2/cluster/';

const CLUSTER = {
  committed_info: null,
  created_at: '2026-12-01T10:15:00Z',
  created_by: { email: 'owner@example.com', phone: '+91-9000000000' },
  id: 501,
  image_version: { id: 12, name: 'Ubuntu Slurm', version: 'slurm-24.05' },
  name: 'llm-train-a',
  no_of_nodes: 2,
  reserve_ip: [],
  sku_details: {
    plan: {
      currency: 'INR',
      sku_item_price_id: 9001,
      sku_type: 'hourly',
      unit_price: 1990.5
    },
    specs: {
      cpu: '208',
      gpu: '8',
      gpu_card_type: 'H100',
      name: 'GPU-8xH100',
      series: 'GPU',
      sku_id: 77
    }
  },
  ssh_keys: [{ label: 'laptop', pk: 301, ssh_key: 'ssh-ed25519 AAAAsecret' }],
  ssh_public_ip: '203.0.113.10',
  status: 'Running',
  workers: { ready: 2, total: 2 }
};

const SKU = {
  available_inventory_count: 4,
  gpu_card_type: 'H100',
  name: 'GPU-8xH100',
  plans: [
    {
      currency: 'INR',
      sku_item_price_id: 9001,
      sku_type: 'hourly',
      unit_price: 1990.5
    },
    {
      committed_days: 30,
      currency: 'INR',
      sku_item_price_id: 9002,
      sku_type: 'committed',
      unit_price: 1000000
    }
  ],
  series: 'GPU',
  sku_id: 77
};

function ok(data: unknown, code = 200) {
  return { body: { code, data, errors: {}, message: 'Success' }, status: code };
}

function refused(status: number, errors: unknown, message = 'Bad Request') {
  return { body: { code: status, data: {}, errors, message }, status };
}

function cluster(status: string, ready: number) {
  return ok({ ...CLUSTER, status, workers: { ready, total: 2 } });
}

// Pre-reads of create: plans, images, clusters, keys, groups, storage.
const CREATE_READS: Record<string, HttpRouteHandler> = {
  'GET /gpu/distributed_jobs/sfs/77/': () => ok({ id: 77, name: 'shared-a' }),
  'GET /gpu/distributed_jobs_v2/deployment_images/Slurm/': () =>
    ok([
      {
        image_id: 3,
        name: 'Ubuntu Slurm',
        versions: [{ image_version_id: 12, version: 'slurm-24.05' }]
      }
    ]),
  [`GET ${TC}`]: () => ok([]),
  [`GET ${TC}plans/`]: () => ok([SKU]),
  'GET /gpu/security_groups/': () =>
    ok([
      {
        created_at: '2026-11-01',
        description: null,
        id: 41,
        is_ssh_security_group: true,
        name: 'Default-SSH-Security-Group'
      }
    ]),
  'GET /gpu/ssh_keys/': () =>
    ok([
      {
        label: 'laptop',
        pk: 301,
        ssh_key: 'ssh-ed25519 AAAAsecret',
        timestamp: ''
      }
    ])
};

const CREATE_ARGS = [
  'tir',
  'training-cluster',
  'create',
  '--name',
  'llm-train-b',
  '--plan-id',
  '9001',
  '--nodes',
  '2',
  '--image-version-id',
  '12',
  '--ssh-key-id',
  '301',
  '--sfs-id',
  '77:/shared'
];

interface Fixture {
  env: Record<string, string>;
  server: TestHttpServer;
  tempHome: TempHome;
}

async function startFixture(
  handlers: Record<string, HttpRouteHandler>
): Promise<Fixture> {
  const server = await startTestHttpServer(handlers);
  const tempHome = await createTempHome();
  await tempHome.writeConfig({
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
    env: {
      HOME: tempHome.path,
      [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
    },
    server,
    tempHome
  };
}

async function withFixture(
  handlers: Record<string, HttpRouteHandler>,
  run: (fixture: Fixture) => Promise<void>
): Promise<void> {
  const fixture = await startFixture(handlers);
  try {
    await run(fixture);
  } finally {
    await fixture.server.close();
    await fixture.tempHome.cleanup();
  }
}

function puts(fixture: Fixture): unknown[] {
  return fixture.server.requests
    .filter((request) => request.method === 'PUT')
    .map((request) => JSON.parse(request.body) as unknown);
}

// The query of every request whose path ends like this.
function queries(fixture: Fixture, ending: string): Record<string, string>[] {
  return fixture.server.requests
    .filter((request) => request.pathname.endsWith(ending))
    .map((request) => request.query);
}

describe('tir training-cluster against a fake TIR API', () => {
  it('creates with --wait: one JSON document on stdout, progress on stderr', async () => {
    const reads = [
      () => cluster('Initializing Worker Nodes', 1),
      () => cluster('Running', 2)
    ];
    await withFixture(
      {
        ...CREATE_READS,
        [`GET ${TC}501/`]: () => (reads.shift() ?? reads[0]!)(),
        [`POST ${TC}`]: () => ok({ ...CLUSTER, status: 'Creating' }, 201)
      },
      async (fixture) => {
        const result = await runBuiltCli(['--json', ...CREATE_ARGS, '--wait'], {
          env: fixture.env
        });

        expect(result.exitCode).toBe(0);
        const document = JSON.parse(result.stdout) as Record<string, unknown>;
        expect(document).toMatchObject({
          action: 'create',
          items: [
            {
              id: 501,
              ssh: { commands: ['ssh root@203.0.113.10'] },
              status: 'running'
            }
          ],
          security_group_id: 41,
          waited: true,
          warnings: [
            "Using security group 41 (Default-SSH-Security-Group), the project's SSH group."
          ]
        });
        expect(result.stdout).not.toContain('owner@example.com');
        expect(result.stdout).not.toContain('AAAAsecret');
        expect(result.stderr).toContain(
          'Training cluster 501: Initializing Worker Nodes (1/2 workers ready)'
        );
        expect(result.stderr).toContain(
          'Training cluster 501: Running (2/2 workers ready)'
        );

        const post = fixture.server.requests.find((r) => r.method === 'POST');
        expect(JSON.parse(post?.body ?? '{}')).toMatchObject({
          no_of_nodes: 2,
          security_group_id: 41,
          sfs_mount_list: [{ id: 77, mount_path: '/shared', name: 'shared-a' }],
          sku_id: 77,
          sku_item_price_id: 9001
        });
      }
    );
  }, 60_000);

  it('create --wait past the budget exits 1 with TIR_WAIT_TIMEOUT and done_ids', async () => {
    await withFixture(
      {
        ...CREATE_READS,
        [`GET ${TC}501/`]: () => cluster('Creating', 0),
        [`POST ${TC}`]: () => ok({ ...CLUSTER, status: 'Creating' }, 201)
      },
      async (fixture) => {
        const result = await runBuiltCli(
          ['--json', ...CREATE_ARGS, '--wait', '--wait-timeout', '1s'],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toBe('');
        expect(result.stderr).toContain('Training cluster 501: Creating');
        expect(
          JSON.parse(result.stderr.slice(result.stderr.indexOf('{')))
        ).toMatchObject({
          error: {
            code: 'TIR_WAIT_TIMEOUT',
            done_ids: [501],
            message: 'Training cluster 501 still exists and is billed.'
          }
        });
      }
    );
  }, 30_000);

  it('create --wait on Failed names delete', async () => {
    await withFixture(
      {
        ...CREATE_READS,
        [`GET ${TC}501/`]: () => cluster('Failed', 0),
        [`POST ${TC}`]: () => ok({ ...CLUSTER, status: 'Creating' }, 201)
      },
      async (fixture) => {
        const result = await runBuiltCli([...CREATE_ARGS, '--wait'], {
          env: fixture.env
        });
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain('training-cluster delete 501');
      }
    );
  }, 30_000);

  it('rewrites a duplicate-name dict error without the model name', async () => {
    await withFixture(
      {
        ...CREATE_READS,
        [`POST ${TC}`]: () =>
          refused(400, {
            name: ['InternalModel with the same name already exists.']
          })
      },
      async (fixture) => {
        const result = await runBuiltCli(['--json', ...CREATE_ARGS], {
          env: fixture.env
        });
        expect(result.exitCode).toBe(1);
        expect(JSON.parse(result.stderr)).toMatchObject({
          error: { code: 'TIR_TRAINING_CLUSTER_NAME_TAKEN' }
        });
        expect(result.stderr).not.toContain('InternalModel');
      }
    );
  }, 30_000);

  it('a committed create without a terminal and without --force exits 2 before the POST', async () => {
    await withFixture(CREATE_READS, async (fixture) => {
      const result = await runBuiltCli(
        [
          ...CREATE_ARGS.filter((arg) => arg !== '--plan-id' && arg !== '9001'),
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '9002'
        ],
        { env: fixture.env }
      );
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain(
        'This charges for the full committed term now'
      );
      expect(fixture.server.requests.some((r) => r.method === 'POST')).toBe(
        false
      );
    });
  }, 30_000);

  it.each([
    [
      "Chart 'v1.0' is no longer supported at Delhi",
      'TIR_TRAINING_CLUSTER_RETIRED_VERSION'
    ],
    [
      "Chart 'v1.0' cannot render against operator CRD generation 'v1beta1' now installed at Delhi, so this cluster cannot be modified.",
      'TIR_TRAINING_CLUSTER_RETIRED_VERSION'
    ],
    [
      "No active Slurm configuration exists for location 'Delhi'.",
      'TIR_TRAINING_CLUSTER_UNAVAILABLE'
    ]
  ])(
    'hides the internal Slurm guard text in a 412',
    async (text, code) => {
      await withFixture(
        {
          [`GET ${TC}501/`]: () => cluster('Running', 2),
          [`PUT ${TC}501/`]: () => refused(412, text)
        },
        async (fixture) => {
          const result = await runBuiltCli(
            ['--json', 'tir', 'training-cluster', 'restart', '501', '--force'],
            { env: fixture.env }
          );
          expect(result.exitCode).toBe(1);
          expect(JSON.parse(result.stderr)).toMatchObject({ error: { code } });
          expect(`${result.stdout}${result.stderr}`).not.toMatch(
            /Chart|operator|SlurmLocationConfig|admin/
          );
        }
      );
    },
    30_000
  );

  it('terminates with --force, and needs --force without a terminal', async () => {
    const reads = [
      () => cluster('Running', 2),
      () => cluster('Terminating', 0)
    ];
    await withFixture(
      {
        [`GET ${TC}501/`]: () => (reads.shift() ?? reads[0]!)(),
        [`PUT ${TC}501/`]: () => ok('Cluster terminated successfully')
      },
      async (fixture) => {
        const refusedRun = await runBuiltCli(
          ['tir', 'training-cluster', 'terminate', '501'],
          { env: fixture.env }
        );
        expect(refusedRun.exitCode).toBe(2);
        expect(puts(fixture)).toEqual([]);

        reads.unshift(() => cluster('Running', 2));
        const result = await runBuiltCli(
          ['--json', 'tir', 'training-cluster', 'terminate', '501', '--force'],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
          action: 'terminate',
          changed: true,
          item: { status: 'terminating' }
        });
        expect(puts(fixture)).toEqual([{ action: 'terminate_cluster' }]);
      }
    );
  }, 30_000);

  it('deletes with --force', async () => {
    await withFixture(
      {
        [`DELETE ${TC}501/`]: () => ok('Cluster deleted successfully'),
        [`GET ${TC}501/`]: () => cluster('Terminated', 0)
      },
      async (fixture) => {
        const result = await runBuiltCli(
          ['--json', 'tir', 'training-cluster', 'delete', '501', '--force'],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
          action: 'delete',
          cancelled: false,
          message: 'Cluster deleted successfully',
          training_cluster_id: 501,
          waited: false
        });
      }
    );
  }, 30_000);

  it('scales up by the difference after reading free nodes nearby', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        [`GET ${TC}501/upgrade-plans/`]: () =>
          ok({ ...SKU, available_inventory_count: 2, optimal_rack: 'rack-7' }),
        [`PUT ${TC}501/`]: () => ok({ ...CLUSTER, no_of_nodes: 4 })
      },
      async (fixture) => {
        const result = await runBuiltCli(
          [
            '--json',
            'tir',
            'training-cluster',
            'scale',
            '501',
            '--nodes',
            '4',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(0);
        expect(puts(fixture)).toEqual([
          { action: 'scale_cluster', additional_nodes: 2 }
        ]);
        expect(result.stdout).not.toContain('rack-7');
      }
    );
  }, 30_000);

  it('creates on a private cluster with local storage, then scales it without a price', async () => {
    const onPrivate = {
      ...CLUSTER,
      private_cloud_id: 401,
      private_cloud_name: 'gpu-pool'
    };
    const planQueries: (string | undefined)[] = [];
    await withFixture(
      {
        ...CREATE_READS,
        [`GET ${TC}501/`]: () => ok(onPrivate),
        [`GET ${TC}501/upgrade-plans/`]: () =>
          ok({ ...SKU, available_inventory_count: 1, plans: [] }),
        [`GET ${TC}plans/`]: (request) => {
          planQueries.push(request.query.private_cloud_id);
          return ok([{ ...SKU, available_inventory_count: 1, plans: [] }]);
        },
        'GET /gpu/node-allocations/': () =>
          ok([
            {
              id: 401,
              is_local_pv_enabled: true,
              nodes_count: 2,
              parent_private_cluster_id: 31,
              private_cluster_name: 'gpu-pool'
            }
          ]),
        'GET /gpu/node-allocations/401/nodes-info/': () =>
          ok([
            {
              local_pv: [{ id: 91, is_local_pv_available: true, size: 7000 }],
              name: 'e2e_node_1001'
            }
          ]),
        [`POST ${TC}`]: () => ok({ ...onPrivate, status: 'Creating' }, 201),
        [`PUT ${TC}501/`]: () => ok({ ...onPrivate, no_of_nodes: 3 })
      },
      async (fixture) => {
        const created = await runBuiltCli(
          [
            '--json',
            'tir',
            'training-cluster',
            'create',
            '--name',
            'llm-train-b',
            '--private-cluster-id',
            '31',
            '--local-storage-id',
            '91',
            '--image-version-id',
            '12',
            '--ssh-key-id',
            '301',
            '--sfs-id',
            '77:/shared'
          ],
          { env: fixture.env }
        );
        expect(created.stderr).toBe('');
        expect(created.exitCode).toBe(0);
        expect(JSON.parse(created.stdout)).toMatchObject({
          billing: { billing_type: 'private-cluster' },
          items: [{ private_cluster_name: 'gpu-pool' }]
        });
        const post = fixture.server.requests.find((r) => r.method === 'POST');
        const body = JSON.parse(post?.body ?? '{}') as Record<string, unknown>;
        expect(body).toMatchObject({
          local_storage_ids: [91],
          no_of_nodes: 1,
          private_cloud_id: 401
        });
        expect(body).not.toHaveProperty('sku_id');
        expect(body).not.toHaveProperty('sku_item_price_id');
        expect(planQueries).toEqual(['401']);

        const scaled = await runBuiltCli(
          [
            '--json',
            'tir',
            'training-cluster',
            'scale',
            '501',
            '--nodes',
            '3',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(scaled.exitCode).toBe(0);
        expect(puts(fixture)).toEqual([
          { action: 'scale_cluster', additional_nodes: 1 }
        ]);
      }
    );
  }, 60_000);

  it('scales down by node name', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        [`GET ${TC}501/monitoring/`]: () =>
          ok({
            node_status: {
              nodes: [
                { node_name: 'e2e_node_1001', status: 'Ready' },
                { node_name: 'e2e_node_1002', status: 'Ready' }
              ]
            }
          }),
        [`PUT ${TC}501/`]: () => ok({ ...CLUSTER, no_of_nodes: 1 })
      },
      async (fixture) => {
        const result = await runBuiltCli(
          [
            'tir',
            'training-cluster',
            'scale',
            '501',
            '--nodes',
            '1',
            '--remove-node-name',
            'e2e_node_1002',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(0);
        expect(puts(fixture)).toEqual([
          {
            action: 'scale_down',
            node_alias_names: ['e2e_node_1002'],
            scale_down_nodes_count: 1
          }
        ]);
      }
    );
  }, 30_000);

  it('an HTML 500 on the resize PUT may have gone through: exit 1', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        [`GET ${TC}501/upgrade-plans/`]: () =>
          ok({ ...SKU, available_inventory_count: 2 }),
        [`PUT ${TC}501/`]: () => ({
          body: '<html><body>Server Error (500)</body></html>',
          headers: { 'Content-Type': 'text/html' },
          status: 500
        })
      },
      async (fixture) => {
        const result = await runBuiltCli(
          [
            '--json',
            'tir',
            'training-cluster',
            'scale',
            '501',
            '--nodes',
            '3',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(1);
        expect(JSON.parse(result.stderr)).toMatchObject({
          error: { code: 'TIR_WRITE_UNCERTAIN', exit_code: 1 }
        });
      }
    );
  }, 30_000);

  it('lists jobs with a CANCELLED job and a labelled platform check', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        [`GET ${TC}501/slurm-jobs/`]: () =>
          ok({
            job_graphs: { internal: true },
            job_status_count: { CANCELLED: 1, RUNNING: 0 },
            jobs: [{ job_id: 42, job_name: 'hc-7-1002', state: 'CANCELLED' }],
            total_count: 1
          })
      },
      async (fixture) => {
        const result = await runBuiltCli(
          ['--json', 'tir', 'training-cluster', 'job', 'list', '501'],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
          action: 'job-list',
          counts: { CANCELLED: 1, RUNNING: 0 },
          items: [
            { job_id: 42, platform_health_check: true, state: 'CANCELLED' }
          ],
          training_cluster_id: 501
        });
      }
    );
  }, 30_000);

  it('lists nodes with XID errors, and passes the reboot 409 through', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        [`GET ${TC}501/monitoring/`]: () =>
          ok({
            gpu_current_metrics: {
              nodes: {
                e2e_node_1002: {
                  gpus: {
                    'gpu-3': {
                      DCGM_FI_DEV_XID_ERRORS: {
                        error_code: 79,
                        error_msg: 'fell off the bus'
                      }
                    }
                  }
                }
              }
            },
            node_status: {
              nodes: [
                {
                  node_name: 'e2e_node_1002',
                  reboot_status: null,
                  state: 'IDLE',
                  status: 'Ready'
                }
              ]
            }
          }),
        [`POST ${TC}501/nodes/e2e_node_1002/reboot/`]: () =>
          refused(
            409,
            'The node is already rebooting. Try again once it is back.',
            'Conflict'
          )
      },
      async (fixture) => {
        const list = await runBuiltCli(
          ['--json', 'tir', 'training-cluster', 'node', 'list', '501'],
          { env: fixture.env }
        );
        expect(JSON.parse(list.stdout)).toMatchObject({
          items: [
            {
              state: 'IDLE',
              status: 'ready',
              xid_errors: [{ code: 79, gpu: 'gpu-3' }]
            }
          ]
        });

        const reboot = await runBuiltCli(
          [
            '--json',
            'tir',
            'training-cluster',
            'node',
            'reboot',
            '501',
            '--node-name',
            'e2e_node_1002',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(reboot.exitCode).toBe(1);
        expect(JSON.parse(reboot.stderr)).toMatchObject({
          error: {
            code: 'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE',
            message: expect.stringContaining('already rebooting')
          }
        });
      }
    );
  }, 30_000);

  it('attaches and detaches SFS; a failed second detach reports done_ids', async () => {
    let putCount = 0;
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        [`GET ${TC}501/dataset/`]: () => ok([]),
        [`GET ${TC}501/pfs/`]: () => ok([]),
        [`GET ${TC}501/sfs/`]: (request) =>
          ok(
            [
              {
                id: 77,
                is_mounted: true,
                mount_path: '/shared',
                name: 'shared-a'
              },
              { id: 78, is_mounted: true, mount_path: '/b', name: 'shared-b' },
              { id: 79, is_mounted: false, mount_path: null, name: 'shared-c' },
              { id: 80, is_mounted: true, mount_path: '/keep', name: 'keep' }
            ].filter(
              (row) =>
                request.query.search_filter !== 'mounted' || row.is_mounted
            )
          ),
        [`PUT ${TC}501/`]: () => {
          putCount += 1;
          return putCount === 3
            ? refused(400, 'Something went wrong while unmounting')
            : ok(CLUSTER);
        }
      },
      async (fixture) => {
        const attach = await runBuiltCli(
          [
            '--json',
            'tir',
            'training-cluster',
            'sfs',
            'attach',
            '501',
            '--sfs-id',
            '79:/c'
          ],
          { env: fixture.env }
        );
        expect(attach.exitCode).toBe(0);
        expect(JSON.parse(attach.stdout)).toEqual({
          action: 'sfs-attach',
          done_ids: [79],
          sfs_ids: [79],
          training_cluster_id: 501
        });

        const detach = await runBuiltCli(
          [
            '--json',
            'tir',
            'training-cluster',
            'sfs',
            'detach',
            '501',
            '--sfs-id',
            '77',
            '--sfs-id',
            '78',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(detach.exitCode).toBe(1);
        expect(detach.stdout).toBe('');
        expect(JSON.parse(detach.stderr)).toMatchObject({
          error: { done_ids: [77] }
        });
        expect(puts(fixture)).toEqual([
          {
            action: 'add_sfs',
            sfs_mount_list: [{ id: 79, mount_path: '/c', name: 'shared-c' }]
          },
          { action: 'remove_sfs', sfs_id: 77 },
          { action: 'remove_sfs', sfs_id: 78 }
        ]);
      }
    );
  }, 30_000);

  it('updates the image and converts to committed', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        [`GET ${TC}501/upgrade-plans/`]: () => ok(SKU),
        'GET /gpu/distributed_jobs_v2/deployment_images/Slurm/': () =>
          ok([
            {
              image_id: 3,
              name: 'Ubuntu Slurm',
              versions: [{ image_version_id: 14, version: 'next' }]
            }
          ]),
        [`PUT ${TC}501/`]: () => ok(CLUSTER)
      },
      async (fixture) => {
        const image = await runBuiltCli(
          [
            'tir',
            'training-cluster',
            'update',
            '501',
            '--image-version-id',
            '14',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(image.exitCode).toBe(0);
        const convert = await runBuiltCli(
          [
            'tir',
            'training-cluster',
            'update',
            '501',
            '--billing-type',
            'committed',
            '--committed-plan-id',
            '9002',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(convert.exitCode).toBe(0);
        expect(puts(fixture)).toEqual([
          { action: 'update_image', image_version_id: 14 },
          {
            action: 'convert_to_committed',
            committed_instance_policy: 'auto_renew',
            next_sku_item_price_id: 9002,
            sku_item_price_id: 9002
          }
        ]);
      }
    );
  }, 30_000);

  it('updates SSH keys by full replacement', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        'GET /gpu/ssh_keys/': () =>
          ok([
            {
              label: 'ci',
              pk: 302,
              ssh_key: 'ssh-ed25519 AAAAci',
              timestamp: ''
            }
          ]),
        [`PUT ${TC}501/`]: () => ok(CLUSTER)
      },
      async (fixture) => {
        const result = await runBuiltCli(
          [
            'tir',
            'training-cluster',
            'ssh-key',
            'attach',
            '501',
            '--ssh-key-id',
            '302'
          ],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(0);
        expect(puts(fixture)).toEqual([
          { action: 'update_ssh_keys', ssh_key_ids: [301, 302] }
        ]);
      }
    );
  }, 30_000);

  it('says so when no plans are offered', async () => {
    await withFixture(
      { [`GET ${TC}plans/`]: () => ok([]) },
      async (fixture) => {
        const result = await runBuiltCli(
          ['tir', 'training-cluster', 'plan', 'list'],
          {
            env: fixture.env
          }
        );
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe(
          'No training cluster plans are offered in Delhi right now.\n'
        );
      }
    );
  }, 30_000);

  it('maps 403, 404 "Bad Request" and a GET 503', async () => {
    await withFixture(
      {
        [`GET ${TC}`]: () =>
          refused(
            403,
            "You don't have permission to access this service. Please verify your policy or project.",
            'Forbidden'
          ),
        [`GET ${TC}502/`]: () =>
          refused(404, 'Invalid request, Cluster does not exist'),
        [`GET ${TC}503/`]: () => ({ body: 'Service Unavailable', status: 503 })
      },
      async (fixture) => {
        const forbidden = await runBuiltCli(
          ['--json', 'tir', 'training-cluster', 'list'],
          {
            env: fixture.env
          }
        );
        expect(forbidden.exitCode).toBe(1);
        expect(JSON.parse(forbidden.stderr)).toMatchObject({
          error: {
            code: 'TIR_FORBIDDEN',
            message:
              'Your TIR role or policy does not allow this in project 4242 (Delhi).'
          }
        });

        const missing = await runBuiltCli(
          ['--json', 'tir', 'training-cluster', 'get', '502'],
          {
            env: fixture.env
          }
        );
        expect(missing.exitCode).toBe(1);
        expect(JSON.parse(missing.stderr)).toMatchObject({
          error: {
            code: 'TIR_NOT_FOUND',
            message: 'Training cluster 502 is not in project 4242 (Delhi).'
          }
        });

        const down = await runBuiltCli(
          ['tir', 'training-cluster', 'get', '503'],
          {
            env: fixture.env
          }
        );
        expect(down.exitCode).toBe(5);
      }
    );
  }, 30_000);

  it('keeps a training cluster address with tir reserved-ip reserve', async () => {
    await withFixture(
      {
        [`PUT ${TC}501/`]: () =>
          ok({
            created_at: '2026-12-02T10:00:00Z',
            id: 9,
            ip_address: '203.0.113.10',
            location: 'Delhi',
            reserved_by: { email: 'owner@example.com' },
            service_id: 501,
            service_name: 'llm-train-a',
            service_type: 'distributed_jobs_v2',
            status: 'Unavailable'
          })
      },
      async (fixture) => {
        const withoutForce = await runBuiltCli(
          [
            '--json',
            'tir',
            'reserved-ip',
            'reserve',
            '--training-cluster-id',
            '501'
          ],
          { env: fixture.env }
        );
        expect(withoutForce.exitCode).toBe(2);
        expect(JSON.parse(withoutForce.stderr)).toMatchObject({
          error: { code: 'CONFIRMATION_REQUIRED' }
        });
        expect(puts(fixture)).toEqual([]);

        const result = await runBuiltCli(
          [
            '--json',
            'tir',
            'reserved-ip',
            'reserve',
            '--training-cluster-id',
            '501',
            '--force'
          ],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
          action: 'reserve',
          cancelled: false,
          item: { attached_to: { id: 501, type: 'training-cluster' }, id: 9 },
          training_cluster_id: 501
        });
        expect(result.stdout).not.toContain('owner@example.com');
        expect(puts(fixture)).toEqual([{ action: 'reserve_ip' }]);
      }
    );
  }, 30_000);

  it('adds a partition through update_slurm_config and shows the API refusal text', async () => {
    const detail = {
      ...CLUSTER,
      slurm_config: { extra_slurm_conf: 'PrologFlags=Alloc', partitions: [] },
      slurm_config_nodes: ['slinky-0', 'slinky-1']
    };
    const replies = [
      () => ok(detail),
      () =>
        refused(400, {
          partitions: [
            {
              max_time: [
                'Value for `MaxTime` contains characters that are not allowed in slurm.conf'
              ]
            }
          ]
        })
    ];
    await withFixture(
      {
        [`GET ${TC}501/`]: () => ok(detail),
        [`GET ${TC}501/slurm-partitions/`]: () =>
          ok({
            partitions: [{ nodes: 'slinky-[0-1]', partition_name: 'all' }]
          }),
        [`PUT ${TC}501/`]: () => (replies.shift() ?? replies[0]!)()
      },
      async (fixture) => {
        const args = [
          '--json',
          'tir',
          'training-cluster',
          'partition',
          'add',
          '501',
          '--name',
          'debug',
          '--node-name',
          'slinky-1'
        ];
        const added = await runBuiltCli(args, { env: fixture.env });
        expect(added.stderr).toBe('');
        expect(added.exitCode).toBe(0);
        expect(JSON.parse(added.stdout)).toMatchObject({
          action: 'partition-add',
          item: { default: false, name: 'debug', nodes: ['slinky-1'] }
        });
        expect(puts(fixture)).toEqual([
          {
            action: 'update_slurm_config',
            slurm_config: {
              controller_epilog_script: '',
              controller_prolog_script: '',
              default_partition: '',
              extra_slurm_conf: 'PrologFlags=Alloc',
              partitions: [
                {
                  default_time: '',
                  enabled: true,
                  extra_config: '',
                  max_time: 'UNLIMITED',
                  name: 'debug',
                  nodes: ['slinky-1'],
                  state: 'UP'
                }
              ],
              worker_epilog_script: '',
              worker_prolog_script: ''
            }
          }
        ]);

        const refusedRun = await runBuiltCli(
          [...args.slice(0, -4), '--name', 'long', '--node-name', 'ALL'],
          { env: fixture.env }
        );
        expect(refusedRun.exitCode).toBe(1);
        expect(refusedRun.stderr).toContain(
          'contains characters that are not allowed in slurm.conf'
        );
      }
    );
  }, 30_000);

  it('prints a pod log by its short name', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => ok(CLUSTER),
        [`GET ${TC}501/pods/`]: () =>
          ok({ pods: [{ alias: 'slurm-login', name: 'tc-501-login-0' }] }),
        [`GET ${TC}501/pods/tc-501-login-0/logs/`]: () =>
          ok(['sshd started', 'ready'])
      },
      async (fixture) => {
        const result = await runBuiltCli(
          ['tir', 'training-cluster', 'log', 'list', '501'],
          { env: fixture.env }
        );
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe(
          '==> slurm-login <==\nsshd started\nready\n'
        );
      }
    );
  }, 30_000);

  it('filters a pod log by lines or seconds', async () => {
    await withFixture(
      {
        [`GET ${TC}501/`]: () => ok(CLUSTER),
        [`GET ${TC}501/pods/`]: () =>
          ok({ pods: [{ alias: 'slurm-login', name: 'tc-501-login-0' }] }),
        [`GET ${TC}501/pods/tc-501-login-0/logs/`]: () => ok(['ready'])
      },
      async (fixture) => {
        const args = ['tir', 'training-cluster', 'log', 'list', '501'];
        for (const flags of [
          [],
          ['--lines', '20'],
          ['--lines', 'all'],
          ['--seconds', '60']
        ]) {
          const result = await runBuiltCli([...args, ...flags], {
            env: fixture.env
          });
          expect(result.exitCode).toBe(0);
        }
        expect(
          queries(fixture, '/logs/').map(({ last_n_lines, last_n_seconds }) => [
            last_n_lines,
            last_n_seconds
          ])
        ).toEqual([
          ['1000', undefined],
          ['20', undefined],
          [undefined, undefined],
          [undefined, '60']
        ]);
      }
    );
  }, 30_000);

  it('reads the metrics of one interval, and refuses other intervals', async () => {
    const graph = { time_series: ['05:30PM'], value_series: ['85.00'] };
    await withFixture(
      {
        [`GET ${TC}501/`]: () => ok(CLUSTER),
        [`GET ${TC}501/gpu-metrics/graph/`]: () =>
          ok({ e2e_node_1001: { DCGM_FI_DEV_GPU_UTIL: graph } }),
        [`GET ${TC}501/monitoring/`]: () =>
          ok({
            gpu_current_metrics: {
              avg_metrics: { DCGM_FI_DEV_GPU_UTIL: '85.00' },
              nodes: {
                e2e_node_1001: {
                  gpus: { 'gpu-0': { DCGM_FI_DEV_GPU_UTIL: '85.00' } },
                  per_gpu_memory: 80
                }
              }
            },
            node_status: { nodes: [], nodes_status_count: { IDLE: 1 } },
            slurm_jobs: { job_status_count: { RUNNING: 0 }, jobs: [] }
          })
      },
      async (fixture) => {
        const metric = ['--json', 'tir', 'training-cluster', 'metric'];
        const get = [...metric, 'get', '501', '--metric', 'gpu_utilization'];
        const series = await runBuiltCli([...get, '--interval', '1h'], {
          env: fixture.env
        });
        expect(series.exitCode).toBe(0);
        expect(JSON.parse(series.stdout)).toMatchObject({
          action: 'metric-get',
          items: [{ node: 'e2e_node_1001', points: [{ value: 85 }] }],
          unit: '%'
        });
        expect(queries(fixture, '/graph/')).toMatchObject([{ interval: '1h' }]);

        const list = await runBuiltCli([...metric, 'list', '501'], {
          env: fixture.env
        });
        expect(list.exitCode).toBe(0);
        expect(list.stdout).not.toContain('DCGM');
        expect(queries(fixture, '/monitoring/')).toMatchObject([
          {
            interval: '5m',
            sections: 'gpu_current_metrics,node_status,slurm_jobs'
          }
        ]);

        const refused = await runBuiltCli([...get, '--interval', '7d'], {
          env: fixture.env
        });
        expect(refused.exitCode).toBe(2);
        expect(refused.stderr).toContain('5m, 15m, 1h, 6h, 1d');

        // The console has no range for these figures.
        const ranged = await runBuiltCli(
          [...metric, 'list', '501', '--interval', '1h'],
          { env: fixture.env }
        );
        expect(ranged.exitCode).toBe(2);
      }
    );
  }, 30_000);

  it('turns login users on, then adds and deletes a user', async () => {
    const server = '/gpu/persistent_login/9/';
    const on = {
      ...CLUSTER,
      ldap_details: { id: 9, mount_path: '/shared', volume_name: 'shared-a' },
      persistent_login_enabled: true
    };
    const user = {
      clusters: [],
      id: 21,
      login_name: 'asha',
      ssh_keys: [
        { id: 301, label: 'laptop', ssh_key: 'ssh-ed25519 AAAAsecret' }
      ]
    };
    let current: object = CLUSTER;
    await withFixture(
      {
        'GET /gpu/persistent_login/': () => ok([{ id: 9, status: 'Enabled' }]),
        [`GET ${TC}501/`]: () => ok(current),
        [`GET ${TC}501/sfs/`]: () =>
          ok([{ id: 77, is_mounted: true, name: 'shared-a' }]),
        'GET /gpu/ssh_keys/': CREATE_READS['GET /gpu/ssh_keys/']!,
        [`GET ${server}identity/`]: () => ok([user]),
        'POST /gpu/persistent_login/cluster/501/': () => {
          current = on;
          return ok({ status: 'In Progress' });
        },
        [`POST ${server}identity/`]: () => ok(user),
        [`DELETE ${server}identity/`]: () => ok({ deleted: [] })
      },
      async (fixture) => {
        const login = async (...args: string[]) => {
          const result = await runBuiltCli(
            ['--json', 'tir', 'training-cluster', 'login', ...args],
            { env: fixture.env }
          );
          expect(result.exitCode).toBe(0);
          expect(result.stdout).not.toMatch(/ldap|AAAA/);
          return JSON.parse(result.stdout) as unknown;
        };
        expect(
          await login('enable', '501', '--sfs-id', '77', '--wait', '--force')
        ).toMatchObject({ changed: true, item: { status: 'enabled' } });
        expect(
          // prettier-ignore
          await login('user', 'create', '501', '--name', 'asha', '--ssh-key-id', '301')
        ).toMatchObject({ items: [{ id: 21, name: 'asha' }] });
        await login('user', 'delete', '501', '--user-id', '21', '--force');

        expect(
          fixture.server.requests
            .filter((request) => request.method !== 'GET')
            .map((request) => JSON.parse(request.body) as unknown)
        ).toEqual([
          { sfs_id: 77 },
          {
            allow_ssh: true,
            identity_group_ids: [],
            login_name: 'asha',
            ssh_keys: [301]
          },
          { identity_ids: [21] }
        ]);
      }
    );
  }, 30_000);

  it('detaches an old VPC IP, moves to a VPC and attaches an alert rule', async () => {
    const ip = {
      connection_status: 'Connected',
      created_at: '2026-12-01',
      egress_ip: '10.20.0.9',
      id: 812,
      ip_address: '10.20.0.8',
      location: 'Delhi',
      service_id: 501,
      service_name: 'llm-train-a',
      service_type: 'distributed_jobs_v2',
      status: 'Unavailable',
      vpc_details: { name: 'office-vpc' }
    };
    const rule = {
      alert: {
        id: 71,
        metric_type: 'CPU Utilization',
        metric_type_unit: '%',
        name: 'cpu-high',
        operator: 'Greater Than',
        severity: 'Warning',
        threshold_value: 90
      },
      id: 9,
      monitoring_rule_id: 'rule-not-printed'
    };
    let ips: object[] = [ip];
    let vpc: object | null = null;
    let rules: object[] = [];
    await withFixture(
      {
        [`GET ${TC}501/`]: () => ok(CLUSTER),
        [`GET ${TC}501/vpc-ips/`]: () => ok(ips),
        [`GET ${TC}501/alerts/`]: () => ok(rules),
        'GET /gpu/vpc/22/': () =>
          ok({
            cidr: '10.0.2.0/24',
            id: 22,
            name: 'data-vpc',
            status: 'Active',
            subnets: [{ id: 32 }]
          }),
        [`GET ${TC}501/tir-vpc/`]: () => ok(vpc),
        [`PUT ${TC}501/tir-vpc/`]: () => {
          vpc = {
            login_ip_address: '10.0.2.250',
            status: 'Attached',
            subnet_cidr: '10.0.2.0/24',
            vpc_id: 22,
            vpc_name: 'data-vpc'
          };
          return ok(vpc);
        },
        [`DELETE ${TC}501/tir-vpc/`]: () => ok({}),
        [`PUT ${TC}501/`]: () => {
          ips = [];
          return ok('VPC IP action scheduled successfully.');
        },
        [`POST ${TC}501/alerts/`]: () => {
          rules = [rule];
          return ok(rule);
        },
        [`DELETE ${TC}501/alerts/9/`]: () => ok({})
      },
      async (fixture) => {
        const run = async (...args: string[]) => {
          const result = await runBuiltCli(
            ['--json', 'tir', 'training-cluster', ...args],
            { env: fixture.env }
          );
          expect(result.exitCode).toBe(0);
          expect(result.stdout).not.toContain('rule-not-printed');
          return JSON.parse(result.stdout) as unknown;
        };
        expect(await run('vpc-ip', 'list', '501')).toMatchObject({
          items: [{ id: 812, vpc_name: 'office-vpc' }]
        });
        await run('vpc-ip', 'detach', '501', '--vpc-ip-id', '812', '--force');

        expect(
          await run('vpc', 'attach', '501', '--vpc-id', '22', '--force')
        ).toMatchObject({ done_ids: [22], private_ip: '10.0.2.250' });
        expect(await run('vpc', 'get', '501')).toMatchObject({
          item: { id: 22, status: 'attached' }
        });
        await run('vpc', 'detach', '501', '--vpc-id', '22', '--force');

        await run('alert', 'attach', '501', '--alert-id', '71');
        expect(await run('alert', 'list', '501')).toMatchObject({
          items: [{ id: 71, operator: '>' }]
        });
        await run('alert', 'detach', '501', '--alert-id', '71', '--force');

        expect(
          fixture.server.requests
            .filter((request) => request.method !== 'GET')
            .map((request) => `${request.method} ${request.body}`.trim())
        ).toEqual([
          'PUT {"action":"detach_vpc_ip","private_vpc_ip_id":812}',
          'PUT {"vpc_id":22,"subnet_id":32}',
          'DELETE',
          'POST {"alert_id":71}',
          'DELETE'
        ]);
      }
    );
  }, 30_000);

  it('starts health checks, shows the results and a schedule', async () => {
    const checks = `${TC}501/health-checks/`;
    const run = {
      created_at: '2026-12-11T10:00:00+05:30',
      id: 7,
      node_count: 2,
      nodes: ['e2e_node_1001', 'e2e_node_1002'].map((alias, index) => ({
        alias,
        job_id: 40 + index,
        results: [
          {
            display_name: 'NVLink peer-to-peer',
            finished_at: null,
            output: { error_code: null, message: 'All links at full speed' },
            started_at: null,
            status: 'completed',
            test_key: 'nvlink_p2p'
          }
        ],
        slurm_node_name: `slinky-${index}`,
        status: 'completed'
      })),
      status: 'completed',
      test_keys: ['nvlink_p2p'],
      trigger: 'manual'
    };
    const paged = (data: unknown, extra = {}) => ({
      body: {
        active_runs: [],
        code: 200,
        data,
        errors: {},
        message: 'Success',
        total_count: 2,
        total_page_number: 1,
        ...extra
      },
      status: 200
    });
    await withFixture(
      {
        [`GET ${TC}501/`]: () => cluster('Running', 2),
        [`GET ${checks}7/`]: () => paged(run),
        [`GET ${checks}nodes/`]: () =>
          paged(
            run.nodes.map(({ alias }) => ({
              alias,
              job_id: null,
              last_run: null,
              slurm_node_name: null,
              status: null
            }))
          ),
        [`GET ${TC}501/monitoring/`]: () =>
          ok({
            node_status: {
              nodes: run.nodes.map(({ alias, slurm_node_name: slurmName }) => ({
                node_name: alias,
                slurm_node_name: slurmName
              }))
            }
          }),
        [`GET ${checks}schedule/`]: () =>
          refused(404, 'This cluster has no health check schedule'),
        'GET /gpu/node-history/checks/': () =>
          ok([
            {
              description: 'Link speed between the GPUs of a node.',
              display_name: 'NVLink peer-to-peer',
              is_internal: false,
              parameter_schema: {},
              scope: 'single_node',
              test_key: 'nvlink_p2p'
            }
          ]),
        [`POST ${checks}`]: () => ok({ id: 7, status: 'pending' })
      },
      async (fixture) => {
        const command = ['tir', 'training-cluster', 'health-check'];
        const start = [
          ...command,
          'run',
          'start',
          '501',
          '--node-name',
          'slinky-[0-1]',
          '--check',
          'nvlink_p2p',
          '--wait'
        ];
        const asked = await runBuiltCli(start, { env: fixture.env });
        expect(asked.exitCode).toBe(2);
        expect(asked.stderr).toContain('--force');

        const result = await runBuiltCli(['--json', ...start, '--force'], {
          env: fixture.env
        });
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
          action: 'health-check-run-start',
          item: { checks_finished: 2, id: 7, status: 'passed' },
          waited: true
        });
        const posts = fixture.server.requests.filter(
          (request) => request.method === 'POST'
        );
        expect(posts.map((post) => JSON.parse(post.body) as unknown)).toEqual([
          {
            node_names: ['e2e_node_1001', 'e2e_node_1002'],
            test_keys: ['nvlink_p2p']
          }
        ]);

        const schedule = await runBuiltCli(
          [...command, 'schedule', 'get', '501'],
          { env: fixture.env }
        );
        expect(schedule.exitCode).toBe(0);
        expect(schedule.stdout).toContain('Not scheduled');
      }
    );
  }, 60_000);
});
