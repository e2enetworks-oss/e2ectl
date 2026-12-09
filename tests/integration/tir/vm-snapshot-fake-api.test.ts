import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type RecordedHttpRequest,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// Made-up VM 4102 and snapshot 9001 in Delhi, project 91011.
const VM = {
  created_by: { email: 'someone@example.com' },
  disk_size_in_gb: 30,
  free_disk_size_in_gb: 30,
  id: 4102,
  image_details: { name: 'Ubuntu', version: '22.04', version_id: 98 },
  image_type: 'pre-built',
  is_actions_disabled: false,
  is_internet_blocked: false,
  is_snapshot_allowed: true,
  is_ssh_enabled: true,
  kind: 'vm',
  location: 'Delhi',
  name: 'web-1',
  rescue_mode: false,
  sku_details: {
    plan: { sku_item_price_id: 1565, sku_type: 'hourly' },
    specs: { cpu: 4, gpu: 0, memory: 8, name: 'C3.8GB', series: 'CPU' }
  },
  status: 'ready'
};

function snapshot(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    consistency: 'filesystem',
    consistency_reason: 'quiesced',
    created_at: '2026-12-08T09:12:44Z',
    created_by: { email: 'someone@example.com' },
    expires_at: null,
    failed_at: null,
    has_gpu: false,
    id: 9001,
    image_details: {
      image_id: 9,
      name: 'Ubuntu',
      version: '22.04',
      version_id: 98
    },
    launched_vms: [],
    name: 'pre-upgrade',
    progress: { stage: 'ready', status: 'ready' },
    ready: true,
    region: 'Delhi',
    size_bytes: 32212254720,
    size_gb: 30,
    snapshot_id: '',
    snapshot_scope: 'vm',
    snapshot_type: 'manual',
    status: 'ready',
    stored_bytes: 7625000000,
    taken_at: '2026-12-08T09:13:02Z',
    tier: 'local',
    vm_deleted: false,
    vm_id: 4102,
    vm_name: 'web-1',
    volume_snapshot_ref: 'n-4102-snap-1765185164',
    ...overrides
  };
}

const PENDING = snapshot({
  progress: { stage: 'cutting', status: 'pending' },
  ready: false,
  status: 'pending',
  stored_bytes: null
});

const RESTORE = {
  error: '',
  id: 7001,
  mode: 'in_place',
  progress: { stage: 'restoring', status: 'restoring' },
  snapshot: 9001,
  started_at: '2026-12-08T10:00:00Z',
  status: 'restoring',
  tier: 'local',
  vm_id: 4102
};

const SCHEDULE_OFF = {
  policy: null,
  snapshot_enabled: false,
  snapshot_last_run_at: null,
  snapshot_next_run_at: null,
  snapshot_retention_count: 7,
  snapshot_schedule_cron: '0 */6 * * *'
};

const PLANS = {
  CPU: [
    {
      cpu: '4',
      gpu: null,
      is_inventory_available: true,
      memory: '8GB',
      name: 'C3.8GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 6
        }
      ],
      series: 'CPU'
    }
  ]
};

const IMAGES = [
  {
    image_id: 9,
    name: 'Ubuntu',
    versions: [
      {
        app: { is_ssh_required: true, name: 'base_os' },
        image_version_id: 98,
        version: '22.04'
      }
    ]
  }
];

const SSH_KEYS = [
  {
    label: 'laptop',
    pk: 701,
    ssh_key: 'ssh-ed25519 AAAA laptop',
    timestamp: '2026-12-01T10:00:00Z'
  }
];

const SECURITY_GROUPS = [
  {
    id: 11442,
    is_ssh_port_enabled: true,
    is_ssh_security_group: true,
    name: 'default-ssh'
  }
];

const SNAPSHOTS = '/gpu/notebooks/vm/snapshots/';
const VM_SNAPSHOTS = '/gpu/notebooks/4102/snapshots/';

function ok(
  data: unknown,
  message = 'OK',
  status = 200
): ReturnType<HttpRouteHandler> {
  return { body: { code: status, data, errors: {}, message }, status };
}

function failed(status: number, errors: unknown): ReturnType<HttpRouteHandler> {
  return {
    body: { code: status, data: {}, errors, message: 'Failed' },
    status
  };
}

