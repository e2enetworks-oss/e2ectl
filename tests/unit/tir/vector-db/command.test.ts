import { rebuildError } from '../../../../src/tir/api.js';
import { apiError, createHarness, DETAIL, fakeClient } from './harness.js';

function clientWith(
  overrides: Parameters<typeof fakeClient>[0]
): ReturnType<typeof fakeClient> {
  return fakeClient(overrides);
}

describe('tir vector-db list and get', () => {
  it('lists the list fields only and never the keys or owner', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'list'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'list',
      items: [
        {
          created_at: '2026-12-08T09:00:00Z',
          dashboard_url: 'https://db-7001.example.test:6333/dashboard',
          disk_size_gb: 30,
          id: 7001,
          name: 'qdrant-search',
          status: 'running',
          type: 'Qdrant',
          updated_at: '2026-12-08T09:04:11Z'
        }
      ]
    });
    expect(stdout).not.toContain('secret-api-key');
    expect(stdout).not.toContain('someone@example.com');
  });

  it('says so when the project has no databases', async () => {
    const harness = await createHarness({
      client: clientWith({
        listVectorDbs: () => Promise.resolve([])
      })
    });
    const { stdout } = await harness.run(['tir', 'vector-db', 'list']);

    expect(stdout).toContain('No vector databases');
  });

  it('shows the detail item with a parsed plan, and no secrets', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'get',
      '7001'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'get',
      item: {
        cluster_type: 'e2e',
        created_at: '2026-12-08T09:00:00Z',
        custom_sku: null,
        dashboard_url: 'https://db-7001.example.test:6333/dashboard',
        disk_size_gb: 30,
        endpoint_url: 'db-7001.example.test',
        id: 7001,
        location: 'Delhi',
        name: 'qdrant-search',
        node_count: 3,
        plan: {
          currency: 'INR',
          gpu: 0,
          gpu_memory_gb: 0,
          memory_gb: 8,
          name: 'C3.8GB',
          plan_id: 4101,
          series: 'CPU',
          sku_type: 'hourly',
          unit_price: 12.5,
          vcpu: 8
        },
        private_cloud_name: null,
        status: 'running',
        type: 'Qdrant',
        updated_at: '2026-12-08T09:04:11Z'
      }
    });
    expect(stdout).not.toContain('secret-api-key');
    expect(stdout).not.toContain('someone@example.com');
  });

  it('shows a private-cluster database without a plan', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () =>
          Promise.resolve({
            ...DETAIL,
            custom_sku: { cpu: 4, memory: 16 },
            private_cloud_id: 5,
            private_cloud_name: 'shared-cloud'
          })
      })
    });
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'get',
      '7001'
    ]);

    expect(JSON.parse(stdout)).toMatchObject({
      item: {
        cluster_type: 'private',
        custom_sku: { memory_gb: 16, vcpu: 4 },
        plan: null,
        private_cloud_name: 'shared-cloud'
      }
    });
  });

  it('prints the detail blocks in human mode', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () =>
          Promise.resolve({ ...DETAIL, plan: null, sku_details: null })
      })
    });
    const { stdout } = await harness.run(['tir', 'vector-db', 'get', '7001']);

    expect(stdout).toContain('Vector database 7001 (qdrant-search)');
    expect(stdout).toContain('Next:');
  });

  it('maps a 404 to not found', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () =>
          Promise.reject(apiError(404, 'Invalid request! VectorDB Not Found'))
      })
    });

    await expect(
      harness.run(['tir', 'vector-db', 'get', '7001'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'Vector database 7001 was not found in project 91011 (Delhi).'
    });
  });

  it('maps an upstream 412 on get to a retryable read', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () =>
          Promise.reject(
            apiError(412, 'Error while fetching VectorDB details', {
              code: 'API_REQUEST_FAILED',
              exitCode: 5
            })
          )
      })
    });

    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'get', '7001'])
    );
    expect(error).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });
    expect(error.message).toContain('Could not read vector database 7001');
    expect(error.details.join('\n')).not.toMatch(/VectorDB/);
  });

  it('maps an upstream 412 on list to a retryable read', async () => {
    const harness = await createHarness({
      client: clientWith({
        listVectorDbs: () =>
          Promise.reject(
            apiError(412, 'Error while fetching VectorDB details', {
              code: 'API_REQUEST_FAILED',
              exitCode: 5
            })
          )
      })
    });

    const error = await failureOf(harness.run(['tir', 'vector-db', 'list']));
    expect(error).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });
    expect(error.message).toContain('Could not read vector databases');
  });

  it('leaves a 403 forbidden as it is', async () => {
    const harness = await createHarness({
      client: clientWith({
        listVectorDbs: () =>
          Promise.reject(
            apiError(403, "You don't have permission to access this service.", {
              code: 'TIR_FORBIDDEN'
            })
          )
      })
    });

    await expect(
      harness.run(['tir', 'vector-db', 'list'])
    ).rejects.toMatchObject({
      code: 'TIR_FORBIDDEN'
    });
  });
});

