import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  TirDatasetApiClient,
  type TirDatasetApiItem,
  type TirDatasetClient
} from '../../../../src/tir/dataset/index.js';
import type { TirDatasetObjectApiItem } from '../../../../src/tir/dataset/types.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../../helpers/http-server.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

// The presigned link is a credential; no output may show it.
const SIGNATURE = 'X-Amz-Signature=SIGNED-LINK-SECRET';

const EOS: TirDatasetApiItem = {
  bucket: { bucket_name: 'imagenet-sub' },
  id: 31,
  name: 'imagenet-sub',
  status: 'OK',
  storage_type: 'managed'
};

const ROOT: TirDatasetObjectApiItem[] = [
  { is_dir: true, name: 'logs/', size: 0 },
  {
    is_dir: false,
    lastModified: '2026-12-10T10:59:00Z',
    name: 'train.csv',
    size: 2048
  }
];

function client(overrides: Partial<TirDatasetClient> = {}) {
  return {
    checkBucketName: vi.fn(() => Promise.resolve({ is_available: true })),
    createDataset: vi.fn(() => Promise.resolve(EOS)),
    deleteDataset: vi.fn(() => Promise.resolve()),
    deleteObject: vi.fn(() => Promise.resolve()),
    emptyDataset: vi.fn(() => Promise.resolve()),
    getDataset: vi.fn(() => Promise.resolve(EOS)),
    getObjectUrl: vi.fn(() => Promise.resolve('http://127.0.0.1:9/never')),
    listDatasets: vi.fn(() => Promise.resolve([EOS])),
    listObjects: vi.fn(() => Promise.resolve(ROOT)),
    resizeDataset: vi.fn(() => Promise.resolve()),
    ...overrides
  };
}

interface RunOptions {
  confirm?: (question: string) => Promise<boolean>;
  interactive?: boolean;
  prompt?: (question: string) => Promise<string>;
}

async function run(
  args: string[],
  mocks: TirDatasetClient,
  options: RunOptions = {}
): Promise<{ stderr: string; stdout: string }> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-dataset-object-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  try {
    await createProgram(
      createTestRuntime({
        confirm: options.confirm ?? (() => Promise.resolve(true)),
        createTirDatasetClient: () => mocks,
        isInteractive: options.interactive ?? false,
        ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
        stderr,
        stdout,
        store
      })
    ).parseAsync(['node', 'e2ectl', ...args]);
  } catch (error: unknown) {
    // Nothing printed so far, nor the error, may carry the link.
    expect(`${stdout.buffer}${stderr.buffer}${String(error)}`).not.toContain(
      'SIGNED-LINK-SECRET'
    );
    throw error;
  }
  expect(`${stdout.buffer}${stderr.buffer}`).not.toContain(
    'SIGNED-LINK-SECRET'
  );
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

// A stand-in for E2E Object Storage that answers presigned links.
async function storage(
  handlers: Record<string, HttpRouteHandler>
): Promise<TestHttpServer & { link(key: string): string }> {
  const server = await startTestHttpServer(handlers);
  return {
    ...server,
    link: (key) => `${server.baseUrl}/imagenet-sub/${key}?${SIGNATURE}`
  };
}

async function tempDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'e2ectl-dataset-object-'));
}

