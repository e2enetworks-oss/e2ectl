// Sparse API replies, rarer refusals and the paths they take.
import { AppError } from '../../../../src/core/errors.js';
import {
  explainError,
  withDoneIds
} from '../../../../src/tir/autoscale-group/errors.js';
import { renderTirAutoscaleGroupResult } from '../../../../src/tir/autoscale-group/formatter.js';
import type { TirAutoscaleGroupCommandResult } from '../../../../src/tir/autoscale-group/index.js';
import { toAutoscaleGroupItem } from '../../../../src/tir/autoscale-group/mappers.js';
import {
  REPLICA,
  SCHEDULE,
  VPC,
  apiError,
  bodyOf,
  createHarness,
  failureOf,
  group
} from './harness.js';

function human(result: unknown): string {
  return renderTirAutoscaleGroupResult(
    result as TirAutoscaleGroupCommandResult,
    false
  );
}

// The reply with the given fields left out, as the API sometimes sends it.
function omit<T extends object>(value: T, ...keys: (keyof T)[]): T {
  const copy = { ...value } as Record<PropertyKey, unknown>;
  for (const key of keys) {
    delete copy[key];
  }
  return copy as T;
}

const SCHEDULED = group({
  policy_type: 'scheduled',
  scale_mode: 'scheduled',
  scheduled_policies: [SCHEDULE]
});

describe('tir autoscale-group sparse groups', () => {
  it('sends no search for a blank --name', async () => {
    const harness = await createHarness();
    await harness.run(['list', '--name', '   ']);
    expect(harness.client.listGroups).toHaveBeenCalledWith({});
  });

  it('deletes a group with no VM count and no source snapshot', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({ active_node_count: null, backup_snapshot_id: null })
          )
        )
      }
    });

    const result = await harness.run(['delete', '501', '--force']);

    expect(harness.client.deleteGroup).toHaveBeenCalledWith(501);
    expect(result).not.toHaveProperty('warnings');
  });

  it('resizes from an unknown count and warns about billing without a currency', async () => {
    const pricing = { ...group().pricing!, currency: null };
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({ active_node_count: null, desired_replicas: null })
          )
        ),
        resizeGroup: vi.fn(() => Promise.resolve(group({ pricing })))
      }
    });

    const result = (await harness.run([
      'resize',
      '501',
      '--nodes',
      '3',
      '--force'
    ])) as {
      warnings: string[];
    };

    expect(harness.client.resizeGroup).toHaveBeenCalledWith(501, 3);
    expect(result.warnings[1]).toBe(
      'Scaling out adds billed VMs at 12.7 per VM-hour: 25.4 to 63.5 an hour at 2 to 5 VMs, an estimate at list prices.'
    );
  });

  it('adds no billing line when a resize lowers the count', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ desired_replicas: 4 })))
      }
    });

    const result = (await harness.run(['resize', '501', '--nodes', '3'])) as {
      warnings: string[];
    };

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('This holds 3 VMs for a few minutes');
  });

  it('lists VMs without any VPC address to borrow', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group())),
        listNodes: vi.fn(() => Promise.resolve([{ ...REPLICA, vpc_ip: null }]))
      }
    });

    const result = (await harness.run(['node', 'list', '501'])) as {
      items: { vpc_ip: string | null }[];
    };

    expect(result.items[0]?.vpc_ip).toBeNull();
  });

  it('reads monitoring for every VM when no --node-name is given', async () => {
    const harness = await createHarness({
      client: {
        getMonitoring: vi.fn(() =>
          Promise.resolve({ range: '1h', step_seconds: 60 })
        )
      }
    });

    const result = (await harness.run(['node', 'metric', 'list', '501'])) as {
      item: { nodes: unknown[] };
    };

    expect(harness.client.getMonitoring).toHaveBeenCalledWith(
      501,
      expect.any(String),
      undefined
    );
    expect(result.item.nodes).toEqual([]);
  });

  it('reads an alert attachment whose alert is gone', async () => {
    const harness = await createHarness({
      client: {
        listAlerts: vi.fn(() => Promise.resolve([{ alert: null, id: 77 }]))
      }
    });

    const result = (await harness.run(['alert', 'list', '501'])) as {
      items: { alert: Record<string, unknown> }[];
    };

    expect(result.items[0]?.alert).toMatchObject({ id: null, name: null });
  });

  it('prints a VPC whose status and VM addresses are not known yet', async () => {
    const harness = await createHarness({
      client: {
        getVpc: vi.fn(() =>
          Promise.resolve({
            replicas: [{ ip_address: null, name: 'web-pool-7f3a9c-0' }],
            status: null,
            vpc_id: 12,
            vpc_name: 'backend'
          })
        )
      }
    });

    const output = (await harness.run(['vpc', 'get', '501'], {
      json: false
    })) as string;

    expect(output).toContain('VPC 12 (backend)');
    expect(output).toContain('  Status: \n');
    expect(output).toContain('web-pool-7f3a9c-0');
  });

  it('updates a group whose standing band, mode and schedules are missing', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            omit(
              group(),
              'active_node_count',
              'base_max_replicas',
              'base_min_replicas',
              'scale_mode',
              'scheduled_policies'
            )
          )
        )
      }
    });

    await harness.run(['update', '501', '--max-replicas', '6', '--force']);

    expect(bodyOf(harness.client.updateGroup)).toEqual({
      base_max_replicas: 6,
      base_min_replicas: 2
    });
  });

  it('switches a group without schedules to usage-based without asking', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            omit(group({ scale_mode: 'both' }), 'scheduled_policies')
          )
        )
      },
      interactive: true
    });

    await harness.run(['update', '501', '--scaling', 'usage-based']);

    expect(harness.confirm).not.toHaveBeenCalled();
    expect(bodyOf(harness.client.updateGroup)).toMatchObject({
      scale_mode: 'elastic'
    });
  });

  it('refuses a network threshold that is not a number', async () => {
    const harness = await createHarness();
    const error = await failureOf(
      harness.run([
        'update',
        '501',
        '--metric',
        'network',
        '--threshold',
        'fast'
      ])
    );
    expect(error).toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: 'A network threshold is a number of MB/s above 0.'
    });
  });
});

