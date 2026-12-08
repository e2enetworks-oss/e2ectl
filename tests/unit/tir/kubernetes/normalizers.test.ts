import {
  toClusterHealth,
  toMetricNode,
  toTirKubernetesCluster,
  toTirKubernetesNode,
  toTirKubernetesNodePool
} from '../../../../src/tir/kubernetes/normalizers.js';
import type {
  TirKubernetesApiCluster,
  TirKubernetesApiNodePool
} from '../../../../src/tir/kubernetes/types.js';

function apiPool(
  overrides: Partial<TirKubernetesApiNodePool> = {}
): TirKubernetesApiNodePool {
  return {
    autoscaling: null,
    committed_info: null,
    created_at: '2026-12-01T10:12:00Z',
    id: 412,
    labels: [{ key: 'team', value: 'ml' }],
    name: 'workers',
    ready_replicas: 3,
    replicas: 3,
    role: 'worker',
    sku_details: {
      plan: {
        committed_days: 0,
        currency: 'INR',
        sku_item_price_id: 1565,
        sku_type: 'hourly',
        unit_price: 4.7
      },
      specs: {
        cpu: 4,
        gpu: 0,
        memory: 8,
        name: 'C3.8GB',
        series: 'CPU',
        sku_id: 88
      }
    },
    status: 'ready',
    taints: [{ effect: 'NoSchedule', key: 'gpu', value: null }],
    ...overrides
  };
}

function apiCluster(
  overrides: Partial<TirKubernetesApiCluster> = {}
): TirKubernetesApiCluster {
  return {
    api_server_endpoint: 'https://203.0.113.10:6443',
    control_plane_replicas: 3,
    created_at: '2026-12-01T10:12:00Z',
    id: 103,
    name: 'prod',
    node_pools: [
      apiPool({ id: 411, name: 'control-plane', role: 'control_plane' }),
      apiPool(),
      apiPool({ id: 413, status: 'failed' })
    ],
    nodes: [
      {
        hostname: 'cluster-103-np-412-abc12',
        id: 9001,
        ip: '10.20.0.15',
        k8s_ready: true,
        node_pool_id: 412,
        role: 'worker',
        state: 'Ready'
      }
    ],
    ready_workers: 3,
    region: 'Delhi',
    status: 'Ready',
    tenant_k8s_version: 'v1.31.4',
    tenant_k8s_version_id: 7,
    vpc: {
      cidr: '10.20.0.0/16',
      name: 'prod-vpc',
      subnet: { cidr: '10.20.0.0/24', name: 'default', subnet_id: 81 },
      vpc_id: 55
    },
    worker_replicas: 3,
    ...overrides
  };
}

describe('toTirKubernetesCluster', () => {
  it('normalizes a list row without detail fields', () => {
    const cluster = toTirKubernetesCluster(apiCluster(), false);

    expect(cluster).toMatchObject({
      control_plane_nodes: 3,
      id: 103,
      location: 'Delhi',
      name: 'prod',
      ready_worker_nodes: 3,
      status: 'ready',
      version: 'v1.31.4',
      worker_nodes: 3
    });
    expect(cluster.failed_node_pool_ids).toEqual([413]);
    expect(cluster).not.toHaveProperty('nodes');
    expect(cluster).not.toHaveProperty('api_server_endpoint');
    expect(cluster.vpc).toEqual({
      cidr: '10.20.0.0/16',
      id: 55,
      name: 'prod-vpc',
      subnet: { cidr: '10.20.0.0/24', id: 81, name: 'default' }
    });
  });

  it('adds detail fields and falls back for missing values', () => {
    const cluster = toTirKubernetesCluster(
      apiCluster({
        api_server_endpoint: null,
        control_plane_replicas: null,
        created_at: null,
        node_pools: null,
        nodes: null,
        ready_workers: null,
        region: null,
        tenant_k8s_version: null,
        tenant_k8s_version_id: null,
        vpc: null,
        worker_replicas: null
      }),
      true
    );

    expect(cluster.api_server_endpoint).toBeNull();
    expect(cluster.version_id).toBeNull();
    expect(cluster.control_plane_nodes).toBe(0);
    expect(cluster.worker_nodes).toBe(0);
    expect(cluster.ready_worker_nodes).toBe(0);
    expect(cluster.created_at).toBeNull();
    expect(cluster.location).toBeNull();
    expect(cluster.version).toBeNull();
    expect(cluster.vpc).toBeNull();
    expect(cluster.node_pools).toEqual([]);
    expect(cluster.nodes).toEqual([]);
  });

  it('keeps a vpc with a null subnet and missing fields', () => {
    const cluster = toTirKubernetesCluster(
      apiCluster({
        vpc: { cidr: null, name: null, subnet: null, vpc_id: null }
      }),
      false
    );

    expect(cluster.vpc).toEqual({
      cidr: null,
      id: null,
      name: null,
      subnet: null
    });
  });
});

