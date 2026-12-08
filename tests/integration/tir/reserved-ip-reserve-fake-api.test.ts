import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// Made-up account 1234, project 91011 in Delhi; container 5513.
const NOTEBOOK = {
  id: 5513,
  kind: 'container',
  location: 'Delhi',
  name: 'keep-ip',
  status: 'ready'
};

function ok(data: unknown, status = 200): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data, errors: {}, message: 'OK' }, status };
}

interface Fixture {
  home: TempHome;
  run(args: string[]): ReturnType<typeof runBuiltCli>;
  server: TestHttpServer;
}

async function start(
  routes: Record<string, HttpRouteHandler>
): Promise<Fixture> {
  const server = await startTestHttpServer({
    'GET /gpu/notebooks/5513/': () => ok(NOTEBOOK),
    ...routes
  });
  const home = await createTempHome();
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
    home,
    run: (args) =>
      runBuiltCli(args, {
        env: {
          HOME: home.path,
          [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
        }
      }),
    server
  };
}

async function stop(fixture: Fixture): Promise<void> {
  await fixture.server.close();
  await fixture.home.cleanup();
}

describe('tir reserved-ip reserve against a fake TIR API', () => {
  it('keeps a container public IP and names container_id', async () => {
    const fixture = await start({
      'PUT /gpu/notebooks/5513/reserve-ip/': () =>
        ok({
          created_at: '2026-12-01T10:00:00Z',
          id: 78,
          ip_address: '203.0.113.78',
          location: 'Delhi',
          service_id: 5513,
          service_name: 'keep-ip',
          service_type: 'notebook',
          status: 'Unavailable'
        })
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'reserved-ip',
        'reserve',
        '--container-id',
        '5513',
        '--force'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'reserve',
        container_id: 5513,
        item: { id: 78, ip_address: '203.0.113.78' }
      });
      const write = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(write?.pathname).toBe('/gpu/notebooks/5513/reserve-ip/');
    } finally {
      await stop(fixture);
    }
  });
});
