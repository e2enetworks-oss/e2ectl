import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirTrainingClusterClient } from '../../../../src/tir/training-cluster/index.js';
import type { TirHealthCheckClient } from '../../../../src/tir/training-cluster/health-check-client.js';
import type {
  TirHealthCheckApiCheck,
  TirHealthCheckApiNode,
  TirHealthCheckApiNodes,
  TirHealthCheckApiRun,
  TirHealthCheckApiSchedule
} from '../../../../src/tir/training-cluster/health-check-types.js';
import type { TirLoginClient } from '../../../../src/tir/training-cluster/login-client.js';
import type { TirTrainingClusterApiItem } from '../../../../src/tir/training-cluster/types.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

// Made-up fixtures: project 4242, cluster 501, plan SKU 77 (hourly 9001,
// committed 9002), commit-only SKU 78 (committed 9102 only), image version 12,
// SSH keys 301 (own) and 399 (someone else's), security group 41, SFS 77,
// PFS 88, dataset 66, nodes e2e_node_1001..1004 (1002 has XID 79).

// The key text must never be printed.
const KEY_OF_USER = {
  id: 301,
  label: 'laptop',
  ssh_key: 'ssh-ed25519 AAAAexamplekeytext'
};

const KEY_WITH_TEXT = {
  label: 'laptop',
  pk: 301,
  ssh_key: 'ssh-ed25519 AAAAexamplekeytext'
};

export const CLUSTER: TirTrainingClusterApiItem & Record<string, unknown> = {
  auto_repair: true,
  committed_info: null,
  created_at: '2026-12-01T10:15:00Z',
  created_by: {
    email: 'owner@example.com',
    first_name: 'Asha',
    phone: '+91-9000000000'
  },
  id: 501,
  image_version: {
    id: 12,
    name: 'Ubuntu Slurm',
    version: 'slurm-24.05-ubuntu22.04'
  },
  name: 'llm-train-a',
  no_of_nodes: 2,
  private_cloud_id: null,
  reserve_ip: [],
  sku_details: {
    plan: {
      committed_days: 0,
      currency: 'INR',
      sku_item_price_id: 9001,
      sku_type: 'hourly',
      unit_price: 1990.5
    },
    specs: {
      cpu: '208',
      gpu: '8',
      gpu_card_type: 'H100',
      gpu_memory: '640GB',
      memory: '2000 GB',
      name: 'GPU-8xH100',
      series: 'GPU',
      sku_id: 77,
      variant: 'e2e'
    }
  },
  // The key text must never be printed.
  ssh_keys: [KEY_WITH_TEXT],
  ssh_public_ip: '203.0.113.10',
  status: 'Running',
  workers: { ready: 2, total: 2 }
};

export const SKU = {
  available_inventory_count: 4,
  cpu: '208',
  gpu: '8',
  gpu_card_type: 'H100',
  gpu_memory: '640GB',
  is_inventory_available: true,
  memory: '2000GB',
  name: 'GPU-8xH100',
  optimal_rack: 'rack-internal-7',
  plans: [
    {
      committed_days: 0,
      currency: 'INR',
      sku_item_price_id: 9001,
      sku_type: 'hourly',
      unit_price: 1990.5
    },
    {
      committed_days: 30,
      currency: 'INR',
      sku_item_price_id: 9002,
      sku_type: 'committed',
      unit_price: 1000000
    }
  ],
  series: 'GPU',
  sku_id: 77,
  variant: 'e2e'
};

export const COMMIT_ONLY_SKU = {
  ...SKU,
  name: 'GPU-8xH100-Commit',
  plans: [
    {
      committed_days: 30,
      currency: 'INR',
      sku_item_price_id: 9102,
      sku_type: 'committed',
      unit_price: 800000
    }
  ],
  sku_id: 78,
  variant: 'partner'
};

export const CPU_SKU = {
  ...SKU,
  gpu_card_type: null,
  name: 'CPU-64',
  plans: [{ sku_item_price_id: 9500, sku_type: 'hourly', unit_price: 10 }],
  series: 'CPU',
  sku_id: 79
};

export const IMAGES = [
  {
    description: 'Slurm on Ubuntu',
    image_id: 3,
    is_internal: false,
    name: 'Ubuntu Slurm',
    versions: [
      {
        description: 'Slurm 24.05',
        image_version_id: 12,
        is_internal: false,
        version: 'slurm-24.05-ubuntu22.04'
      },
      {
        description: 'hidden build',
        image_version_id: 15,
        is_internal: true,
        version: 'slurm-next'
      }
    ]
  },
  {
    image_id: 13,
    is_internal: true,
    name: 'Hidden Image',
    versions: [{ image_version_id: 14, version: 'x' }]
  }
];

