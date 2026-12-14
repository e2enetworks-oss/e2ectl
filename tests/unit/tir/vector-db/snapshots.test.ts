import {
  apiError,
  createHarness,
  DETAIL,
  fakeClient,
  SNAPSHOTS
} from './harness.js';

function failureOf(promise: Promise<unknown>): Promise<{
  code: string;
  doneIds?: number[];
  exitCode: number;
  message: string;
  suggestion?: string;
}> {
  return promise.then(
    () => {
      throw new Error('Expected the command to fail.');
    },
    (error: unknown) => error as never
  );
}

function snapshotWith(
  overrides: Partial<(typeof SNAPSHOTS)[number]>
): (typeof SNAPSHOTS)[number] {
  return { ...SNAPSHOTS[1]!, ...overrides };
}

describe('tir vector-db snapshot list', () => {
  it('lists newest first with the synthetic name and restoring flag', async () => {
    const harness = await createHarness({
      client: fakeClient({
        listSnapshots: () =>
          Promise.resolve([
            snapshotWith({ id: 9001, status: 'Created' }),
            snapshotWith({
              id: 9003,
              restoring_status: true,
              status: 'Created'
            }),
            snapshotWith({ id: 9002, status: 'Failed' })
          ])
      })
    });
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'snapshot',
      'list',
      '7001'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'snapshot-list',
      items: [
        {
          id: 9003,
          name: 'Snapshot-9003',
          restoring: true,
          snapshot_time: '2026-12-08T10:00:00Z',
          status: 'created'
        },
        {
          id: 9002,
          name: 'Snapshot-9002',
          restoring: false,
          snapshot_time: '2026-12-08T10:00:00Z',
          status: 'failed'
        },
        {
          id: 9001,
          name: 'Snapshot-9001',
          restoring: false,
          snapshot_time: '2026-12-08T10:00:00Z',
          status: 'created'
        }
      ],
      vector_db_id: 7001
    });
  });

  it('says so when there are none', async () => {
    const harness = await createHarness({
      client: fakeClient({ listSnapshots: () => Promise.resolve([]) })
    });
    const { stdout } = await harness.run([
      'tir',
      'vector-db',
      'snapshot',
      'list',
      '7001'
    ]);
    expect(stdout).toContain('No snapshots');
  });
});

