import {
  apiError,
  createHarness,
  failureOf,
  pending,
  SCHEDULE,
  snapshot,
  vm
} from './harness.js';

const RESTORE = {
  error: '',
  finished_at: null,
  id: 7001,
  mode: 'in_place',
  progress: {
    elapsed_seconds: 4,
    message: 'Rebuilding the disk',
    percent: 0,
    percent_is_measured: false,
    reason: null,
    stage: 'restoring',
    status: 'restoring'
  },
  restore_name: '',
  snapshot: 9001,
  snapshot_name: 'pre-upgrade',
  started_at: '2026-12-08T10:00:00Z',
  status: 'restoring',
  tier: 'local',
  vm_id: 4102
};

const RESTORED = {
  ...RESTORE,
  finished_at: '2026-12-08T10:01:12Z',
  progress: {
    ...RESTORE.progress,
    percent: 100,
    stage: 'done',
    status: 'restored'
  },
  status: 'restored'
};

const QUESTION =
  "Restoring snapshot pre-upgrade (9001) overwrites VM web-1 (4102)'s disk. Changes since the snapshot was taken are permanently lost, and the VM stays offline until the restore finishes. If the restore falls back to the snapshot's object-storage copy, the VM must stay stopped and it stays stopped afterwards.";

describe('tir vm snapshot restore', () => {
  it('asks, starts the restore and reads nothing without --wait', async () => {
    const harness = await createHarness({ interactive: true });

    const output = await harness.run(['restore', '9001'], { json: false });

    expect(harness.confirm).toHaveBeenCalledWith(`${QUESTION} Continue?`);
    expect(harness.client.restoreSnapshot).toHaveBeenCalledWith(4102, 9001);
    expect(harness.client.listRestores).toHaveBeenCalledTimes(1);
    expect(output).toBe(
      'Restore started for VM 4102 from snapshot 9001. The VM stays offline until it finishes; check `e2ectl tir vm get 4102` for its state.\n'
    );
  });

  it('warns that a stopped VM may be started and billed', async () => {
    const harness = await createHarness({
      interactive: true,
      vm: () => Promise.resolve(vm({ status: 'stopped' }))
    });

    await harness.run(['restore', '9001'], { json: false });

    expect(harness.confirm).toHaveBeenCalledWith(
      `${QUESTION} VM web-1 is stopped now; a local restore may start it again and bill it, so check \`e2ectl tir vm get 4102\` and stop it if needed. Continue?`
    );
  });

  it('returns the run id and no item under --json --force', async () => {
    const harness = await createHarness();

    expect(await harness.run(['restore', '9001', '--force'])).toEqual({
      action: 'snapshot-restore',
      cancelled: false,
      item: null,
      restore_id: 7001,
      snapshot_id: 9001,
      vm_id: 4102,
      waited: false
    });
  });

  it('takes the run id from `id` on the object-storage path', async () => {
    const harness = await createHarness({
      client: { restoreSnapshot: () => Promise.resolve({ id: 7002 }) }
    });

    expect(await harness.run(['restore', '9001', '--force'])).toMatchObject({
      restore_id: 7002
    });
  });

  it('changes nothing when the answer is no', async () => {
    const harness = await createHarness({ confirm: false, interactive: true });

    expect(await harness.run(['restore', '9001'], { json: false })).toBe(
      'Restore cancelled.\n'
    );
    expect(harness.client.restoreSnapshot).not.toHaveBeenCalled();
  });

  it('refuses a deleted VM, a snapshot that is not ready and a running restore', async () => {
    const cases: [Parameters<typeof createHarness>[0], string][] = [
      [
        {
          client: {
            listProjectSnapshots: () =>
              Promise.resolve([snapshot({ vm_id: null })])
          }
        },
        'TIR_VM_SNAPSHOT_VM_GONE'
      ],
      [
        {
          client: {
            listProjectSnapshots: () =>
              Promise.resolve([snapshot({ ready: false })])
          }
        },
        'TIR_VM_SNAPSHOT_NOT_READY'
      ],
      [
        {
          client: { listProjectSnapshots: () => Promise.resolve([pending()]) }
        },
        'TIR_VM_SNAPSHOT_NOT_READY'
      ],
      [
        { client: { listRestores: () => Promise.resolve([RESTORE]) } },
        'TIR_VM_SNAPSHOT_RESTORE_IN_PROGRESS'
      ],
      [
        { vm: () => Promise.resolve(vm({ rescue_mode: true })) },
        'TIR_VM_RECOVERY_MODE'
      ]
    ];
    for (const [options, code] of cases) {
      const harness = await createHarness(options);
      const error = await failureOf(
        harness.run(['restore', '9001', '--force'])
      );
      expect(error.code).toBe(code);
      expect(harness.client.restoreSnapshot).not.toHaveBeenCalled();
    }
  });

  it('names the commands for a snapshot whose VM is gone', async () => {
    const harness = await createHarness({
      client: {
        listProjectSnapshots: () =>
          Promise.resolve([snapshot({ vm_deleted: true })])
      }
    });

    const error = await failureOf(harness.run(['restore', '9001', '--force']));

    expect(error.message).toBe("The snapshot's VM no longer exists.");
    expect(error.suggestion).toBe(
      'Launch a VM from it with `e2ectl tir vm create --snapshot-id 9001`, or delete it with `e2ectl tir vm snapshot delete 9001`.'
    );
  });

  it('maps the API refusals of a restore', async () => {
    const cases: [ReturnType<typeof apiError>, string][] = [
      [
        apiError(400, 'Snapshot is not ready to restore.'),
        'TIR_VM_SNAPSHOT_NOT_READY'
      ],
      [
        apiError(
          412,
          'This snapshot no longer exists on the cluster and has not been copied to object storage, so there is nothing left to restore from.'
        ),
        'TIR_VM_SNAPSHOT_GONE'
      ],
      [
        apiError(
          400,
          'The VM must be stopped before restoring an offsite backup in place.'
        ),
        'TIR_VM_SNAPSHOT_VM_NOT_STOPPED'
      ],
      [
        apiError(400, 'An offsite restore is already in progress for this VM.'),
        'TIR_VM_SNAPSHOT_RESTORE_IN_PROGRESS'
      ],
      [
        apiError(
          400,
          'The selected backup is not in a restorable (ready) state.'
        ),
        'TIR_VM_SNAPSHOT_NOT_READY'
      ],
      [
        apiError(400, 'An offsite backup is already in progress for this VM.'),
        'TIR_VM_SNAPSHOT_BUSY'
      ]
    ];
    for (const [failure, code] of cases) {
      const harness = await createHarness({
        client: { restoreSnapshot: () => Promise.reject(failure) }
      });
      const error = await failureOf(
        harness.run(['restore', '9001', '--force'])
      );
      expect(error.code).toBe(code);
      expect(error.exitCode).toBe(1);
      expect(`${error.message} ${error.suggestion ?? ''}`).not.toMatch(
        /offsite|backup|cluster/i
      );
    }
    const stopped = await createHarness({
      client: {
        restoreSnapshot: () =>
          Promise.reject(
            apiError(
              400,
              'The VM must be stopped before restoring an offsite backup in place.'
            )
          )
      }
    });
    const error = await failureOf(stopped.run(['restore', '9001', '--force']));
    expect(error.suggestion).toBe(
      'Stop it with `e2ectl tir vm stop 4102 --wait`, then try again.'
    );
  });

  it('waits on the restore run until it is restored', async () => {
    const reads = [[], [RESTORE], [RESTORED, RESTORE]];
    const harness = await createHarness({
      client: {
        listRestores: vi.fn(() => Promise.resolve(reads.shift() ?? []))
      }
    });

    const document = await harness.run([
      'restore',
      '9001',
      '--force',
      '--wait'
    ]);

    expect(document).toEqual({
      action: 'snapshot-restore',
      cancelled: false,
      item: {
        error: null,
        finished_at: '2026-12-08T10:01:12Z',
        mode: 'in_place',
        progress: {
          elapsed_seconds: 4,
          message: 'Rebuilding the disk',
          percent: 100,
          percent_is_measured: false,
          reason: null,
          stage: 'done',
          status: 'restored'
        },
        restore_id: 7001,
        snapshot_id: 9001,
        started_at: '2026-12-08T10:00:00Z',
        status: 'restored',
        tier: 'local',
        vm_id: 4102
      },
      restore_id: 7001,
      snapshot_id: 9001,
      vm_id: 4102,
      waited: true
    });
    expect(harness.stderr.buffer).toBe(
      'Restore 7001: restoring\nRestore 7001: done\n'
    );
  });

  it('prints how long a waited restore took', async () => {
    const reads = [[], [RESTORED]];
    const harness = await createHarness({
      client: {
        listRestores: vi.fn(() => Promise.resolve(reads.shift() ?? []))
      }
    });

    expect(
      await harness.run(['restore', '9001', '--force', '--wait'], {
        json: false
      })
    ).toBe(
      'VM 4102 restored from snapshot 9001, in 1m 12s; check `e2ectl tir vm get 4102` for its state.\n'
    );
  });

  it('stops on a failed restore with its reason and the run done', async () => {
    const reads = [
      [],
      [
        {
          ...RESTORE,
          error: 'Not enough capacity in the region.',
          status: 'failed'
        }
      ]
    ];
    const harness = await createHarness({
      client: {
        listRestores: vi.fn(() => Promise.resolve(reads.shift() ?? []))
      }
    });

    const error = await failureOf(
      harness.run(['restore', '9001', '--force', '--wait'])
    );

    expect(error.code).toBe('TIR_VM_SNAPSHOT_RESTORE_FAILED');
    expect(error.message).toBe(
      'Restoring VM 4102 from snapshot 9001 failed: Not enough capacity in the region.'
    );
    expect(error.suggestion).toContain('e2ectl tir vm get 4102');
    expect(error.doneIds).toEqual([7001]);
  });

  it('times out with the restore text', async () => {
    const reads = [[]];
    const harness = await createHarness({
      client: {
        listRestores: vi.fn(() => Promise.resolve(reads.shift() ?? [RESTORE]))
      }
    });

    const error = await failureOf(
      harness.run([
        'restore',
        '9001',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.message).toBe(
      'VM 4102 is still restoring from snapshot 9001 and stays offline until it finishes.'
    );
    expect(error.doneIds).toEqual([7001]);
  });

  it('fails the wait when the run is not listed', async () => {
    const harness = await createHarness();

    const error = await failureOf(
      harness.run(['restore', '9001', '--force', '--wait'])
    );

    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.doneIds).toEqual([7001]);
  });
});

describe('tir vm snapshot schedule get', () => {
  it('reads the defaults of a never-configured VM from the top-level fields', async () => {
    const harness = await createHarness();

    expect(await harness.run(['schedule', 'get', '4102'])).toEqual({
      action: 'snapshot-schedule-get',
      item: {
        cron: '0 */6 * * *',
        enabled: false,
        last_run_at: null,
        next_run_at: null,
        retention: 7,
        timezone: 'IST'
      },
      vm_id: 4102
    });
    expect(
      await harness.run(['schedule', 'get', '4102'], { json: false })
    ).toBe(
      'Enabled: off\nCron: 0 */6 * * *\nTimezone: IST\nKeep: 7\nLast run: —\nNext run: —\n'
    );
  });

  it('shows a saved schedule', async () => {
    const harness = await createHarness({
      client: {
        getSchedule: () =>
          Promise.resolve({
            ...SCHEDULE,
            snapshot_enabled: true,
            snapshot_last_run_at: '2026-12-08T20:30:00Z',
            snapshot_next_run_at: '2026-12-09T20:30:00Z',
            snapshot_schedule_cron: '0 2 * * *'
          })
      }
    });

    expect(
      await harness.run(['schedule', 'get', '4102'], { json: false })
    ).toBe(
      'Enabled: yes\nCron: 0 2 * * *\nTimezone: IST\nKeep: 7\nLast run: 2026-12-08T20:30:00Z\nNext run: 2026-12-09T20:30:00Z\n'
    );
  });

  it('names the VM when the schedule route cannot find it', async () => {
    const harness = await createHarness({
      client: {
        getSchedule: () =>
          Promise.reject(apiError(404, 'Invalid Request! Compute not found'))
      }
    });

    const error = await failureOf(harness.run(['schedule', 'get', '4102']));

    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.message).toBe('VM 4102 was not found in this project.');
    expect(error.suggestion).toBe('Run `e2ectl tir vm list`.');
  });

  it('refuses a container', async () => {
    const harness = await createHarness({
      vm: () => Promise.resolve(vm({ kind: 'container' }))
    });

    expect(
      (await failureOf(harness.run(['schedule', 'get', '4102']))).code
    ).toBe('TIR_IS_CONTAINER');
  });
});

