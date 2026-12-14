// A tir vm snapshot command run against fake TIR clients. Every id, name
// and address here is made up.
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type {
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupClient
} from '../../../../src/tir/autoscale-group/index.js';
import type {
  TirNotebookApiItem,
  TirNotebookClient
} from '../../../../src/tir/notebook/index.js';
import type {
  TirVmSnapshotApiItem,
  TirVmSnapshotClient
} from '../../../../src/tir/vm-snapshot/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

export function snapshot(
  overrides: Partial<TirVmSnapshotApiItem> = {}
): TirVmSnapshotApiItem {
  return {
    consistency: 'filesystem',
    consistency_reason: 'quiesced',
    created_at: '2026-12-08T09:12:44Z',
    // Personal data the CLI must never print.
    created_by: { email: 'owner@example.com', first_name: 'Asha' },
    expires_at: null,
    failed_at: null,
    has_gpu: false,
    id: 9001,
    image_details: {
      image_id: 11,
      name: 'Ubuntu',
      version: '22.04',
      version_id: 98
    },
    launched_vms: [
      { deleted: false, id: 4200, name: 'web-2', status: 'Running' }
    ],
    name: 'pre-upgrade',
    progress: {
      elapsed_seconds: 18,
      eta_seconds: null,
      failure_kind: null,
      is_delayed: false,
      message: null,
      percent: 100,
      percent_is_measured: true,
      progress_steps: [
        { key: 'cutting', label: 'Taking the snapshot', status: 'done' }
      ],
      reason: null,
      stage: 'ready',
      status: 'ready'
    },
    ready: true,
    region: 'Delhi',
    size_bytes: 32212254720,
    size_gb: 30,
    snapshot_id: 'repo-77',
    snapshot_scope: 'vm',
    snapshot_type: 'manual',
    status: 'ready',
    stored_bytes: 7625000000,
    taken_at: '2026-12-08T09:13:02Z',
    tier: 'local',
    vm_deleted: false,
    vm_id: 4102,
    vm_name: 'web-1',
    volume_snapshot_ref: 'n-4102-snap-1765185164',
    ...overrides
  } as TirVmSnapshotApiItem;
}

export function pending(
  overrides: Partial<TirVmSnapshotApiItem> = {}
): TirVmSnapshotApiItem {
  return snapshot({
    progress: { stage: 'cutting', status: 'pending' },
    ready: false,
    status: 'pending',
    stored_bytes: null,
    ...overrides
  });
}

type SnapshotVm = TirNotebookApiItem & { is_snapshot_allowed?: boolean };

export function vm(overrides: Partial<SnapshotVm> = {}): TirNotebookApiItem {
  const item: SnapshotVm = {
    id: 4102,
    is_actions_disabled: false,
    is_internet_blocked: false,
    is_snapshot_allowed: true,
    kind: 'vm',
    name: 'web-1',
    rescue_mode: false,
    status: 'ready',
    ...overrides
  };
  return item;
}

export function group(
  overrides: Partial<TirAutoscaleGroupApiItem> = {}
): TirAutoscaleGroupApiItem {
  return {
    backup_snapshot_id: 9001,
    id: 501,
    name: 'web-pool',
    status: 'Running',
    ...overrides
  } as TirAutoscaleGroupApiItem;
}

export const SCHEDULE = {
  policy: { enabled: true, id: 5 },
  snapshot_enabled: false,
  snapshot_last_run_at: null,
  snapshot_next_run_at: null,
  snapshot_retention_count: 7,
  snapshot_schedule_cron: '0 */6 * * *'
};

type Fake<T> = { [K in keyof T]: ReturnType<typeof vi.fn> & T[K] };

export type FakeSnapshotClient = Fake<TirVmSnapshotClient>;

export interface HarnessOptions {
  client?: Partial<Record<keyof TirVmSnapshotClient, unknown>>;
  confirm?: boolean;
  groups?: () => Promise<TirAutoscaleGroupApiItem[]>;
  interactive?: boolean;
  // What is typed at a type-the-name question.
  typed?: string;
  vm?: () => Promise<TirNotebookApiItem>;
}

export interface Harness {
  client: FakeSnapshotClient;
  confirm: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  getNotebook: ReturnType<typeof vi.fn>;
  listGroups: ReturnType<typeof vi.fn>;
  run(args: string[], runOptions?: { json?: boolean }): Promise<unknown>;
  stderr: MemoryWriter;
  stdout: MemoryWriter;
}

export async function createHarness(
  options: HarnessOptions = {}
): Promise<Harness> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-vm-snapshot-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
  });
  const client = {
    createSnapshot: vi.fn(() => Promise.resolve(pending())),
    deleteSnapshot: vi.fn(() => Promise.resolve('Snapshot deleted')),
    getSchedule: vi.fn(() => Promise.resolve(SCHEDULE)),
    listProjectSnapshots: vi.fn(() => Promise.resolve([snapshot()])),
    listRestores: vi.fn(() => Promise.resolve([])),
    listVmSnapshots: vi.fn(() => Promise.resolve([snapshot()])),
    renameSnapshot: vi.fn((_vm: number, _id: number, name: string) =>
      Promise.resolve(snapshot({ launched_vms: null, name }))
    ),
    restoreSnapshot: vi.fn(() =>
      Promise.resolve({ id: 9001, restore_id: 7001 })
    ),
    updateSchedule: vi.fn((_vm: number, body: Record<string, unknown>) =>
      Promise.resolve({ ...SCHEDULE, ...body })
    ),
    ...options.client
  } as unknown as FakeSnapshotClient;
  const getNotebook = vi.fn(options.vm ?? (() => Promise.resolve(vm())));
  const listGroups = vi.fn(
    options.groups ?? (() => Promise.resolve([] as TirAutoscaleGroupApiItem[]))
  );
  const confirm = vi.fn(() => Promise.resolve(options.confirm ?? true));
  const prompt = vi.fn(() => Promise.resolve(options.typed ?? ''));
  const stderr = new MemoryWriter();
  const stdout = new MemoryWriter();
  const runtime: CliRuntime & { pollIntervalMs: number } = {
    ...createTestRuntime({
      confirm,
      createTirAutoscaleGroupClient: () =>
        ({ listGroups }) as unknown as TirAutoscaleGroupClient,
      createTirNotebookClient: () =>
        ({ getNotebook }) as unknown as TirNotebookClient,
      createTirVmSnapshotClient: () => client,
      isInteractive: options.interactive ?? false,
      prompt,
      stderr,
      stdout,
      store
    }),
    pollIntervalMs: 1
  };

  return {
    client,
    confirm,
    getNotebook,
    listGroups,
    prompt,
    stderr,
    stdout,
    run: async (args, runOptions = {}) => {
      stdout.buffer = '';
      await createProgram(runtime).parseAsync([
        'node',
        'e2ectl',
        ...(runOptions.json === false ? [] : ['--json']),
        'tir',
        'vm',
        'snapshot',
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
  errors: unknown,
  options: { code?: string; exitCode?: 1 | 2 | 5 } = {}
): AppError {
  const text = typeof errors === 'string' ? errors : JSON.stringify(errors);
  return new AppError(`TIR API request failed: ${text}`, {
    apiErrors: errors,
    code: options.code ?? 'API_REQUEST_FAILED',
    details: [`HTTP status: ${status}`, `Errors: ${text}`],
    exitCode: options.exitCode ?? 1,
    httpStatus: status
  });
}
