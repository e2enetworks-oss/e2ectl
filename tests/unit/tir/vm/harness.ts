// A tir vm command run against fake TIR clients.
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirAlertClient } from '../../../../src/tir/alert/index.js';
import type { TirDatasetClient } from '../../../../src/tir/dataset/index.js';
import type { TirImageApiItem } from '../../../../src/tir/image/index.js';
import type {
  TirNotebookApiItem,
  TirNotebookClient
} from '../../../../src/tir/notebook/index.js';
import type { TirPlanApiGroups } from '../../../../src/tir/plan/index.js';
import type { TirPrivateClusterClient } from '../../../../src/tir/private-cluster/index.js';
import type { TirReservedIpClient } from '../../../../src/tir/reserved-ip/index.js';
import type { TirSecurityGroupClient } from '../../../../src/tir/security-group/index.js';
import type { TirSshKeyClient } from '../../../../src/tir/ssh-key/index.js';
import type { TirVmSnapshotClient } from '../../../../src/tir/vm-snapshot/index.js';
import type { TirVpcClient } from '../../../../src/tir/vpc/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

// Made-up VM 4102, image version 98, plans 1565/2699 and 1700/2800.
export const VM: TirNotebookApiItem = {
  add_ons: {},
  committed_info: null,
  created_at: '2026-12-04T09:12:44Z',
  disk_size_in_gb: 30,
  free_disk_size_in_gb: 30,
  id: 4102,
  image_details: { name: 'Ubuntu', version: '22.04', version_id: 98 },
  image_type: 'pre-built',
  init_scripts: [],
  is_actions_disabled: false,
  is_internet_blocked: false,
  is_ssh_enabled: true,
  kind: 'vm',
  launch_flow: 'temporal',
  location: 'Delhi',
  name: 'web-1',
  node_local_storage: 0,
  progress: {
    can_relaunch: false,
    message: null,
    percent: 100,
    reason: null,
    stage: 'ready'
  },
  public_ip: '203.0.113.24',
  rescue_mode: false,
  reserve_ip: null,
  sku_details: {
    plan: {
      committed_days: 0,
      currency: 'INR',
      sku_item_price_id: 1565,
      sku_type: 'hourly',
      unit_price: 98
    },
    specs: {
      cpu: 4,
      gpu: 0,
      memory: 8,
      name: 'C3.8GB',
      series: 'CPU',
      sku_id: 120
    }
  },
  ssh_keys: [{ label: 'laptop', pk: 701, ssh_key: 'ssh-ed25519 AAAA laptop' }],
  status: 'ready',
  tir_vpc: null,
  updated_at: '2026-12-04T09:15:00Z',
  vpc_private_ip: '192.168.0.9',
  vpc_ips: null
};

export const PLANS: TirPlanApiGroups = {
  CPU: [
    {
      cpu: '4',
      gpu: null,
      gpu_card_type: null,
      is_inventory_available: true,
      memory: '8GB',
      name: 'C3.8GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 6
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2699,
          sku_type: 'committed',
          unit_price: 3000
        }
      ],
      series: 'CPU'
    }
  ],
  GPU: [
    {
      cpu: '8',
      gpu: '1',
      gpu_card_type: 'H100',
      gpu_memory: '80GB',
      is_inventory_available: true,
      memory: '120GB',
      name: 'GDC.H100',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 2201,
          sku_type: 'hourly',
          unit_price: 210
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2240,
          sku_type: 'committed',
          unit_price: 150000
        }
      ],
      series: 'GPU'
    }
  ],
  SPOT_INSTANCE: [
    {
      cpu: '8',
      gpu: '1',
      gpu_card_type: 'H100',
      is_inventory_available: true,
      memory: '120GB',
      name: 'GDC.H100.SPOT',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 2900,
          sku_type: 'hourly',
          unit_price: 80
        }
      ],
      series: 'SPOT_INSTANCE'
    }
  ]
};

