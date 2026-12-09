import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirIntegrationClient } from '../../../../src/tir/integration/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

async function runList(
  client: TirIntegrationClient,
  extraArgs: string[] = []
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
      createTirIntegrationClient: () => client,
      stdout,
      store
    })
  );

  await program.parseAsync([
    'node',
    'e2ectl',
    ...extraArgs,
    'tir',
    'integration',
    'list'
  ]);
  return stdout.buffer;
}

describe('tir integration commands', () => {
  it('lists id, name and type and never the dropped fields', async () => {
    const client: TirIntegrationClient = {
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
    };

    const output = await runList(client, ['--json']);
    const parsed = JSON.parse(output) as {
      items: Array<Record<string, unknown>>;
    };
    expect(parsed).toEqual({
      action: 'list',
      items: [{ id: 7, name: 'gated-models', type: 'hugging-face' }]
    });
    expect(output).not.toContain('hf_secret');
    expect(output).not.toContain('a@example.test');
  });

  it('prints a table and an empty message', async () => {
    const rows = [
      { id: 7, name: 'gated-models', integration_type: 'hugging_face' }
    ];
    const table = await runList({
      listIntegrations: () => Promise.resolve(rows)
    });
    expect(table).toContain('gated-models');
    expect(table).toContain('Hugging Face');

    const empty = await runList({
      listIntegrations: () => Promise.resolve([])
    });
    expect(empty).toContain('No Hugging Face integrations');
  });

  it('asks the API for the hugging_face type', async () => {
    const seen: string[] = [];
    await runList({
      listIntegrations: (type) => {
        seen.push(type);
        return Promise.resolve([]);
      }
    });
    expect(seen).toEqual(['hugging_face']);
  });
});