const gpu = (util: string, memory: string, temp: string, power: string) => ({
  DCGM_FI_DEV_FB_USED: memory,
  DCGM_FI_DEV_GPU_TEMP: temp,
  DCGM_FI_DEV_GPU_UTIL: util,
  DCGM_FI_DEV_POWER_USAGE: power,
  DCGM_FI_DEV_XID_ERRORS: { error_code: 0, error_msg: '' }
});

const series = (...values: string[]) => ({
  time_series: ['05:29:45PM', '05:30:00PM'].slice(0, values.length),
  value_series: values
});

// Node 1001 has two GPUs; node 1002 reports none.
export const OVERVIEW = {
  gpu_current_metrics: {
    avg_metrics: {
      DCGM_FI_DEV_FB_USED: '50.25',
      DCGM_FI_DEV_GPU_TEMP: '61.00',
      DCGM_FI_DEV_GPU_UTIL: '85.00',
      DCGM_FI_DEV_POWER_USAGE: '410.50'
    },
    nodes: {
      e2e_node_1001: {
        display_name: 'e2e_node_1001 (slinky-0)',
        gpus: {
          'gpu-0': gpu('90.00', '60.50', '62.00', '420.00'),
          'gpu-1': gpu('80.00', '40.00', '60.00', '401.00')
        },
        per_gpu_memory: 80
      },
      e2e_node_1002: { gpus: {}, per_gpu_memory: 80 }
    }
  },
  node_status: {
    nodes: [],
    nodes_status_count: { ALLOCATED: 1, DOWN: 0, IDLE: 1, MIXED: 0 }
  },
  slurm_jobs: {
    job_graphs: {
      slurm_jobs_cpus_alloc: series('0.00', '104.00'),
      slurm_jobs_pending: series('1.00', '2.00'),
      slurm_jobs_running: series('0.00', '1.00')
    },
    job_status_count: { COMPLETED: 5, FAILED: 1, PENDING: 2, RUNNING: 1 },
    jobs: []
  }
};

export const GPU_SERIES = {
  e2e_node_1001: {
    DCGM_FI_DEV_FB_USED: series('50.00', '50.25'),
    DCGM_FI_DEV_GPU_TEMP: series('60.00', '61.00'),
    DCGM_FI_DEV_GPU_UTIL: series('70.00', '85.00'),
    DCGM_FI_DEV_POWER_USAGE: series('400.00', '410.50')
  },
  e2e_node_1002: {
    DCGM_FI_DEV_FB_USED: series(),
    DCGM_FI_DEV_GPU_TEMP: series(),
    DCGM_FI_DEV_GPU_UTIL: series(),
    DCGM_FI_DEV_POWER_USAGE: series()
  }
};

export const MONITORING = {
  gpu_current_metrics: {
    nodes: {
      e2e_node_1002: {
        gpus: {
          'gpu-0': { DCGM_FI_DEV_XID_ERRORS: { error_code: 0, error_msg: '' } },
          'gpu-3': {
            DCGM_FI_DEV_XID_ERRORS: {
              error_code: 79,
              error_msg: 'GPU has fallen off the bus'
            }
          }
        }
      }
    }
  },
  node_status: {
    nodes: [1001, 1002, 1003, 1004].map((id, index) => ({
      available_gpu: 0,
      node_name: `e2e_node_${id}`,
      reboot_status: null,
      slurm_node_name: `slinky-${index}`,
      state: 'MIXED',
      status: 'Ready',
      total_gpu: 8
    }))
  }
};

// What Slurm reports: the platform's all and slinky, and one of the
// customer's.
export const PARTITIONS = [
  {
    default_time: 'UNLIMITED',
    max_time: 'UNLIMITED',
    no_nodes: 2,
    nodes: 'slinky-[0-1]',
    partition_name: 'all',
    state: 'UP'
  },
  {
    default_time: 'UNLIMITED',
    max_time: 'UNLIMITED',
    no_nodes: 2,
    nodes: 'slinky-[0-1]',
    partition_name: 'slinky',
    state: 'UP'
  },
  {
    default_time: '01:00:00',
    max_time: '1-00:00:00',
    no_nodes: 1,
    nodes: 'slinky-1',
    partition_name: 'debug',
    state: 'UP'
  }
];