describe('toTirKubernetesNodePool', () => {
  it('normalizes a fixed pool with prefixed labels and taints', () => {
    const pool = toTirKubernetesNodePool(apiPool());

    expect(pool).toMatchObject({
      id: 412,
      name: 'workers',
      nodes: 3,
      ready_nodes: 3,
      role: 'worker',
      status: 'ready',
      autoscaling: null,
      commitment: null
    });
    expect(pool.labels).toEqual([
      { key: 'node.e2enetworks.com/team', value: 'ml' }
    ]);
    expect(pool.taints).toEqual([
      {
        effect: 'NoSchedule',
        key: 'node.e2enetworks.com/gpu',
        value: ''
      }
    ]);
  });

  it('detects dynamic autoscaling only when the max is above the min', () => {
    expect(
      toTirKubernetesNodePool(
        apiPool({ autoscaling: { max_replicas: 8, min_replicas: 2 } })
      ).autoscaling
    ).toEqual({ max_nodes: 8, min_nodes: 2 });
    expect(
      toTirKubernetesNodePool(
        apiPool({ autoscaling: { max_replicas: 3, min_replicas: 3 } })
      ).autoscaling
    ).toBeNull();
    expect(
      toTirKubernetesNodePool(
        apiPool({ autoscaling: { max_replicas: null, min_replicas: null } })
      ).autoscaling
    ).toBeNull();
  });

  it('maps committed billing, policy, next plan and end date', () => {
    const pool = toTirKubernetesNodePool(
      apiPool({
        committed_info: {
          end_date: '2027-01-01',
          next_sku_item_price: { plan: { sku_item_price_id: 1565 } },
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
          specs: {
            cpu: '8',
            gpu: '1',
            gpu_card_type: 'H100',
            memory: '120GB',
            name: 'GDC.H100',
            series: 'GPU',
            sku_id: 120
          }
        }
      })
    );

    expect(pool.plan).toMatchObject({
      billing_type: 'committed',
      committed_days: 30,
      gpu: { count: 1, type: 'H100' },
      memory: '120GB',
      name: 'GDC.H100',
      plan_id: 2699,
      price: 3000,
      series: 'GPU',
      vcpu: 8
    });
    expect(pool.commitment).toEqual({
      end_date: '2027-01-01',
      next_plan_id: 1565,
      post_commit_behavior: 'auto-renew'
    });
  });

  it.each([
    ['convert_to_hourly_billing', 'hourly'],
    ['auto_terminate', 'delete'],
    ['something_else', null]
  ] as const)('maps policy %s as %s', (policy, expected) => {
    const pool = toTirKubernetesNodePool(
      apiPool({
        sku_details: {
          plan: {
            currency: 'INR',
            sku_item_price_id: 2699,
            sku_type: 'committed',
            unit_price: 3000
          },
          specs: { cpu: 4 }
        },
        committed_info: { updation_policy: policy }
      })
    );
    expect(pool.commitment?.post_commit_behavior).toBe(expected);
  });

  it('treats a missing plan, empty fields and unknown roles', () => {
    const pool = toTirKubernetesNodePool(
      apiPool({
        created_at: null,
        labels: null,
        name: 'pool',
        ready_replicas: null,
        replicas: null,
        role: 'master',
        sku_details: null,
        status: null,
        taints: null
      })
    );

    expect(pool.role).toBe('control_plane');
    expect(pool.plan).toBeNull();
    expect(pool.labels).toEqual([]);
    expect(pool.taints).toEqual([]);
    expect(pool.nodes).toBe(0);
    expect(pool.ready_nodes).toBe(0);
    expect(pool.created_at).toBeNull();
    expect(pool.status).toBe('');
  });

  it('keeps an already prefixed label and taint key', () => {
    const pool = toTirKubernetesNodePool(
      apiPool({
        labels: [{ key: 'node.e2enetworks.com/team', value: 'ml' }],
        taints: [{ effect: 'NoExecute', key: 'node.e2enetworks.com/gpu' }]
      })
    );

    expect(pool.labels[0]?.key).toBe('node.e2enetworks.com/team');
    expect(pool.taints[0]?.value).toBe('');
    expect(pool.taints[0]?.key).toBe('node.e2enetworks.com/gpu');
  });

  it('falls back to worker for a null role and empty specs', () => {
    const pool = toTirKubernetesNodePool(
      apiPool({
        role: null,
        sku_details: {
          plan: null,
          specs: { cpu: null, gpu: null, memory: null }
        }
      })
    );

    expect(pool.role).toBe('worker');
    expect(pool.plan).toMatchObject({
      billing_type: null,
      gpu: null,
      memory: null,
      vcpu: null
    });
  });
});

