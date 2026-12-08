import { renderTirKubernetesResult } from '../../../../src/tir/kubernetes/formatter.js';
import type {
  TirKubernetesCluster,
  TirKubernetesCommandResult,
  TirKubernetesNode,
  TirKubernetesNodePool,
  TirKubernetesNodePoolSize,
  TirKubernetesPlan
} from '../../../../src/tir/kubernetes/types.js';

function render(result: TirKubernetesCommandResult): string {
  return renderTirKubernetesResult(result, false);
}

function pool(
  overrides: Partial<TirKubernetesNodePool> = {}
): TirKubernetesNodePool {
  return {
    autoscaling: null,
    commitment: null,
    created_at: '2026-12-01T10:12:00Z',
    id: 411,
    labels: [],
    name: 'workers',
    nodes: 3,
    plan: {
      billing_type: 'hourly',
      committed_days: null,
      currency: 'INR',
      gpu: null,
      memory: '8GB',
      name: 'C3.8GB',
      plan_id: 1565,
      price: 4.7,
      series: 'CPU',
      vcpu: 4
    },
    ready_nodes: 3,
    role: 'worker',
    status: 'ready',
    taints: [],
    ...overrides
  };
}

function node(overrides: Partial<TirKubernetesNode> = {}): TirKubernetesNode {
  return {
    hostname: 'cluster-103-np-412-abc12',
    id: 9001,
    ip: '10.20.0.15',
    kubernetes_ready: true,
    message: null,
    node_pool_id: 412,
    role: 'worker',
    state: 'ready',
    ...overrides
  };
}

function cluster(
  overrides: Partial<TirKubernetesCluster> = {}
): TirKubernetesCluster {
  return {
    api_server_endpoint: 'https://203.0.113.10:6443',
    control_plane_nodes: 3,
    created_at: '2026-12-01T10:12:00Z',
    failed_node_pool_ids: [],
    id: 103,
    location: 'Delhi',
    name: 'prod',
    node_pools: [pool()],
    nodes: [node()],
    ready_worker_nodes: 3,
    status: 'ready',
    version: 'v1.31.4',
    version_id: 7,
    vpc: {
      cidr: '10.20.0.0/16',
      id: 55,
      name: 'prod-vpc',
      subnet: { cidr: '10.20.0.0/24', id: 81, name: 'default' }
    },
    worker_nodes: 3,
    ...overrides
  };
}

const SIZE: TirKubernetesNodePoolSize = {
  cpu_target: null,
  live: null,
  max_nodes: null,
  memory_target: null,
  min_nodes: null,
  polling_interval: null,
  scale_down_window: null,
  scale_up_window: null
};

describe('tir kubernetes formatter json', () => {
  it('serialises the whole result for --json', () => {
    const result = {
      action: 'list',
      items: [cluster()]
    } as TirKubernetesCommandResult;
    const text = renderTirKubernetesResult(result, true);

    expect(JSON.parse(text)).toEqual(result);
    expect(text.endsWith('\n')).toBe(true);
  });
});

