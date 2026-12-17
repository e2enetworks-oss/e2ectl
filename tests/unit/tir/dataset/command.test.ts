import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  TirDatasetApiClient,
  type TirDatasetApiItem
} from '../../../../src/tir/dataset/index.js';
import { TirDatasetService } from '../../../../src/tir/dataset/service.js';
import type {
  TirBucketAvailability,
  TirDatasetObjectApiItem
} from '../../../../src/tir/dataset/types.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';
import { captureHelp } from '../../../helpers/capture-help.js';

const SECRET = 'S3CR3T-never-in-list';

const EOS: TirDatasetApiItem & { created_by: unknown } = {
  access_key: { access_key: 'AKTEST31', secret_key: SECRET },
  bucket: {
    bucket_name: 'imagenet-sub',
    endpoint: 'https://objectstore.example.test'
  },
  created_at: '2026-11-02T10:00:00Z',
  created_by: { email: 'acme@example.com', first_name: 'Acme' },
  encryption_enable: false,
  encryption_type: null,
  id: 31,
  is_mounted_on_another_node: true,
  name: 'imagenet-sub',
  status: 'OK',
  storage_type: 'managed'
};

const DISK: TirDatasetApiItem = {
  created_at: '2026-11-02T10:00:00Z',
  encryption_enable: false,
  id: 32,
  is_mounted_on_another_node: false,
  name: 'scratch',
  pvc: { disk_size: 100, volume_mode: 'Filesystem' },
  status: 'Pending',
  storage_type: 'pvc'
};

function datasetMocks() {
  return {
    checkBucketName: vi.fn((): Promise<TirBucketAvailability> =>
      Promise.resolve({ is_available: true })
    ),
    createDataset: vi.fn((): Promise<TirDatasetApiItem> =>
      Promise.resolve(EOS)
    ),
    deleteDataset: vi.fn(() => Promise.resolve()),
    deleteObject: vi.fn(() => Promise.resolve()),
    emptyDataset: vi.fn(() => Promise.resolve()),
    getDataset: vi.fn((): Promise<TirDatasetApiItem> => Promise.resolve(EOS)),
    getObjectUrl: vi.fn(() => Promise.resolve('http://127.0.0.1:9/never')),
    listDatasets: vi.fn(() =>
      Promise.resolve([
        EOS,
        DISK,
        { id: 33, name: 'fast', storage_type: 'pfs' }
      ] as TirDatasetApiItem[])
    ),
    listObjects: vi.fn((): Promise<TirDatasetObjectApiItem[]> =>
      Promise.resolve([])
    ),
    resizeDataset: vi.fn(() => Promise.resolve())
  };
}

