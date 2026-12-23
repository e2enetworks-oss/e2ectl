import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { CLI_COMMAND_NAME } from '../../../src/app/metadata.js';
import { createProgram } from '../../../src/app/program.js';
import type { CliRuntime } from '../../../src/app/runtime.js';
import {
  ApiCredentialValidator,
  type CredentialValidationResult,
  type ResolvedCredentials
} from '../../../src/config/index.js';
import type { ApiAuthCredentials } from '../../../src/http/index.js';
import { createMyAccountTransport } from '../../../src/myaccount/api.js';
import { NodeApiClient } from '../../../src/myaccount/node/index.js';
import { ReservedIpApiClient } from '../../../src/myaccount/reserved-ip/index.js';
import { SecurityGroupApiClient } from '../../../src/myaccount/security-group/index.js';
import { SshKeyApiClient } from '../../../src/myaccount/ssh-key/index.js';
import { VolumeApiClient } from '../../../src/myaccount/volume/index.js';
import { VpcApiClient } from '../../../src/myaccount/vpc/index.js';
import { LoadBalancerApiClient } from '../../../src/myaccount/load-balancer/index.js';
import { ConfigStore } from '../../../src/config/store.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../helpers/runtime.js';

class StubCredentialValidator extends ApiCredentialValidator {
  readonly calls: ApiAuthCredentials[] = [];
  private readonly result: CredentialValidationResult;

  constructor(result: CredentialValidationResult = { valid: true }) {
    super((credentials) => createMyAccountTransport(credentials));
    this.result = result;
  }

  override validate(
    credentials: ApiAuthCredentials
  ): Promise<CredentialValidationResult> {
    this.calls.push(credentials);
    return Promise.resolve(this.result);
  }
}