describe('toTirKubernetesNode', () => {
  it('normalizes a ready worker and a missing field', () => {
    expect(
      toTirKubernetesNode({
        hostname: 'node-1',
        id: 9001,
        ip: '10.20.0.15',
        k8s_ready: true,
        node_pool_id: 412,
        role: 'worker',
        state: 'Ready'
      })
    ).toEqual({
      hostname: 'node-1',
      id: 9001,
      ip: '10.20.0.15',
      kubernetes_ready: true,
      message: null,
      node_pool_id: 412,
      role: 'worker',
      state: 'ready'
    });

    expect(
      toTirKubernetesNode({
        id: 1,
        k8s_ready: null,
        role: 'master',
        state: null
      })
    ).toMatchObject({
      hostname: null,
      ip: null,
      kubernetes_ready: false,
      node_pool_id: null,
      role: 'control_plane',
      state: ''
    });
  });
});

describe('metrics normalizers', () => {
  it('normalizes a metric node', () => {
    expect(
      toMetricNode({
        cpu_utilization: 12.5,
        gpu_metrics: { gpu_utilization: 40 },
        hostname: 'node-1',
        pool_name: 'workers',
        role: 'worker',
        state: 'Ready'
      })
    ).toMatchObject({
      cpu_utilization: 12.5,
      disk_utilization: null,
      gpu_metrics: { gpu_utilization: 40 },
      hostname: 'node-1',
      load_average: null,
      memory_utilization: null,
      pool_name: 'workers',
      role: 'worker',
      state: 'ready',
      total_gpu: 0,
      total_gpu_memory: 0,
      uptime: null
    });
  });

  it('normalizes null and undefined cluster health to null fields', () => {
    expect(toClusterHealth(null)).toEqual({
      gpu_metrics: null,
      gpu_performance_metrics: null,
      metrics: null,
      nodes_role_count: null,
      nodes_state_count: null,
      provisioned_cpu: null,
      ready_nodes: null,
      total_disk: null,
      total_gpu: null,
      total_gpu_memory: null,
      total_memory: null,
      total_nodes: null
    });
    expect(toClusterHealth(undefined).ready_nodes).toBeNull();
    expect(toClusterHealth({ ready_nodes: 1 }).ready_nodes).toBe(1);
  });
});

describe('normalizer fallbacks', () => {
  it('treats a vpc without a subnet key as no subnet', () => {
    const cluster = toTirKubernetesCluster(
      apiCluster({ vpc: { cidr: null, name: 'vpc', vpc_id: 1 } }),
      false
    );
    expect(cluster.vpc?.subnet).toBeNull();
  });

  it('treats a numeric-string memory and a non-numeric count', () => {
    const pool = toTirKubernetesNodePool(
      apiPool({
        sku_details: {
          plan: null,
          specs: { cpu: 'x', gpu: 'x', memory: '8' }
        }
      })
    );
    expect(pool.plan?.memory).toBe('8GB');
    expect(pool.plan?.vcpu).toBeNull();
    expect(pool.plan?.gpu).toBeNull();
  });

  it('normalizes a metric node with no role and no state', () => {
    const node = toMetricNode({ hostname: 'node-1' });
    expect(node.role).toBe('');
    expect(node.state).toBe('');
    expect(node.gpu_metrics).toBeNull();
    expect(node.gpu_performance_metrics).toBeNull();
  });
});
