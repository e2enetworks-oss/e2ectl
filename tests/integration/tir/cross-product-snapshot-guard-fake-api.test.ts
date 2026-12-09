import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// `tir vm snapshot delete` reads the Auto Scaling Groups through that
// product: a live group cloned from the snapshot adds a warning, and the
// delete still goes ahead. Made-up snapshot 9001 and group 501.
const SNAPSHOT = {
  id: 9001,
  image_details: { name: 'Ubuntu', version: '22.04', version_id: 98 },
  name: 'pre-upgrade',
  ready: true,
  status: 'ready',
  tier: 'local',
  vm_deleted: false,
  vm_id: 4102,
  vm_name: 'web-1'
};

const GROUP = {
  backup_snapshot_id: 9001,
  id: 501,
  name: 'web-pool',
  status: 'Running'
};

const SENTENCE =
  'Auto Scaling Group web-pool (501) was created from this snapshot; it cannot be relaunched without it.';

function ok(data: unknown, message = 'OK'): ReturnType<HttpRouteHandler> {
  return { body: { code: 200, data, errors: {}, message }, status: 200 };
}

async function start(groups: unknown[]): Promise<{
  home: TempHome;
  run(args: string[]): ReturnType<typeof runBuiltCli>;
  server: TestHttpServer;
}> {
  const server = await startTestHttpServer({
    'GET /gpu/notebooks/autoscale-groups/': () => ok(groups),
    'GET /gpu/notebooks/vm/snapshots/': () => ok([SNAPSHOT]),
    'DELETE /gpu/notebooks/vm/snapshots/9001/': () =>
      ok({ id: 9001 }, 'Snapshot deleted')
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

function deletes(server: TestHttpServer): string[] {
  return server.requests
    .filter((request) => request.method === 'DELETE')
    .map((request) => request.pathname);
}

describe('snapshot delete guard across products', () => {
  it('asks with the group named, and needs --force without a terminal', async () => {
    const fixture = await start([GROUP]);
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'delete',
        '9001'
      ]);

      expect(result.exitCode).toBe(2);
      const error = JSON.parse(result.stderr) as {
        error: { code: string; details: string[] };
      };
      expect(error.error.code).toBe('CONFIRMATION_REQUIRED');
      expect(error.error.details.join(' ')).toContain(`${SENTENCE} Continue?`);
      expect(deletes(fixture.server)).toEqual([]);
    } finally {
      await fixture.server.close();
      await fixture.home.cleanup();
    }
  });

  it('skips the prompt with --force, keeps the warning and deletes', async () => {
    const fixture = await start([GROUP]);
    try {
      const json = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'delete',
        '9001',
        '--force'
      ]);
      expect(json.exitCode).toBe(0);
      expect(JSON.parse(json.stdout)).toEqual({
        action: 'snapshot-delete',
        cancelled: false,
        message: 'Snapshot deleted',
        snapshot_id: 9001,
        waited: false,
        warnings: [SENTENCE]
      });

      const human = await fixture.run([
        'tir',
        'vm',
        'snapshot',
        'delete',
        '9001',
        '--force'
      ]);
      expect(human.stdout).toBe('Deleted snapshot 9001.\n');
      expect(human.stderr).toContain(SENTENCE);

      expect(deletes(fixture.server)).toEqual([
        '/gpu/notebooks/vm/snapshots/9001/',
        '/gpu/notebooks/vm/snapshots/9001/'
      ]);
    } finally {
      await fixture.server.close();
      await fixture.home.cleanup();
    }
  });

  it('adds nothing when no group was created from the snapshot', async () => {
    const fixture = await start([{ ...GROUP, backup_snapshot_id: 8801 }]);
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'delete',
        '9001',
        '--force'
      ]);

      expect(JSON.parse(result.stdout)).not.toHaveProperty('warnings');
      expect(deletes(fixture.server)).toHaveLength(1);
    } finally {
      await fixture.server.close();
      await fixture.home.cleanup();
    }
  });
});