describe('tir kubernetes formatter versions and plans', () => {
  it('names an empty version list', () => {
    expect(render({ action: 'version-list', items: [] })).toContain(
      'No Kubernetes versions are offered'
    );
  });

  it('prints a version table', () => {
    const text = render({
      action: 'version-list',
      items: [{ id: 7, version: 'v1.31.4' }]
    });
    expect(text).toContain('v1.31.4');
  });

  it('names an empty plan list', () => {
    expect(render({ action: 'plan-list', items: [], storage: null })).toContain(
      'No Kubernetes plans are offered'
    );
  });

  it('prints plan cells for gpu, price, free nodes and storage', () => {
    const plan: TirKubernetesPlan = {
      billing_type: 'hourly',
      committed_days: null,
      currency: 'INR',
      gpu: { count: 2, type: 'H100' },
      memory: '120GB',
      name: 'GDC.H100',
      plan_id: 2301,
      price: 210,
      series: 'GPU',
      vcpu: 8
    };
    const text = render({
      action: 'plan-list',
      items: [
        {
          ...plan,
          available: true,
          available_nodes: 4,
          committed: [],
          hourly: { plan_id: 2301, price: 210 }
        },
        {
          ...plan,
          available: true,
          available_nodes: 2,
          committed: [],
          gpu: { count: null, type: 'H100' },
          hourly: null,
          memory: null,
          name: 'GPU Only',
          vcpu: null
        },
        {
          ...plan,
          committed: [],
          gpu: null,
          hourly: { plan_id: 1, price: null },
          name: 'No GPU',
          available: false,
          available_nodes: null
        }
      ] as never,
      storage: { currency: 'INR', plan_id: 5001, price: 7, unit: 'GB-month' }
    });

    expect(text).toContain('2x H100');
    expect(text).toContain('210 INR');
    expect(text).toContain('Storage (volumes created in the cluster): 7 INR');
    expect(text).toContain('H100');
    expect(text).toContain('No GPU');
  });

  it('marks a missing storage price', () => {
    const text = render({
      action: 'plan-list',
      items: [
        {
          available: true,
          available_nodes: 4,
          committed: [],
          currency: 'INR',
          gpu: null,
          hourly: { plan_id: 1565, price: 4.7 },
          memory: '8GB',
          name: 'C3.8GB',
          series: 'CPU',
          vcpu: 4
        }
      ] as never,
      storage: null
    });
    expect(text).toContain('Storage price is not listed.');
    expect(text).toContain('yes');
  });
});

describe('tir kubernetes formatter clusters', () => {
  it('names an empty cluster list', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No Kubernetes clusters in this project'
    );
  });

  it('prints a list row and counts failed pools', () => {
    expect(
      render({
        action: 'list',
        items: [
          cluster({ failed_node_pool_ids: [1] }),
          cluster({ failed_node_pool_ids: [1, 2] })
        ]
      })
    ).toContain('2 pools failed');
  });

  it('prints a cluster detail with a vpc subnet name', () => {
    const text = render({ action: 'get', item: cluster() });
    expect(text).toContain('prod-vpc 10.20.0.0/16 (subnet default)');
    expect(text).toContain('cluster-103-np-412-abc12');
  });

  it('falls back for null vpc, subnet, endpoint, version and location', () => {
    const text = render({
      action: 'get',
      item: cluster({
        api_server_endpoint: null,
        created_at: null,
        location: null,
        nodes: [],
        version: null,
        vpc: null
      })
    });
    expect(text).toContain('Node list not available');
  });

  it('uses the subnet id when the name is missing and skips a null subnet', () => {
    expect(
      render({
        action: 'get',
        item: cluster({
          nodes: [],
          vpc: {
            cidr: null,
            id: 55,
            name: null,
            subnet: { cidr: null, id: 81, name: null }
          }
        })
      })
    ).toContain('(subnet 81)');
    expect(
      render({
        action: 'get',
        item: cluster({
          nodes: [],
          vpc: { cidr: '10.0.0.0/16', id: 55, name: 'vpc', subnet: null }
        })
      })
    ).toContain('vpc 10.0.0.0/16');
  });

  it('prints node rows with missing hostname, pool and ip', () => {
    const text = render({
      action: 'get',
      item: cluster({
        nodes: [node({ hostname: null, ip: null, node_pool_id: null })]
      })
    });
    expect(text).toContain('-');
  });
});