export const SLURM_CONFIG = {
  controller_epilog_script: '',
  controller_prolog_script: '',
  default_partition: 'debug',
  extra_slurm_conf: 'PrologFlags=Alloc',
  partitions: [
    {
      default_time: '01:00:00',
      enabled: true,
      extra_config: '',
      max_time: '24:00:00',
      name: 'debug',
      nodes: ['slinky-1'],
      state: 'UP'
    }
  ],
  worker_epilog_script: '',
  worker_prolog_script: '#!/bin/bash\necho start'
};

export const SFS_ROWS = [
  {
    id: 77,
    is_mounted: true,
    is_persistent_storage: false,
    mount_path: '/shared',
    name: 'shared-a'
  },
  {
    id: 78,
    is_mounted: true,
    is_persistent_storage: false,
    mount_path: '/shared-b',
    name: 'shared-b'
  },
  {
    id: 79,
    is_mounted: false,
    is_persistent_storage: false,
    mount_path: null,
    name: 'shared-c'
  }
];

type CallMocks = Omit<TirTrainingClusterClient, 'healthChecks' | 'login'>;

export type ClientMocks = {
  [K in keyof CallMocks]: ReturnType<typeof vi.fn<CallMocks[K]>>;
} & { healthChecks: HealthCheckMocks; login: LoginMocks };

export type HealthCheckMocks = {
  [K in keyof TirHealthCheckClient]: ReturnType<
    typeof vi.fn<TirHealthCheckClient[K]>
  >;
};

export type LoginMocks = {
  [K in keyof TirLoginClient]: ReturnType<typeof vi.fn<TirLoginClient[K]>>;
};

// Login server 9 with users asha (key 301, in group 5) and ben, and groups
// trainers (5, has access to cluster 501) and viewers (6).
export function loginMocks(): LoginMocks {
  const users = [
    {
      clusters: [],
      gidNumber: 1001,
      id: 22,
      login_name: 'ben',
      ssh_keys: [],
      uidNumber: 1001
    },
    {
      clusters: [501],
      created_by: 'owner@example.com',
      gidNumber: 1000,
      id: 21,
      login_name: 'asha',
      ssh_keys: [KEY_OF_USER],
      uidNumber: 1000
    }
  ];
  return {
    attachGroups: vi.fn(() => Promise.resolve()),
    createGroup: vi.fn((_server, body) =>
      Promise.resolve({ gid_number: 3105, id: 7, name: body.name })
    ),
    createUser: vi.fn((_server, body) =>
      Promise.resolve({
        clusters: [],
        id: 23,
        login_name: body.login_name,
        ssh_keys: body.ssh_keys.map((id) => ({ id, label: 'laptop' }))
      })
    ),
    deleteGroup: vi.fn(() => Promise.resolve()),
    deleteUser: vi.fn(() => Promise.resolve()),
    detachGroups: vi.fn(() => Promise.resolve()),
    disable: vi.fn(() => Promise.resolve()),
    enable: vi.fn(() => Promise.resolve()),
    listGroups: vi.fn(() =>
      Promise.resolve([
        { clusters: [], id: 6, members: [], name: 'viewers' },
        {
          clusters: [501],
          gid_number: 3100,
          id: 5,
          members: [{ id: 21, login_name: 'asha' }],
          name: 'trainers'
        }
      ])
    ),
    listGroupUsers: vi.fn(() => Promise.resolve([users[1]!])),
    listServers: vi.fn(() => Promise.resolve([{ id: 9, status: 'Enabled' }])),
    listUsers: vi.fn(() => Promise.resolve(users)),
    updateMembers: vi.fn(() => Promise.resolve({})),
    updateUserKeys: vi.fn(() => Promise.resolve({}))
  };
}

