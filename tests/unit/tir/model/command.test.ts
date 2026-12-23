import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AppError } from '../../../../src/core/errors.js';
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirModelClient } from '../../../../src/tir/model/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

const SECRET = 'model-secret-value';

const MODEL = {
  access_key: { access_key: 'AKTEST', secret_key: SECRET },
  bucket: {
    bucket_name: 'tir-model-77',
    bucket_url: 's3://tir-model-77/',
    endpoint: 'https://objectstore.example.test'
  },
  created_at: '2026-11-01T10:00:00Z',
  description: 'Support bot',
  id: 77,
  model_type: 'custom',
  name: 'support-bot',
  score: {},
  status: 'OK',
  storage_type: 'managed',
  updated_at: '2026-11-02T10:00:00Z'
};

function memoryClient(overrides: Partial<TirModelClient>): TirModelClient {
  return {
    createModel: () => Promise.resolve(MODEL),
    deleteModel: () => Promise.resolve(),
    deleteObject: () => Promise.resolve(),
    getModel: () => Promise.resolve(MODEL),
    getObjectUrl: () => Promise.resolve('http://127.0.0.1:9/never'),
    listModels: () => Promise.resolve([MODEL]),
    listObjects: () => Promise.resolve([]),
    ...overrides
  };
}

async function run(
  args: string[],
  client: TirModelClient = memoryClient({}),
  confirm = false,
  // What is typed at a type-the-name question.
  typed = '',
  runtimeOverrides: Partial<CliRuntime> = {}
): Promise<{ output: string; client: TirModelClient }> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-model-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const program = createProgram(
    createTestRuntime({
      confirm: () => Promise.resolve(confirm),
      createTirModelClient: () => client,
      isInteractive: true,
      prompt: () => Promise.resolve(typed),
      stdout,
      store,
      ...runtimeOverrides
    })
  );
  await program.parseAsync(['node', 'e2ectl', ...args]);
  return { client, output: stdout.buffer };
}

