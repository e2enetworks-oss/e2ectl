import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// Made-up account 1234, project 91011 in Delhi; container 4821.
const NOTEBOOK = {
  add_ons: {},
  app: { id: 3, is_ssh_required: false, name: 'jupyter_labs' },
  app_url: 'https://notebooks.example.com/4821/lab',
  created_at: '2026-12-04T09:35:18Z',
  created_by: { email: 'someone@example.com' },
  disk_size_in_gb: 200,
  free_disk_size_in_gb: 200,
  id: 4821,
  image_details: { name: 'PyTorch', version: '2.8', version_id: 12 },
  image_type: 'pre-built',
  init_scripts: [],
  is_actions_disabled: false,
  is_internet_blocked: false,
  is_ssh_enabled: false,
  kind: 'container',
  location: 'Delhi',
  name: 'train-1',
  node_local_storage: 0,
  public_ip: '203.0.113.10',
  reserve_ip: null,
  sku_details: {
    plan: { sku_item_price_id: 1565, sku_type: 'hourly' },
    specs: {
      cpu: 8,
      gpu: 1,
      gpu_card_type: 'V100',
      memory: 120,
      name: 'GDC.V100-8.120GB',
      series: 'GPU'
    }
  },
  ssh_keys: [],
  status: 'ready',
  vpc_ips: null
};

const PLANS = {
  GPU: [
    {
      cpu: '8',
      gpu: '1',
      gpu_card_type: 'V100',
      is_inventory_available: true,
      memory: '120GB',
      name: 'GDC.V100-8.120GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 98
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2699,
          sku_type: 'committed',
          unit_price: 52000
        }
      ],
      series: 'GPU'
    }
  ]
};

const IMAGES = [
  {
    image_id: 2,
    name: 'PyTorch',
    versions: [
      {
        app: { is_ssh_required: false, name: 'jupyter_labs' },
        gpu_image_url: 'registry.example.com/pytorch:2.8-gpu',
        image_version_id: 12,
        version: '2.8'
      }
    ]
  }
];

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

