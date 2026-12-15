import { AppError } from '../../../../src/core/errors.js';
import { createHarness, failureOf, PROD } from './harness.js';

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

describe('tir kubernetes reads and plan list', () => {
  it('lists versions', async () => {
    const harness = await createHarness();

    expect(await harness.run(['version', 'list'])).toEqual({
      action: 'version-list',
      items: [{ id: 7, version: 'v1.31.4' }]
    });
  });

  it('lists plans without free or monthly plans, plus the storage price', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['plan', 'list'])) as {
      items: { name: string; hourly: { plan_id: number } | null }[];
      storage: Record<string, unknown>;
    };

    expect(result.items.map((item) => item.name)).toEqual([
      'C3.8GB',
      'GDC.H100'
    ]);
    expect(result.items[0]?.hourly?.plan_id).toBe(1565);
    expect(result.storage).toEqual({
      currency: 'INR',
      plan_id: 5001,
      price: 7,
      unit: 'GB-month'
    });
  });

  it('reports no storage price when the storage group is missing', async () => {
    const harness = await createHarness({ storage: {} });

    const result = (await harness.run(['plan', 'list'])) as {
      storage: unknown;
    };

    expect(result.storage).toBeNull();
  });

  it('normalizes a cluster: roles, memory, prefixed keys, null autoscaling', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['get', '103'])) as {
      item: {
        control_plane_nodes: number;
        failed_node_pool_ids: number[];
        node_pools: {
          autoscaling: unknown;
          labels: { key: string; value: string }[];
          memory: unknown;
          plan: { memory: string; vcpu: number };
          role: string;
          taints: { key: string }[];
        }[];
        nodes: { role: string }[];
        version_id: number;
      };
    };

    expect(result.item.version_id).toBe(7);
    expect(result.item.control_plane_nodes).toBe(3);
    expect(result.item.failed_node_pool_ids).toEqual([]);
    expect(result.item.node_pools[0]?.role).toBe('control_plane');
    expect(result.item.node_pools[1]?.role).toBe('worker');
    expect(result.item.node_pools[0]?.plan).toMatchObject({
      memory: '8GB',
      vcpu: 4
    });
    expect(result.item.node_pools[1]?.autoscaling).toBeNull();
    expect(result.item.node_pools[1]?.labels).toEqual([
      { key: 'node.e2enetworks.com/team', value: 'ml' }
    ]);
    expect(result.item.node_pools[1]?.taints[0]?.key).toBe(
      'node.e2enetworks.com/gpu'
    );
    expect(result.item.nodes[0]?.role).toBe('worker');
  });

  it('drops detail-only fields from list items', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['list'])) as {
      items: Record<string, unknown>[];
    };

    expect(result.items[0]).not.toHaveProperty('nodes');
    expect(result.items[0]).not.toHaveProperty('api_server_endpoint');
    expect(result.items[0]).not.toHaveProperty('version_id');
    expect(result.items[0]).toMatchObject({ id: 103, status: 'ready' });
  });
});

