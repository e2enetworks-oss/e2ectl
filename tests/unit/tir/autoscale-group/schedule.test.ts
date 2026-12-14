import {
  SCHEDULE,
  apiError,
  bodyOf,
  createHarness,
  failureOf,
  group
} from './harness.js';

const SECOND = {
  ...SCHEDULE,
  cron_expression: '0 20 * * *',
  duration_seconds: null,
  id: 92,
  name: 'Schedule 3',
  target_min_replicas: 1
};

const SCHEDULED = group({
  policy_type: 'scheduled',
  scale_mode: 'scheduled',
  scheduled_policies: [SCHEDULE, SECOND]
});

function scheduledClient(results: unknown[] = []): Record<string, unknown> {
  return {
    getGroup: vi.fn(() => Promise.resolve(SCHEDULED)),
    updateGroup: vi.fn((_id: number, body: { scheduled_policies: unknown[] }) =>
      Promise.resolve({
        ...SCHEDULED,
        scheduled_policy_results:
          results.length > 0
            ? results
            : body.scheduled_policies.map((input, index) => ({
                data: {
                  ...SCHEDULE,
                  ...(input as object),
                  id: (input as { id?: number }).id ?? 93 + index
                },
                input,
                success: true
              }))
      })
    )
  };
}

describe('tir autoscale-group schedules', () => {
  it('adds a rule by saving the whole list through the group', async () => {
    const harness = await createHarness({ client: scheduledClient() });

    const result = await harness.run([
      'schedule',
      'create',
      '501',
      '--cron',
      ' 30  6 * * 1 ',
      '--count',
      '4'
    ]);

    expect(harness.client.updateGroup).toHaveBeenCalledTimes(1);
    expect(bodyOf(harness.client.updateGroup)).toEqual({
      scheduled_policies: [
        {
          cron_expression: '0 9 * * 1-5',
          duration_seconds: 28800,
          id: 91,
          name: 'Schedule 1',
          target_max_replicas: 5,
          target_min_replicas: 3
        },
        {
          cron_expression: '0 20 * * *',
          duration_seconds: null,
          id: 92,
          name: 'Schedule 3',
          target_max_replicas: 5,
          target_min_replicas: 1
        },
        {
          cron_expression: '30 6 * * 1',
          duration_seconds: 28800,
          name: 'Schedule 2',
          target_max_replicas: 5,
          target_min_replicas: 4
        }
      ]
    });
    expect(result).toMatchObject({
      action: 'schedule-create',
      autoscale_group_id: 501,
      items: [
        { cron: '30 6 * * 1', id: 95, min_replicas: 4, name: 'Schedule 2' }
      ],
      waited: false
    });
  });

  it('takes a name and a permanent hold, and refuses a taken name', async () => {
    const harness = await createHarness({ client: scheduledClient() });

    await harness.run([
      'schedule',
      'create',
      '501',
      '--cron',
      '0 9 * * *',
      '--count',
      '2',
      '--hold',
      'permanent',
      '--name',
      'Nightly'
    ]);
    expect(
      (bodyOf(harness.client.updateGroup).scheduled_policies as unknown[]).at(
        -1
      )
    ).toMatchObject({ duration_seconds: null, name: 'Nightly' });

    await expect(
      harness.run([
        'schedule',
        'create',
        '501',
        '--cron',
        '0 9 * * *',
        '--count',
        '2',
        '--name',
        'Schedule 3'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
  });

  it('refuses a rule on a usage-based group and points to update', async () => {
    const harness = await createHarness();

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

    expect(error.code).toBe('TIR_AUTOSCALE_GROUP_SCHEDULE');
    expect(error.suggestion).toContain('update 501 --scaling scheduled');
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('checks the cron and count before any call', async () => {
    const harness = await createHarness({ client: scheduledClient() });

    await expect(
      harness.run([
        'schedule',
        'create',
        '501',
        '--cron',
        '0 9 * *',
        '--count',
        '2'
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(harness.client.getGroup).not.toHaveBeenCalled();
    await expect(
      harness.run([
        'schedule',
        'create',
        '501',
        '--cron',
        '0 9 * * *',
        '--count',
        '5'
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('fails with done_ids when the new rule came back failed', async () => {
    const harness = await createHarness({
      client: scheduledClient([
        { input: { name: 'Schedule 1' }, success: true },
        {
          errors: 'The VPC has room for 4 replica(s) and this group needs 6.',
          input: { name: 'Schedule 2' },
          success: false
        }
      ])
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

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED',
      details: [
        'Schedule 2: The VPC has room for 4 replica(s) and this group needs 6.'
      ],
      doneIds: [501]
    });
  });

  it('edits one rule and keeps the others as they are', async () => {
    const harness = await createHarness({ client: scheduledClient() });

    const result = await harness.run([
      'schedule',
      'update',
      '501',
      '92',
      '--count',
      '2',
      '--hold',
      '4h'
    ]);

    expect(bodyOf(harness.client.updateGroup)).toEqual({
      scheduled_policies: [
        expect.objectContaining({ id: 91, target_min_replicas: 3 }),
        {
          cron_expression: '0 20 * * *',
          duration_seconds: 14400,
          id: 92,
          name: 'Schedule 3',
          target_max_replicas: 5,
          target_min_replicas: 2
        }
      ]
    });
    expect(result).toMatchObject({
      action: 'schedule-update',
      changed: true,
      item: { hold_seconds: 14400, id: 92, min_replicas: 2 },
      schedule_id: 92
    });
  });

  it('writes nothing when the rule is already so', async () => {
    const harness = await createHarness({ client: scheduledClient() });

    expect(
      await harness.run([
        'schedule',
        'update',
        '501',
        '91',
        '--cron',
        '0 9 * * 1-5'
      ])
    ).toMatchObject({ changed: false, item: { id: 91 } });
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('renames a rule but not onto another rule, and needs a change', async () => {
    const harness = await createHarness({ client: scheduledClient() });

    await harness.run([
      'schedule',
      'update',
      '501',
      '91',
      '--name',
      'Mornings'
    ]);
    expect(
      (bodyOf(harness.client.updateGroup).scheduled_policies as unknown[])[0]
    ).toMatchObject({ id: 91, name: 'Mornings' });

    await expect(
      harness.run(['schedule', 'update', '501', '91', '--name', 'Schedule 3'])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      harness.run(['schedule', 'update', '501', '91'])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      harness.run(['schedule', 'update', '501', '99', '--count', '2'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('uses the edited rule when the save does not echo it', async () => {
    const harness = await createHarness({
      client: scheduledClient([{ input: { id: 91 }, success: true }])
    });

    expect(
      await harness.run([
        'schedule',
        'update',
        '501',
        '91',
        '--cron',
        '15 9 * * *'
      ])
    ).toMatchObject({ item: { cron: '15 9 * * *', id: 91 } });
  });

  it('deletes a rule by saving the rest, after asking', async () => {
    const harness = await createHarness({ client: scheduledClient() });

    expect(
      await harness.run(['schedule', 'delete', '501', '92', '--force'])
    ).toEqual({
      action: 'schedule-delete',
      autoscale_group_id: 501,
      cancelled: false,
      schedule_id: 92,
      waited: false
    });
    expect(bodyOf(harness.client.updateGroup)).toEqual({
      scheduled_policies: [expect.objectContaining({ id: 91 })]
    });
  });

  it('asks before a delete and keeps the rule when declined', async () => {
    const harness = await createHarness({
      client: scheduledClient(),
      confirm: false,
      interactive: true
    });

    expect(
      await harness.run(['schedule', 'delete', '501', '92'], { json: false })
    ).toBe('Deletion cancelled.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      'Delete schedule 92 ("Schedule 3")? It will no longer change the group\'s size.'
    );
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('refuses to delete the last rule of a scheduled group', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve({ ...SCHEDULED, scheduled_policies: [SCHEDULE] })
        )
      }
    });

    const error = await failureOf(
      harness.run(['schedule', 'delete', '501', '91', '--force'])
    );

    expect(error.code).toBe('TIR_AUTOSCALE_GROUP_SCHEDULE');
    expect(error.suggestion).toContain('--scaling usage-based');
  });

  it('never writes through the schedule sub-resource', async () => {
    const harness = await createHarness({ client: scheduledClient() });

    await harness.run([
      'schedule',
      'create',
      '501',
      '--cron',
      '0 9 * * *',
      '--count',
      '2'
    ]);
    await harness.run(['schedule', 'update', '501', '91', '--count', '2']);
    await harness.run(['schedule', 'delete', '501', '92', '--force']);

    expect(harness.client.updateGroup).toHaveBeenCalledTimes(3);
    for (const call of harness.client.updateGroup.mock.calls) {
      expect(Object.keys(call[1] as object)).toEqual(['scheduled_policies']);
    }
  });

  it('maps a refused save', async () => {
    const harness = await createHarness({
      client: {
        ...scheduledClient(),
        updateGroup: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'Only a Running, Stopped or Failed group can be edited. Current status: Creating.'
            )
          )
        )
      }
    });

    await expect(
      harness.run(['schedule', 'delete', '501', '92', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_AUTOSCALE_GROUP_STATE' });
  });
});
