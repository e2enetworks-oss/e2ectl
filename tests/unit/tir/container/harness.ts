// A tir container command run against fake TIR clients.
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
import type { TirPfsClient } from '../../../../src/tir/pfs/index.js';
import type { TirPlanApiGroups } from '../../../../src/tir/plan/index.js';
import type { TirPrivateClusterClient } from '../../../../src/tir/private-cluster/index.js';
import type { TirRegistryClient } from '../../../../src/tir/registry/index.js';
import type { TirReservedIpClient } from '../../../../src/tir/reserved-ip/index.js';
import type { TirSecurityGroupClient } from '../../../../src/tir/security-group/index.js';
import type { TirSfsClient } from '../../../../src/tir/sfs/index.js';
import type { TirSshKeyClient } from '../../../../src/tir/ssh-key/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { NOTEBOOK } from '../notebook/fixtures.js';

export { NOTEBOOK };

// A digest reference is 64 lowercase hex characters after "sha256:".
export const PINNED_DIGEST = `sha256:${'a'.repeat(64)}`;

// GPU plan 1565 (committed 2699, 30 days) and CPU plan 1700 (committed
// 2800). The GPU plan includes 200 GB of workspace, the CPU plan 30.
export const PLANS: TirPlanApiGroups = {
  CPU: [
    {
      cpu: '8',
      gpu: null,
      gpu_card_type: null,
      is_inventory_available: true,
      memory: '32GB',
      name: 'C3.32GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1700,
          sku_type: 'hourly',
          unit_price: 6
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2800,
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
      gpu_card_type: 'V100',
      gpu_memory: '32GB',
      is_inventory_available: true,
      memory: '120GB',
      name: 'GDC.V100-8.120GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 98
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2699,
          sku_type: 'committed',
          unit_price: 52000
        }
      ],
      series: 'GPU'
    }
  ],
  SPOT_INSTANCE: [
    {
      cpu: '8',
      gpu: '1',
      gpu_card_type: 'V100',
      gpu_memory: '32GB',
      is_inventory_available: true,
      memory: '120GB',
      name: 'SPOT.V100-8.120GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1600,
          sku_type: 'hourly',
          unit_price: 30
        }
      ],
      series: 'SPOT_INSTANCE'
    }
  ],
  is_gpu_supported: true
};

// The project's slice 77 of H100 private cluster 31, and what one workload
// can take from it.
export const PRIVATE_CLUSTER_SLICES = [
  {
    free_nodes_count: 1,
    id: 77,
    nodes_count: 2,
    parent_private_cluster_id: 31,
    private_cluster_name: 'gpu-pool'
  }
];
export const PRIVATE_CLUSTER_PLANS = {
  CPU: [],
  GPU: [],
  private_cloud_details: {
    max_available_cpu: 52,
    max_available_gpu: 2,
    max_available_memory: 500
  }
};

export const IMAGES: TirImageApiItem[] = [
  {
    image_id: 2,
    name: 'PyTorch',
    versions: [
      {
        app: { is_ssh_required: false, name: 'jupyter_labs' },
        cpu_image_url: 'registry.example.com/pytorch:2.8',
        gpu_image_url: 'registry.example.com/pytorch:2.8-gpu',
        image_version_id: 12,
        version: '2.8'
      }
    ]
  },
  {
    image_id: 5,
    name: 'Ubuntu',
    versions: [
      {
        app: { is_ssh_required: true, name: 'base_os' },
        image_version_id: 20,
        version: '24.04'
      }
    ]
  }
];

// A VPC IP reserved from a MyAccount VPC, free to attach.
export const VPC_IP = {
  connection_status: 'Idle',
  created_at: '2026-12-01T10:00:00Z',
  id: 812,
  ip_address: '10.20.0.5',
  location: 'Delhi',
  service_id: null,
  service_name: '',
  service_type: '',
  status: 'Available'
};

export type FakeNotebookClient = {
  [K in keyof TirNotebookClient]: ReturnType<typeof vi.fn> &
    TirNotebookClient[K];
};

