import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirFirewallClient } from '../../../../src/tir/firewall/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

async function runTirFirewallList(
  client: TirFirewallClient,
  extraArgs: string[] = []
): Promise<string> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-firewall-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const program = createProgram(
    createTestRuntime({
      createTirFirewallClient: () => client,
      stdout,
      store
    })
  );

  await program.parseAsync([
    'node',
    'e2ectl',
    ...extraArgs,
    'tir',
    'firewall',
    'list'
  ]);

  return stdout.buffer;
}

describe('tir firewall commands', () => {
  it('lists items as a table', async () => {
    const output = await runTirFirewallList({
      listItems: () => Promise.resolve([{ id: 7, name: 'first' }])
    });

    expect(output).toContain('first');
  });

  it('lists items as JSON', async () => {
    const output = await runTirFirewallList(
      { listItems: () => Promise.resolve([{ id: 7, name: 'first' }]) },
      ['--json']
    );

    expect(JSON.parse(output)).toEqual({
      action: 'list',
      items: [{ id: 7, name: 'first' }]
    });
  });

  it('says so when there are no items', async () => {
    const output = await runTirFirewallList({
      listItems: () => Promise.resolve([])
    });

    expect(output).toBe('No firewall items found.\n');
  });
});
