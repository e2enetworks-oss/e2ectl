import type { Mock } from 'vitest';

import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError, EXIT_CODES } from '../../../../src/core/errors.js';
import type {
  TirPlanApiGroups,
  TirPlanClient
} from '../../../../src/tir/plan/index.js';
import type {
  TirVectorDbApiItem,
  TirVectorDbApiSnapshot,
  TirVectorDbClient
} from '../../../../src/tir/vector-db/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

export const DETAIL: TirVectorDbApiItem & {
  api_key: string;
  created_by: { email: string };
  read_only_api_key: string;
} = {
  api_key: 'secret-api-key',
  created_at: '2026-12-08T09:00:00Z',
  created_by: { email: 'someone@example.com' },
  custom_sku: null,
  dashboard_url: 'https://db-7001.example.test:6333/dashboard',
  disk_size: 30,
  endpoint_url: 'db-7001.example.test',
  id: 7001,
  location: 'Delhi',
  name: 'qdrant-search',
  private_cloud_id: null,
  private_cloud_name: null,
  read_only_api_key: 'secret-read-only-key',
  replicas: 3,
  sku_details: {
    plan: {
      currency: 'INR',
      sku_item_price_id: 4101,
      sku_type: 'hourly',
      unit_price: '12.50'
    },
    specs: {
      cpu: '8',
      gpu: '0',
      gpu_memory: '0',
      memory: '8',
      name: 'C3.8GB',
      series: 'CPU'
    }
  },
  status: 'Running',
  updated_at: '2026-12-08T09:04:11Z',
  vectordb_type: 'Qdrant'
};

export const LIST_ROW: TirVectorDbApiItem = {
  created_at: '2026-12-08T09:00:00Z',
  custom_sku: null,
  dashboard_url: 'https://db-7001.example.test:6333/dashboard',
  disk_size: 30,
  id: 7001,
  name: 'qdrant-search',
  status: 'Running',
  updated_at: '2026-12-08T09:04:11Z',
  vectordb_type: 'Qdrant'
};

export const SNAPSHOTS: TirVectorDbApiSnapshot[] = [
  {
    id: 9002,
    restoring_status: false,
    snapshot_time: '2026-12-08T09:30:00Z',
    status: 'Failed',
    vector_db_id: 7001
  },
  {
    id: 9001,
    restoring_status: false,
    snapshot_time: '2026-12-08T10:00:00Z',
    status: 'Created',
    vector_db_id: 7001
  }
];

export const PLAN_GROUPS: TirPlanApiGroups = {
  CPU: [
    {
      cpu: '8',
      memory: '8',
      name: 'C3.8GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 4101,
          sku_type: 'hourly',
          unit_price: 12.5
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 4102,
          sku_type: 'committed',
          unit_price: 8000
        }
      ],
      series: 'CPU',
      sku_id: 1
    },
    {
      cpu: '4',
      memory: '4',
      name: 'C3.4GB',
      plans: [
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 4103,
          sku_type: 'committed',
          unit_price: 4000
        }
      ],
      series: 'CPU',
      sku_id: 2
    }
  ],
  GPU: [
    {
      cpu: '8',
      memory: '8',
      name: 'G1.8GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 4201,
          sku_type: 'hourly',
          unit_price: 99
        }
      ],
      series: 'GPU',
      sku_id: 3
    }
  ]
};

export type FakeVectorDbClient = {
  [Key in keyof TirVectorDbClient]: Mock<TirVectorDbClient[Key]>;
};

