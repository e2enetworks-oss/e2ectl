// A tir kubernetes command run against fake TIR clients.
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import {
  TirKubernetesService,
  type TirKubernetesClient
} from '../../../../src/tir/kubernetes/index.js';
import type {
  TirKubernetesApiCluster,
  TirKubernetesApiAutoscaling,
  TirKubernetesApiKubeconfig,
  TirKubernetesApiLbIpList,
  TirKubernetesApiMonitoring
} from '../../../../src/tir/kubernetes/types.js';
import type {
  TirPlanApiGroups,
  TirPlanClient
} from '../../../../src/tir/plan/index.js';
import type { TirReservedIpClient } from '../../../../src/tir/reserved-ip/index.js';
import type { TirVpcClient } from '../../../../src/tir/vpc/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

// Made-up cluster 103 "prod", pools 411 (control plane) and 412 (workers),
// version 7, VPC 55 with subnet 81.
export const PROD: TirKubernetesApiCluster = {
  addons: [],
  api_server_endpoint: 'https://203.0.113.10:6443',
  control_plane_replicas: 3,
  created_at: '2026-12-01T10:12:00Z',
  id: 103,
  name: 'prod',
  node_pools: [
    {
      autoscaling: null,
      committed_info: null,
      created_at: '2026-12-01T10:12:00Z',
      id: 411,
      labels: [],
      name: 'control-plane',
      ready_replicas: 3,
      replicas: 3,
      role: 'control_plane',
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
      taints: []
    },
    {
      autoscaling: { max_replicas: 3, min_replicas: 3 },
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
      taints: [{ effect: 'NoSchedule', key: 'gpu', value: 'true' }]
    }
  ],
  nodes: [
    {
      hostname: 'cluster-103-np-412-abc12',
      id: 9001,
      ip: '10.20.0.15',
      k8s_ready: true,
      node_pool_id: 412,
      role: 'worker',
      state: 'ready'
    }
  ],
  ready_workers: 3,
  region: 'Delhi',
  status: 'ready',
  tenant_k8s_version: 'v1.31.4',
  tenant_k8s_version_id: 7,
  vpc: {
    cidr: '10.20.0.0/16',
    name: 'prod-vpc',
    subnet: { cidr: '10.20.0.0/24', name: 'default', subnet_id: 81 },
    vpc_id: 55
  },
  worker_replicas: 3
};

export const PLANS: TirPlanApiGroups = {
  CPU: [
    {
      cpu: '4',
      gpu: null,
      gpu_card_type: null,
      is_free: false,
      is_inventory_available: true,
      memory: '8GB',
      name: 'C3.8GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 4.7
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2699,
          sku_type: 'committed',
          unit_price: 3000
        },
        {
          currency: 'INR',
          sku_item_price_id: 3001,
          sku_type: 'monthly',
          unit_price: 2000
        }
      ],
      series: 'CPU',
      sku_id: 88
    },
    {
      cpu: '2',
      gpu: null,
      gpu_card_type: null,
      is_free: true,
      is_inventory_available: true,
      memory: '4GB',
      name: 'Free.2GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 4001,
          sku_type: 'hourly',
          unit_price: 0
        }
      ],
      series: 'CPU',
      sku_id: 89
    }
  ],
  GPU: [
    {
      cpu: '8',
      gpu: '1',
      gpu_card_type: 'H100',
      gpu_memory: '80GB',
      is_free: false,
      is_inventory_available: true,
      memory: '120GB',
      name: 'GDC.H100',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 2301,
          sku_type: 'hourly',
          unit_price: 210
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2299,
          sku_type: 'committed',
          unit_price: 150000
        }
      ],
      series: 'GPU',
      sku_id: 120
    }
  ]
};

export const STORAGE: TirPlanApiGroups = {
  STORAGE: [
    {
      cpu: null,
      gpu: null,
      is_free: false,
      is_inventory_available: true,
      memory: null,
      name: 'Ceph Block Storage',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 5001,
          sku_type: 'hourly',
          unit_price: 7
        }
      ],
      series: 'STORAGE',
      sku_id: 130
    }
  ]
};

