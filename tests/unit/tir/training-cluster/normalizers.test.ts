import {
  isGpuPlan,
  statusLabel,
  toClusterDetailItem,
  toClusterItem,
  toImageItems,
  toJobItems,
  toNodeItems,
  toPlanItems,
  toStorageItem
} from '../../../../src/tir/training-cluster/normalizers.js';
import type {
  TirTrainingClusterApiItem,
  TirTrainingClusterApiJobs,
  TirTrainingClusterApiMonitoring
} from '../../../../src/tir/training-cluster/types.js';

function apiItem(
  overrides: Partial<TirTrainingClusterApiItem> = {}
): TirTrainingClusterApiItem {
  return {
    committed_info: {
      end_date: '2027-01-01',
      updation_policy: 'auto_renew'
    },
    created_at: '2026-12-01T10:00:00Z',
    id: 77,
    image_version: { id: 7, name: 'Ubuntu', version: '22.04' },
    name: 'train',
    no_of_nodes: 2,
    reserve_ip: [{ ip_address: '203.0.113.9' }, { ip_address: ' ' }],
    sku_details: {
      plan: {
        committed_days: 30,
        currency: 'INR',
        sku_item_price_id: 1565,
        sku_type: 'committed',
        unit_price: 100
      },
      specs: {
        cpu: '32',
        gpu: '8',
        gpu_card_type: 'H100',
        gpu_memory: '80GB',
        memory: '2000 GB',
        name: 'GDC.H100',
        series: 'GPU'
      }
    },
    ssh_keys: [{ label: 'laptop', pk: 1 }, { pk: 2 }],
    ssh_public_ip: '203.0.113.10',
    status: 'Ready',
    workers: { ready: 2, total: 2 },
    ...overrides
  };
}

describe('training cluster status labels', () => {
  it('normalizes empty and snake_case statuses', () => {
    expect(statusLabel(null)).toBe('');
    expect(statusLabel('')).toBe('');
    expect(statusLabel('initializing_worker_nodes')).toBe(
      'Initializing Worker Nodes'
    );
    expect(statusLabel('_ready_')).toBe(' Ready ');
  });
});