// Each read takes the next reply; the last one repeats.
function sequence(...replies: Record<string, unknown>[]): HttpRouteHandler {
  const queue = [...replies];
  return () =>
    ok({ ...NOTEBOOK, ...(queue.length > 1 ? queue.shift() : queue[0]) });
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
    'GET /gpu/notebooks/4821/': sequence({}),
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

function writes(server: TestHttpServer): string[] {
  return server.requests
    .filter((request) => request.method !== 'GET')
    .map((request) => `${request.method} ${request.pathname}`);
}

describe('tir container against a fake TIR API', () => {
  it('names tir container for the retired instance command', async () => {
    const fixture = await start({});
    try {
      const result = await fixture.run(['--json', 'tir', 'instance', 'list']);

      expect(result.exitCode).toBe(2);
      expect(result.stdout).toBe('');
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: {
          code: 'UNKNOWN_COMMAND',
          exit_code: 2,
          next_step: expect.stringContaining(
            'e2ectl tir container list'
          ) as string
        }
      });
      expect(fixture.server.requests).toHaveLength(0);
    } finally {
      await stop(fixture);
    }
  });

  it('lists containers with the project context and no owner data', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/': () => ok([NOTEBOOK])
    });
    try {
      const result = await fixture.run(['--json', 'tir', 'container', 'list']);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'list',
        items: [{ id: 4821, status: 'ready' }]
      });
      expect(result.stdout).not.toContain('someone@example.com');
      expect(fixture.server.requests[0]?.query).toMatchObject({
        active_iam: '1234',
        is_advanced_search: 'true',
        kind: 'container',
        location: 'Delhi',
        project_id: '91011'
      });
    } finally {
      await stop(fixture);
    }
  });

  it('creates and waits: one JSON document on stdout, progress on stderr', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4821/': sequence(
        { status: 'waiting' },
        { status: 'waiting' },
        { status: 'ready' }
      ),
      'POST /gpu/notebooks/': () => ok({ ...NOTEBOOK, status: 'waiting' }, 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'create',
        '--name',
        'train-1',
        '--image-version-id',
        '12',
        '--plan-id',
        '1565',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ id: 4821, status: 'ready' }],
        waited: true
      });
      expect(result.stderr).toContain('Container 4821: waiting');
      expect(result.stderr).toContain('Container 4821: ready');
      const create = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(create?.body ?? '{}')).toEqual({
        cluster_type: 'tir-cluster',
        disk_size_in_gb: 200,
        image_type: 'pre-built',
        image_version_id: 12,
        instance_type: 'paid_usage',
        kind: 'container',
        name: 'train-1',
        sku_item_price_id: 1565
      });
    } finally {
      await stop(fixture);
    }
  });

  it('resolves a private digest reference to the image tag list prints', async () => {
    const pinned = `sha256:${'b'.repeat(64)}`;
    const fixture = await start({
      'GET /gpu/container_registry/301/': () =>
        ok({
          id: 301,
          namespace: 'team-ns',
          registry_endpoint: 'registry.example.com'
        }),
      'GET /gpu/container_registry/301/namespace-repository-artifacts/': () =>
        ok([{ digest: pinned, tags: [{ name: 'v1' }] }]),
      'GET /gpu/gpu_service/image_apps/': () =>
        ok([{ id: 3, is_ssh_required: false, name: 'jupyter_labs' }]),
      'POST /gpu/notebooks/': () => ok({ ...NOTEBOOK, status: 'waiting' }, 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'create',
        '--name',
        'train-1',
        '--plan-id',
        '1565',
        '--registry-id',
        '301',
        '--registry-image',
        `torch-env@${pinned}`,
        '--jupyterlab'
      ]);

      expect(result.exitCode).toBe(0);
      const create = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(create?.body ?? '{}')).toMatchObject({
        app_id: 3,
        e2e_registry_image_url: `registry.example.com/team-ns/torch-env@${pinned}`,
        image_type: 'custom',
        registry_namespace_id: 301
      });
    } finally {
      await stop(fixture);
    }
  });

  it('refuses a malformed digest reference before any request', async () => {
    const fixture = await start({});
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'create',
        '--name',
        'train-1',
        '--plan-id',
        '1565',
        '--registry-id',
        '301',
        '--registry-image',
        'torch-env@sha256:abc123'
      ]);

      expect(result.exitCode).toBe(2);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'USAGE' }
      });
      expect(fixture.server.requests).toEqual([]);
    } finally {
      await stop(fixture);
    }
  });

  it('asks before a committed create, and sends the term with --force', async () => {
    const fixture = await start({
      'POST /gpu/notebooks/': () => ok({ ...NOTEBOOK, status: 'waiting' }, 201)
    });
    const args = [
      '--json',
      'tir',
      'container',
      'create',
      '--name',
      'train-1',
      '--image-version-id',
      '12',
      '--plan-id',
      '1565',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699'
    ];
    try {
      const refused = await fixture.run(args);
      expect(refused.exitCode).toBe(2);
      expect(JSON.parse(refused.stderr)).toMatchObject({
        error: { code: 'CONFIRMATION_REQUIRED' }
      });
      expect(writes(fixture.server)).toEqual([]);

      const forced = await fixture.run([...args, '--force']);
      expect(forced.exitCode).toBe(0);
      const create = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(create?.body ?? '{}')).toMatchObject({
        committed_instance_policy: 'auto_renew',
        next_sku_item_price_id: 2699,
        sku_item_price_id: 2699
      });
    } finally {
      await stop(fixture);
    }
  });

  it('starts nothing on a running container, and stops with --wait', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4821/': sequence(
        {},
        {},
        { status: 'terminating' },
        { status: 'stopped' }
      ),
      'PUT /gpu/notebooks/4821/actions/': () => ok({})
    });
    try {
      const started = await fixture.run([
        '--json',
        'tir',
        'container',
        'start',
        '4821'
      ]);
      expect(started.exitCode).toBe(0);
      expect(JSON.parse(started.stdout)).toMatchObject({ changed: false });
      expect(writes(fixture.server)).toEqual([]);

      const stopped = await fixture.run([
        '--json',
        'tir',
        'container',
        'stop',
        '4821',
        '--wait'
      ]);
      expect(stopped.exitCode).toBe(0);
      expect(JSON.parse(stopped.stdout)).toMatchObject({
        action: 'stop',
        cancelled: false,
        changed: true,
        item: { status: 'stopped' },
        waited: true
      });
      const action = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(action?.query).toMatchObject({ action: 'stop' });
    } finally {
      await stop(fixture);
    }
  });

  it('refuses restart while stopped and upgrade while running, with no write', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4821/': sequence({ status: 'stopped' }, {})
    });
    try {
      const restart = await fixture.run([
        '--json',
        'tir',
        'container',
        'restart',
        '4821'
      ]);
      expect(restart.exitCode).toBe(1);
      expect(JSON.parse(restart.stderr)).toMatchObject({
        error: {
          code: 'TIR_NOT_RUNNING',
          next_step: 'Start it with `e2ectl tir container start 4821`.'
        }
      });

      const upgrade = await fixture.run([
        '--json',
        'tir',
        'container',
        'upgrade',
        '4821',
        '--plan-id',
        '1700',
        '--force'
      ]);
      expect(upgrade.exitCode).toBe(1);
      expect(JSON.parse(upgrade.stderr)).toMatchObject({
        error: { code: 'TIR_CONTAINER_NOT_STOPPED' }
      });
      expect(writes(fixture.server)).toEqual([]);
    } finally {
      await stop(fixture);
    }
  });

  it('refuses a smaller disk and deletes with the public IP kept', async () => {
    const fixture = await start({
      'DELETE /gpu/notebooks/4821/': () => ok({}),
      'GET /gpu/datasets/': () => ({
        body: {
          code: 200,
          data: [],
          errors: {},
          max_pvc_size_limit: 15000,
          message: 'OK'
        }
      })
    });
    try {
      const resize = await fixture.run([
        '--json',
        'tir',
        'container',
        'resize',
        '4821',
        '--disk',
        '100'
      ]);
      expect(resize.exitCode).toBe(2);

      const refused = await fixture.run([
        '--json',
        'tir',
        'container',
        'delete',
        '4821',
        '--reserve-public-ip'
      ]);
      expect(refused.exitCode).toBe(2);
      expect(JSON.parse(refused.stderr)).toMatchObject({
        error: { code: 'CONFIRMATION_REQUIRED' }
      });
      expect(writes(fixture.server)).toEqual([]);

      const deleted = await fixture.run([
        '--json',
        'tir',
        'container',
        'delete',
        '4821',
        '--reserve-public-ip',
        '--force'
      ]);
      expect(deleted.exitCode).toBe(0);
      expect(JSON.parse(deleted.stdout)).toEqual({
        action: 'delete',
        cancelled: false,
        container_id: 4821,
        reserved_public_ip: '203.0.113.10',
        waited: false
      });
      const request = fixture.server.requests.find(
        (candidate) => candidate.method === 'DELETE'
      );
      expect(request?.query).toMatchObject({ reserve_public_ip: 'true' });
    } finally {
      await stop(fixture);
    }
  });

  it('saves an image with the latest tag and waits on the list', async () => {
    const saved = {
      e2e_registry_id: 301,
      e2e_registry_name: 'team-ns',
      id: 55,
      image_name: 'torch-env',
      image_tag: 'latest'
    };
    const replies = [
      { ...saved, status: 'Building' },
      { ...saved, status: 'Pushing' },
      { ...saved, status: 'Succeeded' }
    ];
    const fixture = await start({
      'GET /gpu/notebooks/4821/save_image/': () =>
        ok([replies.length > 1 ? replies.shift() : replies[0]]),
      'POST /gpu/notebooks/4821/save_image/': () =>
        ok({ ...saved, status: 'Building' }, 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'saved-image',
        'create',
        '4821',
        '--name',
        'torch-env',
        '--registry-id',
        '301',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'saved-image-create',
        items: [{ id: 55, status: 'succeeded' }],
        waited: true
      });
      expect(result.stderr).toContain('Saved image 55: pushing');
      const create = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(create?.body ?? '{}')).toEqual({
        image_name: 'torch-env',
        image_tag: 'latest',
        registry_namespace_id: 301
      });
    } finally {
      await stop(fixture);
    }
  });

  it('refuses to restore or delete a saved image that is not ready, with no write', async () => {
    const saved = {
      e2e_registry_id: 301,
      e2e_registry_name: 'team-ns',
      id: 55,
      image_name: 'torch-env',
      image_tag: 'v1'
    };
    const fixture = await start({
      'GET /gpu/notebooks/4821/save_image/': () =>
        ok([{ ...saved, status: 'Pushing' }])
    });
    try {
      const restore = await fixture.run([
        '--json',
        'tir',
        'container',
        'saved-image',
        'restore',
        '4821',
        '55',
        '--force'
      ]);
      expect(restore.exitCode).toBe(1);
      expect(JSON.parse(restore.stderr)).toMatchObject({
        error: { code: 'TIR_CONTAINER_SAVED_IMAGE_NOT_READY' }
      });

      const remove = await fixture.run([
        '--json',
        'tir',
        'container',
        'saved-image',
        'delete',
        '4821',
        '55',
        '--force'
      ]);
      expect(remove.exitCode).toBe(1);
      expect(JSON.parse(remove.stderr)).toMatchObject({
        error: { code: 'TIR_CONTAINER_SAVED_IMAGE_NOT_READY' }
      });
      expect(writes(fixture.server)).toEqual([]);
    } finally {
      await stop(fixture);
    }
  });

  it('sends the log and metric queries', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4821/logs/': () => ok([{ logs: ['hello'] }]),
      'GET /gpu/notebooks/4821/metrics/gauge/all/': () =>
        ok({ cpu_metrics: { avg_cpu_utilization: '5' } })
    });
    try {
      const logs = await fixture.run([
        '--json',
        'tir',
        'container',
        'log',
        'list',
        '4821',
        '--lines',
        '50'
      ]);
      expect(JSON.parse(logs.stdout)).toMatchObject({
        items: [{ line: 'hello' }]
      });
      const metrics = await fixture.run([
        '--json',
        'tir',
        'container',
        'metric',
        'list',
        '4821',
        '--interval',
        '30d'
      ]);
      expect(metrics.exitCode).toBe(0);

      const query = (path: string) =>
        fixture.server.requests.find((request) => request.pathname === path)
          ?.query;
      expect(query('/gpu/notebooks/4821/logs/')).toMatchObject({
        last_n_lines: '50'
      });
      expect(query('/gpu/notebooks/4821/metrics/gauge/all/')).toMatchObject({
        interval: '1mn'
      });
    } finally {
      await stop(fixture);
    }
  });

  it('maps a 404, a VM id and a locked container without writing', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/404/': () =>
        failed(404, 'Invalid Request! Compute not found', 'Bad Request'),
      'GET /gpu/notebooks/4821/': sequence(
        { kind: 'vm' },
        { is_actions_disabled: true }
      )
    });
    try {
      const missing = await fixture.run([
        '--json',
        'tir',
        'container',
        'get',
        '404'
      ]);
      expect(missing.exitCode).toBe(1);
      expect(JSON.parse(missing.stderr)).toMatchObject({
        error: {
          code: 'TIR_NOT_FOUND',
          message: 'Container 404 was not found in project 91011 (Delhi).'
        }
      });

      const vm = await fixture.run([
        '--json',
        'tir',
        'container',
        'get',
        '4821'
      ]);
      expect(JSON.parse(vm.stderr)).toMatchObject({
        error: { code: 'TIR_IS_VM', exit_code: 1 }
      });

      const locked = await fixture.run([
        '--json',
        'tir',
        'container',
        'stop',
        '4821'
      ]);
      expect(JSON.parse(locked.stderr)).toMatchObject({
        error: { code: 'TIR_LOCKED', exit_code: 1 }
      });
      expect(writes(fixture.server)).toEqual([]);
    } finally {
      await stop(fixture);
    }
  });

  it('calls a server error on create a write that may have gone through', async () => {
    const fixture = await start({
      'POST /gpu/notebooks/': () =>
        failed(500, 'Internal Server Error', 'Internal Server Error')
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'create',
        '--name',
        'train-1',
        '--image-version-id',
        '12',
        '--plan-id',
        '1565'
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'TIR_WRITE_UNCERTAIN' }
      });
    } finally {
      await stop(fixture);
    }
  });

  it('names the container as done when the wait after a create cannot read it', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4821/': () =>
        failed(503, 'Service Unavailable', 'Service Unavailable'),
      'POST /gpu/notebooks/': () => ok({ ...NOTEBOOK, status: 'waiting' }, 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'create',
        '--name',
        'train-1',
        '--image-version-id',
        '12',
        '--plan-id',
        '1565',
        '--wait'
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      // Progress lines come first, then the error document.
      expect(result.stderr).toContain('Container 4821: check failed');
      expect(
        JSON.parse(result.stderr.slice(result.stderr.indexOf('{')))
      ).toMatchObject({
        error: { done_ids: [4821], exit_code: 1 }
      });
    } finally {
      await stop(fixture);
    }
  }, 30_000);

  it('asks before a convert and sends the current plan term with --force', async () => {
    const fixture = await start({
      'PUT /gpu/notebooks/4821/': () => ok(NOTEBOOK)
    });
    const args = [
      '--json',
      'tir',
      'container',
      'update',
      '4821',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699'
    ];
    try {
      const refused = await fixture.run(args);
      expect(refused.exitCode).toBe(2);
      expect(writes(fixture.server)).toEqual([]);

      const forced = await fixture.run([...args, '--force']);
      expect(forced.exitCode).toBe(0);
      const update = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(update?.body ?? '{}')).toEqual({
        committed_instance_policy: 'auto_renew',
        next_sku_item_price_id: 2699,
        sku_item_price_id: 2699
      });
    } finally {
      await stop(fixture);
    }
  });

  it('attaches an SSH key by its text and verifies it landed', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4821/': () =>
        ok({
          ...NOTEBOOK,
          ssh_keys: [
            {
              label: 'laptop',
              pk: 77,
              ssh_key: 'ssh-ed25519 AAAA laptop'
            }
          ]
        }),
      'GET /gpu/ssh_keys/': () =>
        ok([
          {
            label: 'laptop',
            pk: 77,
            ssh_key: 'ssh-ed25519 AAAA laptop',
            timestamp: '2026-12-01T10:00:00Z'
          }
        ]),
      'GET /gpu/notebooks/4821/security-groups/': () =>
        ok([{ id: 11442, name: 'default-ssh' }]),
      'PUT /gpu/notebooks/4821/ssh-keys/': () => ok({})
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'ssh-key',
        'attach',
        '4821',
        '--ssh-key-id',
        '77'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'ssh-key-attach',
        done_ids: [77],
        ssh_key_ids: [77]
      });
      const write = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(write?.body ?? '{}')).toEqual({
        ssh_keys_to_add: ['ssh-ed25519 AAAA laptop']
      });
    } finally {
      await stop(fixture);
    }
  });

  it('attaches security groups in one POST', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4821/security-groups/': () => ok([]),
      'POST /gpu/notebooks/4821/security-groups/': () => ok({})
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'security-group',
        'attach',
        '4821',
        '--security-group-id',
        '11442',
        '--security-group-id',
        '11443'
      ]);

      expect(result.exitCode).toBe(0);
      const write = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(write?.body ?? '{}')).toEqual({
        security_groups_ids: [11442, 11443]
      });
    } finally {
      await stop(fixture);
    }
  });

  it('mounts datasets with dataset_id_dict', async () => {
    const fixture = await start({
      'GET /gpu/datasets/': () =>
        ok([
          {
            id: 88,
            name: 'imagenet',
            status: 'Ready',
            storage_type: 'eos_s3'
          }
        ]),
      'PUT /gpu/notebooks/4821/mounted-datasets/': () => ok({})
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'dataset',
        'attach',
        '4821',
        '--dataset-id',
        '88',
        '--force'
      ]);

      expect(result.exitCode).toBe(0);
      const write = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(write?.body ?? '{}')).toEqual({
        dataset_id_dict: { dataset_ids_to_mount: [88] }
      });
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'dataset-attach',
        warnings: ['This restarts the container.']
      });
    } finally {
      await stop(fixture);
    }
  });

  it('mounts SFS with its path, and asks before a detach', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4821/mounted-pfs/': () => ok([]),
      'GET /gpu/notebooks/4821/mounted-sfs/': () => ok([]),
      'PUT /gpu/notebooks/4821/mounted-sfs/': () => ok({})
    });
    try {
      const attach = await fixture.run([
        '--json',
        'tir',
        'container',
        'sfs',
        'attach',
        '4821',
        '--sfs-id',
        '62:/mnt/data',
        '--force'
      ]);

      expect(attach.exitCode).toBe(0);
      expect(JSON.parse(attach.stdout)).toMatchObject({
        action: 'sfs-attach',
        mounts: [{ id: 62, path: '/mnt/data' }]
      });
      const write = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(JSON.parse(write?.body ?? '{}')).toEqual({
        action: 'mount',
        sfs_ids: [62],
        sfs_path: '/mnt/data'
      });

      const detach = await fixture.run([
        '--json',
        'tir',
        'container',
        'sfs',
        'detach',
        '4821',
        '--sfs-id',
        '62'
      ]);
      expect(detach.exitCode).toBe(2);
      expect(JSON.parse(detach.stderr)).toMatchObject({
        error: { code: 'CONFIRMATION_REQUIRED' }
      });
    } finally {
      await stop(fixture);
    }
  });

  it('attaches a reserved IP through the action route', async () => {
    const fixture = await start({
      'GET /gpu/reserved_ips/': () =>
        ok({
          available_reserved_ip: 1,
          reserved_ip_limit: 5,
          reserved_ips: [
            {
              created_at: '2026-12-01T10:00:00Z',
              id: 77,
              ip_address: '203.0.113.77',
              location: 'Delhi',
              service_id: null,
              service_name: '',
              service_type: '',
              status: 'Available'
            }
          ]
        }),
      'PUT /gpu/notebooks/4821/actions/': () => ok({})
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'reserved-ip',
        'attach',
        '4821',
        '--reserved-ip-id',
        '77'
      ]);

      expect(result.exitCode).toBe(0);
      const write = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(write?.query).toMatchObject({ action: 'attach_reserve_ip' });
      expect(JSON.parse(write?.body ?? '{}')).toEqual({ reserved_ip_id: 77 });
    } finally {
      await stop(fixture);
    }
  });
  it('attaches a VPC IP and waits until it is connected', async () => {
    const statuses = ['Idle', 'Connecting', 'Connected'];
    const vpcIp = {
      created_at: '2026-12-01T10:00:00Z',
      id: 812,
      ip_address: '10.20.0.5',
      location: 'Delhi',
      service_id: null,
      service_name: '',
      service_type: '',
      status: 'Available'
    };
    const fixture = await start({
      'GET /gpu/reserved_ips/private-ip/': () =>
        ok([
          {
            ...vpcIp,
            connection_status:
              statuses.length > 1 ? statuses.shift() : statuses[0]
          }
        ]),
      'POST /gpu/notebooks/4821/vpc_ips/812/': () =>
        ok('VPC IP attach action scheduled successfully.')
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'container',
        'vpc-ip',
        'attach',
        '4821',
        '--vpc-ip-id',
        '812',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        action: 'vpc-ip-attach',
        connection_status: 'connected',
        container_id: 4821,
        done_ids: [812],
        vpc_ip_ids: [812],
        waited: true
      });
      expect(writes(fixture.server)).toEqual([
        'POST /gpu/notebooks/4821/vpc_ips/812/'
      ]);
    } finally {
      await stop(fixture);
    }
  });
});