// Made-up checks, shaped as the API sends them. Node e2e_node_1001 passed its
// last checks and e2e_node_1002 was never checked, so it has no Slurm name
// here; MONITORING has the current names. No run, no schedule.
export const HEALTH_CHECKS: TirHealthCheckApiCheck[] = [
  checkRow('dcgm_diag_r1', 'DCGM Diagnostics (quick)'),
  checkRow('dcgm_diag_r3', 'DCGM Diagnostics (full)'),
  checkRow('nvlink_p2p', 'NVLink peer-to-peer'),
  checkRow('clock_stability', 'Clock stability'),
  checkRow('gpu_burn', 'GPU burn', [60, 300, 900]),
  checkRow('gpu_fryer', 'GPU fryer', [400, 500, 600]),
  checkRow('nccl_allreduce_single', 'NCCL all-reduce (one node)'),
  {
    ...checkRow('nccl_allreduce_multi', 'NCCL all-reduce (all nodes)'),
    scope: 'multi_node'
  },
  { ...checkRow('hidden_probe', 'Hidden probe'), is_internal: true }
];

function checkRow(
  key: string,
  name: string,
  duration?: [number, number, number]
): TirHealthCheckApiCheck {
  return {
    description: `What ${name} does.`,
    display_name: name,
    is_internal: false,
    parameter_schema: {
      properties:
        duration === undefined
          ? {}
          : {
              duration_seconds: {
                default: duration[1],
                maximum: duration[2],
                minimum: duration[0],
                type: 'integer'
              }
            }
    },
    scope: 'single_node',
    test_key: key
  };
}

export const HEALTH_NODES: TirHealthCheckApiNode[] = [
  {
    alias: 'e2e_node_1001',
    job_id: 41,
    last_run: {
      created_at: '2026-12-10T02:00:00+05:30',
      id: 6,
      node_count: 1,
      status: 'completed',
      test_keys: ['nvlink_p2p', 'gpu_burn'],
      trigger: 'scheduled'
    },
    slurm_node_name: 'slinky-0',
    status: 'completed'
  },
  {
    alias: 'e2e_node_1002',
    job_id: null,
    last_run: null,
    slurm_node_name: null,
    status: null
  }
];

export const HEALTH_SCHEDULE: TirHealthCheckApiSchedule = {
  all_nodes: true,
  day_of_month: null,
  day_of_week: 0,
  frequency: 'weekly',
  hour: 2,
  id: 15,
  is_enabled: true,
  next_run_at: '2026-12-21T02:00:00+05:30',
  node_names: [],
  parameters: { gpu_burn: { duration_seconds: 900 } },
  summary: 'Every Monday at 02:00 IST',
  test_keys: ['nvlink_p2p', 'gpu_burn']
};

export const HEALTH_RUN: TirHealthCheckApiRun = {
  created_at: '2026-12-11T10:00:00+05:30',
  id: 7,
  node_count: 1,
  nodes: [
    {
      alias: 'e2e_node_1001',
      job_id: 42,
      results: [
        {
          display_name: 'NVLink peer-to-peer',
          finished_at: '2026-12-11T10:00:20+05:30',
          output: { error_code: null, message: 'All links at full speed' },
          started_at: '2026-12-11T10:00:10+05:30',
          status: 'completed',
          test_key: 'nvlink_p2p'
        }
      ],
      slurm_node_name: 'slinky-0',
      status: 'completed'
    }
  ],
  status: 'completed',
  test_keys: ['nvlink_p2p'],
  trigger: 'manual'
};

export function healthCheckMocks(): HealthCheckMocks {
  return {
    cancelRun: vi.fn(() => Promise.resolve()),
    createRun: vi.fn(() => Promise.resolve(7)),
    createSchedule: vi.fn((_id, body) =>
      Promise.resolve({ ...HEALTH_SCHEDULE, ...body })
    ),
    deleteSchedule: vi.fn(() => Promise.resolve()),
    getNode: vi.fn((_id, name) =>
      Promise.resolve({
        ...HEALTH_NODES.find((node) => node.alias === name)!,
        results: HEALTH_RUN.nodes[0]!.results
      })
    ),
    getRun: vi.fn(() => Promise.resolve(HEALTH_RUN)),
    getSchedule: vi.fn(() =>
      Promise.resolve<TirHealthCheckApiSchedule | null>(null)
    ),
    listChecks: vi.fn(() => Promise.resolve(HEALTH_CHECKS)),
    listNodes: vi.fn(() =>
      Promise.resolve<TirHealthCheckApiNodes>({
        activeRuns: [],
        nodes: HEALTH_NODES
      })
    ),
    updateSchedule: vi.fn((_id, _scheduleId, body) =>
      Promise.resolve({ ...HEALTH_SCHEDULE, ...body })
    )
  };
}

