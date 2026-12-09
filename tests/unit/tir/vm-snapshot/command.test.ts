import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirVmSnapshotClient } from '../../../../src/tir/vm-snapshot/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

async function runTirVmSnapshotList(
  client: TirVmSnapshotClient,
  extraArgs: string[] = []
): Promise<string> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-vm-snapshot-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const program = createProgram(
    createTestRuntime({
      createTirVmSnapshotClient: () => client,
      stdout,
      store
    })
  );

  await program.parseAsync([
    'node',
    'e2ectl',
    ...extraArgs,
    'tir',
    'vm',
    'snapshot',
    'list'
  ]);

  return stdout.buffer;
}

describe('tir vm-snapshot commands', () => {
  it('lists items as a table', async () => {
    const output = await runTirVmSnapshotList({
      listItems: () => Promise.resolve([{ id: 7, name: 'first' }])
    });

    expect(output).toContain('first');
  });

  it('lists items as JSON', async () => {
    const output = await runTirVmSnapshotList(
      { listItems: () => Promise.resolve([{ id: 7, name: 'first' }]) },
      ['--json']
    );

    expect(JSON.parse(output)).toEqual({
      action: 'list',
      items: [{ id: 7, name: 'first' }]
    });
  });

  it('says so when there are no items', async () => {
    const output = await runTirVmSnapshotList({
      listItems: () => Promise.resolve([])
    });

    expect(output).toBe('No vm-snapshot items found.\n');
  });
});
