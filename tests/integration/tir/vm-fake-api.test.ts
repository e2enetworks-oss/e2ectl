import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// Made-up VM 4102, image version 98, project 91011 in Delhi.
const VM = {
  committed_info: null,
  created_at: '2026-12-04T09:12:44Z',
  created_by: { email: 'someone@example.com' },
  disk_size_in_gb: 30,
  free_disk_size_in_gb: 30,
  id: 4102,
  image_details: { name: 'Ubuntu', version: '22.04', version_id: 98 },
  image_type: 'pre-built',
  init_scripts: [],
  is_actions_disabled: false,
  is_internet_blocked: false,
  is_ssh_enabled: true,
  kind: 'vm',
  launch_flow: 'temporal',
  location: 'Delhi',
  name: 'web-1',
  node_local_storage: 0,
  progress: {
    can_relaunch: false,
    message: null,
    percent: 100,
    reason: null,
    stage: 'ready'
  },
  public_ip: '203.0.113.24',
  rescue_mode: false,
  reserve_ip: null,
  sku_details: {
    plan: { sku_item_price_id: 1565, sku_type: 'hourly' },
    specs: { cpu: 4, gpu: 0, memory: 8, name: 'C3.8GB', series: 'CPU' }
  },
  ssh_keys: [{ label: 'laptop', pk: 701, ssh_key: 'ssh-ed25519 AAAA laptop' }],
  status: 'ready',
  tir_vpc: null,
  vpc_private_ip: '192.168.0.9',
  vpc_ips: null
};

const PLANS = {
  CPU: [
    {
      cpu: '4',
      gpu: null,
      gpu_card_type: null,
      is_inventory_available: true,
      memory: '8GB',
      name: 'C3.8GB',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 1565,
          sku_type: 'hourly',
          unit_price: 6
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 2699,
          sku_type: 'committed',
          unit_price: 3000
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
        gpu_image_url: 'registry.example.com/ubuntu:22.04-gpu',
        image_version_id: 98,
        version: '22.04'
      }
    ]
  }
];

const VPC = {
  assignable_ips: 250,
  attached_resources: 0,
  available_ips: 200,
  cidr: '172.16.0.0/24',
  created_at: '2026-12-01T10:00:00Z',
  id: 12,
  location: 'Delhi',
  name: 'backend',
  network_mask: '255.255.255.0',
  status: 'Active',
  subnets: [{ id: 121 }]
};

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
    created_at: '2026-12-01T10:00:00Z',
    description: null,
    id: 11442,
    is_ssh_security_group: true,
    is_ssh_port_enabled: true,
    name: 'default-ssh'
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