describe('tir dataset object list', () => {
  it('lists the top of the bucket with the time E2E sends', async () => {
    const mocks = client();
    const { stdout } = await run(
      ['--json', 'tir', 'dataset', 'object', 'list', '31'],
      mocks
    );
    expect(JSON.parse(stdout)).toEqual({
      action: 'object-list',
      dataset_id: 31,
      items: [
        { is_dir: true, last_modified: null, name: 'logs/', size: 0 },
        {
          is_dir: false,
          last_modified: '2026-12-10T10:59:00Z',
          name: 'train.csv',
          size: 2048
        }
      ]
    });
    expect(mocks.listObjects).toHaveBeenCalledWith(31, undefined);
  });

  it('prints a table, and passes --prefix', async () => {
    const mocks = client();
    const { stdout } = await run(
      ['tir', 'dataset', 'object', 'list', '31', '--prefix', 'logs/'],
      mocks
    );
    expect(mocks.listObjects).toHaveBeenCalledWith(31, 'logs/');
    expect(stdout).toContain('train.csv');
    expect(stdout).toContain('2.0 KB');

    const empty = await run(
      ['tir', 'dataset', 'object', 'list', '31'],
      client({ listObjects: () => Promise.resolve([]) })
    );
    expect(empty.stdout).toBe('No objects here.\n');
  });

  it('refuses a disk dataset before asking for objects', async () => {
    const mocks = client({
      getDataset: () =>
        Promise.resolve({ id: 32, name: 'scratch', storage_type: 'pvc' })
    });
    await expect(
      run(['tir', 'dataset', 'object', 'list', '32'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_DATASET_NOT_EOS' });
    expect(mocks.listObjects).not.toHaveBeenCalled();
  });

  it('names the dataset when the list fails with not found', async () => {
    const mocks = client({
      listObjects: () =>
        Promise.reject(
          new AppError('Dataset not found', {
            apiErrors: 'Dataset not found',
            code: 'API_REQUEST_FAILED',
            httpStatus: 404
          })
        )
    });
    await expect(
      run(['tir', 'dataset', 'object', 'list', '31'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });
});

describe('tir dataset object upload', () => {
  it('streams the file to the link, under --folder, with no auth header', async () => {
    const server = await storage({
      'PUT /imagenet-sub/logs/run.log': () => ({ body: '', status: 200 })
    });
    const dir = await tempDir();
    const file = join(dir, 'run.log');
    await writeFile(file, 'line one\nline two\n');
    const mocks = client({
      getObjectUrl: vi.fn((_id: number, name: string) =>
        Promise.resolve(server.link(name))
      )
    });

    try {
      const { stdout } = await run(
        [
          '--json',
          'tir',
          'dataset',
          'object',
          'upload',
          '31',
          '--file',
          file,
          '--folder',
          '/logs/'
        ],
        mocks
      );
      expect(JSON.parse(stdout)).toEqual({
        action: 'object-upload',
        dataset_id: 31,
        object_name: 'logs/run.log',
        size_bytes: 18
      });
    } finally {
      await server.close();
    }

    expect(mocks.getObjectUrl).toHaveBeenCalledWith(
      31,
      'logs/run.log',
      'upload'
    );
    const put = server.requests[0];
    expect(put?.body).toBe('line one\nline two\n');
    expect(put?.headers['content-length']).toBe('18');
    expect(put?.headers['transfer-encoding']).toBeUndefined();
    expect(put?.headers.authorization).toBeUndefined();
  });

  it('shows progress on a terminal and a short line in a table', async () => {
    const server = await storage({
      'PUT /imagenet-sub/train.csv': () => ({ body: '', status: 200 })
    });
    const dir = await tempDir();
    const file = join(dir, 'train.csv');
    await writeFile(file, 'a,b\n1,2\n');
    try {
      const { stderr, stdout } = await run(
        ['tir', 'dataset', 'object', 'upload', '31', '--file', file],
        client({
          getObjectUrl: (_id, name) => Promise.resolve(server.link(name))
        }),
        { interactive: true }
      );
      expect(stdout).toBe('Uploaded train.csv (8 B).\n');
      expect(stderr).toContain('\rUploading train.csv: 100% (8 B of 8 B)');
      expect(stderr.endsWith('\n')).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('keeps the storage error body and the link out of the error', async () => {
    const server = await storage({
      'PUT /imagenet-sub/train.csv': () => ({
        body: '<Error><AWSAccessKeyId>AK-LEAK</AWSAccessKeyId></Error>',
        status: 403
      })
    });
    const dir = await tempDir();
    const file = join(dir, 'train.csv');
    await writeFile(file, 'x');
    try {
      const error = await run(
        ['tir', 'dataset', 'object', 'upload', '31', '--file', file],
        client({
          getObjectUrl: (_id, name) => Promise.resolve(server.link(name))
        })
      ).catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: 'TIR_TRANSFER_FAILED',
        exitCode: 1,
        message:
          'E2E Object Storage refused the upload of train.csv (HTTP 403).'
      });
      expect(JSON.stringify(error)).not.toContain('AK-LEAK');
    } finally {
      await server.close();
    }
  });

  it('calls a dropped upload uncertain, without the link', async () => {
    const dir = await tempDir();
    const file = join(dir, 'train.csv');
    await writeFile(file, 'x');
    // A server that hangs up without answering.
    const server = createServer((request) => {
      request.socket.destroy();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const port =
      typeof address === 'object' && address !== null ? address.port : 0;
    const error = (await run(
      ['tir', 'dataset', 'object', 'upload', '31', '--file', file],
      client({
        getObjectUrl: () =>
          Promise.resolve(
            `http://127.0.0.1:${port}/imagenet-sub/x?${SIGNATURE}`
          )
      })
    )
      .catch((caught: unknown) => caught)
      .finally(() => server.close())) as AppError;
    expect(error).toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
    expect(error.details.join(' ')).not.toContain('SIGNED');
  });

  it('refuses a missing file or a folder before calling E2E', async () => {
    const mocks = client();
    const dir = await tempDir();
    for (const file of [join(dir, 'missing.csv'), dir]) {
      await expect(
        run(['tir', 'dataset', 'object', 'upload', '31', '--file', file], mocks)
      ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    }
    expect(mocks.getDataset).not.toHaveBeenCalled();
  });

  it('sends a file over 5 GB to S3 tools', async () => {
    const dir = await tempDir();
    const file = join(dir, 'huge.bin');
    // Sparse: no disk space is used.
    const { truncate } = await import('node:fs/promises');
    await writeFile(file, '');
    await truncate(file, 5 * 1024 ** 3 + 1);
    const mocks = client();
    await expect(
      run(['tir', 'dataset', 'object', 'upload', '31', '--file', file], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_FILE_TOO_LARGE',
      suggestion: expect.stringContaining(
        'e2ectl tir dataset credential get 31'
      ) as string
    });
    expect(mocks.getObjectUrl).not.toHaveBeenCalled();
  });
});

describe('tir dataset object download', () => {
  it('saves the file under its own name in a --destination folder', async () => {
    const server = await storage({
      'GET /imagenet-sub/logs/run.log': () => ({ body: 'hello', status: 200 })
    });
    const dir = await tempDir();
    const mocks = client({
      getObjectUrl: vi.fn((_id: number, name: string) =>
        Promise.resolve(server.link(name))
      )
    });
    try {
      const { stdout } = await run(
        [
          '--json',
          'tir',
          'dataset',
          'object',
          'download',
          '31',
          '--object-name',
          'logs/run.log',
          '--destination',
          dir
        ],
        mocks
      );
      expect(JSON.parse(stdout)).toEqual({
        action: 'object-download',
        dataset_id: 31,
        object_name: 'logs/run.log',
        path: join(dir, 'run.log'),
        size_bytes: 5
      });
    } finally {
      await server.close();
    }
    expect(await readFile(join(dir, 'run.log'), 'utf8')).toBe('hello');
    expect(await readdir(dir)).toEqual(['run.log']);
    expect(mocks.getObjectUrl).toHaveBeenCalledWith(
      31,
      'logs/run.log',
      'download'
    );
  });

  it('treats a trailing slash as a folder that must exist', async () => {
    const dir = await tempDir();
    const missing = `${join(dir, 'out')}/`;
    const mocks = client();
    await expect(
      run(
        [
          'tir',
          'dataset',
          'object',
          'download',
          '31',
          '--object-name',
          'logs/run.log',
          '--destination',
          missing
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_FOLDER_NOT_FOUND',
      message: expect.stringContaining(join(dir, 'out'))
    });
    expect(mocks.getObjectUrl).not.toHaveBeenCalled();
  });

  it('keeps an existing file unless --force', async () => {
    const server = await storage({
      'GET /imagenet-sub/train.csv': () => ({ body: 'new', status: 200 })
    });
    const dir = await tempDir();
    const target = join(dir, 'train.csv');
    await writeFile(target, 'old');
    const mocks = client({
      getObjectUrl: vi.fn((_id: number, name: string) =>
        Promise.resolve(server.link(name))
      )
    });
    const args = [
      'tir',
      'dataset',
      'object',
      'download',
      '31',
      '--object-name',
      'train.csv',
      '--destination',
      target
    ];
    try {
      await expect(run(args, mocks)).rejects.toMatchObject({
        code: 'TIR_FILE_EXISTS',
        exitCode: 2
      });
      expect(mocks.getObjectUrl).not.toHaveBeenCalled();
      expect(await readFile(target, 'utf8')).toBe('old');

      const { stderr, stdout } = await run([...args, '--force'], mocks, {
        interactive: true
      });
      expect(stdout).toBe(`Saved train.csv to ${target} (3 B).\n`);
      expect(stderr).toContain('Downloading train.csv: 100%');
    } finally {
      await server.close();
    }
    expect(await readFile(target, 'utf8')).toBe('new');
  });

  it('says not found, and leaves no partial file', async () => {
    const server = await storage({});
    const dir = await tempDir();
    try {
      await expect(
        run(
          [
            'tir',
            'dataset',
            'object',
            'download',
            '31',
            '--object-name',
            'gone.csv',
            '--destination',
            join(dir, 'gone.csv')
          ],
          client({
            getObjectUrl: (_id, name) => Promise.resolve(server.link(name))
          })
        )
      ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    } finally {
      await server.close();
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('refuses a folder name', async () => {
    await expect(
      run(
        [
          'tir',
          'dataset',
          'object',
          'download',
          '31',
          '--object-name',
          'logs/'
        ],
        client()
      )
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('tir dataset object delete', () => {
  const args = [
    'tir',
    'dataset',
    'object',
    'delete',
    '31',
    '--object-name',
    'logs/run.log'
  ];

  it('looks the name up in its folder, deletes, and checks it is gone', async () => {
    const listObjects = vi
      .fn<TirDatasetClient['listObjects']>()
      .mockResolvedValueOnce([{ is_dir: false, name: 'logs/run.log' }])
      .mockResolvedValueOnce([]);
    const mocks = client({ listObjects });
    const questions: string[] = [];
    const { stdout } = await run(args, mocks, {
      confirm: (question) => {
        questions.push(question);
        return Promise.resolve(true);
      },
      interactive: true
    });
    expect(stdout).toBe('Deleted logs/run.log.\n');
    expect(questions).toEqual([
      'Delete logs/run.log from bucket imagenet-sub of dataset 31? It cannot be recovered.'
    ]);
    expect(listObjects).toHaveBeenNthCalledWith(1, 31, 'logs/run.log');
    expect(mocks.deleteObject).toHaveBeenCalledWith(31, 'logs/run.log');
  });

  it('promises one file, since E2E deletes one name and not a folder', () => {
    const object = createProgram(createTestRuntime({}))
      .commands.find((command) => command.name() === 'tir')
      ?.commands.find((command) => command.name() === 'dataset')
      ?.commands.find((command) => command.name() === 'object');
    expect(object?.helpInformation()).toContain(
      'Delete one file from the bucket.'
    );
  });

  it('says not found instead of a delete that does nothing', async () => {
    const mocks = client();
    await expect(run([...args, '--force'], mocks)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Object logs/run.log was not found.'
    });
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });

  it('fails when the object is still listed after the delete', async () => {
    const mocks = client({
      listObjects: () =>
        Promise.resolve([{ is_dir: false, name: 'logs/run.log' }])
    });
    await expect(run([...args, '--force'], mocks)).rejects.toMatchObject({
      code: 'TIR_OBJECT_NOT_DELETED'
    });
  });

  it('cancels, and needs --force without a terminal', async () => {
    const mocks = client({
      listObjects: vi.fn(() =>
        Promise.resolve([{ is_dir: true, name: 'logs/' }])
      )
    });
    const folder = [
      'tir',
      'dataset',
      'object',
      'delete',
      '31',
      '--object-name',
      'logs/'
    ];
    const cancelled = await run(folder, mocks, {
      confirm: () => Promise.resolve(false),
      interactive: true
    });
    expect(cancelled.stdout).toBe('Deletion cancelled.\n');
    expect(mocks.listObjects).toHaveBeenCalledWith(31, 'logs/');
    await expect(run(folder, mocks)).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED'
    });
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });
});

describe('tir dataset empty', () => {
  it('names the bucket and what is lost, then queues the empty', async () => {
    const mocks = client();
    const questions: string[] = [];
    const { stdout } = await run(['tir', 'dataset', 'empty', '31'], mocks, {
      interactive: true,
      prompt: (question) => {
        questions.push(question);
        return Promise.resolve('imagenet-sub');
      }
    });
    // As in the console, the dataset name is typed to confirm.
    expect(questions).toEqual([
      'Delete every object, and every older version, in bucket imagenet-sub of dataset 31? The bucket stays. Deleted objects cannot be recovered.\nType the dataset name to confirm (imagenet-sub): '
    ]);
    expect(mocks.emptyDataset).toHaveBeenCalledWith(31);
    expect(stdout).toContain('Emptying dataset 31 has started.');

    const json = await run(
      ['--json', 'tir', 'dataset', 'empty', '31', '--force'],
      mocks
    );
    expect(JSON.parse(json.stdout)).toEqual({
      action: 'empty',
      cancelled: false,
      dataset_id: 31,
      waited: false
    });
  });

  it('cancels when the answer is no', async () => {
    const mocks = client();
    const { stdout } = await run(['tir', 'dataset', 'empty', '31'], mocks, {
      interactive: true,
      prompt: () => Promise.resolve('imagenet')
    });
    expect(stdout).toBe('Empty cancelled.\n');
    expect(mocks.emptyDataset).not.toHaveBeenCalled();
  });

  it('refuses a dataset that is not ok, or a disk', async () => {
    await expect(
      run(
        ['tir', 'dataset', 'empty', '31', '--force'],
        client({
          getDataset: () => Promise.resolve({ ...EOS, status: 'Pending' })
        })
      )
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_NOT_READY',
      message: 'Dataset 31 is pending; only an ok dataset can be emptied.'
    });
    await expect(
      run(
        ['tir', 'dataset', 'empty', '32', '--force'],
        client({
          getDataset: () =>
            Promise.resolve({ id: 32, name: 'scratch', storage_type: 'pvc' })
        })
      )
    ).rejects.toMatchObject({ code: 'TIR_DATASET_NOT_EOS' });
  });

  it('says what uses a mounted dataset', async () => {
    const inUse = new AppError('Request failed', {
      apiErrors:
        "Cannot delete dataset as it is being used by Containers or VMs: 'train-1'",
      code: 'API_REQUEST_FAILED',
      httpStatus: 412
    });
    await expect(
      run(
        ['tir', 'dataset', 'empty', '31', '--force'],
        client({ emptyDataset: () => Promise.reject(inUse) })
      )
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_IN_USE',
      message:
        "Dataset 31 cannot be emptied while it is used by Containers or VMs: 'train-1'."
    });

    const uncertain = new AppError('Request failed', {
      apiErrors: 'It is being used by Containers or VMs',
      code: 'TIR_WRITE_UNCERTAIN',
      httpStatus: 500
    });
    await expect(
      run(
        ['tir', 'dataset', 'empty', '31', '--force'],
        client({ emptyDataset: () => Promise.reject(uncertain) })
      )
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });

    const other = new AppError('Insufficient Credits', {
      apiErrors: 'Insufficient Credits',
      code: 'API_REQUEST_FAILED',
      httpStatus: 412
    });
    await expect(
      run(
        ['tir', 'dataset', 'empty', '31', '--force'],
        client({ emptyDataset: () => Promise.reject(other) })
      )
    ).rejects.toMatchObject({ code: 'TIR_INSUFFICIENT_CREDIT' });
  });
});

describe('TirDatasetApiClient objects', () => {
  it('sends the object paths and queries', async () => {
    const { calls, transport } = createStubTransport('https://link');
    const api = new TirDatasetApiClient(transport);

    expect(await api.getObjectUrl(31, 'logs/run.log', 'upload')).toBe(
      'https://link'
    );
    await api.deleteObject(31, 'logs/run.log');
    await api.emptyDataset(31);

    expect(calls).toEqual([
      {
        method: 'GET',
        options: { query: { action: 'upload', file_name: 'logs/run.log' } },
        path: '/datasets/31/objects/urls/'
      },
      {
        method: 'DELETE',
        options: { query: { object_name: 'logs/run.log' } },
        path: '/datasets/31/objects/'
      },
      {
        method: 'REQUEST',
        options: {
          body: {},
          method: 'PUT',
          path: '/datasets/31/objects/empty/'
        }
      }
    ]);
  });

  it('reads every page of objects', async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({
      name: `f${index}`
    }));
    const get = vi
      .fn()
      .mockResolvedValueOnce({ data: page, total_count: 101 })
      .mockResolvedValueOnce({ data: [{ name: 'last' }], total_count: 101 });
    const api = new TirDatasetApiClient({
      ...createStubTransport().transport,
      get
    });

    expect(await api.listObjects(31, 'logs/')).toHaveLength(101);
    expect(get).toHaveBeenNthCalledWith(1, '/datasets/31/objects/', {
      query: { page_no: '1', per_page: '100', prefix: 'logs/' }
    });
    expect(get).toHaveBeenNthCalledWith(2, '/datasets/31/objects/', {
      query: { page_no: '2', per_page: '100', prefix: 'logs/' }
    });
  });

  it('fails instead of silently truncating a bucket past the page cap', async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({
      name: `f${index}`
    }));
    // No total_count, and every page full: the count never proves the end.
    const get = vi.fn().mockResolvedValue({ data: page });
    const api = new TirDatasetApiClient({
      ...createStubTransport().transport,
      get
    });

    await expect(api.listObjects(31, undefined)).rejects.toMatchObject({
      code: 'TIR_DATASET_LIST_TOO_LARGE'
    });
  });
});

describe('tir dataset object edges', () => {
  const notFound = () =>
    new AppError('TIR API request failed: Dataset not found', {
      apiErrors: 'Dataset not found',
      code: 'API_REQUEST_FAILED',
      httpStatus: 404
    });

  it('names the dataset when the delete or the link request is not found', async () => {
    const deleting = client({
      deleteObject: () => Promise.reject(notFound()),
      listObjects: vi.fn(() =>
        Promise.resolve([{ is_dir: false, name: 'logs/run.log' }])
      )
    });
    await expect(
      run(
        [
          'tir',
          'dataset',
          'object',
          'delete',
          '31',
          '--object-name',
          'logs/run.log',
          '--force'
        ],
        deleting
      )
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    await expect(
      run(
        [
          'tir',
          'dataset',
          'object',
          'download',
          '31',
          '--object-name',
          'train.csv',
          '--destination',
          join(await tempDir(), 'train.csv')
        ],
        client({ getObjectUrl: () => Promise.reject(notFound()) })
      )
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('treats a dataset with no status as not ready to empty', async () => {
    const { status: _status, ...noStatus } = EOS;
    await expect(
      run(
        ['tir', 'dataset', 'empty', '31', '--force'],
        client({ getDataset: () => Promise.resolve(noStatus) })
      )
    ).rejects.toMatchObject({ code: 'TIR_DATASET_NOT_READY' });
  });

  it('passes a non-API empty failure through', async () => {
    const boom = new Error('socket closed');
    await expect(
      run(
        ['tir', 'dataset', 'empty', '31', '--force'],
        client({ emptyDataset: () => Promise.reject(boom) })
      )
    ).rejects.toBe(boom);
  });

  it('reads a page that is not a list as empty', async () => {
    const api = new TirDatasetApiClient({
      ...createStubTransport().transport,
      get: vi.fn().mockResolvedValue({ data: null, total_count: 0 })
    });
    expect(await api.listObjects(31, '')).toEqual([]);
  });

  it('prints help when the object group is run without a command', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      await run(['tir', 'dataset', 'object'], client());
      expect(write).toHaveBeenCalledWith(
        expect.stringContaining('Usage: e2ectl tir dataset object')
      );
    } finally {
      write.mockRestore();
    }
  });
});