// VPC IP 812 is on cluster 501; 813 is free.
export const VPC_IP = {
  connection_status: 'Connected',
  created_at: '2026-11-01',
  egress_ip: '10.20.0.9',
  id: 812,
  ip_address: '10.20.0.8',
  location: 'Delhi',
  myaccount_project_id: 4242,
  service_id: 501,
  service_name: 'llm-train-a',
  service_type: 'distributed_jobs_v2',
  status: 'Unavailable',
  vpc_details: { ipv4_cidr: '10.20.0.0/23', name: 'office-vpc' }
};

export const CLUSTER_VPC = {
  attachment_id: 5,
  login_ip_address: '10.0.1.250',
  status: 'Attached',
  subnet_cidr: '10.0.1.0/24',
  subnet_id: 31,
  vpc_id: 21,
  vpc_name: 'data-vpc'
};

// Alert 71, attached to cluster 501 as attachment 9. This id must never be
// printed.
export const ATTACHED_ALERT = {
  alert: {
    id: 71,
    metric_type: 'GPU Temperature',
    metric_type_unit: 'C',
    name: 'gpu-hot',
    operator: 'Greater Than or Equal To',
    severity: 'Critical',
    threshold_value: 85
  },
  id: 9,
  monitoring_rule_id: 'rule-not-printed'
};

export function clientMocks(): ClientMocks {
  return {
    attachAlert: vi.fn(() => Promise.resolve()),
    attachVpc: vi.fn(() => Promise.resolve('10.0.2.250')),
    detachAlert: vi.fn(() => Promise.resolve()),
    detachVpc: vi.fn(() => Promise.resolve()),
    getVpc: vi.fn(() => Promise.resolve(CLUSTER_VPC)),
    listAlerts: vi.fn(() => Promise.resolve([ATTACHED_ALERT])),
    listVpcIps: vi.fn(() => Promise.resolve([VPC_IP])),
    createCluster: vi.fn(() =>
      Promise.resolve({
        ...CLUSTER,
        status: 'Creating',
        workers: { ready: 0, total: 2 }
      })
    ),
    deleteCluster: vi.fn(() => Promise.resolve('Cluster deleted successfully')),
    getCluster: vi.fn(() => Promise.resolve(CLUSTER)),
    healthChecks: healthCheckMocks(),
    getStandardCounterpart: vi.fn(() => Promise.resolve(null)),
    getGpuSeries: vi.fn(() => Promise.resolve(GPU_SERIES)),
    getJobSeries: vi.fn(() => Promise.resolve(OVERVIEW.slurm_jobs.job_graphs)),
    getMonitoring: vi.fn(() => Promise.resolve(MONITORING)),
    getOverview: vi.fn(() => Promise.resolve(OVERVIEW)),
    getPodLogs: vi.fn(() =>
      Promise.resolve(['slurmd started', 'node registered'] as unknown)
    ),
    getUpgradePlans: vi.fn(() =>
      Promise.resolve({ ...SKU, available_inventory_count: 2 })
    ),
    listClusters: vi.fn(() => Promise.resolve([CLUSTER])),
    listImages: vi.fn(() => Promise.resolve(IMAGES)),
    listJobs: vi.fn(() =>
      Promise.resolve({
        job_status_count: {
          CANCELLED: 1,
          COMPLETED: 0,
          FAILED: 0,
          PENDING: 0,
          RUNNING: 1,
          UNKNOWN: 0
        },
        jobs: [
          {
            gpus: 8,
            job_id: 41,
            job_name: 'train',
            nodes: 'worker-0',
            partition: 'gpu',
            priority: 1,
            run_time: '00:10:00',
            state: 'RUNNING',
            time_limit: 'UNLIMITED',
            user: 'root'
          },
          {
            gpus: 8,
            job_id: 42,
            job_name: 'hc-7-1002',
            nodes: 'worker-1',
            partition: 'gpu',
            priority: 1,
            run_time: '',
            state: 'CANCELLED',
            time_limit: '00:05:00',
            user: 'root'
          }
        ]
      })
    ),
    listPlans: vi.fn(() => Promise.resolve([SKU, COMMIT_ONLY_SKU, CPU_SKU])),
    listPods: vi.fn(() =>
      Promise.resolve([
        { alias: 'slurm-login', name: 'tc-501-login-0' },
        { alias: 'worker-0', name: 'tc-501-worker-0' }
      ])
    ),
    listSecurityGroups: vi.fn(() =>
      Promise.resolve([
        { id: 41, name: 'Default-SSH-Security-Group' },
        { id: 42, name: 'jupyter' }
      ])
    ),
    listSlurmPartitions: vi.fn(() => Promise.resolve(PARTITIONS)),
    listStorage: vi.fn((_id: number, type: string, mountedOnly: boolean) =>
      Promise.resolve(
        type === 'sfs'
          ? SFS_ROWS.filter((row) => !mountedOnly || row.is_mounted)
          : []
      )
    ),
    login: loginMocks(),
    rebootNode: vi.fn(() => Promise.resolve()),
    runAction: vi.fn(() => Promise.resolve(CLUSTER as unknown))
  };
}

