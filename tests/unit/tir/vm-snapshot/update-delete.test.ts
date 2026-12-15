import {
  apiError,
  createHarness,
  failureOf,
  group,
  snapshot,
  vm
} from './harness.js';

describe('tir vm snapshot update', () => {
  it('renames through the VM route and returns the saved snapshot', async () => {
    const harness = await createHarness();

    const document = await harness.run([
      'update',
      '9001',
      '--name',
      'before-db'
    ]);

    expect(harness.client.renameSnapshot).toHaveBeenCalledWith(
      4102,
      9001,
      'before-db'
    );
    expect(document).toMatchObject({
      action: 'snapshot-update',
      changed: true,
      item: { id: 9001, name: 'before-db' },
      snapshot_id: 9001,
      waited: false
    });
    expect(document).not.toHaveProperty('item.launched_vms');
    expect(
      await harness.run(['update', '9001', '--name', 'x2'], { json: false })
    ).toBe('Renamed snapshot 9001 to x2.\n');
  });

  it('changes nothing when the name is the same', async () => {
    const harness = await createHarness();

    const document = await harness.run([
      'update',
      '9001',
      '--name',
      'pre-upgrade'
    ]);

    expect(document).toMatchObject({
      changed: false,
      item: { name: 'pre-upgrade' }
    });
    expect(harness.client.renameSnapshot).not.toHaveBeenCalled();
    expect(harness.getNotebook).not.toHaveBeenCalled();
    expect(
      await harness.run(['update', '9001', '--name', 'pre-upgrade'], {
        json: false
      })
    ).toBe('Snapshot 9001 is already named pre-upgrade; nothing changed.\n');
  });

  it('refuses a bad name, an unknown snapshot and a deleted VM', async () => {
    const harness = await createHarness({
      client: {
        listProjectSnapshots: () =>
          Promise.resolve([snapshot({ id: 9002, vm_deleted: true })])
      }
    });

    expect(
      (await failureOf(harness.run(['update', '9001', '--name', 'a b'])))
        .exitCode
    ).toBe(2);
    expect(
      (await failureOf(harness.run(['update', '9001', '--name', 'ok']))).code
    ).toBe('TIR_NOT_FOUND');
    const gone = await failureOf(
      harness.run(['update', '9002', '--name', 'ok'])
    );
    expect(gone.code).toBe('TIR_VM_SNAPSHOT_VM_GONE');
    expect(gone.message).toBe(
      'The source VM no longer exists, so this snapshot cannot be renamed.'
    );
  });

  it('refuses in recovery mode and maps a 404 from the API', async () => {
    const rescue = await createHarness({
      vm: () => Promise.resolve(vm({ rescue_mode: true }))
    });
    expect(
      (await failureOf(rescue.run(['update', '9001', '--name', 'ok']))).code
    ).toBe('TIR_VM_RECOVERY_MODE');

    const missing = await createHarness({
      client: {
        renameSnapshot: () =>
          Promise.reject(apiError(404, 'Snapshot not found.'))
      }
    });
    const error = await failureOf(
      missing.run(['update', '9001', '--name', 'ok'])
    );
    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.message).toBe('Snapshot 9001 was not found in this project.');
  });
});