export const VPC = {
  assignable_ips: 250,
  attached_resources: 0,
  available_ips: 200,
  cidr: '10.20.0.0/16',
  created_at: '2026-12-01T10:00:00Z',
  id: 55,
  location: 'Delhi',
  name: 'prod-vpc',
  network_mask: '255.255.0.0',
  status: 'Active',
  subnets: [{ id: 81, name: 'default' }]
};

export const AUTOSCALING: TirKubernetesApiAutoscaling = {
  live: null,
  max_replicas: 8,
  min_replicas: 2,
  polling_interval_seconds: 30,
  scale_down_stabilization_window_seconds: 300,
  scale_up_stabilization_window_seconds: 0,
  triggers: [{ target_utilization_percent: 70, type: 'cpu' }]
};

export const LB_IPS: TirKubernetesApiLbIpList = {
  lb_ips: [
    {
      created_at: '2026-12-01T10:00:00Z',
      id: 901,
      ip_address: '203.0.113.21',
      location: 'Delhi',
      status: 'Unavailable'
    }
  ],
  pool_name: 'cluster-103',
  pool_synced: true,
  sync_error: null
};

export const MONITORING: TirKubernetesApiMonitoring = {
  cluster_health: {
    gpu_metrics: { gpu_utilization: null },
    nodes_state_count: { ready: 1 },
    provisioned_cpu: 4,
    ready_nodes: 1,
    total_disk: 100,
    total_gpu: 0,
    total_gpu_memory: 0,
    total_memory: 8,
    total_nodes: 1
  },
  nodes: [
    {
      cpu_utilization: 12.5,
      disk_utilization: 40,
      gpu_metrics: {},
      hostname: 'cluster-103-np-412-abc12',
      load_average: 0.5,
      memory_utilization: 30,
      pool_name: 'workers',
      role: 'worker',
      state: 'ready',
      total_gpu: 0,
      total_gpu_memory: 0,
      uptime: '1 hour'
    }
  ]
};

export const KUBECONFIG: TirKubernetesApiKubeconfig = {
  cluster_name: 'cluster-103',
  kubeconfig: [
    'apiVersion: v1',
    'clusters:',
    '- cluster:',
    '    server: https://203.0.113.10:6443',
    '  name: cluster-103',
    'contexts:',
    '- context:',
    '    cluster: cluster-103',
    '    user: cluster-103-admin',
    '  name: cluster-103',
    'current-context: cluster-103',
    'kind: Config',
    'preferences: {}',
    'users:',
    '- name: cluster-103-admin',
    '  user:',
    '    token: super-secret',
    ''
  ].join('\n'),
  tenant_cluster_id: 103
};

export type FakeKubernetesClient = {
  [K in keyof TirKubernetesClient]: ReturnType<typeof vi.fn> &
    TirKubernetesClient[K];
};

export function fakeKubernetesClient(
  overrides: Partial<Record<keyof TirKubernetesClient, unknown>> = {}
): FakeKubernetesClient {
  const defaults: Record<keyof TirKubernetesClient, unknown> = {
    attachLbIps: vi.fn((_clusterId: number, ids: number[]) =>
      Promise.resolve(
        ids.map((id) => ({
          id,
          ip_address: id === 901 ? '203.0.113.21' : '203.0.113.22'
        }))
      )
    ),
    createCluster: vi.fn(() => Promise.resolve({ ...PROD, status: 'queued' })),
    createNodePool: vi.fn(() =>
      Promise.resolve({
        ...PROD.node_pools![1],
        id: 413,
        name: 'system',
        status: 'queued'
      })
    ),
    deleteCluster: vi.fn(() => Promise.resolve()),
    deleteNodePool: vi.fn(() => Promise.resolve()),
    detachLbIp: vi.fn((_clusterId: number, id: number) =>
      Promise.resolve({
        id,
        ip_address: id === 901 ? '203.0.113.21' : '203.0.113.22'
      })
    ),
    getAutoscaling: vi.fn(() => Promise.resolve(AUTOSCALING)),
    getCluster: vi.fn(() => Promise.resolve(PROD)),
    getKubeconfig: vi.fn(() => Promise.resolve(KUBECONFIG)),
    getMonitoring: vi.fn(() => Promise.resolve(MONITORING)),
    getNodeMonitoring: vi.fn(() =>
      Promise.resolve({
        graphs: { cpu_utilization: [1, 2] },
        node: MONITORING.nodes![0]
      })
    ),
    listClusters: vi.fn(() => Promise.resolve([PROD])),
    listLbIps: vi.fn(() => Promise.resolve(LB_IPS)),
    listVersions: vi.fn(() =>
      Promise.resolve([
        { created_at: '2026-12-01T00:00:00Z', id: 7, version: 'v1.31.4' }
      ])
    ),
    updateAutoscaling: vi.fn(() => Promise.resolve(AUTOSCALING)),
    updateCommittedPlan: vi.fn(() => Promise.resolve({})),
    updateNodePoolConfig: vi.fn(() => Promise.resolve({}))
  };
  return { ...defaults, ...overrides } as unknown as FakeKubernetesClient;
}