describe('tir vm snapshot schedule update', () => {
  const enabled = (overrides: Record<string, unknown> = {}) => ({
    ...SCHEDULE,
    snapshot_enabled: true,
    snapshot_retention_count: 30,
    snapshot_schedule_cron: '0 2 * * *',
    ...overrides
  });
  const scheduled = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      snapshot({ id: 9100 + index, snapshot_type: 'scheduled' })
    );

  it('turns it on with --cron and keeps the stored retention', async () => {
    const harness = await createHarness({
      client: {
        getSchedule: () =>
          Promise.resolve({ ...SCHEDULE, snapshot_retention_count: 30 })
      }
    });

    const document = await harness.run([
      'schedule',
      'update',
      '4102',
      '--cron',
      '0 3 * * *'
    ]);

    expect(harness.client.updateSchedule).toHaveBeenCalledWith(4102, {
      snapshot_enabled: true,
      snapshot_retention_count: 30,
      snapshot_schedule_cron: '0 3 * * *'
    });
    expect(document).toMatchObject({
      action: 'snapshot-schedule-update',
      cancelled: false,
      changed: true,
      item: {
        cron: '0 3 * * *',
        enabled: true,
        retention: 30,
        timezone: 'IST'
      },
      vm_id: 4102,
      waited: false
    });
  });

  it('keeps the stored cron when only --retention changes', async () => {
    const harness = await createHarness({
      client: { getSchedule: () => Promise.resolve(enabled()) }
    });

    const output = await harness.run(
      ['schedule', 'update', '4102', '--retention', '10'],
      { json: false }
    );

    expect(harness.client.updateSchedule).toHaveBeenCalledWith(4102, {
      snapshot_enabled: true,
      snapshot_retention_count: 10,
      snapshot_schedule_cron: '0 2 * * *'
    });
    expect(output).toBe(
      'Automatic snapshots enabled: `0 2 * * *` IST, keeping 10.\n'
    );
  });

  it('needs --cron to turn it on', async () => {
    const harness = await createHarness();

    const error = await failureOf(
      harness.run(['schedule', 'update', '4102', '--retention', '10'])
    );

    expect(error.message).toBe('Give `--cron` to turn automatic snapshots on.');
    expect(error.exitCode).toBe(2);
  });

  it('echoes the stored values when turning it off', async () => {
    const harness = await createHarness({
      client: { getSchedule: () => Promise.resolve(enabled()) }
    });

    const output = await harness.run(
      ['schedule', 'update', '4102', '--disable'],
      {
        json: false
      }
    );

    expect(harness.client.updateSchedule).toHaveBeenCalledWith(4102, {
      snapshot_enabled: false,
      snapshot_retention_count: 30,
      snapshot_schedule_cron: '0 2 * * *'
    });
    expect(output).toBe(
      'Automatic snapshots turned off. Existing snapshots are kept.\n'
    );
  });

  it('changes nothing when it is already that', async () => {
    const off = await createHarness();
    expect(
      await off.run(['schedule', 'update', '4102', '--disable'])
    ).toMatchObject({
      changed: false
    });

    const same = await createHarness({
      client: { getSchedule: () => Promise.resolve(enabled()) }
    });
    const output = await same.run(
      [
        'schedule',
        'update',
        '4102',
        '--cron',
        '0  2 * * *',
        '--retention',
        '30'
      ],
      { json: false }
    );
    expect(output).toBe(
      'Automatic snapshots for VM 4102 already have that; nothing changed.\n'
    );
    expect(off.client.updateSchedule).not.toHaveBeenCalled();
    expect(same.client.updateSchedule).not.toHaveBeenCalled();
  });

  it('asks before a lower retention deletes scheduled snapshots', async () => {
    const harness = await createHarness({
      client: {
        getSchedule: () => Promise.resolve(enabled()),
        listVmSnapshots: () =>
          Promise.resolve([
            ...scheduled(5),
            snapshot(),
            pending({ snapshot_type: 'scheduled' })
          ])
      },
      confirm: false,
      interactive: true
    });

    const output = await harness.run(
      ['schedule', 'update', '4102', '--retention', '3'],
      {
        json: false
      }
    );

    expect(harness.confirm).toHaveBeenCalledWith(
      'The next scheduled run deletes the 2 oldest scheduled snapshots. Continue?'
    );
    expect(output).toBe('Cancelled; nothing changed.\n');
    expect(harness.client.updateSchedule).not.toHaveBeenCalled();

    const json = await createHarness({
      client: {
        getSchedule: () => Promise.resolve(enabled()),
        listVmSnapshots: () => Promise.resolve(scheduled(2))
      }
    });
    const error = await failureOf(
      json.run(['schedule', 'update', '4102', '--retention', '1'])
    );
    expect(error.code).toBe('CONFIRMATION_REQUIRED');
    expect(error.details).toEqual([
      'The next scheduled run deletes the 1 oldest scheduled snapshot. Continue?'
    ]);

    await json.run([
      'schedule',
      'update',
      '4102',
      '--retention',
      '1',
      '--force'
    ]);
    expect(json.client.updateSchedule).toHaveBeenCalled();
  });

  it('gates only a first schedule on the VM status and plan', async () => {
    const waiting = await createHarness({
      vm: () => Promise.resolve(vm({ status: 'waiting' }))
    });
    expect(
      (
        await failureOf(
          waiting.run(['schedule', 'update', '4102', '--cron', '0 2 * * *'])
        )
      ).code
    ).toBe('TIR_VM_SNAPSHOT_VM_STATE');

    const plan = await createHarness({
      vm: () => Promise.resolve(vm({ is_snapshot_allowed: false }))
    });
    expect(
      (
        await failureOf(
          plan.run(['schedule', 'update', '4102', '--cron', '0 2 * * *'])
        )
      ).code
    ).toBe('TIR_VM_SNAPSHOT_PLAN_UNSUPPORTED');

    const editing = await createHarness({
      client: { getSchedule: () => Promise.resolve(enabled()) },
      vm: () => Promise.resolve(vm({ status: 'waiting' }))
    });
    await editing.run(['schedule', 'update', '4102', '--cron', '0 4 * * *']);
    expect(editing.client.updateSchedule).toHaveBeenCalled();
  });

  it('refuses in recovery mode, also to turn it off', async () => {
    const harness = await createHarness({
      client: { getSchedule: () => Promise.resolve(enabled()) },
      vm: () => Promise.resolve(vm({ rescue_mode: true }))
    });

    const error = await failureOf(
      harness.run(['schedule', 'update', '4102', '--disable'])
    );

    expect(error.code).toBe('TIR_VM_RECOVERY_MODE');
    expect(harness.client.updateSchedule).not.toHaveBeenCalled();
  });

  it('refuses a bad mode, cron or retention before any call', async () => {
    const harness = await createHarness();

    for (const args of [
      [],
      ['--disable', '--cron', '0 2 * * *'],
      ['--cron', '0 2 * *'],
      ['--cron', '60 2 * * *'],
      ['--cron', '5/10 * * * *'],
      ['--cron', '*/0 * * * *'],
      ['--cron', '*/60 * * * *'],
      ['--cron', '5-1 * * * *'],
      ['--cron', '1/2/3 * * * *'],
      ['--cron', 'a b c d e'],
      ['--retention', '0'],
      ['--retention', '61'],
      ['--retention', 'seven']
    ]) {
      const error = await failureOf(
        harness.run(['schedule', 'update', '4102', ...args])
      );
      expect(error.exitCode).toBe(2);
    }
    expect(harness.getNotebook).not.toHaveBeenCalled();
  });

  it('accepts the full cron grammar', async () => {
    const harness = await createHarness();

    for (const cron of [
      '*/15 0-23/2 1,15 1-12 0-7',
      '0 2 * * 0',
      '0 */6 * * *'
    ]) {
      await harness.run(['schedule', 'update', '4102', '--cron', cron]);
    }
    expect(harness.client.updateSchedule).toHaveBeenCalledTimes(3);
  });

  it('maps the API refusals of a save', async () => {
    const cases: [ReturnType<typeof apiError>, string, number][] = [
      [
        apiError(
          503,
          'Could not apply the snapshot schedule for VM 4102; nothing was changed.',
          {
            code: 'TIR_WRITE_UNCERTAIN'
          }
        ),
        'TIR_VM_SNAPSHOT_SCHEDULE_UNAVAILABLE',
        1
      ],
      [
        apiError(
          412,
          "Automatic snapshots can't be enabled for this VM: no class"
        ),
        'TIR_VM_SNAPSHOT_UNAVAILABLE',
        1
      ],
      [
        apiError(400, {
          snapshot_retention_count: [
            'snapshot_retention_count must be between 1 and 60.'
          ]
        }),
        'USAGE',
        2
      ],
      [
        apiError(500, '<html>oops</html>', { code: 'TIR_WRITE_UNCERTAIN' }),
        'TIR_WRITE_UNCERTAIN',
        1
      ]
    ];
    for (const [failure, code, exitCode] of cases) {
      const harness = await createHarness({
        client: { updateSchedule: () => Promise.reject(failure) }
      });
      const error = await failureOf(
        harness.run(['schedule', 'update', '4102', '--cron', '0 2 * * *'])
      );
      expect(error.code).toBe(code);
      expect(error.exitCode).toBe(exitCode);
      expect(error.message).not.toMatch(/snapshot_retention_count/);
    }
  });
});
