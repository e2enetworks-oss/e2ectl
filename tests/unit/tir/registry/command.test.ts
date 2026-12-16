import { Command, CommanderError } from 'commander';

import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  buildImageRef,
  TirRegistryApiClient
} from '../../../../src/tir/registry/index.js';
import type {
  TirRegistryApiArtifact,
  TirRegistryRepositoryPage,
  TirRegistrySecret
} from '../../../../src/tir/registry/types.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const PASSWORD = 'robot-pass-never-in-list';
const DIGEST = 'sha256:1111aaaa';

const REGISTRY = {
  id: 12,
  location: 'Delhi',
  namespace: 'teamimages1',
  namespace_size: 1.25,
  registry_endpoint: 'registry.example.test',
  username: 'robot$teamimages1+ci'
};

const ARTIFACTS: TirRegistryApiArtifact[] = [
  {
    digest: DIGEST,
    push_time: '2026-11-01T10:00:00Z',
    size: 812.5,
    tags: [
      { name: '1.4', push_time: '2026-11-01T10:00:00Z' },
      { name: 'latest', push_time: '2026-11-01T10:05:00Z' }
    ]
  },
  { digest: 'sha256:2222bbbb', push_time: '2026-10-01T10:00:00Z', size: 700 }
];

function registryMocks() {
  return {
    createRegistry: vi.fn(() => Promise.resolve(REGISTRY)),
    deleteArtifact: vi.fn(() => Promise.resolve()),
    deleteRegistry: vi.fn(() => Promise.resolve()),
    deleteRepository: vi.fn(() => Promise.resolve()),
    getRegistry: vi.fn(() => Promise.resolve(REGISTRY)),
    getSecret: vi.fn((): Promise<TirRegistrySecret> =>
      Promise.resolve({ password: PASSWORD, username: 'robot$teamimages1+ci' })
    ),
    listArtifacts: vi.fn(() => Promise.resolve(ARTIFACTS)),
    listImageApps: vi.fn(() =>
      Promise.resolve([
        { id: 3, is_ssh_required: false, name: 'jupyter_labs' },
        { id: 5, is_ssh_required: true, name: 'base_os' }
      ])
    ),
    listRegistries: vi.fn(() => Promise.resolve([REGISTRY])),
    listRepositories: vi.fn((): Promise<TirRegistryRepositoryPage> =>
      Promise.resolve({ repositories: [], totalCount: 0 })
    )
  };
}

async function run(
  args: string[],
  mocks = registryMocks(),
  confirm?: (question: string) => Promise<boolean>,
  stderr = new MemoryWriter(),
  typed: string | ((question: string) => Promise<string>) = ''
): Promise<string> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-registry-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      confirm: confirm ?? (() => Promise.resolve(false)),
      createTirRegistryClient: () => mocks,
      isInteractive: confirm !== undefined,
      prompt: typeof typed === 'string' ? () => Promise.resolve(typed) : typed,
      stderr,
      stdout,
      store
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return stdout.buffer;
}

function prepareProgramForHelp(program: Command): void {
  program.exitOverride();

  for (const childCommand of program.commands) {
    prepareProgramForHelp(childCommand);
  }
}

async function renderHelp(args: string[]): Promise<string> {
  const program = createProgram(createTestRuntime());
  prepareProgramForHelp(program);
  const chunks: string[] = [];
  const stdoutSpy = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      chunks.push(String(chunk));
      return true;
    });

  try {
    await program.parseAsync(['node', 'e2ectl', ...args]);
  } catch (error: unknown) {
    stdoutSpy.mockRestore();

    if (
      !(error instanceof CommanderError) ||
      error.code !== 'commander.helpDisplayed'
    ) {
      throw error;
    }

    return chunks.join('');
  }

  stdoutSpy.mockRestore();
  return chunks.join('');
}