export function fakeNotebookClient(
  overrides: Partial<Record<keyof TirNotebookClient, unknown>> = {}
): FakeNotebookClient {
  // The real API answers 200 for an unknown startup-script id and skips it, so
  // the fake tracks what actually attached and shows it on the next read.
  const startupScriptIds = (NOTEBOOK.init_scripts ?? []).map(
    (script) => script.id
  );
  const startupScripts = () =>
    startupScriptIds.map((id) => ({ id, name: String(id) }));
  const defaults: Record<keyof TirNotebookClient, unknown> = {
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
    listAttachedAlerts: vi.fn(() => Promise.resolve([])),
    listMountedDatasets: vi.fn(() => Promise.resolve([])),
    listMountedPfs: vi.fn(() => Promise.resolve([])),
    listMountedSfs: vi.fn(() => Promise.resolve([])),
    listSecurityGroups: vi.fn(() =>
      Promise.resolve([{ id: 11442, name: 'default-ssh' }])
    ),
    mountPfs: vi.fn(() => Promise.resolve()),
    mountSfs: vi.fn(() => Promise.resolve()),
    unmountPfs: vi.fn(() => Promise.resolve()),
    unmountSfs: vi.fn(() => Promise.resolve()),
    updateSshKeys: vi.fn(() => Promise.resolve()),
    createNotebook: vi.fn(() =>
      Promise.resolve({ ...NOTEBOOK, status: 'waiting' })
    ),
    createSavedImage: vi.fn(() =>
      Promise.resolve({
        id: 55,
        image_name: 'torch-env',
        image_tag: 'latest',
        status: 'Building'
      })
    ),
    deleteNotebook: vi.fn(() => Promise.resolve()),
    deleteSavedImage: vi.fn(() => Promise.resolve()),
    getDiskSizeLimit: vi.fn(() => Promise.resolve(1000)),
    getEvents: vi.fn(() => Promise.resolve([])),
    getLogs: vi.fn(() => Promise.resolve([])),
    getMetrics: vi.fn(() => Promise.resolve({})),
    getNotebook: vi.fn(() =>
      Promise.resolve({ ...NOTEBOOK, init_scripts: startupScripts() })
    ),
    listNotebooks: vi.fn(() => Promise.resolve([NOTEBOOK])),
    listSavedImages: vi.fn(() => Promise.resolve([])),
    resizeDisk: vi.fn(() => Promise.resolve()),
    restoreSavedImage: vi.fn(() => Promise.resolve()),
    runAction: vi.fn(() => Promise.resolve()),
    updateImage: vi.fn(() => Promise.resolve()),
    updatePlan: vi.fn(() => Promise.resolve())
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
      ...NOTEBOOK,
      ...(queue.length > 1 ? queue.shift() : queue[0])
    })
  );
}

export interface Harness {
  alerts: {
    getAlert: ReturnType<typeof vi.fn>;
    listAlerts: ReturnType<typeof vi.fn>;
  };
  confirm: ReturnType<typeof vi.fn>;
  datasets: { listDatasets: ReturnType<typeof vi.fn> };
  images: { listImages: ReturnType<typeof vi.fn> };
  notebooks: FakeNotebookClient;
  pfs: { listPfs: ReturnType<typeof vi.fn> };
  plans: { listPlans: ReturnType<typeof vi.fn> };
  privateClusters: { listProjectAllocations: ReturnType<typeof vi.fn> };
  // What is typed at a type-the-name question.
  prompt: ReturnType<typeof vi.fn>;
  registry: Partial<Record<keyof TirRegistryClient, ReturnType<typeof vi.fn>>>;
  reservedIps: {
    listReservedIps: ReturnType<typeof vi.fn>;
    listVpcIps: ReturnType<typeof vi.fn>;
  };
  run(args: string[], options?: { json?: boolean }): Promise<unknown>;
  securityGroups: {
    getSecurityGroup: ReturnType<typeof vi.fn>;
    listSecurityGroups: ReturnType<typeof vi.fn>;
  };
  sfs: { listSfs: ReturnType<typeof vi.fn> };
  sshKeys: { listSshKeys: ReturnType<typeof vi.fn> };
  stderr: MemoryWriter;
  stdout: MemoryWriter;
}