describe('tir vector-db snapshot create', () => {
  const args = ['tir', 'vector-db', 'snapshot', 'create', '7001'];

  it('requires a running database', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' })
      })
    });
    await expect(harness.run(args)).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING'
    });
  });

  it('refuses a restore-failed database first', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () =>
          Promise.resolve({ ...DETAIL, status: 'Restore Failed' })
      })
    });
    await expect(harness.run(args)).rejects.toMatchObject({
      code: 'TIR_VECTOR_DB_RESTORE_FAILED'
    });
  });

  it('refuses when the gauge says there are no collections', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getGauge: () => Promise.resolve({ collections_total: '0' })
      })
    });
    await expect(harness.run(args)).rejects.toMatchObject({
      code: 'TIR_VECTOR_DB_NO_COLLECTIONS'
    });
    expect(harness.client.createSnapshot).not.toHaveBeenCalled();
  });

  it('proceeds when the gauge is blank or fails', async () => {
    const blank = await createHarness({
      client: fakeClient({
        getGauge: () => Promise.resolve({ collections_total: '' })
      })
    });
    await blank.run(args);
    expect(blank.client.createSnapshot).toHaveBeenCalledWith(7001);

    const failed = await createHarness({
      client: fakeClient({
        getGauge: () => Promise.reject(apiError(412, 'boom'))
      })
    });
    await failed.run(args);
    expect(failed.client.createSnapshot).toHaveBeenCalledWith(7001);
  });

  it('maps a no-collections refusal from the backend', async () => {
    const harness = await createHarness({
      client: fakeClient({
        createSnapshot: () =>
          Promise.reject(apiError(412, 'No Collection is present in cluster'))
      })
    });
    await expect(harness.run(args)).rejects.toMatchObject({
      code: 'TIR_VECTOR_DB_NO_COLLECTIONS'
    });
  });

  it('maps a snapshot-in-progress refusal', async () => {
    const harness = await createHarness({
      client: fakeClient({
        createSnapshot: () =>
          Promise.reject(
            apiError(400, 'Invalid request! Snapshot creation in progress.')
          )
      })
    });
    await expect(harness.run(args)).rejects.toMatchObject({
      code: 'TIR_VECTOR_DB_SNAPSHOT_IN_PROGRESS'
    });
  });

  it('warns without prompting, even under --json and no TTY', async () => {
    const harness = await createHarness({ interactive: false });
    const { stdout } = await harness.run(['--json', ...args]);

    expect(harness.client.createSnapshot).toHaveBeenCalledWith(7001);
    const body = JSON.parse(stdout) as {
      warnings: string[];
      [key: string]: unknown;
    };
    expect(body).toMatchObject({
      action: 'snapshot-create',
      items: [{ id: 9001, name: 'Snapshot-9001', status: 'creating' }],
      waited: false
    });
    expect(body.warnings[0]).toContain('billed by its size');
  });

  it('waits for the snapshot row to be created', async () => {
    let reads = 0;
    const harness = await createHarness({
      client: fakeClient({
        listSnapshots: () => {
          reads += 1;
          return Promise.resolve([
            snapshotWith({
              id: 9001,
              status: reads === 1 ? 'Creating' : 'Created'
            })
          ]);
        }
      })
    });
    const { stdout } = await harness.run(['--json', ...args, '--wait']);

    expect(JSON.parse(stdout)).toMatchObject({
      items: [{ id: 9001, status: 'created' }],
      waited: true
    });
    expect(reads).toBe(2);
  });

  it('fails with the snapshot id when it fails', async () => {
    const harness = await createHarness({
      client: fakeClient({
        listSnapshots: () =>
          Promise.resolve([snapshotWith({ id: 9001, status: 'Failed' })])
      })
    });
    const error = await failureOf(harness.run([...args, '--wait']));
    expect(error.code).toBe('TIR_VECTOR_DB_SNAPSHOT_FAILED');
    expect(error.doneIds).toContain(9001);
  });

  it('times out naming the snapshot', async () => {
    const harness = await createHarness({
      client: fakeClient({
        listSnapshots: () =>
          Promise.resolve([snapshotWith({ id: 9001, status: 'Creating' })])
      })
    });
    const error = await failureOf(
      harness.run([...args, '--wait', '--wait-timeout', '1s'])
    );
    expect(error).toMatchObject({ code: 'TIR_WAIT_TIMEOUT' });
    expect(error.doneIds).toContain(9001);
    expect(error.message).toContain('still being created');
  });
});

describe('tir vector-db snapshot restore', () => {
  const args = ['tir', 'vector-db', 'snapshot', 'restore', '7001', '9001'];

  it('requires a running database', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' })
      })
    });
    await expect(harness.run([...args, '--force'])).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING'
    });
  });

  it('refuses a snapshot that is not created', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'snapshot',
        'restore',
        '7001',
        '9002',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY' });
  });

  it('maps a missing snapshot', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'snapshot',
        'restore',
        '7001',
        '9999',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('asks before restoring and honours a refusal', async () => {
    const harness = await createHarness({ confirm: false });
    const { stdout } = await harness.run(args);

    expect(harness.client.restoreSnapshot).not.toHaveBeenCalled();
    expect(stdout).toContain('Restore cancelled');
  });

  it('restores and re-reads the database without --wait', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run(['--json', ...args, '--force']);

    expect(harness.client.restoreSnapshot).toHaveBeenCalledWith(7001, 9001);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'snapshot-restore',
      changed: true,
      snapshot_id: 9001,
      waited: false
    });
  });

  it('waits until running again', async () => {
    let reads = 0;
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: vi.fn(() => {
          reads += 1;
          return Promise.resolve({
            ...DETAIL,
            status:
              reads === 1 ? 'Running' : reads === 2 ? 'Restoring' : 'Running'
          });
        })
      })
    });
    const { stdout } = await harness.run([
      '--json',
      ...args,
      '--force',
      '--wait'
    ]);

    expect(JSON.parse(stdout)).toMatchObject({
      item: { status: 'running' },
      waited: true
    });
  });

  it('maps a restore-failed wait to the terminal code', async () => {
    let reads = 0;
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: vi.fn(() => {
          reads += 1;
          return Promise.resolve({
            ...DETAIL,
            status: reads === 1 ? 'Running' : 'Restore Failed'
          });
        })
      })
    });
    const error = await failureOf(harness.run([...args, '--force', '--wait']));
    expect(error.code).toBe('TIR_VECTOR_DB_RESTORE_FAILED');
    expect(error.doneIds).toContain(7001);
  });

  it('treats a baked restore failure as an uncertain write', async () => {
    const harness = await createHarness({
      client: fakeClient({
        restoreSnapshot: () =>
          Promise.reject(
            apiError(400, 'Snapshot Restoration Failed.', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
      })
    });
    const error = await failureOf(harness.run([...args, '--force']));
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toContain('restore may have started');
  });
});

