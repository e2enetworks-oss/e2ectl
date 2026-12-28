import { AppError } from '../../../../src/core/errors.js';
import {
  apiError,
  bodyOf,
  createHarness,
  failureOf,
  group,
  type HarnessOptions
} from './harness.js';

const BASE = [
  'create',
  '--snapshot-id',
  '8801',
  '--name',
  'web-pool',
  '--plan-id',
  '1565',
  '--ssh-key-id',
  '701'
];

async function created(
  extra: string[],
  options: HarnessOptions = {}
): Promise<Record<string, unknown>> {
  const harness = await createHarness(options);
  await harness.run([...BASE, ...extra]);
  return bodyOf(harness.client.createGroup);
}

describe('tir autoscale-group create', () => {
  it('sends the console defaults for a usage-based group from a snapshot', async () => {
    const harness = await createHarness();

    const result = (await harness.run([...BASE, '--disk', '50'])) as {
      action: string;
      items: { id: number; status: string }[];
      waited: boolean;
      warnings: string[];
    };

    expect(bodyOf(harness.client.createGroup)).toEqual({
      auto_replace_unhealthy: true,
      backup_snapshot_id: 8801,
      cpu_threshold_percent: 60,
      desired_replicas: 2,
      disk_size_gb: 50,
      health_check_healthy_threshold: 2,
      health_check_interval_seconds: 30,
      health_check_timeout_seconds: 5,
      health_check_type: 'vm_status',
      health_check_unhealthy_threshold: 3,
      max_replicas: 5,
      min_replicas: 2,
      name: 'web-pool',
      policy_type: 'elastic_cpu',
      public_ip_enabled: true,
      scale_in_stabilization_seconds: 600,
      scale_mode: 'elastic',
      scale_out_stabilization_seconds: 150,
      security_group_id: 3301,
      sku_item_price_id: 1565,
      ssh_key_ids: [701],
      startup_grace_period_seconds: 300
    });
    expect(result).toMatchObject({
      action: 'create',
      items: [{ id: 501, status: 'creating' }],
      waited: false
    });
    expect(result.warnings).toEqual([
      "Using security group 3301 (ssh), the project's SSH group.",
      'Scaling out adds billed VMs at 12.7 INR per VM-hour: 25.4 to 63.5 INR an hour at 2 to 5 VMs, an estimate at list prices.'
    ]);
    expect(harness.confirm).not.toHaveBeenCalled();
  });

  it('warns when the given security group does not open port 22', async () => {
    const harness = await createHarness({
      securityGroups: [
        {
          created_at: '2026-11-01T10:00:00Z',
          description: null,
          id: 3302,
          is_ssh_port_enabled: false,
          is_ssh_security_group: false,
          name: 'closed'
        }
      ]
    });
    const result = (await harness.run([
      ...BASE,
      '--security-group-id',
      '3302'
    ])) as { warnings: string[] };
    expect(bodyOf(harness.client.createGroup)).toMatchObject({
      security_group_id: 3302
    });
    expect(result.warnings).toContain(
      'Security group 3302 does not open port 22, so SSH will not connect until it does.'
    );
  });

  it('creates from a running VM on its own route and warns about the snapshot', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      'create',
      '--vm-id',
      '4102',
      '--name',
      'web-pool',
      '--plan-id',
      '1565',
      '--ssh-key-id',
      '701,702',
      '--security-group-id',
      '3302'
    ])) as { warnings: string[] };

    expect(harness.client.createGroup).not.toHaveBeenCalled();
    expect(bodyOf(harness.client.createGroupFromVm)).toMatchObject({
      security_group_id: 3302,
      ssh_key_ids: [701, 702],
      vm_id: 4102
    });
    expect(bodyOf(harness.client.createGroupFromVm)).not.toHaveProperty(
      'backup_snapshot_id'
    );
    expect(result.warnings[0]).toContain(
      'This takes a snapshot of VM 4102. It stays in the project and is billed'
    );
  });

  it('maps each metric to its policy and threshold field', async () => {
    expect(
      await created(['--metric', 'memory', '--threshold', '75'])
    ).toMatchObject({
      memory_threshold_percent: 75,
      policy_type: 'elastic_memory'
    });
    expect(
      await created([
        '--metric',
        'cpu-memory',
        '--threshold',
        '65',
        '--memory-threshold',
        '80'
      ])
    ).toMatchObject({
      cpu_threshold_percent: 65,
      memory_threshold_percent: 80,
      policy_type: 'elastic_combined'
    });
    expect(await created(['--metric', 'cpu-memory'])).toMatchObject({
      cpu_threshold_percent: 60,
      memory_threshold_percent: 70
    });
    const network = await created([
      '--metric',
      'network',
      '--threshold',
      '12.5'
    ]);
    expect(network).toMatchObject({
      network_threshold_bytes_per_sec: 12_500_000,
      policy_type: 'elastic_network'
    });
    expect(network).not.toHaveProperty('cpu_threshold_percent');
  });

  it('sends each health check protocol with its port and path', async () => {
    expect(await created(['--health-check-protocol', 'http'])).toMatchObject({
      health_check_path: '/',
      health_check_port: 80,
      health_check_protocol: 'HTTP',
      health_check_type: 'http'
    });
    expect(
      await created([
        '--health-check-protocol',
        'https',
        '--health-check-port',
        '8443',
        '--health-check-path',
        '/healthz'
      ])
    ).toMatchObject({
      health_check_path: '/healthz',
      health_check_port: 8443,
      health_check_protocol: 'HTTPS',
      health_check_type: 'http'
    });
    const tcp = await created([
      '--health-check-protocol',
      'tcp',
      '--health-check-port',
      '5432'
    ]);
    expect(tcp).toMatchObject({
      health_check_port: 5432,
      health_check_type: 'tcp'
    });
    expect(tcp).not.toHaveProperty('health_check_path');
    expect(
      await created([
        '--health-check-interval',
        '20',
        '--health-check-timeout',
        '3',
        '--unhealthy-threshold',
        '4',
        '--healthy-threshold',
        '1',
        '--startup-grace',
        '120'
      ])
    ).toMatchObject({
      health_check_healthy_threshold: 1,
      health_check_interval_seconds: 20,
      health_check_timeout_seconds: 3,
      health_check_unhealthy_threshold: 4,
      startup_grace_period_seconds: 120
    });
  });

  it('sends a scheduled group with its rules, 8h by default and null for permanent', async () => {
    const body = await created([
      '--scaling',
      'scheduled',
      '--min-vms',
      '1',
      '--max-vms',
      '6',
      '--schedule',
      '0 9 * * 1-5|3',
      '--schedule',
      '0 20 * * *|1|permanent',
      '--schedule',
      '30 6 * * 0|2|1d2h'
    ]);

    expect(body).toMatchObject({
      desired_replicas: 1,
      policy_type: 'scheduled',
      scale_mode: 'scheduled',
      scheduled_policies: [
        {
          cron_expression: '0 9 * * 1-5',
          duration_seconds: 28800,
          name: 'Schedule 1',
          target_max_replicas: 6,
          target_min_replicas: 3
        },
        {
          cron_expression: '0 20 * * *',
          duration_seconds: null,
          name: 'Schedule 2',
          target_max_replicas: 6,
          target_min_replicas: 1
        },
        { duration_seconds: 93600, name: 'Schedule 3' }
      ]
    });
    expect(body).not.toHaveProperty('cpu_threshold_percent');
    expect(body).not.toHaveProperty('scale_in_stabilization_seconds');
  });

  it('sends the VPC and its subnet after checking it has room', async () => {
    const harness = await createHarness();

    await harness.run([...BASE, '--vpc-id', '12', '--max-vms', '10']);

    expect(harness.vpc.getVpc).toHaveBeenCalledWith(12);
    expect(bodyOf(harness.client.createGroup)).toMatchObject({
      subnet_id: 121,
      vpc_id: 12
    });
  });

  it.each([
    [
      ['--vpc-id', '12'],
      {
        getVpc: vi.fn(() =>
          Promise.resolve({
            id: 12,
            name: 'v',
            cidr: 'c',
            status: 'Creating',
            subnets: []
          })
        )
      },
      'not active'
    ],
    [
      ['--vpc-id', '12'],
      {
        getVpc: vi.fn(() =>
          Promise.resolve({
            available_ips: 3,
            id: 12,
            name: 'v',
            cidr: 'c',
            status: 'Active',
            subnets: []
          })
        )
      },
      '3 free IPs'
    ]
  ])(
    'refuses a VPC that cannot hold the group: %s',
    async (extra, vpc, text) => {
      const harness = await createHarness({ vpc });

      const error = await failureOf(harness.run([...BASE, ...extra]));

      expect(error.code).toBe('TIR_AUTOSCALE_GROUP_VPC');
      expect(error.message).toContain(text);
      expect(harness.client.createGroup).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      ['create', '--name', 'a', '--plan-id', '1', '--ssh-key-id', '701'],
      'exactly one'
    ],
    [[...BASE, '--vm-id', '4102'], 'exactly one'],
    [[...BASE.slice(0, -1), ''], 'Pass at least one value'],
    [[...BASE.slice(0, 4), 'bad name!', ...BASE.slice(5)], 'letters'],
    [[...BASE, '--disk', '501'], '--disk'],
    [[...BASE, '--disk', '0'], 'Disk'],
    [[...BASE, '--min-vms', '3', '--max-vms', '3'], 'greater than'],
    [[...BASE, '--max-vms', '61'], '1 to 60'],
    [[...BASE, '--threshold', '9'], 'Threshold'],
    [[...BASE, '--threshold', '100'], 'Threshold'],
    [[...BASE, '--metric', 'network', '--threshold', '0'], 'MB/s'],
    [[...BASE, '--memory-threshold', '70'], 'cpu-memory'],
    [[...BASE, '--scale-in-stabilization', '119'], 'Scale-in'],
    [[...BASE, '--scale-out-stabilization', '0'], 'Scale-out'],
    [[...BASE, '--schedule', '0 9 * * *|2'], '--scaling scheduled'],
    [[...BASE, '--scaling', 'scheduled'], 'at least one'],
    [
      [
        ...BASE,
        '--scaling',
        'scheduled',
        '--metric',
        'cpu',
        '--schedule',
        '0 9 * * *|2'
      ],
      'usage-based'
    ],
    [
      [...BASE, '--scaling', 'scheduled', '--schedule', '0 9 * *|2'],
      'five-field'
    ],
    [
      [...BASE, '--scaling', 'scheduled', '--schedule', '0 9 * * *|5'],
      'Schedule count'
    ],
    [
      [...BASE, '--scaling', 'scheduled', '--schedule', '0 9 * * *'],
      '<cron>|<count>'
    ],
    [
      [...BASE, '--scaling', 'scheduled', '--schedule', '0 9 * * *|2|30s'],
      '1m to 30d'
    ],
    [
      [...BASE, '--scaling', 'scheduled', '--schedule', '0 9 * * *|2|31d'],
      '1m to 30d'
    ],
    [[...BASE, '--health-check-port', '80'], '--health-check-port'],
    [
      [...BASE, '--health-check-protocol', 'tcp', '--health-check-path', '/'],
      '--health-check-path'
    ],
    [
      [...BASE, '--health-check-protocol', 'http', '--health-check-path', 'x'],
      'start with /'
    ],
    [
      [
        ...BASE,
        '--health-check-protocol',
        'http',
        '--health-check-port',
        '70000'
      ],
      'port'
    ],
    [[...BASE, '--health-check-interval', '14'], 'health-check-interval'],
    [[...BASE, '--ssh-key-id', '701'], 'more than once'],
    [[...BASE, '--plan-id', '0'], 'Plan ID'],
    [[...BASE, '--wait', '--wait-timeout', 'soon'], 'duration']
  ])('refuses %j before any call', async (args, text) => {
    const harness = await createHarness();

    const error = await failureOf(harness.run(args));

    expect(error.exitCode).toBe(2);
    expect(`${error.message} ${error.suggestion ?? ''}`).toContain(text);
    expect(harness.client.createGroup).not.toHaveBeenCalled();
  });

  it('refuses a plan that is not an hourly CPU plan', async () => {
    const harness = await createHarness();

    for (const plan of ['2001', '3001', '1566']) {
      const error = await failureOf(
        harness.run([
          ...BASE.slice(0, 5),
          '--plan-id',
          plan,
          '--ssh-key-id',
          '701'
        ])
      );
      expect(error).toMatchObject({
        code: 'TIR_AUTOSCALE_GROUP_PLAN',
        exitCode: 1,
        message: `Plan ${plan} is not an hourly CPU VM plan.`
      });
    }
    expect(harness.client.createGroup).not.toHaveBeenCalled();
  });

  it("refuses an SSH key that is not the caller's", async () => {
    const harness = await createHarness();

    await expect(
      harness.run([...BASE.slice(0, 7), '--ssh-key-id', '999'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    expect(harness.client.createGroup).not.toHaveBeenCalled();
  });

  it('needs a security group when the project has no SSH group', async () => {
    const harness = await createHarness({ securityGroups: [] });

    const error = await failureOf(harness.run(BASE));

    expect(error).toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(error.suggestion).toContain('--security-group-id');
  });

  it('fails with done_ids when a schedule was not saved, and does not wait', async () => {
    const harness = await createHarness({
      client: {
        createGroup: vi.fn(() =>
          Promise.resolve({
            ...group({ status: 'Creating' }),
            scheduled_policy_results: [
              { input: { name: 'Schedule 1' }, success: true },
              {
                errors:
                  "Failed to create schedule: could not parse cron_expression '0 9 31 2 *'.",
                input: { name: 'Schedule 2' },
                success: false
              }
            ]
          })
        )
      }
    });

    const error = await failureOf(
      harness.run([
        ...BASE,
        '--scaling',
        'scheduled',
        '--schedule',
        '0 9 * * *|2',
        '--schedule',
        '0 9 31 2 *|2',
        '--wait'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED',
      doneIds: [501],
      exitCode: 1
    });
    expect(error.details).toEqual([
      'Schedule 2: the cron "0 9 31 2 *" is not valid'
    ]);
    expect(harness.client.getGroup).not.toHaveBeenCalled();
  });

  it('names the source snapshot when a from-VM create saves no schedule', async () => {
    const harness = await createHarness({
      client: {
        createGroupFromVm: vi.fn(() =>
          Promise.resolve({
            ...group({ status: 'Creating' }),
            scheduled_policy_results: [
              {
                errors:
                  "Failed to create schedule: could not parse cron_expression '0 9 31 2 *'.",
                input: { name: 'Schedule 1' },
                success: false
              }
            ]
          })
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'create',
        '--vm-id',
        '4102',
        '--name',
        'web-pool',
        '--plan-id',
        '1565',
        '--ssh-key-id',
        '701',
        '--scaling',
        'scheduled',
        '--schedule',
        '0 9 31 2 *|2'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED',
      doneIds: [501]
    });
    expect(error.details).toEqual([
      'Schedule 1: the cron "0 9 31 2 *" is not valid',
      expect.stringContaining('This takes a snapshot of VM 4102.')
    ]);
  });

  it('waits through the stages, printing progress and the source snapshot', async () => {
    const reads = [
      group({
        backup_snapshot_id: null,
        stage: 'snapshotting_source_vm',
        stage_message: 'Creating image from source VM',
        stage_percent: 5,
        status: 'Creating'
      }),
      group({
        stage: 'waiting_for_vmpool_ready',
        stage_message: 'Launching initial VMs',
        stage_percent: 65,
        status: 'Creating'
      }),
      group()
    ];
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(reads.shift() ?? group()))
      }
    });

    const result = await harness.run([
      'create',
      '--vm-id',
      '4102',
      '--name',
      'web-pool',
      '--plan-id',
      '1565',
      '--ssh-key-id',
      '701',
      '--wait'
    ]);

    expect(result).toMatchObject({
      items: [{ status: 'running' }],
      waited: true
    });
    expect(harness.stderr.buffer).toContain(
      'Auto Scaling Group 501: Creating image from source VM · 5%'
    );
    expect(harness.stderr.buffer).toContain(
      'Auto Scaling Group 501: Launching initial VMs · 65%'
    );
    expect(harness.stderr.buffer).toContain(
      'Auto Scaling Group 501: source snapshot 8801'
    );
    expect(harness.stderr.buffer).toContain('Auto Scaling Group 501: running');
  });

  it('stops waiting at once on a launch that rolls back', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              failure_kind: 'inventory',
              stage: 'compensating',
              stage_message: 'Launch failed — rolling back',
              status: 'Creating'
            })
          )
        )
      }
    });

    const error = await failureOf(harness.run([...BASE, '--wait']));

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_FAILED',
      doneIds: [501],
      exitCode: 1
    });
    expect(harness.client.getGroup).toHaveBeenCalledTimes(1);
  });

  it('names the failure kind and a public reason when the launch fails', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              failure_kind: 'credit',
              failure_reason: 'ManagerError: VMPool web-pool-7f3a9c rejected',
              status: 'Failed'
            })
          )
        )
      }
    });

    const error = await failureOf(harness.run([...BASE, '--wait']));

    expect(error.message).toBe(
      'Auto Scaling Group 501 failed: The account ran out of credit during the launch.'
    );
    expect(error.suggestion).toContain('Add credit');
    expect(error.doneIds).toEqual([501]);
  });

  it('times out with done_ids and says the group is billed', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ status: 'Creating' })))
      }
    });

    const error = await failureOf(
      harness.run([...BASE, '--wait', '--wait-timeout', '1s'])
    );

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      doneIds: [501],
      message: 'Auto Scaling Group 501 still exists and is billed.'
    });
    expect(error.suggestion).toContain('relaunch 501');
    expect(harness.stdout.buffer).toBe('');
  });

  it('retries a failed read three times, then gives up as WAIT_CHECK_FAILED', async () => {
    const outage = apiError(500, 'Internal Server Error', { exitCode: 5 });
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.reject(outage)) }
    });

    const error = await failureOf(harness.run([...BASE, '--wait']));

    expect(error).toMatchObject({
      code: 'WAIT_CHECK_FAILED',
      doneIds: [501],
      exitCode: 1
    });
    expect(harness.client.getGroup).toHaveBeenCalledTimes(4);
  });

  it('finds the failed row of a create whose launch did not start', async () => {
    const harness = await createHarness({
      client: {
        createGroup: vi.fn(() =>
          Promise.reject(
            apiError(500, 'Internal Server Error', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
        ),
        listGroups: vi.fn(() =>
          Promise.resolve([
            group({ id: 500, name: 'web-pool-2' }),
            group({ id: 502, status: 'Failed' })
          ])
        )
      }
    });

    const error = await failureOf(harness.run(BASE));

    expect(harness.client.listGroups).toHaveBeenCalledWith({
      search: 'web-pool'
    });
    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_FAILED',
      doneIds: [502],
      exitCode: 1
    });
  });

  it('reports a found row that did not fail as uncertain with its id', async () => {
    const harness = await createHarness({
      client: {
        createGroup: vi.fn(() =>
          Promise.reject(
            new AppError('timed out', {
              code: 'TIR_WRITE_UNCERTAIN',
              httpStatus: 504
            })
          )
        ),
        listGroups: vi.fn(() =>
          Promise.resolve([group({ id: 502, status: 'Creating' })])
        )
      }
    });

    const error = await failureOf(harness.run(BASE));

    expect(error).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      doneIds: [502]
    });
  });

  it('keeps the uncertain write when the lookup finds nothing or fails', async () => {
    for (const listGroups of [
      vi.fn(() => Promise.resolve([])),
      vi.fn(() => Promise.reject(new Error('down')))
    ]) {
      const harness = await createHarness({
        client: {
          createGroup: vi.fn(() =>
            Promise.reject(
              apiError(502, 'Bad Gateway', { code: 'TIR_WRITE_UNCERTAIN' })
            )
          ),
          listGroups
        }
      });

      const error = await failureOf(harness.run(BASE));

      expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
      expect(error.doneIds).toBeUndefined();
    }
  });

  it('maps the create refusals to their codes', async () => {
    const cases: [string, string][] = [
      ['Backup snapshot 8801 not found or not ready.', 'TIR_NOT_FOUND'],
      [
        "This snapshot's source VM has been deleted; it can no longer be cloned.",
        'TIR_AUTOSCALE_GROUP_SOURCE'
      ],
      [
        'The source VM is a GPU instance; Autoscale Groups only support CPU-only pools.',
        'TIR_AUTOSCALE_GROUP_GPU_SOURCE'
      ],
      [
        "An autoscale group named 'web-pool' already exists in this project.",
        'TIR_AUTOSCALE_GROUP_NAME_TAKEN'
      ],
      [
        "disk_size_gb must be at least 80 GB (the source image's own disk size).",
        'TIR_AUTOSCALE_GROUP_DISK'
      ],
      [
        "sku_item_price_id 1565 is a 'committed' plan. Autoscale groups support hourly plans only.",
        'TIR_AUTOSCALE_GROUP_PLAN'
      ],
      [
        "The VPC has no free IP address for this group's replicas.",
        'TIR_AUTOSCALE_GROUP_VPC'
      ],
      ['One or more ssh_key_ids are invalid.', 'TIR_AUTOSCALE_GROUP_SSH'],
      [
        'VM must be Running to create an autoscale group from it. Current status: Stopped.',
        'TIR_AUTOSCALE_GROUP_STATE'
      ]
    ];
    for (const [text, code] of cases) {
      const harness = await createHarness({
        client: {
          createGroup: vi.fn(() => Promise.reject(apiError(400, text)))
        }
      });
      const error = await failureOf(harness.run(BASE));
      expect([text, error.code]).toEqual([text, code]);
      expect(error.message).not.toMatch(/sku_item_price_id|disk_size_gb/);
    }
  });

  it('names the locked source VM on an admin lock', async () => {
    const harness = await createHarness({
      client: {
        createGroupFromVm: vi.fn(() =>
          Promise.reject(
            new AppError(
              'Actions on this resource are locked by E2E Networks.',
              {
                code: 'TIR_LOCKED',
                httpStatus: 403
              }
            )
          )
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'create',
        '--vm-id',
        '4102',
        '--name',
        'web-pool',
        '--plan-id',
        '1565',
        '--ssh-key-id',
        '701'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_LOCKED',
      message: 'Actions on VM 4102 are locked by E2E Networks.'
    });
  });

  it('says only that scaling adds billed VMs when the group has no price', async () => {
    const harness = await createHarness({
      client: {
        createGroup: vi.fn(() =>
          Promise.resolve(group({ pricing: null, status: 'Creating' }))
        )
      }
    });

    const result = (await harness.run(BASE)) as {
      warnings: string[];
      items: { cost: unknown }[];
    };

    expect(result.warnings).toContain('Scaling out adds billed VMs.');
    expect(result.items[0]?.cost).toBeNull();
  });
});

describe('autoscale-group create help', () => {
  it('states the smallest band the group accepts', async () => {
    const { createProgram } = await import('../../../../src/app/program.js');
    const { createTestRuntime } = await import('../../../helpers/runtime.js');
    const create = createProgram(createTestRuntime())
      .commands.find((command) => command.name() === 'tir')
      ?.commands.find((command) => command.name() === 'autoscale-group')
      ?.commands.find((command) => command.name() === 'create');
    const help = create?.helpInformation().replaceAll(/\s+/g, ' ') ?? '';
    expect(help).toContain('at least 1 (default 2)');
    expect(help).toContain('the smallest band is 1 to 2');
  });
});