describe('tir kubernetes formatter create/delete/kubeconfig', () => {
  it('prints a queued create', () => {
    const text = render({
      action: 'create',
      cancelled: false,
      items: [cluster()],
      waited: false
    });
    expect(text).toContain('is queued');
  });

  it('prints a waited create', () => {
    expect(
      render({
        action: 'create',
        cancelled: false,
        items: [cluster()],
        waited: true
      })
    ).toContain('is ready.');
  });

  it('prints a cancelled create', () => {
    expect(
      render({ action: 'create', cancelled: true, items: [], waited: false })
    ).toContain('Creation cancelled');
  });

  it('prints delete states', () => {
    expect(
      render({
        action: 'delete',
        cancelled: false,
        cluster_id: 103,
        waited: true
      })
    ).toContain('Deleting Kubernetes cluster 103.');
    expect(
      render({
        action: 'delete',
        cancelled: true,
        cluster_id: 103,
        waited: false
      })
    ).toContain('Deletion cancelled.');
  });

  it('prints kubeconfig get with and without a trailing newline', () => {
    expect(
      render({
        action: 'kubeconfig-get',
        cluster_id: 103,
        context: 'tir-prod-103',
        kubeconfig: 'apiVersion: v1'
      })
    ).toBe('apiVersion: v1\n');
    expect(
      render({
        action: 'kubeconfig-get',
        cluster_id: 103,
        context: 'tir-prod-103',
        kubeconfig: 'apiVersion: v1\n'
      })
    ).toBe('apiVersion: v1\n');
  });

  it('prints kubeconfig update states', () => {
    const base = {
      action: 'kubeconfig-update' as const,
      cluster_id: 103,
      context: 'tir-prod-103',
      entries: {
        cluster: 'added' as const,
        context: 'added' as const,
        user: 'added' as const
      },
      path: '/tmp/config'
    };
    expect(
      render({
        ...base,
        cancelled: true,
        current_context: null,
        previous_context: null
      })
    ).toContain('Update cancelled');
    expect(
      render({
        ...base,
        cancelled: false,
        current_context: 'tir-prod-103',
        previous_context: 'other'
      })
    ).toContain('switched to it. Previous context: other.');
    expect(
      render({
        ...base,
        cancelled: false,
        current_context: 'other',
        previous_context: null
      })
    ).toContain('Saved context "tir-prod-103"');
  });
});