describe('toClusterItem', () => {
  it('maps a full cluster', () => {
    expect(toClusterItem(apiItem())).toEqual({
      billing: {
        billing_type: 'committed',
        committed_days: 30,
        committed_until: '2027-01-01',
        currency: 'INR',
        plan_id: 1565,
        post_commit_behavior: 'auto-renew',
        unit_price: 100
      },
      created_at: '2026-12-01T10:00:00Z',
      id: 77,
      image: { name: 'Ubuntu', version: '22.04', version_id: 7 },
      name: 'train',
      nodes: 2,
      plan: {
        gpu: { count: 8, memory: '80GB', type: 'H100' },
        memory: '2000GB',
        name: 'GDC.H100',
        vcpu: 32
      },
      private_cluster_name: null,
      status: 'ready',
      workers: { ready: 2, total: 2 }
    });
  });

  it('falls back for missing fields and hourly billing', () => {
    const cluster = toClusterItem(
      apiItem({
        committed_info: null,
        created_at: null,
        image_version: null,
        no_of_nodes: null,
        sku_details: null,
        status: 'Initializing Worker Nodes',
        workers: null
      })
    );

    expect(cluster.created_at).toBeNull();
    expect(cluster.image).toBeNull();
    expect(cluster.nodes).toBeNull();
    expect(cluster.plan).toEqual({
      gpu: null,
      memory: null,
      name: null,
      vcpu: null
    });
    expect(cluster.workers).toEqual({ ready: 0, total: 0 });
    expect(cluster.status).toBe('initializing_worker_nodes');
    expect(cluster.billing).toMatchObject({
      billing_type: null,
      committed_days: null,
      post_commit_behavior: null
    });
  });

  it.each([
    ['auto_terminate', 'delete'],
    ['convert_to_hourly_billing', 'hourly'],
    ['other', null]
  ] as const)('maps the %s policy', (policy, expected) => {
    expect(
      toClusterItem(
        apiItem({
          committed_info: { updation_policy: policy },
          sku_details: null
        })
      ).billing.post_commit_behavior
    ).toBe(expected);
  });

  it('uses the worker total fallback and an hourly plan', () => {
    const cluster = toClusterItem(
      apiItem({
        no_of_nodes: 3,
        sku_details: {
          plan: {
            committed_days: 30,
            currency: 'INR',
            sku_item_price_id: 1,
            sku_type: 'hourly',
            unit_price: null
          },
          specs: {}
        },
        workers: { ready: null, total: null }
      })
    );

    expect(cluster.workers).toEqual({ ready: 0, total: 3 });
    expect(cluster.billing.committed_days).toBeNull();
    expect(cluster.plan.gpu).toBeNull();
  });

  it('reads the numbers a real cluster reply carries', () => {
    const cluster = toClusterItem(
      apiItem({
        sku_details: {
          plan: null,
          specs: {
            cpu: 224,
            gpu: 8,
            gpu_card_type: 'H200',
            gpu_memory: 1128,
            memory: 3000,
            name: 'GDC.8xH200'
          }
        }
      })
    );

    expect(cluster.plan).toEqual({
      gpu: { count: 8, memory: '1128GB', type: 'H200' },
      memory: '3000GB',
      name: 'GDC.8xH200',
      vcpu: 224
    });
  });

  it('handles a specs block with a gpu card but no count and odd memory', () => {
    const cluster = toClusterItem(
      apiItem({
        sku_details: {
          plan: null,
          specs: { gpu_card_type: 'H100', gpu: null, memory: ' 8 GB ' }
        }
      })
    );

    expect(cluster.plan.gpu).toEqual({
      count: null,
      memory: null,
      type: 'H100'
    });
    expect(cluster.plan.memory).toBe('8GB');
    expect(cluster.plan.vcpu).toBeNull();
    expect(cluster.billing.billing_type).toBeNull();
  });
});

describe('toClusterDetailItem', () => {
  it('lists unique ssh commands and key labels', () => {
    const detail = toClusterDetailItem(apiItem());

    expect(detail.ssh).toEqual({
      commands: ['ssh root@203.0.113.10', 'ssh root@203.0.113.9'],
      public_ip: '203.0.113.10',
      reserved_ips: ['203.0.113.9'],
      vpc_ip: null
    });
    expect(detail.ssh_keys).toEqual([
      { id: 1, label: 'laptop' },
      { id: 2, label: '' }
    ]);
  });

  it('handles a blank public ip and no keys', () => {
    const detail = toClusterDetailItem(
      apiItem({ reserve_ip: null, ssh_keys: null, ssh_public_ip: '  ' })
    );

    expect(detail.ssh).toEqual({
      commands: [],
      public_ip: null,
      reserved_ips: [],
      vpc_ip: null
    });
    expect(detail.ssh_keys).toEqual([]);
  });

  it('dedupes an address that is both public and reserved', () => {
    const detail = toClusterDetailItem(
      apiItem({ reserve_ip: [{ ip_address: '203.0.113.10' }] })
    );

    expect(detail.ssh?.commands).toEqual(['ssh root@203.0.113.10']);
  });

  it('logs in as the admin user when the cluster has one', () => {
    const detail = toClusterDetailItem(
      apiItem({ default_admin_login: 'admin' })
    );

    expect(detail.ssh?.commands).toEqual([
      'ssh admin@203.0.113.10',
      'ssh admin@203.0.113.9'
    ]);
  });
});