async function createStore(location = 'Delhi'): Promise<ConfigStore> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-dataset-command-test')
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
  mocks = datasetMocks(),
  confirm?: (question: string) => Promise<boolean>,
  prompt?: (question: string) => Promise<string>
): Promise<{ stderr: string; stdout: string }> {
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      confirm: confirm ?? (() => Promise.resolve(false)),
      createTirDatasetClient: () => mocks,
      isInteractive: confirm !== undefined || prompt !== undefined,
      ...(prompt === undefined ? {} : { prompt }),
      stderr,
      stdout,
      store: await createStore()
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

const CREATE = ['tir', 'dataset', 'create'];

describe('tir dataset list and get', () => {
  it('never prints keys, secrets or the creator, in a table or JSON', async () => {
    for (const args of [
      ['tir', 'dataset', 'list'],
      ['--json', 'tir', 'dataset', 'list'],
      ['tir', 'dataset', 'get', '31'],
      ['--json', 'tir', 'dataset', 'get', '31']
    ]) {
      const { stdout } = await run(args);
      expect(stdout).not.toContain(SECRET);
      expect(stdout).not.toContain('AKTEST31');
      expect(stdout).not.toContain('access_key');
      expect(stdout).not.toContain('acme@example.com');
      expect(stdout).not.toContain('created_by');
    }
  });

  it('lists eos and disk datasets in the JSON contract, without PFS rows', async () => {
    const { stdout } = await run(['--json', 'tir', 'dataset', 'list']);

    expect(JSON.parse(stdout)).toEqual({
      action: 'list',
      items: [
        {
          bucket: 'imagenet-sub',
          created_at: '2026-11-02T10:00:00Z',
          encryption: 'none',
          endpoint: 'https://objectstore.example.test',
          id: 31,
          mount_path: '/datasets/imagenet-sub',
          mounted: true,
          name: 'imagenet-sub',
          size_gb: null,
          status: 'ok',
          type: 'eos',
          volume_mode: null
        },
        {
          bucket: null,
          created_at: '2026-11-02T10:00:00Z',
          encryption: 'none',
          endpoint: null,
          id: 32,
          mount_path: '/datasets/scratch',
          mounted: false,
          name: 'scratch',
          size_gb: 100,
          status: 'pending',
          type: 'disk',
          volume_mode: 'filesystem'
        }
      ]
    });
  });

  it('heads the mounted column On container', async () => {
    const { stdout } = await run(['tir', 'dataset', 'list']);

    expect(stdout).toContain('On container');
    expect(stdout).not.toContain('Mounted');
  });

  it('filters by --type', async () => {
    const { stdout } = await run([
      '--json',
      'tir',
      'dataset',
      'list',
      '--type',
      'disk'
    ]);

    expect(
      (JSON.parse(stdout) as { items: { id: number }[] }).items.map(
        (item) => item.id
      )
    ).toEqual([32]);
  });

  it('says when a dataset does not exist', async () => {
    const mocks = datasetMocks();
    mocks.getDataset.mockRejectedValueOnce(
      new AppError('TIR API request failed: Dataset not found', {
        apiErrors: 'Dataset not found',
        code: 'API_REQUEST_FAILED',
        httpStatus: 404
      })
    );

    await expect(
      run(['tir', 'dataset', 'get', '99'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Dataset 99 was not found.'
    });
  });
});

describe('tir dataset create', () => {
  it('sends the eos name as the bucket name after checking it is free', async () => {
    const mocks = datasetMocks();
    await run([...CREATE, '--name', 'imagenet-sub', '--type', 'eos'], mocks);

    expect(mocks.checkBucketName).toHaveBeenCalledWith('imagenet-sub');
    expect(mocks.createDataset).toHaveBeenCalledWith({
      bucket_name: 'imagenet-sub',
      encryption_enable: false,
      name: 'imagenet-sub',
      storage_type: 'managed'
    });
  });

  it('sends the encryption type for encrypted eos in Delhi', async () => {
    const mocks = datasetMocks();
    await run(
      [...CREATE, '--name', 'secure', '--type', 'eos', '--encryption', 'sse-c'],
      mocks
    );

    expect(mocks.createDataset).toHaveBeenCalledWith(
      expect.objectContaining({
        encryption_enable: true,
        encryption_type: 'sse-c'
      })
    );
  });

  it('stops when the bucket name is taken', async () => {
    const mocks = datasetMocks();
    mocks.checkBucketName.mockResolvedValueOnce({
      is_available: false,
      reason: 'Bucket already exists'
    });

    await expect(
      run([...CREATE, '--name', 'imagenet-sub', '--type', 'eos'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_NAME_TAKEN',
      exitCode: 1,
      message: 'Bucket name "imagenet-sub" is taken: Bucket already exists.'
    });
    expect(mocks.createDataset).not.toHaveBeenCalled();
  });

  it('goes ahead when the name check itself fails with a 412', async () => {
    const mocks = datasetMocks();
    mocks.checkBucketName.mockRejectedValueOnce(
      new AppError('TIR API request failed: x', {
        code: 'API_REQUEST_FAILED',
        httpStatus: 412
      })
    );

    await run([...CREATE, '--name', 'imagenet-sub', '--type', 'eos'], mocks);
    expect(mocks.createDataset).toHaveBeenCalled();
  });

  it('always sends encryption_enable: false for a plain disk, true with the type for sse-kms', async () => {
    const mocks = datasetMocks();
    await run(
      [...CREATE, '--name', 'scratch', '--type', 'disk', '--size', '100'],
      mocks
    );

    expect(mocks.checkBucketName).not.toHaveBeenCalled();
    expect(mocks.createDataset).toHaveBeenCalledWith({
      encryption_enable: false,
      name: 'scratch',
      pvc: {
        disk_size: 100,
        pvc_type: 'custom_pvc',
        volume_mode: 'Filesystem'
      },
      storage_type: 'pvc'
    });

    await run(
      [
        ...CREATE,
        '--name',
        'secure',
        '--type',
        'disk',
        '--size',
        '100',
        '--encryption',
        'sse-kms'
      ],
      mocks
    );
    expect(mocks.createDataset).toHaveBeenLastCalledWith({
      encryption_enable: true,
      encryption_type: 'sse-kms',
      name: 'secure',
      pvc: {
        disk_size: 100,
        pvc_type: 'custom_pvc',
        volume_mode: 'Filesystem'
      },
      storage_type: 'pvc'
    });
  });

  it('creates a block disk unencrypted', async () => {
    const mocks = datasetMocks();
    await run(
      [
        ...CREATE,
        '--name',
        'vmdisk',
        '--type',
        'disk',
        '--size',
        '100',
        '--volume-mode',
        'block'
      ],
      mocks
    );

    expect(mocks.createDataset).toHaveBeenCalledWith(
      expect.objectContaining({
        encryption_enable: false,
        pvc: expect.objectContaining({ volume_mode: 'Block' }) as unknown
      })
    );
  });

  it.each([
    [['--name', 'ab', '--type', 'eos']],
    [['--name', 'Bad', '--type', 'disk', '--size', '100']],
    [['--name', 'scratch', '--type', 'disk']],
    [['--name', 'scratch', '--type', 'disk', '--size', '9']],
    [['--name', 'scratch', '--type', 'eos', '--size', '100']],
    [
      [
        '--name',
        'vmdisk',
        '--type',
        'disk',
        '--size',
        '100',
        '--volume-mode',
        'block',
        '--encryption',
        'sse-kms'
      ]
    ],
    [
      [
        '--name',
        'scratch',
        '--type',
        'disk',
        '--size',
        '100',
        '--encryption',
        'sse-c'
      ]
    ]
  ])('refuses %j before calling E2E', async (args) => {
    const mocks = datasetMocks();

    await expect(run([...CREATE, ...args], mocks)).rejects.toMatchObject({
      exitCode: 2
    });
    expect(mocks.checkBucketName).not.toHaveBeenCalled();
    expect(mocks.createDataset).not.toHaveBeenCalled();
  });

  it('offers object storage encryption in Delhi only', async () => {
    const mocks = datasetMocks();

    await expect(
      createProgram(
        createTestRuntime({
          createTirDatasetClient: () => mocks,
          store: await createStore('Chennai')
        })
      ).parseAsync([
        'node',
        'e2ectl',
        ...CREATE,
        '--name',
        'secure',
        '--type',
        'eos',
        '--encryption',
        'sse-kms'
      ])
    ).rejects.toMatchObject({
      exitCode: 2,
      message:
        'Object storage encryption is offered in Delhi only. Use --location Delhi.'
    });
    expect(mocks.createDataset).not.toHaveBeenCalled();
  });

  it('adds the reuse hint to a taken storage name', async () => {
    const mocks = datasetMocks();
    mocks.createDataset.mockRejectedValueOnce(
      new AppError('TIR API request failed: name: x', {
        apiErrors: {
          name: ['Storage with this name already exists in this project']
        },
        code: 'API_REQUEST_FAILED',
        httpStatus: 400
      })
    );

    await expect(
      run(
        [...CREATE, '--name', 'scratch', '--type', 'disk', '--size', '100'],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_NAME_TAKEN',
      suggestion: expect.stringContaining(
        'Names of deleted datasets cannot be reused.'
      ) as unknown
    });
  });
});

describe('tir dataset create --wait', () => {
  async function createService(mocks: ReturnType<typeof datasetMocks>) {
    const progress: string[] = [];
    const service = new TirDatasetService({
      confirm: () => Promise.resolve(true),
      createTirDatasetClient: () => mocks,
      isInteractive: false,
      pollIntervalMs: 1,
      progress: (line) => progress.push(line),
      prompt: () => Promise.resolve(''),
      store: await createStore(),
      transferProgress: undefined
    });
    return { progress, service };
  }

  it('waits from pending to ok and keeps the secret out', async () => {
    const mocks = datasetMocks();
    mocks.getDataset
      .mockResolvedValueOnce({ ...EOS, status: 'Pending' })
      .mockResolvedValueOnce(EOS);
    const { progress, service } = await createService(mocks);

    const result = await service.create({
      encryption: 'none',
      name: 'imagenet-sub',
      type: 'eos',
      wait: true,
      waitTimeout: '1m'
    });

    expect(result).toMatchObject({ items: [{ status: 'ok' }], waited: true });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(progress).toEqual(['Dataset 31: pending\n', 'Dataset 31: ok\n']);
  });

  it('stops with exit 1 when the dataset ends in error', async () => {
    const mocks = datasetMocks();
    mocks.getDataset.mockResolvedValueOnce({ ...EOS, status: 'error' });
    const { service } = await createService(mocks);

    await expect(
      service.create({
        encryption: 'none',
        name: 'imagenet-sub',
        type: 'eos',
        wait: true,
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_FAILED',
      doneIds: [31],
      exitCode: 1
    });
  });

  const createEos = (service: TirDatasetService, waitTimeout = '1m') =>
    service.create({
      encryption: 'none',
      name: 'imagenet-sub',
      type: 'eos',
      wait: true,
      waitTimeout
    });
  const networkError = () =>
    new AppError('network down', { code: 'API_NETWORK_ERROR', exitCode: 5 });

  it('exits 1 with the id when the wait reads keep failing', async () => {
    const mocks = datasetMocks();
    mocks.getDataset.mockRejectedValue(networkError());
    const { service } = await createService(mocks);

    await expect(createEos(service)).rejects.toMatchObject({
      code: 'WAIT_CHECK_FAILED',
      doneIds: [31],
      exitCode: 1
    });
    expect(mocks.getDataset).toHaveBeenCalledTimes(4);
  });

  it('tries again when a read fails its status sync once', async () => {
    const mocks = datasetMocks();
    mocks.getDataset
      .mockRejectedValueOnce(
        new AppError(
          'TIR API request failed: Unable to fetch dataset details',
          {
            apiErrors: 'Unable to fetch dataset details',
            code: 'API_REQUEST_FAILED',
            httpStatus: 412
          }
        )
      )
      .mockResolvedValueOnce(EOS);
    const { progress, service } = await createService(mocks);

    await expect(createEos(service)).resolves.toMatchObject({ waited: true });
    expect(
      progress.filter((line) => line.includes('check failed'))
    ).toHaveLength(1);
  });

  it('puts the id on a timeout', async () => {
    const mocks = datasetMocks();
    mocks.getDataset.mockResolvedValue({ ...EOS, status: 'Pending' });
    const { service } = await createService(mocks);

    await expect(createEos(service, '1s')).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      doneIds: [31],
      exitCode: 1
    });
  });
});

describe('tir dataset resize, delete and credential get', () => {
  it('grows a disk and notes the VM step for block disks', async () => {
    const mocks = datasetMocks();
    const block = {
      ...DISK,
      pvc: { disk_size: 100, volume_mode: 'Block' },
      status: 'OK'
    };
    mocks.getDataset.mockResolvedValueOnce(block).mockResolvedValueOnce({
      ...block,
      pvc: { disk_size: 200, volume_mode: 'Block' }
    });

    const { stderr, stdout } = await run(
      ['--json', 'tir', 'dataset', 'resize', '32', '--size', '200'],
      mocks
    );

    expect(mocks.resizeDataset).toHaveBeenCalledWith(32, 200);
    expect(JSON.parse(stdout)).toMatchObject({
      changed: true,
      dataset_id: 32,
      item: { size_gb: 200, volume_mode: 'block' },
      waited: false,
      warnings: [expect.stringContaining('detach the disk') as unknown]
    });
    expect(stderr).toBe('');
  });

  it('exits 1 with the id when the re-read after a resize fails', async () => {
    const mocks = datasetMocks();
    mocks.getDataset
      .mockResolvedValueOnce({ ...DISK, status: 'OK' })
      .mockRejectedValueOnce(
        new AppError('network down', { code: 'API_NETWORK_ERROR', exitCode: 5 })
      );

    await expect(
      run(['tir', 'dataset', 'resize', '32', '--size', '200'], mocks)
    ).rejects.toMatchObject({
      code: 'API_NETWORK_ERROR',
      doneIds: [32],
      exitCode: 1
    });
    expect(mocks.resizeDataset).toHaveBeenCalledWith(32, 200);
  });

  it('refuses to resize object storage or shrink a disk', async () => {
    const mocks = datasetMocks();
    await expect(
      run(['tir', 'dataset', 'resize', '31', '--size', '200'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_DATASET_NOT_DISK' });

    mocks.getDataset.mockResolvedValueOnce(DISK);
    await expect(
      run(['tir', 'dataset', 'resize', '32', '--size', '50'], mocks)
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: '--size must be larger than 100 GB.'
    });
    expect(mocks.resizeDataset).not.toHaveBeenCalled();
  });

  it('says what an eos delete takes with it', async () => {
    const mocks = datasetMocks();
    const questions: string[] = [];

    const { stdout } = await run(
      ['tir', 'dataset', 'delete', '31'],
      mocks,
      undefined,
      (question) => {
        questions.push(question);
        return Promise.resolve('imagenet');
      }
    );

    expect(questions[0]).toContain('its bucket imagenet-sub');
    // As in the console, the dataset name is typed; anything else cancels.
    expect(questions[0]).toMatch(
      /\nType the dataset name to confirm \(.+\): $/u
    );
    expect(stdout).toBe('Deletion cancelled.\n');
    expect(mocks.deleteDataset).not.toHaveBeenCalled();
  });

  it('deletes once the dataset name is typed', async () => {
    const mocks = datasetMocks();
    const dataset = (await mocks.getDataset()) as { name: string };

    await run(['tir', 'dataset', 'delete', '31'], mocks, undefined, () =>
      Promise.resolve(` ${dataset.name} `)
    );

    expect(mocks.deleteDataset).toHaveBeenCalledWith(31);
  });

  it('names what uses a dataset even when the filter hid the sentence', async () => {
    const mocks = datasetMocks();
    const text =
      "Cannot delete dataset as it is being used by Containers or VMs: 'workflow'";
    mocks.deleteDataset.mockRejectedValueOnce(
      new AppError('TIR refused the request.', {
        apiErrors: text,
        code: 'API_REQUEST_FAILED',
        httpStatus: 412
      })
    );
    await expect(
      run(['tir', 'dataset', 'delete', '31', '--force'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_DATASET_IN_USE', message: text });
  });

  it('passes the in-use text through with its own code', async () => {
    const mocks = datasetMocks();
    mocks.deleteDataset.mockRejectedValueOnce(
      new AppError(
        "TIR API request failed: Cannot delete dataset as it is being used by notebooks: 'nb-1'",
        {
          apiErrors:
            "Cannot delete dataset as it is being used by notebooks: 'nb-1'",
          code: 'API_REQUEST_FAILED',
          httpStatus: 412
        }
      )
    );

    await expect(
      run(['tir', 'dataset', 'delete', '31', '--force'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_IN_USE',
      message: expect.stringContaining("'nb-1'") as unknown
    });
  });

  it('reports a delete that is still settling as busy, exit 1', async () => {
    const mocks = datasetMocks();
    mocks.deleteDataset.mockRejectedValueOnce(
      new AppError('TIR API request failed: deletion failed', {
        apiErrors: 'deletion failed',
        code: 'API_REQUEST_FAILED',
        httpStatus: 412
      })
    );

    await expect(
      run(['tir', 'dataset', 'delete', '31', '--force'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_BUSY',
      exitCode: 1,
      message: 'Dataset 31 could not be deleted yet.',
      suggestion: expect.stringContaining(
        '`e2ectl tir dataset get 31` shows `mounted`'
      ) as unknown
    });
  });

  it('prints the upload key only from credential get', async () => {
    const { stdout } = await run([
      '--json',
      'tir',
      'dataset',
      'credential',
      'get',
      '31'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'credential-get',
      dataset_id: 31,
      item: {
        access_key: 'AKTEST31',
        bucket: 'imagenet-sub',
        endpoint: 'https://objectstore.example.test',
        secret_key: SECRET
      }
    });

    const human = await run(['tir', 'dataset', 'credential', 'get', '31']);
    expect(human.stdout).toContain(`Secret key: ${SECRET}`);
    const next = human.stdout
      .split('\n')
      .find((line) => line.startsWith('Next:'));
    expect(next).toBe(
      'Next: mc alias set dataset-31 https://objectstore.example.test'
    );
  });

  it('fails for good, exit 1, when E2E returns no upload key', async () => {
    const mocks = datasetMocks();
    mocks.getDataset.mockResolvedValueOnce({ ...EOS, access_key: null });

    await expect(
      run(['tir', 'dataset', 'credential', 'get', '31'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_KEY_UNREADABLE',
      exitCode: 1,
      suggestion: expect.stringContaining(
        'a dataset that is still pending has no key yet'
      ) as unknown
    });
  });

  it('has no upload key for a disk', async () => {
    const mocks = datasetMocks();
    mocks.getDataset.mockResolvedValueOnce(DISK);

    await expect(
      run(['tir', 'dataset', 'credential', 'get', '32'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_DATASET_NO_KEY',
      exitCode: 1,
      suggestion:
        'Copy data in from a container that mounts it at /datasets/scratch.'
    });
  });
});

describe('tir dataset on a PFS row', () => {
  it.each([
    [['get', '33']],
    [['delete', '33', '--force']],
    [['resize', '33', '--size', '200']],
    [['credential', 'get', '33']]
  ])('refuses %j and sends no write', async (args) => {
    const mocks = datasetMocks();
    mocks.getDataset.mockResolvedValue({
      id: 33,
      name: 'fast',
      storage_type: 'pfs'
    });

    await expect(run(['tir', 'dataset', ...args], mocks)).rejects.toMatchObject(
      {
        code: 'TIR_NOT_FOUND',
        exitCode: 1,
        message: 'Dataset 33 is a PFS.',
        suggestion:
          'Find it with `e2ectl tir pfs list`; its PFS ID is not the dataset ID.'
      }
    );
    expect(mocks.deleteDataset).not.toHaveBeenCalled();
    expect(mocks.resizeDataset).not.toHaveBeenCalled();
  });
});

describe('TirDatasetApiClient', () => {
  it('checks a bucket name in the query and resizes with a pvc body', async () => {
    const { calls, transport } = createStubTransport({ is_available: true });
    const client = new TirDatasetApiClient(transport);

    await client.checkBucketName('imagenet-sub');
    await client.resizeDataset(32, 200);

    expect(calls).toEqual([
      {
        method: 'GET',
        options: { query: { bucket_name: 'imagenet-sub' } },
        path: '/datasets/bucket-name-availability/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { pvc: { disk_size: 200 } },
          method: 'PUT',
          path: '/datasets/32/'
        }
      }
    ]);
  });
});

describe('tir dataset command output extras', () => {
  it('prints wait progress on stderr', async () => {
    const mocks = datasetMocks();
    mocks.getDataset.mockResolvedValue(EOS);

    const { stderr } = await run(
      [...CREATE, '--name', 'imagenet-sub', '--type', 'eos', '--wait'],
      mocks
    );

    expect(stderr).toContain('Dataset 31: ok');
  });

  it('says when a resize changes nothing', async () => {
    const mocks = datasetMocks();
    mocks.getDataset.mockResolvedValue({ ...DISK, status: 'OK' });

    const { stderr } = await run(
      ['tir', 'dataset', 'resize', '32', '--size', '100'],
      mocks
    );

    expect(stderr).toContain('Dataset 32 is already 100 GB; nothing changed.');
    expect(mocks.resizeDataset).not.toHaveBeenCalled();
  });

  it('prints resize warnings on stderr outside JSON', async () => {
    const mocks = datasetMocks();
    mocks.getDataset
      .mockResolvedValueOnce({
        ...DISK,
        pvc: { disk_size: 100, volume_mode: 'Block' },
        status: 'OK'
      })
      .mockResolvedValueOnce({
        ...DISK,
        pvc: { disk_size: 200, volume_mode: 'Block' },
        status: 'OK'
      });

    const { stderr } = await run(
      ['tir', 'dataset', 'resize', '32', '--size', '200'],
      mocks
    );

    expect(stderr).toContain('detach the disk');
  });

  it('prints help for the dataset and credential groups', async () => {
    for (const path of ['dataset', 'dataset credential']) {
      expect(
        await captureHelp(() => run(['tir', ...path.split(' ')]))
      ).toContain(`Usage: e2ectl tir ${path}`);
    }
  });
});

describe('tir dataset failure paths', () => {
  it('passes a non-API list failure through', async () => {
    const mocks = datasetMocks();
    const boom = new Error('socket closed');
    mocks.listDatasets.mockRejectedValue(boom);

    await expect(run(['tir', 'dataset', 'list'], mocks)).rejects.toBe(boom);
  });

  it('passes a non-API resize failure through', async () => {
    const mocks = datasetMocks();
    const boom = new Error('socket closed');
    mocks.getDataset.mockResolvedValue({ ...DISK, status: 'OK' });
    mocks.resizeDataset.mockRejectedValue(boom);

    await expect(
      run(['tir', 'dataset', 'resize', '32', '--size', '200'], mocks)
    ).rejects.toBe(boom);
  });

  it('deletes a disk and an eos dataset with their own question', async () => {
    const disk = datasetMocks();
    disk.getDataset.mockResolvedValue({ ...DISK, status: 'OK' });
    const diskOut = await run(
      ['--json', 'tir', 'dataset', 'delete', '32', '--force'],
      disk
    );
    expect(JSON.parse(diskOut.stdout)).toMatchObject({
      action: 'delete',
      cancelled: false
    });

    const eos = datasetMocks();
    eos.getDataset.mockResolvedValue({ ...EOS, storage_type: 'e2e_s3' });
    const eosOut = await run(
      ['--json', 'tir', 'dataset', 'delete', '31', '--force'],
      eos
    );
    expect(JSON.parse(eosOut.stdout)).toMatchObject({
      action: 'delete',
      cancelled: false
    });
  });

  it('passes a non-412 bucket name check failure through', async () => {
    const mocks = datasetMocks();
    const boom = new Error('socket closed');
    mocks.checkBucketName.mockRejectedValue(boom);

    await expect(
      run([...CREATE, '--name', 'imagenet-sub', '--type', 'eos'], mocks)
    ).rejects.toBe(boom);
  });

  it('maps a failed creation and missing credit to their codes', async () => {
    const failed = datasetMocks();
    failed.createDataset.mockRejectedValue(
      new AppError('creation failed', {
        apiErrors: 'creation failed',
        code: 'API_REQUEST_FAILED',
        httpStatus: 500
      })
    );
    await expect(
      run([...CREATE, '--name', 'imagenet-sub', '--type', 'eos'], failed)
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });

    const unknown = datasetMocks();
    unknown.createDataset.mockRejectedValue(
      new AppError('failed', {
        apiErrors: 'Storage with this name already exists',
        code: 'TIR_WRITE_UNCERTAIN',
        httpStatus: 500
      })
    );
    await expect(
      run([...CREATE, '--name', 'imagenet-sub', '--type', 'eos'], unknown)
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });

    const credit = datasetMocks();
    credit.createDataset.mockRejectedValue(
      new AppError('Insufficient Credits', {
        apiErrors: 'Insufficient Credits',
        code: 'API_REQUEST_FAILED',
        httpStatus: 400
      })
    );
    await expect(
      run([...CREATE, '--name', 'imagenet-sub', '--type', 'eos'], credit)
    ).rejects.toMatchObject({ code: 'TIR_INSUFFICIENT_CREDIT' });
  });
});