describe('tir vector-db snapshot delete', () => {
  const args = ['tir', 'vector-db', 'snapshot', 'delete', '7001', '9001'];

  it('deletes a created snapshot with --force', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run(['--json', ...args, '--force']);

    expect(harness.client.deleteSnapshot).toHaveBeenCalledWith(7001, 9001);
    expect(JSON.parse(stdout)).toEqual({
      action: 'snapshot-delete',
      cancelled: false,
      snapshot_id: 9001,
      vector_db_id: 7001,
      waited: false
    });
  });

  it('cancels when the typed name is wrong', async () => {
    const harness = await createHarness({ typed: '9001' });
    const { stdout } = await harness.run(args);
    expect(harness.client.deleteSnapshot).not.toHaveBeenCalled();
    expect(stdout).toContain('Deletion cancelled');
  });

  it('deletes once the snapshot name is typed', async () => {
    const harness = await createHarness({ typed: 'Snapshot-9001' });
    await harness.run(args);
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Type the snapshot name to confirm (Snapshot-9001)'
      )
    );
    expect(harness.client.deleteSnapshot).toHaveBeenCalledWith(7001, 9001);
  });

  it('deletes while the database is stopped, with no status gate', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' })
      })
    });
    await harness.run(['--json', ...args, '--force']);
    expect(harness.client.deleteSnapshot).toHaveBeenCalledWith(7001, 9001);
  });

  it.each([['Creating'], ['Failed']])(
    'refuses a snapshot that is %s',
    async (status) => {
      const harness = await createHarness({
        client: fakeClient({
          listSnapshots: () =>
            Promise.resolve([snapshotWith({ id: 9001, status })])
        })
      });
      await expect(harness.run([...args, '--force'])).rejects.toMatchObject({
        code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY'
      });
      expect(harness.client.deleteSnapshot).not.toHaveBeenCalled();
    }
  );

  it('refuses a snapshot that is being restored', async () => {
    const harness = await createHarness({
      client: fakeClient({
        listSnapshots: () =>
          Promise.resolve([
            snapshotWith({
              id: 9001,
              restoring_status: true,
              status: 'Created'
            })
          ])
      })
    });
    await expect(harness.run([...args, '--force'])).rejects.toMatchObject({
      code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY'
    });
  });

  it('maps a missing snapshot', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'snapshot',
        'delete',
        '7001',
        '9999',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('maps a backend deletion refusal', async () => {
    const harness = await createHarness({
      client: fakeClient({
        deleteSnapshot: () =>
          Promise.reject(
            apiError(400, 'Invalid request! Snapshot Deletion Failed')
          )
      })
    });
    await expect(harness.run([...args, '--force'])).rejects.toMatchObject({
      code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY'
    });
  });
});

describe('tir vector-db snapshot errors', () => {
  it('treats a key-store 412 on create as an uncertain write', async () => {
    const harness = await createHarness({
      client: fakeClient({
        createSnapshot: () =>
          Promise.reject(
            apiError(
              412,
              "We couldn't complete your request right now. Please try again in a few minutes.",
              { code: 'TIR_WRITE_UNCERTAIN' }
            )
          )
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'snapshot', 'create', '7001'])
    );
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toContain('snapshot may have been started');
  });

  it('maps a raced not-created refusal on restore', async () => {
    const harness = await createHarness({
      client: fakeClient({
        restoreSnapshot: () =>
          Promise.reject(apiError(400, 'Invalid request! Snapshot Not Created'))
      })
    });
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'snapshot',
        'restore',
        '7001',
        '9001',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY' });
  });
});