describe('tir kubernetes delete', () => {
  it('waits until the cluster is gone', async () => {
    const getCluster = vi
      .fn()
      .mockResolvedValueOnce(PROD)
      .mockResolvedValueOnce({ ...PROD, status: 'deleting' })
      .mockRejectedValue(apiError(404, 'Tenant cluster not found.'));
    const harness = await createHarness({ kubernetes: { getCluster } });

    const result = await harness.run(['delete', '103', '--force', '--wait']);

    expect(result).toMatchObject({
      action: 'delete',
      cancelled: false,
      cluster_id: 103,
      status: 'deleting',
      waited: true
    });
    expect(harness.kubernetes.deleteCluster).toHaveBeenCalledWith(103);
    expect(harness.stderr.buffer).toContain('Cluster 103: deleting');
    expect(harness.stderr.buffer).toContain('Cluster 103: deleted');
  });

  it('cancels unless the cluster name is typed, as the console asks', async () => {
    const harness = await createHarness({ interactive: true });
    harness.prompt.mockResolvedValue('103');

    const output = await harness.run(['delete', '103'], { json: false });
    expect(output).toContain('Deletion cancelled');
    expect(harness.kubernetes.deleteCluster).not.toHaveBeenCalled();
    expect(harness.prompt).toHaveBeenCalledWith(
      'Delete Kubernetes cluster prod (103)? Its pools, nodes and volumes are removed.\nType the cluster name to confirm (prod): '
    );
  });

  it('deletes once the cluster name is typed', async () => {
    const harness = await createHarness({ interactive: true });
    harness.prompt.mockResolvedValue('prod');

    await harness.run(['delete', '103'], { json: false });
    expect(harness.kubernetes.deleteCluster).toHaveBeenCalledWith(103);
  });

  it('says committed time is not refunded when a pool is committed', async () => {
    const committed = {
      ...PROD,
      node_pools: (PROD.node_pools ?? []).map((pool, index) =>
        index === 0
          ? {
              ...pool,
              sku_details: {
                ...pool.sku_details,
                plan: { ...pool.sku_details?.plan, sku_type: 'committed' }
              }
            }
          : pool
      )
    };
    const harness = await createHarness({
      interactive: true,
      kubernetes: { getCluster: vi.fn(() => Promise.resolve(committed)) }
    });
    harness.prompt.mockResolvedValue('prod');

    await harness.run(['delete', '103'], { json: false });
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Committed time left on its pools is not refunded.'
      )
    );
  });

  it('fails on a missing cluster before deleting, even with --force', async () => {
    const harness = await createHarness({
      kubernetes: {
        getCluster: vi.fn(() =>
          Promise.reject(apiError(404, 'Tenant cluster not found.'))
        )
      }
    });

    await expect(
      harness.run(['delete', '130', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    expect(harness.kubernetes.deleteCluster).not.toHaveBeenCalled();
  });
});

describe('tir kubernetes node pools', () => {
  it('creates a pool and sends the billing trio when committed', async () => {
    const harness = await createHarness();
    const result = await harness.run([
      'node-pool',
      'create',
      '103',
      '--name',
      'system',
      '--plan-id',
      '1565',
      '--nodes',
      '2',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--force'
    ]);

    expect(harness.kubernetes.createNodePool).toHaveBeenCalledWith(103, {
      committed_instance_policy: 'auto_renew',
      labels: [],
      name: 'system',
      next_sku_item_price_id: 2699,
      replicas: 2,
      sku_id: 88,
      sku_item_price_id: 2699,
      taints: []
    });
    expect(result).toMatchObject({
      action: 'node-pool-create',
      cluster_id: 103,
      waited: false
    });
  });

  it('asks before a GPU pool without the GPU operator', async () => {
    const harness = await createHarness();
    const error = (await failureOf(
      harness.run([
        'node-pool',
        'create',
        '103',
        '--name',
        'gpu',
        '--plan-id',
        '2301'
      ])
    )) as AppError;

    expect(error.code).toBe('CONFIRMATION_REQUIRED');
    expect(error.details.join(' ')).toContain('cannot run GPU pods');
    expect(harness.kubernetes.createNodePool).not.toHaveBeenCalled();
  });

  it('creates a forced GPU pool with the warning', async () => {
    const harness = await createHarness();
    const result = (await harness.run([
      'node-pool',
      'create',
      '103',
      '--name',
      'gpu',
      '--plan-id',
      '2301',
      '--force'
    ])) as { warnings?: string[] };

    expect(result.warnings).toEqual([
      'GPU nodes will bill but cannot run GPU pods.'
    ]);
  });

  it('refuses pools on a cluster that is not settled', async () => {
    const harness = await createHarness({
      kubernetes: {
        getCluster: vi
          .fn()
          .mockResolvedValue({ ...PROD, status: 'worker_joining' })
      }
    });

    const error = (await failureOf(
      harness.run([
        'node-pool',
        'create',
        '103',
        '--name',
        'system',
        '--plan-id',
        '1565'
      ])
    )) as AppError;
    expect(error.code).toBe('TIR_KUBERNETES_NOT_SETTLED');
    expect(harness.kubernetes.createNodePool).not.toHaveBeenCalled();
  });

  it('returns changed:false for a fixed resize that matches', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'node-pool',
      'resize',
      '103',
      '412',
      '--nodes',
      '3'
    ]);

    expect(result).toMatchObject({
      action: 'node-pool-resize',
      changed: false,
      mode: 'fixed',
      waited: false
    });
    expect(harness.kubernetes.updateAutoscaling).not.toHaveBeenCalled();
  });

  it('asks before shrinking and sends a fixed size when forced', async () => {
    const harness = await createHarness();
    const error = (await failureOf(
      harness.run(['node-pool', 'resize', '103', '412', '--nodes', '2'])
    )) as AppError;
    expect(error.code).toBe('CONFIRMATION_REQUIRED');

    await harness.run([
      'node-pool',
      'resize',
      '103',
      '412',
      '--nodes',
      '2',
      '--force'
    ]);
    expect(harness.kubernetes.updateAutoscaling).toHaveBeenCalledWith(
      103,
      412,
      { max_replicas: 2, min_replicas: 2, triggers: [] }
    );
  });

  it('sends autoscaling triggers with null timing', async () => {
    const harness = await createHarness();

    await harness.run([
      'node-pool',
      'resize',
      '103',
      '412',
      '--min-nodes',
      '2',
      '--max-nodes',
      '8',
      '--cpu-target',
      '70'
    ]);

    expect(harness.kubernetes.updateAutoscaling).toHaveBeenCalledWith(
      103,
      412,
      {
        max_replicas: 8,
        min_replicas: 2,
        polling_interval_seconds: null,
        scale_down_stabilization_window_seconds: null,
        scale_up_stabilization_window_seconds: null,
        triggers: [{ target_utilization_percent: 70, type: 'cpu' }]
      }
    );
  });

  it('refuses resizing the control plane and a committed pool', async () => {
    const control = await createHarness();
    await expect(
      control.run(['node-pool', 'resize', '103', '411', '--nodes', '5'])
    ).rejects.toMatchObject({ exitCode: 2 });

    const committed = await createHarness({
      kubernetes: {
        getCluster: vi.fn().mockResolvedValue(committedProd())
      }
    });
    await expect(
      committed.run(['node-pool', 'resize', '103', '412', '--nodes', '5'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('keeps taints when labels are replaced and clears taints', async () => {
    const harness = await createHarness();
    await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--label',
      'role=system'
    ]);
    expect(harness.kubernetes.updateNodePoolConfig).toHaveBeenCalledWith(
      103,
      412,
      {
        labels: [{ key: 'role', value: 'system' }],
        taints: [{ effect: 'NoSchedule', key: 'gpu', value: 'true' }]
      }
    );

    const cleared = await createHarness();
    await cleared.run(['node-pool', 'update', '103', '412', '--clear-taints']);
    expect(cleared.kubernetes.updateNodePoolConfig).toHaveBeenCalledWith(
      103,
      412,
      { labels: [{ key: 'team', value: 'ml' }], taints: [] }
    );
  });

  it('warns about a NoExecute taint on update', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--taint',
      'dedicated=system:NoExecute'
    ])) as { warnings?: string[] };

    expect(result.warnings?.[0]).toContain('NoExecute');
  });

  it('sends a renewal change as a PUT', async () => {
    const harness = await createHarness({
      kubernetes: { getCluster: vi.fn().mockResolvedValue(committedProd()) }
    });

    await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--post-commit-behavior',
      'hourly'
    ]);

    expect(harness.kubernetes.updateCommittedPlan).toHaveBeenCalledWith(
      103,
      412,
      {
        next_sku_item_price_id: 1565,
        updation_policy: 'convert_to_hourly_billing'
      }
    );
  });

  it('refuses a convert when the pool plan is not in the list', async () => {
    const unknownPlan = committedProd();
    unknownPlan.node_pools![1]!.sku_details = {
      ...unknownPlan.node_pools![1]!.sku_details!,
      plan: {
        ...unknownPlan.node_pools![1]!.sku_details!.plan!,
        sku_item_price_id: 9999,
        sku_type: 'hourly'
      }
    };
    const harness = await createHarness({
      kubernetes: { getCluster: vi.fn().mockResolvedValue(unknownPlan) }
    });

    const error = (await failureOf(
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
    )) as AppError;

    expect(error.code).toBe('USAGE');
    expect(error.message).toContain('not in the Kubernetes plan list');
    expect(harness.kubernetes.updateCommittedPlan).not.toHaveBeenCalled();
  });

  it('asks one Continue? when a GPU committed pool has both questions', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(true);

    await harness.run(
      [
        'node-pool',
        'create',
        '103',
        '--name',
        'gpu',
        '--plan-id',
        '2301',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2299'
      ],
      { json: false }
    );

    const question = harness.confirm.mock.calls[0]?.[0] as string;
    expect(question).toContain('cannot run GPU pods');
    expect(question.match(/Continue\?/g)).toHaveLength(1);
    expect(question.trim().endsWith('Continue?')).toBe(true);
  });

  it('converts a pool with the frozen trio and asks first', async () => {
    const harness = await createHarness();
    const error = (await failureOf(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--post-commit-behavior',
        'hourly'
      ])
    )) as AppError;
    expect(error.code).toBe('CONFIRMATION_REQUIRED');
    expect(harness.kubernetes.updateCommittedPlan).not.toHaveBeenCalled();

    await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--post-commit-behavior',
      'hourly',
      '--force'
    ]);
    expect(harness.kubernetes.updateCommittedPlan).toHaveBeenCalledWith(
      103,
      412,
      {
        next_sku_item_price_id: 1565,
        sku_item_price_id: 2699,
        updation_policy: 'convert_to_hourly_billing'
      }
    );
  });

  it('refuses D9 usage errors and a second convert', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--committed-plan-id',
        '2699'
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      harness.run([
        'node-pool',
        'update',
        '103',
        '412',
        '--billing-type',
        'hourly'
      ])
    ).rejects.toMatchObject({ exitCode: 2 });

    const committed = await createHarness({
      kubernetes: { getCluster: vi.fn().mockResolvedValue(committedProd()) }
    });
    await expect(
      committed.run([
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
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('no-ops a renewal that is already set', async () => {
    const harness = await createHarness({
      kubernetes: { getCluster: vi.fn().mockResolvedValue(committedProd()) }
    });

    const result = await harness.run([
      'node-pool',
      'update',
      '103',
      '412',
      '--post-commit-behavior',
      'auto-renew'
    ]);
    expect(result).toMatchObject({
      action: 'node-pool-update',
      change: 'renewal',
      changed: false
    });
    expect(harness.kubernetes.updateCommittedPlan).not.toHaveBeenCalled();
  });

  it('maps the last-pool refusal', async () => {
    const harness = await createHarness({
      kubernetes: {
        deleteNodePool: vi
          .fn()
          .mockRejectedValue(
            apiError(
              412,
              'The last worker node pool of a cluster cannot be removed.'
            )
          )
      }
    });

    const error = (await failureOf(
      harness.run(['node-pool', 'delete', '103', '412', '--force'])
    )) as AppError;
    expect(error.code).toBe('TIR_KUBERNETES_LAST_POOL');
    expect(error.suggestion).toContain('kubernetes delete 103');
  });

  it('refuses to delete the control plane pool', async () => {
    const harness = await createHarness();

    const error = (await failureOf(
      harness.run(['node-pool', 'delete', '103', '411', '--force'])
    )) as AppError;
    expect(error.code).toBe('TIR_KUBERNETES_CONTROL_PLANE_POOL');
    expect(error.suggestion).toContain('kubernetes delete 103');
    expect(harness.kubernetes.deleteNodePool).not.toHaveBeenCalled();
  });
});

describe('tir kubernetes reserved IPs', () => {
  it('carries the unsynced pool warning in JSON', async () => {
    const harness = await createHarness({
      kubernetes: {
        listLbIps: vi.fn().mockResolvedValue({
          lb_ips: [],
          pool_name: 'cluster-103',
          pool_synced: false,
          sync_error: 'timeout'
        })
      }
    });

    const result = (await harness.run(['reserved-ip', 'list', '103'])) as {
      warnings?: string[];
    };

    expect(result.warnings?.[0]).toContain('not synced: timeout');
  });

  it('attaches two reserved IPs and reports done ids', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'reserved-ip',
      'attach',
      '103',
      '--reserved-ip-id',
      '901',
      '--reserved-ip-id',
      '902'
    ]);

    expect(harness.kubernetes.attachLbIps).toHaveBeenCalledWith(
      103,
      [901, 902]
    );
    expect(result).toMatchObject({
      action: 'reserved-ip-attach',
      cluster_id: 103,
      done_ids: [901, 902],
      reserved_ip_ids: [901, 902]
    });
  });

  it('detaches one call per id and stops at the first failure with top-level done_ids', async () => {
    const detachLbIp = vi
      .fn()
      .mockResolvedValueOnce({ id: 901, ip_address: '203.0.113.21' })
      .mockRejectedValueOnce(
        apiError(
          412,
          '203.0.113.22 is still in use by the service web in cluster 103.'
        )
      );
    const harness = await createHarness({ kubernetes: { detachLbIp } });

    const error = (await failureOf(
      harness.run([
        'reserved-ip',
        'detach',
        '103',
        '--reserved-ip-id',
        '901',
        '--reserved-ip-id',
        '902',
        '--force'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_KUBERNETES_IP_IN_USE');
    expect(error.doneIds).toEqual([901]);
    expect(error.details.join(' ')).toContain('Already detached: 203.0.113.21');
    expect(detachLbIp).toHaveBeenCalledTimes(2);
  });

  it('asks before detaching', async () => {
    const harness = await createHarness();

    const error = (await failureOf(
      harness.run(['reserved-ip', 'detach', '103', '--reserved-ip-id', '901'])
    )) as AppError;
    expect(error.code).toBe('CONFIRMATION_REQUIRED');
    expect(harness.kubernetes.detachLbIp).not.toHaveBeenCalled();
  });
});

describe('tir kubernetes metrics and errors', () => {
  it('maps 30d to 1mn and returns health rows', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      'metric',
      'list',
      '103',
      '--interval',
      '30d'
    ])) as {
      action: string;
      items: { cpu_utilization: number }[];
    };

    expect(harness.kubernetes.getMonitoring).toHaveBeenCalledWith(103, '1mn');
    expect(result.action).toBe('metric-list');
    expect(result.items[0]?.cpu_utilization).toBe(12.5);
  });

  it('reports null cluster health for a single node', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      'metric',
      'list',
      '103',
      '--node-name',
      'cluster-103-np-412-abc12'
    ])) as { health: unknown; node?: unknown };

    expect(result.health).toBeNull();
    expect(result.node).toBeDefined();
  });

  it('maps a node 404 whose message is a bare status', async () => {
    const harness = await createHarness({
      kubernetes: {
        getNodeMonitoring: vi
          .fn()
          .mockRejectedValue(
            apiError(404, 'Node does not belong to this tenant cluster.')
          )
      }
    });

    const error = (await failureOf(
      harness.run(['metric', 'list', '103', '--node-name', 'missing'])
    )) as AppError;
    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.message).toContain('missing is not in cluster 103');
  });

  it('maps a duplicate name and rewrites tenant cluster in pass-through', async () => {
    const duplicated = await createHarness({
      kubernetes: {
        createCluster: vi
          .fn()
          .mockRejectedValue(
            apiError(
              400,
              'A tenant cluster with this name already exists in this project.'
            )
          )
      }
    });

    const error = (await failureOf(
      duplicated.run([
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
    )) as AppError;
    expect(error.code).toBe('TIR_KUBERNETES_NAME_TAKEN');
    expect(error.message).toContain('already exists');
    expect(error.message).not.toMatch(/tenant cluster/i);

    const passthrough = await createHarness({
      kubernetes: {
        createCluster: vi
          .fn()
          .mockRejectedValue(
            apiError(
              412,
              'Tenant cluster could not be created.',
              'Tenant cluster could not be created.'
            )
          )
      }
    });
    const generic = (await failureOf(
      passthrough.run([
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
    )) as AppError;
    expect(generic.message).toContain('Kubernetes cluster');
  });
});

function committedProd(): typeof PROD {
  const pool = PROD.node_pools![1]!;
  return {
    ...PROD,
    node_pools: [
      PROD.node_pools![0]!,
      {
        ...pool,
        committed_info: {
          end_date: '2027-01-01T00:00:00Z',
          next_sku_item_price: { plan: { sku_item_price_id: 2699 } },
          updation_policy: 'auto_renew'
        },
        sku_details: {
          plan: {
            committed_days: 30,
            currency: 'INR',
            sku_item_price_id: 2699,
            sku_type: 'committed',
            unit_price: 3000
          },
          specs: pool.sku_details?.specs ?? null
        }
      }
    ]
  };
}
