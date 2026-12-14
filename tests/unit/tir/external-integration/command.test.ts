/* eslint-disable @typescript-eslint/unbound-method */
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirExternalIntegrationClient } from '../../../../src/tir/external-integration/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

function client(
  overrides: Partial<TirExternalIntegrationClient> = {}
): TirExternalIntegrationClient {
  return {
    createIntegration: vi.fn(() =>
      Promise.resolve({
        id: 812,
        integration_type: 'hugging_face',
        name: 'hf-gated'
      })
    ),
    deleteIntegration: vi.fn(() => Promise.resolve()),
    getIntegration: vi.fn(() =>
      Promise.resolve({
        id: 812,
        integration_type: 'hugging_face',
        name: 'hf-gated'
      })
    ),
    listIntegrations: vi.fn(() => Promise.resolve([])),
    updateIntegration: vi.fn(() =>
      Promise.resolve({
        id: 812,
        integration_type: 'hugging_face',
        name: 'hf-gated-2'
      })
    ),
    ...overrides
  };
}

async function run(
  fake: TirExternalIntegrationClient,
  args: string[],
  overrides: Partial<CliRuntime> = {}
): Promise<string> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-integration-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const program = createProgram(
    createTestRuntime({
      createTirExternalIntegrationClient: () => fake,
      stdout,
      store,
      ...overrides
    })
  );

  await program.parseAsync(['node', 'e2ectl', ...args]);
  return stdout.buffer;
}

describe('tir external-integration list', () => {
  it('lists id, name and type and never the dropped fields', async () => {
    const fake = client({
      listIntegrations: () =>
        Promise.resolve([
          {
            created_by: { email: 'a@example.test' },
            id: 7,
            integration_details: { token: 'hf_secret' },
            integration_type: 'hugging_face',
            name: 'gated-models'
          }
        ])
    });

    const output = await run(fake, [
      '--json',
      'tir',
      'external-integration',
      'list'
    ]);
    expect(JSON.parse(output)).toEqual({
      action: 'list',
      items: [{ id: 7, name: 'gated-models', type: 'hugging-face' }]
    });
    expect(output).not.toContain('hf_secret');
    expect(output).not.toContain('a@example.test');
  });

  it('prints a table', async () => {
    const fake = client({
      listIntegrations: () =>
        Promise.resolve([
          { id: 7, integration_type: 'hugging_face', name: 'gated-models' }
        ])
    });
    const table = await run(fake, ['tir', 'external-integration', 'list']);
    expect(table).toContain('gated-models');
    expect(table).toContain('Hugging Face');
  });

  it('asks the API for hugging_face by default and for another type', async () => {
    const fake = client();
    await run(fake, ['tir', 'external-integration', 'list']);
    await run(fake, [
      'tir',
      'external-integration',
      'list',
      '--type',
      'github'
    ]);
    expect(fake.listIntegrations).toHaveBeenNthCalledWith(1, 'hugging_face');
    expect(fake.listIntegrations).toHaveBeenNthCalledWith(2, 'github');
  });
});

describe('tir external-integration create', () => {
  it('reads the token from the hidden prompt and never prints it', async () => {
    const fake = client();
    const promptSecret = vi.fn(() => Promise.resolve('hf_FAKEtoken'));
    const output = await run(
      fake,
      [
        'tir',
        'external-integration',
        'create',
        '--type',
        'hugging-face',
        '--name',
        'hf-gated'
      ],
      { isInteractive: true, promptSecret }
    );
    expect(promptSecret).toHaveBeenCalledWith('Hugging Face token: ');
    expect(fake.createIntegration).toHaveBeenCalledWith({
      integration_details: { hugging_face_token: 'hf_FAKEtoken' },
      integration_type: 'hugging_face',
      name: 'hf-gated'
    });
    expect(output).toContain('Created Hugging Face external integration 812');
    expect(output).not.toContain('hf_FAKEtoken');
  });

  it('needs the token from a file under --json', async () => {
    const fake = client();
    await expect(
      run(fake, [
        '--json',
        'tir',
        'external-integration',
        'create',
        '--type',
        'github',
        '--name',
        'ci'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(fake.createIntegration).not.toHaveBeenCalled();
  });
});

describe('tir external-integration update and delete', () => {
  it('updates with a prompted token on a terminal only', async () => {
    const fake = client();
    // --json means nothing is asked, so the token must come from a file.
    await expect(
      run(
        fake,
        [
          '--json',
          'tir',
          'external-integration',
          'update',
          '812',
          '--name',
          'x'
        ],
        { isInteractive: true }
      )
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(fake.updateIntegration).not.toHaveBeenCalled();

    const output = await run(
      fake,
      ['tir', 'external-integration', 'update', '812', '--name', 'hf-gated-2'],
      {
        isInteractive: true,
        promptSecret: vi.fn(() => Promise.resolve('hf_NEW'))
      }
    );
    expect(fake.updateIntegration).toHaveBeenCalledWith(812, {
      integration_details: { hugging_face_token: 'hf_NEW' },
      integration_type: 'hugging_face',
      name: 'hf-gated-2'
    });
    expect(output).toContain('Updated Hugging Face external integration 812');
    expect(output).not.toContain('hf_NEW');
  });

  it('deletes with --force under --json', async () => {
    const fake = client();
    const output = await run(fake, [
      '--json',
      'tir',
      'external-integration',
      'delete',
      '812',
      '--force'
    ]);
    expect(JSON.parse(output)).toEqual({
      action: 'delete',
      cancelled: false,
      integration_id: 812,
      waited: false
    });
  });

  it('refuses delete under --no-input without --force', async () => {
    const fake = client();
    await expect(
      run(
        fake,
        ['--no-input', 'tir', 'external-integration', 'delete', '812'],
        {
          isInteractive: true
        }
      )
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(fake.deleteIntegration).not.toHaveBeenCalled();
  });

  it('cancels when the answer is no', async () => {
    const fake = client();
    const output = await run(
      fake,
      ['tir', 'external-integration', 'delete', '812'],
      {
        confirm: vi.fn(() => Promise.resolve(false)),
        isInteractive: true
      }
    );
    expect(output).toBe('Deletion cancelled.\n');
    expect(fake.deleteIntegration).not.toHaveBeenCalled();
  });
});

describe('tir external-integration group', () => {
  it('prints its help when run without a command', async () => {
    const program = createProgram(createTestRuntime());
    const group = program.commands
      .find((child) => child.name() === 'tir')!
      .commands.find((child) => child.name() === 'external-integration')!;
    let text = '';
    group.configureOutput({
      writeOut: (chunk) => {
        text += chunk;
      }
    });
    await program.parseAsync(['node', 'e2ectl', 'tir', 'external-integration']);
    expect(text).toContain('Usage: e2ectl tir external-integration');
  });
});