describe('plan and image filtering', () => {
  it('drops CPU plans and plans with no price, and treats a missing series as a GPU plan', () => {
    expect(isGpuPlan({ name: 'cpu', series: 'CPU' })).toBe(false);
    expect(isGpuPlan({ name: 'gpu', series: 'GPU' })).toBe(true);
    expect(isGpuPlan({ name: 'x' })).toBe(true);
    expect(
      toPlanItems([
        { name: 'cpu', series: 'CPU', plans: [], is_free: false },
        { name: 'unpriced', series: 'GPU', plans: [], is_free: false },
        {
          name: 'gpu',
          series: 'GPU',
          plans: [
            { sku_item_price_id: 7, sku_type: 'hourly', unit_price: 179 }
          ],
          is_free: false
        }
      ] as never).map((plan) => plan.name)
    ).toEqual(['gpu']);
  });

  it('drops internal images and versions', () => {
    expect(
      toImageItems([
        { image_id: 1, is_internal: true, name: 'secret', versions: [] },
        {
          image_id: 2,
          name: 'ubuntu',
          versions: [
            { description: 'ok', image_version_id: 7, version: '22.04' },
            { image_version_id: 8, is_internal: true, version: '23' }
          ]
        }
      ])
    ).toEqual([
      {
        description: 'ok',
        image_id: 2,
        image_name: 'ubuntu',
        version: '22.04',
        version_id: 7
      }
    ]);
  });
});

describe('node and job normalizers', () => {
  it('maps nodes with and without xid errors', () => {
    const monitoring: TirTrainingClusterApiMonitoring = {
      gpu_current_metrics: {
        nodes: {
          e2e_node_1: {
            gpus: {
              '0': {
                DCGM_FI_DEV_XID_ERRORS: { error_code: 79, error_msg: 'xid' }
              },
              '1': { DCGM_FI_DEV_XID_ERRORS: { error_code: 0 } }
            }
          },
          e2e_node_2: { gpus: null }
        }
      },
      node_status: {
        nodes: [
          {
            node_name: 'e2e_node_1',
            slurm_node_name: ' c1 ',
            state: 'idle',
            status: 'Ready',
            total_gpu: 8
          },
          {
            node_name: 'e2e_node_2',
            slurm_node_name: null,
            state: null,
            status: null,
            total_gpu: null
          }
        ]
      }
    };

    const nodes = toNodeItems(monitoring);

    expect(nodes[0]).toMatchObject({
      gpu: { total: 8 },
      name: 'e2e_node_1',
      slurm_name: 'c1',
      status: 'ready',
      xid_errors: [{ code: 79, gpu: '0', message: 'xid' }]
    });
    expect(nodes[1]).toMatchObject({
      gpu: { total: null },
      slurm_name: null,
      status: null,
      xid_errors: []
    });
  });

  it('handles missing node data', () => {
    expect(toNodeItems({})).toEqual([]);
  });

  it('maps jobs and recognizes platform health checks', () => {
    const jobs: TirTrainingClusterApiJobs = {
      jobs: [
        {
          gpus: 8,
          job_id: 1,
          job_name: 'hc-1-1',
          nodes: '2',
          partition: 'gpu',
          priority: 1,
          run_time: '1:00',
          state: 'RUNNING',
          time_limit: '2:00',
          user: 'alice'
        },
        {
          job_id: 2,
          job_name: null,
          gpus: null,
          nodes: null,
          partition: null,
          priority: null,
          run_time: null,
          state: null,
          time_limit: null,
          user: null
        }
      ]
    };

    const items = toJobItems(jobs);

    expect(items[0]?.platform_health_check).toBe(true);
    expect(items[1]).toMatchObject({
      name: '',
      platform_health_check: false,
      gpus: null,
      user: null
    });
    expect(toJobItems({})).toEqual([]);
  });
});

describe('storage normalizer', () => {
  it('marks datasets read only and reads the persistent flag', () => {
    expect(
      toStorageItem(
        { id: 1, is_persistent_storage: true, mount_path: null, name: 'data' },
        'dataset'
      )
    ).toEqual({
      holds_login_homes: true,
      id: 1,
      mount_path: null,
      name: 'data',
      read_only: true
    });
    expect(
      toStorageItem({ id: 2, is_persistent_storage: null, name: 'pfs' }, 'pfs')
    ).toMatchObject({
      holds_login_homes: false,
      read_only: false,
      mount_path: null
    });
  });
});
