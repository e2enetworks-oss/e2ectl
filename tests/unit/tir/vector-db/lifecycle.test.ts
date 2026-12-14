import { apiError, createHarness, DETAIL, fakeClient } from './harness.js';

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

describe('tir vector-db start', () => {
  it('starts a stopped database and re-reads it', async () => {
    let reads = 0;
    const client = fakeClient({
      getVectorDb: vi.fn(() => {
        reads += 1;
        return Promise.resolve({
          ...DETAIL,
          status: reads === 1 ? 'Stopped' : 'Running'
        });
      })
    });
    const harness = await createHarness({ client });
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'start',
      '7001'
    ]);

    expect(client.startVectorDb).toHaveBeenCalledWith(7001);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'start',
      changed: true,
      item: { status: 'running' },
      waited: false
    });
  });

  it('leaves a running or deploying database alone', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'start',
      '7001'
    ]);

    expect(harness.client.startVectorDb).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toMatchObject({ changed: false, waited: false });
  });

  it('refuses to start one that is neither stopped nor running', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Restoring' })
      })
    });
    await expect(
      harness.run(['tir', 'vector-db', 'start', '7001'])
    ).rejects.toMatchObject({ code: 'TIR_VECTOR_DB_NOT_STOPPED' });
  });

  it('maps inventory and credit refusals on start', async () => {
    const inventory = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' }),
        startVectorDb: () =>
          Promise.reject(
            apiError(
              412,
              'Inventory temporarily unavailable. Please try again after some time.'
            )
          )
      })
    });
    await expect(
      inventory.run(['tir', 'vector-db', 'start', '7001'])
    ).rejects.toMatchObject({ code: 'TIR_NO_CAPACITY' });

    const credit = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' }),
        startVectorDb: () =>
          Promise.reject(
            apiError(
              412,
              'Insufficient Credits! Please buy additional 10 credits'
            )
          )
      })
    });
    await expect(
      credit.run(['tir', 'vector-db', 'start', '7001'])
    ).rejects.toMatchObject({ code: 'TIR_INSUFFICIENT_CREDIT' });
  });

  it('treats a baked start failure as an uncertain write', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' }),
        startVectorDb: () =>
          Promise.reject(
            apiError(412, 'Failed to start Vector DB.', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'start', '7001'])
    );
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toContain('may have started');
  });

  it('waits until running and maps restore-failed', async () => {
    let reads = 0;
    const running = await createHarness({
      client: fakeClient({
        getVectorDb: vi.fn(() => {
          reads += 1;
          return Promise.resolve(
            reads === 1
              ? { ...DETAIL, status: 'Stopped' }
              : { ...DETAIL, status: reads === 2 ? 'Deploying' : 'Running' }
          );
        })
      })
    });
    const { stdout } = await running.run([
      '--json',
      'tir',
      'vector-db',
      'start',
      '7001',
      '--wait'
    ]);
    expect(JSON.parse(stdout)).toMatchObject({ waited: true });

    let failedReads = 0;
    const failed = await createHarness({
      client: fakeClient({
        getVectorDb: vi.fn(() => {
          failedReads += 1;
          return Promise.resolve({
            ...DETAIL,
            status: failedReads === 1 ? 'Stopped' : 'Restore Failed'
          });
        })
      })
    });
    const error = await failureOf(
      failed.run(['tir', 'vector-db', 'start', '7001', '--wait'])
    );
    expect(error.code).toBe('TIR_VECTOR_DB_RESTORE_FAILED');
    expect(error.doneIds).toContain(7001);
  });
});

describe('tir vector-db stop', () => {
  it('stops a running database and re-reads it', async () => {
    let reads = 0;
    const client = fakeClient({
      getVectorDb: vi.fn(() => {
        reads += 1;
        return Promise.resolve({
          ...DETAIL,
          status: reads === 1 ? 'Running' : 'Stopped'
        });
      })
    });
    const harness = await createHarness({ client });
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'stop',
      '7001'
    ]);

    expect(client.stopVectorDb).toHaveBeenCalledWith(7001);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'stop',
      changed: true,
      item: { status: 'stopped' }
    });
  });

  it('leaves a stopped or stopping database alone', async () => {
    for (const status of ['Stopped', 'Stopping']) {
      const harness = await createHarness({
        client: fakeClient({
          getVectorDb: () => Promise.resolve({ ...DETAIL, status })
        })
      });
      const { stdout } = await harness.run([
        '--json',
        'tir',
        'vector-db',
        'stop',
        '7001'
      ]);
      expect(JSON.parse(stdout)).toMatchObject({ changed: false });
      expect(harness.client.stopVectorDb).not.toHaveBeenCalled();
    }
  });

  it('refuses to stop a deploying database', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Deploying' })
      })
    });
    await expect(
      harness.run(['tir', 'vector-db', 'stop', '7001'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('maps a snapshot-in-progress refusal on stop', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Running' }),
        stopVectorDb: () =>
          Promise.reject(
            apiError(412, 'Invalid request! Snapshot creation in progress.')
          )
      })
    });
    await expect(
      harness.run(['tir', 'vector-db', 'stop', '7001'])
    ).rejects.toMatchObject({ code: 'TIR_VECTOR_DB_SNAPSHOT_IN_PROGRESS' });
  });

  it('waits until stopped', async () => {
    let reads = 0;
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: vi.fn(() => {
          reads += 1;
          return Promise.resolve({
            ...DETAIL,
            status:
              reads === 1 ? 'Running' : reads === 2 ? 'Stopping' : 'Stopped'
          });
        })
      })
    });
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'stop',
      '7001',
      '--wait'
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'stop',
      item: { status: 'stopped' },
      waited: true
    });
  });

  it('times out with the id done', async () => {
    // The first read must see Running so stop is sent; the wait then polls.
    let reads = 0;
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: vi.fn(() => {
          reads += 1;
          return Promise.resolve({
            ...DETAIL,
            status: reads === 1 ? 'Running' : 'Stopping'
          });
        })
      })
    });
    const error = await failureOf(
      harness.run([
        'tir',
        'vector-db',
        'stop',
        '7001',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );
    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toContain(7001);
  });
});

