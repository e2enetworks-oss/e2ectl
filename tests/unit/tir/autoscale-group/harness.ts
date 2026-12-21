// A tir autoscale-group command run against fake TIR clients. Every id,
// name and address here is made up.
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type {
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupClient
} from '../../../../src/tir/autoscale-group/index.js';
import type { TirPlanClient } from '../../../../src/tir/plan/index.js';
import type { TirSecurityGroupClient } from '../../../../src/tir/security-group/index.js';
import type { TirSshKeyClient } from '../../../../src/tir/ssh-key/index.js';
import type { TirVpcClient } from '../../../../src/tir/vpc/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

export const SCHEDULE = {
  created_at: '2026-12-08T09:00:00+00:00',
  cron_expression: '0 9 * * 1-5',
  duration_seconds: 28800,
  enabled: true,
  id: 91,
  last_run_at: null,
  name: 'Schedule 1',
  next_run_at: '2026-12-09T09:00:00+00:00',
  target_max_replicas: 5,
  target_min_replicas: 3,
  timezone_name: 'UTC',
  window_ends_at: null
};

export const REPLICA = {
  created_at: '2026-12-08T09:05:00+05:30',
  latest_metrics: {
    cpu_percent: 41.234,
    memory_percent: 60,
    network_bytes_per_sec: 1200
  },
  name: 'web-pool-7f3a9c-0',
  observed_at: '2026-12-08T10:00:00+05:30',
  ordinal: 0,
  phase: 'Running',
  private_ip: '192.168.0.10',
  public_ip: '203.0.113.10',
  ready: true,
  status: 'healthy',
  vpc_ip: '192.168.1.10'
};

export function group(
  overrides: Partial<TirAutoscaleGroupApiItem> = {}
): TirAutoscaleGroupApiItem {
  return {
    active_node_count: 2,
    auto_replace_unhealthy: true,
    backup_snapshot_id: 8801,
    base_max_replicas: 5,
    base_min_replicas: 2,
    can_relaunch: false,
    cooldown_seconds_remaining: null,
    cpu_threshold_percent: 60,
    created_at: '2026-12-08T09:00:00+05:30',
    current_cpu_percent: 42.5,
    current_memory_percent: 61,
    desired_replicas: 2,
    disk_size_gb: 50,
    has_ever_reached_running_state: true,
    health_check_healthy_threshold: 2,
    health_check_interval_seconds: 30,
    health_check_path: '/',
    health_check_port: null,
    health_check_protocol: null,
    health_check_timeout_seconds: 5,
    health_check_type: 'vm_status',
    health_check_unhealthy_threshold: 3,
    id: 501,
    image_name: 'web-image-2026-12-01',
    image_os: 'Ubuntu 22.04',
    in_cooldown: false,
    location: 'Delhi',
    machine_size: '4 vCPU · 8 GB RAM',
    max_replicas: 5,
    memory_threshold_percent: null,
    min_replicas: 2,
    name: 'web-pool',
    network_threshold_bytes_per_sec: null,
    policy_type: 'elastic_cpu',
    pricing: {
      billable_disk_gb: 20,
      compute_hourly_per_vm: 12.5,
      currency: 'INR',
      disk_hourly_per_vm: 0.2,
      free_disk_gb: 30,
      hourly_per_vm: 12.7,
      hours_per_month_basis: 730,
      monthly_per_vm: 9271
    },
    ready_count: 2,
    scale_in_stabilization_seconds: 600,
    scale_mode: 'elastic',
    scale_out_stabilization_seconds: 150,
    scheduled_policies: [],
    sku_item_price_id: 1565,
    source_vm_id: 4102,
    source_vm_name: 'web-1',
    ssh_key_ids: [701],
    startup_grace_period_seconds: 300,
    status: 'Running',
    vmpool_name: 'web-pool-7f3a9c',
    vpc_id: null,
    ...overrides
  };
}

export const PLANS = {
  CPU: [
    {
      cpu: '4',
      gpu: null,
      gpu_card_type: null,
      is_inventory_available: true,
      memory: '8 GB',
      name: 'C3.4',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 12.5
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 1566,
          sku_type: 'committed',
          unit_price: 8000
        }
      ],
      series: 'CPU',
      sku_id: 30
    }
  ],
  GPU: [
    {
      cpu: '16',
      gpu: '1',
      gpu_card_type: 'A100',
      is_inventory_available: true,
      memory: '100 GB',
      name: 'GDC.A100',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 2001,
          sku_type: 'hourly',
          unit_price: 220
        }
      ],
      series: 'GPU',
      sku_id: 40
    }
  ],
  SPOT_INSTANCE: [
    {
      cpu: '4',
      gpu: null,
      is_inventory_available: true,
      memory: '8 GB',
      name: 'C3.4-spot',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 3001,
          sku_type: 'hourly',
          unit_price: 4
        }
      ],
      series: 'SPOT_INSTANCE',
      sku_id: 31
    }
  ],
  is_free: false
};