describe('tir registry', () => {
  it('lists registries in the JSON contract, without a password', async () => {
    const output = await run(['--json', 'tir', 'registry', 'list']);

    expect(JSON.parse(output)).toEqual({
      action: 'list',
      items: [
        {
          host: 'registry.example.test',
          id: 12,
          location: 'Delhi',
          name: 'teamimages1',
          size_gb: 1.25,
          username: 'robot$teamimages1+ci'
        }
      ]
    });
    expect(output).not.toContain(PASSWORD);
    expect(await run(['tir', 'registry', 'get', '12'])).not.toContain(PASSWORD);
  });

  it.each([
    'ab-',
    'a..b',
    `a1${'b'.repeat(39)}`,
    'abc1',
    'images',
    'Team1',
    'a__1b',
    '12345'
  ])('refuses the registry name %s before calling E2E', async (name) => {
    const mocks = registryMocks();

    await expect(
      run(
        ['tir', 'registry', 'create', '--name', name, '--username', 'ci'],
        mocks
      )
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(mocks.createRegistry).not.toHaveBeenCalled();
  });

  it('creates a registry', async () => {
    const mocks = registryMocks();
    const output = await run(
      [
        '--json',
        'tir',
        'registry',
        'create',
        '--name',
        'teamimages1',
        '--username',
        'ci'
      ],
      mocks
    );

    expect(mocks.createRegistry).toHaveBeenCalledWith({
      name: 'teamimages1',
      username: 'ci'
    });
    expect(JSON.parse(output)).toMatchObject({
      action: 'create',
      items: [{ id: 12 }],
      waited: false
    });
  });

  it('says the platform prefixes the username in registry create help', async () => {
    const help = await renderHelp(['tir', 'registry', 'create', '--help']);

    expect(help).toContain('platform adds a prefix');
    expect(help).toContain('registry credential get');
  });

  it('names a taken registry name', async () => {
    const mocks = registryMocks();
    mocks.createRegistry.mockRejectedValueOnce(
      new AppError('TIR API request failed: x', {
        apiErrors: 'Namespace name already exist. Use different namespace.',
        code: 'API_REQUEST_FAILED',
        httpStatus: 400
      })
    );

    await expect(
      run(
        [
          'tir',
          'registry',
          'create',
          '--name',
          'teamimages1',
          '--username',
          'ci'
        ],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_REGISTRY_NAME_TAKEN', exitCode: 1 });
  });

  it('keeps a create with an unknown result uncertain, whatever its text', async () => {
    const mocks = registryMocks();
    mocks.createRegistry.mockRejectedValueOnce(
      new AppError('failed', {
        apiErrors: 'Namespace name already exist. Use different namespace.',
        code: 'TIR_WRITE_UNCERTAIN',
        httpStatus: 500
      })
    );
    await expect(
      run(
        [
          'tir',
          'registry',
          'create',
          '--name',
          'teamimages1',
          '--username',
          'ci'
        ],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('hides an internal name in a registry host error', async () => {
    const mocks = registryMocks();
    mocks.getRegistry.mockRejectedValueOnce(
      new AppError('TIR refused the request.', {
        apiErrors: { code: 'X', message: 'namespace quota reached' },
        code: 'API_REQUEST_FAILED',
        httpStatus: 400
      })
    );
    await expect(
      run(['tir', 'registry', 'get', '12'], mocks)
    ).rejects.toMatchObject({ message: 'TIR refused the request.' });
  });

  it('says a registry is not in this location', async () => {
    const mocks = registryMocks();
    mocks.getRegistry.mockRejectedValueOnce(
      new AppError('TIR API request failed: x', {
        apiErrors: "Namespace doesn't exists.",
        code: 'API_REQUEST_FAILED',
        httpStatus: 400
      })
    );

    await expect(
      run(['tir', 'registry', 'get', '12'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Registry 12 was not found in Delhi.'
    });
  });

  it('prints the password only from credential get, with the docker login step', async () => {
    const json = await run([
      '--json',
      'tir',
      'registry',
      'credential',
      'get',
      '12'
    ]);
    expect(JSON.parse(json)).toEqual({
      action: 'credential-get',
      item: {
        host: 'registry.example.test',
        password: PASSWORD,
        username: 'robot$teamimages1+ci'
      },
      registry_id: 12
    });

    expect(await run(['tir', 'registry', 'credential', 'get', '12'])).toContain(
      'Next: docker login registry.example.test -u robot$teamimages1+ci --password-stdin   (paste the password above)'
    );
  });

  it('fails as retryable when the password could not be read', async () => {
    const mocks = registryMocks();
    mocks.getSecret.mockResolvedValueOnce({});

    await expect(
      run(['tir', 'registry', 'credential', 'get', '12'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_REGISTRY_SECRET_UNREADABLE',
      exitCode: 5
    });
  });

  it('fails for good when the registry has no host', async () => {
    const mocks = registryMocks();
    mocks.getRegistry.mockResolvedValueOnce({
      ...REGISTRY,
      registry_endpoint: ''
    });

    await expect(
      run(['tir', 'registry', 'credential', 'get', '12'], mocks)
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 1,
      message: 'E2E did not return the host for registry 12.'
    });
  });

  it('reads every repository page until total_count', async () => {
    const mocks = registryMocks();
    const page = (count: number, offset: number) =>
      Array.from({ length: count }, (_, index) => ({
        artifact_count: 1,
        name: `teamimages1/repo-${offset + index}`,
        pull_count: 0,
        update_time: '2026-11-01T10:00:00Z'
      }));
    mocks.listRepositories
      .mockResolvedValueOnce({ repositories: page(100, 0), totalCount: 130 })
      .mockResolvedValueOnce({ repositories: page(30, 100), totalCount: 130 });

    const output = JSON.parse(
      await run(
        ['--json', 'tir', 'registry', 'repository', 'list', '12'],
        mocks
      )
    ) as { items: { image: string; name: string }[]; registry_id: number };

    expect(mocks.listRepositories).toHaveBeenCalledTimes(2);
    expect(mocks.listRepositories).toHaveBeenLastCalledWith(12, 2, 100);
    expect(output.items).toHaveLength(130);
    expect(output.items[0]).toMatchObject({
      image: 'registry.example.test/teamimages1/repo-0',
      name: 'repo-0'
    });
    expect(output.registry_id).toBe(12);
  });

  it('lists one row per tag, with the digest-pinned image', async () => {
    const mocks = registryMocks();
    const output = JSON.parse(
      await run(
        [
          '--json',
          'tir',
          'registry',
          'tag',
          'list',
          '12',
          '--repository',
          'teamimages1/trainer'
        ],
        mocks
      )
    ) as unknown;

    expect(mocks.listArtifacts).toHaveBeenCalledWith(12, 'trainer');
    expect(output).toEqual({
      action: 'tag-list',
      items: [
        {
          digest: DIGEST,
          image: `registry.example.test/teamimages1/trainer@${DIGEST}`,
          pushed_at: '2026-11-01T10:00:00Z',
          size_mb: 812.5,
          tag: '1.4'
        },
        {
          digest: DIGEST,
          image: `registry.example.test/teamimages1/trainer@${DIGEST}`,
          pushed_at: '2026-11-01T10:05:00Z',
          size_mb: 812.5,
          tag: 'latest'
        },
        {
          digest: 'sha256:2222bbbb',
          image: 'registry.example.test/teamimages1/trainer@sha256:2222bbbb',
          pushed_at: '2026-10-01T10:00:00Z',
          size_mb: 700,
          tag: null
        }
      ],
      missing_images: null,
      registry_id: 12,
      repository: 'trainer',
      total_images: null
    });
  });

  it('says how many images the tag list leaves out', async () => {
    const list = ['tir', 'registry', 'tag', 'list', '12', '--repository'];
    const withCount = (count: number) => {
      const mocks = registryMocks();
      mocks.listRepositories.mockResolvedValue({
        repositories: [{ artifact_count: count, name: 'teamimages1/trainer' }],
        totalCount: 1
      });
      return mocks;
    };

    expect(
      JSON.parse(await run(['--json', ...list, 'trainer'], withCount(5)))
    ).toMatchObject({
      missing_images: 3,
      total_images: 5,
      warnings: [
        'Showing the newest 2 of 5 images; E2E does not list the 3 older ones.'
      ]
    });

    const stderr = new MemoryWriter();
    await run([...list, 'trainer'], withCount(3), undefined, stderr);
    expect(stderr.buffer).toBe(
      'Showing the newest 2 of 3 images; E2E does not list the 1 older one.\n'
    );

    const complete = JSON.parse(
      await run(['--json', ...list, 'trainer'], withCount(2))
    ) as object;
    expect(complete).toMatchObject({ missing_images: 0, total_images: 2 });
    expect(complete).not.toHaveProperty('warnings');

    const uncounted = registryMocks();
    uncounted.listRepositories.mockRejectedValue(new Error('no answer'));
    expect(
      JSON.parse(await run(['--json', ...list, 'trainer'], uncounted))
    ).toMatchObject({ missing_images: null, total_images: null });
  });

  it('names the sibling tags and tag-pinned containers before deleting a tag', async () => {
    const mocks = registryMocks();
    const questions: string[] = [];
    const typed = (question: string) => {
      questions.push(question);
      return Promise.resolve('1.4');
    };
    const args = [
      'tir',
      'registry',
      'tag',
      'delete',
      '12',
      '--repository',
      'trainer',
      '--tag',
      '1.4'
    ];

    // The console asks for the tag to be typed; any other answer cancels.
    expect(
      await run(args, mocks, () => Promise.resolve(true), undefined, 'latest')
    ).toContain('cancelled');
    expect(mocks.deleteArtifact).not.toHaveBeenCalled();

    const output = await run(
      args,
      mocks,
      () => Promise.resolve(true),
      undefined,
      typed
    );

    expect(questions[0]).toContain('Type the tag to confirm (1.4)');
    expect(questions[0]).toContain(
      'Its other tags go too: latest, and any older tag that tag list does not show.'
    );
    expect(questions[0]).toContain(
      'Containers started from trainer:1.4 by tag cannot restart after this.'
    );
    expect(mocks.deleteArtifact).toHaveBeenCalledWith(
      12,
      'trainer',
      DIGEST,
      '1.4'
    );
    expect(output).toBe('Deleted trainer:1.4 and its image.\n');
  });

  it('prints the sibling-tag warning on stderr in human mode', async () => {
    const stderr = new MemoryWriter();
    const output = await run(
      [
        'tir',
        'registry',
        'tag',
        'delete',
        '12',
        '--repository',
        'trainer',
        '--tag',
        '1.4',
        '--force'
      ],
      registryMocks(),
      undefined,
      stderr
    );

    expect(output).toBe('Deleted trainer:1.4 and its image.\n');
    expect(stderr.buffer).toBe(
      'Its other tags go too: latest, and any older tag that tag list does not show.\n'
    );
  });

  it('records the digest and the sibling tags in the tag-delete result', async () => {
    const args = [
      '--json',
      'tir',
      'registry',
      'tag',
      'delete',
      '12',
      '--repository',
      'trainer',
      '--force',
      '--tag'
    ];

    expect(JSON.parse(await run([...args, '1.4']))).toEqual({
      action: 'tag-delete',
      cancelled: false,
      digest: DIGEST,
      registry_id: 12,
      repository: 'trainer',
      tag: '1.4',
      waited: false,
      warnings: [
        'Its other tags go too: latest, and any older tag that tag list does not show.'
      ]
    });

    const single = registryMocks();
    single.listArtifacts.mockResolvedValueOnce([
      { digest: DIGEST, tags: [{ name: '1.4' }] }
    ]);
    const alone = JSON.parse(await run([...args, '1.4'], single)) as object;
    expect(alone).toMatchObject({ digest: DIGEST });
    expect(alone).not.toHaveProperty('warnings');
  });

  it('refuses an unknown repository before asking and sends no delete', async () => {
    const mocks = registryMocks();
    mocks.listRepositories.mockResolvedValueOnce({
      repositories: [{ name: 'teamimages1/trainer' }],
      totalCount: 1
    });
    const confirm = vi.fn(() => Promise.resolve(true));

    await expect(
      run(
        [
          'tir',
          'registry',
          'repository',
          'delete',
          '12',
          '--repository',
          'trainr'
        ],
        mocks,
        confirm
      )
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'Repository trainr was not found in registry 12.'
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(mocks.deleteRepository).not.toHaveBeenCalled();
  });

  it('deletes a repository that exists, by its short or full name', async () => {
    const mocks = registryMocks();
    mocks.listRepositories.mockResolvedValue({
      repositories: [{ name: 'teamimages1/trainer' }],
      totalCount: 1
    });

    expect(
      await run(
        [
          'tir',
          'registry',
          'repository',
          'delete',
          '12',
          '--repository',
          'teamimages1/trainer',
          '--force'
        ],
        mocks
      )
    ).toBe('Deleted repository trainer.\n');
    expect(mocks.deleteRepository).toHaveBeenCalledWith(12, 'trainer');
  });

  it('deletes a repository once its full name is typed, as the console shows it', async () => {
    const mocks = registryMocks();
    mocks.listRepositories.mockResolvedValue({
      repositories: [{ name: 'teamimages1/trainer' }],
      totalCount: 1
    });
    const args = [
      'tir',
      'registry',
      'repository',
      'delete',
      '12',
      '--repository',
      'trainer'
    ];
    const asked = () => Promise.resolve(true);

    expect(await run(args, mocks, asked, undefined, 'trainer')).toContain(
      'cancelled'
    );
    expect(mocks.deleteRepository).not.toHaveBeenCalled();

    await run(args, mocks, asked, undefined, 'teamimages1/trainer');
    expect(mocks.deleteRepository).toHaveBeenCalledWith(12, 'trainer');
  });

  it('refuses an unknown tag before asking', async () => {
    const mocks = registryMocks();

    await expect(
      run(
        [
          'tir',
          'registry',
          'tag',
          'delete',
          '12',
          '--repository',
          'trainer',
          '--tag',
          '9.9',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND', exitCode: 1 });
    expect(mocks.deleteArtifact).not.toHaveBeenCalled();
  });

  it('starts a registry delete and needs --force without a terminal', async () => {
    const mocks = registryMocks();
    await expect(
      run(['tir', 'registry', 'delete', '12'], mocks)
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });

    const output = await run(
      ['--json', 'tir', 'registry', 'delete', '12', '--force'],
      mocks
    );
    expect(JSON.parse(output)).toEqual({
      action: 'delete',
      cancelled: false,
      message: 'Deletion started',
      registry_id: 12,
      waited: false
    });
  });

  it('deletes a registry once its name is typed, and cancels on any other answer', async () => {
    const mocks = registryMocks();
    const asked = () => Promise.resolve(true);

    expect(
      await run(
        ['tir', 'registry', 'delete', '12'],
        mocks,
        asked,
        undefined,
        'teamimages'
      )
    ).toBe('Deletion cancelled.\n');
    expect(mocks.deleteRegistry).not.toHaveBeenCalled();

    await run(
      ['tir', 'registry', 'delete', '12'],
      mocks,
      asked,
      undefined,
      'teamimages1'
    );
    expect(mocks.deleteRegistry).toHaveBeenCalledWith(12);
  });
});

const PINNED = `sha256:${'a'.repeat(64)}`;

describe('buildImageRef', () => {
  it('pins the tag to its digest and picks the base OS app', async () => {
    const mocks = registryMocks();

    await expect(
      buildImageRef(mocks, 12, 'trainer:1.4', false)
    ).resolves.toEqual({
      ref: {
        app_id: 5,
        e2e_registry_image_url: `registry.example.test/teamimages1/trainer@${DIGEST}`,
        registry_namespace_id: 12
      },
      sshRequired: true
    });
  });

  it('picks the JupyterLab app with jupyterlab', async () => {
    await expect(
      buildImageRef(registryMocks(), 12, 'trainer:latest', true)
    ).resolves.toMatchObject({ ref: { app_id: 3 }, sshRequired: false });
  });

  it('resolves a short digest reference to the full image from the tag list', async () => {
    const mocks = registryMocks();
    mocks.listArtifacts.mockResolvedValueOnce([
      { digest: PINNED, tags: [{ name: 'pinned' }] }
    ]);

    await expect(
      buildImageRef(mocks, 12, `trainer@${PINNED}`, false)
    ).resolves.toEqual({
      ref: {
        app_id: 5,
        e2e_registry_image_url: `registry.example.test/teamimages1/trainer@${PINNED}`,
        registry_namespace_id: 12
      },
      sshRequired: true
    });
    expect(mocks.listArtifacts).toHaveBeenCalledWith(12, 'trainer');
  });

  it('accepts the full digest reference that tag list prints', async () => {
    const mocks = registryMocks();
    mocks.listArtifacts.mockResolvedValueOnce([
      { digest: PINNED, tags: [{ name: 'pinned' }] }
    ]);

    await expect(
      buildImageRef(
        mocks,
        12,
        `registry.example.test/teamimages1/trainer@${PINNED}`,
        false
      )
    ).resolves.toMatchObject({
      ref: {
        e2e_registry_image_url: `registry.example.test/teamimages1/trainer@${PINNED}`
      }
    });
  });

  it.each([
    'trainer@sha256:abc123',
    `trainer@sha256:${'a'.repeat(63)}`,
    `trainer@sha256:${'A'.repeat(64)}`,
    `trainer:1.4@sha256:${'a'.repeat(64)}`,
    `@sha256:${'a'.repeat(64)}`,
    'trainer@sha256:'
  ])(
    'refuses the malformed digest reference %s with no call',
    async (value) => {
      const mocks = registryMocks();

      await expect(
        buildImageRef(mocks, 12, value, false)
      ).rejects.toMatchObject({
        code: 'USAGE',
        exitCode: 2
      });
      expect(mocks.getRegistry).not.toHaveBeenCalled();
      expect(mocks.listArtifacts).not.toHaveBeenCalled();
      expect(mocks.listImageApps).not.toHaveBeenCalled();
    }
  );

  it('refuses a digest reference from another registry before reading tags', async () => {
    const mocks = registryMocks();

    await expect(
      buildImageRef(mocks, 12, `docker.io/someone/trainer@${PINNED}`, false)
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(mocks.listArtifacts).not.toHaveBeenCalled();
    expect(mocks.listImageApps).not.toHaveBeenCalled();
  });

  it('stops on an unknown digest, and on a value with no tag', async () => {
    const mocks = registryMocks();

    await expect(
      buildImageRef(mocks, 12, `trainer@${PINNED}`, false)
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: `Digest ${PINNED} was not found in trainer.`
    });
    await expect(
      buildImageRef(mocks, 12, 'trainer:9.9', false)
    ).rejects.toMatchObject({
      exitCode: 1,
      message: 'Tag 9.9 was not found in trainer.'
    });
    await expect(
      buildImageRef(mocks, 12, 'trainer', false)
    ).rejects.toMatchObject({
      exitCode: 2
    });
    expect(mocks.listImageApps).not.toHaveBeenCalled();
  });
});

describe('TirRegistryApiClient', () => {
  it('treats data: {} as no repositories and no tags', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirRegistryApiClient(transport);

    await expect(client.listRepositories(12, 1, 100)).resolves.toEqual({
      repositories: [],
      totalCount: 0
    });
    await expect(client.listArtifacts(12, 'trainer')).resolves.toEqual([]);
    await expect(client.getSecret(12)).resolves.toEqual({});
    expect(calls[0]).toEqual({
      method: 'GET',
      options: { query: { page: '1', page_size: '100' } },
      path: '/container_registry/12/namespace-repository/'
    });
  });

  it('always sends the repository name on delete', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirRegistryApiClient(transport);

    await client.deleteRepository(12, 'trainer');
    await client.deleteArtifact(12, 'trainer', DIGEST, '1.4');

    expect(calls).toEqual([
      {
        method: 'DELETE',
        options: { query: { repository_name: 'trainer' } },
        path: '/container_registry/12/namespace-repository/'
      },
      {
        method: 'DELETE',
        options: {
          query: { reference: DIGEST, repository_name: 'trainer', tag: '1.4' }
        },
        path: '/container_registry/12/namespace-repository-artifacts/'
      }
    ]);
  });
});
