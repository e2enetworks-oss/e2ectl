import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type { Mock } from 'vitest';

import type { TirTokenClient } from '../../../../src/tir/token/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

const IN_USE_KEY = 'key-in-use-1234';

const TOKENS = [
  {
    api_key: IN_USE_KEY,
    auth_token: 'auth-token-in-use-value',
    created_at: '3 Days ago',
    expiry: '2027-12-04',
    id: 3,
    token_name: 'laptop'
  },
  {
    api_key: 'other-key-9876',
    auth_token: 'other-auth-token-value',
    created_at: '1 Day ago',
    expiry: '2027-12-06',
    id: 4,
    token_name: 'ci'
  }
];

// Spies as properties, so assertions can name them.
type FakeClient = { [K in keyof TirTokenClient]: Mock<TirTokenClient[K]> };

function fakeClient(overrides: Partial<TirTokenClient> = {}): FakeClient {
  return {
    createToken: vi.fn(() => Promise.reject(new Error('unexpected call'))),
    deleteToken: vi.fn(() => Promise.resolve()),
    listTokens: vi.fn(() => Promise.resolve(TOKENS)),
    ...overrides
  } as FakeClient;
}

async function run(
  client: TirTokenClient,
  args: string[],
  runtimeOverrides: {
    confirm?: () => Promise<boolean>;
    isInteractive?: boolean;
    prompt?: (message: string) => Promise<string>;
  } = {}
): Promise<{ stderr: string; stdout: string }> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-token-command-test')
  });
  await store.upsertProfile('default', {
    api_key: IN_USE_KEY,
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  const program = createProgram(
    createTestRuntime({
      createTirTokenClient: () => client,
      stderr,
      stdout,
      store,
      ...runtimeOverrides
    })
  );

  await program.parseAsync(['node', 'e2ectl', ...args]);
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

describe('tir token', () => {
  it('lists tokens with the key masked and no auth token', async () => {
    const client = fakeClient();
    const json = await run(client, ['--json', 'tir', 'token', 'list']);
    const table = await run(client, ['tir', 'token', 'list']);

    expect(JSON.parse(json.stdout)).toEqual({
      action: 'list',
      items: [
        {
          api_key: '****1234',
          expires_on: '2027-12-04',
          id: 3,
          name: 'laptop'
        },
        { api_key: '****9876', expires_on: '2027-12-06', id: 4, name: 'ci' }
      ]
    });
    for (const output of [json.stdout, table.stdout]) {
      expect(output).not.toContain(IN_USE_KEY);
      expect(output).not.toContain('auth-token');
      expect(output).not.toContain('Days ago');
    }
  });

  it('prints the key and token once, on create only', async () => {
    const createToken = vi.fn(() => Promise.resolve(TOKENS[1]!));
    const client = fakeClient({ createToken });
    const json = await run(client, [
      '--json',
      'tir',
      'token',
      'create',
      '--name',
      'ci'
    ]);
    const human = await run(client, ['tir', 'token', 'create', '--name', 'ci']);

    expect(createToken).toHaveBeenCalledWith('ci');
    expect(JSON.parse(json.stdout)).toEqual({
      action: 'create',
      items: [
        {
          api_key: 'other-key-9876',
          auth_token: 'other-auth-token-value',
          expires_on: '2027-12-06',
          id: 4,
          name: 'ci'
        }
      ],
      waited: false
    });
    expect(human.stdout).toContain('other-auth-token-value');
    expect(human.stdout).toContain(
      'Save the API key and token now; e2ectl shows them only here.'
    );
  });

  it('refuses an empty name before any call', async () => {
    const client = fakeClient();
    await expect(
      run(client, ['tir', 'token', 'create', '--name', '  '])
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(client.createToken).not.toHaveBeenCalled();
  });

  it('gives a taken name its own code', async () => {
    const taken = new AppError('TIR API request failed: taken', {
      apiErrors: 'Token With Same Name Already Exist - ci',
      code: 'API_REQUEST_FAILED',
      httpStatus: 412
    });
    await expect(
      run(fakeClient({ createToken: () => Promise.reject(taken) }), [
        'tir',
        'token',
        'create',
        '--name',
        'ci'
      ])
    ).rejects.toMatchObject({ code: 'TIR_TOKEN_NAME_TAKEN', exitCode: 1 });
  });

  it('warns, and still revokes, when the token is the one in use', async () => {
    const client = fakeClient();
    const human = await run(client, ['tir', 'token', 'delete', '3', '--force']);
    const json = await run(client, [
      '--json',
      'tir',
      'token',
      'delete',
      '3',
      '--force'
    ]);

    expect(client.deleteToken).toHaveBeenCalledWith(3);
    expect(human.stderr).toContain('This is the token e2ectl is using now.');
    expect(JSON.parse(json.stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      token_id: 3,
      waited: false,
      warnings: [
        'This is the token e2ectl is using now. Later commands fail until you configure another.'
      ]
    });
  });

  it('puts the in-use warning in the question', async () => {
    const prompt = vi.fn(() => Promise.resolve(''));
    const client = fakeClient();
    const { stdout } = await run(client, ['tir', 'token', 'delete', '3'], {
      isInteractive: true,
      prompt
    });

    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining('This is the token e2ectl is using now.')
    );
    expect(client.deleteToken).not.toHaveBeenCalled();
    expect(stdout).toBe('Revoke cancelled.\n');
  });

  it('needs --force without a terminal, and adds no warning for another token', async () => {
    const client = fakeClient();
    await expect(
      run(client, ['tir', 'token', 'delete', '4'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(client.deleteToken).not.toHaveBeenCalled();

    const { stdout } = await run(client, [
      '--json',
      'tir',
      'token',
      'delete',
      '4',
      '--force'
    ]);
    expect(JSON.parse(stdout)).not.toHaveProperty('warnings');
  });

  it('says so when the id is not among your tokens', async () => {
    const client = fakeClient();
    await expect(
      run(client, ['tir', 'token', 'delete', '9', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Token 9 was not found among your tokens in this project.'
    });
    expect(client.deleteToken).not.toHaveBeenCalled();
  });

  it('keeps the API error when a token may still work', async () => {
    const refused = new AppError('TIR API request failed: refused', {
      code: 'API_REQUEST_FAILED',
      httpStatus: 412
    });
    await expect(
      run(fakeClient({ deleteToken: () => Promise.reject(refused) }), [
        'tir',
        'token',
        'delete',
        '4',
        '--force'
      ])
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 1,
      message: 'TIR API request failed: refused',
      suggestion:
        'The token may still work. Check the API tokens in MyAccount, then try again.'
    });
  });

  it.each([
    ['TIR_WRITE_UNCERTAIN', 408],
    ['API_REQUEST_FAILED', 429],
    ['API_REQUEST_FAILED', 401]
  ])('keeps a %s %i as it is', async (code, httpStatus) => {
    const failed = new AppError('TIR API request failed', {
      code,
      httpStatus
    });
    const result = run(
      fakeClient({ deleteToken: () => Promise.reject(failed) }),
      ['tir', 'token', 'delete', '4', '--force']
    );

    await expect(result).rejects.toBe(failed);
    await expect(result).rejects.not.toMatchObject({
      message: expect.stringContaining('revoked elsewhere') as unknown
    });
  });
});