function toJsonOutput(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

describe('config commands', () => {
  function createRuntimeFixture(): {
    confirm: ReturnType<typeof vi.fn>;
    prompt: ReturnType<typeof vi.fn>;
    runtime: CliRuntime;
    stdout: MemoryWriter;
    validator: StubCredentialValidator;
    store: ConfigStore;
  } {
    const configPath = createTestConfigPath('config-test');
    const stdout = new MemoryWriter();
    const validator = new StubCredentialValidator();
    const store = new ConfigStore({ configPath });
    const confirm = vi.fn(() => Promise.resolve(true));
    const prompt = vi.fn(() => Promise.resolve(''));

    return {
      confirm,
      prompt,
      runtime: createTestRuntime({
        confirm,
        createNodeClient: (credentials: ResolvedCredentials) =>
          new NodeApiClient(createMyAccountTransport(credentials)),
        createReservedIpClient: (credentials: ResolvedCredentials) =>
          new ReservedIpApiClient(createMyAccountTransport(credentials)),
        createSecurityGroupClient: (credentials: ResolvedCredentials) =>
          new SecurityGroupApiClient(createMyAccountTransport(credentials)),
        createSshKeyClient: (credentials: ResolvedCredentials) =>
          new SshKeyApiClient(createMyAccountTransport(credentials)),
        createVolumeClient: (credentials: ResolvedCredentials) =>
          new VolumeApiClient(createMyAccountTransport(credentials)),
        createLoadBalancerClient: (credentials: ResolvedCredentials) =>
          new LoadBalancerApiClient(createMyAccountTransport(credentials)),
        createVpcClient: (credentials: ResolvedCredentials) =>
          new VpcApiClient(createMyAccountTransport(credentials)),
        credentialValidator: validator,
        isInteractive: true,
        prompt,
        stdout,
        store
      }),
      stdout,
      validator,
      store
    };
  }

  async function createImportFile(payload: unknown): Promise<string> {
    const filePath = path.join(
      process.cwd(),
      '.tmp',
      `import-${Math.random().toString(36).slice(2)}.json`
    );
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, `${JSON.stringify(payload)}\n`, 'utf8');
    return filePath;
  }

  it('lists profiles with masked table output and default context columns', async () => {
    const { runtime, stdout, store } = createRuntimeFixture();
    const program = createProgram(runtime);

    await store.upsertProfile('prod', {
      api_key: 'api-123456',
      auth_token: 'auth-654321',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });

    await program.parseAsync(['node', CLI_COMMAND_NAME, 'profile', 'list']);

    expect(stdout.buffer).toContain('prod');
    expect(stdout.buffer).toContain('****3456');
    expect(stdout.buffer).toContain('****4321');
    expect(stdout.buffer).toContain('12345');
    expect(stdout.buffer).toContain('Delhi');
  });

  it('lists profiles in deterministic json mode', async () => {
    const { runtime, stdout, store } = createRuntimeFixture();
    const program = createProgram(runtime);

    await store.upsertProfile('prod', {
      api_key: 'api-123456',
      auth_token: 'auth-654321',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });
    await store.upsertProfile('staging', {
      api_key: 'api-999999',
      auth_token: 'auth-888888'
    });

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'profile',
      'list'
    ]);

    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'list',
        default: 'prod',
        profiles: [
          {
            api_key: '****3456',
            auth_token: '****4321',
            is_default: true,
            myaccount: { location: 'Delhi', project_id: '12345' },
            name: 'prod',
            tir: null
          },
          {
            api_key: '****9999',
            auth_token: '****8888',
            is_default: false,
            myaccount: null,
            name: 'staging',
            tir: null
          }
        ]
      })
    );
  });

  it('sets the default alias', async () => {
    const { runtime, stdout, store } = createRuntimeFixture();
    const program = createProgram(runtime);

    await store.upsertProfile('prod', {
      api_key: 'api-123456',
      auth_token: 'auth-654321',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });
    await store.upsertProfile('staging', {
      api_key: 'api-999999',
      auth_token: 'auth-888888',
      myaccount: { location: 'Chennai', project_id: '67890' }
    });

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'profile',
      'set-default',
      'staging'
    ]);

    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'set-default',
        default: 'staging',
        profiles: [
          {
            api_key: '****3456',
            auth_token: '****4321',
            is_default: false,
            myaccount: { location: 'Delhi', project_id: '12345' },
            name: 'prod',
            tir: null
          },
          {
            api_key: '****9999',
            auth_token: '****8888',
            is_default: true,
            myaccount: { location: 'Chennai', project_id: '67890' },
            name: 'staging',
            tir: null
          }
        ]
      })
    );
  });

  it('removes a saved profile', async () => {
    const { runtime, stdout, store } = createRuntimeFixture();
    const program = createProgram(runtime);

    await store.upsertProfile('prod', {
      api_key: 'api-123456',
      auth_token: 'auth-654321',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'profile',
      'remove',
      'prod'
    ]);

    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'removed',
        default: null,
        profiles: []
      })
    );
  });

  it('imports aliases, prompts for shared default context, and offers a default alias', async () => {
    const { confirm, prompt, runtime, stdout, store, validator } =
      createRuntimeFixture();
    const program = createProgram(runtime);
    const filePath = await createImportFile({
      prod: {
        api_auth_token: 'auth-prod',
        api_key: 'api-prod'
      },
      staging: {
        api_auth_token: 'auth-staging',
        api_key: 'api-staging'
      }
    });

    confirm.mockResolvedValueOnce(true);
    prompt
      .mockResolvedValueOnce('98765')
      .mockResolvedValueOnce('Delhi')
      .mockResolvedValueOnce('prod');

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'profile',
      'import',
      '--file',
      filePath
    ]);

    expect(validator.calls).toEqual([
      {
        api_key: 'api-prod',
        auth_token: 'auth-prod'
      },
      {
        api_key: 'api-staging',
        auth_token: 'auth-staging'
      }
    ]);

    const config = await store.read();
    expect(config.default).toBe('prod');
    expect(config.profiles.prod).toMatchObject({
      api_key: 'api-prod',
      auth_token: 'auth-prod',
      myaccount: { location: 'Delhi', project_id: '98765' }
    });
    expect(config.profiles.staging).toMatchObject({
      api_key: 'api-staging',
      auth_token: 'auth-staging',
      myaccount: { location: 'Delhi', project_id: '98765' }
    });
    expect(stdout.buffer).toContain('Imported 2 profiles');
    expect(stdout.buffer).toContain('Saved profiles: prod, staging.');
    expect(stdout.buffer).toContain('Saved MyAccount project ID "98765"');
    expect(stdout.buffer).toContain('Saved MyAccount location "Delhi"');
    expect(stdout.buffer).toContain('Set "prod" as the default profile.');
  });

  it('supports a fully non-interactive import with explicit defaults', async () => {
    const { confirm, prompt, runtime, stdout, store, validator } =
      createRuntimeFixture();
    const program = createProgram(runtime);
    const filePath = await createImportFile({
      prod: {
        api_auth_token: 'auth-prod',
        api_key: 'api-prod'
      }
    });

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'profile',
      'import',
      '--file',
      filePath,
      '--myaccount-project-id',
      '98765',
      '--myaccount-location',
      'Delhi',
      '--default',
      'prod',
      '--no-input'
    ]);

    expect(confirm).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
    expect(validator.calls).toEqual([
      {
        api_key: 'api-prod',
        auth_token: 'auth-prod'
      }
    ]);

    const config = await store.read();
    expect(config.default).toBe('prod');
    expect(config.profiles.prod).toMatchObject({
      api_key: 'api-prod',
      auth_token: 'auth-prod',
      myaccount: { location: 'Delhi', project_id: '98765' }
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'imported',
        default: 'prod',
        imported_count: 1,
        imported_profiles: ['prod'],
        profiles: [
          {
            api_key: '****prod',
            auth_token: '****prod',
            is_default: true,
            myaccount: { location: 'Delhi', project_id: '98765' },
            name: 'prod',
            tir: null
          }
        ],
        saved_default_location: 'Delhi',
        saved_default_project_id: '98765'
      })
    );
  });

  it('allows non-interactive imports without default project or location', async () => {
    const { confirm, prompt, runtime, stdout, store } = createRuntimeFixture();
    const program = createProgram({
      ...runtime,
      isInteractive: false
    });
    const filePath = await createImportFile({
      prod: {
        api_auth_token: 'auth-prod',
        api_key: 'api-prod'
      }
    });

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'profile',
      'import',
      '--file',
      filePath,
      '--no-input'
    ]);

    expect(confirm).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();

    const config = await store.read();
    expect(config.default).toBeUndefined();
    expect(config.profiles.prod).toEqual({
      api_key: 'api-prod',
      auth_token: 'auth-prod'
    });
    expect(stdout.buffer).toContain('Imported 1 profile');
    expect(stdout.buffer).toContain('No default profile was set.');
  });

  it('preserves saved per-alias defaults when an import overwrites an existing alias', async () => {
    const { confirm, prompt, runtime, store, validator } =
      createRuntimeFixture();
    const program = createProgram({
      ...runtime,
      isInteractive: false
    });
    const filePath = await createImportFile({
      prod: {
        api_auth_token: 'auth-imported',
        api_key: 'api-imported'
      }
    });

    await store.upsertProfile('prod', {
      api_key: 'api-existing',
      auth_token: 'auth-existing',
      myaccount: { location: 'Delhi', project_id: '98765' }
    });

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'profile',
      'import',
      '--file',
      filePath,
      '--force',
      '--no-input'
    ]);

    expect(confirm).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
    expect(validator.calls).toEqual([
      {
        api_key: 'api-imported',
        auth_token: 'auth-imported'
      }
    ]);
    await expect(store.read()).resolves.toEqual({
      default: 'prod',
      profiles: {
        prod: {
          api_key: 'api-imported',
          auth_token: 'auth-imported',
          myaccount: { location: 'Delhi', project_id: '98765' }
        }
      }
    });
  });

  it('replaces saved per-alias defaults when import defaults are explicitly provided', async () => {
    const { runtime, store, validator } = createRuntimeFixture();
    const program = createProgram({
      ...runtime,
      isInteractive: false
    });
    const filePath = await createImportFile({
      prod: {
        api_auth_token: 'auth-imported',
        api_key: 'api-imported'
      }
    });

    await store.upsertProfile('prod', {
      api_key: 'api-existing',
      auth_token: 'auth-existing',
      myaccount: { location: 'Delhi', project_id: '98765' }
    });

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'profile',
      'import',
      '--file',
      filePath,
      '--force',
      '--myaccount-project-id',
      '99999',
      '--myaccount-location',
      'Chennai',
      '--no-input'
    ]);

    expect(validator.calls).toEqual([
      {
        api_key: 'api-imported',
        auth_token: 'auth-imported'
      }
    ]);
    await expect(store.read()).resolves.toEqual({
      default: 'prod',
      profiles: {
        prod: {
          api_key: 'api-imported',
          auth_token: 'auth-imported',
          myaccount: { location: 'Chennai', project_id: '99999' }
        }
      }
    });
  });

  it('leaves the saved config unchanged when the requested default profile is blank', async () => {
    const { runtime, store } = createRuntimeFixture();
    const program = createProgram(runtime);
    const filePath = await createImportFile({
      prod: {
        api_auth_token: 'auth-prod',
        api_key: 'api-prod'
      }
    });

    await store.upsertProfile('existing', {
      api_key: 'api-existing',
      auth_token: 'auth-existing',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });
    const initialConfig = await store.read();

    await expect(
      program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'profile',
        'import',
        '--file',
        filePath,
        '--default',
        '   ',
        '--no-input'
      ])
    ).rejects.toThrow(/Default profile cannot be empty/i);

    await expect(store.read()).resolves.toEqual(initialConfig);
  });

  it('leaves the saved config unchanged when import validation fails', async () => {
    const { runtime, store, validator } = createRuntimeFixture();
    const program = createProgram(runtime);
    const filePath = await createImportFile({
      prod: {
        api_auth_token: 'auth-prod',
        api_key: 'api-prod'
      },
      staging: {
        api_auth_token: 'auth-staging',
        api_key: 'api-staging'
      }
    });

    await store.upsertProfile('existing', {
      api_key: 'api-existing',
      auth_token: 'auth-existing',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });
    const initialConfig = await store.read();

    vi.spyOn(validator, 'validate').mockImplementation((profile) => {
      validator.calls.push(profile);
      if (profile.api_key === 'api-staging') {
        throw new Error('Credentials rejected');
      }

      return Promise.resolve({
        valid: true
      });
    });

    await expect(
      program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'profile',
        'import',
        '--file',
        filePath,
        '--no-input'
      ])
    ).rejects.toThrow(/Credentials rejected/i);

    expect(validator.calls).toEqual([
      {
        api_key: 'api-prod',
        auth_token: 'auth-prod'
      },
      {
        api_key: 'api-staging',
        auth_token: 'auth-staging'
      }
    ]);
    await expect(store.read()).resolves.toEqual(initialConfig);
  });
});