export const IMAGES: TirImageApiItem[] = [
  {
    image_id: 9,
    name: 'Ubuntu',
    versions: [
      {
        app: { is_ssh_required: true, name: 'base_os' },
        cpu_image_url: 'registry.example.com/ubuntu:22.04',
        gpu_image_url: 'registry.example.com/ubuntu:22.04-gpu',
        image_version_id: 98,
        version: '22.04'
      }
    ]
  },
  {
    image_id: 2,
    name: 'PyTorch',
    versions: [
      {
        app: { is_ssh_required: false, name: 'jupyter_labs' },
        gpu_image_url: 'registry.example.com/pytorch:2.8',
        image_version_id: 12,
        version: '2.8'
      }
    ]
  }
];

const DATASETS = [
  {
    id: 65,
    name: 'scratch-disk',
    pvc: { disk_size: 100, volume_mode: 'Block' },
    status: 'OK',
    storage_type: 'pvc'
  },
  {
    id: 31,
    name: 'imagenet',
    pvc: null,
    status: 'OK',
    storage_type: 'managed'
  },
  {
    id: 66,
    name: 'shared-fs',
    pvc: { disk_size: 100, volume_mode: 'Filesystem' },
    status: 'OK',
    storage_type: 'pvc'
  }
];

export type FakeNotebookClient = {
  [K in keyof TirNotebookClient]: ReturnType<typeof vi.fn> &
    TirNotebookClient[K];
};

export function fakeNotebookClient(
  overrides: Partial<Record<keyof TirNotebookClient, unknown>> = {},
  attachedScripts: number[] = []
): FakeNotebookClient {
  // The real API answers 200 for an unknown startup-script id and skips it, so
  // the fake tracks what actually attached and shows it on the next read.
  const startupScriptIds: number[] = [...attachedScripts];
  const defaults: Record<keyof TirNotebookClient, unknown> = {
    createNotebook: vi.fn(() => Promise.resolve({ ...VM, status: 'waiting' })),
    createSavedImage: vi.fn(() => Promise.resolve({})),
    deleteNotebook: vi.fn(() => Promise.resolve()),
    deleteSavedImage: vi.fn(() => Promise.resolve()),
    getDiskSizeLimit: vi.fn(() => Promise.resolve(2000)),
    getEvents: vi.fn(() => Promise.resolve([])),
    getLogs: vi.fn(() => Promise.resolve([])),
    getMetrics: vi.fn(() => Promise.resolve({})),
    getNotebook: vi.fn(() =>
      Promise.resolve({
        ...VM,
        init_scripts: startupScriptIds.map((id) => ({ id, name: String(id) }))
      })
    ),
    listNotebooks: vi.fn(() => Promise.resolve([VM])),
    listSavedImages: vi.fn(() => Promise.resolve([])),
    resizeDisk: vi.fn(() => Promise.resolve()),
    restoreSavedImage: vi.fn(() => Promise.resolve()),
    runAction: vi.fn(() => Promise.resolve()),
    updateImage: vi.fn(() => Promise.resolve()),
    updatePlan: vi.fn(() => Promise.resolve()),
    attachAlert: vi.fn(() => Promise.resolve()),
    attachDatasets: vi.fn(() => Promise.resolve()),
    attachSecurityGroups: vi.fn(() => Promise.resolve()),
    attachStartupScripts: vi.fn((_id: number, ids: number[]) => {
      for (const id of ids) {
        if (!startupScriptIds.includes(id)) {
          startupScriptIds.push(id);
        }
      }
      return Promise.resolve();
    }),
    attachVpcIp: vi.fn(() => Promise.resolve()),
    detachAlert: vi.fn(() => Promise.resolve()),
    detachDatasets: vi.fn(() => Promise.resolve()),
    detachSecurityGroup: vi.fn(() => Promise.resolve()),
    detachStartupScripts: vi.fn((_id: number, ids: number[]) => {
      for (const id of ids) {
        const index = startupScriptIds.indexOf(id);
        if (index !== -1) {
          startupScriptIds.splice(index, 1);
        }
      }
      return Promise.resolve();
    }),
    detachVpcIp: vi.fn(() => Promise.resolve()),
    listAttachedAlerts: vi.fn(() =>
      Promise.resolve([{ alert: { id: 14 }, id: 501 }])
    ),
    listMountedDatasets: vi.fn(() => Promise.resolve([])),
    listMountedPfs: vi.fn(() => Promise.resolve([])),
    listMountedSfs: vi.fn(() => Promise.resolve([])),
    listSecurityGroups: vi.fn(() =>
      Promise.resolve([
        { id: 11442, is_ssh_port_enabled: true, name: 'default-ssh' }
      ])
    ),
    mountPfs: vi.fn(() => Promise.resolve()),
    mountSfs: vi.fn(() => Promise.resolve()),
    unmountPfs: vi.fn(() => Promise.resolve()),
    unmountSfs: vi.fn(() => Promise.resolve()),
    updateSshKeys: vi.fn(() => Promise.resolve())
  };
  return { ...defaults, ...overrides } as unknown as FakeNotebookClient;
}

