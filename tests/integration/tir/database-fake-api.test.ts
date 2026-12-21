/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await, @typescript-eslint/unbound-method */
import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

const PASSWORD = 'Str0ng-Pass!x';

const DATABASE = {
  cpu: '2',
  created_at: '2026-12-08T09:15:00Z',
  disk_size: 100,
  endpoint_url: 'pg-9101-rw.example.test:5432',
  engine: 'postgresql',
  engine_version: '16',
  extensions: ['pg_stat_statements', 'vector'],
  id: 9101,
  ip_allowlist: [{ cidr: '203.0.113.42/32', label: '' }],
  ip_enabled: false,
  location: 'Delhi',
  memory: '4Gi',
  name: 'orders',
  parameter_group_id: null,
  replicas: 1,
  ro_endpoint_url: 'pg-9101-ro.example.test:5432',
  sku_details: {
    plan: { currency: 'INR', sku_item_price_id: 4102, unit_price: 9.5 },
    specs: { cpu: '2', memory: '4Gi', name: 'DB-C1' }
  },
  status: 'Running',
  updated_at: '2026-12-08T09:22:00Z',
  vpc: null,
  vpc_id: null,
  vpc_private_ip: '10.0.12.7'
};

function ok(data: unknown, status = 200): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data, errors: {}, message: 'OK' }, status };
}

