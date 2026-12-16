import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  resolveSshKeys,
  TirSshKeyApiClient,
  type TirSshKeyClient
} from '../../../../src/tir/ssh-key/index.js';
import { TirSshKeyService } from '../../../../src/tir/ssh-key/service.js';
import type { TirSshKeyApiItem } from '../../../../src/tir/ssh-key/types.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const LAPTOP: TirSshKeyApiItem = {
  label: 'laptop',
  pk: 7,
  ssh_key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexample me@laptop',
  timestamp: '04-Dec-2026',
  total_resources: 0
};

function fakeClient(overrides: Partial<TirSshKeyClient> = {}): {
  [Method in keyof TirSshKeyClient]: TirSshKeyClient[Method] &
    ReturnType<typeof vi.fn>;
} {
  return {
    createSshKey: vi.fn(() => Promise.resolve()),
    deleteSshKey: vi.fn(() => Promise.resolve()),
    getSshKey: vi.fn(() => Promise.reject(new Error('not faked'))),
    listSshKeys: vi.fn(() => Promise.resolve([LAPTOP])),
    ...overrides
  } as never;
}

async function run(
  client: TirSshKeyClient,
  args: string[],
  runtime: Partial<CliRuntime> = {}
): Promise<{ stderr: string; stdout: string }> {
  // Only the key and token: SSH keys need no TIR account or project.
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-ssh-key-command-test')
  });
  await store.upsertProfile('default', { api_key: 'key', auth_token: 'token' });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      createTirSshKeyClient: () => client,
      stderr,
      stdout,
      store,
      ...runtime
    })
  ).parseAsync(['node', 'e2ectl', ...args]);

  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

describe('tir ssh-key', () => {
  it('lists keys with an ISO date and the key type, without a TIR project', async () => {
    const { stdout } = await run(fakeClient(), [
      '--json',
      'tir',
      'ssh-key',
      'list'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'list',
      items: [
        {
          created_on: '2026-12-04',
          id: 7,
          name: 'laptop',
          public_key: LAPTOP.ssh_key,
          type: 'ED25519',
          used_by_count: 0
        }
      ]
    });

    const table = await run(fakeClient(), ['tir', 'ssh-key', 'list']);
    expect(table.stdout).toContain('Used By');
    expect(table.stdout).toContain('2026-12-04');
  });

  it('shows what uses a key and never the project owner', async () => {
    const client = fakeClient({
      getSshKey: vi.fn(() =>
        Promise.resolve({
          ...LAPTOP,
          used_resources: [
            {
              created_at: '2026-12-01T10:00:00Z',
              id: 5512,
              project_id: 91011,
              project_name: 'research',
              project_owner: 'Asha Rao',
              resource_name: 'trainer',
              resource_type: 'instance'
            },
            {
              id: 41,
              project_id: 91011,
              project_name: 'research',
              project_owner: 'Asha Rao',
              resource_name: 'slurm-a',
              resource_type: 'training_cluster'
            },
            {
              id: 5513,
              project_id: 91011,
              project_name: 'research',
              project_owner: 'Asha Rao',
              resource_name: 'notebook-vm',
              resource_type: 'notebook'
            }
          ]
        } as never)
      )
    });

    const json = await run(client, ['--json', 'tir', 'ssh-key', 'get', '7']);
    expect(JSON.parse(json.stdout)).toMatchObject({
      action: 'get',
      item: {
        id: 7,
        used_by: [
          {
            id: 5512,
            name: 'trainer',
            project_id: 91011,
            project_name: 'research',
            type: 'container'
          },
          { id: 41, type: 'training-cluster' },
          { id: 5513, type: 'container' }
        ],
        used_by_count: 3
      }
    });
    expect(json.stdout).not.toContain('Asha');

    const human = await run(client, ['tir', 'ssh-key', 'get', '7']);
    expect(human.stdout).toContain('container 5512 (trainer)');
    expect(human.stdout).toContain('container 5513 (notebook-vm)');
    expect(human.stdout).not.toContain('Asha');
  });

  it('says a missing key was not found', async () => {
    const client = fakeClient({
      getSshKey: vi.fn(() =>
        Promise.reject(
          new AppError('TIR API request failed: SSH Key not found', {
            code: 'API_REQUEST_FAILED',
            httpStatus: 404
          })
        )
      )
    });

    await expect(
      run(client, ['tir', 'ssh-key', 'get', '9'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'SSH key 9 was not found.'
    });
  });

  it('refuses an id that is not a positive number before any call', async () => {
    const client = fakeClient();

    for (const id of ['0', '-1', '1.5', 'abc']) {
      await expect(
        run(client, ['tir', 'ssh-key', 'get', id])
      ).rejects.toMatchObject({ exitCode: 2 });
    }
    expect(client.getSshKey).not.toHaveBeenCalled();
  });

  it('prints the rename warning to stderr and keeps it in --json', async () => {
    const filePath = createTestConfigPath('tir-ssh-key-pub');
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, `${LAPTOP.ssh_key}\n`, 'utf8');
    const args = [
      'tir',
      'ssh-key',
      'create',
      '--name',
      'work',
      '--public-key-file',
      filePath
    ];

    const human = await run(fakeClient(), args);
    expect(human.stderr).toBe(
      'This key is already saved as "laptop" (id 7); --name was not applied.\n'
    );
    expect(human.stdout).toContain('already saved');

    const json = await run(fakeClient(), ['--json', ...args]);
    expect(json.stderr).toBe('');
    expect(
      (JSON.parse(json.stdout) as { warnings?: string[] }).warnings
    ).toEqual([
      'This key is already saved as "laptop" (id 7); --name was not applied.'
    ]);
  });
});

