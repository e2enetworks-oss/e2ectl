import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// Made-up VPC 12 in Delhi, project 91011.
const VPC = {
  assignable_ips: 250,
  attached_resources: 0,
  available_ips: 249,
  cidr: '172.16.0.0/24',
  created_at: '2026-12-01T10:00:00Z',
  created_by: 'someone@example.com',
  id: 12,
  location: 'Delhi',
  name: 'backend',
  network_mask: '255.255.255.0',
  status: 'Active',
  subnets: [{ id: 121 }]
};

function ok(data: unknown, status = 200): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data, errors: {}, message: 'OK' }, status };
}

function failed(
  status: number,
  errors: unknown,
  message: string
): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data: {}, errors, message }, status };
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
    'GET /gpu/vpc/': () => ok([VPC]),
    'GET /gpu/vpc/12/': () => ok(VPC),
    'GET /gpu/vpc/cidr/validate/': () =>
      ok({ cidr: '172.16.0.0/24', is_valid: true }),
    'GET /gpu/vpc/cidr/available/': () =>
      ok({
        max_prefix: 28,
        min_prefix: 16,
        ranges: [{ end: '172.16.255.255', start: '172.16.0.0' }]
      }),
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
          E2ECTL_TEST_TIR_POLL_INTERVAL_MS: '1000',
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

describe('tir vpc against a fake TIR API', () => {
  it('creates and waits: one JSON document on stdout, progress on stderr', async () => {
    let reads = 0;
    const fixture = await start({
      'GET /gpu/vpc/12/': () => {
        reads += 1;
        return ok({ ...VPC, status: reads === 1 ? 'Creating' : 'Active' });
      },
      'POST /gpu/vpc/': () => ok({ ...VPC, status: 'Creating' }, 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vpc',
        'create',
        '--name',
        'backend',
        '--cidr',
        '172.16.0.0/24',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ id: 12, status: 'active' }],
        waited: true
      });
      expect(result.stderr).toContain('VPC 12: creating');
      expect(result.stderr).toContain('VPC 12: active');
      const create = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(create?.body ?? '{}')).toEqual({
        cidr: '172.16.0.0/24',
        name: 'backend'
      });
      const validate = fixture.server.requests.find(
        (request) => request.pathname === '/gpu/vpc/cidr/validate/'
      );
      expect(validate?.query).toMatchObject({ cidr: '172.16.0.0/24' });
      expect(fixture.server.requests[0]?.query).toMatchObject({
        active_iam: '1234',
        location: 'Delhi',
        project_id: '91011'
      });
    } finally {
      await stop(fixture);
    }
  });

  it('stops on a refused CIDR with the free ranges and no create', async () => {
    const fixture = await start({
      'GET /gpu/vpc/cidr/validate/': () =>
        ok({
          error: 'CIDR 10.0.0.0/16 overlaps VPC frontend.',
          is_valid: false
        })
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vpc',
        'create',
        '--name',
        'backend',
        '--cidr',
        '10.0.0.0/16'
      ]);

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'TIR_VPC_CIDR_UNAVAILABLE' }
      });
      expect(result.stderr).toContain('172.16.0.0-172.16.255.255');
      expect(
        fixture.server.requests.some((request) => request.method === 'POST')
      ).toBe(false);
    } finally {
      await stop(fixture);
    }
  });

  it('lists and gets without the owner, and deletes only when forced', async () => {
    const fixture = await start({
      'DELETE /gpu/vpc/12/': () => ok('Deleted')
    });
    try {
      const list = await fixture.run(['--json', 'tir', 'vpc', 'list']);
      expect(JSON.parse(list.stdout)).toMatchObject({
        action: 'list',
        items: [{ id: 12, status: 'active' }]
      });
      expect(list.stdout).not.toContain('someone@example.com');
      expect(list.stdout).not.toContain('subnets');

      const refused = await fixture.run([
        '--json',
        'tir',
        'vpc',
        'delete',
        '12'
      ]);
      expect(refused.exitCode).toBe(2);
      expect(JSON.parse(refused.stderr)).toMatchObject({
        error: { code: 'CONFIRMATION_REQUIRED' }
      });

      const deleted = await fixture.run([
        '--json',
        'tir',
        'vpc',
        'delete',
        '12',
        '--force'
      ]);
      expect(deleted.exitCode).toBe(0);
      expect(JSON.parse(deleted.stdout)).toEqual({
        action: 'delete',
        cancelled: false,
        vpc_id: 12,
        waited: false
      });
      expect(
        fixture.server.requests.some((request) => request.method === 'DELETE')
      ).toBe(true);
    } finally {
      await stop(fixture);
    }
  });

  it('maps a delete 412 when a resource attached after the read', async () => {
    const fixture = await start({
      'DELETE /gpu/vpc/12/': () =>
        failed(
          412,
          'Detach all resources before deleting this VPC.',
          'Precondition Failed'
        )
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vpc',
        'delete',
        '12',
        '--force'
      ]);

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'TIR_VPC_IN_USE' }
      });
    } finally {
      await stop(fixture);
    }
  });
});