// Each read takes the next reply; the last repeats.
function sequence(...replies: Record<string, unknown>[]): HttpRouteHandler {
  const queue = [...replies];
  return () => ok({ ...VM, ...(queue.length > 1 ? queue.shift() : queue[0]) });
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
    'GET /gpu/notebooks/4102/': sequence({}),
    'GET /gpu/notebooks/': () => ok([VM]),
    'GET /gpu/ssh_keys/': () => ok(SSH_KEYS),
    'GET /gpu/security_groups/': () => ok(SECURITY_GROUPS),
    'GET /gpu/vpc/12/': () => ok(VPC),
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

describe('tir vm against a fake TIR API', () => {
  it('lists VMs with kind=vm, the project context and no owner data', async () => {
    const fixture = await start({});
    try {
      const result = await fixture.run(['--json', 'tir', 'vm', 'list']);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'list',
        items: [{ id: 4102, status: 'ready' }]
      });
      expect(result.stdout).not.toContain('someone@example.com');
      expect(fixture.server.requests[0]?.query).toMatchObject({
        active_iam: '1234',
        is_advanced_search: 'true',
        kind: 'vm',
        location: 'Delhi',
        project_id: '91011'
      });
    } finally {
      await stop(fixture);
    }
  });

  it('creates and waits: one JSON document on stdout, progress on stderr', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4102/': sequence(
        { status: 'waiting' },
        { status: 'waiting' },
        { status: 'ready' }
      ),
      'POST /gpu/notebooks/': () => ok({ ...VM, status: 'waiting' }, 201)
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vm',
        'create',
        '--name',
        'web-1',
        '--image-version-id',
        '98',
        '--plan-id',
        '1565',
        '--ssh-key-id',
        '701',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ id: 4102, status: 'ready' }],
        waited: true,
        warnings: [
          "Using security group 11442 (default-ssh), the project's SSH group."
        ]
      });
      expect(result.stderr).toContain('VM 4102: waiting');
      expect(result.stderr).toContain('VM 4102: ready');
      const create = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(create?.body ?? '{}')).toEqual({
        cluster_type: 'tir-cluster',
        disk_size_in_gb: 30,
        image_type: 'pre-built',
        image_version_id: 98,
        instance_type: 'paid_usage',
        kind: 'vm',
        name: 'web-1',
        public_key: ['ssh-ed25519 AAAA laptop'],
        security_group_id: 11442,
        sku_item_price_id: 1565
      });
      const plan = fixture.server.requests.find(
        (request) => request.pathname === '/gpu/gpu_service/sku/'
      );
      expect(plan?.query).toMatchObject({
        image_version_id: '98',
        service: 'vm'
      });
    } finally {
      await stop(fixture);
    }
  });

  it('stops with --wait and does not prompt', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4102/': sequence(
        {},
        { status: 'terminating' },
        { status: 'stopped' }
      ),
      'PUT /gpu/notebooks/4102/actions/': () => ok({})
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vm',
        'stop',
        '4102',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'stop',
        cancelled: false,
        changed: true,
        item: { status: 'stopped' },
        waited: true
      });
      expect(result.stderr).toContain('VM 4102: stopped');
      const action = fixture.server.requests.find(
        (request) => request.method === 'PUT'
      );
      expect(action?.query).toMatchObject({ action: 'stop' });
    } finally {
      await stop(fixture);
    }
  });

  it('deletes with --reserve-public-ip, waiting until the VM is gone', async () => {
    let reads = 0;
    const fixture = await start({
      'GET /gpu/notebooks/4102/': () => {
        reads += 1;
        return reads === 1
          ? ok(VM)
          : failed(404, 'Invalid Request! Compute not found', 'Bad Request');
      },
      'DELETE /gpu/notebooks/4102/': () => ok('VM deleted successfully')
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vm',
        'delete',
        '4102',
        '--reserve-public-ip',
        '--force',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        action: 'delete',
        cancelled: false,
        reserved_public_ip: '203.0.113.24',
        vm_id: 4102,
        waited: true
      });
      const request = fixture.server.requests.find(
        (candidate) => candidate.method === 'DELETE'
      );
      expect(request?.query).toMatchObject({ reserve_public_ip: 'true' });
    } finally {
      await stop(fixture);
    }
  });

  it('attaches a VPC with its subnet and waits for the attachment', async () => {
    const fixture = await start({
      'GET /gpu/notebooks/4102/': sequence(
        {},
        {
          tir_vpc: { status: 'Attaching', vpc_id: 12 },
          vpc_private_ip: '172.16.0.9'
        },
        {
          tir_vpc: { status: 'Attached', vpc_id: 12, vpc_name: 'backend' },
          vpc_private_ip: '172.16.0.9'
        }
      ),
      'POST /gpu/vpc/12/attach/': () => ok({})
    });
    try {
      const result = await fixture.run([
        '--json',
        'tir',
        'vm',
        'vpc',
        'attach',
        '4102',
        '--vpc-id',
        '12',
        '--force',
        '--wait'
      ]);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'vpc-attach',
        done_ids: [12],
        private_ip: '172.16.0.9',
        status: 'attached',
        vpc_ids: [12],
        warnings: ['This restarts the VM.']
      });
      const attach = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(attach?.body ?? '{}')).toEqual({
        resource_id: 4102,
        resource_type: 'vm',
        subnet_id: 121
      });
    } finally {
      await stop(fixture);
    }
  });

  it('maps the 403 texts and an HTML write failure', async () => {
    const role = await start({
      'GET /gpu/notebooks/': () =>
        failed(
          403,
          "You don't have permission to access this service. Please verify your policy or project.",
          'Forbidden'
        )
    });
    try {
      const result = await role.run(['--json', 'tir', 'vm', 'list']);
      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'TIR_FORBIDDEN' }
      });
    } finally {
      await stop(role);
    }

    const locked = await start({
      'PUT /gpu/notebooks/4102/actions/': () =>
        failed(
          403,
          'VM actions are currently disabled for this instance by the administrator.',
          'Forbidden'
        )
    });
    try {
      const result = await locked.run([
        '--json',
        'tir',
        'vm',
        'restart',
        '4102'
      ]);
      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'TIR_LOCKED' }
      });
    } finally {
      await stop(locked);
    }

    const html = await start({
      'PUT /gpu/notebooks/4102/actions/': () => ({
        body: '<html>gateway error</html>',
        status: 500
      })
    });
    try {
      const result = await html.run(['--json', 'tir', 'vm', 'restart', '4102']);
      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'TIR_WRITE_UNCERTAIN' }
      });
      expect(writes(html.server)).toEqual(['PUT /gpu/notebooks/4102/actions/']);
    } finally {
      await stop(html);
    }
  });
});