// Each read takes the next reply; the last repeats.
function sequence(...replies: (() => ReturnType<HttpRouteHandler>)[]) {
  const queue = [...replies];
  return (): ReturnType<HttpRouteHandler> =>
    ((queue.length > 1 ? queue.shift() : queue[0]) ?? (() => ok([])))();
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
    'GET /gpu/gpu_service/image/': () => ok(IMAGES),
    'GET /gpu/gpu_service/sku/': () => ok(PLANS),
    'GET /gpu/notebooks/4102/': () => ok(VM),
    'GET /gpu/notebooks/autoscale-groups/': () => ok([]),
    'GET /gpu/security_groups/': () => ok(SECURITY_GROUPS),
    'GET /gpu/ssh_keys/': () => ok(SSH_KEYS),
    [`GET ${SNAPSHOTS}`]: () => ok([snapshot()]),
    [`GET ${VM_SNAPSHOTS}`]: () => ok([snapshot()]),
    [`GET ${VM_SNAPSHOTS}restores/`]: () => ok([]),
    [`GET ${VM_SNAPSHOTS}schedule/`]: () => ok(SCHEDULE_OFF),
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

function writes(server: TestHttpServer): RecordedHttpRequest[] {
  return server.requests.filter((request) => request.method !== 'GET');
}

function json(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

// The JSON error after any progress lines on stderr.
function errorOf(stderr: string): Record<string, unknown> {
  return json(stderr.slice(stderr.indexOf('{')));
}

describe('tir vm snapshot against a fake TIR API', () => {
  it('takes, waits for, restores, schedules and deletes a snapshot', async () => {
    let restored = false;
    let scheduleOn = false;
    const fixture = await start({
      [`GET ${VM_SNAPSHOTS}`]: sequence(
        () => ok([]),
        () => ok([PENDING]),
        () => ok([snapshot()])
      ),
      [`GET ${VM_SNAPSHOTS}restores/`]: () =>
        ok(restored ? [{ ...RESTORE, status: 'restored' }] : []),
      [`GET ${VM_SNAPSHOTS}schedule/`]: () =>
        ok(
          scheduleOn
            ? {
                ...SCHEDULE_OFF,
                snapshot_enabled: true,
                snapshot_schedule_cron: '0 2 * * *'
              }
            : SCHEDULE_OFF
        ),
      [`POST ${VM_SNAPSHOTS}`]: () => ok(PENDING, 'Snapshot creation started'),
      [`POST ${VM_SNAPSHOTS}9001/restore/`]: () => {
        restored = true;
        return ok({ id: 9001, restore_id: 7001 }, 'VM restore started');
      },
      [`PUT ${VM_SNAPSHOTS}`]: (request) => {
        const body = json(request.body);
        scheduleOn = body.snapshot_enabled === true;
        return ok({ ...SCHEDULE_OFF, ...body });
      },
      [`DELETE ${SNAPSHOTS}9001/`]: () => ok({ id: 9001 }, 'Snapshot deleted')
    });
    try {
      const created = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'create',
        '4102',
        '--name',
        'pre-upgrade',
        '--wait'
      ]);
      expect(created.exitCode).toBe(0);
      expect(json(created.stdout)).toMatchObject({
        action: 'snapshot-create',
        items: [{ id: 9001, status: 'ready' }],
        waited: true
      });
      expect(created.stderr).toContain('Snapshot 9001: ready');

      const listed = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'list',
        '--vm-id',
        '4102'
      ]);
      expect(json(listed.stdout)).toMatchObject({
        action: 'snapshot-list',
        items: [{ id: 9001 }],
        vm_id: 4102
      });
      expect(listed.stdout).not.toContain('someone@example.com');

      const restore = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'restore',
        '9001',
        '--force',
        '--wait'
      ]);
      expect(restore.exitCode).toBe(0);
      expect(json(restore.stdout)).toMatchObject({
        action: 'snapshot-restore',
        item: { restore_id: 7001, status: 'restored' },
        restore_id: 7001,
        waited: true
      });

      const read = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'schedule',
        'get',
        '4102'
      ]);
      expect(json(read.stdout)).toMatchObject({
        item: { enabled: false, timezone: 'IST' }
      });

      const on = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'schedule',
        'update',
        '4102',
        '--cron',
        '0 2 * * *'
      ]);
      expect(on.exitCode).toBe(0);
      const off = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'schedule',
        'update',
        '4102',
        '--disable'
      ]);
      expect(json(off.stdout)).toMatchObject({
        changed: true,
        item: { enabled: false }
      });

      const deleted = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'delete',
        '9001',
        '--force'
      ]);
      expect(json(deleted.stdout)).toEqual({
        action: 'snapshot-delete',
        cancelled: false,
        message: 'Snapshot deleted',
        snapshot_id: 9001,
        waited: false
      });

      expect(
        writes(fixture.server).map((request) => [
          request.method,
          request.pathname,
          request.body === '' ? null : json(request.body)
        ])
      ).toEqual([
        ['POST', VM_SNAPSHOTS, { snapshot_name: 'pre-upgrade' }],
        ['POST', `${VM_SNAPSHOTS}9001/restore/`, {}],
        [
          'PUT',
          VM_SNAPSHOTS,
          {
            snapshot_enabled: true,
            snapshot_retention_count: 7,
            snapshot_schedule_cron: '0 2 * * *'
          }
        ],
        [
          'PUT',
          VM_SNAPSHOTS,
          {
            snapshot_enabled: false,
            snapshot_retention_count: 7,
            snapshot_schedule_cron: '0 2 * * *'
          }
        ],
        ['DELETE', `${SNAPSHOTS}9001/`, null]
      ]);
      for (const request of fixture.server.requests) {
        expect(request.query).toMatchObject({
          active_iam: '1234',
          location: 'Delhi',
          project_id: '91011'
        });
      }
      expect(
        fixture.server.requests
          .filter(
            (request) =>
              request.method === 'GET' &&
              (request.pathname === SNAPSHOTS ||
                request.pathname === VM_SNAPSHOTS)
          )
          .every((request) => request.query.tier === 'local')
      ).toBe(true);
    } finally {
      await stop(fixture);
    }
  }, 30_000);

  it('lists and deletes a snapshot whose VM was deleted', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4102/': () =>
        failed(404, 'Invalid Request! Compute not found'),
      [`GET ${SNAPSHOTS}`]: () =>
        ok([snapshot({ vm_deleted: true, vm_id: null })]),
      [`DELETE ${SNAPSHOTS}9001/`]: () =>
        ok({ id: 9001 }, 'Snapshot record deleted (source VM no longer exists)')
    });
    try {
      const listed = await fixture.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'list'
      ]);
      expect(json(listed.stdout)).toMatchObject({
        items: [{ id: 9001, vm_deleted: true, vm_id: null }]
      });

      const deleted = await fixture.run([
        'tir',
        'vm',
        'snapshot',
        'delete',
        '9001',
        '--force'
      ]);
      expect(deleted.exitCode).toBe(0);
      expect(deleted.stdout).toBe(
        'Deleted snapshot 9001 (its VM no longer exists).\n'
      );
      expect(writes(fixture.server).map((request) => request.pathname)).toEqual(
        [`${SNAPSHOTS}9001/`]
      );
    } finally {
      await stop(fixture);
    }
  });

  it('launches a VM from a snapshot and refuses a small disk first', async () => {
    const fixture = await start({
      'POST /gpu/notebooks/': () =>
        ok({ ...VM, id: 4200, name: 'web-2', status: 'waiting' }, 'OK', 201)
    });
    const create = [
      '--json',
      'tir',
      'vm',
      'create',
      '--name',
      'web-2',
      '--snapshot-id',
      '9001',
      '--plan-id',
      '1565',
      '--ssh-key-id',
      '701'
    ];
    try {
      const small = await fixture.run([...create, '--disk', '20']);
      expect(small.exitCode).toBe(2);
      expect(writes(fixture.server)).toEqual([]);

      const result = await fixture.run(create);
      expect(result.exitCode).toBe(0);
      expect(json(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ id: 4200 }]
      });
      expect(json(writes(fixture.server)[0]?.body ?? '{}')).toMatchObject({
        cluster_type: 'tir-cluster',
        disk_size_in_gb: 30,
        image_type: 'pre-built',
        image_version_id: 98,
        kind: 'vm',
        snapshot_id: 9001
      });

      const missing = await fixture.run(
        create.map((arg) => (arg === '9001' ? '9009' : arg))
      );
      expect(missing.exitCode).toBe(1);
      expect(errorOf(missing.stderr)).toMatchObject({
        error: { code: 'TIR_NOT_FOUND' }
      });
    } finally {
      await stop(fixture);
    }
  });

  it('maps role, lock, recovery, outage and platform failures', async () => {
    const cases: [
      Record<string, HttpRouteHandler>,
      string[],
      string,
      number
    ][] = [
      [
        {
          [`GET ${SNAPSHOTS}`]: () =>
            failed(
              403,
              "You don't have permission to access this service. Please verify your policy or project."
            )
        },
        ['list'],
        'TIR_FORBIDDEN',
        1
      ],
      [
        {
          [`DELETE ${SNAPSHOTS}9001/`]: () =>
            failed(
              403,
              'VM actions are currently disabled for this instance by the administrator.'
            )
        },
        ['delete', '9001', '--force'],
        'TIR_LOCKED',
        1
      ],
      [
        {
          [`PUT ${VM_SNAPSHOTS}9001/`]: () =>
            failed(412, 'Disable rescue mode first.')
        },
        ['update', '9001', '--name', 'renamed'],
        'TIR_VM_RECOVERY_MODE',
        1
      ],
      [
        {
          [`PUT ${VM_SNAPSHOTS}9001/`]: () => ({
            body: '<html>gateway error</html>',
            status: 502
          })
        },
        ['update', '9001', '--name', 'renamed'],
        'TIR_WRITE_UNCERTAIN',
        1
      ],
      [
        {
          [`PUT ${VM_SNAPSHOTS}`]: () =>
            failed(
              503,
              'Could not apply the snapshot schedule for VM 4102; nothing was changed.'
            )
        },
        ['schedule', 'update', '4102', '--cron', '0 2 * * *'],
        'TIR_VM_SNAPSHOT_SCHEDULE_UNAVAILABLE',
        1
      ],
      [
        {
          [`POST ${VM_SNAPSHOTS}`]: () =>
            failed(412, 'admission webhook denied the request')
        },
        ['create', '4102'],
        'TIR_WRITE_UNCERTAIN',
        1
      ],
      [
        {
          [`DELETE ${SNAPSHOTS}9001/`]: () =>
            failed(412, 'Failed to delete snapshot on the platform.')
        },
        ['delete', '9001', '--force'],
        'TIR_WRITE_UNCERTAIN',
        1
      ],
      [
        {
          [`GET ${SNAPSHOTS}`]: () => failed(404, 'Project not found')
        },
        ['list'],
        'TIR_NOT_FOUND',
        1
      ]
    ];
    for (const [routes, args, code, exitCode] of cases) {
      const fixture = await start(routes);
      try {
        const result = await fixture.run([
          '--json',
          'tir',
          'vm',
          'snapshot',
          ...args
        ]);
        expect(result.exitCode).toBe(exitCode);
        expect(result.stdout).toBe('');
        expect(errorOf(result.stderr)).toMatchObject({ error: { code } });
        expect(result.stderr).not.toMatch(/admission|webhook/);
      } finally {
        await stop(fixture);
      }
    }
  }, 30_000);

  it('retries a platform failure on the wait read, then gives up', async () => {
    const upstream = (): ReturnType<HttpRouteHandler> =>
      failed(412, 'Snapshot create failed');
    const read = await start({ [`GET ${SNAPSHOTS}`]: upstream });
    try {
      const result = await read.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'list'
      ]);
      expect(result.exitCode).toBe(5);
      expect(errorOf(result.stderr)).toMatchObject({
        error: { code: 'API_REQUEST_FAILED' }
      });
    } finally {
      await stop(read);
    }

    const recovers = await start({
      [`GET ${VM_SNAPSHOTS}`]: sequence(upstream, upstream, upstream, () =>
        ok([snapshot()])
      ),
      [`POST ${VM_SNAPSHOTS}`]: () => ok(PENDING)
    });
    try {
      const result = await recovers.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'create',
        '4102',
        '--wait'
      ]);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toContain('check failed');
    } finally {
      await stop(recovers);
    }

    const broken = await start({
      [`GET ${VM_SNAPSHOTS}`]: upstream,
      [`POST ${VM_SNAPSHOTS}`]: () => ok(PENDING)
    });
    try {
      const result = await broken.run([
        '--json',
        'tir',
        'vm',
        'snapshot',
        'create',
        '4102',
        '--wait'
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      expect(errorOf(result.stderr)).toMatchObject({
        error: { code: 'WAIT_CHECK_FAILED', done_ids: [9001] }
      });
      expect(writes(broken.server)).toHaveLength(1);
    } finally {
      await stop(broken);
    }
  }, 30_000);
});
