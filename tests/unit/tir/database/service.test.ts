/* eslint-disable @typescript-eslint/require-await, @typescript-eslint/unbound-method */
// The service called directly, as commander would not: options it always
// fills (engine, disk, limit) left out, and no test poll interval set.
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirDatabaseClient } from '../../../../src/tir/database/index.js';
import { TirDatabaseService } from '../../../../src/tir/database/service.js';
import type { TirDatabaseApiItem } from '../../../../src/tir/database/types.js';
import type { TirParameterGroupClient } from '../../../../src/tir/parameter-group/index.js';
import type { TirPlanClient } from '../../../../src/tir/plan/index.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';

const PASSWORD = 'Str0ng-Passw0rd!';

const RUNNING: TirDatabaseApiItem = {
  engine: 'postgresql',
  engine_version: '16',
  id: 9101,
  name: 'orders',
  status: 'Running'
};

async function service(client: Partial<TirDatabaseClient>): Promise<{
  client: TirDatabaseClient;
  service: TirDatabaseService;
}> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-database-service-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const full = {
    getConfiguration: vi.fn(async () => ({})),
    getDatabase: vi.fn(async () => RUNNING),
    ...client
  } as unknown as TirDatabaseClient;
  const planClient = {
    listPlans: vi.fn(async () => ({
      cpu: [
        {
          name: 'DB-C1',
          plans: [
            { sku_item_price_id: 4102, sku_type: 'hourly', unit_price: 9.5 }
          ],
          series: 'cpu'
        }
      ]
    }))
  } as unknown as TirPlanClient;
  return {
    client: full,
    service: new TirDatabaseService({
      confirm: vi.fn(async () => true),
      createTirDatabaseClient: () => full,
      createTirParameterGroupClient: () => ({}) as TirParameterGroupClient,
      createTirPlanClient: () => planClient,
      isInteractive: false,
      progress: vi.fn(),
      prompt: vi.fn(async () => ''),
      promptSecret: vi.fn(async () => ''),
      readText: vi.fn(async () => `${PASSWORD}\n`),
      store
    })
  };
}

describe('TirDatabaseService defaults', () => {
  it('creates with the default engine and disk and waits with the default poll', async () => {
    delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
    const { client, service: db } = await service({
      createDatabase: vi.fn(async () => ({ ...RUNNING, status: 'Creating' }))
    });
    const result = await db.create({
      adminPasswordFile: 'password.txt',
      cidr: ['203.0.113.42'],
      dbVersion: '16',
      defaultExtensions: false,
      name: 'orders',
      planId: '4102',
      wait: true
    });
    expect(client.createDatabase).toHaveBeenCalledWith(
      expect.objectContaining({
        admin_password: PASSWORD,
        disk_size: 100,
        engine: 'postgresql'
      })
    );
    expect(result.waited).toBe(true);
    expect(result.items[0]?.status).toBe('running');
    expect(result.warnings[0]).toContain('its 100 GB of storage');
  });

  it('ignores a test poll interval below one second', async () => {
    process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = '5';
    try {
      const { client, service: db } = await service({
        getDatabase: vi
          .fn()
          .mockResolvedValueOnce({ ...RUNNING, status: 'Stopped' })
          .mockResolvedValue(RUNNING),
        startDatabase: vi.fn(async () => undefined)
      });
      const result = await db.start('9101', { wait: true });
      expect(result).toMatchObject({ changed: true, waited: true });
      expect(client.startDatabase).toHaveBeenCalledWith(9101);
    } finally {
      delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
    }
  });

  it('lists the default 50 events when no limit is given', async () => {
    const { client, service: db } = await service({
      listEvents: vi.fn(async () => ({ events: [{ id: 1 }], total: 1 }))
    });
    const result = await db.activityList('9101', {});
    expect(result.limit).toBe(50);
    expect(result.items).toHaveLength(1);
    expect(result.truncated).toBe(false);
    expect(client.listEvents).toHaveBeenCalledWith(9101, {
      page: 1,
      perPage: 50
    });
  });
});
