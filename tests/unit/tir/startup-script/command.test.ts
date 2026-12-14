import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  TirStartupScriptApiClient,
  type TirStartupScriptClient
} from '../../../../src/tir/startup-script/index.js';
import { TirStartupScriptService } from '../../../../src/tir/startup-script/service.js';
import type { TirStartupScriptApiItem } from '../../../../src/tir/startup-script/types.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const SETUP: TirStartupScriptApiItem = {
  created_by: { email: 'acme@example.com' },
  id: 9,
  init_script: '#!/bin/bash\npip install -r /mnt/data/requirements.txt\n',
  name: 'setup-env'
} as TirStartupScriptApiItem;

const OTHER: TirStartupScriptApiItem = {
  id: 10,
  init_script: 'echo hi',
  name: 'greet'
};

type FakeClient = {
  [Method in keyof TirStartupScriptClient]: TirStartupScriptClient[Method] &
    ReturnType<typeof vi.fn>;
};

function fakeClient(
  overrides: Partial<TirStartupScriptClient> = {}
): FakeClient {
  return {
    createStartupScript: vi.fn(() => Promise.resolve(SETUP)),
    deleteStartupScript: vi.fn(() => Promise.resolve()),
    listStartupScripts: vi.fn(() => Promise.resolve([SETUP, OTHER])),
    updateStartupScript: vi.fn(() => Promise.resolve(SETUP)),
    ...overrides
  } as never;
}

async function createStore(): Promise<ConfigStore> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-startup-script-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '91011' }
  });
  return store;
}

async function run(
  client: TirStartupScriptClient,
  args: string[],
  runtime: Partial<CliRuntime> = {}
): Promise<string> {
  const stdout = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      createTirStartupScriptClient: () => client,
      stdout,
      store: await createStore(),
      ...runtime
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return stdout.buffer;
}

async function service(client: TirStartupScriptClient, fileText = '') {
  return new TirStartupScriptService({
    confirm: vi.fn(),
    createTirStartupScriptClient: () => client,
    isInteractive: false,
    prompt: vi.fn(),
    readText: () => Promise.resolve(fileText),
    store: await createStore()
  });
}