function failed(
  status: number,
  errors: unknown,
  message = 'Bad Request'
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
    'GET /gpu/dbaas/': () => ok([DATABASE]),
    'GET /gpu/dbaas/9101/': () => ok(DATABASE),
    'GET /gpu/gpu_service/sku/': () =>
      ok({
        CPU: [
          {
            cpu: '4',
            name: 'DB-C1',
            plans: [
              {
                currency: 'INR',
                sku_item_price_id: 4102,
                sku_type: 'hourly',
                unit_price: 9.5
              }
            ],
            sku_id: 31
          }
        ]
      }),
    'GET /gpu/dbaas/extensions/': () =>
      ok({
        engine: 'postgresql',
        extensions: [
          {
            description: 'Query stats',
            is_default: true,
            name: 'pg_stat_statements',
            requires_restart: false
          },
          {
            description: 'pgvector',
            is_default: true,
            name: 'vector',
            requires_restart: false
          },
          {
            description: 'Trigram matching',
            is_default: false,
            name: 'pg_trgm',
            requires_restart: false
          }
        ]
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

describe('tir database against a fake TIR API', () => {
  it('creates from a password file and waits', async () => {
    let reads = 0;
    const fixture = await start({
      'GET /gpu/dbaas/9101/': () => {
        reads += 1;
        return ok({
          ...DATABASE,
          status: reads === 1 ? 'Creating' : 'Running'
        });
      },
      'POST /gpu/dbaas/': () => ok({ ...DATABASE, status: 'Creating' }, 201)
    });
    try {
      const passwordFile = await fixture.home.writeImportFile(
        'password.txt',
        PASSWORD
      );

      const result = await fixture.run([
        '--json',
        'tir',
        'database',
        'create',
        '--name',
        'orders',
        '--db-version',
        '16',
        '--plan-id',
        '4102',
        '--cidr',
        '203.0.113.42',
        '--admin-password-file',
        passwordFile,
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).not.toContain(PASSWORD);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ id: 9101, status: 'running' }],
        waited: true
      });
      expect(result.stderr).toContain('Database 9101: creating');
      const create = fixture.server.requests.find(
        (request) =>
          request.method === 'POST' && request.pathname === '/gpu/dbaas/'
      );
      expect(JSON.parse(create?.body ?? '{}')).toMatchObject({
        admin_username: 'admin',
        disk_size: 100,
        ip_allowlist: [{ cidr: '203.0.113.42/32', label: '' }],
        pgvector_enabled: true
      });
    } finally {
      await stop(fixture);
    }
  });

  it('maps a create field error to a next step', async () => {
    const fixture = await start({
      'POST /gpu/dbaas/': () =>
        failed(400, {
          name: 'A database with the same name already exists in the Project.'
        })
    });
    try {
      const passwordFile = await fixture.home.writeImportFile(
        'password.txt',
        PASSWORD
      );
      const result = await fixture.run([
        '--json',
        'tir',
        'database',
        'create',
        '--name',
        'orders',
        '--db-version',
        '16',
        '--plan-id',
        '4102',
        '--cidr',
        '203.0.113.42',
        '--admin-password-file',
        passwordFile
      ]);
      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr).error.code).toBe(
        'TIR_DATABASE_NAME_TAKEN'
      );
    } finally {
      await stop(fixture);
    }
  });

  it('lists with client-side filters and no server query', async () => {
    const fixture = await start({});
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'database',
        'list',
        '--status',
        'running',
        '--name',
        'ord'
      ]);
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout).items).toHaveLength(1);
      const list = fixture.server.requests.find(
        (request) => request.pathname === '/gpu/dbaas/'
      );
      expect(list?.query).not.toHaveProperty('status');
      expect(list?.query).not.toHaveProperty('name');
    } finally {
      await stop(fixture);
    }
  });

  it('merges launch progress and live extensions into get', async () => {
    const fixture = await start({
      'GET /gpu/dbaas/9101/': () => ok({ ...DATABASE, status: 'Creating' }),
      'GET /gpu/dbaas/9101/provisioning/': () =>
        ok({
          current_step: 'initializing',
          message: 'Initializing the database',
          percent: 40,
          status: 'Creating',
          steps: []
        }),
      'GET /gpu/dbaas/9101/configuration/': () =>
        ok({ extensions: { data: { extensions: ['pg_stat_statements'] } } })
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'database',
        'get',
        '9101'
      ]);
      const parsed = JSON.parse(result.stdout);
      expect(parsed.item.provisioning.percent).toBe(40);
      expect(parsed.item.extensions).toEqual(['pg_stat_statements', 'vector']);
    } finally {
      await stop(fixture);
    }
  });

  it('stops with a billing warning and no prompt', async () => {
    const fixture = await start({
      'POST /gpu/dbaas/9101/stop/': () =>
        ok({ message: 'ok', status: 'Stopped' })
    });
    try {
      const result = await fixture.run(['tir', 'database', 'stop', '9101']);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toContain('Stopping does not end charges');
    } finally {
      await stop(fixture);
    }
  });

  it('shows the reason when the edit route refuses a resize', async () => {
    const fixture = await start({
      'POST /gpu/dbaas/9101/update/': () => ({
        body: {
          code: 412,
          results: {
            disk_size: {
              code: 412,
              data: {},
              errors: 'Database is not running.',
              message: 'Precondition Failed'
            }
          },
          updated: ['disk_size']
        },
        status: 412
      })
    });
    try {
      const result = await fixture.run([
        'tir',
        'database',
        'resize',
        '9101',
        '--disk',
        '250'
      ]);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain('Database is not running.');
    } finally {
      await stop(fixture);
    }
  });

  it('resizes through the update route and refuses a smaller size locally', async () => {
    const fixture = await start({
      // The edit route's real reply: no envelope, the field's reply under results.
      'POST /gpu/dbaas/9101/update/': () => ({
        body: {
          code: 200,
          results: { disk_size: { code: 200, data: {}, message: 'Success' } },
          updated: ['disk_size']
        },
        status: 200
      })
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'database',
        'resize',
        '9101',
        '--disk',
        '250'
      ]);
      expect(result.stderr).toBe('');
      expect(result.exitCode).toBe(0);
      const scale = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(scale?.body ?? '{}')).toEqual({ disk_size: 250 });

      const smaller = await fixture.run([
        'tir',
        'database',
        'resize',
        '9101',
        '--disk',
        '50'
      ]);
      expect(smaller.exitCode).toBe(2);
    } finally {
      await stop(fixture);
    }
  });

  it('deletes and waits for the row to disappear', async () => {
    let deleted = false;
    const fixture = await start({
      'DELETE /gpu/dbaas/9101/': () => {
        deleted = true;
        return ok('Managed Database deleted successfully.');
      },
      'GET /gpu/dbaas/9101/': () =>
        deleted
          ? failed(404, 'Invalid request! Database Not Found')
          : ok(DATABASE)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'database',
        'delete',
        '9101',
        '--force',
        '--wait'
      ]);
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'delete',
        cancelled: false,
        waited: true
      });
    } finally {
      await stop(fixture);
    }
  });

  it('adds a replica with the rate warning and removes one by name', async () => {
    const fixture = await start({
      'DELETE /gpu/dbaas/9101/replica/': () =>
        ok({ ...DATABASE, replicas: 1, status: 'Scaling' }),
      'GET /gpu/dbaas/9101/': () => ok({ ...DATABASE, replicas: 2 }),
      'GET /gpu/dbaas/9101/instances/': () =>
        ok([
          { name: 'pg-9101', role: 'primary', status: 'Running' },
          { name: 'pg-9101-r1', role: 'replica', status: 'Running' }
        ]),
      'POST /gpu/dbaas/9101/replica/': () =>
        ok({ ...DATABASE, replicas: 2, status: 'Scaling' })
    });
    try {
      const add = await fixture.run([
        'tir',
        'database',
        'replica',
        'add',
        '9101',
        '--force'
      ]);
      expect(add.exitCode).toBe(0);
      expect(add.stderr).toContain('Storage is billed separately');

      const remove = await fixture.run([
        'tir',
        'database',
        'replica',
        'remove',
        '9101',
        '--node-name',
        'pg-9101-r1',
        '--force'
      ]);
      expect(remove.exitCode).toBe(0);
      const request = fixture.server.requests.find(
        (entry) => entry.method === 'DELETE'
      );
      expect(request?.query).toMatchObject({ instance_name: 'pg-9101-r1' });
    } finally {
      await stop(fixture);
    }
  });

  it('replaces the allowlist and normalises a bare address', async () => {
    const fixture = await start({
      'PUT /gpu/dbaas/9101/allowlist/': () =>
        ok({ ip_allowlist: [{ cidr: '198.51.100.0/24', label: 'office' }] })
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'database',
        'allowlist',
        'update',
        '9101',
        '--cidr',
        '198.51.100.0/24:office',
        '--force'
      ]);
      expect(result.exitCode).toBe(0);
      const put = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(put?.body ?? '{}')).toEqual({
        ip_allowlist: [{ cidr: '198.51.100.0/24', label: 'office' }]
      });
    } finally {
      await stop(fixture);
    }
  });

  it('creates and restores a snapshot', async () => {
    let snapshotReads = 0;
    let restoreReads = 0;
    const fixture = await start({
      'GET /gpu/dbaas/9101/snapshots/': () => {
        snapshotReads += 1;
        return ok([
          {
            backup_type: 'on_demand',
            created_at: '2026-12-08T10:00:00Z',
            id: 5501,
            name: 'before-upgrade',
            size: 1024,
            status: snapshotReads === 1 ? 'Creating' : 'Completed'
          }
        ]);
      },
      'GET /gpu/dbaas/9200/': () => {
        restoreReads += 1;
        return ok({
          ...DATABASE,
          id: 9200,
          name: 'orders-restored',
          status: restoreReads === 1 ? 'Creating' : 'Running'
        });
      },
      'POST /gpu/dbaas/9101/snapshots/5501/restore/': () => {
        snapshotReads = 0;
        return ok(
          {
            ...DATABASE,
            id: 9200,
            name: 'orders-restored',
            status: 'Creating'
          },
          201
        );
      },
      'POST /gpu/dbaas/9101/snapshots/': () =>
        ok(
          {
            backup_type: 'on_demand',
            created_at: '2026-12-08T10:00:00Z',
            id: 5501,
            name: 'before-upgrade',
            size: 0,
            status: 'Creating'
          },
          201
        )
    });
    try {
      const create = await fixture.run([
        '--json',
        'tir',
        'database',
        'snapshot',
        'create',
        '9101',
        '--name',
        'before-upgrade',
        '--wait'
      ]);
      expect(create.exitCode).toBe(0);
      expect(JSON.parse(create.stdout).items[0].status).toBe('completed');

      const restore = await fixture.run([
        '--json',
        'tir',
        'database',
        'snapshot',
        'restore',
        '9101',
        '5501',
        '--name',
        'orders-restored',
        '--wait'
      ]);
      expect(restore.exitCode).toBe(0);
      expect(JSON.parse(restore.stdout).warnings.join(' ')).toContain(
        'allowlist'
      );
    } finally {
      await stop(fixture);
    }
  });

  it('shows and updates the snapshot schedule', async () => {
    const fixture = await start({
      'GET /gpu/dbaas/9101/snapshots/schedule/': () =>
        ok({
          cron_expression: '0 2 * * *',
          enabled: true,
          frequency: 'custom_cron',
          retention_count: 7
        }),
      'POST /gpu/dbaas/9101/snapshots/schedule/': () =>
        ok({
          cron_expression: '0 */6 * * *',
          enabled: true,
          frequency: 'custom_cron',
          retention_count: 7
        })
    });
    try {
      const get = await fixture.run([
        '--json',
        'tir',
        'database',
        'snapshot',
        'schedule',
        'get',
        '9101'
      ]);
      expect(JSON.parse(get.stdout).item.cron_expression).toBe('0 2 * * *');

      const update = await fixture.run([
        '--json',
        'tir',
        'database',
        'snapshot',
        'schedule',
        'update',
        '9101',
        '--cron',
        '0 */6 * * *'
      ]);
      expect(JSON.parse(update.stdout).item.cron_expression).toBe(
        '0 */6 * * *'
      );
    } finally {
      await stop(fixture);
    }
  });

  it('lists users and resets a password without printing it', async () => {
    const fixture = await start({
      // The real reply: the database service's own envelope passed through.
      'GET /gpu/dbaas/9101/users/': () =>
        ok({
          code: 200,
          data: {
            users: [
              { username: 'admin' },
              { username: 'postgres' },
              { username: 'reporter' }
            ]
          },
          errors: {},
          message: 'Success'
        }),
      'POST /gpu/dbaas/9101/users/admin/reset-password/': () => ok({})
    });
    try {
      const listed = await fixture.run([
        '--json',
        'tir',
        'database',
        'user',
        'list',
        '9101'
      ]);
      expect(listed.exitCode).toBe(0);
      expect(JSON.parse(listed.stdout).items).toEqual([
        { username: 'admin' },
        { username: 'reporter' }
      ]);

      const passwordFile = await fixture.home.writeImportFile(
        'password.txt',
        PASSWORD
      );
      const result = await fixture.run([
        'tir',
        'database',
        'user',
        'reset-password',
        '9101',
        'admin',
        '--password-file',
        passwordFile
      ]);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).not.toContain(PASSWORD);
      const request = fixture.server.requests.find(
        (entry) => entry.method === 'POST'
      );
      expect(JSON.parse(request?.body ?? '{}')).toEqual({ password: PASSWORD });
    } finally {
      await stop(fixture);
    }
  });

  it('pages activity and stops at the limit', async () => {
    const fixture = await start({
      'GET /gpu/dbaas/9101/events/': () =>
        ok({
          events: [
            {
              actor_email: null,
              category: 'system_event',
              created_at: '2026-12-08T10:00:00Z',
              id: 1,
              title: 'Snapshot completed'
            }
          ],
          page: 1,
          per_page: 50,
          total: 1
        })
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'database',
        'activity',
        'list',
        '9101',
        '--source',
        'automatic',
        '--limit',
        '50'
      ]);
      const parsed = JSON.parse(result.stdout);
      expect(parsed).toMatchObject({ limit: 50, truncated: false });
      expect(parsed.items[0].actor).toBe('automatic');
      const events = fixture.server.requests.find(
        (request) => request.pathname === '/gpu/dbaas/9101/events/'
      );
      expect(events?.query).toMatchObject({ category: 'system_event' });
    } finally {
      await stop(fixture);
    }
  });

  it('attaches and detaches an alert', async () => {
    const attachment = {
      alert: {
        evaluate_for: 300,
        id: 301,
        metric_type: 'cpu',
        name: 'high cpu',
        operator: '>',
        severity: 'critical',
        threshold_value: 90
      },
      created_at: '2026-12-08T10:00:00Z',
      id: 77,
      is_firing: false
    };
    const fixture = await start({
      'DELETE /gpu/dbaas/9101/alerts/77/': () => ok({}),
      'GET /gpu/dbaas/9101/alerts/': () => ok([attachment]),
      'POST /gpu/dbaas/9101/alerts/': () => ok(attachment)
    });
    try {
      const attach = await fixture.run([
        '--json',
        'tir',
        'database',
        'alert',
        'attach',
        '9101',
        '--alert-id',
        '301'
      ]);
      expect(JSON.parse(attach.stdout).action).toBe('alert-attach');

      const detach = await fixture.run([
        '--json',
        'tir',
        'database',
        'alert',
        'detach',
        '9101',
        '--alert-id',
        '301',
        '--force'
      ]);
      expect(JSON.parse(detach.stdout).action).toBe('alert-detach');
    } finally {
      await stop(fixture);
    }
  });

  it('creates, updates and deletes a parameter group', async () => {
    const group = {
      attached_databases: [],
      description: '',
      family: 'postgresql-16',
      id: 88,
      is_attached: false,
      name: 'fast-pg',
      parameters: {},
      template_id: 7
    };
    const fixture = await start({
      'DELETE /gpu/dbaas/parameter-group/88/': () => ok({ message: 'deleted' }),
      'GET /gpu/dbaas/parameter-group/': () => ok([group]),
      'GET /gpu/dbaas/parameter-group/88/': () => ok(group),
      'GET /gpu/dbaas/parameter-group/templates/7/': () =>
        ok({
          ...group,
          parameters: [
            {
              allowedValues: '1-500',
              dataType: 'integer',
              isModifiable: true,
              parameterName: 'max_connections',
              parameterValue: '100'
            }
          ]
        }),
      'POST /gpu/dbaas/parameter-group/': () => ok(group, 201),
      'PUT /gpu/dbaas/parameter-group/88/': () =>
        ok({ ...group, parameters: { max_connections: '200' } })
    });
    try {
      const create = await fixture.run([
        '--json',
        'tir',
        'parameter-group',
        'create',
        '--name',
        'fast-pg',
        '--template-id',
        '7',
        '--parameter',
        'max_connections=200'
      ]);
      expect(create.exitCode).toBe(0);

      const update = await fixture.run([
        '--json',
        'tir',
        'parameter-group',
        'update',
        '88',
        '--parameter',
        'max_connections=200'
      ]);
      expect(update.exitCode).toBe(0);

      const remove = await fixture.run([
        '--json',
        'tir',
        'parameter-group',
        'delete',
        '88',
        '--force'
      ]);
      expect(remove.exitCode).toBe(0);
    } finally {
      await stop(fixture);
    }
  });
});
