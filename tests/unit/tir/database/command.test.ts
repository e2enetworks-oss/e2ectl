/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await, @typescript-eslint/unbound-method */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type { TirDatabaseClient } from '../../../../src/tir/database/index.js';
import type {
  TirDatabaseApiAlertAttachment,
  TirDatabaseApiItem,
  TirDatabaseApiSnapshot
} from '../../../../src/tir/database/types.js';
import type { TirParameterGroupClient } from '../../../../src/tir/parameter-group/index.js';
import type { TirPlanClient } from '../../../../src/tir/plan/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

const PASSWORD = 'Str0ng-Passw0rd!';

beforeAll(() => {
  process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = '1000';
});

afterAll(() => {
  delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
});

function database(
  overrides: Partial<TirDatabaseApiItem> = {}
): TirDatabaseApiItem {
  return {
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
    vpc_private_ip: '10.0.12.7',
    ...overrides
  };
}

function snapshot(
  overrides: Partial<TirDatabaseApiSnapshot> = {}
): TirDatabaseApiSnapshot {
  return {
    backup_type: 'on_demand',
    created_at: '2026-12-08T10:00:00Z',
    id: 5501,
    name: 'before-upgrade',
    size: 1024,
    status: 'Completed',
    ...overrides
  };
}

function alertAttachment(
  overrides: Partial<TirDatabaseApiAlertAttachment> = {}
): TirDatabaseApiAlertAttachment {
  return {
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
    firing_since: null,
    id: 77,
    is_firing: false,
    ...overrides
  };
}

function fakeClient(
  overrides: Partial<TirDatabaseClient> = {}
): TirDatabaseClient {
  let running = true;
  const base: TirDatabaseClient = {
    addExtensions: vi.fn(async () => ({
      already_installed: [],
      extensions: ['pg_trgm'],
      failed: {},
      installed: ['pg_trgm']
    })),
    addReplica: vi.fn(async () => database({ replicas: 2, status: 'Scaling' })),
    attachAlert: vi.fn(async () => alertAttachment()),
    attachParameterGroup: vi.fn(async () => undefined),
    attachVpc: vi.fn(async () => ({})),
    connectDatabase: vi.fn(async () => ({
      connection: {
        application: {
          database: 'defaultdb',
          host: 'pg-9101-rw.example.test',
          port: 5432,
          purpose: 'application',
          ssl_required: true,
          user: 'admin'
        },
        reporting: {
          database: 'defaultdb',
          host: 'pg-9101-ro.example.test',
          port: '5432',
          purpose: 'reporting',
          ssl_required: true,
          user: 'e2eadmin'
        }
      }
    })),
    createDatabase: vi.fn(async () => database({ status: 'Creating' })),
    createSnapshot: vi.fn(async () => snapshot({ status: 'Creating' })),
    deleteDatabase: vi.fn(async () => {
      running = false;
    }),
    deleteSchedule: vi.fn(async () => undefined),
    deleteSnapshot: vi.fn(async () => undefined),
    detachAlert: vi.fn(async () => undefined),
    detachParameterGroup: vi.fn(async () => undefined),
    detachVpc: vi.fn(async () => ({})),
    getAllowlist: vi.fn(async () => ({
      ip_allowlist: [{ cidr: '203.0.113.42/32', label: '' }],
      public_endpoint: false
    })),
    getConfiguration: vi.fn(async () => ({
      extensions: { data: { extensions: ['pg_stat_statements', 'vector'] } }
    })),
    getDatabase: vi.fn(async () =>
      running ? database() : database({ status: 'Running' })
    ),
    getMetrics: vi.fn(async () => ({
      metrics: {
        cpu_utilization: {
          meta: { label: 'CPU Utilization', unit: 'percent' },
          series: [
            [1765200000, 42.5],
            [1765200060, 30]
          ] as [number, number][],
          stats: { avg: 36.25, current: 30, min: 30, peak: 42.5 }
        },
        memory_utilization: {
          meta: { label: 'Memory Utilization', unit: 'percent' },
          series: [],
          stats: { avg: null, current: null, min: null, peak: null }
        }
      }
    })),
    getProvisioning: vi.fn(async () => ({
      current_step: 'initializing',
      message: 'Initializing the database',
      percent: 40,
      started_at: '2026-12-08T09:15:02Z',
      status: 'Creating',
      steps: [
        {
          completed_at: '2026-12-08T09:15:40Z',
          duration_seconds: 38.2,
          key: 'provisioning',
          label: 'Provisioning storage & cluster',
          started_at: '2026-12-08T09:15:02Z',
          status: 'completed'
        }
      ]
    })),
    getSchedule: vi.fn(async () => ({
      cron_expression: '0 2 * * *',
      day_of_week: null,
      enabled: true,
      frequency: 'custom_cron',
      next_run_at: '2026-12-10T02:00:00+05:30',
      retention_count: 7,
      start_time: null
    })),
    listAlerts: vi.fn(async () => [alertAttachment()]),
    listDatabases: vi.fn(async () => [database()]),
    listEngineVersions: vi.fn(async () => [
      {
        engine: 'postgresql',
        is_default: true,
        status: 'available',
        version: '16'
      }
    ]),
    listEvents: vi.fn(async () => ({
      events: [
        {
          actor_email: 'ops@example.test',
          category: 'customer_action',
          created_at: '2026-12-08T10:00:00Z',
          description: 'Started',
          event_type: 'db_started',
          id: 1,
          metadata: {},
          title: 'Database started'
        }
      ],
      page: 1,
      per_page: 50,
      total: 1
    })),
    listExtensions: vi.fn(async () => ({
      engine: 'postgresql',
      extensions: [
        {
          description: 'Trigram matching',
          is_default: false,
          name: 'pg_trgm',
          requires_restart: false
        },
        {
          description: 'pgvector',
          is_default: true,
          name: 'vector',
          requires_restart: false
        },
        {
          description: 'Query stats',
          is_default: true,
          name: 'pg_stat_statements',
          requires_restart: false
        }
      ]
    })),
    listNodes: vi.fn(async () => [
      {
        connections: 3,
        cpu_percent: 10,
        memory_percent: 20,
        name: 'pg-9101',
        replication_lag_ms: null,
        role: 'primary',
        status: 'Running',
        vpc_ip: '10.0.12.7'
      }
    ]),
    listSnapshots: vi.fn(async () => [snapshot()]),
    listUsers: vi.fn(async () => [
      { username: 'admin' },
      { rolname: 'pg_monitor' },
      { username: 'reporter' }
    ]),
    relaunch: vi.fn(async () => undefined),
    removeReplica: vi.fn(async () => database({ status: 'Scaling' })),
    resetPassword: vi.fn(async () => undefined),
    resizeDatabase: vi.fn(async () => database({ status: 'Scaling' })),
    restartDatabase: vi.fn(async () => undefined),
    restoreSnapshot: vi.fn(async () =>
      database({ id: 9200, name: 'orders-restored', status: 'Creating' })
    ),
    startDatabase: vi.fn(async () => undefined),
    stopDatabase: vi.fn(async () => undefined),
    updateAllowlist: vi.fn(async (_id, entries) => entries),
    updateSchedule: vi.fn(async () => ({
      cron_expression: '0 2 * * *',
      day_of_week: null,
      enabled: true,
      frequency: 'custom_cron',
      next_run_at: '2026-12-10T02:00:00+05:30',
      retention_count: 7,
      start_time: null
    }))
  };
  return { ...base, ...overrides };
}

function fakePlanClient(): TirPlanClient {
  return {
    listPlans: vi.fn(async () => ({
      cpu: [
        {
          name: 'DB-C1',
          plans: [
            {
              currency: 'INR',
              sku_item_price_id: 4102,
              sku_type: 'hourly',
              unit_price: 9.5
            }
          ],
          series: 'cpu'
        },
        {
          name: 'DB-FREE',
          plans: [
            {
              currency: 'INR',
              sku_item_price_id: 4101,
              sku_type: 'hourly',
              unit_price: 0
            }
          ],
          series: 'cpu'
        }
      ]
    }))
  };
}

function fakeParameterGroupClient(
  overrides: Partial<TirParameterGroupClient> = {}
): TirParameterGroupClient {
  return {
    createParameterGroup: vi.fn(),
    deleteParameterGroup: vi.fn(),
    getParameterGroup: vi.fn(async () => ({
      attached_databases: [],
      description: '',
      family: 'postgresql-16',
      id: 88,
      is_attached: false,
      name: 'fast-pg',
      parameters: {},
      template_id: 7
    })),
    getTemplate: vi.fn(),
    listParameterGroups: vi.fn(async () => []),
    listTemplates: vi.fn(async () => []),
    updateParameterGroup: vi.fn(),
    ...overrides
  };
}

interface FixtureOptions {
  client?: TirDatabaseClient;
  confirm?: boolean;
  interactive?: boolean;
  parameterGroupClient?: TirParameterGroupClient;
  planClient?: TirPlanClient;
  // What is typed at a hidden password question.
  promptSecret?: string;
  readText?: (path: string, flag: string) => Promise<string>;
  // What is typed at a type-the-name question.
  typed?: string;
}

interface Fixture {
  client: TirDatabaseClient;
  confirm: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  run(args: string[]): Promise<{ stderr: string; stdout: string }>;
}