describe('tir startup-script list and get', () => {
  it('lists ids and names only, never the creator', async () => {
    const output = await run(fakeClient(), [
      '--json',
      'tir',
      'startup-script',
      'list'
    ]);

    expect(JSON.parse(output)).toEqual({
      action: 'list',
      items: [
        { id: 9, name: 'setup-env' },
        { id: 10, name: 'greet' }
      ]
    });
  });

  it('gets one script from the list, with its text', async () => {
    const json = await run(fakeClient(), [
      '--json',
      'tir',
      'startup-script',
      'get',
      '9'
    ]);
    expect(JSON.parse(json)).toEqual({
      action: 'get',
      item: { id: 9, name: 'setup-env', script: SETUP.init_script }
    });
    expect(json).not.toContain('acme@example.com');

    expect(await run(fakeClient(), ['tir', 'startup-script', 'get', '9'])).toBe(
      `setup-env (9)\n\n${SETUP.init_script}`
    );
  });

  it('says a script not in the list was not found in this project', async () => {
    await expect(
      run(fakeClient(), ['tir', 'startup-script', 'get', '11'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'Startup script 11 was not found in project 91011.'
    });
  });
});

describe('tir startup-script create', () => {
  it('sends the name and the script text', async () => {
    const client = fakeClient();
    const output = await run(client, [
      '--json',
      'tir',
      'startup-script',
      'create',
      '--name',
      'setup-env',
      '--script',
      'echo hi'
    ]);

    expect(client.createStartupScript).toHaveBeenCalledWith({
      init_script: 'echo hi',
      name: 'setup-env'
    });
    expect(JSON.parse(output)).toMatchObject({
      action: 'create',
      items: [{ id: 9, name: 'setup-env' }],
      waited: false
    });
  });

  it('reads --file text', async () => {
    const client = fakeClient();
    await (
      await service(client, '#!/bin/bash\necho from-file\n')
    ).create({ file: 'setup.sh', name: 'setup-env' });

    expect(client.createStartupScript).toHaveBeenCalledWith({
      init_script: '#!/bin/bash\necho from-file\n',
      name: 'setup-env'
    });
  });

  it.each([
    [{ file: 'a.sh', name: 'ok', script: 'echo' }],
    [{ name: 'ok' }],
    [{ name: 'ok', script: '   ' }],
    [{ name: '1bad', script: 'echo' }],
    [{ name: 'bad-', script: 'echo' }],
    [{ name: `a${'b'.repeat(50)}`, script: 'echo' }]
  ])('refuses %j before any call', async (options) => {
    const client = fakeClient();

    await expect(
      (await service(client, 'echo')).create(options)
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(client.createStartupScript).not.toHaveBeenCalled();
  });

  it('maps a taken name', async () => {
    const client = fakeClient({
      createStartupScript: vi.fn(() =>
        Promise.reject(
          new AppError('TIR API request failed', {
            apiErrors: {
              name: [
                'Init Script with the same name already exists in the Project.'
              ]
            },
            code: 'API_REQUEST_FAILED',
            httpStatus: 400
          })
        )
      )
    });

    await expect(
      (await service(client)).create({ name: 'greet', script: 'echo' })
    ).rejects.toMatchObject({
      code: 'TIR_STARTUP_SCRIPT_NAME_TAKEN',
      exitCode: 1
    });
  });
});

describe('tir startup-script update', () => {
  it('checks a new name against the list, because a rename is not checked', async () => {
    const client = fakeClient();

    await expect(
      (await service(client)).update('9', { name: 'greet' })
    ).rejects.toMatchObject({ code: 'TIR_STARTUP_SCRIPT_NAME_TAKEN' });
    expect(client.updateStartupScript).not.toHaveBeenCalled();
  });

  it('writes nothing when nothing differs', async () => {
    const client = fakeClient();
    const result = await (
      await service(client)
    ).update('9', { name: 'setup-env', script: SETUP.init_script });

    expect(result).toMatchObject({ changed: false, startup_script_id: 9 });
    expect(client.updateStartupScript).not.toHaveBeenCalled();
  });

  it('sends only what changed and warns that new text runs at the next start', async () => {
    const client = fakeClient();
    const result = await (
      await service(client)
    ).update('9', { name: 'setup-env', script: 'echo new' });

    expect(client.updateStartupScript).toHaveBeenCalledWith(9, {
      init_script: 'echo new'
    });
    expect(result).toMatchObject({
      action: 'update',
      changed: true,
      startup_script_id: 9,
      waited: false,
      warnings: [
        'Containers and VMs that use this script get the new text; it runs at their next start.'
      ]
    });
  });

  it('says a part-way failure may have reached some containers', async () => {
    const reject = (message: string) =>
      fakeClient({
        updateStartupScript: vi.fn(() =>
          Promise.reject(
            new AppError(`TIR API request failed: ${message}`, {
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      });

    let failure: { message?: string } | undefined;
    try {
      await (
        await service(reject('Failed to update init-script'))
      ).update('9', { script: 'echo new' });
    } catch (caught: unknown) {
      failure = caught as { message?: string };
    }
    expect(failure).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1,
      suggestion: 'Run the update again to finish it.'
    });
    expect(failure?.message).toBe(
      'Some containers or VMs may already have the new text, but the update did not finish.'
    );
    await expect(
      (await service(reject('Something else went wrong'))).update('9', {
        script: 'echo new'
      })
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 1 });
  });

  it('needs something to change', async () => {
    await expect(
      (await service(fakeClient())).update('9', {})
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
  });
});

describe('tir startup-script delete', () => {
  it('needs --force without a terminal', async () => {
    const client = fakeClient();

    await expect(
      run(client, ['--json', 'tir', 'startup-script', 'delete', '9'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(client.deleteStartupScript).not.toHaveBeenCalled();
  });

  it('keeps the in-use refusal and says how to detach', async () => {
    const client = fakeClient({
      deleteStartupScript: vi.fn(() =>
        Promise.reject(
          new AppError(
            'TIR API request failed: The init script is currently in use by one or more containers or VMs.',
            { code: 'API_REQUEST_FAILED', httpStatus: 412 }
          )
        )
      )
    });

    await expect(
      run(client, ['tir', 'startup-script', 'delete', '9', '--force'])
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 1,
      suggestion: expect.stringContaining(
        'tir container startup-script detach <containerId> --startup-script-id 9'
      ) as string
    });
  });

  it('deletes with --force', async () => {
    const client = fakeClient();
    const output = await run(client, [
      '--json',
      'tir',
      'startup-script',
      'delete',
      '9',
      '--force'
    ]);

    expect(client.deleteStartupScript).toHaveBeenCalledWith(9);
    expect(JSON.parse(output)).toEqual({
      action: 'delete',
      cancelled: false,
      startup_script_id: 9,
      waited: false
    });
  });

  it('deletes once the script name is typed', async () => {
    const client = fakeClient();
    const prompt = vi.fn(() => Promise.resolve('setup-env'));
    await run(client, ['tir', 'startup-script', 'delete', '9'], {
      isInteractive: true,
      prompt
    });

    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Type the startup script name to confirm (setup-env)'
      )
    );
    expect(client.deleteStartupScript).toHaveBeenCalledWith(9);
  });

  it('cancels when a wrong name is typed', async () => {
    const client = fakeClient();
    const output = await run(client, ['tir', 'startup-script', 'delete', '9'], {
      isInteractive: true,
      prompt: () => Promise.resolve('setup')
    });

    expect(output).toBe('Deletion cancelled.\n');
    expect(client.deleteStartupScript).not.toHaveBeenCalled();
  });
});

describe('TirStartupScriptApiClient', () => {
  it('uses the project script routes', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirStartupScriptApiClient(transport);
    await client.listStartupScripts();
    await client.createStartupScript({ init_script: 'echo', name: 'a' });
    await client.updateStartupScript(9, { name: 'b' });
    await client.deleteStartupScript(9);

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/notebooks/init-script/' },
      {
        method: 'POST',
        options: { body: { init_script: 'echo', name: 'a' } },
        path: '/notebooks/init-script/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { name: 'b' },
          method: 'PUT',
          path: '/notebooks/init-script/9/'
        }
      },
      {
        method: 'DELETE',
        options: undefined,
        path: '/notebooks/init-script/9/'
      }
    ]);
  });
});
