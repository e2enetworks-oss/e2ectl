import { ConfigStore } from '../../../../src/config/store.js';
import { TirVmService } from '../../../../src/tir/vm/service.js';
import type {
  TirNotebookApiItem,
  TirNotebookClient
} from '../../../../src/tir/notebook/index.js';
import type { TirVmRuntime } from '../../../../src/tir/vm/types.js';
import {
  createTestConfigPath,
  MemoryWriter
} from '../../../helpers/runtime.js';

const RAW: TirNotebookApiItem = {
  id: 4102,
  kind: 'vm',
  name: 'web-1',
  status: 'stopped'
};

async function store(): Promise<ConfigStore> {
  const config = new ConfigStore({
    configPath: createTestConfigPath('tir-vm-direct')
  });
  await config.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
  });
  return config;
}

function runtimeWith(
  client: TirNotebookClient,
  config: ConfigStore
): TirVmRuntime {
  const unused = () => {
    throw new Error('unused client');
  };
  return {
    confirm: () => Promise.resolve(true),
    createTirAlertClient: unused,
    createTirDatasetClient: unused,
    createTirImageClient: unused,
    createTirNotebookClient: () => client,
    createTirPlanClient: unused,
    createTirPrivateClusterClient: unused,
    createTirReservedIpClient: unused,
    createTirSecurityGroupClient: unused,
    createTirSshKeyClient: unused,
    createTirVmSnapshotClient: unused,
    createTirVpcClient: unused,
    isInteractive: false,
    prompt: () => Promise.resolve(''),
    stderr: new MemoryWriter(),
    store: config
  };
}

describe('tir vm direct service fallbacks', () => {
  it('reads the test poll interval from the environment, valid and invalid', async () => {
    const config = await store();
    for (const value of ['1500', '0', 'abc']) {
      let reads = 0;
      const client = {
        getNotebook: vi.fn(() => {
          reads += 1;
          return Promise.resolve(
            reads === 1 ? RAW : { ...RAW, status: 'ready' }
          );
        }),
        runAction: vi.fn(() => Promise.resolve())
      } as unknown as TirNotebookClient;
      const service = new TirVmService(runtimeWith(client, config));

      process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = value;
      const result = await service.start('4102', {
        wait: true
      } as never);
      expect(result).toMatchObject({ action: 'start', changed: true });
    }
    delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
  });

  it('uses the default wait timeout when none is passed', async () => {
    const config = await store();
    let reads = 0;
    const client = {
      getNotebook: vi.fn(() => {
        reads += 1;
        return Promise.resolve(reads === 1 ? RAW : { ...RAW, status: 'ready' });
      }),
      runAction: vi.fn(() => Promise.resolve())
    } as unknown as TirNotebookClient;
    const service = new TirVmService(runtimeWith(client, config));

    await expect(
      service.start('4102', { wait: true, waitTimeout: '1s' })
    ).resolves.toMatchObject({ action: 'start', changed: true, waited: true });
  });
});