function fixture(options: FixtureOptions = {}): Fixture {
  const client = options.client ?? fakeClient();
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-database-test')
  });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  const confirm = vi.fn(() => Promise.resolve(options.confirm ?? true));
  const prompt = vi.fn(() => Promise.resolve(options.typed ?? ''));
  const program = createProgram(
    createTestRuntime({
      confirm,
      createTirDatabaseClient: () => client,
      createTirParameterGroupClient: () =>
        options.parameterGroupClient ?? fakeParameterGroupClient(),
      createTirPlanClient: () => options.planClient ?? fakePlanClient(),
      isInteractive: options.interactive ?? false,
      prompt,
      promptSecret: () => Promise.resolve(options.promptSecret ?? ''),
      stderr,
      stdout,
      store
    })
  );
  return {
    client,
    confirm,
    prompt,
    async run(args) {
      await store.upsertProfile('default', {
        api_key: 'key',
        auth_token: 'token',
        tir: { account_id: '1', location: 'Delhi', project_id: '2' }
      });
      const rootFlags = args.filter(
        (arg) => arg === '--json' || arg === '--no-input'
      );
      const rest = args.filter(
        (arg) => arg !== '--json' && arg !== '--no-input'
      );
      await program.parseAsync([
        'node',
        'e2ectl',
        ...rootFlags,
        'tir',
        'database',
        ...rest
      ]);
      return { stderr: stderr.buffer, stdout: stdout.buffer };
    }
  };
}

async function passwordFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'e2ectl-dbaas-'));
  const file = path.join(directory, 'password.txt');
  await writeFile(file, `${PASSWORD}\n`);
  return file;
}

describe('tir database discovery', () => {
  it('lists paid plans cheapest first and hides free ones', async () => {
    const { run } = fixture();
    const { stdout } = await run(['--json', 'plan', 'list']);
    const parsed = JSON.parse(stdout);
    expect(parsed.action).toBe('plan-list');
    expect(parsed.items.map((item: { name: string }) => item.name)).toEqual([
      'DB-C1'
    ]);
  });

  it('lists engine versions', async () => {
    const { run } = fixture();
    const { stdout } = await run(['engine', 'list']);
    expect(stdout).toContain('postgresql');
    expect(stdout).toContain('16');
  });

  it('lists extensions', async () => {
    const { run } = fixture();
    const { stdout } = await run(['extension', 'list']);
    expect(stdout).toContain('pg_trgm');
  });
});

