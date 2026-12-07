// A tir vpc command run against a fake TIR VPC client.
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type {
  TirVpcApiItem,
  TirVpcClient
} from '../../../../src/tir/vpc/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

export const VPC: TirVpcApiItem = {
  assignable_ips: 250,
  attached_resources: 0,
  available_ips: 249,
  cidr: '172.16.0.0/24',
  created_at: '2026-12-01T10:00:00Z',
  created_by: 'someone@example.com',
  id: 12,
  location: 'Delhi',
  name: 'backend',
  network_mask: '255.255.255.0',
  slug: 'vpc-backend',
  status: 'Active',
  subnets: [{ id: 121 }]
} as TirVpcApiItem & { created_by: string };

export type FakeVpcClient = {
  [K in keyof TirVpcClient]: ReturnType<typeof vi.fn> & TirVpcClient[K];
};

export function fakeVpcClient(
  overrides: Partial<Record<keyof TirVpcClient, unknown>> = {}
): FakeVpcClient {
  const defaults: Record<keyof TirVpcClient, unknown> = {
    attachResource: vi.fn(() => Promise.resolve()),
    createVpc: vi.fn(() => Promise.resolve({ ...VPC, status: 'Creating' })),
    deleteVpc: vi.fn(() => Promise.resolve()),
    detachResource: vi.fn(() => Promise.resolve()),
    getCidrAvailability: vi.fn(() =>
      Promise.resolve({
        max_prefix: 28,
        min_prefix: 16,
        ranges: [{ end: '172.16.255.255', start: '172.16.0.0' }]
      })
    ),
    getVpc: vi.fn(() => Promise.resolve(VPC)),
    listVpcs: vi.fn(() => Promise.resolve([VPC])),
    updateVpc: vi.fn(() => Promise.resolve({ ...VPC, name: 'renamed' })),
    validateCidr: vi.fn(() =>
      Promise.resolve({ cidr: '172.16.0.0/24', is_valid: true })
    )
  };
  return { ...defaults, ...overrides } as unknown as FakeVpcClient;
}

export async function createHarness(
  options: {
    interactive?: boolean;
    vpc?: Partial<Record<keyof TirVpcClient, unknown>>;
  } = {}
): Promise<{
  run(args: string[], runOptions?: { json?: boolean }): Promise<unknown>;
  stderr: MemoryWriter;
  stdout: MemoryWriter;
  vpc: FakeVpcClient;
}> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-vpc-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
  });
  const vpc = fakeVpcClient(options.vpc);
  const stderr = new MemoryWriter();
  const stdout = new MemoryWriter();
  const runtime: CliRuntime & { pollIntervalMs: number } = {
    ...createTestRuntime({
      confirm: vi.fn(() => Promise.resolve(true)),
      createTirVpcClient: () => vpc,
      isInteractive: options.interactive ?? false,
      stderr,
      stdout,
      store
    }),
    pollIntervalMs: 1
  };

  return {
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
        'vpc',
        ...args
      ]);
      return runOptions.json === false
        ? stdout.buffer
        : (JSON.parse(stdout.buffer) as unknown);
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
