/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await, @typescript-eslint/unbound-method */
import type { ApiEnvelope, ApiTransport } from '../../../../src/http/index.js';
import { createRuntime } from '../../../../src/app/runtime.js';
import { TirDatabaseApiClient } from '../../../../src/tir/database/client.js';
import {
  toDatabaseItem,
  toMetricSeries
} from '../../../../src/tir/database/normalizers.js';
import { TirParameterGroupApiClient } from '../../../../src/tir/parameter-group/client.js';
import {
  createStubTransport,
  describeCall
} from '../../../helpers/stub-transport.js';

function envelope<T>(data: T): ApiEnvelope<T> {
  return { code: 200, data, errors: {}, message: 'OK' };
}

function transport(data: unknown): ApiTransport {
  const response = envelope(data);
  return {
    delete: vi.fn(async () => response),
    get: vi.fn(async () => response),
    post: vi.fn(async () => response),
    request: vi.fn(async () => response)
  } as unknown as ApiTransport;
}

const DB = {
  engine: 'postgresql',
  engine_version: '16',
  id: 9101,
  name: 'orders',
  status: 'Running'
};

describe('TirDatabaseApiClient', () => {
  it('calls each database endpoint with its method, path and body', async () => {
    const { calls, transport: stub } = createStubTransport([DB]);
    const client = new TirDatabaseApiClient(stub);

    await client.listDatabases();
    await client.getDatabase(9101);
    await client.createDatabase({
      admin_password: 'x',
      admin_username: 'admin',
      engine: 'postgresql',
      engine_version: '16',
      ip_allowlist: [],
      name: 'orders',
      pgvector_enabled: true,
      sku_item_price_id: 4102
    });
    await client.resizeDatabase(9101, 250);
    await client.deleteDatabase(9101);
    await client.startDatabase(9101);
    await client.stopDatabase(9101);
    await client.restartDatabase(9101);
    await client.relaunch(9101);
    await client.getProvisioning(9101);
    await client.getConfiguration(9101);
    await client.connectDatabase(9101);
    await client.addReplica(9101);
    await client.removeReplica(9101, 'pg-9101-r1');
    await client.getAllowlist(9101);
    await client.updateAllowlist(9101, [
      { cidr: '203.0.113.42/32', label: '' }
    ]);
    await client.attachParameterGroup(9101, 88);
    await client.detachParameterGroup(9101);
    await client.addExtensions(9101, ['pg_trgm']);
    await client.attachVpc(9101, { vpc_id: 12 });
    await client.detachVpc(9101);
    await client.listSnapshots(9101);
    await client.createSnapshot(9101, 'before-upgrade');
    await client.deleteSnapshot(9101, 5501);
    await client.restoreSnapshot(9101, 5501, 'orders-restored');
    await client.getSchedule(9101);
    await client.updateSchedule(9101, {
      cron_expression: '0 2 * * *',
      frequency: 'custom_cron'
    });
    await client.deleteSchedule(9101);
    await client.listUsers(9101);
    await client.resetPassword(9101, 'admin', 'Str0ng-Pass!x');
    await client.listNodes(9101);
    await client.getMetrics(9101, '24h', 'pg-9101');
    await client.listEvents(9101, { page: 1, perPage: 50 });
    await client.listAlerts(9101);
    await client.attachAlert(9101, 301);
    await client.detachAlert(9101, 77);
    await client.listEngineVersions('postgresql');
    await client.listExtensions('postgresql');

    expect(calls.map(describeCall)).toMatchInlineSnapshot(`
      [
        "GET /dbaas/",
        "GET /dbaas/9101/",
        "POST /dbaas/ {"admin_password":"x","admin_username":"admin","engine":"postgresql","engine_version":"16","ip_allowlist":[],"name":"orders","pgvector_enabled":true,"sku_item_price_id":4102}",
        "POST /dbaas/9101/update/ {"disk_size":250}",
        "DELETE /dbaas/9101/",
        "POST /dbaas/9101/start/ {}",
        "POST /dbaas/9101/stop/ {}",
        "POST /dbaas/9101/restart/ {}",
        "POST /dbaas/9101/provisioning/ {}",
        "GET /dbaas/9101/provisioning/",
        "GET /dbaas/9101/configuration/",
        "GET /dbaas/9101/connect/",
        "POST /dbaas/9101/replica/ {}",
        "DELETE /dbaas/9101/replica/ query={"instance_name":"pg-9101-r1"}",
        "GET /dbaas/9101/allowlist/",
        "PUT /dbaas/9101/allowlist/ {"ip_allowlist":[{"cidr":"203.0.113.42/32","label":""}]}",
        "PUT /dbaas/9101/parameter-group/88/attach/ {}",
        "PUT /dbaas/9101/parameter-group/detach/ {}",
        "POST /dbaas/9101/update/ {"extensions":["pg_trgm"]}",
        "POST /dbaas/9101/update/ {"vpc_id":12}",
        "POST /dbaas/9101/update/ {"vpc_id":null}",
        "GET /dbaas/9101/snapshots/",
        "POST /dbaas/9101/snapshots/ {"name":"before-upgrade"}",
        "DELETE /dbaas/9101/snapshots/5501/",
        "POST /dbaas/9101/snapshots/5501/restore/ {"name":"orders-restored"}",
        "GET /dbaas/9101/snapshots/schedule/",
        "POST /dbaas/9101/snapshots/schedule/ {"cron_expression":"0 2 * * *","frequency":"custom_cron"}",
        "DELETE /dbaas/9101/snapshots/schedule/",
        "GET /dbaas/9101/users/",
        "POST /dbaas/9101/users/admin/reset-password/ {"password":"Str0ng-Pass!x"}",
        "GET /dbaas/9101/instances/",
        "GET /dbaas/9101/metrics/ query={"node":"pg-9101","range":"24h"}",
        "GET /dbaas/9101/events/ query={"page":"1","per_page":"50"}",
        "GET /dbaas/9101/alerts/",
        "POST /dbaas/9101/alerts/ {"alert_id":301}",
        "DELETE /dbaas/9101/alerts/77/",
        "GET /dbaas/versions/ query={"engine":"postgresql"}",
        "GET /dbaas/extensions/ query={"engine":"postgresql"}",
      ]
    `);
  });

  it('sends edits as the console does: the changed field only, no action', async () => {
    const post = vi.fn(async (_path: string, _options: unknown) => ({
      code: 200,
      results: {
        extensions: { code: 200, data: { already_installed: ['pg_trgm'] } }
      },
      updated: ['extensions']
    }));
    const client = new TirDatabaseApiClient({
      post
    } as unknown as ApiTransport);

    await client.resizeDatabase(9101, 40);
    await client.attachVpc(9101, { subnet_id: 7, vpc_id: 12 });
    await client.detachVpc(9101);
    expect(await client.addExtensions(9101, ['pg_trgm'])).toEqual({
      already_installed: ['pg_trgm']
    });
    expect(
      post.mock.calls.map((call) => (call[1] as { body: unknown }).body)
    ).toEqual([
      { disk_size: 40 },
      { subnet_id: 7, vpc_id: 12 },
      { vpc_id: null },
      { extensions: ['pg_trgm'] }
    ]);
  });

  it('accepts the object shapes the API also returns', async () => {
    const users = new TirDatabaseApiClient(
      transport({ users: [{ username: 'admin' }] })
    );
    expect(await users.listUsers(9101)).toEqual([{ username: 'admin' }]);

    // The backend passes the database service's envelope through.
    const wrapped = new TirDatabaseApiClient(
      transport({ code: 200, data: { users: [{ username: 'app' }] } })
    );
    expect(await wrapped.listUsers(9101)).toEqual([{ username: 'app' }]);

    const nodes = new TirDatabaseApiClient(
      transport({ instances: [{ name: 'pg-9101' }] })
    );
    expect(await nodes.listNodes(9101)).toEqual([{ name: 'pg-9101' }]);

    const dataNodes = new TirDatabaseApiClient(
      transport({ data: [{ name: 'pg-9101' }] })
    );
    expect(await dataNodes.listNodes(9101)).toEqual([{ name: 'pg-9101' }]);

    const alerts = new TirDatabaseApiClient(transport({ data: [{ id: 77 }] }));
    expect(await alerts.listAlerts(9101)).toEqual([{ id: 77 }]);
  });

  it('returns an empty list for a reply with nothing usable in it', async () => {
    const empty = new TirDatabaseApiClient(transport({}));
    expect(await empty.listNodes(9101)).toEqual([]);
    expect(await empty.listAlerts(9101)).toEqual([]);
    expect(await empty.listUsers(9101)).toEqual([]);

    const nullUsers = new TirDatabaseApiClient(transport({ users: null }));
    expect(await nullUsers.listUsers(9101)).toEqual([]);

    const wrappedText = new TirDatabaseApiClient(
      transport({ code: 200, data: 'no users' })
    );
    expect(await wrappedText.listUsers(9101)).toEqual([]);
  });

  it('reads an edit reply as it comes, before picking the field', async () => {
    const reply = {
      code: 200,
      results: { disk_size: { code: 200, data: { disk_size: 40 } } }
    };
    const post = vi.fn(
      async (
        _path: string,
        options: { parseResponse: (payload: unknown) => unknown }
      ) => options.parseResponse(reply)
    );
    const client = new TirDatabaseApiClient({
      post
    } as unknown as ApiTransport);
    expect(await client.resizeDatabase(9101, 40)).toEqual({ disk_size: 40 });
  });

  it('calls every parameter-group endpoint', async () => {
    const { calls, transport: stub } = createStubTransport([]);
    const client = new TirParameterGroupApiClient(stub);
    await client.listParameterGroups();
    await client.getParameterGroup(88);
    await client.createParameterGroup({ name: 'fast-pg', template_id: 7 });
    await client.updateParameterGroup(88, { name: 'fast-pg' });
    await client.deleteParameterGroup(88);
    await client.listTemplates();
    await client.getTemplate(7);

    expect(calls.map(describeCall)).toMatchInlineSnapshot(`
      [
        "GET /dbaas/parameter-group/",
        "GET /dbaas/parameter-group/88/",
        "POST /dbaas/parameter-group/ {"name":"fast-pg","template_id":7}",
        "PUT /dbaas/parameter-group/88/ {"name":"fast-pg"}",
        "DELETE /dbaas/parameter-group/88/",
        "GET /dbaas/parameter-group/templates/",
        "GET /dbaas/parameter-group/templates/7/",
      ]
    `);
  });
});

