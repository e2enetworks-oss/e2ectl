/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await, @typescript-eslint/unbound-method */
import { createProgram } from '../../../../src/app/program.js';
import { AppError } from '../../../../src/core/errors.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type {
  TirParameterGroupApiItem,
  TirParameterGroupClient,
  TirParameterGroupTemplateParameter
} from '../../../../src/tir/parameter-group/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

function group(
  overrides: Partial<TirParameterGroupApiItem> = {}
): TirParameterGroupApiItem {
  return {
    attached_databases: [],
    description: 'fast settings',
    family: 'postgresql-16',
    id: 88,
    is_attached: false,
    name: 'fast-pg',
    parameters: { max_connections: '200' },
    template_id: 7,
    ...overrides
  };
}

function fakeClient(
  overrides: Partial<TirParameterGroupClient> = {}
): TirParameterGroupClient {
  return {
    createParameterGroup: vi.fn(async () => group()),
    deleteParameterGroup: vi.fn(async () => undefined),
    getParameterGroup: vi.fn(async () => group()),
    getTemplate: vi.fn(async () => ({
      engine: 'postgresql',
      engine_version: '16',
      family: 'postgresql-16',
      id: 7,
      parameters: [
        {
          allowedValues: '1-500',
          dataType: 'integer',
          isModifiable: true,
          parameterName: 'max_connections',
          parameterValue: '100',
          source: 'engine'
        }
      ]
    })),
    listParameterGroups: vi.fn(async () => [group()]),
    listTemplates: vi.fn(async () => [
      {
        engine: 'postgresql',
        engine_version: '16',
        family: 'postgresql-16',
        id: 7
      }
    ]),
    updateParameterGroup: vi.fn(async () =>
      group({ parameters: { max_connections: '300' } })
    ),
    ...overrides
  };
}

interface Fixture {
  client: TirParameterGroupClient;
  confirm: ReturnType<typeof vi.fn>;
  run(args: string[]): Promise<{ stderr: string; stdout: string }>;
}

function fixture(
  client: TirParameterGroupClient,
  // typed: what is typed at a type-the-name question.
  options: { confirm?: boolean; interactive?: boolean; typed?: string } = {}
): Fixture {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-parameter-group-test')
  });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  const confirm = vi.fn(() => Promise.resolve(options.confirm ?? true));
  const program = createProgram(
    createTestRuntime({
      confirm,
      createTirParameterGroupClient: () => client,
      isInteractive: options.interactive ?? false,
      prompt: () => Promise.resolve(options.typed ?? ''),
      stderr,
      stdout,
      store
    })
  );
  return {
    client,
    confirm,
    async run(args) {
      await store.upsertProfile('default', {
        api_key: 'key',
        auth_token: 'token',
        tir: { account_id: '1', location: 'Delhi', project_id: '2' }
      });
      const rootFlags = args.filter(
        (arg) => arg === '--json' || arg === '--no-input'
      );
      const rest = args.filter(
        (arg) => arg !== '--json' && arg !== '--no-input'
      );
      await program.parseAsync([
        'node',
        'e2ectl',
        ...rootFlags,
        'tir',
        'parameter-group',
        ...rest
      ]);
      return { stderr: stderr.buffer, stdout: stdout.buffer };
    }
  };
}

