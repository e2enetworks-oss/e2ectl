import { AppError } from '../../../../src/core/errors.js';
import { AUTOSCALING, PROD, createHarness, failureOf } from './harness.js';

function apiError(
  httpStatus: number,
  apiErrors: unknown,
  message = 'Bad Request'
): AppError {
  return new AppError(message, {
    apiErrors,
    code: 'API_REQUEST_FAILED',
    exitCode: 1,
    httpStatus
  });
}

function workerPool(overrides: Record<string, unknown> = {}) {
  return { ...PROD.node_pools![1], ...overrides };
}

function clusterWith(
  poolOverrides: Record<string, unknown> = {},
  clusterOverrides: Record<string, unknown> = {}
) {
  return {
    ...PROD,
    node_pools: [PROD.node_pools![0], workerPool(poolOverrides)],
    ...clusterOverrides
  };
}

describe('tir kubernetes node pool reads', () => {
  it('lists every pool of a cluster', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['node-pool', 'list', '103'])) as {
      cluster_id: number;
      items: { id: number; role: string }[];
    };

    expect(result.cluster_id).toBe(103);
    expect(result.items.map((item) => item.id)).toEqual([411, 412]);
  });

  it('reads a worker pool size and its nodes', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['node-pool', 'get', '103', '412'])) as {
      size: {
        cpu_target: number | null;
        max_nodes: number | null;
        min_nodes: number | null;
      };
      nodes: { id: number }[];
    };

    expect(result.size).toMatchObject({
      cpu_target: 70,
      max_nodes: 8,
      min_nodes: 2
    });
    expect(result.nodes.map((node) => node.id)).toEqual([9001]);
  });

  it('does not read autoscaling for the control plane', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['node-pool', 'get', '103', '411'])) as {
      size: { max_nodes: number | null; min_nodes: number | null };
    };

    expect(result.size).toMatchObject({ max_nodes: null, min_nodes: null });
    expect(harness.kubernetes.getAutoscaling).not.toHaveBeenCalled();
  });

  it('treats a missing autoscaling route as a fixed pool', async () => {
    const getAutoscaling = vi.fn(() =>
      Promise.reject(apiError(404, 'autoscaling not configured'))
    );
    const harness = await createHarness({ kubernetes: { getAutoscaling } });

    const result = (await harness.run(['node-pool', 'get', '103', '412'])) as {
      size: { max_nodes: number | null };
    };

    expect(result.size.max_nodes).toBeNull();
  });

  it('maps an unexpected autoscaling error', async () => {
    const getAutoscaling = vi.fn(() =>
      Promise.reject(apiError(500, 'autoscaling exploded'))
    );
    const harness = await createHarness({ kubernetes: { getAutoscaling } });

    await expect(
      harness.run(['node-pool', 'get', '103', '412'])
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED'
    });
  });

  it('refuses a pool that is not on the cluster', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['node-pool', 'get', '103', '999'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
  });

  it('maps a read error from the cluster list', async () => {
    const listClusters = vi.fn(() => Promise.reject(apiError(500, 'boom')));
    const harness = await createHarness({ kubernetes: { listClusters } });

    await expect(harness.run(['list'])).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED'
    });
  });

  it('maps a read error from get', async () => {
    const getCluster = vi.fn(() =>
      Promise.reject(apiError(404, 'tenant cluster not found'))
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(harness.run(['get', '103'])).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
  });

  it('reports pool size with autoscaling live detail', async () => {
    const getAutoscaling = vi.fn(() =>
      Promise.resolve({
        ...AUTOSCALING,
        live: {
          desired_replicas: 4,
          message: 'scaling',
          metrics_unavailable: false,
          ready_replicas: 3,
          scaled_object_ready: true
        },
        max_replicas: 8,
        min_replicas: 2
      })
    );
    const harness = await createHarness({ kubernetes: { getAutoscaling } });

    const result = (await harness.run(['node-pool', 'get', '103', '412'])) as {
      size: { live: { desired_nodes: number | null } | null };
    };

    expect(result.size.live?.desired_nodes).toBe(4);
  });
});