describe('tir kubernetes formatter node pools', () => {
  it('names an empty pool list', () => {
    expect(
      render({ action: 'node-pool-list', cluster_id: 103, items: [] })
    ).toContain('No node pools on cluster 103.');
  });

  it('prints pool rows for fixed and autoscaled pools', () => {
    const text = render({
      action: 'node-pool-list',
      cluster_id: 103,
      items: [
        pool(),
        pool({
          autoscaling: { max_nodes: 8, min_nodes: 2 },
          plan: null
        })
      ]
    });
    expect(text).toContain('auto 2-8');
    expect(text).toContain('workers');
  });

  it('prints a fixed pool detail with no nodes', () => {
    const text = render({
      action: 'node-pool-get',
      cluster_id: 103,
      item: pool(),
      nodes: [],
      size: SIZE
    });
    expect(text).toContain('fixed');
    expect(text).toContain('No nodes reported for this pool.');
    expect(text).toContain('No nodes reported for this pool.');
  });

  it('prints an autoscaled pool with commitment, labels, taints and size targets', () => {
    const text = render({
      action: 'node-pool-get',
      cluster_id: 103,
      item: pool({
        autoscaling: { max_nodes: 8, min_nodes: 2 },
        commitment: {
          end_date: '2027-01-01',
          next_plan_id: null,
          post_commit_behavior: null
        },
        labels: [{ key: 'team', value: 'ml' }],
        taints: [
          { effect: 'NoSchedule', key: 'gpu', value: '' },
          { effect: 'NoExecute', key: 'spot', value: 'yes' }
        ],
        plan: null
      }),
      nodes: [node({ hostname: null, ip: null, kubernetes_ready: false })],
      size: {
        cpu_target: 70,
        live: null,
        max_nodes: 8,
        memory_target: 60,
        min_nodes: 2,
        polling_interval: 30,
        scale_down_window: 300,
        scale_up_window: 0
      }
    });
    expect(text).toContain('until 2027-01-01');
    expect(text).toContain('2 to 8');
    expect(text).toContain('2-8 (cpu 70%, memory 60%)');
    expect(text).toContain('team=ml');
    expect(text).toContain('gpu:NoSchedule');
    expect(text).toContain('spot=yes:NoExecute');
    expect(text).toContain('no');
  });

  it('prints create states', () => {
    expect(
      render({
        action: 'node-pool-create',
        cancelled: false,
        cluster_id: 103,
        items: [pool({ id: 413, name: 'system' })],
        waited: false
      })
    ).toContain('Added node pool 413 (system)');
    expect(
      render({
        action: 'node-pool-create',
        cancelled: true,
        cluster_id: 103,
        items: [],
        waited: false
      })
    ).toContain('Creation cancelled');
  });

  it('prints resize states', () => {
    expect(
      render({
        action: 'node-pool-resize',
        cancelled: true,
        changed: false,
        cluster_id: 103,
        item: pool(),
        mode: 'fixed',
        node_pool_id: 411,
        waited: false
      })
    ).toContain('Resize cancelled');
    expect(
      render({
        action: 'node-pool-resize',
        cancelled: false,
        changed: false,
        cluster_id: 103,
        item: pool(),
        mode: 'fixed',
        node_pool_id: 411,
        waited: false
      })
    ).toContain('already has that size');
    expect(
      render({
        action: 'node-pool-resize',
        cancelled: false,
        changed: true,
        cluster_id: 103,
        item: pool(),
        mode: 'fixed',
        node_pool_id: 411,
        waited: false
      })
    ).toContain('is set to 3 nodes.');
    expect(
      render({
        action: 'node-pool-resize',
        cancelled: false,
        changed: true,
        cluster_id: 103,
        item: pool({ autoscaling: { max_nodes: 8, min_nodes: 2 } }),
        mode: 'autoscale',
        node_pool_id: 411,
        waited: false
      })
    ).toContain('is set to 2 to 8 nodes.');
  });

  it('prints update states for every change kind', () => {
    const base = {
      action: 'node-pool-update' as const,
      cancelled: false,
      changed: true,
      cluster_id: 103,
      item: pool(),
      node_pool_id: 411,
      waited: false as const
    };
    expect(render({ ...base, cancelled: true, change: 'convert' })).toContain(
      'Update cancelled'
    );
    expect(render({ ...base, changed: false, change: 'convert' })).toContain(
      'already has that setting'
    );
    expect(render({ ...base, change: 'convert' })).toContain(
      'moved to a committed plan'
    );
    expect(render({ ...base, change: 'renewal' })).toContain('renewal updated');
    expect(render({ ...base, change: 'scheduling' })).toContain(
      'labels and taints updated'
    );
  });

  it('prints pool delete states', () => {
    expect(
      render({
        action: 'node-pool-delete',
        cancelled: false,
        cluster_id: 103,
        node_pool_id: 411,
        waited: true
      })
    ).toContain('Deleting node pool 411 from cluster 103.');
    expect(
      render({
        action: 'node-pool-delete',
        cancelled: true,
        cluster_id: 103,
        node_pool_id: 411,
        waited: false
      })
    ).toContain('Deletion cancelled');
  });
});