export const OTHER_CLIENTS: Partial<CliRuntime> = {
  createTirDatasetClient: () =>
    ({
      getDataset: (id: number) => Promise.resolve({ id, name: 'corpus' })
    }) as never,
  createTirReservedIpClient: () =>
    ({
      listReservedIps: () =>
        Promise.resolve({
          available_reserved_ip: 3,
          reserved_ip_limit: 5,
          reserved_ips: [
            {
              created_at: '2026-11-01',
              id: 61,
              ip_address: '198.51.100.7',
              location: 'Delhi',
              service_id: null,
              service_name: '',
              service_type: '',
              status: 'Available'
            },
            {
              created_at: '2026-11-01',
              id: 62,
              ip_address: '198.51.100.8',
              location: 'Delhi',
              service_id: 501,
              service_name: 'llm-train-a',
              service_type: 'distributed_jobs_v2',
              status: 'Unavailable'
            }
          ]
        })
    }) as never,
  createTirPfsClient: () =>
    ({
      listPfs: () => Promise.resolve([{ id: 88, name: 'pfs-a', status: 'OK' }])
    }) as never,
  createTirSecurityGroupClient: () =>
    ({
      getSecurityGroup: (id: number) =>
        Promise.resolve({ id, is_ssh_port_enabled: true }),
      listSecurityGroups: () =>
        Promise.resolve([
          {
            created_at: '2026-11-01',
            description: null,
            id: 40,
            is_ssh_security_group: false,
            name: 'web'
          },
          {
            created_at: '2026-11-01',
            description: null,
            id: 41,
            is_ssh_security_group: true,
            name: 'Default-SSH-Security-Group'
          }
        ])
    }) as never,
  createTirSfsClient: () =>
    ({
      getSfs: (id: number) => Promise.resolve({ id, name: 'shared-a' })
    }) as never,
  createTirSshKeyClient: () =>
    ({
      listSshKeys: () =>
        Promise.resolve([
          {
            label: 'laptop',
            pk: 301,
            ssh_key: 'ssh-ed25519 AAAAexamplekeytext',
            timestamp: '2026-11-01'
          },
          {
            label: 'ci',
            pk: 302,
            ssh_key: 'ssh-ed25519 AAAAexampleci',
            timestamp: '2026-11-01'
          }
        ])
    }) as never,
  createTirVpcClient: () =>
    ({
      getVpc: (id: number) =>
        Promise.resolve({
          cidr: '10.0.2.0/24',
          id,
          name: `vpc-${id}`,
          status: 'Active',
          subnets: id === 23 ? [] : [{ id: 32 }]
        })
    }) as never
};

export async function createStore(location = 'Delhi'): Promise<ConfigStore> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-training-cluster-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location, project_id: '4242' }
  });
  return store;
}

export interface RunOutput {
  stderr: string;
  stdout: string;
}

export async function runCli(
  args: string[],
  mocks: ClientMocks,
  options: {
    // Every question the command asked.
    asked?: string[];
    confirm?: boolean;
    location?: string;
    runtime?: Partial<CliRuntime>;
    // The answer to a type-the-name question.
    typed?: string;
  } = {}
): Promise<RunOutput> {
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      ...OTHER_CLIENTS,
      prompt: (message) => {
        options.asked?.push(message);
        return Promise.resolve(options.typed ?? '');
      },
      ...options.runtime,
      confirm: (message) => {
        options.asked?.push(message);
        return Promise.resolve(options.confirm ?? false);
      },
      createTirTrainingClusterClient: () => mocks,
      isInteractive: options.confirm !== undefined,
      stderr,
      stdout,
      store: await createStore(options.location)
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

// Every PUT action the CLI sent.
export function actionsSent(mocks: ClientMocks): unknown[] {
  return mocks.runAction.mock.calls.map((call) => call[1]);
}