describe('tir kubernetes node pool create waits', () => {
  it('waits for the created pool to become ready', async () => {
    const createNodePool = vi.fn(() => Promise.resolve({ id: 413 }));
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(
        clusterWith({
          id: 413,
          ready_replicas: 0,
          replicas: 3,
          status: 'queued'
        })
      )
      .mockResolvedValue(
        clusterWith(
          { id: 413, ready_replicas: 3, replicas: 3, status: 'ready' },
          { status: 'ready' }
        )
      );
    const harness = await createHarness({
      kubernetes: { createNodePool, getCluster }
    });

    const result = (await harness.run([
      'node-pool',
      'create',
      '103',
      '--name',
      'system',
      '--plan-id',
      '1565',
      '--nodes',
      '3',
      '--wait',
      '--wait-timeout',
      '1s'
    ])) as { waited: boolean; items: { id: number }[] };

    expect(result.waited).toBe(true);
    expect(result.items[0]?.id).toBe(413);
  });

  it('calls a pool create with an empty reply uncertain, without an id', async () => {
    const harness = await createHarness({
      kubernetes: {
        createNodePool: vi.fn(() => Promise.resolve(null)),
        getCluster: vi.fn(() => Promise.resolve(clusterWith()))
      }
    });
    const error: unknown = await harness
      .run([
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565',
        '--nodes',
        '3'
      ])
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1,
      suggestion: expect.stringContaining('node-pool list 103') as unknown
    });
    expect((error as { doneIds?: number[] }).doneIds ?? []).toEqual([]);
  });

  it('does not guess the pool when the POST returns no id, even with --wait', async () => {
    const createNodePool = vi.fn(() => Promise.resolve({}));
    const getCluster = vi.fn(() => Promise.resolve(clusterWith()));
    const harness = await createHarness({
      kubernetes: { createNodePool, getCluster }
    });

    const error = await failureOf(
      harness.run([
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565',
        '--nodes',
        '3',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );

    expect(error).toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
    // Only the read before the create; no wait starts.
    expect(getCluster).toHaveBeenCalledTimes(1);
  });

  it('reports a pool that fails while waiting', async () => {
    const createNodePool = vi.fn(() => Promise.resolve({ id: 413 }));
    const getCluster = vi.fn(() =>
      Promise.resolve(clusterWith({ id: 413, status: 'failed' }))
    );
    const harness = await createHarness({
      kubernetes: { createNodePool, getCluster }
    });

    const error = (await failureOf(
      harness.run([
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565',
        '--nodes',
        '3',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_KUBERNETES_FAILED');
    expect(error.doneIds).toContain(413);
  });

  it('times out without losing the created pool id', async () => {
    const createNodePool = vi.fn(() => Promise.resolve({ id: 413 }));
    const getCluster = vi.fn(() =>
      Promise.resolve(clusterWith({ id: 413, status: 'provisioning' }))
    );
    const harness = await createHarness({
      kubernetes: { createNodePool, getCluster }
    });

    const error = (await failureOf(
      harness.run([
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565',
        '--nodes',
        '3',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toContain(413);
  });

  it('maps a create refusal', async () => {
    const createNodePool = vi.fn(() =>
      Promise.reject(apiError(400, 'node pool with this name already exists'))
    );
    const harness = await createHarness({ kubernetes: { createNodePool } });

    await expect(
      harness.run([
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565'
      ])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_NAME_TAKEN' });
  });
});

describe('tir kubernetes node pool scale paths', () => {
  it('refuses a fixed size change while the pool is not ready', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(clusterWith({ status: 'updating' }))
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(
      harness.run(['node-pool', 'scale', '103', '412', '--nodes', '5'])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });

  it('asks with the price before a size or a minimum that adds nodes', async () => {
    const run = async (...flags: string[]) => {
      const harness = await createHarness({
        interactive: true,
        kubernetes: { getCluster: vi.fn(() => Promise.resolve(clusterWith())) }
      });
      harness.confirm.mockResolvedValue(false);
      const stdout = await harness.run(
        ['node-pool', 'scale', '103', '412', ...flags],
        { json: false }
      );
      expect(String(stdout)).toContain('Scaling cancelled');
      expect(harness.kubernetes.updateAutoscaling).not.toHaveBeenCalled();
      return String(harness.confirm.mock.calls[0]?.[0]);
    };
    const fixed = await run('--nodes', '5');
    expect(fixed).toMatch(
      /^Set node pool \S+ \(412\) to 5 nodes\? This adds \d nodes at .* Continue\?$/
    );
    const floor = await run(
      ...['--min-nodes', '6', '--max-nodes', '9', '--cpu-target', '60']
    );
    expect(floor).toMatch(
      /^Raise the minimum of node pool \S+ \(412\) from \d to 6 nodes\? /
    );
  });

  it('prices a fixed size from the nodes running now', async () => {
    const ask = async (nodes: string) => {
      const harness = await createHarness({
        interactive: true,
        kubernetes: {
          getCluster: vi.fn(() =>
            Promise.resolve(
              clusterWith({
                autoscaling: { max_replicas: 8, min_replicas: 2 },
                ready_replicas: 5,
                replicas: 5
              })
            )
          )
        }
      });
      harness.confirm.mockResolvedValue(false);
      await harness.run(
        ['node-pool', 'scale', '103', '412', '--nodes', nodes],
        {
          json: false
        }
      );
      return String(harness.confirm.mock.calls[0]?.[0]);
    };
    expect(await ask('4')).toBe(
      'Shrinking to 4 nodes evicts pods running on the removed nodes. Continue?'
    );
    const grow = await ask('6');
    expect(grow).toMatch(
      /^Set node pool \S+ \(412\) to 6 nodes\? This adds 1 node at /
    );
    expect(grow).not.toContain('up to');
  });

  it('scales a fixed pool and reports the parsed cluster', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValueOnce(clusterWith({ ready_replicas: 5, replicas: 5 }));
    const updateAutoscaling = vi.fn(() => Promise.resolve(AUTOSCALING));
    const harness = await createHarness({
      kubernetes: { getCluster, updateAutoscaling }
    });

    const result = (await harness.run([
      'node-pool',
      'scale',
      '103',
      '412',
      '--nodes',
      '5',
      '--force'
    ])) as { changed: boolean; item: { nodes: number } };

    expect(result.changed).toBe(true);
    expect(result.item.nodes).toBe(5);
  });

  it('waits for a fixed size change to settle', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValue(clusterWith({ ready_replicas: 5, replicas: 5 }));
    const updateAutoscaling = vi.fn(() => Promise.resolve(AUTOSCALING));
    const harness = await createHarness({
      kubernetes: { getCluster, updateAutoscaling }
    });

    const result = (await harness.run([
      'node-pool',
      'scale',
      '103',
      '412',
      '--nodes',
      '5',
      '--force',
      '--wait',
      '--wait-timeout',
      '1s'
    ])) as { waited: boolean };

    expect(result.waited).toBe(true);
  });

  it('reports a fixed size change that fails while waiting', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValue(clusterWith({ status: 'failed' }));
    const harness = await createHarness({ kubernetes: { getCluster } });

    const error = (await failureOf(
      harness.run([
        'node-pool',
        'scale',
        '103',
        '412',
        '--nodes',
        '5',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_KUBERNETES_FAILED');
    expect(error.doneIds).toContain(412);
  });

  it('maps an autoscaling update refusal', async () => {
    const updateAutoscaling = vi.fn(() =>
      Promise.reject(apiError(412, 'node pool is scaling'))
    );
    const harness = await createHarness({ kubernetes: { updateAutoscaling } });

    await expect(
      harness.run([
        'node-pool',
        'scale',
        '103',
        '412',
        '--min-nodes',
        '2',
        '--max-nodes',
        '8',
        '--cpu-target',
        '70'
      ])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });

  it('maps a fixed size change refusal', async () => {
    const updateAutoscaling = vi.fn(() =>
      Promise.reject(apiError(412, 'node pool is being resized'))
    );
    const harness = await createHarness({ kubernetes: { updateAutoscaling } });

    await expect(
      harness.run([
        'node-pool',
        'scale',
        '103',
        '412',
        '--nodes',
        '5',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });
});

describe('tir kubernetes node pool update paths', () => {
  it('refuses scheduling changes on the control plane', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['node-pool', 'update', '103', '411', '--clear-labels'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses scheduling changes while the pool is not ready', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(clusterWith({ status: 'updating' }))
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(
      harness.run(['node-pool', 'update', '103', '412', '--clear-labels'])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });

  it('reports no change for the same labels and taints', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--label',
      'team=ml'
    ])) as { change: string; changed: boolean };

    expect(result).toMatchObject({ change: 'scheduling', changed: false });
    expect(harness.kubernetes.updateNodePoolConfig).not.toHaveBeenCalled();
  });

  it('clears labels and sends the new set', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValueOnce(clusterWith({ labels: [] }));
    const updateNodePoolConfig = vi.fn(() => Promise.resolve({}));
    const harness = await createHarness({
      kubernetes: { getCluster, updateNodePoolConfig }
    });

    const result = (await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--clear-labels'
    ])) as { changed: boolean };

    expect(result.changed).toBe(true);
    expect(updateNodePoolConfig).toHaveBeenCalledWith(103, 412, {
      labels: [],
      taints: [{ effect: 'NoSchedule', key: 'gpu', value: 'true' }]
    });
  });

  it('maps a scheduling update refusal', async () => {
    const updateNodePoolConfig = vi.fn(() =>
      Promise.reject(apiError(412, 'labels and taints can only be changed'))
    );
    const harness = await createHarness({
      kubernetes: { updateNodePoolConfig }
    });

    await expect(
      harness.run(['node-pool', 'update', '103', '412', '--clear-labels'])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });

  it('refuses useless billing flags', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'hourly'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--committed-plan-id',
        '2699'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses converting a pool that is already committed', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(
        clusterWith({
          committed_info: { updation_policy: 'auto_renew' },
          sku_details: {
            plan: {
              currency: 'INR',
              sku_item_price_id: 2699,
              sku_type: 'committed',
              unit_price: 3000
            },
            specs: { cpu: 4, name: 'C3.8GB', series: 'CPU' }
          }
        })
      )
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses converting an autoscaled pool', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(
        clusterWith({ autoscaling: { max_replicas: 8, min_replicas: 2 } })
      )
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699'
      ])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });

  it('refuses converting a pool that is not ready', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(clusterWith({ status: 'updating' }))
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699'
      ])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });

  it('cancels a convert when the charge is declined', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);

    const output = (await harness.run(
      [
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699'
      ],
      { json: false }
    )) as string;

    expect(output).toContain('Update cancelled');
    expect(harness.kubernetes.updateCommittedPlan).not.toHaveBeenCalled();
  });

  it('converts a pool and reads it back', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValueOnce(
        clusterWith({
          committed_info: { updation_policy: 'auto_renew' },
          sku_details: {
            plan: {
              currency: 'INR',
              sku_item_price_id: 2699,
              sku_type: 'committed',
              unit_price: 3000
            },
            specs: { cpu: 4, name: 'C3.8GB', series: 'CPU' }
          }
        })
      );
    const updateCommittedPlan = vi.fn(() => Promise.resolve({}));
    const harness = await createHarness({
      kubernetes: { getCluster, updateCommittedPlan }
    });

    const result = (await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--force'
    ])) as { change: string; changed: boolean };

    expect(result).toMatchObject({ change: 'convert', changed: true });
    expect(updateCommittedPlan).toHaveBeenCalledWith(103, 412, {
      next_sku_item_price_id: 2699,
      sku_item_price_id: 2699,
      updation_policy: 'auto_renew'
    });
  });

  it('maps a convert refusal', async () => {
    const updateCommittedPlan = vi.fn(() =>
      Promise.reject(
        apiError(412, 'node pool can only be moved to a committed plan')
      )
    );
    const harness = await createHarness({
      interactive: true,
      kubernetes: { updateCommittedPlan }
    });

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });

  it('refuses a renewal on an hourly pool', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--post-commit-behavior',
        'auto-renew'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('maps a renewal refusal', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(
        clusterWith({
          committed_info: { updation_policy: 'hourly' },
          sku_details: {
            plan: {
              currency: 'INR',
              sku_item_price_id: 2699,
              sku_type: 'committed',
              unit_price: 3000
            },
            specs: { cpu: 4, name: 'C3.8GB', series: 'CPU' }
          }
        })
      )
    );
    const updateCommittedPlan = vi.fn(() =>
      Promise.reject(apiError(412, 'node pool is autoscaled'))
    );
    const harness = await createHarness({
      kubernetes: { getCluster, updateCommittedPlan }
    });

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--post-commit-behavior',
        'auto-renew'
      ])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_POOL_BUSY' });
  });
});