export function fakeClient(
  overrides: Partial<TirVectorDbClient> = {}
): FakeVectorDbClient {
  const client: FakeVectorDbClient = {
    createSnapshot: vi.fn(() =>
      Promise.resolve({
        snapshot_id: 9001,
        snapshot_time: '2026-12-08T10:00:00Z'
      })
    ),
    createVectorDb: vi.fn(() =>
      Promise.resolve({ ...DETAIL, status: 'Creating' })
    ),
    deleteSnapshot: vi.fn(() => Promise.resolve()),
    deleteVectorDb: vi.fn(() => Promise.resolve()),
    getGauge: vi.fn((_id: number, metricName: string) =>
      Promise.resolve(
        metricName === 'all'
          ? {
              cluster_peers_total: '3',
              collections_total: '2',
              collections_vector_total: '10'
            }
          : { collections_total: '2' }
      )
    ),
    getGaugeAll: vi.fn(() =>
      Promise.resolve({
        cluster_peers_total: '3',
        collections_total: '2',
        collections_vector_total: '10'
      })
    ),
    getMetric: vi.fn(() =>
      Promise.resolve({
        time_series: ['09:00', '09:05'],
        value_series: [1, 2.5]
      })
    ),
    getVectorDb: vi.fn(() => Promise.resolve(DETAIL)),
    listSnapshots: vi.fn(() => Promise.resolve(SNAPSHOTS)),
    listVectorDbs: vi.fn(() => Promise.resolve([LIST_ROW])),
    restoreSnapshot: vi.fn(() => Promise.resolve()),
    startVectorDb: vi.fn(() => Promise.resolve()),
    stopVectorDb: vi.fn(() => Promise.resolve()),
    updateDisk: vi.fn((_id: number, diskSize: number) =>
      Promise.resolve({ ...DETAIL, disk_size: diskSize })
    ),
    updateReplicas: vi.fn((_id: number, replicas: number) =>
      Promise.resolve({ ...DETAIL, replicas })
    )
  };

  for (const key of Object.keys(overrides) as Array<keyof TirVectorDbClient>) {
    const override = overrides[key];
    if (override !== undefined) {
      (client as Record<keyof TirVectorDbClient, unknown>)[key] =
        vi.fn(override);
    }
  }

  return client;
}

export interface HarnessOptions {
  client?: FakeVectorDbClient;
  confirm?: boolean;
  interactive?: boolean;
  plan?: TirPlanClient;
  // What is typed at a type-the-name question.
  typed?: string;
}

export interface Harness {
  client: FakeVectorDbClient;
  confirm: Mock<(message: string) => Promise<boolean>>;
  prompt: Mock<(message: string) => Promise<string>>;
  run(args: string[]): Promise<{ stderr: string; stdout: string }>;
  stderr: MemoryWriter;
  stdout: MemoryWriter;
}

export async function createHarness(
  options: HarnessOptions = {}
): Promise<Harness> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-vector-db-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
  });

  const client = options.client ?? fakeClient();
  const plan: TirPlanClient = options.plan ?? {
    listPlans: vi.fn(() => Promise.resolve(PLAN_GROUPS))
  };
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  const confirm = vi.fn((_message: string) =>
    Promise.resolve(options.confirm ?? true)
  );
  const prompt = vi.fn((_message: string) =>
    Promise.resolve(options.typed ?? '')
  );
  const runtime: CliRuntime & { pollIntervalMs: number } = {
    ...createTestRuntime({
      confirm,
      createTirPlanClient: () => plan,
      createTirVectorDbClient: () => client,
      isInteractive: options.interactive ?? true,
      prompt,
      stderr,
      stdout,
      store
    }),
    pollIntervalMs: 1
  };
  const program = createProgram(runtime);

  return {
    client,
    confirm,
    prompt,
    stderr,
    stdout,
    async run(args: string[]) {
      await program.parseAsync(['node', 'e2ectl', ...args]);
      return { stderr: stderr.buffer, stdout: stdout.buffer };
    }
  };
}

// A request failure shaped the way the transport and the TIR client leave it.
export function apiError(
  status: number,
  errors: string | Record<string, unknown>,
  options: { code?: string; exitCode?: number } = {}
): AppError {
  const text = typeof errors === 'string' ? errors : JSON.stringify(errors);
  return new AppError(`TIR API request failed: ${text}`, {
    apiErrors: errors,
    // The transport keeps the API's own text in details, as here.
    details: [`Errors: ${JSON.stringify(errors)}`],
    code: options.code ?? 'API_REQUEST_FAILED',
    exitCode:
      (options.exitCode as (typeof EXIT_CODES)[keyof typeof EXIT_CODES]) ?? 1,
    httpStatus: status
  });
}