// A notebook reply sequence: each read takes the next, the last repeats.
export function readsOf(
  ...replies: Partial<TirNotebookApiItem>[]
): ReturnType<typeof vi.fn> {
  const queue = [...replies];
  return vi.fn(() =>
    Promise.resolve({
      ...VM,
      ...(queue.length > 1 ? queue.shift() : queue[0])
    })
  );
}

export interface Harness {
  confirm: ReturnType<typeof vi.fn>;
  alerts: { getAlert: ReturnType<typeof vi.fn> };
  datasets: { listDatasets: ReturnType<typeof vi.fn> };
  images: { listImages: ReturnType<typeof vi.fn> };
  notebooks: FakeNotebookClient;
  plans: { listPlans: ReturnType<typeof vi.fn> };
  privateClusters: { listProjectAllocations: ReturnType<typeof vi.fn> };
  // Answers a type-the-name question.
  prompt: ReturnType<typeof vi.fn>;
  reservedIps: { listReservedIps: ReturnType<typeof vi.fn> };
  run(args: string[], options?: { json?: boolean }): Promise<unknown>;
  securityGroups: {
    getSecurityGroup: ReturnType<typeof vi.fn>;
    listSecurityGroups: ReturnType<typeof vi.fn>;
  };
  sshKeys: { listSshKeys: ReturnType<typeof vi.fn> };
  stderr: MemoryWriter;
  stdout: MemoryWriter;
  vpc: {
    attachResource: ReturnType<typeof vi.fn>;
    detachResource: ReturnType<typeof vi.fn>;
    getVpc: ReturnType<typeof vi.fn>;
  };
}

export interface HarnessOptions {
  // Startup scripts already attached to the VM.
  attachedScripts?: number[];
  interactive?: boolean;
  location?: string;
  notebooks?: Partial<Record<keyof TirNotebookClient, unknown>>;
  pollIntervalMs?: number;
  // The project's snapshots, for vm create --snapshot-id.
  snapshots?: unknown[];
}