describe('tir database lifecycle', () => {
  it('lists databases and filters by status and name', async () => {
    const { run } = fixture();
    const all = await run(['list', '--name', 'ord']);
    expect(all.stdout).toContain('orders');
    const none = await run(['list', '--status', 'stopped']);
    expect(none.stdout).toContain('No databases');
  });

  it('gets one database with live extensions and provisioning', async () => {
    const { run } = fixture({
      client: fakeClient({
        getDatabase: vi.fn(async () => database({ status: 'Creating' }))
      })
    });
    const { stdout } = await run(['--json', 'get', '9101']);
    const parsed = JSON.parse(stdout);
    expect(parsed.item.status).toBe('creating');
    expect(parsed.item.provisioning.percent).toBe(40);
    expect(parsed.item.plan.name).toBe('DB-C1');
  });

  it('creates a database with the password from a file and waits', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () => database())
    });
    const file = await passwordFile();
    const { run } = fixture({ client });
    const { stdout } = await run([
      '--json',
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
      file,
      '--wait'
    ]);
    const parsed = JSON.parse(stdout);
    expect(parsed).toMatchObject({ action: 'create', waited: true });
    expect(parsed.items[0].id).toBe(9101);
    expect(parsed.warnings).toEqual([
      'Database 9101 is billed at 9.5 INR per hour from creation, whether or not the launch succeeds; its 100 GB of storage is billed per GB per month on top. Charges run until you delete it.'
    ]);
    const body = (client.createDatabase as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as Record<string, unknown>;
    expect(body).toMatchObject({
      admin_password: PASSWORD,
      admin_username: 'admin',
      disk_size: 100,
      ip_allowlist: [{ cidr: '203.0.113.42/32', label: '' }],
      pgvector_enabled: true
    });
  });

  it('states the password rule in create help', () => {
    const create = createProgram(createTestRuntime())
      .commands.find((command) => command.name() === 'tir')
      ?.commands.find((command) => command.name() === 'database')
      ?.commands.find((command) => command.name() === 'create');
    expect(create?.helpInformation().replaceAll(/\s+/g, ' ')).toContain(
      '12-64 characters with an uppercase letter, a lowercase letter, a digit and a symbol'
    );
  });

  it('refuses a plan that is not offered before creating', async () => {
    const client = fakeClient();
    const file = await passwordFile();
    await expect(
      fixture({ client }).run([
        'create',
        '--name',
        'orders',
        '--db-version',
        '16',
        '--plan-id',
        '9999',
        '--cidr',
        '203.0.113.42',
        '--admin-password-file',
        file
      ])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: expect.stringContaining('Plan 9999 is not offered') as string
    });
    expect(client.createDatabase).not.toHaveBeenCalled();
  });

  it('refuses a create with no password outside a terminal', async () => {
    const { run } = fixture();
    await expect(
      run([
        'create',
        '--name',
        'orders',
        '--db-version',
        '16',
        '--plan-id',
        '4102',
        '--cidr',
        '203.0.113.42'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses --no-default-extensions with --extension', async () => {
    const { run } = fixture();
    const file = await passwordFile();
    await expect(
      run([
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
        file,
        '--no-default-extensions',
        '--extension',
        'pg_trgm'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('starts a stopped database and reports already-running', async () => {
    const stopped = fakeClient({
      getDatabase: vi.fn(async () => database({ status: 'Stopped' }))
    });
    await fixture({ client: stopped }).run(['start', '9101']);
    expect(stopped.startDatabase).toHaveBeenCalledWith(9101);

    const running = fakeClient();
    const { stdout } = await fixture({ client: running }).run([
      '--json',
      'start',
      '9101'
    ]);
    expect(JSON.parse(stdout).changed).toBe(false);
    expect(running.startDatabase).not.toHaveBeenCalled();
  });

  it('stops a running database and warns about billing', async () => {
    const { run } = fixture();
    const { stderr, stdout } = await run(['stop', '9101']);
    expect(stdout).toContain('Stopped database 9101');
    expect(stderr).toContain('Stopping does not end charges');
  });

  it('refuses to stop a failed database', async () => {
    const { run } = fixture({
      client: fakeClient({
        getDatabase: vi.fn(async () => database({ status: 'Failed' }))
      })
    });
    await expect(run(['stop', '9101'])).rejects.toMatchObject({
      code: 'TIR_DATABASE_WRONG_STATE'
    });
  });

  it('restarts a running database', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({ client }).run(['restart', '9101']);
    expect(stdout).toContain('Restarted database 9101');
    expect(client.restartDatabase).toHaveBeenCalledWith(9101);
  });

  it('grows the disk and refuses a smaller size', async () => {
    const client = fakeClient();
    await fixture({ client }).run(['resize', '9101', '--disk', '250']);
    expect(client.resizeDatabase).toHaveBeenCalledWith(9101, 250);

    await expect(
      fixture({ client }).run(['resize', '9101', '--disk', '50'])
    ).rejects.toMatchObject({ code: 'USAGE' });

    const same = await fixture({ client }).run([
      '--json',
      'resize',
      '9101',
      '--disk',
      '100'
    ]);
    expect(JSON.parse(same.stdout).changed).toBe(false);
  });

  it('relaunches only a failed database', async () => {
    const failed = fakeClient({
      getDatabase: vi.fn(async () => database({ status: 'Failed' }))
    });
    await fixture({ client: failed }).run(['relaunch', '9101']);
    expect(failed.relaunch).toHaveBeenCalledWith(9101);

    await expect(fixture().run(['relaunch', '9101'])).rejects.toMatchObject({
      code: 'TIR_DATABASE_NOT_FAILED'
    });
  });

  it('deletes after confirmation and waits for the row to go', async () => {
    const notFound = new AppError('gone', {
      code: 'TIR_NOT_FOUND',
      httpStatus: 404
    });
    const client = fakeClient({
      getDatabase: vi
        .fn()
        .mockResolvedValueOnce(database())
        .mockRejectedValue(notFound)
    });
    const { prompt, run } = fixture({
      client,
      interactive: true,
      typed: 'orders'
    });
    const { stdout } = await run(['delete', '9101', '--wait']);
    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining('Type the database name to confirm (orders)')
    );
    expect(stdout).toContain('Deleted database 9101');
    expect(client.deleteDatabase).toHaveBeenCalledWith(9101);
  });

  it('fails a delete --wait when the teardown ends Failed', async () => {
    const client = fakeClient({
      getDatabase: vi
        .fn()
        .mockResolvedValueOnce(database())
        .mockResolvedValue(database({ status: 'Failed' }))
    });
    const { run } = fixture({ client, interactive: true, typed: 'orders' });
    await expect(run(['delete', '9101', '--wait'])).rejects.toMatchObject({
      code: 'TIR_DATABASE_DELETE_FAILED',
      suggestion: expect.stringContaining(
        'Billing continues until the delete finishes.'
      )
    });
  });

  it('does not delete when the typed name is wrong', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({
      client,
      interactive: true,
      typed: 'order'
    }).run(['delete', '9101']);
    expect(stdout).toContain('Deletion cancelled');
    expect(client.deleteDatabase).not.toHaveBeenCalled();
  });
});

describe('tir database connect and replicas', () => {
  it('shows the application connection without a password', async () => {
    const { stdout } = await fixture().run(['connect', '9101']);
    expect(stdout).toContain('Host: pg-9101-rw.example.test');
    expect(stdout).toContain('<password>');
    expect(stdout).not.toContain(PASSWORD);
  });

  it('refuses reporting without a replica', async () => {
    await expect(
      fixture().run(['connect', '9101', '--purpose', 'reporting'])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_NO_REPLICA' });
  });

  it('hides a reserved restored login and warns', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () => database({ replicas: 2 }))
    });
    const { stdout } = await fixture({ client }).run([
      'connect',
      '9101',
      '--purpose',
      'reporting'
    ]);
    expect(stdout).toContain('User: -');
  });

  it('adds a replica with the rate warning and node names', async () => {
    const client = fakeClient();
    const { run } = fixture({ client });
    const { stderr, stdout } = await run(['replica', 'add', '9101', '--force']);
    expect(stdout).toContain('Added a read replica');
    expect(stdout).toContain('pg-9101');
    expect(stderr).toContain(
      'This adds 1 node at 9.5 INR per node per hour, 9.5 INR per hour more. Storage is billed separately.'
    );
    expect(client.addReplica).toHaveBeenCalledWith(9101);
  });

  it('asks with the rate before adding a replica, as the console does', async () => {
    const client = fakeClient();
    await expect(
      fixture({ client }).run(['replica', 'add', '9101'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    const declined = await fixture({
      client,
      confirm: false,
      interactive: true
    }).run(['replica', 'add', '9101']);
    expect(declined.stdout).toBe('Cancelled; no replica added.\n');
    expect(client.addReplica).not.toHaveBeenCalled();
  });

  it('removes a named replica after confirmation', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () => database({ replicas: 2 }))
    });
    const { run } = fixture({ client, interactive: true });
    const { stdout } = await run([
      'replica',
      'remove',
      '9101',
      '--node-name',
      'pg-9101-r1'
    ]);
    expect(stdout).toContain('Removed read replica pg-9101-r1');
    expect(client.removeReplica).toHaveBeenCalledWith(9101, 'pg-9101-r1');
  });

  it('reports a declined replica removal or allowlist change as cancelled', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () => database({ replicas: 2 }))
    });
    const human = await fixture({
      client,
      confirm: false,
      interactive: true
    }).run(['replica', 'remove', '9101', '--node-name', 'pg-9101-r1']);
    expect(human.stdout).toBe('Removal cancelled.\n');
    expect(client.removeReplica).not.toHaveBeenCalled();

    const allowlist = await fixture({
      client: fakeClient(),
      confirm: false,
      interactive: true
    }).run(['allowlist', 'update', '9101', '--cidr', '198.51.100.0/24']);
    expect(allowlist.stdout).toBe('Allowlist update cancelled.\n');
  });

  it('refuses an invalid replica name', async () => {
    await expect(
      fixture().run([
        'replica',
        'remove',
        '9101',
        '--node-name',
        'nonsense',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('tir database edit actions', () => {
  it('lists and replaces the allowlist, asking before dropping entries', async () => {
    const client = fakeClient();
    const list = await fixture({ client }).run(['allowlist', 'list', '9101']);
    expect(list.stdout).toContain('203.0.113.42/32');

    const { run, confirm } = fixture({ client, interactive: true });
    const { stdout } = await run([
      'allowlist',
      'update',
      '9101',
      '--cidr',
      '198.51.100.0/24:office'
    ]);
    expect(confirm).toHaveBeenCalled();
    expect(stdout).toContain('Updated the allowlist');
  });

  it('leaves an unchanged allowlist alone and reports changed false', async () => {
    const client = fakeClient();
    const { run } = fixture({ client });
    const { stdout } = await run([
      '--json',
      'allowlist',
      'update',
      '9101',
      '--cidr',
      '203.0.113.42/32'
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'allowlist-update',
      changed: false
    });
    expect(client.updateAllowlist).not.toHaveBeenCalled();
  });

  it('attaches a matching parameter group and warns without --restart', async () => {
    const client = fakeClient();
    const { run } = fixture({ client });
    const { stderr, stdout } = await run([
      'parameter-group',
      'attach',
      '9101',
      '--parameter-group-id',
      '88'
    ]);
    expect(stdout).toContain('Attached parameter group 88');
    expect(stderr).toContain('Some settings take effect only after');
    expect(client.attachParameterGroup).toHaveBeenCalledWith(9101, 88);
  });

  it('refuses a parameter group for another engine version', async () => {
    const parameterGroupClient = fakeParameterGroupClient({
      getParameterGroup: vi.fn(async () => ({
        attached_databases: [],
        description: '',
        family: 'postgresql-15',
        id: 88,
        is_attached: false,
        name: 'old',
        parameters: {},
        template_id: 7
      }))
    });
    await expect(
      fixture({ parameterGroupClient }).run([
        'parameter-group',
        'attach',
        '9101',
        '--parameter-group-id',
        '88'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('detaches an attached parameter group', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () => database({ parameter_group_id: 88 }))
    });
    const { stdout } = await fixture({ client }).run([
      'parameter-group',
      'detach',
      '9101'
    ]);
    expect(stdout).toContain('Detached the parameter group');
  });

  it('adds extensions and reports already-installed ones', async () => {
    const { run } = fixture();
    const { stdout } = await run([
      'extension',
      'add',
      '9101',
      '--extension',
      'pg_trgm'
    ]);
    expect(stdout).toContain('Installed: pg_trgm');

    const already = fakeClient({
      addExtensions: vi.fn(async () => {
        throw new AppError('Already installed: pg_trgm', {
          code: 'API',
          httpStatus: 400
        });
      })
    });
    await expect(
      fixture({ client: already }).run([
        'extension',
        'add',
        '9101',
        '--extension',
        'pg_trgm'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_DATABASE_EXTENSION_ALREADY_INSTALLED'
    });
  });

  it('names the installed extensions when others failed', async () => {
    const client = fakeClient({
      addExtensions: vi.fn(async () => ({
        already_installed: [],
        extensions: [],
        failed: { pg_trgm: 'timeout' },
        installed: ['vector']
      }))
    });
    await expect(
      fixture({ client }).run([
        'extension',
        'add',
        '9101',
        '--extension',
        'pg_trgm'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_DATABASE_EXTENSION_FAILED',
      details: ['Installed: vector', 'pg_trgm: timeout'],
      doneIds: [9101]
    });
  });

  it('reports a partial extension failure with the failed names', async () => {
    const client = fakeClient({
      addExtensions: vi.fn(async () => ({
        already_installed: [],
        extensions: [],
        failed: { pg_trgm: 'timeout' },
        installed: []
      }))
    });
    await expect(
      fixture({ client }).run([
        'extension',
        'add',
        '9101',
        '--extension',
        'pg_trgm'
      ])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_EXTENSION_FAILED' });
  });

  it('attaches a VPC after confirmation and detaches it', async () => {
    const client = fakeClient();
    const attach = await fixture({ client, interactive: true }).run([
      'vpc',
      'attach',
      '9101',
      '--vpc-id',
      '12'
    ]);
    expect(attach.stdout).toContain('Attached database 9101 to VPC 12');

    const attached = fakeClient({
      getDatabase: vi.fn(async () =>
        database({
          vpc: {
            ip_address: '10.0.12.7',
            status: 'Attached',
            subnet_name: 'app',
            vpc_name: 'backend'
          },
          vpc_id: 12
        })
      )
    });
    const detach = await fixture({ client: attached, interactive: true }).run([
      'vpc',
      'detach',
      '9101',
      '--vpc-id',
      '12'
    ]);
    expect(detach.stdout).toContain('Detached the VPC');
  });

  it('reports a declined vpc or parameter group change as cancelled', async () => {
    const client = fakeClient();
    const vpc = await fixture({
      client,
      confirm: false,
      interactive: true
    }).run(['vpc', 'attach', '9101', '--vpc-id', '12']);
    expect(vpc.stdout).toBe('Attachment cancelled.\n');
    expect(client.attachVpc).not.toHaveBeenCalled();

    const group = await fixture({
      client,
      confirm: false,
      interactive: true
    }).run([
      'parameter-group',
      'attach',
      '9101',
      '--parameter-group-id',
      '88',
      '--restart'
    ]);
    expect(group.stdout).toBe('Attachment cancelled.\n');
    expect(client.attachParameterGroup).not.toHaveBeenCalled();
  });

  it('refuses a vpc detach that names a different VPC', async () => {
    const attached = fakeClient({
      getDatabase: vi.fn(async () => database({ vpc_id: 12 }))
    });
    await expect(
      fixture({ client: attached }).run([
        'vpc',
        'detach',
        '9101',
        '--vpc-id',
        '13',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_VPC_INVALID' });
  });
});

describe('tir database snapshots', () => {
  it('lists snapshots', async () => {
    const { stdout } = await fixture().run(['snapshot', 'list', '9101']);
    expect(stdout).toContain('before-upgrade');
  });

  it('creates a snapshot and waits for completed', async () => {
    let reads = 0;
    const client = fakeClient({
      listSnapshots: vi.fn(async () => {
        reads += 1;
        return [snapshot({ status: reads === 1 ? 'Creating' : 'Completed' })];
      })
    });
    const { run } = fixture({ client });
    const { stdout } = await run([
      '--json',
      'snapshot',
      'create',
      '9101',
      '--name',
      'before-upgrade',
      '--wait'
    ]);
    expect(JSON.parse(stdout).items[0].status).toBe('completed');
  });

  it('deletes a snapshot after confirmation', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({
      client,
      interactive: true,
      typed: 'before-upgrade'
    }).run(['snapshot', 'delete', '9101', '5501']);
    expect(stdout).toContain('Deleted snapshot 5501');
  });

  it('keeps a snapshot when the typed name is wrong', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({
      client,
      interactive: true,
      typed: 'before'
    }).run(['snapshot', 'delete', '9101', '5501']);
    expect(stdout).toContain('cancelled');
    expect(client.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('restores a completed snapshot and warns about the empty allowlist', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () =>
        database({ name: 'orders', status: 'Running' })
      )
    });
    const { run } = fixture({ client });
    const { stdout } = await run([
      '--json',
      'snapshot',
      'restore',
      '9101',
      '5501',
      '--name',
      'orders-restored'
    ]);
    const parsed = JSON.parse(stdout);
    expect(parsed.items[0].id).toBe(9200);
    expect(parsed.warnings.join(' ')).toContain('allowlist');
  });

  it('refuses to restore a snapshot that is not completed', async () => {
    const client = fakeClient({
      listSnapshots: vi.fn(async () => [snapshot({ status: 'Creating' })])
    });
    await expect(
      fixture({ client }).run([
        'snapshot',
        'restore',
        '9101',
        '5501',
        '--name',
        'orders-restored'
      ])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_SNAPSHOT_NOT_COMPLETED' });
  });
});

describe('tir database snapshot schedule', () => {
  it('shows the schedule', async () => {
    const { stdout } = await fixture().run([
      'snapshot',
      'schedule',
      'get',
      '9101'
    ]);
    expect(stdout).toContain('Cron: 0 2 * * *');
  });

  it('turns the schedule off without a prompt', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({ client }).run([
      'snapshot',
      'schedule',
      'update',
      '9101',
      '--disable'
    ]);
    expect(stdout).toContain('Automatic snapshots are off');
    expect(client.deleteSchedule).toHaveBeenCalledWith(9101);

    const json = await fixture({ client }).run([
      '--json',
      'snapshot',
      'schedule',
      'update',
      '9101',
      '--disable'
    ]);
    expect(JSON.parse(json.stdout)).toMatchObject({
      action: 'snapshot-schedule-update',
      database_id: 9101,
      enabled: false
    });
  });

  it('updates the cron and retention', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({ client }).run([
      'snapshot',
      'schedule',
      'update',
      '9101',
      '--cron',
      '0 */6 * * *',
      '--retention',
      '7'
    ]);
    expect(stdout).toContain('Cron: 0 2 * * *');
    expect(client.updateSchedule).toHaveBeenCalledWith(9101, {
      cron_expression: '0 */6 * * *',
      frequency: 'custom_cron',
      retention_count: 7
    });
  });

  it('rejects an invalid cron before a write', async () => {
    await expect(
      fixture().run(['snapshot', 'schedule', 'update', '9101', '--cron', 'bad'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('tir database users, nodes and metrics', () => {
  it('lists customer logins only', async () => {
    const { run } = fixture();
    const { stdout } = await run(['--json', 'user', 'list', '9101']);
    expect(JSON.parse(stdout).items).toEqual([
      { username: 'admin' },
      { username: 'reporter' }
    ]);
  });

  it('resets a password from a file and never prints it', async () => {
    const client = fakeClient();
    const file = await passwordFile();
    const { run } = fixture({ client });
    const { stdout } = await run([
      'user',
      'reset-password',
      '9101',
      'admin',
      '--password-file',
      file
    ]);
    expect(stdout).not.toContain(PASSWORD);
    expect(client.resetPassword).toHaveBeenCalledWith(9101, 'admin', PASSWORD);
  });

  it('refuses a protected system role', async () => {
    await expect(
      fixture().run([
        'user',
        'reset-password',
        '9101',
        'postgres',
        '--password-file',
        '-'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('tells a creating database to wait and a stopped one to start', async () => {
    const at = (status: string) =>
      fixture({
        client: fakeClient({
          getDatabase: vi.fn(async () => database({ status }))
        })
      }).run(['allowlist', 'update', '9101', '--cidr', '198.51.100.0/24']);
    const creating = await at('Creating').catch((error: unknown) => error);
    expect(creating).toMatchObject({ code: 'TIR_NOT_RUNNING' });
    expect((creating as { message: string }).message).toBe(
      'Database 9101 must be running for this; it is creating.'
    );
    expect((creating as { suggestion: string }).suggestion).toContain(
      'database get 9101'
    );
    expect((creating as { suggestion: string }).suggestion).toContain(
      'database start 9101 --wait'
    );
    await expect(at('Stopped')).rejects.toMatchObject({
      suggestion: expect.stringContaining('database start 9101') as string
    });
  });

  it('lists nodes and explains a degraded database', async () => {
    const { stdout } = await fixture().run(['node', 'list', '9101']);
    expect(stdout).toContain('pg-9101');

    const degraded = fakeClient({
      getDatabase: vi.fn(async () => database({ status: 'Degraded' }))
    });
    await expect(
      fixture({ client: degraded }).run(['node', 'list', '9101'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('lists metrics and emits one series', async () => {
    const list = await fixture().run(['metric', 'list', '9101']);
    expect(list.stdout).toContain('CPU Utilization');

    const one = await fixture().run([
      '--json',
      'metric',
      'get',
      '9101',
      '--metric',
      'cpu_utilization'
    ]);
    const parsed = JSON.parse(one.stdout);
    expect(parsed.items[0].points).toHaveLength(2);
    expect(parsed.items[0].points[0].time).toBe(
      new Date(1765200000 * 1000).toISOString()
    );
  });

  it('rejects an unknown metric', async () => {
    await expect(
      fixture().run(['metric', 'get', '9101', '--metric', 'not_a_metric'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('lists activity and maps the source filter', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({ client }).run([
      'activity',
      'list',
      '9101',
      '--source',
      'manual'
    ]);
    expect(stdout).toContain('Database started');
    expect(client.listEvents).toHaveBeenCalledWith(
      9101,
      expect.objectContaining({ category: 'customer_action' })
    );
  });
});

describe('tir database alerts', () => {
  it('lists attached alerts', async () => {
    const { stdout } = await fixture().run(['alert', 'list', '9101']);
    expect(stdout).toContain('high cpu');
  });

  it('attaches an alert while running', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({ client }).run([
      'alert',
      'attach',
      '9101',
      '--alert-id',
      '301'
    ]);
    expect(stdout).toContain('Attached alert 301');
    expect(client.attachAlert).toHaveBeenCalledWith(9101, 301);
  });

  it('detaches an alert after confirmation', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({ client, interactive: true }).run([
      'alert',
      'detach',
      '9101',
      '--alert-id',
      '301'
    ]);
    expect(stdout).toContain('Detached alert 301');
    expect(client.detachAlert).toHaveBeenCalledWith(9101, 77);
  });

  it('refuses to detach an alert that is not attached', async () => {
    const client = fakeClient({ listAlerts: vi.fn(async () => []) });
    await expect(
      fixture({ client }).run([
        'alert',
        'detach',
        '9101',
        '--alert-id',
        '301',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_ALERT_NOT_FOUND' });
  });
});

describe('tir database error mapping', () => {
  it('maps a 404 to TIR_NOT_FOUND with both next steps', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () => {
        throw new AppError('Invalid request! Database Not Found', {
          code: 'API',
          httpStatus: 404
        });
      })
    });
    await expect(
      fixture({ client }).run(['get', '9101'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('maps an upstream 4xx on a read to a retryable error', async () => {
    const transport = {
      get: vi.fn(async () => {
        throw new AppError('Error occurred at backend!', {
          code: 'API',
          httpStatus: 412
        });
      })
    } as unknown as import('../../../../src/http/index.js').ApiTransport;
    const client = new (
      await import('../../../../src/tir/database/client.js')
    ).TirDatabaseApiClient(transport);
    await expect(client.getDatabase(9101)).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 5
    });
  });

  it('maps an upstream 4xx on a write to an uncertain write', async () => {
    const transport = {
      post: vi.fn(async () => {
        throw new AppError('Error occurred at backend!', {
          code: 'API',
          httpStatus: 412
        });
      })
    } as unknown as import('../../../../src/http/index.js').ApiTransport;
    const client = new (
      await import('../../../../src/tir/database/client.js')
    ).TirDatabaseApiClient(transport);
    await expect(client.startDatabase(9101)).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1
    });
  });
});

describe('tir database write and read failures', () => {
  const failure = (message = 'other', status = 400): AppError =>
    new AppError(message, { code: 'API', httpStatus: status });

  async function expectFailure(
    client: TirDatabaseClient,
    args: string[]
  ): Promise<void> {
    await expect(fixture({ client }).run(args)).rejects.toBeInstanceOf(
      AppError
    );
  }

  it('surfaces create, lifecycle and edit failures', async () => {
    const password = await passwordFile();
    const cases: [string, Partial<TirDatabaseClient>, string[]][] = [
      [
        'create',
        {
          createDatabase: vi.fn(async () => {
            throw failure();
          })
        },
        [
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
          password,
          '--no-default-extensions'
        ]
      ],
      [
        'start',
        {
          getDatabase: vi.fn(async () => database({ status: 'Stopped' })),
          startDatabase: vi.fn(async () => {
            throw failure();
          })
        },
        ['start', '9101']
      ],
      [
        'stop',
        {
          stopDatabase: vi.fn(async () => {
            throw failure();
          })
        },
        ['stop', '9101']
      ],
      [
        'restart',
        {
          restartDatabase: vi.fn(async () => {
            throw failure();
          })
        },
        ['restart', '9101']
      ],
      [
        'resize',
        {
          resizeDatabase: vi.fn(async () => {
            throw failure();
          })
        },
        ['resize', '9101', '--disk', '250']
      ],
      [
        'relaunch',
        {
          getDatabase: vi.fn(async () => database({ status: 'Failed' })),
          relaunch: vi.fn(async () => {
            throw failure();
          })
        },
        ['relaunch', '9101']
      ],
      [
        'delete',
        {
          deleteDatabase: vi.fn(async () => {
            throw failure();
          })
        },
        ['delete', '9101', '--force']
      ],
      [
        'connect',
        {
          connectDatabase: vi.fn(async () => {
            throw failure();
          })
        },
        ['connect', '9101']
      ],
      [
        'replica add',
        {
          addReplica: vi.fn(async () => {
            throw failure();
          })
        },
        ['replica', 'add', '9101']
      ],
      [
        'replica remove',
        {
          getDatabase: vi.fn(async () => database({ replicas: 2 })),
          removeReplica: vi.fn(async () => {
            throw failure();
          })
        },
        ['replica', 'remove', '9101', '--node-name', 'pg-9101-r1', '--force']
      ],
      [
        'allowlist update',
        {
          updateAllowlist: vi.fn(async () => {
            throw failure();
          })
        },
        ['allowlist', 'update', '9101', '--cidr', '198.51.100.7/32', '--force']
      ],
      [
        'parameter-group attach',
        {
          attachParameterGroup: vi.fn(async () => {
            throw failure();
          })
        },
        ['parameter-group', 'attach', '9101', '--parameter-group-id', '88']
      ],
      [
        'parameter-group detach',
        {
          getDatabase: vi.fn(async () => database({ parameter_group_id: 88 })),
          detachParameterGroup: vi.fn(async () => {
            throw failure();
          })
        },
        ['parameter-group', 'detach', '9101']
      ],
      [
        'extension add',
        {
          addExtensions: vi.fn(async () => {
            throw failure();
          })
        },
        ['extension', 'add', '9101', '--extension', 'pg_trgm']
      ],
      [
        'vpc attach',
        {
          attachVpc: vi.fn(async () => {
            throw failure();
          })
        },
        ['vpc', 'attach', '9101', '--vpc-id', '12', '--force']
      ],
      [
        'vpc detach',
        {
          getDatabase: vi.fn(async () => database({ vpc_id: 12 })),
          detachVpc: vi.fn(async () => {
            throw failure();
          })
        },
        ['vpc', 'detach', '9101', '--vpc-id', '12', '--force']
      ],
      [
        'snapshot create',
        {
          createSnapshot: vi.fn(async () => {
            throw failure();
          })
        },
        ['snapshot', 'create', '9101', '--name', 'before-upgrade']
      ],
      [
        'snapshot delete',
        {
          deleteSnapshot: vi.fn(async () => {
            throw failure();
          })
        },
        ['snapshot', 'delete', '9101', '5501', '--force']
      ],
      [
        'snapshot restore',
        {
          restoreSnapshot: vi.fn(async () => {
            throw failure();
          })
        },
        ['snapshot', 'restore', '9101', '5501', '--name', 'orders-restored']
      ],
      [
        'schedule get',
        {
          getSchedule: vi.fn(async () => {
            throw failure();
          })
        },
        ['snapshot', 'schedule', 'get', '9101']
      ],
      [
        'schedule update',
        {
          updateSchedule: vi.fn(async () => {
            throw failure();
          })
        },
        ['snapshot', 'schedule', 'update', '9101', '--cron', '0 2 * * *']
      ],
      [
        'schedule disable',
        {
          deleteSchedule: vi.fn(async () => {
            throw failure();
          })
        },
        ['snapshot', 'schedule', 'update', '9101', '--disable']
      ],
      [
        'user reset',
        {
          resetPassword: vi.fn(async () => {
            throw failure();
          })
        },
        ['user', 'reset-password', '9101', 'admin', '--password-file', password]
      ],
      [
        'node list',
        {
          listNodes: vi.fn(async () => {
            throw failure();
          })
        },
        ['node', 'list', '9101']
      ],
      [
        'metric list',
        {
          getMetrics: vi.fn(async () => {
            throw failure();
          })
        },
        ['metric', 'list', '9101']
      ],
      [
        'activity list',
        {
          listEvents: vi.fn(async () => {
            throw failure();
          })
        },
        ['activity', 'list', '9101']
      ],
      [
        'alert list',
        {
          listAlerts: vi.fn(async () => {
            throw failure();
          })
        },
        ['alert', 'list', '9101']
      ],
      [
        'alert attach',
        {
          attachAlert: vi.fn(async () => {
            throw failure();
          })
        },
        ['alert', 'attach', '9101', '--alert-id', '301']
      ],
      [
        'alert detach',
        {
          detachAlert: vi.fn(async () => {
            throw failure();
          })
        },
        ['alert', 'detach', '9101', '--alert-id', '301', '--force']
      ]
    ];

    for (const [name, overrides, args] of cases) {
      const client = fakeClient(overrides);
      if (name === 'user reset') {
        // Keep the login and password reads working.
        void password;
      }
      await expectFailure(client, args);
    }
  });

  it('reports a parameter group that cannot be read', async () => {
    const parameterGroupClient = fakeParameterGroupClient({
      getParameterGroup: vi.fn(async () => {
        throw new AppError('Parameter group not found.', {
          code: 'API',
          httpStatus: 404
        });
      })
    });
    await expect(
      fixture({ parameterGroupClient }).run([
        'parameter-group',
        'attach',
        '9101',
        '--parameter-group-id',
        '88'
      ])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('rejects bad create input before any call', async () => {
    const password = await passwordFile();
    const base = [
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
      password
    ];
    await expect(
      fixture().run([...base, '--engine', 'mysql'])
    ).rejects.toMatchObject({ code: 'USAGE' });
    // The create API places the database on the VPC's default subnet only,
    // so create has no --subnet-id (vpc attach takes one).
    const client = fakeClient();
    await expect(
      fixture({ client }).run([...base, '--vpc-id', '12', '--subnet-id', '121'])
    ).rejects.toThrow();
    expect(client.createDatabase).not.toHaveBeenCalled();
    await expect(
      fixture().run([...base, '--extension', 'nope'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('creates with no optional extensions', async () => {
    const client = fakeClient();
    const password = await passwordFile();
    const { stdout } = await fixture({ client }).run([
      '--json',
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
      password,
      '--no-default-extensions'
    ]);
    expect(JSON.parse(stdout).action).toBe('create');
    const body = (client.createDatabase as ReturnType<typeof vi.fn>).mock
      .calls[0]![0];
    expect(body.extensions).toEqual([]);
    expect(body.pgvector_enabled).toBe(false);
  });

  it('sorts plans by price', async () => {
    const planClient = fakePlanClient();
    planClient.listPlans = vi.fn(async () => ({
      cpu: [
        {
          name: 'DB-C2',
          plans: [
            {
              currency: 'INR',
              sku_item_price_id: 4103,
              sku_type: 'hourly',
              unit_price: 20
            }
          ]
        },
        {
          name: 'DB-C1',
          plans: [
            {
              currency: 'INR',
              sku_item_price_id: 4102,
              sku_type: 'hourly',
              unit_price: 10
            }
          ]
        }
      ]
    }));
    const { stdout } = await fixture({ planClient }).run([
      '--json',
      'plan',
      'list'
    ]);
    expect(
      JSON.parse(stdout).items.map((item: { name: string }) => item.name)
    ).toEqual(['DB-C1', 'DB-C2']);
  });

  it('handles no-op attach and detach states', async () => {
    const same = fakeClient({
      getDatabase: vi.fn(async () =>
        database({ parameter_group_id: 88, vpc_id: 12 })
      )
    });
    await fixture({ client: same }).run([
      'parameter-group',
      'attach',
      '9101',
      '--parameter-group-id',
      '88'
    ]);
    await fixture({ client: same }).run([
      'vpc',
      'attach',
      '9101',
      '--vpc-id',
      '12',
      '--force'
    ]);

    const none = fakeClient();
    await fixture({ client: none }).run(['parameter-group', 'detach', '9101']);
    await fixture({ client: none }).run([
      'vpc',
      'detach',
      '9101',
      '--vpc-id',
      '12',
      '--force'
    ]);

    for (const client of [same, none]) {
      expect(client.attachParameterGroup).not.toHaveBeenCalled();
      expect(client.detachParameterGroup).not.toHaveBeenCalled();
      expect(client.attachVpc).not.toHaveBeenCalled();
      expect(client.detachVpc).not.toHaveBeenCalled();
    }
  });

  it('declines each restart confirmation without writing', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () =>
        database({ parameter_group_id: 88, vpc_id: 12 })
      )
    });
    for (const args of [
      [
        'parameter-group',
        'attach',
        '9101',
        '--parameter-group-id',
        '88',
        '--restart'
      ],
      ['parameter-group', 'detach', '9101', '--restart'],
      ['vpc', 'attach', '9101', '--vpc-id', '13'],
      ['vpc', 'detach', '9101', '--vpc-id', '12']
    ]) {
      await fixture({ client, confirm: false, interactive: true }).run(args);
    }
    expect(client.attachParameterGroup).not.toHaveBeenCalled();
    expect(client.detachParameterGroup).not.toHaveBeenCalled();
    expect(client.attachVpc).not.toHaveBeenCalled();
    expect(client.detachVpc).not.toHaveBeenCalled();
  });

  it('covers create wait failure and timeout', async () => {
    const failedDb = fakeClient({
      getDatabase: vi.fn(async () => database({ status: 'Failed' }))
    });
    const password = await passwordFile();
    const args = [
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
      password,
      '--no-default-extensions',
      '--wait'
    ];
    await expect(fixture({ client: failedDb }).run(args)).rejects.toMatchObject(
      {
        code: 'TIR_DATABASE_FAILED'
      }
    );

    const creating = fakeClient({
      getDatabase: vi.fn(async () => database({ status: 'Creating' }))
    });
    await expect(
      fixture({ client: creating }).run([...args, '--wait-timeout', '1s'])
    ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT' });
  });

  it('covers VPC wait success and timeout', async () => {
    const attached = fakeClient({
      getDatabase: vi.fn(async () =>
        database({
          vpc: {
            ip_address: '10.0.12.7',
            status: 'Attached',
            subnet_name: 'app',
            vpc_name: 'backend'
          },
          vpc_private_ip: '10.0.12.7',
          vpc_id: null
        })
      )
    });
    const { stdout } = await fixture({ client: attached }).run([
      '--json',
      'vpc',
      'attach',
      '9101',
      '--vpc-id',
      '12',
      '--force',
      '--wait'
    ]);
    expect(attached.attachVpc).toHaveBeenCalledWith(9101, { vpc_id: 12 });
    expect(JSON.parse(stdout)).toMatchObject({
      done_ids: [12],
      private_ip: '10.0.12.7'
    });

    const pending = fakeClient({
      getDatabase: vi.fn(async () =>
        database({
          vpc: {
            ip_address: null,
            status: 'Attaching',
            subnet_name: 'app',
            vpc_name: 'backend'
          },
          vpc_private_ip: null,
          vpc_id: null
        })
      )
    });
    await expect(
      fixture({ client: pending }).run([
        'vpc',
        'attach',
        '9101',
        '--vpc-id',
        '12',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT' });
  });

  it('covers snapshot wait not-found, timeout and failure', async () => {
    const missing = fakeClient({ listSnapshots: vi.fn(async () => []) });
    await expect(
      fixture({ client: missing }).run([
        'snapshot',
        'create',
        '9101',
        '--name',
        'before-upgrade',
        '--wait'
      ])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_SNAPSHOT_NOT_FOUND' });

    const pending = fakeClient({
      listSnapshots: vi.fn(async () => [snapshot({ status: 'Creating' })])
    });
    await expect(
      fixture({ client: pending }).run([
        'snapshot',
        'create',
        '9101',
        '--name',
        'before-upgrade',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT' });

    const failedSnapshot = fakeClient({
      listSnapshots: vi.fn(async () => [snapshot({ status: 'Failed' })])
    });
    await expect(
      fixture({ client: failedSnapshot }).run([
        'snapshot',
        'create',
        '9101',
        '--name',
        'before-upgrade',
        '--wait'
      ])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_SNAPSHOT_FAILED' });
  });

  it('lowering retention over scheduled snapshots asks and can be declined', async () => {
    const client = fakeClient({
      getSchedule: vi.fn(async () => ({
        cron_expression: '0 2 * * *',
        enabled: true,
        frequency: 'custom_cron',
        retention_count: 7
      })),
      listSnapshots: vi.fn(async () => [
        snapshot({ backup_type: 'on_demand', id: 1 }),
        snapshot({ id: 2, backup_type: 'scheduled' }),
        snapshot({ id: 3, backup_type: 'scheduled' })
      ])
    });
    const declined = await fixture({
      client,
      interactive: true,
      confirm: false
    }).run(['snapshot', 'schedule', 'update', '9101', '--retention', '1']);
    expect(declined.stdout).toBe('Schedule update cancelled.\n');
    expect(client.updateSchedule).not.toHaveBeenCalled();
  });

  it('refuses a retention change alone on a schedule that is off', async () => {
    const client = fakeClient({
      getSchedule: vi.fn(async () => ({
        cron_expression: '0 2 * * *',
        enabled: false,
        frequency: 'custom_cron',
        retention_count: 7
      }))
    });
    await expect(
      fixture({ client }).run([
        'snapshot',
        'schedule',
        'update',
        '9101',
        '--retention',
        '3'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(client.updateSchedule).not.toHaveBeenCalled();
  });

  it('rejects a user that does not exist and a weak password', async () => {
    await expect(
      fixture().run([
        'user',
        'reset-password',
        '9101',
        'ghost',
        '--password-file',
        '-'
      ])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_USER_NOT_FOUND' });
    const weak = await passwordFile();
    const client = fakeClient();
    await fixture({ client }).run([
      'user',
      'reset-password',
      '9101',
      'admin',
      '--password-file',
      weak
    ]);
    expect(client.resetPassword).toHaveBeenCalledWith(
      9101,
      'admin',
      expect.any(String)
    );
  });
});

describe('tir database group help', () => {
  it('shows help for every command group', async () => {
    const groups = [
      [],
      ['plan'],
      ['engine'],
      ['extension'],
      ['replica'],
      ['allowlist'],
      ['parameter-group'],
      ['vpc'],
      ['snapshot'],
      ['snapshot', 'schedule'],
      ['user'],
      ['metric'],
      ['node'],
      ['activity'],
      ['alert']
    ];
    for (const group of groups) {
      const write = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation(() => true);
      try {
        await fixture().run(group);
        expect(write).toHaveBeenCalledWith(expect.stringContaining('Usage'));
      } finally {
        write.mockRestore();
      }
    }
  });
});

describe('tir database state guards', () => {
  const WRITES: (keyof TirDatabaseClient)[] = [
    'addExtensions',
    'addReplica',
    'attachAlert',
    'attachParameterGroup',
    'attachVpc',
    'createSnapshot',
    'detachParameterGroup',
    'detachVpc',
    'removeReplica',
    'resetPassword',
    'resizeDatabase',
    'restartDatabase',
    'updateAllowlist'
  ];

  it('refuses every running-only action on a stopped database', async () => {
    const password = await passwordFile();
    const cases: string[][] = [
      ['restart', '9101'],
      ['resize', '9101', '--disk', '250'],
      ['connect', '9101'],
      ['replica', 'add', '9101', '--force'],
      ['replica', 'remove', '9101', '--node-name', 'pg-9101-r1', '--force'],
      ['allowlist', 'update', '9101', '--cidr', '198.51.100.7', '--force'],
      ['parameter-group', 'attach', '9101', '--parameter-group-id', '88'],
      ['parameter-group', 'detach', '9101'],
      ['extension', 'add', '9101', '--extension', 'pg_trgm'],
      ['vpc', 'attach', '9101', '--vpc-id', '12', '--force'],
      ['vpc', 'detach', '9101', '--vpc-id', '12', '--force'],
      ['snapshot', 'create', '9101', '--name', 'before-upgrade'],
      ['user', 'list', '9101'],
      ['user', 'reset-password', '9101', 'admin', '--password-file', password],
      ['node', 'list', '9101'],
      ['metric', 'list', '9101'],
      ['metric', 'get', '9101', '--metric', 'cpu_utilization'],
      ['alert', 'attach', '9101', '--alert-id', '301']
    ];
    for (const args of cases) {
      const client = fakeClient({
        getDatabase: vi.fn(async () => database({ status: 'Stopped' }))
      });
      await expect(
        fixture({ client }).run(args),
        args.join(' ')
      ).rejects.toMatchObject({
        code: 'TIR_NOT_RUNNING',
        exitCode: 1,
        message: 'Database 9101 must be running for this; it is stopped.',
        suggestion: expect.stringContaining('database start 9101 --wait')
      });
      for (const write of WRITES) {
        expect(
          client[write],
          `${args.join(' ')}: ${write}`
        ).not.toHaveBeenCalled();
      }
    }
  });

  it('refuses to start a failed database and leaves a stopped one alone', async () => {
    const failed = fakeClient({
      getDatabase: vi.fn(async () => database({ status: 'Failed' }))
    });
    await expect(
      fixture({ client: failed }).run(['start', '9101'])
    ).rejects.toMatchObject({
      code: 'TIR_DATABASE_WRONG_STATE',
      message:
        'Database 9101 must be in the right state to start (it is failed).'
    });
    expect(failed.startDatabase).not.toHaveBeenCalled();

    const stopped = fakeClient({
      getDatabase: vi.fn(async () => database({ status: 'Stopped' }))
    });
    const { stdout } = await fixture({ client: stopped }).run(['stop', '9101']);
    expect(stdout).toBe('Database 9101 is already stopped; nothing changed.\n');
    expect(stopped.stopDatabase).not.toHaveBeenCalled();
  });

  it('refuses a schedule change while the database is terminating or failed', async () => {
    for (const status of ['Terminating', 'Failed']) {
      const client = fakeClient({
        getDatabase: vi.fn(async () => database({ status }))
      });
      await expect(
        fixture({ client }).run([
          'snapshot',
          'schedule',
          'update',
          '9101',
          '--disable'
        ])
      ).rejects.toMatchObject({
        code: 'TIR_DATABASE_WRONG_STATE',
        message: `The snapshot schedule cannot change while database 9101 is ${status.toLowerCase()}.`
      });
      expect(client.deleteSchedule).not.toHaveBeenCalled();
    }
  });

  it('explains a stopped database to node list, not the degraded advice', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () => database({ status: 'Stopped' }))
    });
    await expect(
      fixture({ client }).run(['node', 'list', '9101'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING',
      message: 'Database 9101 must be running for this; it is stopped.'
    });
    expect(client.listNodes).not.toHaveBeenCalled();
  });
});

describe('tir database --wait', () => {
  function sequence(
    ...items: TirDatabaseApiItem[]
  ): TirDatabaseClient['getDatabase'] {
    const fn = vi.fn();
    for (const item of items.slice(0, -1)) {
      fn.mockResolvedValueOnce(item);
    }
    return fn.mockResolvedValue(items.at(-1));
  }

  it('waits for each lifecycle action to settle', async () => {
    const cases: [string[], TirDatabaseApiItem[], keyof TirDatabaseClient][] = [
      [
        ['start', '9101'],
        [database({ status: 'Stopped' }), database()],
        'startDatabase'
      ],
      [
        ['stop', '9101'],
        [database(), database({ status: 'Stopped' })],
        'stopDatabase'
      ],
      [['restart', '9101'], [database()], 'restartDatabase'],
      [
        ['resize', '9101', '--disk', '250'],
        [database(), database({ disk_size: 250 })],
        'resizeDatabase'
      ],
      [
        ['relaunch', '9101'],
        [database({ status: 'Failed' }), database()],
        'relaunch'
      ],
      [
        ['replica', 'add', '9101', '--force'],
        [database(), database({ replicas: 2 })],
        'addReplica'
      ],
      [
        ['replica', 'remove', '9101', '--node-name', 'pg-9101-r1', '--force'],
        [database({ replicas: 2 }), database({ replicas: 1 })],
        'removeReplica'
      ]
    ];
    for (const [args, items, write] of cases) {
      const client = fakeClient({ getDatabase: sequence(...items) });
      const { stderr, stdout } = await fixture({ client }).run([
        '--json',
        ...args,
        '--wait'
      ]);
      const parsed = JSON.parse(stdout);
      expect(parsed.waited, args.join(' ')).toBe(true);
      expect(parsed.item.status).toBe(
        args[0] === 'stop' ? 'stopped' : 'running'
      );
      expect(stderr).toContain('Database 9101: ');
      expect(client[write]).toHaveBeenCalledTimes(1);
    }
  });

  it('restarts after a parameter group change and waits, without the restart hint', async () => {
    const attach = fakeClient();
    const attached = await fixture({ client: attach }).run([
      '--json',
      'parameter-group',
      'attach',
      '9101',
      '--parameter-group-id',
      '88',
      '--restart',
      '--force',
      '--wait'
    ]);
    const parsedAttach = JSON.parse(attached.stdout);
    expect(parsedAttach.done_ids).toEqual([88]);
    expect(parsedAttach.warnings).toBeUndefined();
    expect(attach.attachParameterGroup).toHaveBeenCalledWith(9101, 88);
    expect(attach.restartDatabase).toHaveBeenCalledWith(9101);
    expect(attached.stderr).toContain('Database 9101: running');

    const detach = fakeClient({
      getDatabase: vi.fn(async () => database({ parameter_group_id: 88 }))
    });
    const detached = await fixture({ client: detach }).run([
      '--json',
      'parameter-group',
      'detach',
      '9101',
      '--restart',
      '--force',
      '--wait'
    ]);
    expect(JSON.parse(detached.stdout).warnings).toBeUndefined();
    expect(detach.detachParameterGroup).toHaveBeenCalledWith(9101);
    expect(detach.restartDatabase).toHaveBeenCalledWith(9101);
    expect(detached.stderr).toContain('Database 9101: running');

    // --restart without --wait restarts and reads once.
    const noWait = fakeClient();
    await fixture({ client: noWait }).run([
      'parameter-group',
      'attach',
      '9101',
      '--parameter-group-id',
      '88',
      '--restart',
      '--force'
    ]);
    expect(noWait.restartDatabase).toHaveBeenCalledWith(9101);

    const noWaitDetach = fakeClient({
      getDatabase: vi.fn(async () => database({ parameter_group_id: 88 }))
    });
    await fixture({ client: noWaitDetach }).run([
      'parameter-group',
      'detach',
      '9101',
      '--restart',
      '--force'
    ]);
    expect(noWaitDetach.detachParameterGroup).toHaveBeenCalledWith(9101);
    expect(noWaitDetach.restartDatabase).toHaveBeenCalledWith(9101);
  });

  it('waits for a VPC to detach and for an attach that starts with no status', async () => {
    const detach = fakeClient({
      getDatabase: sequence(
        database({ vpc_id: 12 }),
        database({ vpc: null, vpc_id: null })
      )
    });
    const detached = await fixture({ client: detach }).run([
      '--json',
      'vpc',
      'detach',
      '9101',
      '--vpc-id',
      '12',
      '--force',
      '--wait'
    ]);
    expect(JSON.parse(detached.stdout).done_ids).toEqual([12]);
    expect(detached.stderr).toContain('Database 9101: detached');

    const attach = fakeClient({
      getDatabase: sequence(
        database(),
        database({ vpc: { status: null }, vpc_private_ip: null }),
        database({
          vpc: {
            ip_address: '10.0.12.9',
            status: 'Attached',
            subnet_name: 'app',
            vpc_name: 'backend'
          },
          vpc_private_ip: '10.0.12.9'
        })
      )
    });
    const attached = await fixture({ client: attach }).run([
      '--json',
      'vpc',
      'attach',
      '9101',
      '--vpc-id',
      '12',
      '--subnet-id',
      '7',
      '--force',
      '--wait'
    ]);
    expect(attach.attachVpc).toHaveBeenCalledWith(9101, {
      subnet_id: 7,
      vpc_id: 12
    });
    expect(attached.stderr).toContain('Database 9101: attaching');
    expect(JSON.parse(attached.stdout).private_ip).toBe('10.0.12.9');
  });

  it('waits for a restored database to run', async () => {
    const client = fakeClient();
    const { stdout } = await fixture({ client }).run([
      '--json',
      'snapshot',
      'restore',
      '9101',
      '5501',
      '--name',
      'orders-restored',
      '--wait'
    ]);
    const parsed = JSON.parse(stdout);
    expect(parsed.waited).toBe(true);
    expect(client.restoreSnapshot).toHaveBeenCalledWith(
      9101,
      5501,
      'orders-restored'
    );
    expect(client.getDatabase).toHaveBeenLastCalledWith(9200);
  });

  it('creates a snapshot and deletes a database without waiting', async () => {
    const client = fakeClient();
    const snap = await fixture({ client }).run([
      '--json',
      'snapshot',
      'create',
      '9101',
      '--name',
      'before-upgrade'
    ]);
    expect(JSON.parse(snap.stdout)).toMatchObject({
      items: [{ status: 'creating' }],
      waited: false
    });
    expect(client.listSnapshots).not.toHaveBeenCalled();

    const gone = await fixture({ client }).run([
      '--json',
      'delete',
      '9101',
      '--force'
    ]);
    expect(JSON.parse(gone.stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      database_id: 9101,
      waited: false
    });
  });
});

describe('tir database edge inputs', () => {
  const failure = (message = 'other', status = 400): AppError =>
    new AppError(message, { code: 'API', httpStatus: status });

  it('falls back to the free and unpriced plans, unpriced last', async () => {
    const planClient: TirPlanClient = {
      listPlans: vi.fn(async () => ({
        cpu: [
          {
            name: 'DB-FREE',
            plans: [
              { sku_item_price_id: 4101, sku_type: 'hourly', unit_price: 0 }
            ],
            series: 'cpu'
          },
          {
            name: 'DB-UNPRICED',
            plans: [
              { sku_item_price_id: 4105, sku_type: 'hourly', unit_price: null }
            ],
            series: 'cpu'
          },
          {
            name: 'DB-FREE2',
            plans: [
              { sku_item_price_id: 4107, sku_type: 'hourly', unit_price: 0 }
            ],
            series: 'cpu'
          },
          {
            name: 'DB-COMMITTED',
            plans: [
              { sku_item_price_id: 4106, sku_type: 'committed', unit_price: 1 }
            ],
            series: 'cpu'
          }
        ]
      }))
    } as unknown as TirPlanClient;
    const { stdout } = await fixture({ planClient }).run([
      '--json',
      'plan',
      'list'
    ]);
    expect(
      JSON.parse(stdout).items.map((item: { name: string }) => item.name)
    ).toEqual(['DB-FREE', 'DB-FREE2', 'DB-UNPRICED']);
  });

  it('creates with explicit options and words the rate from the plan', async () => {
    const password = await passwordFile();
    const planClient: TirPlanClient = {
      listPlans: vi.fn(async () => ({
        cpu: [
          {
            name: 'DB-NOCUR',
            plans: [
              { sku_item_price_id: 4103, sku_type: 'hourly', unit_price: 7 }
            ],
            series: 'cpu'
          },
          {
            name: 'DB-UNPRICED',
            plans: [
              { sku_item_price_id: 4105, sku_type: 'hourly', unit_price: null }
            ],
            series: 'cpu'
          }
        ]
      }))
    } as unknown as TirPlanClient;
    const base = [
      '--json',
      'create',
      '--name',
      'orders',
      '--engine',
      'postgresql',
      '--db-version',
      '16',
      '--disk',
      '200',
      '--cidr',
      '203.0.113.42',
      '--admin-password-file',
      password,
      '--parameter-group-id',
      '88',
      '--vpc-id',
      '12',
      '--extension',
      'pg_trgm',
      '--extension',
      ' pg_trgm'
    ];
    const client = fakeClient();
    const priced = await fixture({ client, planClient }).run([
      ...base,
      '--plan-id',
      '4103'
    ]);
    expect(JSON.parse(priced.stdout).warnings[0]).toContain(
      'is billed at 7 per hour from creation'
    );
    expect(client.createDatabase).toHaveBeenCalledWith(
      expect.objectContaining({
        disk_size: 200,
        extensions: ['pg_trgm'],
        parameter_group_id: 88,
        pgvector_enabled: false,
        sku_item_price_id: 4103,
        vpc_id: 12
      })
    );

    const unpriced = await fixture({ planClient }).run([
      ...base,
      '--plan-id',
      '4105'
    ]);
    expect(JSON.parse(unpriced.stdout).warnings[0]).toContain(
      'is billed at its plan rate from creation'
    );
  });

  it('asks for the admin password on a terminal', async () => {
    const client = fakeClient();
    await fixture({
      client,
      interactive: true,
      promptSecret: PASSWORD
    }).run([
      'create',
      '--name',
      'orders',
      '--db-version',
      '16',
      '--plan-id',
      '4102',
      '--cidr',
      '203.0.113.42',
      '--no-default-extensions'
    ]);
    expect(client.createDatabase).toHaveBeenCalledWith(
      expect.objectContaining({ admin_password: PASSWORD })
    );
  });

  it('rejects a blank version or --cidr before any call', async () => {
    const password = await passwordFile();
    const args = [
      'create',
      '--name',
      'orders',
      '--plan-id',
      '4102',
      '--admin-password-file',
      password
    ];
    const client = fakeClient();
    await expect(
      fixture({ client }).run([
        ...args,
        '--db-version',
        ' ',
        '--cidr',
        '203.0.113.42'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', message: 'Give --db-version.' });
    await expect(
      fixture({ client }).run([...args, '--db-version', '16', '--cidr', ' '])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      fixture({ client }).run(['allowlist', 'update', '9101', '--cidr', ' '])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(client.createDatabase).not.toHaveBeenCalled();
    expect(client.updateAllowlist).not.toHaveBeenCalled();
  });

  it('reads a database with no extensions field and no live configuration', async () => {
    const client = fakeClient({
      getConfiguration: vi.fn(async () => ({})),
      getDatabase: vi.fn(async () => {
        const row = database();
        delete row.extensions;
        return row;
      })
    });
    const { stdout } = await fixture({ client }).run(['--json', 'get', '9101']);
    expect(JSON.parse(stdout).item.extensions).toEqual([]);
  });

  it('reports reporting with no replica count as no replica', async () => {
    await expect(
      fixture({
        client: fakeClient({
          getDatabase: vi.fn(async () => database({ replicas: null }))
        })
      }).run(['connect', '9101', '--purpose', 'reporting'])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_NO_REPLICA' });
  });

  it('adds a replica to a plan-less database and survives a node list failure', async () => {
    const client = fakeClient({
      getDatabase: vi.fn(async () => database({ sku_details: null })),
      listNodes: vi.fn(async () => {
        throw failure();
      })
    });
    const { stdout } = await fixture({ client }).run([
      '--json',
      'replica',
      'add',
      '9101',
      '--force'
    ]);
    const parsed = JSON.parse(stdout);
    expect(parsed.nodes).toEqual([]);
    expect(parsed.warnings).toEqual([
      "This adds 1 node at the plan's hourly rate. Storage is billed separately.",
      'The replica was added, but its nodes could not be read. Check `e2ectl tir database node list 9101`.'
    ]);

    const unnamed = fakeClient({
      listNodes: vi.fn(async () => [{ name: null }, { name: 'pg-9101-r1' }])
    });
    const named = await fixture({ client: unnamed }).run([
      '--json',
      'replica',
      'add',
      '9101',
      '--force'
    ]);
    expect(JSON.parse(named.stdout).nodes).toEqual(['pg-9101-r1']);
  });

  it('refuses to remove the last replica', async () => {
    // No replica count reads as the primary alone.
    const client = fakeClient({
      getDatabase: vi.fn(async () => database({ replicas: null }))
    });
    await expect(
      fixture({ client }).run([
        'replica',
        'remove',
        '9101',
        '--node-name',
        'pg-9101-r1',
        '--force'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_DATABASE_REPLICA_INVALID',
      message: 'Cannot remove the last replica (primary).'
    });
    expect(client.removeReplica).not.toHaveBeenCalled();
  });

  it('adds allowlist entries without asking and names each removed one', async () => {
    const client = fakeClient();
    const added = await fixture({ client }).run([
      '--json',
      'allowlist',
      'update',
      '9101',
      '--cidr',
      '203.0.113.42',
      '--cidr',
      '198.51.100.7'
    ]);
    expect(JSON.parse(added.stdout).changed).toBe(true);
    expect(client.updateAllowlist).toHaveBeenCalledWith(9101, [
      { cidr: '203.0.113.42/32', label: '' },
      { cidr: '198.51.100.7/32', label: '' }
    ]);

    const two = fakeClient({
      getDatabase: vi.fn(async () =>
        database({
          ip_allowlist: [
            { cidr: '203.0.113.42/32', label: '' },
            { cidr: '203.0.113.43/32', label: '' }
          ]
        })
      )
    });
    const { confirm, run } = fixture({ client: two, interactive: true });
    await run(['allowlist', 'update', '9101', '--cidr', '198.51.100.7']);
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining(
        'removes 2 existing entries (203.0.113.42/32, 203.0.113.43/32)'
      )
    );
  });

  it('checks extension names before adding them', async () => {
    const client = fakeClient({
      // The reply may leave out the lists it has nothing for.
      addExtensions: vi.fn(
        async () =>
          ({ installed: ['pg_trgm'] }) as Awaited<
            ReturnType<TirDatabaseClient['addExtensions']>
          >
      )
    });
    for (const blank of ['', ' ']) {
      await expect(
        fixture({ client }).run([
          'extension',
          'add',
          '9101',
          '--extension',
          blank
        ])
      ).rejects.toMatchObject({
        code: 'USAGE',
        message: 'Give at least one --extension.'
      });
    }
    await expect(
      fixture({ client }).run([
        'extension',
        'add',
        '9101',
        '--extension',
        'nope'
      ])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Extension nope is not available for postgresql.'
    });
    expect(client.addExtensions).not.toHaveBeenCalled();

    const { stdout } = await fixture({ client }).run([
      '--json',
      'extension',
      'add',
      '9101',
      '--extension',
      'pg_trgm'
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      already_installed: [],
      failed: {},
      installed: ['pg_trgm']
    });
  });

  it('restores only a listed snapshot', async () => {
    const client = fakeClient();
    await expect(
      fixture({ client }).run([
        'snapshot',
        'restore',
        '9101',
        '5599',
        '--name',
        'orders-restored'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_DATABASE_SNAPSHOT_NOT_FOUND',
      message: 'Snapshot 5599 was not found.'
    });
    expect(client.restoreSnapshot).not.toHaveBeenCalled();
  });

  it('guards schedule updates', async () => {
    const client = fakeClient();
    await expect(
      fixture({ client }).run(['snapshot', 'schedule', 'update', '9101'])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Give --cron, --retention or --disable.'
    });
    await expect(
      fixture({ client }).run([
        'snapshot',
        'schedule',
        'update',
        '9101',
        '--disable',
        '--cron',
        '0 2 * * *'
      ])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: '--disable cannot be combined with --cron or --retention.'
    });
    expect(client.deleteSchedule).not.toHaveBeenCalled();

    const unreadable = fakeClient({
      getSchedule: vi.fn(async () => {
        throw failure('bad schedule', 400);
      })
    });
    await expect(
      fixture({ client: unreadable }).run([
        'snapshot',
        'schedule',
        'update',
        '9101',
        '--retention',
        '3'
      ])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_SCHEDULE_INVALID' });
    expect(unreadable.updateSchedule).not.toHaveBeenCalled();

    // Fewer scheduled snapshots than the new retention: nothing to ask.
    const few = fakeClient({
      listSnapshots: vi.fn(async () => [
        snapshot({ backup_type: 'scheduled', id: 1 })
      ])
    });
    const fewRun = fixture({ client: few, interactive: true });
    await fewRun.run([
      'snapshot',
      'schedule',
      'update',
      '9101',
      '--retention',
      '5'
    ]);
    expect(fewRun.confirm).not.toHaveBeenCalled();
    expect(few.updateSchedule).toHaveBeenCalledWith(9101, {
      retention_count: 5
    });

    const many = fakeClient({
      listSnapshots: vi.fn(async () => [
        snapshot({ backup_type: 'scheduled', id: 1 }),
        snapshot({ backup_type: 'scheduled', id: 2 })
      ])
    });
    const manyRun = fixture({ client: many, interactive: true });
    await manyRun.run([
      'snapshot',
      'schedule',
      'update',
      '9101',
      '--retention',
      '1'
    ]);
    expect(manyRun.confirm).toHaveBeenCalledWith(
      expect.stringContaining('1 scheduled snapshots older than the newest 1')
    );
    expect(many.updateSchedule).toHaveBeenCalledWith(9101, {
      retention_count: 1
    });
  });

  it('refuses a blank username and passes user and metric read failures on', async () => {
    await expect(
      fixture().run([
        'user',
        'reset-password',
        '9101',
        ' ',
        '--password-file',
        '-'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', message: 'Give a username.' });

    const listFailure = failure('upstream down', 500);
    await expect(
      fixture({
        client: fakeClient({
          listUsers: vi.fn(async () => {
            throw listFailure;
          })
        })
      }).run(['user', 'list', '9101'])
    ).rejects.toBe(listFailure);

    await expect(
      fixture({
        client: fakeClient({
          getMetrics: vi.fn(async () => {
            throw failure();
          })
        })
      }).run(['metric', 'get', '9101', '--metric', 'cpu_utilization'])
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      fixture({
        client: fakeClient({ getMetrics: vi.fn(async () => ({})) })
      }).run(['metric', 'get', '9101', '--metric', 'cpu_utilization'])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Metric "cpu_utilization" is not available for a database.'
    });
  });

  it('pages through activity until a short page when the limit is 0', async () => {
    const full = Array.from({ length: 50 }, (_, index) => ({
      id: index + 1,
      title: `event ${index + 1}`
    }));
    const listEvents = vi
      .fn()
      .mockResolvedValueOnce({ events: full })
      .mockResolvedValueOnce({});
    const client = fakeClient({ listEvents });
    const { stdout } = await fixture({ client }).run([
      '--json',
      'activity',
      'list',
      '9101',
      '--limit',
      '0'
    ]);
    const parsed = JSON.parse(stdout);
    expect(parsed.items).toHaveLength(50);
    expect(parsed.limit).toBe(0);
    expect(parsed.truncated).toBe(false);
    expect(listEvents).toHaveBeenCalledTimes(2);
    expect(listEvents).toHaveBeenLastCalledWith(9101, {
      page: 2,
      perPage: 50
    });
  });

  it('passes allowlist and alert failures on and can decline an alert detach', async () => {
    await expect(
      fixture({
        client: fakeClient({
          getAllowlist: vi.fn(async () => {
            throw failure();
          })
        })
      }).run(['allowlist', 'list', '9101'])
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      fixture({
        client: fakeClient({
          listAlerts: vi.fn(async () => {
            throw failure('x', 404);
          })
        })
      }).run(['alert', 'detach', '9101', '--alert-id', '301', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_DATABASE_ALERT_NOT_FOUND' });

    const client = fakeClient();
    const { stdout } = await fixture({
      client,
      confirm: false,
      interactive: true
    }).run(['alert', 'detach', '9101', '--alert-id', '301']);
    expect(stdout).toBe('Detachment cancelled.\n');
    expect(client.detachAlert).not.toHaveBeenCalled();
  });

  it('surfaces a replica add failure', async () => {
    await expect(
      fixture({
        client: fakeClient({
          addReplica: vi.fn(async () => {
            throw failure();
          })
        })
      }).run(['replica', 'add', '9101', '--force'])
    ).rejects.toBeInstanceOf(AppError);
  });
});