describe('tir vector-db plan list', () => {
  it('keeps only hourly CPU plans and blanks committed options', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'plan',
      'list'
    ]);

    const body = JSON.parse(stdout) as {
      action: string;
      items: Array<Record<string, unknown>>;
    };
    expect(body.action).toBe('plan-list');
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      committed: [],
      hourly: { plan_id: 4101, price: 12.5 },
      name: 'C3.8GB',
      series: 'CPU'
    });
    expect(stdout).not.toContain('4102');
    expect(stdout).not.toContain('4201');
  });

  it('prints the hourly plan table', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run(['tir', 'vector-db', 'plan', 'list']);

    expect(stdout).toContain('Plan ID');
    expect(stdout).toContain('Only hourly CPU plans are shown.');
  });
});

describe('tir vector-db create', () => {
  const valid = [
    '--json',
    'tir',
    'vector-db',
    'create',
    '--name',
    'qdrant-search',
    '--plan-id',
    '4101'
  ];

  it('sends the exact body with the console defaults', async () => {
    const harness = await createHarness();
    await harness.run(valid);

    expect(harness.client.createVectorDb).toHaveBeenCalledWith({
      collections: {
        collection_name: 'default-collection',
        replication_factor: 3,
        shard_number: 1,
        sharding_method: 'auto',
        vectors: { distance: 'Cosine', size: 1 }
      },
      disk_size: 30,
      is_pvc_encrypted: false,
      name: 'qdrant-search',
      replicas: 3,
      sku_item_price_id: 4101,
      vectordb_type: 'Qdrant'
    });
  });

  it('sends the chosen collection values and encryption', async () => {
    const harness = await createHarness();
    await harness.run([
      ...valid,
      '--collection-name',
      'docs',
      '--vector-size',
      '1024',
      '--distance',
      'dot',
      '--shard-number',
      '3',
      '--replication-factor',
      '3',
      '--encrypt-disk'
    ]);

    expect(harness.client.createVectorDb).toHaveBeenCalledWith(
      expect.objectContaining({
        collections: {
          collection_name: 'docs',
          replication_factor: 3,
          shard_number: 3,
          sharding_method: 'auto',
          vectors: { distance: 'Dot', size: 1024 }
        },
        is_pvc_encrypted: true
      })
    );
  });

  it('never returns the API keys', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run(valid);

    expect(stdout).not.toContain('secret-api-key');
    expect(stdout).not.toContain('secret-read-only-key');
  });

  it.each([
    ['a_b', '4101'],
    ['-a', '4101'],
    ['a-', '4101'],
    ['A', '4101'],
    ['a'.repeat(51), '4101']
  ])('refuses name %s before any call', async (name) => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'create',
        '--name',
        name,
        '--plan-id',
        '4101'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.client.createVectorDb).not.toHaveBeenCalled();
  });

  it.each([['2'], ['11'], ['x']])(
    'refuses --nodes %s before any call',
    async (nodes) => {
      const harness = await createHarness();
      await expect(
        harness.run([...valid, '--nodes', nodes])
      ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
      expect(harness.client.createVectorDb).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['--vector-size', '0'],
    ['--shard-number', '0'],
    ['--replication-factor', '2'],
    ['--collection-name', '   ']
  ])('refuses %s %s before any call', async (flag, value) => {
    const harness = await createHarness();
    await expect(harness.run([...valid, flag, value])).rejects.toMatchObject({
      exitCode: 2
    });
    expect(harness.client.createVectorDb).not.toHaveBeenCalled();
  });

  it('refuses a plan id that is not an hourly CPU plan', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([...valid.slice(0, -2), '--plan-id', '4102'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.client.createVectorDb).not.toHaveBeenCalled();
  });

  it('refuses a GPU hourly plan id', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([...valid.slice(0, -2), '--plan-id', '4201'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
  });

  it('maps a duplicate name', async () => {
    const harness = await createHarness({
      client: clientWith({
        createVectorDb: () =>
          Promise.reject(
            apiError(400, {
              name: [
                'VectorDB with the same name already exists in the Project.'
              ]
            })
          )
      })
    });

    const error = await failureOf(harness.run(valid));
    expect(error).toMatchObject({
      code: 'TIR_VECTOR_DB_NAME_TAKEN',
      exitCode: 1
    });
    expect(error.details.join('\n')).not.toMatch(/VectorDB/);
  });

  it('keeps a create with an unknown result uncertain, whatever its text', async () => {
    const harness = await createHarness({
      client: clientWith({
        createVectorDb: () =>
          Promise.reject(
            rebuildError(
              apiError(
                500,
                'VectorDB with the same name already exists in the Project.'
              ),
              {
                code: 'TIR_WRITE_UNCERTAIN',
                suggestion: undefined
              }
            )
          )
      })
    });
    expect(await failureOf(harness.run(valid))).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN'
    });
  });

  it('maps no capacity and insufficient credit', async () => {
    const inventory = await createHarness({
      client: clientWith({
        createVectorDb: () =>
          Promise.reject(
            apiError(
              412,
              'Inventory temporarily unavailable. Please try again after some time.'
            )
          )
      })
    });
    await expect(inventory.run(valid)).rejects.toMatchObject({
      code: 'TIR_NO_CAPACITY'
    });

    const credit = await createHarness({
      client: clientWith({
        createVectorDb: () =>
          Promise.reject(
            apiError(
              412,
              'Insufficient Credits! Please buy additional 100 credits to launch the resource & use it for about 24 hours'
            )
          )
      })
    });
    await expect(credit.run(valid)).rejects.toMatchObject({
      code: 'TIR_INSUFFICIENT_CREDIT'
    });
  });

  it('treats a baked create failure as an uncertain write', async () => {
    const harness = await createHarness({
      client: clientWith({
        createVectorDb: () =>
          Promise.reject(
            apiError(412, 'VectorDB creation failed', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
      })
    });

    const error = await failureOf(harness.run(valid));
    expect(error).toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
    expect(error.message).toContain('may or may not have been created');
    expect(error.suggestion).toContain('vector-db list');
  });

  it('treats a key-store 412 on create as an uncertain write', async () => {
    const harness = await createHarness({
      client: clientWith({
        createVectorDb: () =>
          Promise.reject(
            apiError(
              412,
              "We couldn't complete your request right now. Please try again in a few minutes.",
              { code: 'TIR_WRITE_UNCERTAIN' }
            )
          )
      })
    });

    const error = await failureOf(harness.run(valid));
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toContain('may have been created');
  });

  it('waits through a transient read failure until running', async () => {
    let reads = 0;
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () => {
          reads += 1;
          if (reads === 1) {
            return Promise.reject(
              apiError(412, 'Error while fetching VectorDB details', {
                code: 'API_REQUEST_FAILED',
                exitCode: 5
              })
            );
          }
          return Promise.resolve(
            reads === 2
              ? { ...DETAIL, status: 'Deploying' }
              : { ...DETAIL, status: 'Running' }
          );
        }
      })
    });
    const { stdout } = await harness.run([...valid, '--wait']);

    expect(JSON.parse(stdout)).toMatchObject({
      action: 'create',
      items: [{ status: 'running' }],
      waited: true
    });
    expect(reads).toBe(3);
  });

  it('fails a wait after three consecutive failed reads with the id done', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () =>
          Promise.reject(
            apiError(412, 'Error while fetching VectorDB details', {
              code: 'API_REQUEST_FAILED',
              exitCode: 5
            })
          )
      })
    });

    const error = await failureOf(harness.run([...valid, '--wait']));
    expect(error).toMatchObject({ code: 'WAIT_CHECK_FAILED', exitCode: 1 });
    expect(error.doneIds).toContain(7001);
  });
});

