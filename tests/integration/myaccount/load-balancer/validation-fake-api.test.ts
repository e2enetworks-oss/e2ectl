import { MYACCOUNT_BASE_URL_ENV_VAR } from '../../../../src/app/runtime.js';
import { seedDefaultProfile } from '../../../helpers/config-fixtures.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../../helpers/http-server.js';
import { runBuiltCli } from '../../../helpers/process.js';
import { createTempHome } from '../../../helpers/temp-home.js';

const API = '/myaccount/api/v1';

function ok(data: unknown, message = 'OK'): ReturnType<HttpRouteHandler> {
  return { body: { code: 200, data, errors: {}, message } };
}

function albGroup(name: string) {
  return {
    backend_mode: 'http',
    backend_ssl: false,
    balance: 'roundrobin',
    check_url: '/',
    domain_name: 'example.com',
    http_check: true,
    name,
    servers: [
      { backend_ip: '10.0.0.1', backend_name: `${name}-1`, backend_port: 8080 }
    ]
  };
}

function alb(lbType = 'external') {
  return {
    appliance_instance: [
      {
        context: {
          acl_list: [],
          acl_map: [],
          backends: [albGroup('web'), albGroup('api')],
          lb_port: '80',
          plan_name: 'LB-2',
          ssl_context: { redirect_to_https: false },
          tcp_backend: [],
          vpc_list: []
        }
      }
    ],
    appliance_name: 'my-alb',
    id: 10,
    lb_mode: 'HTTP',
    lb_type: lbType,
    node_detail: { public_ip: '203.0.113.20', vm_id: 1001 },
    public_ip: '203.0.113.20',
    status: 'RUNNING'
  };
}

const PLANS = [
  {
    appliance_config: [
      {
        committed_sku: [],
        disk: 50,
        hourly: 3,
        name: 'LB-2',
        price: 2000,
        ram: 4,
        template_id: 'plan-1',
        vcpu: 2
      }
    ]
  }
];

const VPC = {
  ipv4_cidr: '10.10.0.0/16',
  name: 'prod-vpc',
  network_id: 12345,
  state: 'Active'
};

