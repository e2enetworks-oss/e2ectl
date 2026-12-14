import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// A load balancer backend group names its members by the id each owning
// product uses; each id is checked with that product and sent as the
// reference the load balancer routes to. Every id here is made up.
const LB = '/gpu/gateway/9001/';

function ok(data: unknown, status = 200): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data, errors: {}, message: 'OK' }, status };
}

function autoscaleGroup(status: string): Record<string, unknown> {
  return {
    active_node_count: 2,
    desired_replicas: 2,
    id: 21,
    max_replicas: 5,
    min_replicas: 2,
    name: 'web-pool',
    policy_type: 'elastic_cpu',
    scale_mode: 'elastic',
    scheduled_policies: [],
    ssh_key_ids: [],
    status,
    vmpool_name: 'ag-web-7f3a'
  };
}

interface Fixture {
  run(args: string[]): ReturnType<typeof runBuiltCli>;
  server: TestHttpServer;
  stop(): Promise<void>;
}

async function start(
  routes: Record<string, HttpRouteHandler>
): Promise<Fixture> {
  const server = await startTestHttpServer({
    [`GET ${LB}`]: () =>
      ok({
        became_ready_at: '2026-12-08T09:36:00Z',
        id: 9001,
        lb_type: 'L7',
        name: 'web',
        sku_item_price_id: 4102,
        status: 'Running'
      }),
    [`POST ${LB}target-groups/`]: (request) =>
      ok({ ...(JSON.parse(request.body) as object), id: 7002 }, 201),
    'GET /gpu/notebooks/': () =>
      ok([
        {
          id: 501,
          kind: 'vm',
          name: 'web-1',
          slug_name: 'n-web-1-a1b2',
          status: 'Ready'
        }
      ]),
    'GET /gpu/notebooks/autoscale-groups/': () =>
      ok([autoscaleGroup('Running')]),
    ...routes
  });
  const home: TempHome = await createTempHome();
  await home.writeConfig({
    default: 'work',
    profiles: {
      work: {
        api_key: 'work-key',
        auth_token: 'work-token',
        tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
      }
    }
  });
  return {
    run: (args) =>
      runBuiltCli(
        [
          '--json',
          'tir',
          'load-balancer',
          'backend-group',
          'create',
          '9001',
          '--name',
          'pool',
          ...args
        ],
        {
          env: {
            HOME: home.path,
            [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
          }
        }
      ),
    server,
    stop: async () => {
      await server.close();
      await home.cleanup();
    }
  };
}

function sent(server: TestHttpServer): Record<string, unknown>[] {
  return server.requests
    .filter((request) => request.method === 'POST')
    .map((request) => JSON.parse(request.body) as Record<string, unknown>);
}

describe('load balancer backends from other products', () => {
  it('sends a VM as its platform name, read from the VM product', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/501/': () =>
        ok({
          id: 501,
          kind: 'vm',
          name: 'web-1',
          slug_name: 'n-web-1-a1b2',
          status: 'Ready'
        })
    });
    try {
      const result = await fixture.run(['--vm-id', '501']);
      expect(result.exitCode).toBe(0);
      expect(sent(fixture.server)).toEqual([
        expect.objectContaining({
          backend_type: 'vm',
          targets: [{ name: 'web-1', resource_ref: 'n-web-1-a1b2', weight: 1 }]
        })
      ]);
      expect(JSON.parse(result.stdout)).toMatchObject({
        items: [{ targets: [{ resource_ref: 'n-web-1-a1b2', vm_id: 501 }] }]
      });
    } finally {
      await fixture.stop();
    }
  });

  it('checks a model endpoint is ready and sends its id', async () => {
    const fixture = await start({
      'GET /gpu/serving/inference/61/': () =>
        ok({ id: 61, name: 'llama', status: 'Ready' }),
      'GET /gpu/serving/inference/62/': () =>
        ok({ id: 62, name: 'mistral', status: 'Deploying' })
    });
    try {
      const result = await fixture.run(['--endpoint-id', '61']);
      expect(result.exitCode).toBe(0);
      expect(sent(fixture.server)[0]).toMatchObject({
        backend_type: 'inference',
        targets: [{ name: 'llama', resource_ref: '61', weight: 1 }]
      });

      const busy = await fixture.run(['--endpoint-id', '62']);
      expect(busy.exitCode).toBe(2);
      expect(sent(fixture.server)).toHaveLength(1);
    } finally {
      await fixture.stop();
    }
  });

  it('sends an Auto Scaling Group as its pool name, only when running', async () => {
    let status = 'Running';
    const fixture = await start({
      'GET /gpu/notebooks/autoscale-groups/21/': () =>
        ok(autoscaleGroup(status))
    });
    try {
      const result = await fixture.run(['--autoscale-group-id', '21']);
      expect(result.exitCode).toBe(0);
      expect(sent(fixture.server)[0]).toMatchObject({
        backend_type: 'autoscale',
        targets: [{ name: 'web-pool', resource_ref: 'ag-web-7f3a', weight: 1 }]
      });
      expect(JSON.parse(result.stdout)).toMatchObject({
        items: [{ targets: [{ autoscale_group_id: 21 }] }]
      });

      status = 'Stopped';
      const stopped = await fixture.run(['--autoscale-group-id', '21']);
      expect(stopped.exitCode).toBe(2);
      expect(sent(fixture.server)).toHaveLength(1);
    } finally {
      await fixture.stop();
    }
  });

  it('refuses mixed kinds in one group before any call', async () => {
    const fixture = await start({});
    try {
      const result = await fixture.run([
        '--vm-id',
        '501',
        '--autoscale-group-id',
        '21'
      ]);
      expect(result.exitCode).toBe(2);
      expect(fixture.server.requests).toHaveLength(0);
    } finally {
      await fixture.stop();
    }
  });
});