describe('tir model commands', () => {
  it('never prints the bucket secret on list or get', async () => {
    const list = await run(['--json', 'tir', 'model', 'list']);
    expect(list.output).not.toContain(SECRET);
    const get = await run(['--json', 'tir', 'model', 'get', '77']);
    expect(get.output).not.toContain(SECRET);
    expect(
      (JSON.parse(get.output) as { item: { credential_hint: string } }).item
        .credential_hint
    ).toBe('e2ectl model credential get 77');
  });

  it('filters --name case-sensitively on the fetched rows', async () => {
    const rows = [MODEL, { ...MODEL, id: 78, name: 'Support-Bot' }];
    const { output } = await run(
      ['--json', 'tir', 'model', 'list', '--name', 'support'],
      memoryClient({ listModels: () => Promise.resolve(rows) })
    );
    const parsed = JSON.parse(output) as { items: Array<{ id: number }> };
    expect(parsed.items.map((item) => item.id)).toEqual([77]);
  });

  it('creates a new managed bucket and prints the storage warning', async () => {
    let body: Record<string, unknown> | undefined;
    const client = memoryClient({
      createModel: (sent) => {
        body = sent;
        return Promise.resolve(MODEL);
      }
    });
    const { output } = await run(
      [
        '--json',
        'tir',
        'model',
        'create',
        '--name',
        'support-bot',
        '--storage-type',
        'new'
      ],
      client
    );
    expect(body).toEqual({
      model_type: 'custom',
      name: 'support-bot',
      storage_type: 'managed'
    });
    expect((JSON.parse(output) as { warnings: string[] }).warnings).toEqual([
      'Storage for this model is billed at the Object Storage rate.'
    ]);
    expect(output).not.toContain(SECRET);
  });

  it('reads an external secret from --secret-key-file and never prints it', async () => {
    let body: Record<string, unknown> | undefined;
    const client = memoryClient({
      createModel: (sent) => {
        body = sent;
        return Promise.resolve({ ...MODEL, storage_type: 'external' });
      }
    });
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-model-'));
    const file = join(dir, 'secret.txt');
    await writeFile(file, `${SECRET}\n`, 'utf8');

    const { output } = await run(
      [
        '--json',
        'tir',
        'model',
        'create',
        '--name',
        'support-bot',
        '--storage-type',
        'external',
        '--bucket',
        'acme-bucket',
        '--access-key',
        'AKTEST',
        '--secret-key-file',
        file
      ],
      client
    );
    expect(body).toMatchObject({
      access_key: 'AKTEST',
      bucket_name: 'acme-bucket',
      secret_key: SECRET,
      storage_type: 'external'
    });
    expect(output).not.toContain(SECRET);
  });

  it('names the id argument as its usage line does', async () => {
    await expect(run(['tir', 'model', 'get', 'abc'])).rejects.toMatchObject({
      suggestion: expect.stringContaining('<modelId>')
    });
  });

  it('never rewords a create or delete whose outcome is unknown', async () => {
    const uncertain = new AppError('failed', {
      apiErrors:
        'same name already exists; delete inference service before deleting the model',
      code: 'TIR_WRITE_UNCERTAIN',
      httpStatus: 500
    });
    const fail = () => Promise.reject(uncertain);
    await expect(
      run(
        ['tir', 'model', 'create', '--name', 'support-bot'],
        memoryClient({ createModel: fail })
      )
    ).rejects.toBe(uncertain);
    await expect(
      run(
        ['tir', 'model', 'delete', '77', '--force'],
        memoryClient({ deleteModel: fail })
      )
    ).rejects.toBe(uncertain);
  });

  it('maps an in-use delete to TIR_MODEL_IN_USE', async () => {
    const client = memoryClient({
      deleteModel: () =>
        Promise.reject(
          new AppError('in use', {
            apiErrors:
              'PLEASE DELETE INFERENCE SERVICE BEFORE DELETING THE MODEL',
            code: 'API_REQUEST_FAILED',
            httpStatus: 412
          })
        )
    });
    await expect(
      run(['tir', 'model', 'delete', '77', '--force'], client)
    ).rejects.toMatchObject({ code: 'TIR_MODEL_IN_USE' });
  });

  it('prints the credential, the only command that shows the secret', async () => {
    const { output } = await run(['tir', 'model', 'credential', 'get', '77']);
    expect(output).toContain('AKTEST');
    expect(output).toContain(SECRET);
    expect(output).toContain('mc alias set');
  });

  it('deletes one object after confirmation', async () => {
    let called: { id: number; name: string } | undefined;
    const folders: Array<string | undefined> = [];
    const client = memoryClient({
      deleteObject: (id, name) => {
        called = { id, name };
        return Promise.resolve();
      },
      // There before the delete, gone after.
      listObjects: (_id, prefix) => {
        folders.push(prefix);
        return Promise.resolve(
          called === undefined ? [{ is_dir: false, name: 'weights/a.bin' }] : []
        );
      }
    });
    const { output } = await run(
      [
        '--json',
        'tir',
        'model',
        'object',
        'delete',
        '77',
        '--object-name',
        'weights/a.bin',
        '--force'
      ],
      client
    );
    expect(called).toEqual({ id: 77, name: 'weights/a.bin' });
    expect(folders).toEqual(['weights/a.bin', 'weights/a.bin']);
    expect(JSON.parse(output) as Record<string, unknown>).toMatchObject({
      action: 'object-delete',
      cancelled: false,
      object_name: 'weights/a.bin'
    });
  });
});

