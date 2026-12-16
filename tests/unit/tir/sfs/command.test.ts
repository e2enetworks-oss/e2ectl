import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  TirSfsApiClient,
  type TirSfsApiItem
} from '../../../../src/tir/sfs/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const SFS: TirSfsApiItem & { created_by: number; sfs_ip: string } = {
  created_at: '2026-11-02T10:00:00Z',
  created_by: 4242,
  disk_size: '1 TB',
  id: 9,
  location: 'Delhi',
  name: 'shared',
  sfs_ip: '10.0.0.9',
  size_in_gb: '1500 GB'
};

function sfsMocks() {
  return {
    createSfs: vi.fn(() => Promise.resolve(SFS)),
    deleteSfs: vi.fn(() => Promise.resolve()),
    getSfs: vi.fn(() => Promise.resolve(SFS)),
    listSfs: vi.fn(() => Promise.resolve([SFS])),
    updateSfs: vi.fn(() => Promise.resolve({ ...SFS, size_in_gb: '2000 GB' }))
  };
}

function apiError(status: number, errors: string): AppError {
  return new AppError(`TIR API request failed: ${errors}`, {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

async function run(
  args: string[],
  mocks = sfsMocks(),
  confirmAnswer?: boolean,
  typed = ''
): Promise<{ stderr: string; stdout: string }> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-sfs-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      confirm: () => Promise.resolve(confirmAnswer ?? false),
      createTirSfsClient: () => mocks,
      isInteractive: confirmAnswer !== undefined,
      prompt: () => Promise.resolve(typed),
      stderr,
      stdout,
      store
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

describe('tir sfs', () => {
  it('lists SFS with the exact size and never the creator', async () => {
    const { stdout } = await run(['--json', 'tir', 'sfs', 'list']);

    expect(JSON.parse(stdout)).toEqual({
      action: 'list',
      items: [
        {
          created_at: '2026-11-02T10:00:00Z',
          id: 9,
          location: 'Delhi',
          name: 'shared',
          size_gb: 1500
        }
      ]
    });
    expect(stdout).not.toContain('4242');
  });

  it('shows a table and says so when there is none', async () => {
    expect((await run(['tir', 'sfs', 'get', '9'])).stdout).toContain('1500');

    const mocks = sfsMocks();
    mocks.listSfs.mockResolvedValueOnce([]);
    expect((await run(['tir', 'sfs', 'list'], mocks)).stdout).toBe(
      'No SFS found.\n'
    );
  });

  it('creates an SFS from a name and size', async () => {
    const mocks = sfsMocks();
    const { stdout } = await run(
      ['--json', 'tir', 'sfs', 'create', '--name', 'shared', '--size', '500'],
      mocks
    );

    expect(mocks.createSfs).toHaveBeenCalledWith({
      disk_size: 500,
      name: 'shared'
    });
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'create',
      items: [{ id: 9 }],
      waited: false
    });
  });

  it.each([
    ['a'.repeat(31), '500'],
    ['Shared', '500'],
    ['9lives', '500'],
    ['shared-', '500'],
    ['shared', '249'],
    ['shared', '1.5']
  ])('refuses --name %s --size %s before calling E2E', async (name, size) => {
    const mocks = sfsMocks();

    await expect(
      run(['tir', 'sfs', 'create', '--name', name, '--size', size], mocks)
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(mocks.createSfs).not.toHaveBeenCalled();
  });

  it('names the SFS that already exists instead of the API model name', async () => {
    const mocks = sfsMocks();
    mocks.createSfs.mockRejectedValueOnce(
      new AppError('TIR API request failed: name: x', {
        apiErrors: { name: ['SfsDetail with the same name already exists.'] },
        code: 'API_REQUEST_FAILED',
        httpStatus: 412
      })
    );

    await expect(
      run(['tir', 'sfs', 'create', '--name', 'shared', '--size', '500'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_SFS_NAME_TAKEN',
      message: 'An SFS named "shared" already exists in this project.'
    });
  });

  it('keeps a create with an unknown result uncertain, whatever its text', async () => {
    const mocks = sfsMocks();
    mocks.createSfs.mockRejectedValueOnce(
      new AppError('failed', {
        apiErrors: { name: ['SfsDetail with the same name already exists.'] },
        code: 'TIR_WRITE_UNCERTAIN',
        httpStatus: 500
      })
    );
    await expect(
      run(['tir', 'sfs', 'create', '--name', 'shared', '--size', '500'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('does not call E2E when the size is unchanged', async () => {
    const mocks = sfsMocks();
    const { stderr, stdout } = await run(
      ['--json', 'tir', 'sfs', 'update', '9', '--size', '1500'],
      mocks
    );

    expect(mocks.updateSfs).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toMatchObject({ changed: false, sfs_id: 9 });
    expect(stderr).toContain('already 1500 GB');
  });

  it('refuses to shrink an SFS', async () => {
    const mocks = sfsMocks();

    await expect(
      run(['tir', 'sfs', 'update', '9', '--size', '1000'], mocks)
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: '--size must be larger than 1500 GB.'
    });
    expect(mocks.updateSfs).not.toHaveBeenCalled();
  });

  it('grows an SFS and returns the new item', async () => {
    const mocks = sfsMocks();
    const { stdout } = await run(
      ['--json', 'tir', 'sfs', 'update', '9', '--size', '2000'],
      mocks
    );

    expect(mocks.updateSfs).toHaveBeenCalledWith(9, 2000);
    expect(JSON.parse(stdout)).toEqual({
      action: 'update',
      changed: true,
      item: expect.objectContaining({ size_gb: 2000 }) as unknown,
      sfs_id: 9,
      waited: false
    });
  });

  it('reports a failed resize as an uncertain write', async () => {
    const mocks = sfsMocks();
    mocks.updateSfs.mockRejectedValueOnce(apiError(412, 'SFS updation failed'));

    await expect(
      run(['tir', 'sfs', 'update', '9', '--size', '2000'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
  });

  it('reads an in-use 404 as in use, not as not found', async () => {
    const mocks = sfsMocks();
    mocks.deleteSfs.mockRejectedValueOnce(
      apiError(
        404,
        'delete cannot be performed on SFS. The following services are using SFS : [ instance: (nb-1, nb-2) ]'
      )
    );

    await expect(
      run(['tir', 'sfs', 'delete', '9', '--force'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_SFS_IN_USE',
      exitCode: 1,
      message: 'SFS 9 is mounted on: [ instance: (nb-1, nb-2) ].'
    });
  });

  it('says when an SFS does not exist', async () => {
    const mocks = sfsMocks();
    mocks.getSfs.mockRejectedValueOnce(apiError(404, 'SFS does not exist'));

    await expect(run(['tir', 'sfs', 'get', '9'], mocks)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'SFS 9 was not found.'
    });
  });

  it('cancels on a wrong typed name, and needs --force without a terminal', async () => {
    const mocks = sfsMocks();

    expect(
      (await run(['tir', 'sfs', 'delete', '9'], mocks, false, 'share')).stdout
    ).toBe('Deletion cancelled.\n');
    await expect(
      run(['tir', 'sfs', 'delete', '9'], mocks)
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(mocks.deleteSfs).not.toHaveBeenCalled();

    const { stdout } = await run(
      ['--json', 'tir', 'sfs', 'delete', '9', '--force'],
      mocks
    );
    expect(JSON.parse(stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      sfs_id: 9,
      waited: false
    });
  });

  it('deletes once the SFS name is typed', async () => {
    const mocks = sfsMocks();

    await run(['tir', 'sfs', 'delete', '9'], mocks, false, 'shared');
    expect(mocks.deleteSfs).toHaveBeenCalledWith(9);
  });

  it('stops on a missing project before asking to delete', async () => {
    const store = new ConfigStore({
      configPath: createTestConfigPath('tir-sfs-no-project-test')
    });
    await store.upsertProfile('default', {
      api_key: 'key',
      auth_token: 'token',
      tir: { account_id: '1', location: 'Delhi' }
    });
    const prompt = vi.fn(() => Promise.resolve('shared'));
    const mocks = sfsMocks();

    await expect(
      createProgram(
        createTestRuntime({
          createTirSfsClient: () => mocks,
          isInteractive: true,
          prompt,
          store
        })
      ).parseAsync(['node', 'e2ectl', 'tir', 'sfs', 'delete', '9'])
    ).rejects.toMatchObject({ exitCode: 4 });
    expect(prompt).not.toHaveBeenCalled();
    expect(mocks.deleteSfs).not.toHaveBeenCalled();
  });

  it.each(['0', 'x', '-1'])('refuses the SFS id %s', async (id) => {
    await expect(run(['tir', 'sfs', 'get', id])).rejects.toMatchObject({
      exitCode: 2
    });
  });
});

describe('TirSfsApiClient', () => {
  it('sends the size as disk_size and the id in the path', async () => {
    const { calls, transport } = createStubTransport(SFS);
    const client = new TirSfsApiClient(transport);

    await client.createSfs({ disk_size: 500, name: 'shared' });
    await client.updateSfs(9, 2000);
    await client.deleteSfs(9);

    expect(calls).toEqual([
      {
        method: 'POST',
        options: { body: { disk_size: 500, name: 'shared' } },
        path: '/distributed_jobs/sfs/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { disk_size: 2000 },
          method: 'PUT',
          path: '/distributed_jobs/sfs/9/'
        }
      },
      { method: 'DELETE', options: undefined, path: '/distributed_jobs/sfs/9/' }
    ]);
  });
});