describe('tir kubernetes formatter reserved IPs', () => {
  it('names an empty pool', () => {
    expect(
      render({
        action: 'reserved-ip-list',
        cluster_id: 103,
        items: [],
        pool_synced: true,
        sync_error: null
      })
    ).toContain('No reserved IPs in the LoadBalancer pool.');
  });

  it('prints pool rows', () => {
    expect(
      render({
        action: 'reserved-ip-list',
        cluster_id: 103,
        items: [{ id: 901, ip_address: '203.0.113.21', status: 'Available' }],
        pool_synced: false,
        sync_error: null
      })
    ).toContain('203.0.113.21');
  });

  it('prints attach and empty attach', () => {
    expect(
      render({
        action: 'reserved-ip-attach',
        cluster_id: 103,
        done_ids: [901],
        ip_addresses: [{ id: 901, ip_address: '203.0.113.21' }],
        reserved_ip_ids: [901]
      })
    ).toContain('Attached 203.0.113.21 to cluster 103.');
    expect(
      render({
        action: 'reserved-ip-attach',
        cluster_id: 103,
        done_ids: [],
        ip_addresses: [],
        reserved_ip_ids: []
      })
    ).toContain('No reserved IPs were attached.');
  });

  it('prints detach, cancelled and empty detach', () => {
    expect(
      render({
        action: 'reserved-ip-detach',
        cancelled: false,
        cluster_id: 103,
        done_ids: [901],
        ip_addresses: [{ id: 901, ip_address: '203.0.113.21' }],
        reserved_ip_ids: [901]
      })
    ).toContain('Detached 203.0.113.21 from cluster 103.');
    expect(
      render({
        action: 'reserved-ip-detach',
        cancelled: true,
        cluster_id: 103,
        done_ids: [],
        ip_addresses: [],
        reserved_ip_ids: [901]
      })
    ).toContain('Detach cancelled');
    expect(
      render({
        action: 'reserved-ip-detach',
        cancelled: false,
        cluster_id: 103,
        done_ids: [],
        ip_addresses: [],
        reserved_ip_ids: []
      })
    ).toContain('No reserved IPs were detached.');
  });
});

describe('tir kubernetes formatter metrics', () => {
  it('prints node metrics with one series entry', () => {
    const text = render({
      action: 'metric-list',
      cluster_id: 103,
      health: null,
      interval: '1h',
      items: [],
      node: { hostname: 'node-1' },
      series: { cpu_utilization: [1, 2] }
    });
    expect(text).toContain('Series: 1 metric in --json.');
  });

  it('prints node metrics with no series and missing values', () => {
    const text = render({
      action: 'metric-list',
      cluster_id: 103,
      health: null,
      interval: '1h',
      items: [],
      node: { hostname: 'node-1' },
      series: {}
    });
    expect(text).toContain('Series: 0 metrics in --json.');
  });

  it('names unavailable cluster health', () => {
    expect(
      render({
        action: 'metric-list',
        cluster_id: 103,
        health: null,
        interval: '1h',
        items: []
      })
    ).toContain('Cluster health is not available.');
  });

  it('prints a cluster summary with no nodes', () => {
    expect(
      render({
        action: 'metric-list',
        cluster_id: 103,
        health: { ready_nodes: null, total_nodes: null },
        interval: '1h',
        items: []
      })
    ).toContain('No nodes are reporting yet.');
  });

  it('prints a cluster summary with node rows and gpu fallbacks', () => {
    const text = render({
      action: 'metric-list',
      cluster_id: 103,
      health: {
        provisioned_cpu: 4,
        ready_nodes: 1,
        total_disk: 100,
        total_gpu: 1,
        total_memory: 8,
        total_nodes: 1
      },
      interval: '1h',
      items: [
        {
          cpu_utilization: 12.5,
          disk_utilization: null,
          gpu_metrics: { DCGM_FI_DEV_GPU_UTIL: 40 },
          gpu_performance_metrics: null,
          hostname: 'node-1',
          load_average: null,
          memory_utilization: 30,
          pool_name: 'workers',
          role: 'worker',
          state: 'ready',
          total_gpu: 1,
          total_gpu_memory: 80,
          uptime: null
        },
        {
          cpu_utilization: null,
          disk_utilization: 40,
          gpu_metrics: { other: null, used: 5 },
          gpu_performance_metrics: null,
          hostname: 'node-2',
          load_average: 0.5,
          memory_utilization: null,
          pool_name: null,
          role: '',
          state: 'ready',
          total_gpu: 0,
          total_gpu_memory: 0,
          uptime: '1 hour'
        },
        {
          cpu_utilization: null,
          disk_utilization: null,
          gpu_metrics: { other: null },
          gpu_performance_metrics: null,
          hostname: 'node-3',
          load_average: null,
          memory_utilization: null,
          pool_name: null,
          role: '',
          state: 'ready',
          total_gpu: 0,
          total_gpu_memory: 0,
          uptime: null
        }
      ]
    });
    expect(text).toContain('1/1 ready');
    expect(text).toContain('node-1');
    expect(text).toContain('node-3');
  });
});