describe('tir parameter-group commands', () => {
  it('lists groups as JSON with the normalised fields', async () => {
    const { run } = fixture(fakeClient());
    const { stdout } = await run(['--json', 'list']);
    expect(JSON.parse(stdout)).toEqual({
      action: 'list',
      items: [
        {
          attached_databases: [],
          description: 'fast settings',
          engine: 'postgresql',
          engine_version: '16',
          family: 'postgresql-16',
          id: 88,
          is_attached: false,
          name: 'fast-pg',
          parameters: { max_connections: '200' },
          template_id: 7
        }
      ]
    });
  });

  it('prints a helpful message when there are no groups', async () => {
    const { run } = fixture(
      fakeClient({ listParameterGroups: vi.fn(async () => []) })
    );
    const { stdout } = await run(['list']);
    expect(stdout).toContain(
      'No parameter groups of yours in this project and location.'
    );
  });

  it('gets one group and shows its overrides', async () => {
    const { run } = fixture(fakeClient());
    const { stdout } = await run(['get', '88']);
    expect(stdout).toContain('Name: fast-pg');
    expect(stdout).toContain('max_connections');
  });

  it('refuses an invalid name before calling the API', async () => {
    const client = fakeClient();
    const { run } = fixture(client);
    await expect(
      run(['create', '--name', 'Bad Name', '--template-id', '7'])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(client.createParameterGroup).not.toHaveBeenCalled();
  });

  it('creates a group with validated overrides', async () => {
    const client = fakeClient();
    const { run } = fixture(client);
    const { stdout } = await run([
      '--json',
      'create',
      '--name',
      'fast-pg',
      '--template-id',
      '7',
      '--parameter',
      'max_connections=200'
    ]);
    expect(JSON.parse(stdout).items[0].id).toBe(88);
    expect(client.createParameterGroup).toHaveBeenCalledWith({
      description: '',
      name: 'fast-pg',
      parameters: { max_connections: '200' },
      template_id: 7
    });
  });

  it('rejects a parameter outside its template range', async () => {
    const { run } = fixture(fakeClient());
    await expect(
      run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        'max_connections=9000'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('merges --parameter and --unset-parameter into the current overrides', async () => {
    const client = fakeClient({
      getParameterGroup: vi.fn(async () =>
        group({ parameters: { max_connections: '200', shared_buffers: '2GB' } })
      )
    });
    const { run } = fixture(client);
    await run([
      '--json',
      'update',
      '88',
      '--parameter',
      'max_connections=300',
      '--unset-parameter',
      'shared_buffers'
    ]);
    expect(client.updateParameterGroup).toHaveBeenCalledWith(88, {
      parameters: { max_connections: '300' }
    });
  });

  it('reports nothing changed when the overrides are the same', async () => {
    const client = fakeClient();
    const { run } = fixture(client);
    const { stdout } = await run([
      '--json',
      'update',
      '88',
      '--parameter',
      'max_connections=200'
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'update',
      changed: false
    });
    expect(client.updateParameterGroup).not.toHaveBeenCalled();
  });

  it('asks before updating a group attached to databases', async () => {
    const client = fakeClient({
      getParameterGroup: vi.fn(async () =>
        group({ attached_databases: [{ id: 9101, name: 'orders' }] })
      )
    });
    const { run, confirm } = fixture(client, {
      confirm: true,
      interactive: true
    });
    await run(['update', '88', '--parameter', 'max_connections=300']);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('orders'));
    expect(client.updateParameterGroup).toHaveBeenCalled();
  });

  it('refuses to delete an attached group', async () => {
    const { run } = fixture(
      fakeClient({
        getParameterGroup: vi.fn(async () => group({ is_attached: true }))
      })
    );
    await expect(run(['delete', '88', '--force'])).rejects.toMatchObject({
      code: 'TIR_DATABASE_PARAMETER_GROUP_IN_USE'
    });
  });

  it('deletes once the group name is typed', async () => {
    const client = fakeClient();
    const { run } = fixture(client, { interactive: true, typed: 'fast-pg' });
    const { stdout } = await run(['delete', '88']);
    expect(stdout).toContain('Deleted parameter group 88');
    expect(client.deleteParameterGroup).toHaveBeenCalledWith(88);
  });

  it('keeps the group when the typed name is wrong', async () => {
    const client = fakeClient();
    const { run } = fixture(client, { interactive: true, typed: 'fast' });
    const { stdout } = await run(['delete', '88']);
    expect(stdout).toContain('cancelled');
    expect(client.deleteParameterGroup).not.toHaveBeenCalled();
  });

  it('lists templates and shows one with its tunables', async () => {
    const { run } = fixture(fakeClient());
    const list = await run(['--json', 'template', 'list']);
    expect(JSON.parse(list.stdout).items[0].family).toBe('postgresql-16');
    const detail = await run(['template', 'get', '7']);
    expect(detail.stdout).toContain('max_connections');
  });
});

describe('tir parameter-group validation and failures', () => {
  const template = (parameters: TirParameterGroupTemplateParameter[]) =>
    fakeClient({
      getTemplate: vi.fn(async () => ({
        engine: 'postgresql',
        engine_version: '16',
        family: 'postgresql-16',
        id: 7,
        parameters
      }))
    });

  it('rejects a long description and an unknown parameter', async () => {
    const { run } = fixture(template([]));
    await expect(
      run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--description',
        'x'.repeat(256)
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        'missing=1'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('rejects a non-modifiable parameter and checks allowed values', async () => {
    const client = template([
      { isModifiable: false, parameterName: 'fixed', parameterValue: '1' },
      {
        allowedValues: 'on,off',
        parameterName: 'switch',
        parameterValue: 'on'
      },
      { allowedValues: '1-10', parameterName: 'range', parameterValue: '5' }
    ]);
    const { run } = fixture(client);
    await expect(
      run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        'fixed=1'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        'switch=maybe'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        'range=99'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it.each([
    ['real', '0-1', '0.9', true],
    ['real', '0-1', '1.5', false],
    ['real', '-1-2147483647', '-1', true],
    ['integer', '-1-100', '-1', true],
    ['integer', '-1-100', '-2', false],
    ['integer', '0-100', '0.5', false],
    ['integer', '0-100', 'ten', false],
    ['integer', null, 'ten', false],
    ['enum', '"read committed",serializable', 'read committed', true],
    ['enum', '"read committed",serializable', 'other', false],
    ['string', 'a,b', 'anything', true],
    ['integer', '1-200', '100.0', true],
    ['integer', '1-200', '1e2', true],
    ['integer', '1-200', '100.5', false],
    ['integer', '', 'abc', false],
    ['integer', '', '', false]
  ])(
    'checks a %s value against %s: %s',
    async (dataType, allowedValues, value, accepted) => {
      const client = template([
        { allowedValues, dataType, parameterName: 'p', parameterValue: '1' }
      ]);
      const created = fixture(client).run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        `p=${value}`
      ]);
      if (accepted) {
        await created;
        expect(client.createParameterGroup).toHaveBeenCalled();
      } else {
        await expect(created).rejects.toMatchObject({ code: 'USAGE' });
        expect(client.createParameterGroup).not.toHaveBeenCalled();
      }
    }
  );

  it('rejects a malformed assignment and a clear with values', async () => {
    const { run } = fixture(fakeClient());
    await expect(
      run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        'nope'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      run([
        'update',
        '88',
        '--clear-parameters',
        '--parameter',
        'max_connections=1'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('clears parameters and merges unsets', async () => {
    const client = fakeClient({
      getParameterGroup: vi.fn(async () =>
        group({ parameters: { max_connections: '200' } })
      )
    });
    await fixture(client).run(['update', '88', '--clear-parameters']);
    expect(client.updateParameterGroup).toHaveBeenCalledWith(88, {
      parameters: {}
    });
  });

  it('returns unchanged when an attached update is declined', async () => {
    const client = fakeClient({
      getParameterGroup: vi.fn(async () =>
        group({ attached_databases: [{ id: 9101, name: 'orders' }] })
      )
    });
    const { run } = fixture(client, { confirm: false, interactive: true });
    const { stdout } = await run([
      'update',
      '88',
      '--parameter',
      'max_connections=300'
    ]);
    expect(stdout).toContain('nothing changed');
    expect(client.updateParameterGroup).not.toHaveBeenCalled();
  });

  it('maps not-found groups and templates', async () => {
    const notFound = (): AppError =>
      new AppError('not found', { code: 'API', httpStatus: 404 });

    const missingGroup = fakeClient({
      getParameterGroup: vi.fn(async () => {
        throw notFound();
      })
    });
    await expect(
      fixture(missingGroup).run(['get', '88'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    const missingTemplate = fakeClient({
      getTemplate: vi.fn(async () => {
        throw notFound();
      })
    });
    await expect(
      fixture(missingTemplate).run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7'
      ])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    await expect(
      fixture(fakeClient())
        .run(['template', 'get', '7'])
        .then(() => 'ok')
    ).resolves.toBe('ok');
  });
});

describe('tir parameter-group edge cases', () => {
  const failure = (status: number): AppError =>
    new AppError('upstream', { code: 'API', httpStatus: status });

  it('renames and redescribes a group, sending only what changed', async () => {
    const client = fakeClient();
    await fixture(client).run([
      'update',
      '88',
      '--name',
      'slow-pg',
      '--description',
      'slow settings'
    ]);
    expect(client.updateParameterGroup).toHaveBeenCalledWith(88, {
      description: 'slow settings',
      name: 'slow-pg'
    });
  });

  it('unsets a parameter on its own', async () => {
    const client = fakeClient();
    await fixture(client).run([
      'update',
      '88',
      '--unset-parameter',
      'max_connections'
    ]);
    expect(client.updateParameterGroup).toHaveBeenCalledWith(88, {
      parameters: {}
    });
  });

  it('names each attached database when refusing a delete', async () => {
    const client = fakeClient({
      getParameterGroup: vi.fn(async () =>
        group({
          attached_databases: [
            { id: 9101, name: 'orders' },
            { id: 9102, name: 'billing' }
          ],
          is_attached: true
        })
      )
    });
    await expect(
      fixture(client).run(['delete', '88', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_DATABASE_PARAMETER_GROUP_IN_USE',
      details: ['9101: orders', '9102: billing'],
      suggestion: expect.stringMatching(
        /database parameter-group detach 9101.*database parameter-group detach 9102/su
      )
    });
    expect(client.deleteParameterGroup).not.toHaveBeenCalled();
  });

  it('passes failures that are not a missing group or template on', async () => {
    const deleteFailure = failure(500);
    await expect(
      fixture(
        fakeClient({
          deleteParameterGroup: vi.fn(async () => {
            throw deleteFailure;
          })
        })
      ).run(['delete', '88', '--force'])
    ).rejects.toBe(deleteFailure);

    for (const thrown of [failure(500), new Error('socket hang up')]) {
      await expect(
        fixture(
          fakeClient({
            getTemplate: vi.fn(async () => {
              throw thrown;
            })
          })
        ).run(['template', 'get', '7'])
      ).rejects.toBe(thrown);
      await expect(
        fixture(
          fakeClient({
            getParameterGroup: vi.fn(async () => {
              throw thrown;
            })
          })
        ).run(['get', '88'])
      ).rejects.toBe(thrown);
    }
  });

  it('refuses an assignment with a blank name', async () => {
    const client = fakeClient();
    await expect(
      fixture(client).run([
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        ' =5'
      ])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: '--parameter " =5" has no name.'
    });
    expect(client.createParameterGroup).not.toHaveBeenCalled();
  });

  it('accepts a listed value and any value for a parameter with no limits', async () => {
    const client = fakeClient({
      getTemplate: vi.fn(async () => ({
        engine: 'postgresql',
        engine_version: '16',
        family: 'postgresql-16',
        id: 7,
        parameters: [
          { allowedValues: 'on, off', parameterName: 'switch' },
          { parameterName: 'search_path' }
        ]
      }))
    });
    await fixture(client).run([
      'create',
      '--name',
      'fast-pg',
      '--template-id',
      '7',
      '--parameter',
      'switch=off',
      '--parameter',
      'search_path=app,public'
    ]);
    expect(client.createParameterGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        parameters: { search_path: 'app,public', switch: 'off' }
      })
    );
  });

  it('keeps a family without a version as the engine', async () => {
    const { stdout } = await fixture(
      fakeClient({
        listParameterGroups: vi.fn(async () => [group({ family: 'custom' })])
      })
    ).run(['--json', 'list']);
    expect(JSON.parse(stdout).items[0]).toMatchObject({
      engine: 'custom',
      engine_version: '',
      family: 'custom'
    });
  });
});

describe('tir parameter-group group help', () => {
  it('shows help for the group and its template group', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      await fixture(fakeClient()).run([]);
      await fixture(fakeClient()).run(['template']);
      expect(write).toHaveBeenCalledWith(expect.stringContaining('Usage'));
    } finally {
      write.mockRestore();
    }
  });
});