describe('tir autoscale-group schedule edge cases', () => {
  it('refuses schedules on a usage-based group with no schedule list', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(omit(group(), 'scheduled_policies'))
        )
      }
    });
    expect(
      (
        await failureOf(
          harness.run([
            'schedule',
            'create',
            '501',
            '--cron',
            '0 9 * * *',
            '--count',
            '3'
          ])
        )
      ).code
    ).toBe('TIR_AUTOSCALE_GROUP_SCHEDULE');
  });

  it('finds no schedule to change on a group with no schedule list', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            omit(group({ scale_mode: 'scheduled' }), 'scheduled_policies')
          )
        )
      }
    });
    for (const args of [
      ['schedule', 'update', '501', '91', '--count', '2'],
      ['schedule', 'delete', '501', '91', '--force']
    ]) {
      const error = await failureOf(harness.run(args));
      expect(error.code, args.join(' ')).toBe('TIR_NOT_FOUND');
      expect(error.message).toBe(
        'Schedule 91 is not on Auto Scaling Group 501.'
      );
    }
  });

  it('refuses a blank name, a bad hold and a group too small for a schedule', async () => {
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(SCHEDULED)) }
    });
    const base = ['schedule', 'create', '501', '--cron', '0 9 * * *'];
    expect(
      (await failureOf(harness.run([...base, '--count', '2', '--name', '  '])))
        .message
    ).toBe('A schedule name cannot be empty.');
    expect(
      (
        await failureOf(
          harness.run([...base, '--count', '2', '--name', 'n'.repeat(129)])
        )
      ).message
    ).toBe('A schedule name can have up to 128 characters.');
    expect(
      (await failureOf(harness.run([...base, '--count', '2', '--hold', '8x'])))
        .message
    ).toBe('Hold "8x" is not a duration from 1m to 30d, or permanent.');
    expect(harness.client.updateGroup).not.toHaveBeenCalled();

    const small = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              base_max_replicas: 1,
              base_min_replicas: 1,
              max_replicas: 1,
              min_replicas: 1,
              scale_mode: 'scheduled',
              scheduled_policies: [SCHEDULE]
            })
          )
        )
      }
    });
    expect(
      (await failureOf(small.run([...base, '--count', '1']))).message
    ).toBe('A schedule count must be below the group maximum of 1.');
  });

  it('names a new schedule past an unnamed one', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              scale_mode: 'scheduled',
              scheduled_policies: [{ ...SCHEDULE, name: null }]
            })
          )
        ),
        updateGroup: vi.fn(() =>
          Promise.resolve(
            group({
              scheduled_policy_results: [
                { data: SCHEDULE, success: true },
                { data: { ...SCHEDULE, id: 93 }, success: true }
              ]
            })
          )
        )
      }
    });

    await harness.run([
      'schedule',
      'create',
      '501',
      '--cron',
      '0 9 * * *',
      '--count',
      '2'
    ]);

    expect(
      (bodyOf(harness.client.updateGroup).scheduled_policies as unknown[]).at(
        -1
      )
    ).toMatchObject({ name: 'Schedule 1' });
  });

  it('says so when the saved schedule does not come back', async () => {
    for (const saved of [
      group(),
      group({
        scheduled_policy_results: [
          { data: SCHEDULE, success: true },
          { data: null, success: true }
        ]
      })
    ]) {
      const harness = await createHarness({
        client: {
          getGroup: vi.fn(() => Promise.resolve(SCHEDULED)),
          updateGroup: vi.fn(() => Promise.resolve(saved))
        }
      });
      const error = await failureOf(
        harness.run([
          'schedule',
          'create',
          '501',
          '--cron',
          '0 9 * * *',
          '--count',
          '2'
        ])
      );
      expect(error.code).toBe('TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED');
      expect(error.message).toBe(
        'Auto Scaling Group 501 was saved, but the new schedule did not come back.'
      );
    }
  });

  it('words each refused schedule in the CLI terms', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(SCHEDULED)),
        updateGroup: vi.fn(() =>
          Promise.resolve(
            group({
              scheduled_policy_results: [
                {
                  errors: 'target_max_replicas cannot exceed 60',
                  input: { name: 'A' },
                  success: false
                },
                {
                  errors: 'duration_seconds out of range',
                  input: { name: 'B' },
                  success: false
                },
                {
                  errors: 'cron_expression is required',
                  input: { name: 'C' },
                  success: false
                },
                {
                  errors: 'timezone_name is unknown',
                  input: { name: 'D' },
                  success: false
                },
                {
                  errors: { field: ['bad'] },
                  input: { name: 'E' },
                  success: false
                },
                { errors: '', input: { name: 'F' }, success: false },
                { errors: 'no', success: false }
              ]
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'schedule',
        'create',
        '501',
        '--cron',
        '0 9 * * *',
        '--count',
        '2'
      ])
    );

    expect(error.code).toBe('TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED');
    expect(error.doneIds).toEqual([501]);
    expect(error.details).toEqual([
      'A: the maximum is above the limit of 60',
      'B: the hold must be from 1m to 30d, or permanent',
      'C: a cron is required',
      'D: the time zone is not valid',
      'E: refused',
      'F: refused',
      'a schedule: no'
    ]);
  });
});