export const SSH_KEYS = [
  {
    label: 'laptop',
    pk: 701,
    ssh_key: 'ssh-ed25519 AAAAexamplekey701 laptop',
    timestamp: '2026-11-01T10:00:00Z'
  },
  {
    label: 'ci',
    pk: 702,
    ssh_key: 'ssh-ed25519 AAAAexamplekey702 ci',
    timestamp: '2026-11-02T10:00:00Z'
  }
];

export const VPC = {
  attached_resources: 0,
  available_ips: 200,
  cidr: '192.168.0.0/23',
  id: 12,
  name: 'backend',
  status: 'Active',
  subnets: [{ id: 121 }]
};

type Fake<T> = { [K in keyof T]: ReturnType<typeof vi.fn> & T[K] };

export type FakeAutoscaleClient = Fake<TirAutoscaleGroupClient>;

export function fakeClient(
  overrides: Partial<Record<keyof TirAutoscaleGroupClient, unknown>> = {}
): FakeAutoscaleClient {
  const defaults: Record<keyof TirAutoscaleGroupClient, unknown> = {
    attachAlert: vi.fn(() => Promise.resolve({ id: 77 })),
    attachSecurityGroup: vi.fn(() => Promise.resolve()),
    createGroup: vi.fn(() =>
      Promise.resolve(group({ status: 'Creating', stage: 'validating' }))
    ),
    createGroupFromVm: vi.fn(() =>
      Promise.resolve(
        group({
          backup_snapshot_id: null,
          image_name: null,
          status: 'Creating'
        })
      )
    ),
    deleteGroup: vi.fn(() => Promise.resolve()),
    detachAlert: vi.fn(() => Promise.resolve()),
    detachSecurityGroup: vi.fn(() => Promise.resolve()),
    getGroup: vi.fn(() =>
      Promise.resolve(group({ replicas: [REPLICA, REPLICA] }))
    ),
    getGroupMetrics: vi.fn(() =>
      Promise.resolve({
        cpu_utilization: [[1765184400, 40]],
        current_cpu_percent: 40,
        current_memory_percent: 55,
        current_network_bytes_per_sec: 1000,
        instance_count: [[1765184400, 2]],
        memory: [[1765184400, 55]],
        network: [[1765184400, 1000]]
      })
    ),
    getMonitoring: vi.fn(() =>
      Promise.resolve({
        cpu_utilization: [[1765184400, 41]],
        nodes: [
          {
            name: 'web-pool-7f3a9c-0',
            private_ip: '192.168.0.10',
            public_ip: '203.0.113.10',
            status: 'Running'
          }
        ],
        range: '1h',
        selected_node: 'web-pool-7f3a9c-0',
        step_seconds: 60
      })
    ),
    getSshKeys: vi.fn(() =>
      Promise.resolve([
        { label: 'laptop', pk: 701, ssh_key: SSH_KEYS[0]!.ssh_key }
      ])
    ),
    getVpc: vi.fn(() => Promise.resolve(null)),
    listActivity: vi.fn(() => Promise.resolve({ next: null, rows: [] })),
    listAlerts: vi.fn(() => Promise.resolve([])),
    listGroups: vi.fn(() => Promise.resolve([group()])),
    listLoadBalancers: vi.fn(() => Promise.resolve([])),
    listNodes: vi.fn(() => Promise.resolve([REPLICA])),
    listSchedules: vi.fn(() => Promise.resolve([SCHEDULE])),
    listSecurityGroups: vi.fn(() =>
      Promise.resolve([
        {
          id: 3301,
          is_active: true,
          is_ssh_port_enabled: true,
          is_ssh_security_group: true,
          name: 'ssh'
        }
      ])
    ),
    relaunchGroup: vi.fn(() => Promise.resolve(group({ status: 'Creating' }))),
    resizeGroup: vi.fn(() =>
      Promise.resolve(
        group({
          desired_replicas: 4,
          resize: {
            durable: false,
            reverts_at: '2026-12-08T12:03:00+05:30',
            reverts_to_min_replicas: 2,
            reverts_within_seconds: 180
          }
        })
      )
    ),
    startGroup: vi.fn(() => Promise.resolve(group({ status: 'Starting' }))),
    stopGroup: vi.fn(() => Promise.resolve(group({ status: 'Stopping' }))),
    updateGroup: vi.fn(() => Promise.resolve(group())),
    updateSshKeys: vi.fn(() => Promise.resolve())
  };
  return { ...defaults, ...overrides } as unknown as FakeAutoscaleClient;
}