describe('model command edges', () => {
  it('creates from an existing bucket without keys', async () => {
    let body: Record<string, unknown> | undefined;
    const client = memoryClient({
      createModel: (sent) => {
        body = sent;
        return Promise.resolve({ ...MODEL, storage_type: 'e2e_s3' });
      }
    });
    await run(
      [
        '--json',
        'tir',
        'model',
        'create',
        '--name',
        'support-bot',
        '--storage-type',
        'existing',
        '--bucket',
        'shared'
      ],
      client
    );
    expect(body).toEqual({
      bucket_name: 'shared',
      model_type: 'custom',
      name: 'support-bot',
      storage_type: 'e2e_s3'
    });
  });

  it.each([
    [['--name', 'support-bot', '--storage-type', 'existing'], 'Bucket name'],
    [['--name', 'support-bot', '--bucket', 'b'], 'takes no --bucket'],
    [
      ['--name', 'support-bot', '--storage-type', 'external', '--bucket', 'b'],
      'Access key'
    ],
    [['--name', 'Bad_Name'], 'not allowed'],
    [
      [
        '--name',
        'support-bot',
        '--storage-type',
        'external',
        '--bucket',
        'b',
        '--access-key',
        'A',
        '--secret-key-file',
        '/missing'
      ],
      'Could not read'
    ]
  ])('refuses %j', async (flags, message) => {
    await expect(
      run(['tir', 'model', 'create', ...flags], memoryClient({}))
    ).rejects.toThrow(message);
  });

  it('reports an unreadable credential and a missing repository', async () => {
    const unreadable = memoryClient({
      getModel: () => Promise.resolve({ ...MODEL, access_key: null })
    });
    await expect(
      run(['tir', 'model', 'credential', 'get', '77'], unreadable)
    ).rejects.toMatchObject({ code: 'TIR_MODEL_KEY_UNREADABLE' });

    const missing = memoryClient({
      getModel: () =>
        Promise.reject(
          new AppError('missing', { code: 'NOT_FOUND', httpStatus: 404 })
        )
    });
    await expect(
      run(['tir', 'model', 'get', '77'], missing)
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
  });

  it('deletes a managed repository once its name is typed', async () => {
    let deleted = 0;
    const client = memoryClient({
      deleteModel: () => {
        deleted += 1;
        return Promise.resolve();
      }
    });
    const { output } = await run(
      ['tir', 'model', 'delete', '77'],
      client,
      false,
      'support-bot'
    );
    expect(deleted).toBe(1);
    expect(output).toContain('Deleted model repository');

    const cancelled = await run(
      ['tir', 'model', 'delete', '77'],
      client,
      true,
      'support'
    );
    expect(cancelled.output).toContain('cancelled');
    expect(deleted).toBe(1);
  });

  it('lists objects and cancels an object delete', async () => {
    const objects = memoryClient({
      listObjects: () =>
        Promise.resolve([
          {
            is_dir: false,
            lastModified: '2026-12-10T10:59:00Z',
            name: 'a.bin',
            size: 10
          },
          { is_dir: true, name: 'dir/', size: null }
        ])
    });
    const listed = await run(
      ['--json', 'tir', 'model', 'object', 'list', '77'],
      objects
    );
    // E2E names the time lastModified; the CLI prints last_modified.
    expect((JSON.parse(listed.output) as { items: unknown[] }).items).toEqual([
      {
        is_dir: false,
        last_modified: '2026-12-10T10:59:00Z',
        name: 'a.bin',
        size: 10
      },
      { is_dir: true, last_modified: null, name: 'dir/', size: null }
    ]);

    const cancelled = await run(
      ['tir', 'model', 'object', 'delete', '77', '--object-name', 'a.bin'],
      objects,
      false
    );
    expect(cancelled.output).toContain('cancelled');
  });

  it('lists all rows when --name is absent', async () => {
    const { output } = await run(['--json', 'tir', 'model', 'list']);
    expect((JSON.parse(output) as { items: unknown[] }).items).toHaveLength(1);
  });
});

describe('model create and delete errors', () => {
  it('requires the external secret when non-interactive', async () => {
    await expect(
      run(
        [
          '--json',
          'tir',
          'model',
          'create',
          '--name',
          'support-bot',
          '--storage-type',
          'external',
          '--bucket',
          'b',
          '--access-key',
          'A'
        ],
        memoryClient({})
      )
    ).rejects.toThrow('needs its secret key');
  });

  it('rejects an empty secret file and a name already used', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-model-empty-'));
    const file = join(dir, 'empty');
    await writeFile(file, '   \n', 'utf8');
    await expect(
      run(
        [
          'tir',
          'model',
          'create',
          '--name',
          'support-bot',
          '--storage-type',
          'external',
          '--bucket',
          'b',
          '--access-key',
          'A',
          '--secret-key-file',
          file
        ],
        memoryClient({})
      )
    ).rejects.toThrow('empty');

    const taken = memoryClient({
      createModel: () =>
        Promise.reject(
          new AppError('same name', {
            apiErrors: 'Model with the same name already exists in the Project',
            code: 'API_REQUEST_FAILED',
            httpStatus: 412
          })
        )
    });
    await expect(
      run(
        [
          'tir',
          'model',
          'create',
          '--name',
          'support-bot',
          '--storage-type',
          'new'
        ],
        taken
      )
    ).rejects.toMatchObject({ code: 'TIR_MODEL_NAME_TAKEN' });
  });

  it('words the delete per storage type and maps a missing object', async () => {
    for (const storage_type of ['e2e_s3', 'external']) {
      const client = memoryClient({
        getModel: () => Promise.resolve({ ...MODEL, storage_type })
      });
      const cancelled = await run(
        ['tir', 'model', 'delete', '77'],
        client,
        false
      );
      expect(cancelled.output).toContain('cancelled');
    }

    const missing = memoryClient({
      deleteObject: () =>
        Promise.reject(
          new AppError('missing', { code: 'NOT_FOUND', httpStatus: 404 })
        ),
      listObjects: () => Promise.resolve([{ name: 'x' }])
    });
    await expect(
      run(
        [
          'tir',
          'model',
          'object',
          'delete',
          '77',
          '--object-name',
          'x',
          '--force'
        ],
        missing
      )
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('passes the object prefix through', async () => {
    let seen: string | undefined;
    const client = memoryClient({
      listObjects: (_id, prefix) => {
        seen = prefix;
        return Promise.resolve([]);
      }
    });
    await run(
      ['tir', 'model', 'object', 'list', '77', '--prefix', 'weights/'],
      client
    );
    expect(seen).toBe('weights/');
  });
});

describe('model prompts, warnings and error pass-through', () => {
  const createExternal = [
    'tir',
    'model',
    'create',
    '--name',
    'support-bot',
    '--storage-type',
    'external',
    '--bucket',
    'b',
    '--access-key',
    'A'
  ];

  it('asks for the external secret on a terminal and trims it', async () => {
    let body: Record<string, unknown> | undefined;
    const promptSecret = vi.fn(() => Promise.resolve(`  ${SECRET}  `));
    const stderr = new MemoryWriter();
    const client = memoryClient({
      createModel: (sent) => {
        body = sent;
        return Promise.resolve({ ...MODEL, storage_type: 'external' });
      }
    });
    const { output } = await run(createExternal, client, false, '', {
      promptSecret,
      stderr
    });
    expect(promptSecret).toHaveBeenCalledWith('Bucket secret key: ');
    expect(body).toMatchObject({ secret_key: SECRET });
    expect(output).not.toContain(SECRET);
    // Outside --json the billing warning goes to stderr, not stdout.
    expect(stderr.buffer).toBe(
      'Storage for this model is billed at the Object Storage rate.\n'
    );
    expect(output).not.toContain('billed');
  });

  it('refuses an empty typed secret', async () => {
    const createModel = vi.fn(() => Promise.resolve(MODEL));
    await expect(
      run(createExternal, memoryClient({ createModel }), false, '', {
        promptSecret: () => Promise.resolve('   ')
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: 'The secret key cannot be empty.'
    });
    expect(createModel).not.toHaveBeenCalled();
  });

  it('refuses keys for an existing bucket', async () => {
    await expect(
      run([
        'tir',
        'model',
        'create',
        '--name',
        'support-bot',
        '--storage-type',
        'existing',
        '--bucket',
        'shared',
        '--access-key',
        'A'
      ])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'An existing EOS bucket does not need keys.',
      suggestion: 'Drop --access-key and --secret-key-file.'
    });
  });

  it('reports a credential with no bucket as unreadable', async () => {
    const client = memoryClient({
      getModel: () => Promise.resolve({ ...MODEL, bucket: null })
    });
    await expect(
      run(['tir', 'model', 'credential', 'get', '77'], client)
    ).rejects.toMatchObject({
      code: 'TIR_MODEL_KEY_UNREADABLE',
      message: 'E2E did not return the bucket credentials for model 77.'
    });
  });

  it('words the delete for an unknown storage type and a missing bucket', async () => {
    const asked: string[] = [];
    const prompt = (message: string) => {
      asked.push(message);
      return Promise.resolve('');
    };
    for (const row of [
      { ...MODEL, storage_type: 'something-new' },
      { ...MODEL, bucket: null, storage_type: 'e2e_s3' }
    ]) {
      await run(
        ['tir', 'model', 'delete', '77'],
        memoryClient({ getModel: () => Promise.resolve(row) }),
        false,
        '',
        { prompt }
      );
    }
    expect(asked[0]).toMatch(/^Delete model repository support-bot\?\n/);
    expect(asked[1]).toMatch(
      /^Remove this model's access to bucket \? The bucket/
    );
  });

  it('maps a 404 delete to TIR_NOT_FOUND', async () => {
    const client = memoryClient({
      deleteModel: () =>
        Promise.reject(
          new AppError('gone', { code: 'NOT_FOUND', httpStatus: 404 })
        )
    });
    await expect(
      run(['tir', 'model', 'delete', '77', '--force'], client)
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Model repository 77 was not found.'
    });
  });

  it('passes a 404 on the repository list through, naming no repository', async () => {
    const notFound = new AppError('gone', {
      code: 'NOT_FOUND',
      httpStatus: 404
    });
    const client = memoryClient({
      listModels: () => Promise.reject(notFound)
    });
    await expect(run(['tir', 'model', 'list'], client)).rejects.toBe(notFound);
  });

  it('passes other API and non-API failures through unchanged', async () => {
    const apiError = new AppError('boom', {
      code: 'API_REQUEST_FAILED',
      httpStatus: 500
    });
    const socket = new Error('socket closed');
    for (const failure of [apiError, socket]) {
      const fail = () => Promise.reject(failure);
      await expect(
        run(['tir', 'model', 'get', '77'], memoryClient({ getModel: fail }))
      ).rejects.toBe(failure);
      await expect(
        run(
          ['tir', 'model', 'create', '--name', 'support-bot'],
          memoryClient({ createModel: fail })
        )
      ).rejects.toBe(failure);
      await expect(
        run(
          ['tir', 'model', 'delete', '77', '--force'],
          memoryClient({ deleteModel: fail })
        )
      ).rejects.toBe(failure);
    }
  });

  it('prints help for the model, credential and object groups', async () => {
    for (const path of [
      ['tir', 'model'],
      ['tir', 'model', 'credential'],
      ['tir', 'model', 'object']
    ]) {
      const program = createProgram(createTestRuntime());
      let group = program;
      for (const name of path) {
        group = group.commands.find((child) => child.name() === name)!;
      }
      let text = '';
      group.configureOutput({
        writeOut: (chunk) => {
          text += chunk;
        }
      });
      await program.parseAsync(['node', 'e2ectl', ...path]);
      expect(text).toContain(`Usage: e2ectl ${path.slice(1).join(' ')}`);
    }
  });
});
