import {
  REPLICA,
  SCHEDULE,
  apiError,
  bodyOf,
  createHarness,
  failureOf,
  group,
  type HarnessOptions
} from './harness.js';

async function saved(
  args: string[],
  options: HarnessOptions = {}
): Promise<Record<string, unknown>> {
  const harness = await createHarness(options);
  await harness.run(['update', '501', ...args, '--force']);
  return bodyOf(harness.client.updateGroup);
}

const SCHEDULED = group({
  cpu_threshold_percent: null,
  policy_type: 'scheduled',
  scale_mode: 'scheduled',
  scheduled_policies: [SCHEDULE]
});

describe('tir autoscale-group update', () => {
  it('sends only the fields that change, as the standing band', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      'update',
      '501',
      '--min-replicas',
      '3',
      '--name',
      'web-pool',
      '--force'
    ])) as { changed: boolean; warnings: string[] };

    expect(bodyOf(harness.client.updateGroup)).toEqual({
      base_max_replicas: 5,
      base_min_replicas: 3
    });
    expect(result.changed).toBe(true);
    expect(result.warnings).toEqual([
      'VMs added by this band or a schedule are billed at 12.7 INR per VM-hour.'
    ]);
  });

  it('asks with the price before a higher minimum, not a higher maximum', async () => {
    const declined = await createHarness({ confirm: false, interactive: true });
    await declined.run(['update', '501', '--min-replicas', '3'], {
      json: false
    });
    expect(declined.confirm).toHaveBeenCalledWith(
      'Raise the minimum VMs of "web-pool" from 2 to 3? This adds up to 1 VM at 12.7 INR per VM per hour, up to 12.7 INR per hour more. Continue?'
    );
    expect(declined.client.updateGroup).not.toHaveBeenCalled();

    const wider = await createHarness();
    await wider.run(['update', '501', '--max-replicas', '6']);
    expect(wider.client.updateGroup).toHaveBeenCalled();
  });

  it('writes nothing when every value is already current', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'update',
      '501',
      '--max-replicas',
      '5',
      '--threshold',
      '60',
      '--health-check-protocol',
      'vm'
    ]);

    expect(result).toMatchObject({ changed: false });
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('needs at least one change flag', async () => {
    const harness = await createHarness();

    await expect(harness.run(['update', '501'])).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2
    });
    expect(harness.client.getGroup).not.toHaveBeenCalled();
  });

  it('changes the metric, keeping a threshold on its own field', async () => {
    expect(await saved(['--metric', 'memory'])).toEqual({
      memory_threshold_percent: 60,
      policy_type: 'elastic_memory'
    });
    expect(await saved(['--threshold', '75'])).toEqual({
      cpu_threshold_percent: 75
    });
    expect(
      await saved(['--metric', 'cpu-memory', '--memory-threshold', '80'])
    ).toEqual({
      memory_threshold_percent: 80,
      policy_type: 'elastic_combined'
    });
    expect(
      await saved([
        '--scale-out-stabilization',
        '90',
        '--scale-in-stabilization',
        '300'
      ])
    ).toEqual({
      scale_in_stabilization_seconds: 300,
      scale_out_stabilization_seconds: 90
    });
  });

  it('switches to scheduled with new rules at the new maximum', async () => {
    expect(
      await saved([
        '--scaling',
        'scheduled',
        '--max-replicas',
        '8',
        '--schedule',
        '0 9 * * 1-5|6|4h'
      ])
    ).toEqual({
      base_max_replicas: 8,
      base_min_replicas: 2,
      scale_mode: 'scheduled',
      scheduled_policies: [
        {
          cron_expression: '0 9 * * 1-5',
          duration_seconds: 14400,
          name: 'Schedule 1',
          target_max_replicas: 8,
          target_min_replicas: 6
        }
      ]
    });
  });

  it('keeps the metric when switching to scheduled, so it survives a round-trip', async () => {
    // A usage-based group tuned to cpu-memory 55/75. Switching to scheduled must
    // not overwrite its metric policy_type, so switching back later restores it.
    const tuned = group({
      cpu_threshold_percent: 55,
      memory_threshold_percent: 75,
      policy_type: 'elastic_combined',
      scale_mode: 'elastic'
    });
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(tuned)) }
    });

    await harness.run([
      'update',
      '501',
      '--scaling',
      'scheduled',
      '--schedule',
      '0 9 * * *|3|8h'
    ]);

    const body = bodyOf(harness.client.updateGroup);
    expect(body).not.toHaveProperty('policy_type');
    expect(body).not.toHaveProperty('cpu_threshold_percent');
    expect(body).not.toHaveProperty('memory_threshold_percent');
    expect(body).toMatchObject({ scale_mode: 'scheduled' });
  });

  it('needs a schedule to switch a group that has none', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['update', '501', '--scaling', 'scheduled'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    await expect(
      harness.run(['update', '501', '--schedule', '0 9 * * *|2'])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('asks before removing schedules when switching to usage-based', async () => {
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(SCHEDULED)) },
      interactive: true
    });

    await harness.run(['update', '501', '--scaling', 'usage-based'], {
      json: false
    });

    expect(harness.confirm).toHaveBeenCalledWith(
      "Saving as usage-based removes this group's 1 schedule(s). The group will then scale on its metric only. Continue?"
    );
    expect(bodyOf(harness.client.updateGroup)).toEqual({
      cpu_threshold_percent: 60,
      policy_type: 'elastic_cpu',
      scale_mode: 'elastic',
      scheduled_policies: []
    });
  });

  it('writes nothing when the removal is declined', async () => {
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(SCHEDULED)) },
      confirm: false,
      interactive: true
    });

    expect(
      await harness.run(['update', '501', '--scaling', 'usage-based'], {
        json: false
      })
    ).toContain('was not changed');
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('needs --force under --json when it would ask', async () => {
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(SCHEDULED)) }
    });

    await expect(
      harness.run(['update', '501', '--scaling', 'usage-based'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('asks before a maximum below the running VMs', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({ replicas: [REPLICA, REPLICA, REPLICA, REPLICA] })
          )
        )
      },
      interactive: true
    });

    await harness.run(
      ['update', '501', '--min-replicas', '1', '--max-replicas', '3'],
      { json: false }
    );

    expect(harness.confirm).toHaveBeenCalledWith(
      '"web-pool" is running 4 VMs. Saving a maximum of 3 terminates 1 of them and deletes their disks. Continue?'
    );
  });

  it('writes a new maximum to every kept schedule', async () => {
    expect(
      await saved(['--max-replicas', '9'], {
        client: { getGroup: vi.fn(() => Promise.resolve(SCHEDULED)) }
      })
    ).toEqual({
      base_max_replicas: 9,
      base_min_replicas: 2,
      scheduled_policies: [
        {
          cron_expression: '0 9 * * 1-5',
          duration_seconds: 28800,
          id: 91,
          name: 'Schedule 1',
          target_max_replicas: 9,
          target_min_replicas: 3
        }
      ]
    });
  });

  it('refuses a maximum at or below a schedule count', async () => {
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(SCHEDULED)) }
    });

    const error = await failureOf(
      harness.run([
        'update',
        '501',
        '--max-replicas',
        '3',
        '--min-replicas',
        '1'
      ])
    );

    expect(error).toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(error.suggestion).toContain('schedule update 501 91');
  });

  it('refuses usage flags on a scheduled group', async () => {
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(SCHEDULED)) }
    });

    await expect(
      harness.run(['update', '501', '--threshold', '70'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('changes the health check, keeping what is not given', async () => {
    expect(await saved(['--health-check-protocol', 'https'])).toEqual({
      health_check_port: 80,
      health_check_protocol: 'HTTPS',
      health_check_type: 'http'
    });
    const http = {
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              health_check_path: '/ok',
              health_check_port: 8080,
              health_check_protocol: 'HTTP',
              health_check_type: 'http'
            })
          )
        )
      }
    };
    expect(await saved(['--health-check-path', '/healthz'], http)).toEqual({
      health_check_path: '/healthz'
    });
    expect(await saved(['--health-check-protocol', 'tcp'], http)).toEqual({
      health_check_type: 'tcp'
    });
    expect(await saved(['--health-check-interval', '60'], http)).toEqual({
      health_check_interval_seconds: 60
    });
  });

  it('refuses a port on a vm health check', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['update', '501', '--health-check-port', '80'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it.each(['Creating', 'Deleting', 'Starting'])(
    'refuses to edit a %s group',
    async (status) => {
      const harness = await createHarness({
        client: { getGroup: vi.fn(() => Promise.resolve(group({ status }))) }
      });

      await expect(
        harness.run(['update', '501', '--min-replicas', '3'])
      ).rejects.toMatchObject({
        code: 'TIR_AUTOSCALE_GROUP_STATE',
        exitCode: 1
      });
      expect(harness.client.updateGroup).not.toHaveBeenCalled();
    }
  );

  it('fails with done_ids when a saved schedule came back failed', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(SCHEDULED)),
        updateGroup: vi.fn(() =>
          Promise.resolve({
            ...SCHEDULED,
            scheduled_policy_results: [
              {
                errors:
                  'target_max_replicas must be greater than target_min_replicas.',
                input: { name: 'Schedule 1' },
                success: false
              }
            ]
          })
        )
      }
    });

    const error = await failureOf(
      harness.run(['update', '501', '--schedule', '0 9 * * *|2'])
    );

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED',
      doneIds: [501]
    });
    expect(error.details).toEqual([
      'Schedule 1: the count must be below the group maximum'
    ]);
  });

  it('maps a taken name and an uncertain save', async () => {
    const taken = await createHarness({
      client: {
        updateGroup: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              "An autoscale group named 'api-pool' already exists in this project."
            )
          )
        )
      }
    });
    await expect(
      taken.run(['update', '501', '--name', 'api-pool'])
    ).rejects.toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_NAME_TAKEN',
      message:
        'An Auto Scaling Group named "api-pool" already exists in this project.'
    });

    const lost = await createHarness({
      client: {
        updateGroup: vi.fn(() =>
          Promise.reject(
            apiError(500, 'Internal Server Error', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
        )
      }
    });
    await expect(
      lost.run(['update', '501', '--min-replicas', '3', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
  });
});
