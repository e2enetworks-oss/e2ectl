import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  assertPfsLocation,
  TirPfsApiClient,
  type TirPfsApiItem
} from '../../../../src/tir/pfs/index.js';
import { TirPfsService } from '../../../../src/tir/pfs/service.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const PFS: TirPfsApiItem & { created_by: number } = {
  created_at: '2026-11-02T10:00:00Z',
  created_by: 4242,
  disk_size: 2000,
  id: 14,
  location: 'Delhi',
  name: 'scratch',
  set_up_progress: 100,
  status: 'OK'
};

function pfsMocks(rows: TirPfsApiItem[][] = [[PFS]]) {
  const listPfs = vi.fn((): Promise<TirPfsApiItem[]> => Promise.resolve([PFS]));
  for (const row of rows) {
    listPfs.mockResolvedValueOnce(row);
  }
  return {
    createPfs: vi.fn(() =>
      Promise.resolve({ ...PFS, set_up_progress: 0, status: 'Pending' })
    ),
    deletePfs: vi.fn(() => Promise.resolve()),
    listPfs,
    updatePfs: vi.fn(() => Promise.resolve())
  };
}

function apiError(status: number, errors: unknown): AppError {
  return new AppError('TIR API request failed: Bad Request', {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

async function createStore(location = 'Delhi'): Promise<ConfigStore> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-pfs-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location, project_id: '2' }
  });
  return store;
}

async function run(
  args: string[],
  mocks = pfsMocks(),
  confirmAnswer?: boolean,
  typed = ''
): Promise<string> {
  const stdout = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      confirm: () => Promise.resolve(confirmAnswer ?? false),
      createTirPfsClient: () => mocks,
      isInteractive: confirmAnswer !== undefined,
      prompt: () => Promise.resolve(typed),
      stdout,
      store: await createStore()
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return stdout.buffer;
}

async function createService(mocks: ReturnType<typeof pfsMocks>) {
  const progress: string[] = [];
  const service = new TirPfsService({
    confirm: () => Promise.resolve(true),
    createTirPfsClient: () => mocks,
    isInteractive: false,
    pollIntervalMs: 1,
    progress: (line) => progress.push(line),
    prompt: () => Promise.resolve(''),
    store: await createStore()
  });
  return { progress, service };
}