describe('tir autoscale-group access edge cases', () => {
  it('keeps done_ids empty and the refusal when a key removal fails', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(group({ ssh_key_ids: [701, 702] }))
        ),
        updateSshKeys: vi.fn(() =>
          Promise.reject(apiError(400, 'The key could not be removed.'))
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'detach',
        '501',
        '--ssh-key-id',
        '702',
        '--force'
      ])
    );

    expect(error.code).toBe('API_REQUEST_FAILED');
    expect(error.doneIds).toEqual([]);
    expect(error.suggestion ?? '').not.toContain('previous keys are kept');
  });

  it('detaches a security group and reports it done', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'security-group',
        'detach',
        '501',
        '--security-group-id',
        '3301',
        '--force'
      ])
    ).toMatchObject({ cancelled: false, done_ids: [3301] });
    expect(harness.client.detachSecurityGroup).toHaveBeenCalledWith(501, 3301);
  });

  it('changes nothing when a VPC move of a running group is declined', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              scheduled_policies: [{ ...SCHEDULE, target_max_replicas: 7 }]
            })
          )
        )
      },
      confirm: false,
      interactive: true
    });

    expect(
      await harness.run(['vpc', 'attach', '501', '--vpc-id', '12'], {
        json: false
      })
    ).toBe('Cancelled; nothing changed.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      'This moves "web-pool" to VPC 12 and restarts every VM in it. Continue?'
    );
    expect(harness.vpc.attachResource).not.toHaveBeenCalled();
  });

  it('moves a stopped group to a VPC with no subnet without asking', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ status: 'Stopped' })))
      },
      interactive: true,
      vpc: { getVpc: vi.fn(() => Promise.resolve({ ...VPC, subnets: [] })) }
    });

    await harness.run(['vpc', 'attach', '501', '--vpc-id', '12']);

    expect(harness.confirm).not.toHaveBeenCalled();
    expect(harness.vpc.attachResource).toHaveBeenCalledWith(12, {
      resource_id: 501,
      resource_type: 'autoscale_group'
    });
  });
});

describe('tir autoscale-group launch failures', () => {
  const BASE = [
    'create',
    '--snapshot-id',
    '8801',
    '--name',
    'web-pool',
    '--plan-id',
    '1565',
    '--ssh-key-id',
    '701',
    '--wait'
  ];

  it.each([
    ['inventory', 'Try a smaller --min-replicas or another plan'],
    ['config', 'Check the settings with'],
    ['quota', 'Ask for less with update']
  ])('gives the next step for a %s failure', async (kind, step) => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(group({ failure_kind: kind, status: 'Failed' }))
        )
      }
    });

    const error = await failureOf(harness.run(BASE));

    expect(error.code).toBe('TIR_AUTOSCALE_GROUP_FAILED');
    expect(error.suggestion).toContain(step);
  });

  describe('poll interval', () => {
    afterEach(() => {
      delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
    });

    it('waits with the default or the test interval', async () => {
      for (const value of [undefined, '5']) {
        if (value !== undefined) {
          process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = value;
        }
        const harness = await createHarness({ defaultPollInterval: true });
        expect(await harness.run(BASE)).toMatchObject({ waited: true });
      }
    });
  });
});