export interface HarnessOptions {
  interactive?: boolean;
  kubernetes?: Partial<Record<keyof TirKubernetesClient, unknown>>;
  location?: string;
  plans?: TirPlanApiGroups;
  storage?: TirPlanApiGroups;
}

export interface Harness {
  confirm: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  kubernetes: FakeKubernetesClient;
  plans: { listPlans: ReturnType<typeof vi.fn> };
  reservedIps: { listReservedIps: ReturnType<typeof vi.fn> };
  run(args: string[], options?: { json?: boolean }): Promise<unknown>;
  service: TirKubernetesService;
  stderr: MemoryWriter;
  stdout: MemoryWriter;
  vpc: { getVpc: ReturnType<typeof vi.fn> };
}

export async function createHarness(
  options: HarnessOptions = {}
): Promise<Harness> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-kubernetes-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: {
      account_id: '1234',
      location: options.location ?? 'Delhi',
      project_id: '4242'
    }
  });

  const harness = {
    confirm: vi.fn(() => Promise.resolve(true)),
    prompt: vi.fn((_message: string) => Promise.resolve('')),
    kubernetes: fakeKubernetesClient(options.kubernetes),
    plans: {
      listPlans: vi.fn((query: { kind?: string }) =>
        Promise.resolve(
          query.kind === 'storage'
            ? (options.storage ?? STORAGE)
            : (options.plans ?? PLANS)
        )
      )
    },
    reservedIps: {
      listReservedIps: vi.fn(() =>
        Promise.resolve({
          available_reserved_ip: 1,
          reserved_ip_limit: 5,
          reserved_ips: [
            {
              created_at: '2026-12-01T10:00:00Z',
              id: 901,
              ip_address: '203.0.113.21',
              location: 'Delhi',
              service_id: null,
              service_name: '',
              service_type: '',
              status: 'Available'
            },
            {
              created_at: '2026-12-01T10:00:00Z',
              id: 902,
              ip_address: '203.0.113.22',
              location: 'Delhi',
              service_id: null,
              service_name: '',
              service_type: '',
              status: 'Available'
            }
          ]
        })
      )
    },
    stderr: new MemoryWriter(),
    stdout: new MemoryWriter(),
    vpc: {
      getVpc: vi.fn(() => Promise.resolve(VPC))
    }
  };

  const runtime: CliRuntime & { pollIntervalMs: number } = {
    ...createTestRuntime({
      confirm: harness.confirm,
      createTirKubernetesClient: () => harness.kubernetes,
      createTirPlanClient: () => harness.plans as unknown as TirPlanClient,
      createTirReservedIpClient: () =>
        harness.reservedIps as unknown as TirReservedIpClient,
      createTirVpcClient: () => harness.vpc as unknown as TirVpcClient,
      isInteractive: options.interactive ?? false,
      prompt: harness.prompt,
      stderr: harness.stderr,
      stdout: harness.stdout,
      store
    }),
    pollIntervalMs: 1
  };

  return {
    ...harness,
    service: new TirKubernetesService(runtime),
    run: async (args, runOptions = {}) => {
      harness.stdout.buffer = '';
      await createProgram(runtime).parseAsync([
        'node',
        'e2ectl',
        ...(runOptions.json === false ? [] : ['--json']),
        'tir',
        'kubernetes',
        ...args
      ]);
      return runOptions.json === false
        ? harness.stdout.buffer
        : (JSON.parse(harness.stdout.buffer) as unknown);
    }
  };
}

export async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  return await promise.then(
    () => {
      throw new Error('expected the command to fail');
    },
    (error: unknown) => error
  );
}
