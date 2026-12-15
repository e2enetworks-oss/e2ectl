import { AppError } from '../../../../src/core/errors.js';
import type {
  ApiRequestOptions,
  ApiTransport
} from '../../../../src/http/index.js';
import { TirVmSnapshotApiClient } from '../../../../src/tir/vm-snapshot/index.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';
import { apiError } from './harness.js';

describe('TirVmSnapshotApiClient', () => {
  it('reads the lists, restores and schedule with GET and the local tier', async () => {
    const { calls, transport } = createStubTransport([]);
    const client = new TirVmSnapshotApiClient(transport);

    await client.listProjectSnapshots();
    await client.listVmSnapshots(4102);
    await client.listRestores(4102);
    await client.getSchedule(4102);

    expect(calls.map((call) => [call.method, call.path, call.options])).toEqual(
      [
        ['GET', '/notebooks/vm/snapshots/', { query: { tier: 'local' } }],
        ['GET', '/notebooks/4102/snapshots/', { query: { tier: 'local' } }],
        ['GET', '/notebooks/4102/snapshots/restores/', { query: {} }],
        ['GET', '/notebooks/4102/snapshots/schedule/', { query: {} }]
      ]
    );
  });

  it('writes to the right paths with the right bodies', async () => {
    const { calls, transport } = createStubTransport({ id: 9001 });
    const client = new TirVmSnapshotApiClient(transport);

    await client.createSnapshot(4102, { snapshot_name: 'pre-upgrade' });
    await client.renameSnapshot(4102, 9001, 'renamed');
    await expect(client.deleteSnapshot(9001)).resolves.toBe('OK');
    await client.restoreSnapshot(4102, 9001);
    await client.updateSchedule(4102, {
      snapshot_enabled: true,
      snapshot_retention_count: 7,
      snapshot_schedule_cron: '0 2 * * *'
    });

    expect(
      calls.map((call) => {
        const options = call.options as ApiRequestOptions;
        return [options.method, options.path, options.body];
      })
    ).toEqual([
      ['POST', '/notebooks/4102/snapshots/', { snapshot_name: 'pre-upgrade' }],
      ['PUT', '/notebooks/4102/snapshots/9001/', { name: 'renamed' }],
      // Project-scoped: no VM id, so it works after the VM is deleted.
      ['DELETE', '/notebooks/vm/snapshots/9001/', undefined],
      ['POST', '/notebooks/4102/snapshots/9001/restore/', {}],
      [
        'PUT',
        '/notebooks/4102/snapshots/',
        {
          snapshot_enabled: true,
          snapshot_retention_count: 7,
          snapshot_schedule_cron: '0 2 * * *'
        }
      ]
    ]);
  });

  it('makes a platform failure retryable on a read and uncertain on a write', async () => {
    const failure = apiError(412, 'Failed to delete snapshot on the platform.');
    const transport = {
      get: () => Promise.reject(failure),
      request: () => Promise.reject(failure)
    } as unknown as ApiTransport;
    const client = new TirVmSnapshotApiClient(transport);

    const read = await client
      .listVmSnapshots(4102)
      .catch((error: unknown) => error);
    expect(read).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });

    const write = await client
      .deleteSnapshot(9001)
      .catch((error: unknown) => error);
    expect(write).toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
  });

  it('keeps a not-found and a role refusal as they are', async () => {
    for (const failure of [
      apiError(404, 'Snapshot not found.'),
      apiError(403, 'Snapshot create failed', { code: 'TIR_FORBIDDEN' })
    ]) {
      const transport = {
        get: () => Promise.reject(failure),
        request: () => Promise.reject(failure)
      } as unknown as ApiTransport;
      const client = new TirVmSnapshotApiClient(transport);
      const error = await client
        .createSnapshot(4102, {})
        .catch((caught: unknown) => caught);
      expect(error).toBe(failure);
      expect((error as AppError).exitCode).toBe(1);
    }
  });
});