describe('TirSshKeyService.create', () => {
  async function create(
    client: TirSshKeyClient,
    fileText: string,
    name = 'laptop-2'
  ) {
    const store = new ConfigStore({
      configPath: createTestConfigPath('tir-ssh-key-service-test')
    });
    await store.upsertProfile('default', {
      api_key: 'key',
      auth_token: 'token'
    });
    return await new TirSshKeyService({
      confirm: vi.fn(),
      createTirSshKeyClient: () => client,
      isInteractive: false,
      readText: () => Promise.resolve(fileText),
      store
    }).create({ name, publicKeyFile: 'key.pub' });
  }

  it('returns the saved key when the same key has another comment, with no POST', async () => {
    const client = fakeClient();

    const result = await create(
      client,
      'ssh-ed25519   AAAAC3NzaC1lZDI1NTE5AAAAIexample other-comment\n'
    );

    expect(result).toMatchObject({
      action: 'create',
      created: false,
      items: [{ id: 7, name: 'laptop' }],
      waited: false
    });
    expect(client.createSshKey).not.toHaveBeenCalled();
  });

  it('warns when the saved key has another name and does not rename it', async () => {
    const client = fakeClient();

    const result = await create(
      client,
      'ssh-ed25519   AAAAC3NzaC1lZDI1NTE5AAAAIexample me@laptop\n',
      'work'
    );

    expect(result).toMatchObject({
      action: 'create',
      created: false,
      items: [{ id: 7, name: 'laptop' }],
      warnings: [
        'This key is already saved as "laptop" (id 7); --name was not applied.'
      ],
      waited: false
    });
    expect(client.createSshKey).not.toHaveBeenCalled();
  });

  it('adds a new key on one line, then finds its id in the list', async () => {
    const added: TirSshKeyApiItem = {
      label: 'laptop-2',
      pk: 8,
      ssh_key: 'ssh-rsa AAAAB3NzaC1yc2Eexample me@work',
      timestamp: '05-Dec-2026'
    };
    const client = fakeClient({
      listSshKeys: vi
        .fn()
        .mockResolvedValueOnce([LAPTOP])
        .mockResolvedValueOnce([added, LAPTOP])
    });

    const result = await create(
      client,
      'ssh-rsa\tAAAAB3NzaC1yc2Eexample\nme@work\n'
    );

    expect(client.createSshKey).toHaveBeenCalledWith({
      label: 'laptop-2',
      ssh_key: 'ssh-rsa AAAAB3NzaC1yc2Eexample me@work'
    });
    expect(result).toEqual({
      action: 'create',
      created: true,
      items: [
        {
          created_on: '2026-12-05',
          id: 8,
          name: 'laptop-2',
          public_key: added.ssh_key,
          type: 'RSA',
          used_by_count: 0
        }
      ],
      waited: false
    });
  });

  it('reports a key that was added when the re-list fails as uncertain', async () => {
    const client = fakeClient({
      listSshKeys: vi
        .fn()
        .mockResolvedValueOnce([LAPTOP])
        .mockRejectedValueOnce(
          new AppError('TIR API request failed', {
            code: 'API_REQUEST_FAILED',
            exitCode: 5
          })
        )
    });

    await expect(create(client, 'ssh-rsa NEWKEY me')).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1
    });
    expect(client.createSshKey).toHaveBeenCalledTimes(1);
  });

  it('refuses a file with two keys or no key, before any call', async () => {
    const client = fakeClient();

    await expect(
      create(client, 'ssh-ed25519 AAAA a\nssh-rsa AAAAB3 b\n')
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    await expect(create(client, '  \n')).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2
    });
    await expect(
      create(client, 'ssh-ed25519 AAAA', 'x'.repeat(51))
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(client.listSshKeys).not.toHaveBeenCalled();
  });

  it('takes a key whose comment names a key type', async () => {
    const client = fakeClient();
    // The fake list never shows the new key; only the POST matters here.
    await create(
      client,
      'ssh-ed25519 AAAAC3 my ssh-rsa constructor key\n'
    ).catch(() => undefined);
    expect(client.createSshKey).toHaveBeenCalled();
  });

  const REFUSED =
    'The key text is a private key or a PEM block, not an SSH public key.';
  const PRIVATE_KEY =
    '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRETBODYexample\n-----END OPENSSH PRIVATE KEY-----\n';
  const utf16 = (text: string, order: 'le' | 'be'): string =>
    `\uFEFF${text
      .split('')
      .map((character) =>
        order === 'le' ? `${character}\u0000` : `\u0000${character}`
      )
      .join('')}`;

  it.each([
    [
      'an OpenSSH private key',
      '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ\n-----END OPENSSH PRIVATE KEY-----\n',
      'b3BlbnNzaC1rZXktdjEA'
    ],
    [
      'a PEM RSA private key',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAexampleexample\n-----END RSA PRIVATE KEY-----\n',
      'MIIEowIBAAKC'
    ],
    [
      'an encrypted PKCS#8 private key',
      '-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIIFHDBOBgkqhkiG9w0BBQ0wexample\n-----END ENCRYPTED PRIVATE KEY-----\n',
      'MIIFHDBOBgkqhkiG9w0B'
    ],
    [
      'a PuTTY private key',
      'PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nPrivate-Lines: 1\nAAAAIexampleputty\n',
      'AAAAIexampleputty'
    ],
    [
      'a PuTTY private key after a public key',
      'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexample me@laptop\nPuTTY-User-Key-File-3: ssh-ed25519\nPrivate-Lines: 1\nAAAAIexampleputty\n',
      'AAAAIexampleputty'
    ],
    [
      'a PEM public key',
      '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAexamplepem\n-----END PUBLIC KEY-----\n',
      'MCowBQYDK2VwAyEA'
    ],
    [
      'a certificate',
      '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgexample\n-----END CERTIFICATE-----\n',
      'MIIBszCCAVmgAwIB'
    ],
    [
      'a UTF-16LE private key read as UTF-8',
      utf16(PRIVATE_KEY, 'le'),
      'SECRETBODY'
    ],
    [
      'a UTF-16BE private key read as UTF-8',
      utf16(PRIVATE_KEY, 'be'),
      'SECRETBODY'
    ]
  ])(
    'refuses %s before reading credentials or calling, and never echoes it',
    async (_, text, body) => {
      const client = fakeClient();
      const store = { configPath: '/unused', read: vi.fn() };
      const readText = vi.fn(() => Promise.resolve(text));

      const error: unknown = await new TirSshKeyService({
        confirm: vi.fn(),
        createTirSshKeyClient: () => client,
        isInteractive: false,
        readText,
        store
      })
        .create({ name: 'laptop-2', publicKeyFile: '-' })
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({
        code: 'USAGE',
        exitCode: 2,
        message: REFUSED
      });
      expect(readText).toHaveBeenCalledWith('-', '--public-key-file');
      expect(JSON.stringify(error) + String(error)).not.toContain(body);
      expect(store.read).not.toHaveBeenCalled();
      expect(client.listSshKeys).not.toHaveBeenCalled();
      expect(client.createSshKey).not.toHaveBeenCalled();
    }
  );

  it('does not mistake an RFC 4716 public key for a private key', async () => {
    const text =
      '---- BEGIN SSH2 PUBLIC KEY ---- Comment: "me@laptop" AAAAC3NzaC1lZDI1NTE5AAAAIrfc ---- END SSH2 PUBLIC KEY ----';
    const client = fakeClient({
      listSshKeys: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { label: 'laptop-2', pk: 8, ssh_key: text, timestamp: '05-Dec-2026' }
        ])
    });

    await create(client, text.replaceAll(' ---- ', ' ----\n'));

    expect(client.createSshKey).toHaveBeenCalledWith({
      label: 'laptop-2',
      ssh_key: text
    });
  });

  it('refuses a name that is taken, before or after the POST', async () => {
    const client = fakeClient();
    await expect(
      create(client, 'ssh-rsa NEWKEY me', 'laptop')
    ).rejects.toMatchObject({ code: 'TIR_SSH_KEY_NAME_TAKEN', exitCode: 1 });
    expect(client.createSshKey).not.toHaveBeenCalled();

    const raced = fakeClient({
      createSshKey: vi.fn(() =>
        Promise.reject(
          new AppError('TIR API request failed: label: Label already exists.', {
            apiErrors: { label: ['Label already exists.'] },
            code: 'API_REQUEST_FAILED',
            httpStatus: 412
          })
        )
      )
    });
    await expect(create(raced, 'ssh-rsa NEWKEY me')).rejects.toMatchObject({
      code: 'TIR_SSH_KEY_NAME_TAKEN'
    });
  });

  it('returns the key another create saved meanwhile, with created false', async () => {
    const raced: TirSshKeyApiItem = {
      label: 'laptop-2',
      pk: 9,
      ssh_key: 'ssh-rsa NEWKEY other@host',
      timestamp: '05-Dec-2026'
    };
    const client = fakeClient({
      createSshKey: vi.fn(() =>
        Promise.reject(
          new AppError('TIR API request failed', {
            apiErrors: { ssh_key: ['SSHKey already exists.'] },
            code: 'API_REQUEST_FAILED',
            httpStatus: 412
          })
        )
      ),
      listSshKeys: vi
        .fn()
        .mockResolvedValueOnce([LAPTOP])
        .mockResolvedValueOnce([raced, LAPTOP])
    });

    const result = await create(client, 'ssh-rsa NEWKEY me');

    expect(result).toMatchObject({
      action: 'create',
      created: false,
      items: [{ id: 9, name: 'laptop-2' }],
      waited: false
    });
    expect(client.listSshKeys).toHaveBeenCalledTimes(2);
  });

  it('names a key the API cannot read', async () => {
    const client = fakeClient({
      createSshKey: vi.fn(() =>
        Promise.reject(
          new AppError('TIR API request failed', {
            apiErrors: { ssh_key: ['Unknown key type'] },
            code: 'API_REQUEST_FAILED',
            httpStatus: 412
          })
        )
      )
    });

    await expect(create(client, 'ssh-foo BAD me')).rejects.toMatchObject({
      code: 'TIR_SSH_KEY_INVALID',
      message: 'That is not a valid SSH public key: Unknown key type'
    });
  });
});