describe('tir vector-db resize', () => {
  async function runOk(args: string[]) {
    const harness = await createHarness();
    const result = await harness.run(args);
    return { harness, result };
  }

  it('requires exactly one of --nodes or --disk', async () => {
    const harness = await createHarness();
    await expect(
      harness.run(['tir', 'vector-db', 'resize', '7001'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'resize',
        '7001',
        '--nodes',
        '4',
        '--disk',
        '40'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.client.updateReplicas).not.toHaveBeenCalled();
    expect(harness.client.updateDisk).not.toHaveBeenCalled();
  });

  it('adds nodes with --force and reports the new count', async () => {
    const { harness, result } = await runOk([
      '--json',
      'tir',
      'vector-db',
      'resize',
      '7001',
      '--nodes',
      '5',
      '--force'
    ]);

    expect(harness.client.updateReplicas).toHaveBeenCalledWith(7001, 5);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'resize',
      cancelled: false,
      changed: true,
      node_count: 5,
      vector_db_id: 7001,
      waited: false
    });
  });

  it('asks before adding nodes and honours a refusal', async () => {
    const harness = await createHarness({ confirm: false });
    const { stdout } = await harness.run([
      'tir',
      'vector-db',
      'resize',
      '7001',
      '--nodes',
      '5'
    ]);

    expect(harness.client.updateReplicas).not.toHaveBeenCalled();
    expect(stdout).toContain('Cancelled');
  });

  it('asks about the nodes it adds, not the new total', async () => {
    const harness = await createHarness();
    await harness.run(['tir', 'vector-db', 'resize', '7001', '--nodes', '5']);
    const question = String(harness.confirm.mock.calls[0]?.[0]);
    expect(question).toContain(
      'Adding 2 node(s) to vector database 7001 (3 -> 5)'
    );
    expect(question).toContain('The new hourly total is 5 x');
  });

  it('needs --force when it cannot prompt', async () => {
    const harness = await createHarness({ interactive: false });
    await expect(
      harness.run(['tir', 'vector-db', 'resize', '7001', '--nodes', '5'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(harness.client.updateReplicas).not.toHaveBeenCalled();
  });

  it('does nothing when the node count is unchanged', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'resize',
      '7001',
      '--nodes',
      '3'
    ]);

    expect(harness.client.updateReplicas).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toMatchObject({ changed: false, node_count: 3 });
  });

  it.each([['2'], ['11']])('refuses --nodes %s', async (nodes) => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'resize',
        '7001',
        '--nodes',
        nodes,
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.client.updateReplicas).not.toHaveBeenCalled();
  });

  it('refuses a scale when the database is not running', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' })
      })
    });
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'resize',
        '7001',
        '--nodes',
        '5',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING', exitCode: 1 });
  });

  it('refuses every state command on a restore-failed database', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () =>
          Promise.resolve({ ...DETAIL, status: 'Restore Failed' })
      })
    });
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'resize',
        '7001',
        '--nodes',
        '5',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_VECTOR_DB_RESTORE_FAILED' });
    expect(harness.client.updateReplicas).not.toHaveBeenCalled();
  });

  it('maps a snapshot-in-progress refusal while scaling', async () => {
    const harness = await createHarness({
      client: clientWith({
        updateReplicas: () =>
          Promise.reject(
            apiError(400, 'Invalid request! Snapshot creation in progress.')
          )
      })
    });
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'resize',
        '7001',
        '--nodes',
        '5',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_VECTOR_DB_SNAPSHOT_IN_PROGRESS' });
  });

  it('treats a baked scale failure as an uncertain write', async () => {
    const harness = await createHarness({
      client: clientWith({
        updateReplicas: () =>
          Promise.reject(
            apiError(412, 'VectorDB updation failed', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
      })
    });
    const error = await failureOf(
      harness.run([
        'tir',
        'vector-db',
        'resize',
        '7001',
        '--nodes',
        '5',
        '--force'
      ])
    );
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toContain('node change');
  });

  it('grows the disk and warns without prompting, even in JSON', async () => {
    const harness = await createHarness({ interactive: false });
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'resize',
      '7001',
      '--disk',
      '100'
    ]);

    expect(harness.client.updateDisk).toHaveBeenCalledWith(7001, 100);
    const body = JSON.parse(stdout) as {
      warnings: string[];
      [key: string]: unknown;
    };
    expect(body).toMatchObject({
      action: 'resize',
      changed: true,
      disk_size_gb: 100
    });
    expect(body.warnings[0]).toContain('from 30 to 100 GB');
  });

  it('does nothing when the disk size is unchanged', async () => {
    const harness = await createHarness();
    const { stdout } = await harness.run([
      '--json',
      'tir',
      'vector-db',
      'resize',
      '7001',
      '--disk',
      '30'
    ]);

    expect(harness.client.updateDisk).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toMatchObject({ changed: false });
  });

  it.each([['20'], ['1001'], ['1.5']])('refuses --disk %s', async (disk) => {
    const harness = await createHarness();
    await expect(
      harness.run(['tir', 'vector-db', 'resize', '7001', '--disk', disk])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.client.updateDisk).not.toHaveBeenCalled();
  });

  it('maps a baked disk failure with the added-nodes hint', async () => {
    const harness = await createHarness({
      client: clientWith({
        updateDisk: () =>
          Promise.reject(
            apiError(412, 'Qdrant Disk Size updation failed', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          )
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'resize', '7001', '--disk', '100'])
    );
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toContain('disk change');
    expect(error.suggestion).toContain('wait a few minutes');
  });
});

