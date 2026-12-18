import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type { TirPlanApiGroups } from '../../../../src/tir/plan/index.js';
import type { TirPrivateClusterApiNode } from '../../../../src/tir/private-cluster/types.js';
import type {
  TirPrivateClusterApiItem,
  TirPrivateClusterClient
} from '../../../../src/tir/private-cluster/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

export const CLUSTER = {
  committed_info: null,
  created_at: '2026-11-20T09:00:00Z',
  created_by: { email: 'owner@example.com' },
  id: 31,
  is_mig_enabled: false,
  location: 'Delhi',
  name: 'gpu-pool',
  nodes_count: 4,
  nodes_distribution: [
    {
      private_cloud: {
        free_nodes_count: 1,
        nodes_count: 3,
        used_nodes_count: 2
      },
      project: { project_id: 2, project_name: 'research' }
    }
  ],
  sku_details: {
    plan: {
      committed_days: 0,
      currency: 'INR',
      sku_item_price_id: 812,
      sku_type: 'hourly',
      unit_price: 250
    },
    // Numbers, as a real cluster reply sends; plans send text.
    specs: {
      cpu: 30,
      gpu: 8,
      gpu_card_type: 'H100',
      gpu_memory: 640,
      memory: 1800,
      name: 'GDC3.8xH100-30.1800'
    }
  },
  status: 'ready',
  unassigned_nodes_count: 1
};

export const COMMITTED_CLUSTER = {
  ...CLUSTER,
  committed_info: {
    end_date: '2027-02-18T09:00:00Z',
    updation_policy: 'convert_to_hourly_billing'
  },
  sku_details: {
    ...CLUSTER.sku_details,
    plan: {
      committed_days: 90,
      currency: 'INR',
      sku_item_price_id: 815,
      sku_type: 'committed',
      unit_price: 450000
    }
  }
};

export const H100 = {
  available_inventory_count: 6,
  cpu: '30',
  gpu: '8',
  gpu_card_type: 'H100',
  gpu_memory: '640 GB',
  is_free: false,
  is_inventory_available: true,
  memory: '1800 GB',
  name: 'GDC3.8xH100-30.1800',
  plans: [
    {
      currency: 'INR',
      sku_item_price_id: 812,
      sku_type: 'hourly',
      unit_price: 250
    },
    {
      committed_days: 90,
      currency: 'INR',
      sku_item_price_id: 815,
      sku_type: 'committed',
      unit_price: 450000
    }
  ],
  series: 'GPU',
  sku_id: 77,
  variant: 'e2e'
};

export const INDIAAI_H100 = {
  ...H100,
  name: 'IndiaAI-8xH100',
  plans: [
    {
      committed_days: 30,
      currency: 'INR',
      sku_item_price_id: 915,
      sku_type: 'committed',
      unit_price: 90000
    }
  ],
  // An IndiaAI plan keeps its plan's real series; only its group says INDIAAI.
  series: 'GPU',
  sku_id: 91,
  variant: 'indiaai'
};

export const PLAN_GROUPS: TirPlanApiGroups = {
  CPU: [
    {
      ...H100,
      gpu: '0',
      gpu_card_type: null,
      name: 'C3.8GB',
      plans: [{ sku_item_price_id: 5, sku_type: 'hourly', unit_price: 3 }],
      series: 'CPU',
      sku_id: 4
    }
  ],
  GPU: [
    H100,
    { ...H100, is_free: true, name: 'free-trial', sku_id: 78, plans: [] }
  ],
  INDIAAI: [INDIAAI_H100],
  is_india_ai_enabled: true
};

export function clientMocks() {
  return {
    createCluster: vi.fn((): Promise<TirPrivateClusterApiItem> =>
      Promise.resolve(CLUSTER)
    ),
    deleteCluster: vi.fn(() => Promise.resolve()),
    getCluster: vi.fn((): Promise<TirPrivateClusterApiItem> =>
      Promise.resolve(CLUSTER)
    ),
    getIndiaAiCounterpart: vi.fn(() =>
      Promise.resolve({
        ...H100,
        plans: [{ sku_item_price_id: 812, sku_type: 'hourly' }]
      })
    ),
    listClusters: vi.fn((): Promise<TirPrivateClusterApiItem[]> =>
      Promise.resolve([CLUSTER])
    ),
    listNodes: vi.fn((): Promise<TirPrivateClusterApiNode[]> =>
      Promise.resolve([])
    ),
    listProjectAllocations: vi.fn(() => Promise.resolve([])),
    setProjectNodes: vi.fn((): Promise<TirPrivateClusterApiItem> =>
      Promise.resolve(CLUSTER)
    )
  } satisfies TirPrivateClusterClient;
}

export function planMocks() {
  return {
    listPlans: vi.fn((): Promise<TirPlanApiGroups> =>
      Promise.resolve(PLAN_GROUPS)
    )
  };
}

export function apiError(status: number, errors: string): AppError {
  return new AppError(`TIR API request failed: ${errors}`, {
    apiErrors: errors,
    code: status === 403 ? 'TIR_FORBIDDEN' : 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

export interface RunInput {
  client?: ReturnType<typeof clientMocks>;
  // undefined: no terminal, so nothing is asked.
  confirmAnswer?: boolean;
  plans?: ReturnType<typeof planMocks>;
  // The answer typed at a name prompt; also a terminal.
  typed?: string;
}

export async function run(
  args: string[],
  input: RunInput = {}
): Promise<{ prompts: string[]; stdout: string }> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-private-cluster-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const client = input.client ?? clientMocks();
  const plans = input.plans ?? planMocks();
  const prompts: string[] = [];
  const stdout = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      confirm: (message: string) => {
        prompts.push(message);
        return Promise.resolve(input.confirmAnswer ?? false);
      },
      createTirPlanClient: () => plans,
      createTirPrivateClusterClient: () => client,
      isInteractive:
        input.confirmAnswer !== undefined || input.typed !== undefined,
      prompt: (message: string) => {
        prompts.push(message);
        return Promise.resolve(input.typed ?? '');
      },
      stdout,
      store
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return { prompts, stdout: stdout.buffer };
}