describe('tir ssh-key delete', () => {
  it('asks first: without a terminal it needs --force and deletes nothing', async () => {
    const client = fakeClient();

    await expect(
      run(client, ['--json', 'tir', 'ssh-key', 'delete', '7'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(client.deleteSshKey).not.toHaveBeenCalled();
  });

  it('reports a declined prompt as cancelled, with no call', async () => {
    const client = fakeClient();
    const { stdout } = await run(client, ['tir', 'ssh-key', 'delete', '7'], {
      confirm: vi.fn(() => Promise.resolve(false)),
      isInteractive: true
    });

    expect(stdout).toBe('Deletion cancelled.\n');
    expect(client.deleteSshKey).not.toHaveBeenCalled();
  });

  it('deletes with --force', async () => {
    const client = fakeClient();
    const { stdout } = await run(client, [
      '--json',
      'tir',
      'ssh-key',
      'delete',
      '7',
      '--force'
    ]);

    expect(client.deleteSshKey).toHaveBeenCalledWith(7);
    expect(JSON.parse(stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      ssh_key_id: 7,
      waited: false
    });
  });

  it('refuses a key in use before asking', async () => {
    const client = fakeClient({
      listSshKeys: vi.fn(() =>
        Promise.resolve([{ ...LAPTOP, total_resources: 2 }])
      )
    });

    await expect(
      run(client, ['tir', 'ssh-key', 'delete', '7', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_SSH_KEY_IN_USE',
      message: 'SSH key 7 is still used by 2 resources.'
    });
    expect(client.deleteSshKey).not.toHaveBeenCalled();
  });

  it('says an unknown key was not found', async () => {
    await expect(
      run(fakeClient(), ['tir', 'ssh-key', 'delete', '99', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });
});

describe('resolveSshKeys', () => {
  it('gives the saved text for each id and refuses an id that is not yours', async () => {
    const client = fakeClient();

    expect(await resolveSshKeys(client, [7])).toEqual([
      { id: 7, text: LAPTOP.ssh_key }
    ]);
    await expect(resolveSshKeys(client, [7, 8])).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'SSH key 8 was not found.'
    });
  });
});

describe('TirSshKeyApiClient', () => {
  it('never sends the project context and always asks get for every resource', async () => {
    const { calls, transport } = createStubTransport();
    const client = new TirSshKeyApiClient(transport);
    await client.listSshKeys();
    await client.getSshKey(7);
    await client.createSshKey({ label: 'a', ssh_key: 'ssh-rsa AAAA' });
    await client.deleteSshKey(7);

    expect(calls).toEqual([
      {
        method: 'GET',
        options: { includeProjectContext: false },
        path: '/ssh_keys/'
      },
      {
        method: 'GET',
        options: {
          includeProjectContext: false,
          query: { resource_type: 'all' }
        },
        path: '/ssh_keys/7/'
      },
      {
        method: 'POST',
        options: {
          body: { label: 'a', ssh_key: 'ssh-rsa AAAA' },
          includeProjectContext: false
        },
        path: '/ssh_keys/'
      },
      {
        method: 'DELETE',
        options: { includeProjectContext: false },
        path: '/ssh_keys/7/'
      }
    ]);
  });
});
