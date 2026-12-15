import { AppError } from '../../../../src/core/errors.js';
import {
  REPLICA,
  SCHEDULE,
  apiError,
  createHarness,
  failureOf,
  group
} from './harness.js';

describe('tir autoscale-group reads', () => {
  it('lists hourly CPU plans only, with no committed prices', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['plan', 'list'])) as {
      action: string;
      items: {
        committed: unknown[];
        hourly: { plan_id: number };
        name: string;
      }[];
    };

    expect(result.action).toBe('plan-list');
    expect(result.items.map((plan) => plan.name)).toEqual(['C3.4']);
    expect(result.items[0]?.hourly.plan_id).toBe(1565);
    expect(result.items[0]?.committed).toEqual([]);
  });

  it('lists groups with the public pool name and no internal fields', async () => {
    const raw = {
      ...group(),
      created_by: 77,
      namespace: 'p-91011-internal',
      security_group_id: 3301,
      source_vm_slug_name: 'vm-internal-slug'
    };
    const harness = await createHarness({
      client: { listGroups: vi.fn(() => Promise.resolve([raw])) }
    });

    const result = await harness.run(['list']);
    const text = JSON.stringify(result);

    expect(result).toMatchObject({
      action: 'list',
      items: [
        {
          capacity: {
            base_max: 5,
            base_min: 2,
            current: 2,
            max: 5,
            min: 2,
            ready: 2
          },
          id: 501,
          plan: { id: 1565, size: '4 vCPU · 8 GB RAM' },
          policy: { mode: 'usage-based', type: 'elastic_cpu' },
          pool_name: 'web-pool-7f3a9c',
          status: 'running'
        }
      ]
    });
    for (const hidden of [
      'created_by',
      'namespace',
      'security_group_id',
      'slug'
    ]) {
      expect(text).not.toContain(hidden);
    }
    expect(harness.client.listGroups).toHaveBeenCalledWith({});
  });

  it('sends one --status and --name to the API', async () => {
    const harness = await createHarness();

    await harness.run(['list', '--status', 'running', '--name', ' web ']);

    expect(harness.client.listGroups).toHaveBeenCalledWith({
      search: 'web',
      status: 'Running'
    });
  });

  it('filters several statuses itself, comma-separated or repeated', async () => {
    const harness = await createHarness({
      client: {
        listGroups: vi.fn(() =>
          Promise.resolve([
            group({ id: 1, status: 'Running' }),
            group({ id: 2, status: 'Failed' }),
            group({ id: 3, status: 'Stopped' })
          ])
        )
      }
    });

    const result = (await harness.run([
      'list',
      '--status',
      'running,failed',
      '--status',
      'running'
    ])) as { items: { id: number }[] };

    expect(result.items.map((item) => item.id)).toEqual([1, 2]);
    expect(harness.client.listGroups).toHaveBeenCalledWith({});
  });

  it('refuses an unknown or empty --status before any call', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['list', '--status', 'starting'])
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2
    });
    await expect(harness.run(['list', '--status', ','])).rejects.toMatchObject({
      exitCode: 2
    });
    expect(harness.client.listGroups).not.toHaveBeenCalled();
  });

  it('gets one group with its VMs, cost and schedules', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              manual_override_ends_at: '2026-12-08T12:03:00+05:30',
              manual_override_min_replicas: 4,
              replicas: [REPLICA],
              scheduled_policies: [SCHEDULE]
            })
          )
        )
      }
    });

    const result = await harness.run(['get', '501']);

    expect(result).toMatchObject({
      action: 'get',
      item: {
        capacity: { current: 1 },
        cost: {
          currency: 'INR',
          hourly_at_max: 63.5,
          hourly_at_min: 25.4,
          monthly_at_max: 46355
        },
        health: { path: null, port: null, protocol: null, type: 'vm_status' },
        manual_hold: { ends_at: '2026-12-08T12:03:00+05:30', min: 4 },
        nodes: [
          {
            metrics: { cpu_percent: 41.234, observed_at: null },
            name: 'web-pool-7f3a9c-0',
            status: 'healthy'
          }
        ],
        progress: null,
        schedules: [
          {
            cron: '0 9 * * 1-5',
            hold_seconds: 28800,
            id: 91,
            max_replicas: 5,
            min_replicas: 3,
            timezone: 'UTC'
          }
        ]
      }
    });
    expect(harness.client.getGroup).toHaveBeenCalledWith(501);
  });

  it('refuses a bad group id before any call', async () => {
    const harness = await createHarness();

    for (const id of ['0', 'abc']) {
      await expect(harness.run(['get', id])).rejects.toMatchObject({
        code: 'INVALID_NUMERIC_ID',
        exitCode: 2
      });
    }
    expect(harness.client.getGroup).not.toHaveBeenCalled();
  });

  it('names a missing group and how to find one', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.reject(apiError(404, 'Autoscale Group not found'))
        )
      }
    });

    const error = await failureOf(harness.run(['get', '501']));

    expect(error).toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'Auto Scaling Group 501 was not found.'
    });
    expect(error.suggestion).toContain('autoscale-group list');
  });

  it('fills each live VM VPC IP from the group, as the console does', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ replicas: [REPLICA] }))),
        listNodes: vi.fn(() =>
          Promise.resolve([
            { ...REPLICA, private_ip: '172.16.0.9', vpc_ip: undefined }
          ])
        )
      }
    });

    const listed = await harness.run(['node', 'list', '501']);
    expect(listed).toMatchObject({
      items: [{ name: 'web-pool-7f3a9c-0', vpc_ip: '192.168.1.10' }]
    });
    // The pod IP is internal: never in the output.
    expect(JSON.stringify(listed)).not.toContain('172.16.0.9');
  });

  it('lists active and terminated VMs', async () => {
    const harness = await createHarness({
      client: {
        listNodes: vi.fn((_id: number, terminated: boolean) =>
          Promise.resolve(
            terminated
              ? [
                  {
                    end_date: '2026-12-08T11:00:00+05:30',
                    name: 'web-pool-7f3a9c-3',
                    start_date: '2026-12-08T10:00:00+05:30',
                    termination_reason: 'scale_in'
                  }
                ]
              : [{ ...REPLICA, latest_metrics: null, status: 'Starting' }]
          )
        )
      }
    });

    expect(await harness.run(['node', 'list', '501'])).toMatchObject({
      action: 'node-list',
      autoscale_group_id: 501,
      items: [{ metrics: null, name: 'web-pool-7f3a9c-0', status: 'starting' }],
      terminated: false
    });
    expect(
      await harness.run(['node', 'list', '501', '--terminated'])
    ).toMatchObject({
      items: [
        {
          created_at: '2026-12-08T10:00:00+05:30',
          name: 'web-pool-7f3a9c-3',
          terminated_at: '2026-12-08T11:00:00+05:30',
          termination_reason: 'scale_in'
        }
      ],
      terminated: true
    });
  });

  it('reads one VM metrics as points, sending 1d as 24h', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'node',
      'metric',
      'list',
      '501',
      '--interval',
      '1d',
      '--node-name',
      'web-pool-7f3a9c-0'
    ]);

    expect(harness.client.getMonitoring).toHaveBeenCalledWith(
      501,
      '24h',
      'web-pool-7f3a9c-0'
    );
    expect(JSON.stringify(result)).not.toContain('private_ip');
    expect(result).toMatchObject({
      action: 'node-metric-list',
      autoscale_group_id: 501,
      interval: '1d',
      item: {
        cpu_load: [],
        cpu_utilization: [
          {
            label: '2025-12-08 09:00',
            time: '2025-12-08T09:00:00.000Z',
            value: 41
          }
        ],
        metrics_pending: false,
        nodes: [{ name: 'web-pool-7f3a9c-0', status: 'running' }],
        selected_node: 'web-pool-7f3a9c-0',
        step_seconds: 60
      }
    });
  });

  it('reads the pool metrics', async () => {
    const harness = await createHarness();

    const result = await harness.run(['metric', 'list', '501']);

    expect(harness.client.getGroupMetrics).toHaveBeenCalledWith(501, '1h');
    expect(result).toMatchObject({
      action: 'metric-list',
      interval: '1h',
      item: {
        current_cpu_percent: 40,
        instance_count: [{ value: 2 }],
        memory_unit: null,
        window_avg_peak: null
      }
    });
  });

  it('pages the activity with --limit and drops the actor and raw detail', async () => {
    const harness = await createHarness({
      client: {
        listActivity: vi.fn(() =>
          Promise.resolve({
            next: 2,
            rows: [
              {
                actor: 'someone@example.com',
                detail: { reason: 'manual_override_expired', secret: 'x' },
                event_type: 'scale_down',
                from_replicas: 4,
                id: 9,
                kind: 'scale_event',
                occurred_at: '2026-12-08T12:03:00+05:30',
                performed_by: 77,
                to_replicas: 2,
                triggered_by: 'manual'
              },
              {
                action: 'edited',
                actor: 'someone@example.com',
                description: 'CPU threshold 60% → 70%',
                detail: { changes: [] },
                id: 3,
                kind: 'audit_log',
                message: 'Scale Group settings updated',
                occurred_at: '2026-12-08T11:00:00+05:30'
              }
            ]
          })
        )
      }
    });

    const result = await harness.run([
      'activity',
      'list',
      '501',
      '--limit',
      '2'
    ]);
    const text = JSON.stringify(result);

    expect(harness.client.listActivity).toHaveBeenCalledWith(501, 2);
    expect(result).toMatchObject({
      action: 'activity-list',
      items: [
        {
          kind: 'scale_event',
          reason: 'manual_override_expired',
          to_replicas: 2
        },
        {
          action: 'edited',
          kind: 'audit_log',
          message: 'Scale Group settings updated'
        }
      ],
      limit: 2,
      truncated: true
    });
    expect(text).not.toContain('someone@example.com');
    expect(text).not.toContain('performed_by');
    expect(text).not.toContain('detail');
  });

  it('reads every activity row with --limit 0', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['activity', 'list', '501', '--limit', '0'])
    ).toMatchObject({
      limit: 0,
      truncated: false
    });
    expect(harness.client.listActivity).toHaveBeenCalledWith(501, undefined);
    await expect(
      harness.run(['activity', 'list', '501', '--limit', '201'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('lists schedules, keys, security groups, alerts and the VPC', async () => {
    const harness = await createHarness({
      client: {
        getVpc: vi.fn(() =>
          Promise.resolve({
            replicas: [
              { ip_address: '192.168.0.10', name: 'web-pool-7f3a9c-0' }
            ],
            replicas_loaded: true,
            status: 'Attached',
            subnet_cidr: '192.168.0.0/23',
            subnet_name: 'backend-subnet',
            vpc_id: 12,
            vpc_name: 'backend'
          })
        ),
        listAlerts: vi.fn(() =>
          Promise.resolve([
            {
              alert: {
                created_by: { email: 'someone@example.com' },
                id: 61,
                metric_type: 'CPU Utilization',
                name: 'cpu-high',
                operator: '>',
                severity: 'Critical',
                threshold_value: 90
              },
              created_at: '2026-12-08T09:00:00Z',
              firing_since: null,
              rule_uid: 'internal',
              group_name: 'web-pool',
              id: 77,
              is_firing: false
            }
          ])
        )
      }
    });

    expect(await harness.run(['schedule', 'list', '501'])).toMatchObject({
      action: 'schedule-list',
      items: [{ id: 91, name: 'Schedule 1' }]
    });
    expect(await harness.run(['ssh-key', 'list', '501'])).toEqual({
      action: 'ssh-key-list',
      autoscale_group_id: 501,
      items: [
        {
          id: 701,
          label: 'laptop',
          public_key: 'ssh-ed25519 AAAAexamplekey701 laptop'
        }
      ]
    });
    expect(await harness.run(['security-group', 'list', '501'])).toEqual({
      action: 'security-group-list',
      autoscale_group_id: 501,
      items: [
        {
          active: true,
          id: 3301,
          name: 'ssh',
          ssh_group: true,
          ssh_port_open: true
        }
      ]
    });
    expect(await harness.run(['vpc', 'get', '501'])).toMatchObject({
      action: 'vpc-get',
      item: { status: 'attached', vpc_id: 12 }
    });
    const alerts = await harness.run(['alert', 'list', '501']);
    expect(alerts).toMatchObject({
      action: 'alert-list',
      items: [{ alert: { id: 61, name: 'cpu-high' }, id: 77, is_firing: false }]
    });
    expect(JSON.stringify(alerts)).not.toMatch(/rule_uid|someone@|group_name/);
  });

  it('finds the load balancers by the pool name', async () => {
    const harness = await createHarness({
      client: {
        listLoadBalancers: vi.fn(() =>
          Promise.resolve([
            {
              load_balancer: { id: 9001, name: 'web-lb', status: 'Running' },
              serving: true,
              target_group: { id: 4, name: 'web' }
            }
          ])
        )
      }
    });

    expect(await harness.run(['load-balancer', 'list', '501'])).toEqual({
      action: 'load-balancer-list',
      autoscale_group_id: 501,
      items: [
        {
          load_balancer: { id: 9001, name: 'web-lb', status: 'running' },
          serving: true,
          backend_group: { id: 4, name: 'web' }
        }
      ],
      pool_name: 'web-pool-7f3a9c'
    });
    expect(harness.client.listLoadBalancers).toHaveBeenCalledWith(
      'web-pool-7f3a9c'
    );
  });

  it('says the role cannot read load balancers on a 403 there', async () => {
    const harness = await createHarness({
      client: {
        listLoadBalancers: vi.fn(() =>
          Promise.reject(
            new AppError('Your TIR role or policy does not allow this.', {
              code: 'TIR_FORBIDDEN',
              httpStatus: 403
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run(['load-balancer', 'list', '501'])
    );

    expect(error).toMatchObject({
      code: 'TIR_FORBIDDEN',
      message: 'Your role cannot read load balancers in this project.'
    });
  });

  it('skips the load balancer read for a group without a pool name yet', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ vmpool_name: null })))
      }
    });

    expect(await harness.run(['load-balancer', 'list', '501'])).toMatchObject({
      items: [],
      pool_name: null
    });
    expect(harness.client.listLoadBalancers).not.toHaveBeenCalled();
  });

  it('exits 5 on an upstream failure of a read', async () => {
    const harness = await createHarness({
      client: {
        listNodes: vi.fn(() =>
          Promise.reject(
            apiError(500, 'Internal Server Error', { exitCode: 5 })
          )
        )
      }
    });

    await expect(harness.run(['node', 'list', '501'])).rejects.toMatchObject({
      exitCode: 5
    });
  });

  it('calls a missing VM name in the metrics not found', async () => {
    const harness = await createHarness({
      client: {
        getMonitoring: vi.fn(() =>
          Promise.reject(
            apiError(400, "'web-9' is not a node in this autoscale group.")
          )
        )
      }
    });

    const error = await failureOf(
      harness.run(['node', 'metric', 'list', '501', '--node-name', 'web-9'])
    );

    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.suggestion).toContain('node list 501');
  });
});