describe('tir database normalisers and runtime', () => {
  it('handles a plan-less, number-cpu, unit-memory row', () => {
    const item = toDatabaseItem({
      cpu: 2,
      engine: 'postgresql',
      engine_version: '16',
      id: 9101,
      memory: '2048Mi',
      name: 'orders',
      sku_details: null,
      status: 'Running',
      vpc: { status: null }
    });
    expect(item.plan).toBeNull();
    expect(item.cpu).toBe(2);
    expect(item.memory_gb).toBe(2);
    expect(item.vpc?.status).toBe('');
  });

  it('keeps a null time and empty label for a bad timestamp', () => {
    const result = toMetricSeries({
      meta: { unit: 'percent' },
      series: [[Number.NaN, 1]] as unknown as [number, number][]
    });
    expect(result.points[0]).toEqual({ label: '', time: null, value: 1 });
  });

  it('builds the database clients from the runtime', () => {
    const runtime = createRuntime();
    const credentials = {
      account_id: '1',
      api_key: 'key',
      auth_token: 'token',
      location: 'Delhi',
      project_id: '2'
    };
    expect(runtime.createTirDatabaseClient(credentials)).toBeInstanceOf(
      TirDatabaseApiClient
    );
    expect(runtime.createTirParameterGroupClient(credentials)).toBeInstanceOf(
      TirParameterGroupApiClient
    );
  });
});