async function runAgainst(
  handlers: Record<string, HttpRouteHandler>,
  args: string[]
) {
  const server = await startTestHttpServer(handlers);
  const tempHome = await createTempHome();

  try {
    await seedDefaultProfile(tempHome);
    const result = await runBuiltCli(['myaccount', ...args], {
      env: {
        HOME: tempHome.path,
        [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}${API}`
      }
    });
    return { ...result, requests: server.requests };
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

function createArgs(...extra: string[]): string[] {
  return [
    'lb',
    'create',
    '--name',
    'my-lb',
    '--plan',
    'LB-2',
    '--backend-group-name',
    'web',
    '--backend-group-server',
    's1:10.0.0.1:8080',
    ...extra
  ];
}

describe('lb create validation and options', () => {
  it('needs --vpc-id for an internal load balancer and calls no API', async () => {
    const result = await runAgainst(
      {},
      createArgs('--frontend-protocol', 'HTTP', '--lb-type', 'internal')
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: --vpc-id is required when --lb-type is internal.\n\nNext step: Provide --vpc-id <vpcId> with --lb-type internal, or omit --lb-type (defaults to external).\n'
    );
    expect(result.requests).toHaveLength(0);
  });

  it('rejects --backend-group-protocol on a TCP load balancer and calls no API', async () => {
    const result = await runAgainst(
      {},
      createArgs(
        '--frontend-protocol',
        'TCP',
        '--port',
        '3000',
        '--backend-group-protocol',
        'HTTPS'
      )
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: --backend-group-protocol is only valid for ALB protocols.\n\nNext step: Remove --backend-group-protocol when --frontend-protocol is TCP.\n'
    );
    expect(result.requests).toHaveLength(0);
  });

  it('rejects a subnet id that is not a number', async () => {
    const result = await runAgainst(
      {},
      createArgs(
        '--frontend-protocol',
        'HTTP',
        '--vpc-id',
        '12345',
        '--subnet-id',
        'subnet-a'
      )
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('Subnet ID');
    expect(result.requests).toHaveLength(0);
  });

  it('sends the subnet, SSL certificate and security group it was given', async () => {
    const result = await runAgainst(
      {
        [`GET ${API}/appliance-type/`]: () => ok(PLANS),
        [`GET ${API}/vpc/12345/`]: () => ok(VPC),
        [`POST ${API}/appliances/load-balancers/`]: () =>
          ok({ appliance_id: 42, id: 'lb-42', resource_type: 'load_balancer' })
      },
      createArgs(
        '--frontend-protocol',
        'HTTPS',
        '--lb-type',
        'internal',
        '--vpc-id',
        '12345',
        '--subnet-id',
        '678',
        '--ssl-certificate-id',
        '55',
        '--security-group-id',
        '99'
      )
    );

    expect(result.exitCode).toBe(0);
    const create = result.requests.find((request) => request.method === 'POST');
    const body = JSON.parse(create?.body ?? '{}') as Record<string, unknown>;
    expect(body).toMatchObject({
      lb_port: '443',
      lb_type: 'internal',
      security_group_id: 99,
      ssl_certificate_id: 55,
      vpc_list: [
        {
          ipv4_cidr: '10.10.0.0/16',
          network_id: 12345,
          subnet_id: 678,
          vpc_name: 'prod-vpc'
        }
      ]
    });
  });
});

describe('lb vpc attach with a subnet', () => {
  it('sends the subnet and reports it', async () => {
    const result = await runAgainst(
      {
        [`GET ${API}/appliances/10/`]: () => ok(alb()),
        [`GET ${API}/vpc/12345/`]: () => ok(VPC),
        [`PUT ${API}/appliances/load-balancers/10/`]: () =>
          ok({}, 'Load balancer updated.')
      },
      [
        '--json',
        'lb',
        'vpc',
        'attach',
        '10',
        '--vpc-id',
        '12345',
        '--subnet-id',
        '678'
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      action: 'vpc-attach',
      lb_id: '10',
      message: 'Load balancer updated.'
    });
    const update = result.requests.find((request) => request.method === 'PUT');
    expect(JSON.parse(update?.body ?? '{}')).toMatchObject({
      lb_type: 'internal',
      vpc_list: [{ network_id: 12345, subnet_id: 678 }]
    });
  });
});

describe('lb backend group update checks the new name', () => {
  const routes = { [`GET ${API}/appliances/10/`]: () => ok(alb()) };

  it('rejects an empty name', async () => {
    const result = await runAgainst(routes, [
      'lb',
      'backend',
      'group',
      'update',
      '10',
      'web',
      '--backend-group-name',
      '  '
    ]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: --backend-group-name cannot be empty.\n'
    );
    expect(result.requests.every((request) => request.method === 'GET')).toBe(
      true
    );
  });

  it('refuses a name another group already uses', async () => {
    const result = await runAgainst(routes, [
      '--json',
      'lb',
      'backend',
      'group',
      'update',
      '10',
      'web',
      '--backend-group-name',
      'api'
    ]);

    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: {
        code: 'BACKEND_GROUP_EXISTS',
        message: 'Backend group "api" already exists on load balancer 10.'
      }
    });
    expect(result.requests.every((request) => request.method === 'GET')).toBe(
      true
    );
  });

  it('refuses to update a group that does not exist', async () => {
    const result = await runAgainst(routes, [
      'lb',
      'backend',
      'group',
      'update',
      '10',
      'missing',
      '--backend-group-name',
      'renamed'
    ]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: Backend group "missing" not found on load balancer 10.\n'
    );
  });

  it('says how to add a group before adding a server to it', async () => {
    const result = await runAgainst(routes, [
      'lb',
      'backend',
      'server',
      'add',
      '10',
      '--backend-group-name',
      'missing',
      '--backend-group-server',
      's2:10.0.0.2:8080'
    ]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: Backend group "missing" not found on load balancer 10.\n\nNext step: Use e2ectl myaccount lb backend group add 10 to create a new backend group.\n'
    );
    expect(result.requests.every((request) => request.method === 'GET')).toBe(
      true
    );
  });
});

describe('reserved-ip reserve --lb-id on an internal load balancer', () => {
  it('refuses, since only external load balancers have a public IP to keep', async () => {
    const result = await runAgainst(
      { [`GET ${API}/appliances/10/`]: () => ok(alb('internal')) },
      ['reserved-ip', 'reserve', '--lb-id', '10']
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: Reserved public IPs can only be attached to external load balancers.\n'
    );
    expect(result.requests.map((request) => request.method)).toEqual(['GET']);
  });
});
