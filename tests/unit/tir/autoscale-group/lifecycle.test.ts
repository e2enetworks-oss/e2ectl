import {
  REPLICA,
  apiError,
  createHarness,
  failureOf,
  group
} from './harness.js';

describe('tir autoscale-group lifecycle', () => {
  it('starts a stopped group and waits until it runs', async () => {
    const reads = [
      group({ status: 'Stopped' }),
      group({ status: 'Starting' }),
      group()
    ];
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(reads.shift() ?? group()))
      }
    });

    const result = await harness.run(['start', '501', '--wait']);

    expect(harness.client.startGroup).toHaveBeenCalledWith(501);
    expect(result).toMatchObject({
      action: 'start',
      autoscale_group_id: 501,
      changed: true,
      item: { status: 'running' },
      waited: true,
      warnings: [expect.stringContaining('Scaling out adds billed VMs')]
    });
    expect(harness.stderr.buffer).toContain('Auto Scaling Group 501: starting');
  });

  it('is a no-op to start a running group or stop a stopped one', async () => {
    const running = await createHarness();
    expect(await running.run(['start', '501'])).toMatchObject({
      changed: false,
      warnings: ['Auto Scaling Group 501 is already running.']
    });
    expect(running.client.startGroup).not.toHaveBeenCalled();

    const stopped = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ status: 'Stopped' })))
      }
    });
    expect(await stopped.run(['stop', '501'])).toMatchObject({
      changed: false
    });
    expect(stopped.client.stopGroup).not.toHaveBeenCalled();
  });

  it('stops a running group without asking and says what keeps billing', async () => {
    const harness = await createHarness();

    const result = await harness.run(['stop', '501']);

    expect(harness.confirm).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      action: 'stop',
      item: { status: 'stopping' },
      waited: false,
      warnings: [
        'Compute billing stops; disks above the free 30 GB keep billing.'
      ]
    });
  });

  it('times out a stop with its own text', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi
          .fn()
          .mockResolvedValueOnce(group())
          .mockResolvedValue(group({ status: 'Stopping' }))
      }
    });

    const error = await failureOf(
      harness.run(['stop', '501', '--wait', '--wait-timeout', '1s'])
    );

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      doneIds: [501],
      message: 'Auto Scaling Group 501 is still stopping.'
    });
  });

  it.each([
    ['start', 'Creating'],
    ['stop', 'Failed'],
    ['resize', 'Stopped']
  ])('refuses %s on a %s group', async (verb, status) => {
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(group({ status }))) }
    });

    const error = await failureOf(
      harness.run(
        verb === 'resize' ? ['resize', '501', '--nodes', '3'] : [verb, '501']
      )
    );

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_STATE',
      exitCode: 1
    });
  });

  it('relaunches a stuck creating group that never ran', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              can_relaunch: true,
              has_ever_reached_running_state: false,
              status: 'Creating'
            })
          )
        )
      }
    });

    expect(await harness.run(['relaunch', '501'])).toMatchObject({
      action: 'relaunch',
      changed: true,
      item: { status: 'creating' }
    });
    expect(harness.client.relaunchGroup).toHaveBeenCalledWith(501);
  });

  it('relaunches only a failed group that never ran', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({
              can_relaunch: true,
              has_ever_reached_running_state: false,
              status: 'Failed'
            })
          )
        )
      }
    });

    expect(await harness.run(['relaunch', '501'])).toMatchObject({
      action: 'relaunch',
      changed: true,
      item: { status: 'creating' }
    });

    const ran = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(group({ can_relaunch: true, status: 'Failed' }))
        )
      }
    });
    await expect(ran.run(['relaunch', '501'])).rejects.toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_NOT_RELAUNCHABLE'
    });
    expect(ran.client.relaunchGroup).not.toHaveBeenCalled();
  });

  it('reports an uncertain lifecycle write with the group id', async () => {
    const harness = await createHarness({
      client: {
        startGroup: vi.fn(() =>
          Promise.reject(
            apiError(500, 'Internal Server Error', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
        ),
        getGroup: vi.fn(() => Promise.resolve(group({ status: 'Stopped' })))
      }
    });

    await expect(harness.run(['start', '501'])).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      doneIds: [501]
    });
  });

  it('resizes inside the band as a temporary hold', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            group({ max_replicas: 5, replicas: [REPLICA, REPLICA] })
          )
        )
      }
    });

    const result = (await harness.run([
      'resize',
      '501',
      '--nodes',
      '4',
      '--force'
    ])) as {
      warnings: string[];
    };

    expect(harness.client.resizeGroup).toHaveBeenCalledWith(501, 4);
    expect(result).toMatchObject({
      action: 'resize',
      changed: true,
      resize: {
        durable: false,
        reverts_at: '2026-12-08T12:03:00+05:30',
        reverts_to_min_replicas: 2,
        reverts_within_seconds: 180
      },
      waited: false
    });
    expect(result.warnings[0]).toContain('update 501 --min-replicas 4');
    expect(result.warnings[1]).toContain('Scaling out adds billed VMs');
    expect(harness.confirm).not.toHaveBeenCalled();
  });

  it('asks with the price before a hold that adds VMs', async () => {
    const harness = await createHarness({ confirm: false, interactive: true });

    await harness.run(['resize', '501', '--nodes', '4'], { json: false });
    expect(harness.stderr.buffer).toContain(
      'Resize cancelled; nothing changed.'
    );
    expect(harness.confirm).toHaveBeenCalledWith(
      'Hold "web-pool" at 4 VMs for a few minutes? This adds 2 VMs at 12.7 INR per VM per hour, 25.4 INR per hour more. Continue?'
    );
    expect(harness.client.resizeGroup).not.toHaveBeenCalled();
  });

  it('is a no-op to resize to the current count and refuses outside the band', async () => {
    const harness = await createHarness();

    expect(await harness.run(['resize', '501', '--nodes', '2'])).toMatchObject({
      changed: false
    });
    await expect(
      harness.run(['resize', '501', '--nodes', '6'])
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2
    });
    await expect(
      harness.run(['resize', '501', '--nodes', '1'])
    ).rejects.toMatchObject({
      code: 'USAGE'
    });
    expect(harness.client.resizeGroup).not.toHaveBeenCalled();
  });

  it('gives a refused write no done ids', async () => {
    const harness = await createHarness({
      client: {
        stopGroup: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'Only Running groups can be stopped. Current status: Stopping.'
            )
          )
        )
      }
    });

    const error = await failureOf(harness.run(['stop', '501']));

    expect(error.code).toBe('TIR_AUTOSCALE_GROUP_STATE');
    expect(error.doneIds).toBeUndefined();
  });

  it('reports a failed resize as uncertain with the group id', async () => {
    const harness = await createHarness({
      client: {
        resizeGroup: vi.fn(() =>
          Promise.reject(
            apiError(500, 'Internal Server Error', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
        )
      }
    });

    await expect(
      harness.run(['resize', '501', '--nodes', '3', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      doneIds: [501]
    });
  });

  it('asks before a delete, naming the VMs and disks; a wrong name cancels', async () => {
    const harness = await createHarness({ interactive: true, typed: 'web' });

    expect(await harness.run(['delete', '501'], { json: false })).toBe(
      'Deletion cancelled.\n'
    );
    expect(harness.prompt).toHaveBeenCalledWith(
      'Deleting "web-pool" terminates its 2 VM(s) and removes the group. Anything stored on their disks is deleted. This cannot be undone. Continue?\nType the autoscale group name to confirm (web-pool): '
    );
    expect(harness.client.deleteGroup).not.toHaveBeenCalled();
  });

  it('deletes once the group name is typed', async () => {
    const harness = await createHarness({
      interactive: true,
      typed: 'web-pool'
    });
    await harness.run(['delete', '501'], { json: false });
    expect(harness.client.deleteGroup).toHaveBeenCalled();
  });

  it('asks with the empty-group text and needs --force under --json', async () => {
    const empty = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ replicas: [] })))
      },
      interactive: true
    });
    await empty.run(['delete', '501'], { json: false });
    expect(empty.prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Deleting "web-pool" removes the group and every VM in it; their disks are deleted. This cannot be undone. Continue?'
      )
    );

    const scripted = await createHarness();
    await expect(scripted.run(['delete', '501'])).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      exitCode: 2
    });
  });

  it('deletes and waits for the 404, warning about the kept snapshot', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi
          .fn()
          .mockResolvedValueOnce(group())
          .mockResolvedValueOnce(group({ status: 'Deleting' }))
          .mockRejectedValue(apiError(404, 'Autoscale Group not found'))
      }
    });

    const result = await harness.run(['delete', '501', '--force', '--wait']);

    expect(result).toEqual({
      action: 'delete',
      autoscale_group_id: 501,
      cancelled: false,
      waited: true,
      warnings: [expect.stringContaining('source snapshot 8801 is not deleted')]
    });
    expect(harness.stderr.buffer).toContain('Auto Scaling Group 501: deleting');
    expect(harness.stderr.buffer).toContain('Auto Scaling Group 501: deleted');
  });

  it('says the group is still deleting on a timeout', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ status: 'Deleting' })))
      }
    });

    const error = await failureOf(
      harness.run([
        'delete',
        '501',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      doneIds: [501],
      message: 'Auto Scaling Group 501 is still deleting.'
    });
  });

  it('calls a teardown that did not start pending', async () => {
    const harness = await createHarness({
      client: {
        deleteGroup: vi.fn(() =>
          Promise.reject(
            apiError(
              500,
              "Failed to start autoscale teardown workflow. The group remains in 'Deleting' and can be retried.",
              { code: 'TIR_WRITE_UNCERTAIN' }
            )
          )
        )
      }
    });

    const error = await failureOf(harness.run(['delete', '501', '--force']));

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_DELETE_PENDING',
      exitCode: 1,
      message:
        'The delete of Auto Scaling Group 501 did not start; it stays in deleting.'
    });
    expect(error.message).not.toMatch(/workflow/i);
    expect(error.details.join(' ')).not.toMatch(/workflow/i);
  });
});