describe('tir kubernetes formatter extra branches', () => {
  it('prints a storage price with no price or currency', () => {
    const text = render({
      action: 'plan-list',
      items: [
        {
          available: true,
          available_nodes: 1,
          committed: [],
          currency: null,
          gpu: { count: 2, type: null },
          hourly: { plan_id: 1, price: 5 },
          memory: null,
          name: 'Plan',
          series: 'GPU',
          vcpu: null
        }
      ] as never,
      storage: { currency: null, plan_id: 1, price: null, unit: 'GB-month' }
    });
    expect(text).toContain('2x');
    expect(text).toContain('per GB per month');
  });

  it('prints pool commitment and size placeholders', () => {
    const text = render({
      action: 'node-pool-get',
      cluster_id: 103,
      item: pool({
        commitment: {
          end_date: null,
          next_plan_id: null,
          post_commit_behavior: null
        }
      }),
      nodes: [],
      size: {
        cpu_target: null,
        live: null,
        max_nodes: 8,
        memory_target: 60,
        min_nodes: null,
        polling_interval: null,
        scale_down_window: null,
        scale_up_window: null
      }
    });
    expect(text).toContain('- until -');
    expect(text).toContain('-8 (memory 60%)');
  });

  it('prints cluster metrics with missing totals', () => {
    const text = render({
      action: 'metric-list',
      cluster_id: 103,
      health: { ready_nodes: null, total_gpu: null, total_nodes: 5 },
      interval: '1h',
      items: []
    });
    expect(text).toContain('-/5 ready');
    expect(text).toMatch(/GPU[^0-9]*0/);
  });

  it('prints a node with undefined gpu metrics', () => {
    const text = render({
      action: 'metric-list',
      cluster_id: 103,
      health: null,
      interval: '1h',
      items: [],
      node: { hostname: 'node-1', gpu_metrics: null }
    });
    expect(text).toContain('Series: 0 metrics');
  });
});

describe('tir kubernetes formatter remaining branches', () => {
  it('prints a GPU plan whose count and type are both missing', () => {
    const text = render({
      action: 'plan-list',
      items: [
        {
          available: false,
          available_nodes: null,
          committed: [],
          currency: null,
          gpu: { count: null, type: null },
          hourly: null,
          memory: null,
          name: 'Plan',
          series: 'GPU',
          vcpu: null
        }
      ] as never,
      storage: null
    });
    expect(text).toContain('Plan');
    expect(text).toContain('Storage price is not listed');
  });

  it('prints list rows with a missing version and created date', () => {
    const text = render({
      action: 'list',
      items: [cluster({ created_at: null, version: null })]
    });
    expect(text).toContain('prod');
  });

  it('prints a cluster whose node list is absent, whose subnet has no name or id, and a not-ready node', () => {
    const noNodes = render({
      action: 'get',
      item: cluster({
        nodes: undefined as unknown as TirKubernetesNode[],
        vpc: {
          cidr: '10.20.0.0/16',
          id: 55,
          name: 'prod-vpc',
          subnet: { cidr: '10.20.0.0/24', id: null, name: null }
        }
      })
    });
    expect(noNodes).toContain('Node list not available');
    expect(noNodes).toContain('subnet -');

    const notReady = render({
      action: 'node-pool-get',
      cluster_id: 103,
      item: pool(),
      nodes: [node({ kubernetes_ready: false })],
      size: SIZE
    });
    expect(notReady).toContain('no');
  });

  it('prints a size with no targets and one bound missing', () => {
    const text = render({
      action: 'node-pool-get',
      cluster_id: 103,
      item: pool(),
      nodes: [],
      size: {
        cpu_target: null,
        live: null,
        max_nodes: 8,
        memory_target: null,
        min_nodes: null,
        polling_interval: null,
        scale_down_window: null,
        scale_up_window: null
      }
    });
    expect(text).toContain('-8');
    expect(text).not.toContain('(');
  });
});