describe('tir kubernetes node pool delete waits', () => {
  it('cancels unless the pool name is typed, and deletes once it is', async () => {
    const harness = await createHarness({ interactive: true });
    harness.prompt.mockResolvedValue('412');

    const output = (await harness.run(['node-pool', 'delete', '103', '412'], {
      json: false
    })) as string;

    expect(output).toContain('Deletion cancelled');
    expect(harness.kubernetes.deleteNodePool).not.toHaveBeenCalled();
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Delete worker pool workers (412) from cluster prod (103)? Its nodes are removed.\nType the node pool name to confirm (workers): '
      )
    );

    harness.prompt.mockResolvedValue('workers');
    await harness.run(['node-pool', 'delete', '103', '412'], { json: false });
    expect(harness.kubernetes.deleteNodePool).toHaveBeenCalledWith(103, 412);
  });

  it('says committed time is not refunded for a committed pool', async () => {
    const harness = await createHarness({
      interactive: true,
      kubernetes: {
        getCluster: vi.fn(() =>
          Promise.resolve({
            ...PROD,
            node_pools: (PROD.node_pools ?? []).map((pool) => ({
              ...pool,
              sku_details: {
                ...pool.sku_details,
                plan: { ...pool.sku_details?.plan, sku_type: 'committed' }
              }
            }))
          })
        )
      }
    });
    harness.prompt.mockResolvedValue('workers');

    await harness.run(['node-pool', 'delete', '103', '412'], { json: false });
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining('Committed time left on it is not refunded.')
    );
  });

  it('waits until the pool is gone', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValue({
        ...PROD,
        node_pools: [PROD.node_pools![0]]
      });
    const deleteNodePool = vi.fn(() => Promise.resolve());
    const harness = await createHarness({
      kubernetes: { deleteNodePool, getCluster }
    });

    const result = (await harness.run([
      'node-pool',
      'delete',
      '103',
      '412',
      '--force',
      '--wait',
      '--wait-timeout',
      '1s'
    ])) as { waited: boolean };

    expect(result.waited).toBe(true);
  });

  it('maps a delete refusal', async () => {
    const deleteNodePool = vi.fn(() =>
      Promise.reject(
        apiError(412, 'last worker node pool of a cluster cannot be removed')
      )
    );
    const harness = await createHarness({ kubernetes: { deleteNodePool } });

    await expect(
      harness.run(['node-pool', 'delete', '103', '412', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_LAST_POOL' });
  });

  it('refuses to delete a pool that is not on the cluster', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['node-pool', 'delete', '103', '999', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });
});

describe('tir kubernetes reserved IP paths', () => {
  it('maps a LoadBalancer pool read error', async () => {
    const listLbIps = vi.fn(() => Promise.reject(apiError(500, 'boom')));
    const harness = await createHarness({ kubernetes: { listLbIps } });

    await expect(
      harness.run(['reserved-ip', 'list', '103'])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('refuses attaching while the cluster is not settled', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'provisioning' })
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(
      harness.run(['reserved-ip', 'attach', '103', '--reserved-ip-id', '901'])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_NOT_SETTLED' });
  });

  it('maps a reserved IP that is not in the project', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['reserved-ip', 'attach', '103', '--reserved-ip-id', '999'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('maps an attach refusal', async () => {
    const attachLbIps = vi.fn(() =>
      Promise.reject(apiError(412, 'reserved ip 901 is already in use'))
    );
    const harness = await createHarness({ kubernetes: { attachLbIps } });

    await expect(
      harness.run(['reserved-ip', 'attach', '103', '--reserved-ip-id', '901'])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_IP_UNUSABLE' });
  });

  it('cancels a detach the user declines', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);

    const output = (await harness.run(
      ['reserved-ip', 'detach', '103', '--reserved-ip-id', '901'],
      { json: false }
    )) as string;

    expect(output).toContain('Detach cancelled');
    expect(harness.kubernetes.detachLbIp).not.toHaveBeenCalled();
  });
});

describe('tir kubernetes metric paths', () => {
  it('reads node metrics with no node and no series', async () => {
    const getNodeMonitoring = vi.fn(() =>
      Promise.resolve({ graphs: null, node: null })
    );
    const harness = await createHarness({ kubernetes: { getNodeMonitoring } });

    const result = (await harness.run([
      'metric',
      'list',
      '103',
      '--node-name',
      'node-1'
    ])) as { node?: unknown; series: unknown };

    expect(result.node).toBeUndefined();
    expect(result.series).toEqual({});
  });

  it('maps a node metric read error', async () => {
    const getNodeMonitoring = vi.fn(() =>
      Promise.reject(
        apiError(404, 'node does not belong to this tenant cluster')
      )
    );
    const harness = await createHarness({ kubernetes: { getNodeMonitoring } });

    await expect(
      harness.run(['metric', 'list', '103', '--node-name', 'node-1'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('maps a cluster metric read error', async () => {
    const getMonitoring = vi.fn(() => Promise.reject(apiError(500, 'boom')));
    const harness = await createHarness({ kubernetes: { getMonitoring } });

    await expect(harness.run(['metric', 'list', '103'])).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED'
    });
  });
});

describe('tir kubernetes create error paths', () => {
  it('refuses a control plane count other than 1, 3 or 5', async () => {
    const harness = await createHarness();

    await expect(
      harness.service.create({
        controlPlaneNodes: '2',
        controlPlanePlanId: '1565',
        name: 'prod',
        nodePoolPlanId: '1565',
        versionId: '7',
        vpcId: '55'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('maps a VPC read failure before any create', async () => {
    const harness = await createHarness({});
    harness.vpc.getVpc.mockRejectedValue(apiError(404, 'vpc not found'));

    await expect(
      harness.run([
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565'
      ])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    expect(harness.kubernetes.createCluster).not.toHaveBeenCalled();
  });

  it('cancels a create the user declines', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);

    const output = (await harness.run(
      [
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--node-pool-billing-type',
        'committed',
        '--node-pool-committed-plan-id',
        '2699'
      ],
      { json: false }
    )) as string;

    expect(output).toContain('Creation cancelled');
    expect(harness.kubernetes.createCluster).not.toHaveBeenCalled();
  });

  it('maps a create refusal', async () => {
    const createCluster = vi.fn(() =>
      Promise.reject(
        apiError(400, 'tenant cluster with this name already exists')
      )
    );
    const harness = await createHarness({ kubernetes: { createCluster } });

    await expect(
      harness.run([
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565'
      ])
    ).rejects.toMatchObject({ code: 'TIR_KUBERNETES_NAME_TAKEN' });
  });
});

describe('tir kubernetes delete wait paths', () => {
  it('reports a cluster that fails while being deleted', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce({ ...PROD, status: 'deleting' })
      .mockResolvedValue({ ...PROD, status: 'failed' });
    const harness = await createHarness({ kubernetes: { getCluster } });

    const error = (await failureOf(
      harness.run([
        'delete',
        '103',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_KUBERNETES_FAILED');
  });

  it('maps an unexpected delete-read error', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce({ ...PROD, status: 'deleting' })
      .mockRejectedValue(apiError(500, 'boom'));
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(
      harness.run([
        'delete',
        '103',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('maps a failed create wait', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'failed', node_pools: [] })
    );
    const createCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'queued' })
    );
    const harness = await createHarness({
      kubernetes: { createCluster, getCluster }
    });

    const error = (await failureOf(
      harness.run([
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_KUBERNETES_FAILED');
    expect(error.doneIds).toContain(103);
  });

  it('reports a pool failure while creating', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(clusterWith({ status: 'failed' }, { status: 'ready' }))
    );
    const createCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'queued' })
    );
    const harness = await createHarness({
      kubernetes: { createCluster, getCluster }
    });

    const error = (await failureOf(
      harness.run([
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_KUBERNETES_FAILED');
    expect(error.message).toContain('Node pool 412');
  });
});

describe('tir kubernetes remaining branches', () => {
  it('cancels a committed node pool create', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);

    const output = (await harness.run(
      [
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699'
      ],
      { json: false }
    )) as string;

    expect(output).toContain('Creation cancelled');
    expect(harness.kubernetes.createNodePool).not.toHaveBeenCalled();
  });

  it('refuses --wait with autoscaling', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'node-pool',
        'scale',
        '103',
        '412',
        '--min-nodes',
        '2',
        '--max-nodes',
        '8',
        '--cpu-target',
        '70',
        '--wait'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses scheduling and billing in one update', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--label',
        'team=ml',
        '--billing-type',
        'hourly'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses an update with nothing to change', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['node-pool', 'update', '103', '412'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('lists the LoadBalancer pool and detaches successfully', async () => {
    const harness = await createHarness();

    const list = (await harness.run(['reserved-ip', 'list', '103'])) as {
      items: { id: number }[];
    };
    const detach = (await harness.run([
      'reserved-ip',
      'detach',
      '103',
      '--reserved-ip-id',
      '901',
      '--force'
    ])) as { done_ids: number[]; ip_addresses: { id: number }[] };

    expect(list.items.map((item) => item.id)).toEqual([901]);
    expect(detach.done_ids).toEqual([901]);
    expect(detach.ip_addresses).toEqual([
      { id: 901, ip_address: '203.0.113.21' }
    ]);
  });

  it('cancels a shrink when the user declines', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);

    const output = (await harness.run(
      ['node-pool', 'scale', '103', '412', '--nodes', '1'],
      { json: false }
    )) as string;

    expect(output).toContain('Scaling cancelled');
    expect(harness.kubernetes.updateAutoscaling).not.toHaveBeenCalled();
  });

  it('sends a memory autoscaling trigger', async () => {
    const harness = await createHarness();

    await harness.run([
      'node-pool',
      'scale',
      '103',
      '412',
      '--min-nodes',
      '2',
      '--max-nodes',
      '8',
      '--memory-target',
      '60'
    ]);

    const body = harness.kubernetes.updateAutoscaling.mock.calls[0]?.[2] as {
      triggers: { type: string }[];
    };
    expect(body.triggers.map((trigger) => trigger.type)).toEqual(['memory']);
  });

  it('times out a create wait and keeps the cluster id', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'provisioning' })
    );
    const createCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'queued' })
    );
    const harness = await createHarness({
      kubernetes: { createCluster, getCluster }
    });

    const error = (await failureOf(
      harness.run([
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toContain(103);
  });

  it('times out a delete wait', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'deleting' })
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    const error = (await failureOf(
      harness.run([
        'delete',
        '103',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toContain(103);
  });

  it('times out a fixed size change wait', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValue(clusterWith({ ready_replicas: 3, replicas: 3 }));
    const harness = await createHarness({ kubernetes: { getCluster } });

    const error = (await failureOf(
      harness.run([
        'node-pool',
        'scale',
        '103',
        '412',
        '--nodes',
        '5',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toContain(412);
  });

  it('treats a 404 while waiting for a pool delete as gone', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockRejectedValue(apiError(404, 'tenant cluster not found'));
    const deleteNodePool = vi.fn(() => Promise.resolve());
    const harness = await createHarness({
      kubernetes: { deleteNodePool, getCluster }
    });

    const result = (await harness.run([
      'node-pool',
      'delete',
      '103',
      '412',
      '--force',
      '--wait',
      '--wait-timeout',
      '1s'
    ])) as { waited: boolean };

    expect(result.waited).toBe(true);
  });

  it('reports a pool that fails while being deleted', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(clusterWith({ status: 'failed' }))
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    const error = (await failureOf(
      harness.run([
        'node-pool',
        'delete',
        '103',
        '412',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_KUBERNETES_FAILED');
  });

  it('maps a kubeconfig read failure', async () => {
    const getKubeconfig = vi.fn(() => Promise.reject(apiError(500, 'boom')));
    const harness = await createHarness({ kubernetes: { getKubeconfig } });

    await expect(
      harness.run(['kubeconfig', 'get', '103'])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('refuses a plan without a SKU id before create', async () => {
    const plans = {
      CPU: [
        {
          cpu: '4',
          is_free: false,
          is_inventory_available: true,
          memory: '8GB',
          name: 'No SKU',
          plans: [
            {
              currency: 'INR',
              sku_item_price_id: 1565,
              sku_type: 'hourly',
              unit_price: 4.7
            }
          ],
          series: 'CPU',
          sku_id: null
        }
      ]
    } as never;
    const harness = await createHarness({ plans, storage: {} });

    await expect(
      harness.run([
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(harness.kubernetes.createCluster).not.toHaveBeenCalled();
  });

  it('asks about an unpriced committed plan', async () => {
    const plans = {
      CPU: [
        {
          cpu: '4',
          is_free: false,
          is_inventory_available: true,
          memory: '8GB',
          name: 'C3.8GB',
          plans: [
            {
              currency: 'INR',
              committed_days: null,
              sku_item_price_id: 2699,
              sku_type: 'committed',
              unit_price: null
            },
            {
              currency: 'INR',
              sku_item_price_id: 1565,
              sku_type: 'hourly',
              unit_price: 4.7
            }
          ],
          series: 'CPU',
          sku_id: 88
        }
      ]
    } as never;
    const harness = await createHarness({
      plans,
      storage: {},
      interactive: true
    });
    harness.confirm.mockResolvedValue(false);

    const output = (await harness.run(
      [
        'create',
        '--name',
        'prod',
        '--version-id',
        '7',
        '--vpc-id',
        '55',
        '--control-plane-plan-id',
        '1565',
        '--node-pool-plan-id',
        '1565',
        '--node-pool-billing-type',
        'committed',
        '--node-pool-committed-plan-id',
        '2699'
      ],
      { json: false }
    )) as string;

    expect(output).toContain('Creation cancelled');
    expect(harness.confirm.mock.calls[0]?.[0]).toContain(
      'charges the committed plan now'
    );
  });

  it('refuses a renewal with no hourly plan to continue on', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve(
        clusterWith({
          committed_info: { updation_policy: 'auto_renew' },
          sku_details: {
            plan: {
              currency: 'INR',
              sku_item_price_id: 2699,
              sku_type: 'committed',
              unit_price: 3000
            },
            specs: { cpu: 4, name: 'C3.8GB', series: 'CPU' }
          }
        })
      )
    );
    const plans = {
      CPU: [
        {
          cpu: '4',
          is_free: false,
          is_inventory_available: true,
          memory: '8GB',
          name: 'Committed Only',
          plans: [
            {
              currency: 'INR',
              committed_days: 30,
              sku_item_price_id: 2699,
              sku_type: 'committed',
              unit_price: 3000
            }
          ],
          series: 'CPU',
          sku_id: 88
        }
      ]
    } as never;
    const harness = await createHarness({
      kubernetes: { getCluster },
      plans,
      storage: {}
    });

    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--post-commit-behavior',
        'hourly'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('keeps waiting while the cluster is ready but a pool is not', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(
        clusterWith(
          { ready_replicas: 0, replicas: 3, status: 'updating' },
          { status: 'ready' }
        )
      )
      .mockResolvedValue(
        clusterWith({ ready_replicas: 3, replicas: 3, status: 'ready' })
      );
    const createCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'queued' })
    );
    const harness = await createHarness({
      kubernetes: { createCluster, getCluster }
    });

    const result = (await harness.run([
      'create',
      '--name',
      'prod',
      '--version-id',
      '7',
      '--vpc-id',
      '55',
      '--control-plane-plan-id',
      '1565',
      '--node-pool-plan-id',
      '1565',
      '--wait',
      '--wait-timeout',
      '1s'
    ])) as { waited: boolean };

    expect(result.waited).toBe(true);
  });
});

describe('tir kubernetes delete and pool-gone branches', () => {
  it('maps a cluster delete refusal', async () => {
    const deleteCluster = vi.fn(() =>
      Promise.reject(apiError(412, 'inventory temporarily unavailable'))
    );
    const harness = await createHarness({ kubernetes: { deleteCluster } });

    await expect(
      harness.run(['delete', '103', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NO_CAPACITY' });
  });

  it('times out waiting for a pool delete', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValue(clusterWith());
    const harness = await createHarness({ kubernetes: { getCluster } });

    const error = (await failureOf(
      harness.run([
        'node-pool',
        'delete',
        '103',
        '412',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toContain(412);
  });

  it('passes through a non-404 read error while waiting for a pool delete', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockRejectedValue(apiError(500, 'boom'));
    const harness = await createHarness({ kubernetes: { getCluster } });

    await expect(
      harness.run([
        'node-pool',
        'delete',
        '103',
        '412',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('prints help when no kubernetes subcommand is given', async () => {
    const harness = await createHarness();

    await expect(harness.run([], { json: false })).resolves.toBe('');
  });

  it('normalizes a numeric-string memory warning path', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['node-pool', 'get', '103', '412'])) as {
      item: { plan: { memory: string } };
    };

    expect(result.item.plan.memory).toBe('8GB');
  });
});

describe('tir kubernetes extra branch coverage', () => {
  it('does not read autoscaling for a pool whose role is master', async () => {
    const getCluster = vi.fn(() =>
      Promise.resolve({
        ...PROD,
        node_pools: [
          { ...PROD.node_pools![0], role: 'master' },
          PROD.node_pools![1]
        ]
      })
    );
    const harness = await createHarness({ kubernetes: { getCluster } });

    const result = (await harness.run(['node-pool', 'get', '103', '411'])) as {
      item: { role: string };
      size: { max_nodes: number | null };
    };

    expect(result.item.role).toBe('control_plane');
    expect(result.size.max_nodes).toBeNull();
    expect(harness.kubernetes.getAutoscaling).not.toHaveBeenCalled();
  });

  it('omits the node when the node metric reply has none', async () => {
    const getNodeMonitoring = vi.fn(() => Promise.resolve({ graphs: {} }));
    const harness = await createHarness({ kubernetes: { getNodeMonitoring } });

    const result = (await harness.run([
      'metric',
      'list',
      '103',
      '--node-name',
      'node-1'
    ])) as { node?: unknown };

    expect(result.node).toBeUndefined();
  });

  it('clears taints through the update path', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(clusterWith())
      .mockResolvedValueOnce(clusterWith({ taints: [] }));
    const updateNodePoolConfig = vi.fn(() => Promise.resolve({}));
    const harness = await createHarness({
      kubernetes: { getCluster, updateNodePoolConfig }
    });

    const result = (await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--clear-taints'
    ])) as { changed: boolean };

    expect(result.changed).toBe(true);
    expect(updateNodePoolConfig).toHaveBeenCalledWith(103, 412, {
      labels: [{ key: 'team', value: 'ml' }],
      taints: []
    });
  });

  it('sends only control plane billing when the worker is hourly', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      'create',
      '--name',
      'prod',
      '--version-id',
      '7',
      '--vpc-id',
      '55',
      '--control-plane-plan-id',
      '1565',
      '--control-plane-billing-type',
      'committed',
      '--control-plane-committed-plan-id',
      '2699',
      '--node-pool-plan-id',
      '1565',
      '--force'
    ])) as {
      billing?: {
        control_plane: { billing_type: string };
        node_pool: { billing_type: string };
      };
    };

    expect(result.billing?.control_plane.billing_type).toBe('committed');
    expect(result.billing?.node_pool.billing_type).toBe('hourly');
    const body = harness.kubernetes.createCluster.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body).toHaveProperty('control_plane_committed_instance_policy');
  });

  it('skips a master pool and waits for the matching worker count', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce({
        ...PROD,
        status: 'ready',
        node_pools: [
          { ...PROD.node_pools![0], role: 'master' },
          workerPool({ ready_replicas: 2, replicas: 3, status: 'ready' })
        ]
      })
      .mockResolvedValue({
        ...PROD,
        status: 'ready',
        node_pools: [
          { ...PROD.node_pools![0], role: 'master' },
          workerPool({ ready_replicas: 3, replicas: 3, status: 'ready' })
        ]
      });
    const createCluster = vi.fn(() =>
      Promise.resolve({ ...PROD, status: 'queued' })
    );
    const harness = await createHarness({
      kubernetes: { createCluster, getCluster }
    });

    const result = (await harness.run([
      'create',
      '--name',
      'prod',
      '--version-id',
      '7',
      '--vpc-id',
      '55',
      '--control-plane-plan-id',
      '1565',
      '--node-pool-plan-id',
      '1565',
      '--wait',
      '--wait-timeout',
      '1s'
    ])) as { waited: boolean };

    expect(result.waited).toBe(true);
  });
});
