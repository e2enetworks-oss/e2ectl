import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type RecordedHttpRequest,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// Made-up Auto Scaling Group 501 in Delhi, project 91011.
const GROUPS = '/gpu/notebooks/autoscale-groups/';

const SCHEDULE = {
  cron_expression: '0 9 * * 1-5',
  duration_seconds: 28800,
  enabled: true,
  id: 91,
  name: 'Schedule 1',
  target_max_replicas: 6,
  target_min_replicas: 3,
  timezone_name: 'UTC'
};

function group(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    active_node_count: 2,
    backup_snapshot_id: 8801,
    base_max_replicas: 5,
    base_min_replicas: 2,
    created_by: 77,
    desired_replicas: 2,
    health_check_type: 'vm_status',
    id: 501,
    max_replicas: 5,
    min_replicas: 2,
    name: 'web-pool',
    namespace: 'p-91011-internal',
    policy_type: 'elastic_cpu',
    pricing: { currency: 'INR', hourly_per_vm: 12.7, monthly_per_vm: 9271 },
    ready_count: 2,
    scale_mode: 'elastic',
    scheduled_policies: [],
    sku_item_price_id: 1565,
    ssh_key_ids: [701],
    status: 'Running',
    vmpool_name: 'web-pool-7f3a9c',
    vpc_id: null,
    ...overrides
  };
}

const PLANS = {
  CPU: [
    {
      cpu: '4',
      gpu: null,
      is_inventory_available: true,
      memory: '8 GB',
      name: 'C3.4',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 12.5
        }
      ],
      series: 'CPU'
    }
  ]
};
const SSH_KEYS = [
  {
    label: 'laptop',
    pk: 701,
    ssh_key: 'ssh-ed25519 AAAAexample701 laptop',
    timestamp: '2026-11-01T10:00:00Z'
  },
  {
    label: 'ci',
    pk: 702,
    ssh_key: 'ssh-ed25519 AAAAexample702 ci',
    timestamp: '2026-11-01T10:00:00Z'
  }
];
const SECURITY_GROUPS = [
  {
    created_at: '2026-11-01T10:00:00Z',
    description: null,
    id: 3301,
    is_ssh_port_enabled: true,
    is_ssh_security_group: true,
    name: 'ssh'
  }
];
const VPC = {
  available_ips: 200,
  cidr: '192.168.0.0/23',
  id: 12,
  name: 'backend',
  status: 'Active',
  subnets: [{ id: 121 }]
};

function ok(data: unknown, status = 200): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data, errors: {}, message: 'OK' }, status };
}

function failed(
  status: number,
  errors: unknown,
  message = 'Bad Request'
): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data: {}, errors, message }, status };
}

interface Fixture {
  run(args: string[]): ReturnType<typeof runBuiltCli>;
  server: TestHttpServer;
  stop(): Promise<void>;
}