export interface HarnessOptions {
  interactive?: boolean;
  location?: string;
  notebooks?: Partial<Record<keyof TirNotebookClient, unknown>>;
  pollIntervalMs?: number;
}

export async function createHarness(
  options: HarnessOptions = {}
): Promise<Harness> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-container-test')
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
    alerts: {
      getAlert: vi.fn(() =>
        Promise.resolve({
          id: 14,
          metric_type_key: 'cpu',
          name: 'cpu-hot',
          operator_key: 'gt',
          resource_type_key: 'notebook',
          severity_key: 'critical',
          threshold_value: 90
        })
      ),
      listAlerts: vi.fn(() => Promise.resolve([]))
    },
    confirm: vi.fn(() => Promise.resolve(true)),
    datasets: { listDatasets: vi.fn(() => Promise.resolve([])) },
    images: { listImages: vi.fn(() => Promise.resolve(IMAGES)) },
    notebooks: fakeNotebookClient(options.notebooks),
    pfs: {
      listPfs: vi.fn(() => Promise.resolve([{ id: 5, name: 'scratch' }]))
    },
    plans: { listPlans: vi.fn(() => Promise.resolve(PLANS)) },
    prompt: vi.fn(() => Promise.resolve('')),
    privateClusters: {
      listProjectAllocations: vi.fn(() =>
        Promise.resolve(PRIVATE_CLUSTER_SLICES)
      )
    },
    registry: {
      getRegistry: vi.fn(() =>
        Promise.resolve({
          id: 301,
          namespace: 'team-ns',
          registry_endpoint: 'https://registry.example.com'
        })
      ),
      listArtifacts: vi.fn(() =>
        Promise.resolve([
          { digest: 'sha256:abc123', tags: [{ name: 'v1' }] },
          { digest: PINNED_DIGEST, tags: [{ name: 'pinned' }] }
        ])
      ),
      listImageApps: vi.fn(() =>
        Promise.resolve([
          { id: 3, is_ssh_required: false, name: 'jupyter_labs' },
          { id: 4, is_ssh_required: true, name: 'base_os' }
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
              id: 31,
              ip_address: '203.0.113.31',
              location: 'Delhi',
              service_id: null,
              service_name: '',
              service_type: '',
              status: 'Available'
            }
          ]
        })
      ),
      listVpcIps: vi.fn(() => Promise.resolve([VPC_IP]))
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
            name: 'default-ssh'
          }
        ])
      )
    },
    sfs: {
      listSfs: vi.fn(() => Promise.resolve([{ id: 62, name: 'shared' }]))
    },
    sshKeys: {
      listSshKeys: vi.fn(() =>
        Promise.resolve([
          {
            label: 'laptop',
            pk: 77,
            ssh_key: 'ssh-ed25519 AAAA laptop',
            timestamp: '2026-12-01T10:00:00Z'
          }
        ])
      )
    },
    stderr: new MemoryWriter(),
    stdout: new MemoryWriter()
  };

  const runtime: CliRuntime & { pollIntervalMs: number } = {
    ...createTestRuntime({
      confirm: harness.confirm,
      createTirAlertClient: () => harness.alerts as unknown as TirAlertClient,
      createTirDatasetClient: () =>
        harness.datasets as unknown as TirDatasetClient,
      createTirImageClient: () => harness.images,
      createTirNotebookClient: () => harness.notebooks,
      createTirPfsClient: () => harness.pfs as unknown as TirPfsClient,
      createTirPlanClient: () => harness.plans,
      createTirPrivateClusterClient: () =>
        harness.privateClusters as unknown as TirPrivateClusterClient,
      createTirRegistryClient: () =>
        harness.registry as unknown as TirRegistryClient,
      createTirReservedIpClient: () =>
        harness.reservedIps as unknown as TirReservedIpClient,
      createTirSecurityGroupClient: () =>
        harness.securityGroups as unknown as TirSecurityGroupClient,
      createTirSfsClient: () => harness.sfs as unknown as TirSfsClient,
      createTirSshKeyClient: () =>
        harness.sshKeys as unknown as TirSshKeyClient,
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
        'container',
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