describe('tir autoscale-group error wording', () => {
  it('names the group, plan, disk and name when they are known', () => {
    const cases: [string, Record<string, unknown>, Record<string, unknown>][] =
      [
        [
          'Autoscale Group not found',
          {},
          { message: 'The Auto Scaling Group was not found.' }
        ],
        [
          'Invalid sku_item_price_id',
          { planId: 1565 },
          { message: 'Plan 1565 is not an hourly CPU VM plan.' }
        ],
        [
          'Invalid sku_item_price_id',
          {},
          { message: 'The plan is not an hourly CPU VM plan.' }
        ],
        [
          'disk_size_gb is too large',
          {},
          { message: 'The disk size was refused.' }
        ],
        [
          'AUTOSCALE_GROUP with the same name already exists in this project',
          {},
          {
            message:
              'An Auto Scaling Group with that name already exists in this project.'
          }
        ],
        [
          'disk_size_gb must be at least 30',
          {},
          { message: 'The disk must be at least 30 GB, the source disk size.' }
        ],
        [
          'AUTOSCALE_GROUP with the same name already exists in this project',
          { name: 'web-pool' },
          {
            message:
              'An Auto Scaling Group named "web-pool" already exists in this project.'
          }
        ],
        [
          'At least one security group must be attached to the node when SSH is enabled.',
          { operation: 'security-group' },
          {
            code: 'TIR_AUTOSCALE_GROUP_SG',
            suggestion: expect.stringContaining(
              'security-group attach <groupId>'
            ) as unknown
          }
        ],
        [
          'At least one security group must be attached to the node when SSH is enabled.',
          {},
          {
            code: 'TIR_AUTOSCALE_GROUP_SSH',
            suggestion: expect.stringContaining(
              'Pass --security-group-id'
            ) as unknown
          }
        ]
      ];
    for (const [text, context, expected] of cases) {
      expect(explainError(apiError(400, text), context), text).toMatchObject(
        expected
      );
    }
    expect(
      explainError(apiError(404, 'Autoscale Group not found'), { id: 501 })
    ).toMatchObject({ message: 'Auto Scaling Group 501 was not found.' });
  });

  it('passes a non-CLI error through untouched', () => {
    const error = new Error('boom');
    expect(withDoneIds(error, [501])).toBe(error);
    expect(withDoneIds(new AppError('x', { code: 'X' }), [501])).toMatchObject({
      doneIds: [501]
    });
  });
});

describe('tir autoscale-group human output gaps', () => {
  it('prints blanks for unknown counts, keys, progress and policy', () => {
    const unknown = toAutoscaleGroupItem(
      group({ active_node_count: null, ready_count: null })
    );
    const unready = toAutoscaleGroupItem(group({ ready_count: null }));
    const list = human({ action: 'list', items: [unknown, unready] });
    expect(list).toMatch(/│ 2 +│/);

    expect(
      human({
        action: 'ssh-key-list',
        autoscale_group_id: 501,
        items: [{ label: null, public_key: 'ssh-ed25519 AAAAexample' }]
      })
    ).toContain('ssh-ed25519 AAAAexample');

    const staged = human({
      action: 'get',
      item: toAutoscaleGroupItem(
        group({
          stage: 'validating',
          stage_message: null,
          stage_percent: null,
          status: 'Creating'
        })
      )
    });
    expect(staged).toContain('  Status: creating (validating)');
    const bare = human({
      action: 'get',
      item: toAutoscaleGroupItem(
        group({
          health_check_interval_seconds: null,
          health_check_type: null,
          health_check_unhealthy_threshold: null,
          policy_type: null,
          scale_in_stabilization_seconds: null,
          scale_out_stabilization_seconds: null,
          stage: null,
          stage_message: null,
          stage_percent: 10,
          status: 'Creating'
        })
      )
    });
    expect(bare).toContain('  Status: creating (, 10%)');
    expect(bare).toContain(
      '  Scaling: Usage-based · ; target CPU 60%; stabilization out s, in s'
    );
    expect(bare).toContain('  Health: ; every s,  failures to replace');

    const custom = human({
      action: 'get',
      item: toAutoscaleGroupItem(group({ policy_type: 'elastic_custom' }))
    });
    expect(custom).toContain('  Scaling: Usage-based · elastic_custom;');
  });

  it('shows help for the bare group command', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      const harness = await createHarness();
      await harness.run([], { json: false });
      expect(write).toHaveBeenCalledWith(expect.stringContaining('Usage'));
    } finally {
      write.mockRestore();
    }
  });
});