async function start(
  routes: Record<string, HttpRouteHandler>
): Promise<Fixture> {
  const server = await startTestHttpServer({
    'GET /gpu/gpu_service/sku/': () => ok(PLANS),
    'GET /gpu/security_groups/': () => ok(SECURITY_GROUPS),
    'GET /gpu/ssh_keys/': () => ok(SSH_KEYS),
    'GET /gpu/vpc/12/': () => ok(VPC),
    [`GET ${GROUPS}501/`]: () => ok(group()),
    ...routes
  });
  const home: TempHome = await createTempHome();
  await home.writeConfig({
    default: 'work',
    profiles: {
      work: {
        api_key: 'work-key',
        auth_token: 'work-token',
        tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
      }
    }
  });
  return {
    run: (args) =>
      runBuiltCli(args, {
        env: {
          E2ECTL_TEST_TIR_POLL_INTERVAL_MS: '1000',
          HOME: home.path,
          [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
        }
      }),
    server,
    stop: async () => {
      await server.close();
      await home.cleanup();
    }
  };
}

function writes(server: TestHttpServer): RecordedHttpRequest[] {
  return server.requests.filter((request) => request.method !== 'GET');
}

function json(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

describe('tir autoscale-group against a fake TIR API', () => {
  it('creates from a VM, waits, reads and deletes it', async () => {
    let reads = 0;
    let deleted = false;
    const fixture = await start({
      [`GET ${GROUPS}501/`]: () => {
        if (deleted) {
          return failed(404, 'Autoscale Group not found');
        }
        reads += 1;
        return ok(
          reads === 1
            ? group({
                backup_snapshot_id: null,
                stage: 'snapshotting_source_vm',
                stage_message: 'Creating image from source VM',
                stage_percent: 5,
                status: 'Creating'
              })
            : group({
                replicas: [
                  {
                    name: 'web-pool-7f3a9c-0',
                    public_ip: '203.0.113.10',
                    ready: true,
                    status: 'healthy'
                  }
                ]
              })
        );
      },
      [`DELETE ${GROUPS}501/`]: () => {
        deleted = true;
        return ok({ deleted: true, id: 501 });
      },
      [`GET ${GROUPS}501/group-metrics/`]: () =>
        ok({
          cpu_utilization: [[1765184400, 40]],
          current_cpu_percent: 40,
          instance_count: [[1765184400, 2]]
        }),
      [`GET ${GROUPS}501/nodes/`]: () =>
        ok([{ name: 'web-pool-7f3a9c-0', ready: true, status: 'healthy' }]),
      [`POST ${GROUPS}from-vm/`]: () =>
        ok(group({ backup_snapshot_id: null, status: 'Creating' }), 201)
    });
    try {
      const plans = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'plan',
        'list'
      ]);
      expect(plans.exitCode).toBe(0);
      expect(json(plans.stdout)).toMatchObject({
        action: 'plan-list',
        items: [{ name: 'C3.4' }]
      });

      const created = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'create',
        '--vm-id',
        '4102',
        '--name',
        'web-pool',
        '--plan-id',
        '1565',
        '--disk',
        '50',
        '--min-replicas',
        '2',
        '--max-replicas',
        '5',
        '--metric',
        'cpu',
        '--threshold',
        '60',
        '--ssh-key-id',
        '701',
        '--wait'
      ]);
      expect(created.exitCode).toBe(0);
      const document = json(created.stdout);
      expect(document).toMatchObject({
        action: 'create',
        items: [
          {
            id: 501,
            image: { snapshot_id: 8801 },
            pool_name: 'web-pool-7f3a9c',
            status: 'running'
          }
        ],
        waited: true
      });
      expect(JSON.stringify(document)).not.toMatch(/namespace|created_by/);
      expect(created.stderr).toContain(
        'Auto Scaling Group 501: Creating image from source VM · 5%'
      );
      expect(created.stderr).toContain(
        'Auto Scaling Group 501: source snapshot 8801'
      );
      const post = fixture.server.requests.find(
        (request) => request.pathname === `${GROUPS}from-vm/`
      );
      expect(JSON.parse(post?.body ?? '{}')).toMatchObject({
        desired_replicas: 2,
        disk_size_gb: 50,
        security_group_id: 3301,
        sku_item_price_id: 1565,
        ssh_key_ids: [701],
        vm_id: 4102
      });
      expect(post?.query).toMatchObject({
        active_iam: '1234',
        location: 'Delhi',
        project_id: '91011'
      });

      const nodes = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'node',
        'list',
        '501'
      ]);
      expect(json(nodes.stdout)).toMatchObject({
        action: 'node-list',
        items: [{ name: 'web-pool-7f3a9c-0' }]
      });
      const metrics = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'metric',
        'list',
        '501',
        '--interval',
        '1d'
      ]);
      expect(json(metrics.stdout)).toMatchObject({
        action: 'metric-list',
        interval: '1d'
      });
      expect(
        fixture.server.requests.find(
          (request) => request.pathname === `${GROUPS}501/group-metrics/`
        )?.query
      ).toMatchObject({ range: '24h' });

      const removed = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'delete',
        '501',
        '--force',
        '--wait'
      ]);
      expect(removed.exitCode).toBe(0);
      expect(json(removed.stdout)).toEqual({
        action: 'delete',
        autoscale_group_id: 501,
        cancelled: false,
        waited: true,
        warnings: [
          expect.stringContaining('source snapshot 8801 is not deleted')
        ]
      });
    } finally {
      await fixture.stop();
    }
  });

  it('writes every schedule change through the group save', async () => {
    let current = group({
      base_max_replicas: 6,
      max_replicas: 6,
      min_replicas: 1,
      base_min_replicas: 1,
      policy_type: 'scheduled',
      scale_mode: 'scheduled',
      scheduled_policies: [
        SCHEDULE,
        {
          ...SCHEDULE,
          cron_expression: '0 20 * * *',
          duration_seconds: null,
          id: 92,
          name: 'Schedule 2',
          target_min_replicas: 1
        }
      ]
    });
    const fixture = await start({
      [`GET ${GROUPS}501/`]: () => ok(current),
      [`GET ${GROUPS}501/scheduled-policies/`]: () =>
        ok(current.scheduled_policies),
      [`POST ${GROUPS}`]: (request) => {
        const body = JSON.parse(request.body) as {
          scheduled_policies: Record<string, unknown>[];
        };
        return ok(
          {
            ...group({ status: 'Creating' }),
            scheduled_policy_results: body.scheduled_policies.map(
              (input, index) => ({
                data: { ...SCHEDULE, ...input, id: 91 + index },
                input,
                success: true
              })
            )
          },
          201
        );
      },
      [`PUT ${GROUPS}501/`]: (request) => {
        const body = JSON.parse(request.body) as {
          scheduled_policies: Record<string, unknown>[];
        };
        const results = body.scheduled_policies.map((input) => ({
          data: {
            ...SCHEDULE,
            ...input,
            id: (input.id as number | undefined) ?? 93
          },
          input,
          success: true
        }));
        current = {
          ...current,
          scheduled_policies: results.map((result) => result.data)
        };
        return ok({ ...current, scheduled_policy_results: results });
      }
    });
    try {
      const created = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'create',
        '--snapshot-id',
        '8801',
        '--name',
        'batch-pool',
        '--plan-id',
        '1565',
        '--min-replicas',
        '1',
        '--max-replicas',
        '6',
        '--scaling',
        'scheduled',
        '--schedule',
        '0 9 * * 1-5|3|8h',
        '--schedule',
        '0 20 * * 1-5|1|permanent',
        '--ssh-key-id',
        '701'
      ]);
      expect(created.exitCode).toBe(0);
      const createBody = JSON.parse(
        fixture.server.requests.find((request) => request.method === 'POST')
          ?.body ?? '{}'
      ) as Record<string, unknown>;
      expect(createBody).toMatchObject({
        policy_type: 'scheduled',
        scale_mode: 'scheduled',
        scheduled_policies: [
          {
            duration_seconds: 28800,
            target_max_replicas: 6,
            target_min_replicas: 3
          },
          {
            duration_seconds: null,
            target_max_replicas: 6,
            target_min_replicas: 1
          }
        ]
      });

      const added = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'schedule',
        'create',
        '501',
        '--cron',
        '0 12 * * *',
        '--count',
        '2'
      ]);
      expect(added.exitCode).toBe(0);
      expect(json(added.stdout)).toMatchObject({
        action: 'schedule-create',
        items: [{ name: 'Schedule 3' }]
      });
      const updated = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'schedule',
        'update',
        '501',
        '91',
        '--count',
        '4'
      ]);
      expect(json(updated.stdout)).toMatchObject({
        changed: true,
        item: { min_replicas: 4 }
      });
      const removed = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'schedule',
        'delete',
        '501',
        '92',
        '--force'
      ]);
      expect(json(removed.stdout)).toMatchObject({
        action: 'schedule-delete',
        cancelled: false
      });
      const listed = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'schedule',
        'list',
        '501'
      ]);
      expect(json(listed.stdout)).toMatchObject({
        items: [{ id: 91 }, { id: 93 }]
      });

      const scheduleWrites = writes(fixture.server).filter((request) =>
        request.pathname.includes('scheduled-policies')
      );
      expect(scheduleWrites).toEqual([]);
      expect(
        writes(fixture.server).filter((request) => request.method === 'PUT')
      ).toHaveLength(3);
    } finally {
      await fixture.stop();
    }
  });

  it('lists with filters, resizes and raises the minimum', async () => {
    const fixture = await start({
      [`GET ${GROUPS}`]: () =>
        ok([group(), group({ id: 502, status: 'Failed' })]),
      [`PUT ${GROUPS}501/resize/`]: () =>
        ok(
          group({
            desired_replicas: 4,
            resize: {
              durable: false,
              reverts_at: '2026-12-08T12:03:00Z',
              reverts_to_min_replicas: 2,
              reverts_within_seconds: 180
            }
          })
        ),
      [`PUT ${GROUPS}501/`]: () =>
        ok(group({ base_min_replicas: 4, min_replicas: 4 }))
    });
    try {
      const listed = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'list',
        '--status',
        'running',
        '--name',
        'web'
      ]);
      expect(json(listed.stdout)).toMatchObject({ action: 'list' });
      expect(fixture.server.requests.at(-1)?.query).toMatchObject({
        search: 'web',
        status: 'Running'
      });

      const resized = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'resize',
        '501',
        '--nodes',
        '4',
        '--force'
      ]);
      expect(json(resized.stdout)).toMatchObject({
        action: 'resize',
        changed: true,
        resize: { durable: false }
      });
      expect(fixture.server.requests.at(-1)?.body).toBe('{"cardinality":4}');

      const raised = await fixture.run([
        'tir',
        'autoscale-group',
        'update',
        '501',
        '--min-replicas',
        '4',
        '--force'
      ]);
      expect(raised.exitCode).toBe(0);
      expect(raised.stdout).toBe(
        'Updated Auto Scaling Group 501 (web-pool).\n'
      );
      expect(raised.stderr).toContain(
        'VMs added by this band or a schedule are billed at 12.7 INR per VM-hour.'
      );
      expect(JSON.parse(fixture.server.requests.at(-1)?.body ?? '{}')).toEqual({
        base_max_replicas: 5,
        base_min_replicas: 4
      });
    } finally {
      await fixture.stop();
    }
  });

  it('changes keys, security groups, the VPC and alerts', async () => {
    let vpcAttached = false;
    const fixture = await start({
      [`GET ${GROUPS}501/`]: () =>
        ok(group({ status: 'Stopped', vpc_id: vpcAttached ? 12 : null })),
      [`GET ${GROUPS}501/alerts/`]: () =>
        ok([{ alert: { id: 61, name: 'cpu-high' }, id: 77, is_firing: false }]),
      [`GET ${GROUPS}501/security-groups/`]: () => ok(SECURITY_GROUPS),
      [`GET ${GROUPS}501/vpc/`]: () =>
        ok(
          vpcAttached
            ? { status: 'Attached', vpc_id: 12, vpc_name: 'backend' }
            : null
        ),
      [`PUT ${GROUPS}501/ssh-keys/`]: () => ok({ ssh_keys: [] }),
      [`POST ${GROUPS}501/security-groups/3302/`]: () =>
        ok('Security group added'),
      [`DELETE ${GROUPS}501/security-groups/3302/`]: () =>
        ok('Security group removed'),
      ['POST /gpu/vpc/12/attach/']: () => {
        vpcAttached = true;
        return ok({});
      },
      [`DELETE ${GROUPS}501/alerts/77/`]: () => ok({})
    });
    try {
      const key = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'ssh-key',
        'attach',
        '501',
        '--ssh-key-id',
        '702'
      ]);
      expect(json(key.stdout)).toEqual({
        action: 'ssh-key-attach',
        autoscale_group_id: 501,
        done_ids: [702],
        ssh_key_ids: [702]
      });
      expect(fixture.server.requests.at(-1)?.body).toBe(
        '{"ssh_keys_to_add":["ssh-ed25519 AAAAexample702 ci"]}'
      );

      const sg = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'security-group',
        'attach',
        '501',
        '--security-group-id',
        '3302'
      ]);
      expect(json(sg.stdout)).toMatchObject({ done_ids: [3302] });
      const sgOff = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'security-group',
        'detach',
        '501',
        '--security-group-id',
        '3302',
        '--force'
      ]);
      expect(json(sgOff.stdout)).toMatchObject({
        cancelled: false,
        done_ids: [3302]
      });

      const vpc = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'vpc',
        'attach',
        '501',
        '--vpc-id',
        '12',
        '--wait'
      ]);
      expect(vpc.exitCode).toBe(0);
      expect(json(vpc.stdout)).toMatchObject({
        action: 'vpc-attach',
        done_ids: [12],
        vpc: { vpc_id: 12 },
        waited: true
      });
      const attach = fixture.server.requests.find(
        (request) => request.pathname === '/gpu/vpc/12/attach/'
      );
      expect(JSON.parse(attach?.body ?? '{}')).toEqual({
        resource_id: 501,
        resource_type: 'autoscale_group',
        subnet_id: 121
      });

      const alerts = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'alert',
        'list',
        '501'
      ]);
      expect(json(alerts.stdout)).toMatchObject({
        items: [{ alert: { id: 61 }, id: 77 }]
      });
      const detach = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'alert',
        'detach',
        '501',
        '--alert-id',
        '61',
        '--force'
      ]);
      expect(json(detach.stdout)).toMatchObject({ done_ids: [61] });
    } finally {
      await fixture.stop();
    }
  });

  it('reads the load balancers by pool name and never writes one', async () => {
    const fixture = await start({
      'GET /gpu/gateway/autoscale-groups/web-pool-7f3a9c/attachments/': () =>
        ok([
          {
            load_balancer: { id: 9001, name: 'web-lb', status: 'Running' },
            serving: true,
            target_group: { id: 4, name: 'web' }
          },
          {
            load_balancer: { id: 9002, name: 'api-lb', status: 'Stopped' },
            serving: false,
            target_group: { id: 5, name: 'api' }
          }
        ])
    });
    try {
      const listed = await fixture.run([
        'tir',
        'autoscale-group',
        'load-balancer',
        'list',
        '501'
      ]);
      expect(listed.exitCode).toBe(0);
      expect(listed.stdout).toContain('web-lb');
      expect(listed.stdout).toContain('api-lb');
      expect(
        fixture.server.requests.map((request) => request.pathname)
      ).toEqual([
        `${GROUPS}501/`,
        '/gpu/gateway/autoscale-groups/web-pool-7f3a9c/attachments/'
      ]);
      expect(writes(fixture.server)).toEqual([]);
    } finally {
      await fixture.stop();
    }
  });

  it('maps 403s, 404s and refusals to their codes and exits', async () => {
    const fixture = await start({
      [`GET ${GROUPS}404/`]: () => failed(404, 'Autoscale Group not found'),
      [`GET ${GROUPS}403/`]: () =>
        failed(
          403,
          "You don't have permission to access this service. Please verify your policy or project."
        ),
      [`POST ${GROUPS}`]: () =>
        failed(
          400,
          'The source VM is a GPU instance; Autoscale Groups only support CPU-only pools.'
        ),
      [`GET ${GROUPS}501/nodes/`]: () =>
        failed(503, 'Service Unavailable', 'Service Unavailable')
    });
    try {
      const missing = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'get',
        '404'
      ]);
      expect(missing.exitCode).toBe(1);
      expect(missing.stdout).toBe('');
      expect(missing.stderr).toContain('TIR_NOT_FOUND');

      const forbidden = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'get',
        '403'
      ]);
      expect(forbidden.exitCode).toBe(1);
      expect(forbidden.stderr).toContain('TIR_FORBIDDEN');

      const gpu = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'create',
        '--snapshot-id',
        '8801',
        '--name',
        'web-pool',
        '--plan-id',
        '1565',
        '--ssh-key-id',
        '701'
      ]);
      expect(gpu.exitCode).toBe(1);
      expect(gpu.stderr).toContain('TIR_AUTOSCALE_GROUP_GPU_SOURCE');

      const outage = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'node',
        'list',
        '501'
      ]);
      expect(outage.exitCode).toBe(5);

      const usage = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'delete',
        '501'
      ]);
      expect(usage.exitCode).toBe(2);
      expect(usage.stderr).toContain('CONFIRMATION_REQUIRED');
    } finally {
      await fixture.stop();
    }
  });

  it('reports a failed schedule on create with done_ids and an empty stdout', async () => {
    const fixture = await start({
      [`POST ${GROUPS}`]: () =>
        ok(
          {
            ...group({ status: 'Creating' }),
            scheduled_policy_results: [
              {
                errors:
                  "Failed to create schedule: could not parse cron_expression '0 9 31 2 *'.",
                input: { name: 'Schedule 1' },
                success: false
              }
            ]
          },
          201
        )
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'autoscale-group',
        'create',
        '--snapshot-id',
        '8801',
        '--name',
        'batch-pool',
        '--plan-id',
        '1565',
        '--scaling',
        'scheduled',
        '--schedule',
        '0 9 31 2 *|2',
        '--ssh-key-id',
        '701',
        '--wait'
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      const error = json(result.stderr);
      expect(error).toMatchObject({
        error: { code: 'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED' }
      });
      expect(result.stderr).toContain('501');
      expect(
        fixture.server.requests.filter(
          (request) => request.pathname === `${GROUPS}501/`
        )
      ).toEqual([]);
    } finally {
      await fixture.stop();
    }
  });
});