describe('tir pfs', () => {
  it('lists PFS with normalized status and never the creator', async () => {
    const output = await run(['--json', 'tir', 'pfs', 'list']);

    expect(JSON.parse(output)).toEqual({
      action: 'list',
      items: [
        {
          created_at: '2026-11-02T10:00:00Z',
          id: 14,
          location: 'Delhi',
          name: 'scratch',
          progress: 100,
          size_gb: 2000,
          status: 'ok'
        }
      ]
    });
    expect(output).not.toContain('4242');
  });

  it('gets one PFS from the list, or says it is not there', async () => {
    expect(await run(['tir', 'pfs', 'get', '14'])).toContain('scratch');
    await expect(run(['tir', 'pfs', 'get', '15'])).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'PFS 15 was not found.'
    });
  });

  it.each([
    ['list'],
    ['get', '14'],
    ['create', '--name', 'scratch', '--size', '2000'],
    ['update', '14', '--size', '3000'],
    ['delete', '14', '--force']
  ])('refuses tir pfs %s outside Delhi', async (...args) => {
    const createTirPfsClient = vi.fn(() => pfsMocks());

    await expect(
      createProgram(
        createTestRuntime({
          createTirPfsClient,
          store: await createStore('Chennai')
        })
      ).parseAsync(['node', 'e2ectl', 'tir', 'pfs', ...args])
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: 'PFS is offered in Delhi only. Use --location Delhi.'
    });
    expect(createTirPfsClient).not.toHaveBeenCalled();
  });

  it('accepts Delhi in any case', () => {
    expect(() => {
      assertPfsLocation('delhi');
    }).not.toThrow();
    expect(() => {
      assertPfsLocation(undefined);
    }).toThrow('Delhi only');
  });

  it.each([
    ['Scratch', '2000'],
    ['a'.repeat(51), '2000'],
    ['scratch', '999']
  ])('refuses --name %s --size %s locally', async (name, size) => {
    const mocks = pfsMocks();

    await expect(
      run(['tir', 'pfs', 'create', '--name', name, '--size', size], mocks)
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(mocks.createPfs).not.toHaveBeenCalled();
  });

  it('creates without waiting', async () => {
    const mocks = pfsMocks();
    const output = await run(
      ['--json', 'tir', 'pfs', 'create', '--name', 'scratch', '--size', '2000'],
      mocks
    );

    expect(mocks.createPfs).toHaveBeenCalledWith({
      disk_size: 2000,
      name: 'scratch'
    });
    expect(JSON.parse(output)).toMatchObject({
      action: 'create',
      items: [{ id: 14, status: 'pending' }],
      waited: false
    });
  });

  it('waits through pending and initializing until ok', async () => {
    const mocks = pfsMocks([
      [{ ...PFS, set_up_progress: 20, status: 'Pending' }],
      [{ ...PFS, set_up_progress: 60, status: 'initializing' }],
      [PFS]
    ]);
    const { progress, service } = await createService(mocks);

    const result = await service.create({
      name: 'scratch',
      size: '2000',
      wait: true,
      waitTimeout: '1m'
    });

    expect(result).toMatchObject({ items: [{ status: 'ok' }], waited: true });
    expect(progress).toEqual([
      'PFS 14: pending (20%)\n',
      'PFS 14: initializing (60%)\n',
      'PFS 14: ok (100%)\n'
    ]);
  });

  it('fails fast when the PFS ends in error', async () => {
    const mocks = pfsMocks([[{ ...PFS, status: 'error' }]]);
    const { service } = await createService(mocks);

    await expect(
      service.create({
        name: 'scratch',
        size: '2000',
        wait: true,
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({ code: 'TIR_PFS_FAILED', exitCode: 1 });
  });

  it('times out with the still-billed message', async () => {
    const mocks = pfsMocks([]);
    mocks.listPfs.mockResolvedValue([{ ...PFS, status: 'initializing' }]);
    const { service } = await createService(mocks);

    await expect(
      service.create({
        name: 'scratch',
        size: '2000',
        wait: true,
        waitTimeout: '1s'
      })
    ).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      message: 'PFS 14 still exists and is billed.'
    });
  });

  describe('after the write went through', () => {
    const networkError = () =>
      new AppError('network down', {
        code: 'API_NETWORK_ERROR',
        exitCode: 5
      });
    const createWithWait = (service: TirPfsService) =>
      service.create({
        name: 'scratch',
        size: '2000',
        wait: true,
        waitTimeout: '1m'
      });

    it('exits 1 with the id when the wait reads keep failing', async () => {
      const mocks = pfsMocks([]);
      mocks.listPfs.mockRejectedValue(networkError());
      const { service } = await createService(mocks);

      await expect(createWithWait(service)).rejects.toMatchObject({
        code: 'WAIT_CHECK_FAILED',
        doneIds: [14],
        exitCode: 1
      });
      expect(mocks.listPfs).toHaveBeenCalledTimes(4);
    });

    it('puts the id on a timeout and on a failed PFS', async () => {
      const timedOut = pfsMocks([]);
      timedOut.listPfs.mockResolvedValue([{ ...PFS, status: 'initializing' }]);
      await expect(
        (await createService(timedOut)).service.create({
          name: 'scratch',
          size: '2000',
          wait: true,
          waitTimeout: '1s'
        })
      ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT', doneIds: [14] });

      const failed = pfsMocks([[{ ...PFS, status: 'error' }]]);
      await expect(
        createWithWait((await createService(failed)).service)
      ).rejects.toMatchObject({
        code: 'TIR_PFS_FAILED',
        doneIds: [14],
        exitCode: 1
      });
    });

    it('exits 1 with the id when the re-read after a resize fails', async () => {
      // The first read decides the resize; the second follows the PUT.
      const mocks = pfsMocks([[PFS]]);
      mocks.listPfs.mockRejectedValueOnce(networkError());
      const { service } = await createService(mocks);

      await expect(
        service.update('14', { size: '3000', waitTimeout: '1m' })
      ).rejects.toMatchObject({
        code: 'API_NETWORK_ERROR',
        doneIds: [14],
        exitCode: 1,
        message: 'network down'
      });
      expect(mocks.updatePfs).toHaveBeenCalledWith(14, 3000);
    });
  });

  it('says a resize did not apply when the size is unchanged after ok', async () => {
    const mocks = pfsMocks([[PFS], [{ ...PFS, status: 'upgrading' }], [PFS]]);
    const { service } = await createService(mocks);

    await expect(
      service.update('14', { size: '3000', wait: true, waitTimeout: '1m' })
    ).rejects.toMatchObject({
      code: 'TIR_PFS_RESIZE_NOT_APPLIED',
      exitCode: 1,
      message: 'The resize did not apply; size is still 2000 GB.'
    });
    expect(mocks.updatePfs).toHaveBeenCalledWith(14, 3000);
  });

  it('waits for a resize that applied', async () => {
    const mocks = pfsMocks([
      [PFS],
      [{ ...PFS, status: 'upgrading' }],
      [{ ...PFS, disk_size: 3000 }]
    ]);
    const { service } = await createService(mocks);

    await expect(
      service.update('14', { size: '3000', wait: true, waitTimeout: '1m' })
    ).resolves.toMatchObject({
      changed: true,
      item: { size_gb: 3000 },
      waited: true
    });
  });

  it('does not resize to the same size, a smaller one or a PFS that is not ok', async () => {
    const mocks = pfsMocks([[PFS], [PFS], [{ ...PFS, status: 'upgrading' }]]);

    expect(
      JSON.parse(
        await run(
          ['--json', 'tir', 'pfs', 'update', '14', '--size', '2000'],
          mocks
        )
      )
    ).toMatchObject({ changed: false, waited: false });
    await expect(
      run(['tir', 'pfs', 'update', '14', '--size', '1500'], mocks)
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      run(['tir', 'pfs', 'update', '14', '--size', '3000'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_PFS_NOT_READY' });
    expect(mocks.updatePfs).not.toHaveBeenCalled();
  });

  it.each([
    [
      apiError(
        404,
        'delete cannot be performed on PFS. The following services are using PFS : [ node: (nb-1) ]'
      ),
      'TIR_PFS_IN_USE',
      'PFS 14 is mounted on: [ node: (nb-1) ].'
    ],
    [
      apiError(404, {}),
      'TIR_PFS_SERVICE_FAILED',
      'The PFS service could not complete the request.'
    ],
    [apiError(404, 'pfs not found'), 'TIR_NOT_FOUND', 'PFS 14 was not found.'],
    [
      apiError(400, 'cannot delete pfs in pending state.'),
      'TIR_PFS_PENDING',
      'PFS 14 is still being created; wait, then delete.'
    ]
  ])('maps a refused delete to %#', async (error, code, message) => {
    const mocks = pfsMocks();
    mocks.deletePfs.mockRejectedValueOnce(error);

    await expect(
      run(['tir', 'pfs', 'delete', '14', '--force'], mocks)
    ).rejects.toMatchObject({ code, exitCode: 1, message });
  });

  it('maps a taken name on create', async () => {
    const mocks = pfsMocks();
    mocks.createPfs.mockRejectedValueOnce(
      apiError(400, { name: ['pfs name already exists in the project'] })
    );

    await expect(
      run(
        ['tir', 'pfs', 'create', '--name', 'scratch', '--size', '2000'],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_PFS_NAME_TAKEN' });
  });

  it('keeps a create with an unknown result uncertain, whatever its text', async () => {
    const mocks = pfsMocks();
    mocks.createPfs.mockRejectedValueOnce(
      new AppError('failed', {
        apiErrors: { name: ['pfs name already exists in the project'] },
        code: 'TIR_WRITE_UNCERTAIN',
        httpStatus: 500
      })
    );
    await expect(
      run(
        ['tir', 'pfs', 'create', '--name', 'scratch', '--size', '2000'],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('cancels a delete when a wrong name is typed', async () => {
    const mocks = pfsMocks();

    expect(
      await run(['tir', 'pfs', 'delete', '14'], mocks, false, 'scratc')
    ).toBe('Deletion cancelled.\n');
    expect(mocks.deletePfs).not.toHaveBeenCalled();
  });

  it('deletes once the PFS name is typed', async () => {
    const mocks = pfsMocks();

    await run(['tir', 'pfs', 'delete', '14'], mocks, false, 'scratch');
    expect(mocks.deletePfs).toHaveBeenCalledWith(14);
  });
});

describe('TirPfsApiClient', () => {
  it('never sends a location or a name on resize', async () => {
    const { calls, transport } = createStubTransport(PFS);
    const client = new TirPfsApiClient(transport);

    await client.createPfs({ disk_size: 2000, name: 'scratch' });
    await client.updatePfs(14, 3000);

    expect(calls).toEqual([
      {
        method: 'POST',
        options: { body: { disk_size: 2000, name: 'scratch' } },
        path: '/pfs/'
      },
      {
        method: 'REQUEST',
        options: { body: { disk_size: 3000 }, method: 'PUT', path: '/pfs/14/' }
      }
    ]);
  });
});