describe('tir vm snapshot delete', () => {
  it('asks for the snapshot name, deletes through the project route and keeps the API message', async () => {
    const harness = await createHarness({
      interactive: true,
      typed: 'pre-upgrade'
    });

    const output = await harness.run(['delete', '9001'], { json: false });

    expect(harness.prompt).toHaveBeenCalledWith(
      "Delete snapshot pre-upgrade (9001)? This cannot be undone. Snapshots share data with the VM's disk, so deleting one may free less space than its size suggests. Continue?\nType the snapshot name to confirm (pre-upgrade): "
    );
    expect(harness.client.deleteSnapshot).toHaveBeenCalledWith(9001);
    expect(output).toBe('Deleted snapshot 9001.\n');
    expect(harness.getNotebook).not.toHaveBeenCalled();
  });

  it('changes nothing when a wrong name is typed', async () => {
    const harness = await createHarness({
      interactive: true,
      typed: 'pre-upgrad'
    });

    expect(await harness.run(['delete', '9001'], { json: false })).toBe(
      'Deletion cancelled.\n'
    );
    expect(harness.client.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('needs --force without a terminal', async () => {
    const harness = await createHarness();

    const error = await failureOf(harness.run(['delete', '9001']));

    expect(error.code).toBe('CONFIRMATION_REQUIRED');
    expect(error.exitCode).toBe(2);
    expect(harness.client.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('deletes a snapshot whose VM is gone, with --force', async () => {
    const harness = await createHarness({
      client: {
        deleteSnapshot: () =>
          Promise.resolve(
            'Snapshot record deleted (source VM no longer exists)'
          ),
        listProjectSnapshots: () =>
          Promise.resolve([snapshot({ vm_deleted: true, vm_id: null })])
      }
    });

    expect(await harness.run(['delete', '9001', '--force'])).toEqual({
      action: 'snapshot-delete',
      cancelled: false,
      message: 'Snapshot record deleted (source VM no longer exists)',
      snapshot_id: 9001,
      waited: false
    });
    expect(
      await harness.run(['delete', '9001', '--force'], { json: false })
    ).toBe('Deleted snapshot 9001 (its VM no longer exists).\n');
  });

  it('warns when a live Auto Scaling Group was created from the snapshot', async () => {
    const sentence =
      'Auto Scaling Group web-pool (501) was created from this snapshot; it cannot be relaunched without it.';
    const harness = await createHarness({
      groups: () =>
        Promise.resolve([
          group(),
          group({ backup_snapshot_id: 9002, id: 502, name: 'other' }),
          group({ id: 503, name: 'leaving', status: 'Deleting' })
        ]),
      interactive: true,
      typed: 'pre-upgrade'
    });

    await harness.run(['delete', '9001'], { json: false });
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining(`${sentence} Continue?`)
    );
    expect(harness.stderr.buffer).toContain(sentence);

    const document = await harness.run(['delete', '9001', '--force']);
    expect(document).toMatchObject({ cancelled: false, warnings: [sentence] });
    expect(harness.client.deleteSnapshot).toHaveBeenCalledTimes(2);
  });

  it('adds no warning for a group made from another snapshot', async () => {
    const harness = await createHarness({
      groups: () => Promise.resolve([group({ backup_snapshot_id: 8801 })])
    });

    expect(await harness.run(['delete', '9001', '--force'])).not.toHaveProperty(
      'warnings'
    );
  });

  it('still deletes when the groups cannot be read', async () => {
    const harness = await createHarness({
      groups: () => Promise.reject(apiError(503, 'busy', { exitCode: 5 }))
    });

    await harness.run(['delete', '9001', '--force']);

    expect(harness.stderr.buffer).toBe(
      'Could not check whether an Auto Scaling Group was created from this snapshot.\n'
    );
    expect(harness.client.deleteSnapshot).toHaveBeenCalled();
  });

  it('refuses an unknown snapshot', async () => {
    const harness = await createHarness();

    const error = await failureOf(harness.run(['delete', '9009', '--force']));

    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.suggestion).toBe('Run `e2ectl tir vm snapshot list`.');
  });

  it('treats a failed platform delete as uncertain and hides its words', async () => {
    const harness = await createHarness({
      client: {
        deleteSnapshot: () =>
          Promise.reject(
            apiError(412, 'Failed to delete snapshot on the platform.', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
      }
    });

    const error = await failureOf(harness.run(['delete', '9001', '--force']));

    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toBe('The snapshot delete may not have completed.');
    expect(error.suggestion).toBe(
      'Check `e2ectl tir vm snapshot list` before trying again.'
    );
    expect(error.details).toEqual([]);
  });

  it('keeps the shared lock code for a locked source VM', async () => {
    const harness = await createHarness({
      client: {
        deleteSnapshot: () =>
          Promise.reject(
            apiError(
              403,
              'VM actions are currently disabled for this instance by the administrator.',
              {
                code: 'TIR_LOCKED'
              }
            )
          )
      }
    });

    const error = await failureOf(harness.run(['delete', '9001', '--force']));

    expect(error.code).toBe('TIR_LOCKED');
  });
});
