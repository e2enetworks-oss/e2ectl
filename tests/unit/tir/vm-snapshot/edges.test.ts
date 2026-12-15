import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type { TirAutoscaleGroupClient } from '../../../../src/tir/autoscale-group/index.js';
import type { TirNotebookClient } from '../../../../src/tir/notebook/index.js';
import type { TirVmSnapshotClient } from '../../../../src/tir/vm-snapshot/index.js';
import { explainError } from '../../../../src/tir/vm-snapshot/checks.js';
import { TirVmSnapshotService } from '../../../../src/tir/vm-snapshot/service.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createHarness, failureOf, snapshot, vm } from './harness.js';

const RESTORE = {
  error: '',
  finished_at: null,
  id: 7001,
  mode: 'in_place',
  progress: null,
  snapshot: 9001,
  started_at: '2026-12-08T10:00:00Z',
  status: 'restoring',
  vm_id: 4102
};

function failure(status: number, text: string): AppError {
  return new AppError(`TIR API request failed: ${text}`, {
    apiErrors: text,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

describe('tir vm snapshot create edges', () => {
  it('says the stock text when a failed snapshot gives no reason', async () => {
    const harness = await createHarness({
      client: {
        listVmSnapshots: () =>
          Promise.resolve([
            snapshot({ progress: null, ready: false, status: 'failed' })
          ])
      }
    });
    const error = await failureOf(harness.run(['create', '4102', '--wait']));
    expect(error.code).toBe('TIR_VM_SNAPSHOT_FAILED');
    expect(error.message).toBe(
      'Snapshot 9001 failed: The snapshot failed. Delete it and take it again.'
    );
  });

  it('treats a snapshot with no status as holding its name', async () => {
    const { status: _status, ...noStatus } = snapshot();
    const harness = await createHarness({
      client: {
        listVmSnapshots: () => Promise.resolve([noStatus])
      }
    });
    const error = await failureOf(
      harness.run(['create', '4102', '--name', 'pre-upgrade'])
    );
    expect(error.code).toBe('TIR_VM_SNAPSHOT_NAME_TAKEN');
    expect(harness.client.createSnapshot).not.toHaveBeenCalled();
  });
});

describe('tir vm snapshot restore edges', () => {
  it('does not count a listed restore with no status as running', async () => {
    const harness = await createHarness({
      client: {
        listRestores: vi.fn(() =>
          Promise.resolve([{ ...RESTORE, id: 6000, status: undefined }])
        )
      }
    });
    await harness.run(['restore', '9001', '--force']);
    expect(harness.client.restoreSnapshot).toHaveBeenCalledWith(4102, 9001);
  });

  it('shows the status when a restore has no progress, and the stock failure text', async () => {
    const reads = [[], [{ ...RESTORE, status: 'failed' }]];
    const harness = await createHarness({
      client: {
        listRestores: vi.fn(() => Promise.resolve(reads.shift() ?? []))
      }
    });
    const error = await failureOf(
      harness.run(['restore', '9001', '--force', '--wait'])
    );
    expect(error.code).toBe('TIR_VM_SNAPSHOT_RESTORE_FAILED');
    expect(error.message).toBe(
      'Restoring VM 4102 from snapshot 9001 failed: The restore failed.'
    );
    expect(harness.stderr.buffer).toBe('Restore 7001: failed\n');
  });
});

describe('tir vm snapshot test poll interval', () => {
  afterEach(() => {
    delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
  });

  async function serviceReading(
    reads: unknown[][]
  ): Promise<TirVmSnapshotService> {
    const store = new ConfigStore({
      configPath: createTestConfigPath('tir-vm-snapshot-poll')
    });
    await store.upsertProfile('default', {
      api_key: 'key',
      auth_token: 'token',
      tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
    });
    const client = {
      listProjectSnapshots: vi.fn(() => Promise.resolve([snapshot()])),
      listRestores: vi.fn(() => Promise.resolve(reads.shift() ?? [])),
      listVmSnapshots: vi.fn(() => Promise.resolve([snapshot()])),
      restoreSnapshot: vi.fn(() =>
        Promise.resolve({ id: 9001, restore_id: 7001 })
      )
    } as unknown as TirVmSnapshotClient;
    return new TirVmSnapshotService(
      createTestRuntime({
        createTirAutoscaleGroupClient: () =>
          ({
            listGroups: vi.fn(() => Promise.resolve([]))
          }) as unknown as TirAutoscaleGroupClient,
        createTirNotebookClient: () =>
          ({
            getNotebook: vi.fn(() => Promise.resolve(vm()))
          }) as unknown as TirNotebookClient,
        createTirVmSnapshotClient: () => client,
        stderr: new MemoryWriter(),
        store
      })
    );
  }

  it('polls no faster than one second from the environment', async () => {
    process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = '1';
    const service = await serviceReading([
      [],
      [RESTORE],
      [{ ...RESTORE, status: 'restored' }]
    ]);
    const started = Date.now();
    const result = await service.restore('9001', {
      force: true,
      wait: true,
      waitTimeout: '1m'
    });
    expect(result).toMatchObject({
      item: { status: 'restored' },
      waited: true
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  });

  it('ignores a value that is not a positive whole number', async () => {
    process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = '-5';
    const service = await serviceReading([
      [],
      [{ ...RESTORE, status: 'restored' }]
    ]);
    await expect(
      service.restore('9001', { force: true, wait: true, waitTimeout: '1m' })
    ).resolves.toMatchObject({ waited: true });
  });
});

describe('tir vm snapshot error wording without context', () => {
  it('names neither the snapshot nor the VM when they are not known', () => {
    expect(explainError(failure(404, 'Snapshot not found'))).toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'The snapshot was not found in this project.'
    });
    expect(explainError(failure(404, 'Compute not found'))).toMatchObject({
      message: 'VM <vmId> was not found in this project.'
    });
  });

  it('hides an internal field name in a refused value', () => {
    expect(
      explainError(failure(400, 'snapshot_name must be at most 64 characters'))
    ).toMatchObject({
      code: 'USAGE',
      message: 'The API refused a value.'
    });
  });

  it('hides an internal name in a failure no rule knows', () => {
    expect(
      explainError(failure(409, 'VMSnapshot readyToUse=false'))
    ).toMatchObject({
      code: 'API_REQUEST_FAILED',
      details: [],
      message: 'TIR refused the request.'
    });
    expect(
      explainError(failure(500, 'VMSnapshot readyToUse=false'))
    ).toMatchObject({ message: 'TIR could not finish the request.' });
    const plain = failure(409, 'Please try again later.');
    expect(explainError(plain)).toBe(plain);
  });

  it('prints help when the group is run without a command', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      const harness = await createHarness();
      await harness.run([], { json: false });
      expect(write).toHaveBeenCalledWith(
        expect.stringContaining('Usage: e2ectl tir vm snapshot')
      );
    } finally {
      write.mockRestore();
    }
  });
});