describe('tir vector-db delete', () => {
  it('deletes with --force and stops billing', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'delete',
      '7001',
      '--force'
    ]);

    expect(harness.client.deleteVectorDb).toHaveBeenCalledWith(7001);
    expect(JSON.parse(stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      vector_db_id: 7001,
      waited: false
    });
  });

  it('cancels when the typed name is wrong', async () => {
    const harness = await createHarness({ typed: 'qdrant' });
    const { stdout } = await harness.run([
      'tir',
      'vector-db',
      'delete',
      '7001'
    ]);

    expect(harness.client.deleteVectorDb).not.toHaveBeenCalled();
    expect(stdout).toContain('Deletion cancelled');
  });

  it('deletes once the name is typed', async () => {
    const harness = await createHarness({ typed: 'qdrant-search' });
    await harness.run(['tir', 'vector-db', 'delete', '7001']);

    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Type the vector database name to confirm (qdrant-search)'
      )
    );
    expect(harness.client.deleteVectorDb).toHaveBeenCalledWith(7001);
  });

  it('needs --force when it cannot prompt', async () => {
    const harness = await createHarness({ interactive: false });
    await expect(
      harness.run(['tir', 'vector-db', 'delete', '7001'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(harness.client.deleteVectorDb).not.toHaveBeenCalled();
  });

  it('falls back to the list row when the detail GET answers 412', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () =>
          Promise.reject(
            apiError(
              412,
              "We couldn't complete your request right now. Please try again in a few minutes.",
              { code: 'API_REQUEST_FAILED', exitCode: 5 }
            )
          )
      })
    });
    await harness.run(['tir', 'vector-db', 'delete', '7001', '--force']);

    expect(harness.client.listVectorDbs).toHaveBeenCalled();
    expect(harness.client.deleteVectorDb).toHaveBeenCalledWith(7001);
  });

  it('still deletes when both the detail and the list fail', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () =>
          Promise.reject(
            apiError(412, "We couldn't complete your request right now.", {
              code: 'API_REQUEST_FAILED',
              exitCode: 5
            })
          ),
        listVectorDbs: () =>
          Promise.reject(apiError(412, 'Error while fetching VectorDB details'))
      })
    });
    await harness.run(['tir', 'vector-db', 'delete', '7001', '--force']);

    expect(harness.client.deleteVectorDb).toHaveBeenCalledWith(7001);
  });

  it('treats a baked delete failure as an uncertain write', async () => {
    const harness = await createHarness({
      client: fakeClient({
        deleteVectorDb: () =>
          Promise.reject(
            apiError(412, 'VectorDB deletion failed', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'delete', '7001', '--force'])
    );
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toContain('delete may have gone through');
  });

  it('maps a 404 to not found', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () =>
          Promise.reject(apiError(404, 'Invalid request! VectorDB Not Found'))
      })
    });
    await expect(
      harness.run(['tir', 'vector-db', 'delete', '7001', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    expect(harness.client.deleteVectorDb).not.toHaveBeenCalled();
  });
});

describe('tir vector-db write failures', () => {
  it('treats a baked stop failure as an uncertain write', async () => {
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Running' }),
        stopVectorDb: () =>
          Promise.reject(
            apiError(412, 'Failed to stop Vector DB.', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'stop', '7001'])
    );
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toContain('may have stopped');
  });

  it('fails a stop wait that lands on error, with the id done', async () => {
    let reads = 0;
    const harness = await createHarness({
      client: fakeClient({
        getVectorDb: vi.fn(() => {
          reads += 1;
          return Promise.resolve({
            ...DETAIL,
            status: reads === 1 ? 'Running' : 'Error'
          });
        })
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'stop', '7001', '--wait'])
    );
    expect(error.code).toBe('TIR_VECTOR_DB_FAILED');
    expect(error.doneIds).toContain(7001);
  });
});
