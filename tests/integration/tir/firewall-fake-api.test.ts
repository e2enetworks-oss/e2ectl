import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

const FIREWALL = {
  admin_access: {
    allowed_sources: ['203.0.113.4/32'],
    open: true,
    password_available: true,
    public: false,
    url: 'https://198.51.100.20:10443',
    username: 'admin'
  },
  id: 9,
  name: 'edge-fw',
  public_ip: '198.51.100.20',
  published_ports: { ip: '198.51.100.20', ports: [] },
  status: 'Running'
};

function ok(data: unknown): ReturnType<HttpRouteHandler> {
  return { body: { code: 200, data, errors: {}, message: 'OK' } };
}

async function runAgainst(
  handlers: Record<string, HttpRouteHandler>,
  args: string[]
) {
  const server = await startTestHttpServer(handlers);
  const tempHome = await createTempHome();
  try {
    await tempHome.writeConfig({
      default: 'work',
      profiles: {
        work: {
          api_key: 'work-key',
          auth_token: 'work-token',
          tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
        }
      }
    });
    const result = await runBuiltCli(['--json', 'tir', 'firewall', ...args], {
      env: {
        HOME: tempHome.path,
        [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
      }
    });
    return { requests: server.requests, result };
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

describe('tir firewall against a fake TIR API', () => {
  it('adds a port by reading the list and writing it back whole', async () => {
    const { requests, result } = await runAgainst(
      {
        'GET /gpu/firewall/9/published-ports/': () =>
          ok({ ip: '198.51.100.20', ports: [{ port: 443, protocol: 'TCP' }] }),
        'PUT /gpu/firewall/9/published-ports/': (request) =>
          ok({ ip: '198.51.100.20', ...JSON.parse(request.body) })
      },
      ['port', 'add', '9', '--port', '51820', '--protocol', 'udp']
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'port-add',
      changed: true,
      item: {
        ports: [
          { port: 443, protocol: 'tcp' },
          { port: 51820, protocol: 'udp' }
        ]
      }
    });
    const put = requests.find((request) => request.method === 'PUT');
    expect(JSON.parse(put?.body ?? '{}')).toEqual({
      ports: [
        { port: 443, protocol: 'TCP' },
        { port: 51820, protocol: 'UDP' }
      ]
    });
    expect(put?.query).toMatchObject({
      location: 'Delhi',
      project_id: '91011'
    });
  }, 30_000);

  it('shows the admin password once, and a second call explains it is gone', async () => {
    const shown = await runAgainst(
      {
        'GET /gpu/firewall/9/': () => ok(FIREWALL),
        'POST /gpu/firewall/9/admin-access/password/': () =>
          ok({ password: 'S3cret-once', username: 'admin' })
      },
      ['credential', 'get', '9', '--force']
    );
    expect(shown.result.exitCode).toBe(0);
    expect(JSON.parse(shown.result.stdout)).toMatchObject({
      item: { password: 'S3cret-once', username: 'admin' }
    });

    const again = await runAgainst(
      {
        'GET /gpu/firewall/9/': () => ok(FIREWALL),
        'POST /gpu/firewall/9/admin-access/password/': () => ({
          body: {
            code: 409,
            data: {},
            errors:
              'The password was already shown. Change it in the FortiGate UI.',
            message:
              'The password was already shown. Change it in the FortiGate UI.'
          },
          status: 409
        })
      },
      ['credential', 'get', '9', '--force']
    );
    expect(again.result.exitCode).toBe(1);
    expect(again.result.stdout).toBe('');
    expect(again.result.stderr).toContain('TIR_FIREWALL_PASSWORD_SHOWN');
  }, 30_000);
});