function failureOf(promise: Promise<unknown>): Promise<{
  code: string;
  details: string[];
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

describe('tir vector-db create guards', () => {
  it('refuses a collection name over 255 characters', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'create',
        '--name',
        'qdrant-search',
        '--plan-id',
        '4101',
        '--collection-name',
        'c'.repeat(256)
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.client.createVectorDb).not.toHaveBeenCalled();
  });

  it('maps a storage pricing refusal', async () => {
    const harness = await createHarness({
      client: clientWith({
        createVectorDb: () =>
          Promise.reject(
            apiError(400, { storage_sip: ['Storage SkuItemPrice not found'] })
          )
      })
    });
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'create',
        '--name',
        'qdrant-search',
        '--plan-id',
        '4101'
      ])
    ).rejects.toMatchObject({ code: 'TIR_VECTOR_DB_DISK_PRICING' });
  });

  it('fails a create wait that lands on error, with the id done', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Error' })
      })
    });
    const error = await failureOf(
      harness.run([
        'tir',
        'vector-db',
        'create',
        '--name',
        'qdrant-search',
        '--plan-id',
        '4101',
        '--wait'
      ])
    );
    expect(error.code).toBe('TIR_VECTOR_DB_FAILED');
    expect(error.doneIds).toContain(7001);
  });
});

describe('tir vector-db resize guards', () => {
  it('refuses a node count below the current one', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () => Promise.resolve({ ...DETAIL, replicas: 5 })
      })
    });
    await expect(
      harness.run([
        'tir',
        'vector-db',
        'resize',
        '7001',
        '--nodes',
        '3',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.client.updateReplicas).not.toHaveBeenCalled();
  });

  it('refuses a disk resize while stopped', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () => Promise.resolve({ ...DETAIL, status: 'Stopped' })
      })
    });
    await expect(
      harness.run(['tir', 'vector-db', 'resize', '7001', '--disk', '100'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
    expect(harness.client.updateDisk).not.toHaveBeenCalled();
  });
});

describe('tir vector-db internal names', () => {
  it('replaces an unknown message that names the product internally', async () => {
    const harness = await createHarness({
      client: clientWith({
        getVectorDb: () =>
          Promise.reject(apiError(400, 'VectorDB something unexpected'))
      })
    });
    const error = await failureOf(
      harness.run(['tir', 'vector-db', 'get', '7001'])
    );
    expect(error.message).toBe('The vector database request failed.');
  });
});
