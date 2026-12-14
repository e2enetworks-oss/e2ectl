import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  TirModelApiClient,
  type TirModelApiItem,
  type TirModelClient
} from '../../../../src/tir/model/index.js';
import { startTestHttpServer } from '../../../helpers/http-server.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const MODEL: TirModelApiItem = {
  bucket: { bucket_name: 'support-bot-5c5ca9' },
  id: 77,
  name: 'support-bot',
  storage_type: 'managed'
};

function client(overrides: Partial<TirModelClient> = {}) {
  return {
    createModel: vi.fn(() => Promise.resolve(MODEL)),
    deleteModel: vi.fn(() => Promise.resolve()),
    deleteObject: vi.fn(() => Promise.resolve()),
    getModel: vi.fn(() => Promise.resolve(MODEL)),
    getObjectUrl: vi.fn(() => Promise.resolve('http://127.0.0.1:9/never')),
    listModels: vi.fn(() => Promise.resolve([MODEL])),
    listObjects: vi.fn(() => Promise.resolve([])),
    ...overrides
  };
}

async function run(
  args: string[],
  mocks: TirModelClient,
  interactive = false
): Promise<{ stderr: string; stdout: string }> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-model-object-test')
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
      confirm: () => Promise.resolve(true),
      createTirModelClient: () => mocks,
      isInteractive: interactive,
      stderr,
      stdout,
      store
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  expect(`${stdout.buffer}${stderr.buffer}`).not.toContain('SIGNED');
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

describe('tir model object delete', () => {
  const args = [
    'tir',
    'model',
    'object',
    'delete',
    '77',
    '--object-name',
    'hello.txt',
    '--force'
  ];

  it('says not found instead of claiming a delete that did nothing', async () => {
    const mocks = client();
    await expect(run(args, mocks)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      suggestion: expect.stringContaining(
        'e2ectl tir model object list 77'
      ) as string
    });
    expect(mocks.listObjects).toHaveBeenCalledWith(77, 'hello.txt');
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });

  it('fails when the file is still there after the delete', async () => {
    const mocks = client({
      listObjects: () => Promise.resolve([{ name: 'hello.txt' }])
    });
    await expect(run(args, mocks)).rejects.toMatchObject({
      code: 'TIR_OBJECT_NOT_DELETED',
      message: 'E2E accepted the delete, but hello.txt is still in the bucket.'
    });
    expect(mocks.deleteObject).toHaveBeenCalledWith(77, 'hello.txt');
  });

  it('says the repository is gone when the delete answers 404', async () => {
    const mocks = client({
      deleteObject: () =>
        Promise.reject(
          new AppError('missing', { code: 'NOT_FOUND', httpStatus: 404 })
        ),
      listObjects: () => Promise.resolve([{ name: 'hello.txt' }])
    });
    await expect(run(args, mocks)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'Model repository 77 was not found.'
    });
  });
});

describe('tir model object upload and download', () => {
  it('uploads through the link and downloads it back', async () => {
    const server = await startTestHttpServer({
      'GET /bucket/weights/config.json': () => ({
        body: '{"layers":2}',
        status: 200
      }),
      'PUT /bucket/weights/config.json': () => ({ body: '', status: 200 })
    });
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-model-object-'));
    const file = join(dir, 'config.json');
    await writeFile(file, '{"layers":2}');
    const mocks = client({
      getObjectUrl: vi.fn((_id: number, name: string) =>
        Promise.resolve(
          `${server.baseUrl}/bucket/${name}?X-Amz-Signature=SIGNED`
        )
      )
    });

    try {
      const upload = await run(
        [
          '--json',
          'tir',
          'model',
          'object',
          'upload',
          '77',
          '--file',
          file,
          '--folder',
          'weights'
        ],
        mocks
      );
      expect(JSON.parse(upload.stdout)).toEqual({
        action: 'object-upload',
        model_id: 77,
        object_name: 'weights/config.json',
        size_bytes: 12
      });
      expect(server.requests[0]?.body).toBe('{"layers":2}');

      const output = join(dir, 'copy.json');
      const download = await run(
        [
          'tir',
          'model',
          'object',
          'download',
          '77',
          '--object-name',
          'weights/config.json',
          '--destination',
          output
        ],
        mocks,
        true
      );
      expect(download.stdout).toBe(
        `Saved weights/config.json to ${output} (12 B).\n`
      );
      expect(download.stderr).toContain('Downloading weights/config.json');
      expect(await readFile(output, 'utf8')).toBe('{"layers":2}');

      const uploaded = await run(
        ['tir', 'model', 'object', 'upload', '77', '--file', file],
        client({
          getObjectUrl: () =>
            Promise.resolve(
              `${server.baseUrl}/bucket/weights/config.json?X-Amz-Signature=SIGNED`
            )
        })
      );
      expect(uploaded.stdout).toBe('Uploaded config.json (12 B).\n');
    } finally {
      await server.close();
    }

    expect(mocks.getObjectUrl).toHaveBeenNthCalledWith(
      1,
      77,
      'weights/config.json',
      'upload'
    );
    expect(mocks.getObjectUrl).toHaveBeenNthCalledWith(
      2,
      77,
      'weights/config.json',
      'download'
    );
  });

  it('points a file over 5 GB at the S3 tools', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-model-object-'));
    const file = join(dir, 'model.safetensors');
    const { truncate } = await import('node:fs/promises');
    await writeFile(file, '');
    await truncate(file, 5 * 1024 ** 3 + 1);
    await expect(
      run(['tir', 'model', 'object', 'upload', '77', '--file', file], client())
    ).rejects.toMatchObject({
      code: 'TIR_FILE_TOO_LARGE',
      suggestion: expect.stringContaining(
        'e2ectl tir model credential get 77'
      ) as string
    });
  });
});

describe('TirModelApiClient getObjectUrl', () => {
  it('asks the model objects path for a link', async () => {
    const { calls, transport } = createStubTransport('https://link');
    expect(
      await new TirModelApiClient(transport).getObjectUrl(
        77,
        'weights/a.bin',
        'download'
      )
    ).toBe('https://link');
    expect(calls).toEqual([
      {
        method: 'GET',
        options: { query: { action: 'download', file_name: 'weights/a.bin' } },
        path: '/serving/model/77/objects/'
      }
    ]);
  });
});