export async function createHarness(
  options: HarnessOptions = {}
): Promise<Harness> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-vm-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: {
      account_id: '1234',
      location: options.location ?? 'Delhi',
      project_id: '91011'
    }
  });
  const harness = {
    confirm: vi.fn(() => Promise.resolve(true)),
    alerts: {
      getAlert: vi.fn((id: number) =>
        Promise.resolve({ id, resource_type_key: 'vm' })
      )
    },
    datasets: { listDatasets: vi.fn(() => Promise.resolve(DATASETS)) },
    images: {
      listImages: vi.fn((query: { appName?: string; notAppName?: string }) =>
        Promise.resolve(
          query.appName === 'vm'
            ? IMAGES.filter((image) => image.image_id === 9)
            : query.notAppName === 'vm'
              ? IMAGES.filter((image) => image.image_id === 2)
              : IMAGES
        )
      )
    },
    notebooks: fakeNotebookClient(options.notebooks, options.attachedScripts),
    prompt: vi.fn(() => Promise.resolve('')),
    plans: { listPlans: vi.fn(() => Promise.resolve(PLANS)) },
    // The project's slice 77 of private cluster 31.
    privateClusters: {
      listProjectAllocations: vi.fn(() =>
        Promise.resolve([
          { id: 77, nodes_count: 2, parent_private_cluster_id: 31 }
        ])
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
              id: 77,
              ip_address: '203.0.113.77',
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
    securityGroups: {
      getSecurityGroup: vi.fn(() =>
        Promise.resolve({
          created_at: '2026-12-01T10:00:00Z',
          description: null,
          id: 900,
          is_ssh_port_enabled: false,
          is_ssh_security_group: false,
          name: 'web-only'
        })
      ),
      listSecurityGroups: vi.fn(() =>
        Promise.resolve([
          {
            created_at: '2026-12-01T10:00:00Z',
            description: null,
            id: 11442,
            is_ssh_security_group: true,
            is_ssh_port_enabled: true,
            name: 'default-ssh'
          }
        ])
      )
    },
    sshKeys: {
      listSshKeys: vi.fn(() =>
        Promise.resolve([
          {
            label: 'laptop',
            pk: 701,
            ssh_key: 'ssh-ed25519 AAAA laptop',
            timestamp: '2026-12-01T10:00:00Z'
          }
        ])
      )
    },
    stderr: new MemoryWriter(),
    stdout: new MemoryWriter(),
    vpc: {
      attachResource: vi.fn(() => Promise.resolve()),
      detachResource: vi.fn(() => Promise.resolve()),
      getVpc: vi.fn(() =>
        Promise.resolve({
          assignable_ips: 250,
          attached_resources: 0,
          available_ips: 200,
          cidr: '172.16.0.0/24',
          created_at: '2026-12-01T10:00:00Z',
          id: 12,
          location: 'Delhi',
          name: 'backend',
          network_mask: '255.255.255.0',
          status: 'Active',
          subnets: [{ id: 121 }]
        })
      )
    }
  };

  const runtime: CliRuntime & { pollIntervalMs: number } = {
    ...createTestRuntime({
      confirm: harness.confirm,
      createTirAlertClient: () => harness.alerts as unknown as TirAlertClient,
      createTirDatasetClient: () =>
        harness.datasets as unknown as TirDatasetClient,
      createTirImageClient: () => harness.images,
      createTirNotebookClient: () => harness.notebooks,
      createTirPlanClient: () => harness.plans,
      createTirPrivateClusterClient: () =>
        harness.privateClusters as unknown as TirPrivateClusterClient,
      createTirReservedIpClient: () =>
        harness.reservedIps as unknown as TirReservedIpClient,
      createTirSecurityGroupClient: () =>
        harness.securityGroups as unknown as TirSecurityGroupClient,
      createTirSshKeyClient: () =>
        harness.sshKeys as unknown as TirSshKeyClient,
      createTirVmSnapshotClient: () =>
        ({
          listProjectSnapshots: () => Promise.resolve(options.snapshots ?? [])
        }) as unknown as TirVmSnapshotClient,
      createTirVpcClient: () => harness.vpc as unknown as TirVpcClient,
      isInteractive: options.interactive ?? false,
      prompt: harness.prompt,
      stderr: harness.stderr,
      stdout: harness.stdout,
      store
    }),
    pollIntervalMs: options.pollIntervalMs ?? 1
  };

  return {
    ...harness,
    run: async (args, runOptions = {}) => {
      harness.stdout.buffer = '';
      await createProgram(runtime).parseAsync([
        'node',
        'e2ectl',
        ...(runOptions.json === false ? [] : ['--json']),
        'tir',
        'vm',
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