export interface HarnessOptions {
  client?: Partial<Record<keyof TirAutoscaleGroupClient, unknown>>;
  confirm?: boolean;
  // Leave the poll interval to the service's own default.
  defaultPollInterval?: boolean;
  interactive?: boolean;
  plans?: unknown;
  securityGroups?: unknown[];
  // What is typed at a type-the-name question.
  typed?: string;
  vpc?: Partial<Record<keyof TirVpcClient, unknown>>;
}

export interface Harness {
  client: FakeAutoscaleClient;
  confirm: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  run(args: string[], runOptions?: { json?: boolean }): Promise<unknown>;
  stderr: MemoryWriter;
  stdout: MemoryWriter;
  vpc: Fake<TirVpcClient>;
}

export async function createHarness(
  options: HarnessOptions = {}
): Promise<Harness> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-autoscale-group-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
  });
  const client = fakeClient(options.client);
  const vpc = {
    attachResource: vi.fn(() => Promise.resolve()),
    detachResource: vi.fn(() => Promise.resolve()),
    getVpc: vi.fn(() => Promise.resolve(VPC)),
    ...options.vpc
  } as unknown as Fake<TirVpcClient>;
  const sshKeys = {
    listSshKeys: vi.fn(() => Promise.resolve(SSH_KEYS))
  } as unknown as TirSshKeyClient;
  const securityGroups = {
    getSecurityGroup: vi.fn((id: number) =>
      Promise.resolve(
        (options.securityGroups as { id: number }[] | undefined)?.find(
          (group) => group.id === id
        ) ?? {
          id,
          is_ssh_port_enabled: true,
          name: 'given'
        }
      )
    ),
    listSecurityGroups: vi.fn(() =>
      Promise.resolve(
        options.securityGroups ?? [
          {
            created_at: '2026-11-01T10:00:00Z',
            description: null,
            id: 3301,
            is_ssh_port_enabled: true,
            is_ssh_security_group: true,
            name: 'ssh'
          }
        ]
      )
    )
  } as unknown as TirSecurityGroupClient;
  const plans = {
    listPlans: vi.fn(() => Promise.resolve(options.plans ?? PLANS))
  } as unknown as TirPlanClient;
  const confirm = vi.fn(() => Promise.resolve(options.confirm ?? true));
  const prompt = vi.fn(() => Promise.resolve(options.typed ?? ''));
  const stderr = new MemoryWriter();
  const stdout = new MemoryWriter();
  const runtime: CliRuntime & { pollIntervalMs?: number } = {
    ...createTestRuntime({
      confirm,
      createTirAutoscaleGroupClient: () => client,
      createTirPlanClient: () => plans,
      createTirSecurityGroupClient: () => securityGroups,
      createTirSshKeyClient: () => sshKeys,
      createTirVpcClient: () => vpc,
      isInteractive: options.interactive ?? false,
      prompt,
      stderr,
      stdout,
      store
    }),
    ...(options.defaultPollInterval === true ? {} : { pollIntervalMs: 1 })
  };

  return {
    client,
    confirm,
    prompt,
    stderr,
    stdout,
    vpc,
    run: async (args, runOptions = {}) => {
      stdout.buffer = '';
      await createProgram(runtime).parseAsync([
        'node',
        'e2ectl',
        ...(runOptions.json === false ? [] : ['--json']),
        'tir',
        'autoscale-group',
        ...args
      ]);
      return runOptions.json === false
        ? stdout.buffer
        : (JSON.parse(stdout.buffer) as unknown);
    }
  };
}

export async function failureOf(promise: Promise<unknown>): Promise<AppError> {
  return await promise.then(
    () => {
      throw new Error('expected the command to fail');
    },
    (error: unknown) => {
      if (!(error instanceof AppError)) {
        throw error;
      }
      return error;
    }
  );
}

// A failed API reply as the transport builds it.
export function apiError(
  status: number,
  errors: string,
  options: { code?: string; exitCode?: 1 | 2 | 5 } = {}
): AppError {
  return new AppError(`TIR API request failed: ${errors}`, {
    apiErrors: errors,
    code: options.code ?? 'API_REQUEST_FAILED',
    details: [`HTTP status: ${status}`, `Errors: "${errors}"`],
    exitCode: options.exitCode ?? 1,
    httpStatus: status
  });
}

// The body of the n-th call to a fake method.
export function bodyOf(
  fn: ReturnType<typeof vi.fn>,
  call = 0
): Record<string, unknown> {
  const args = fn.mock.calls[call] as unknown[] | undefined;
  return (args?.at(-1) ?? {}) as Record<string, unknown>;
}
