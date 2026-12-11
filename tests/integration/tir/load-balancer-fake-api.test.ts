import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type RecordedHttpRequest,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

// Made-up load balancer 9001 in project 91011.
const LB = '/gpu/gateway/9001/';
const HOST = 'lb-9001-ab12cd.example-cloud.test';
const KEY =
  '-----BEGIN PRIVATE KEY-----\nMIIEfakekeyforthetest\n-----END PRIVATE KEY-----';

const GROUP = {
  algorithm: 'ROUND_ROBIN',
  backend_type: 'vm',
  health_check_config: {
    expected_statuses: [200],
    healthy_threshold: 2,
    interval_seconds: 10,
    path: '/',
    protocol: 'HTTP',
    timeout_seconds: 3,
    unhealthy_threshold: 3
  },
  id: 7001,
  name: 'default-pool',
  port: 8080,
  protocol: 'HTTP',
  request_timeout_seconds: 300,
  retry_attempts: 0,
  targets: [
    {
      id: 1,
      name: 'web-1',
      port: 8080,
      resource_ref: 'n-web-1-a1b2',
      weight: 1
    }
  ]
};

function lb(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    became_ready_at: '2026-12-08T09:36:00Z',
    created_by: { email: 'someone@example.com' },
    domain: HOST,
    frontend_protocols: ['HTTPS'],
    id: 9001,
    lb_type: 'L7',
    name: 'web',
    node_count: 2,
    plan: 'Web 50K',
    plan_type: 'hourly',
    public_ip: '203.0.113.10',
    rules: [],
    scheme: 'internet-facing',
    sku_item_price_id: 4102,
    status: 'Running',
    target_groups: [GROUP],
    ...overrides
  };
}

const PLANS = {
  GATEWAY: [
    {
      lb_capacity: { connections: 10000, requests: 50000 },
      name: 'Web 50K',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 4102,
          sku_type: 'hourly',
          unit_price: 2.5
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 4103,
          sku_type: 'committed',
          unit_price: 1500
        }
      ]
    }
  ]
};

function domainBody(status: string): Record<string, unknown> {
  return {
    certificate: null,
    cname_target: HOST,
    dns_verified: status !== 'pending_dns',
    domain: 'api.example.com',
    reason: status === 'failed' ? 'DNS problem: NXDOMAIN' : '',
    status
  };
}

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
  run(args: string[]): ReturnType<typeof runBuiltCli>;
  server: TestHttpServer;
  stop(): Promise<void>;
}

async function start(
  routes: Record<string, HttpRouteHandler>
): Promise<Fixture> {
  const server = await startTestHttpServer({
    'GET /gpu/gpu_service/sku/': () => ok(PLANS),
    [`GET ${LB}`]: () => ok(lb()),
    ...routes
  });
  const home: TempHome = await createTempHome();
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
    run: (args) =>
      runBuiltCli(['--json', 'tir', 'load-balancer', ...args], {
        env: {
          E2ECTL_TEST_TIR_POLL_INTERVAL_MS: '1000',
          HOME: home.path,
          [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
        }
      }),
    server,
    stop: async () => {
      await server.close();
      await home.cleanup();
    }
  };
}

function writes(server: TestHttpServer): RecordedHttpRequest[] {
  return server.requests.filter((request) => request.method !== 'GET');
}

function json(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

// The --json error; progress lines may come before it on stderr.
function errorOf(text: string): Record<string, unknown> {
  return (
    JSON.parse(text.slice(text.indexOf('{\n  "error"'))) as {
      error: Record<string, unknown>;
    }
  ).error;
}

describe('tir load-balancer against a fake TIR API', () => {
  it('creates and waits, then lists with local filters', async () => {
    let reads = 0;
    const fixture = await start({
      'GET /gpu/gateway/': () =>
        ok([lb(), lb({ id: 9002, name: 'api', status: 'Failed' })]),
      [`GET ${LB}`]: () => {
        reads += 1;
        return ok(
          reads === 1
            ? lb({
                became_ready_at: null,
                stage_percent: 40,
                status: 'Initializing'
              })
            : lb()
        );
      },
      'POST /gpu/gateway/': () => ok({ id: 9001, name: 'web' }, 201)
    });
    try {
      const created = await fixture.run([
        'create',
        '--name',
        'web',
        '--plan-id',
        '4102',
        '--wait'
      ]);
      expect(created.exitCode).toBe(0);
      const result = json(created.stdout);
      expect(result).toMatchObject({
        action: 'create',
        cancelled: false,
        instances: 2,
        items: [{ id: 9001, status: 'running' }],
        waited: true
      });
      expect(result).not.toHaveProperty('billing');
      expect(created.stdout).not.toContain('someone@example.com');
      expect(created.stderr).toContain('Load balancer 9001: initializing 40%');
      expect(JSON.parse(writes(fixture.server)[0]?.body ?? '{}')).toMatchObject(
        {
          lb_type: 'L7',
          sku_item_price_id: 4102
        }
      );

      const listed = await fixture.run(['list', '--status', 'failed']);
      expect(json(listed.stdout)).toMatchObject({ items: [{ id: 9002 }] });
      expect(
        fixture.server.requests.find(
          (request) => request.pathname === '/gpu/gateway/'
        )?.query
      ).not.toHaveProperty('status');
    } finally {
      await fixture.stop();
    }
  });

  it('needs --force for a committed create and then sends the term choice', async () => {
    const fixture = await start({
      'POST /gpu/gateway/': () => ok({ id: 9001, name: 'web' }, 201)
    });
    const args = [
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '4103'
    ];
    try {
      const refused = await fixture.run(args);
      expect(refused.exitCode).toBe(2);
      expect(errorOf(refused.stderr).code).toBe('CONFIRMATION_REQUIRED');
      expect(writes(fixture.server)).toHaveLength(0);

      const forced = await fixture.run([...args, '--force']);
      expect(forced.exitCode).toBe(0);
      expect(json(forced.stdout)).toMatchObject({
        billing: { committed_plan_id: 4103, upfront_amount: 3000 }
      });
      expect(JSON.parse(writes(fixture.server)[0]?.body ?? '{}')).toMatchObject(
        {
          committed_instance_policy: 'auto_renew',
          next_sku_item_price_id: 4103,
          sku_item_price_id: 4103
        }
      );
    } finally {
      await fixture.stop();
    }
  });

  it('fails a create whose first launch fails, and one that never starts', async () => {
    const failing = await start({
      [`GET ${LB}`]: () =>
        ok(lb({ failure_reason: 'No capacity', status: 'Failed' })),
      'POST /gpu/gateway/': () => ok({ id: 9001 }, 201)
    });
    try {
      const result = await failing.run([
        'create',
        '--name',
        'web',
        '--plan-id',
        '4102',
        '--wait'
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      expect(errorOf(result.stderr)).toMatchObject({
        code: 'TIR_LOAD_BALANCER_FAILED',
        done_ids: [9001]
      });
    } finally {
      await failing.stop();
    }

    const stuck = await start({
      [`GET ${LB}`]: () =>
        ok(lb({ became_ready_at: null, status: 'Initializing' })),
      'POST /gpu/gateway/': () => ok({ id: 9001 }, 201)
    });
    try {
      const result = await stuck.run([
        'create',
        '--name',
        'web',
        '--plan-id',
        '4102',
        '--wait',
        '--wait-timeout',
        '2s'
      ]);
      expect(result.exitCode).toBe(1);
      expect(errorOf(result.stderr)).toMatchObject({
        code: 'TIR_WAIT_TIMEOUT',
        done_ids: [9001],
        message: expect.stringContaining('It is not billed yet') as unknown
      });
    } finally {
      await stuck.stop();
    }
  });

  it('deletes and waits for the 404, and reports a delete already running', async () => {
    let gone = false;
    let reads = 0;
    const fixture = await start({
      [`DELETE ${LB}`]: () => {
        if (gone) {
          return failed(
            400,
            'Failed to delete load balancer. Please try again later.'
          );
        }
        gone = true;
        return ok({ deleted: true });
      },
      [`GET ${LB}`]: () => {
        reads += 1;
        return gone && reads > 2 ? failed(404, 'Gateway not found') : ok(lb());
      }
    });
    try {
      const deleted = await fixture.run([
        'delete',
        '9001',
        '--force',
        '--wait'
      ]);
      expect(deleted.exitCode).toBe(0);
      expect(json(deleted.stdout)).toEqual({
        action: 'delete',
        cancelled: false,
        load_balancer_id: 9001,
        waited: true
      });

      const again = await start({
        [`DELETE ${LB}`]: () =>
          failed(400, 'Failed to delete load balancer. Please try again later.')
      });
      try {
        const result = await again.run(['delete', '9001', '--force']);
        expect(result.exitCode).toBe(1);
        expect(errorOf(result.stderr)).toMatchObject({
          code: 'TIR_WRITE_UNCERTAIN',
          message: 'Load balancer 9001 may already be deleting.'
        });
      } finally {
        await again.stop();
      }
    } finally {
      await fixture.stop();
    }
  });

  it('times out a delete wait saying it still bills', async () => {
    const fixture = await start({
      [`DELETE ${LB}`]: () => ok({ deleted: true })
    });
    try {
      const result = await fixture.run([
        'delete',
        '9001',
        '--force',
        '--wait',
        '--wait-timeout',
        '2s'
      ]);
      expect(result.exitCode).toBe(1);
      expect(errorOf(result.stderr)).toMatchObject({
        code: 'TIR_WAIT_TIMEOUT',
        done_ids: [9001],
        message: expect.stringContaining('keeps billing') as unknown
      });
    } finally {
      await fixture.stop();
    }
  });

  it('writes backend groups and rules with the shapes the API stores', async () => {
    const fixture = await start({
      [`GET ${LB}`]: () =>
        ok(
          lb({
            rules: [
              {
                groups: [{ target_group_id: 7001, weight: 100 }],
                id: 8001,
                name: 'all'
              }
            ],
            target_groups: [GROUP, { ...GROUP, id: 7004, protocol: 'GRPC' }]
          })
        ),
      [`GET ${LB}target-groups/7001/`]: () => ok(GROUP),
      [`GET ${LB}rules/8001/`]: () =>
        ok({
          id: 8001,
          route_name: 'all',
          rules: { groups: [{ target_group_id: 7001, weight: 100 }], match: {} }
        }),
      'GET /gpu/notebooks/501/': () =>
        ok({
          id: 501,
          kind: 'vm',
          name: 'web-1',
          slug_name: 'n-web-1-a1b2',
          status: 'Ready'
        }),
      'GET /gpu/notebooks/': () => ok([]),
      [`POST ${LB}target-groups/`]: (request) =>
        ok(
          { ...GROUP, ...(JSON.parse(request.body) as object), id: 7002 },
          201
        ),
      [`PUT ${LB}target-groups/7001/`]: (request) =>
        ok({ ...GROUP, ...(JSON.parse(request.body) as object) }),
      [`POST ${LB}rules/`]: (request) =>
        ok(
          {
            ...(JSON.parse(request.body) as object),
            id: 8002,
            status: 'Active'
          },
          201
        ),
      [`PUT ${LB}rules/8001/`]: () =>
        failed(400, {
          non_field_errors: [
            'All target groups in one rule must use the same protocol (HTTP, HTTPS or gRPC).'
          ]
        })
    });
    try {
      const created = await fixture.run([
        'backend-group',
        'create',
        '9001',
        '--name',
        'pool',
        '--vm-id',
        '501:9090'
      ]);
      expect(created.exitCode).toBe(0);
      expect(JSON.parse(writes(fixture.server)[0]?.body ?? '{}')).toMatchObject(
        {
          backend_type: 'vm',
          targets: [
            {
              name: 'web-1',
              port: 9090,
              resource_ref: 'n-web-1-a1b2',
              weight: 1
            }
          ]
        }
      );

      const updated = await fixture.run([
        'backend-group',
        'update',
        '9001',
        '7001',
        '--port',
        '8081'
      ]);
      expect(updated.exitCode).toBe(0);
      expect(JSON.parse(writes(fixture.server)[1]?.body ?? '{}')).toEqual({
        port: 8081,
        targets: [
          {
            id: 1,
            name: 'web-1',
            port: 8081,
            resource_ref: 'n-web-1-a1b2',
            weight: 1
          }
        ]
      });

      const inUse = await fixture.run([
        'backend-group',
        'delete',
        '9001',
        '7001'
      ]);
      expect(inUse.exitCode).toBe(1);
      expect(errorOf(inUse.stderr).code).toBe('TIR_LOAD_BALANCER_IN_USE');

      const rule = await fixture.run([
        'rule',
        'create',
        '9001',
        '--name',
        'api',
        '--path',
        '/api',
        '--priority',
        '2',
        '--forward',
        '7001'
      ]);
      expect(rule.exitCode).toBe(0);
      expect(JSON.parse(writes(fixture.server)[2]?.body ?? '{}')).toEqual({
        route_name: 'api',
        rules: {
          groups: [{ target_group_id: 7001, weight: 100 }],
          match: { path: { type: 'prefix', value: '/api' } },
          priority: 2
        }
      });

      const mixed = await fixture.run([
        'rule',
        'update',
        '9001',
        '8001',
        '--forward',
        '7001:5'
      ]);
      expect(mixed.exitCode).toBe(1);
      expect(errorOf(mixed.stderr).code).toBe('TIR_LOAD_BALANCER_PROTOCOL_MIX');
      expect(mixed.stderr).not.toMatch(/target group/i);
      expect(writes(fixture.server).map((request) => request.method)).toEqual([
        'POST',
        'PUT',
        'POST',
        'PUT'
      ]);
    } finally {
      await fixture.stop();
    }
  });

  it('attaches a free certificate in Chennai and waits for it', async () => {
    const reads = ['pending_dns', 'issuing', 'active'];
    const fixture = await start({
      [`GET ${LB}custom-domain/`]: () =>
        ok(domainBody(reads.shift() ?? 'active')),
      [`POST ${LB}custom-domain/`]: () => ok(domainBody('pending_dns'))
    });
    try {
      const attached = await fixture.run([
        'domain',
        'attach',
        '9001',
        '--domain',
        'api.example.com',
        '--location',
        'Chennai',
        '--force'
      ]);
      expect(attached.exitCode).toBe(0);
      expect(json(attached.stdout)).toMatchObject({
        item: { status: 'pending_dns' },
        warnings: [
          expect.stringContaining(
            `CNAME from api.example.com to ${HOST}`
          ) as unknown
        ]
      });
      reads.splice(0, reads.length, 'pending_dns', 'issuing', 'active');

      const waited = await fixture.run(['domain', 'get', '9001', '--wait']);
      expect(waited.exitCode).toBe(0);
      expect(json(waited.stdout)).toMatchObject({
        item: { status: 'active' },
        waited: true
      });

      const delhi = await fixture.run([
        'domain',
        'attach',
        '9001',
        '--domain',
        'api.example.com',
        '--cert-mode',
        'acme'
      ]);
      expect(delhi.exitCode).toBe(2);
      expect(
        writes(fixture.server).filter((request) => request.method === 'POST')
      ).toHaveLength(1);
    } finally {
      await fixture.stop();
    }
  });

  it('fails a domain wait that ends failed, and reports a push failure as uncertain', async () => {
    const fixture = await start({
      [`GET ${LB}custom-domain/`]: () => ok(domainBody('failed')),
      'GET /gpu/gateway/certificates/': () =>
        ok([
          { domains: ['api.example.com'], id: 41, is_expired: false, name: 'c' }
        ]),
      [`POST ${LB}custom-domain/`]: () =>
        failed(
          400,
          'Failed to apply the custom domain to the load balancer. Please try again.'
        )
    });
    try {
      const failedWait = await fixture.run(['domain', 'get', '9001', '--wait']);
      expect(failedWait.exitCode).toBe(1);
      expect(errorOf(failedWait.stderr).code).toBe(
        'TIR_LOAD_BALANCER_DOMAIN_FAILED'
      );

      const pushed = await fixture.run([
        'domain',
        'attach',
        '9001',
        '--domain',
        'api.example.com',
        '--certificate-id',
        '41',
        '--force'
      ]);
      expect(pushed.exitCode).toBe(1);
      expect(errorOf(pushed.stderr)).toMatchObject({
        code: 'TIR_WRITE_UNCERTAIN',
        done_ids: [9001]
      });
    } finally {
      await fixture.stop();
    }
  });

  it('uploads a certificate without a source and never prints the key', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'lb-cert-'));
    const chain = path.join(dir, 'chain.pem');
    const key = path.join(dir, 'key.pem');
    await writeFile(
      chain,
      '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----\n'
    );
    await writeFile(key, `${KEY}\n`);
    const fixture = await start({
      'POST /gpu/gateway/certificates/': () =>
        ok(
          {
            cert_chain:
              '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----',
            domains: ['api.example.com'],
            id: 42,
            name: 'c',
            source: 'UPLOADED'
          },
          201
        )
    });
    try {
      const result = await fixture.run([
        'certificate',
        'create',
        '--name',
        'c',
        '--cert-file',
        chain,
        '--private-key-file',
        key
      ]);
      expect(result.exitCode).toBe(0);
      const body = JSON.parse(
        writes(fixture.server)[0]?.body ?? '{}'
      ) as Record<string, unknown>;
      expect(body).toEqual({
        cert_chain:
          '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----',
        name: 'c',
        private_key: KEY
      });
      expect(`${result.stdout}${result.stderr}`).not.toContain('PRIVATE KEY');
      expect(result.stdout).not.toContain('BEGIN CERTIFICATE');
    } finally {
      await fixture.stop();
    }
  });

  it('attaches more than five security groups in two calls and reports what landed', async () => {
    let posts = 0;
    const fixture = await start({
      [`GET ${LB}security-groups/`]: () =>
        ok(
          posts < 2
            ? []
            : [1, 2, 3, 4, 5].map((id) => ({ id, name: `sg-${id}`, rules: [] }))
        ),
      'GET /gpu/security_groups/1/': () =>
        ok({
          id: 1,
          name: 'sg-1',
          rules: [{ ports: [443], rule_type: 'inbound' }]
        }),
      'GET /gpu/security_groups/2/': () =>
        ok({ id: 2, name: 'sg-2', rules: [] }),
      'GET /gpu/security_groups/3/': () =>
        ok({ id: 3, name: 'sg-3', rules: [] }),
      'GET /gpu/security_groups/4/': () =>
        ok({ id: 4, name: 'sg-4', rules: [] }),
      'GET /gpu/security_groups/5/': () =>
        ok({ id: 5, name: 'sg-5', rules: [] }),
      'GET /gpu/security_groups/6/': () =>
        ok({ id: 6, name: 'sg-6', rules: [] }),
      'GET /gpu/security_groups/7/': () =>
        ok({ id: 7, name: 'sg-7', rules: [] }),
      [`POST ${LB}security-groups/`]: () => {
        posts += 1;
        return posts === 1
          ? ok('Security group addition successful')
          : failed(400, 'Security group addition failed');
      }
    });
    try {
      const result = await fixture.run([
        'security-group',
        'attach',
        '9001',
        '--security-group-id',
        '1,2,3,4,5,6,7'
      ]);
      expect(result.exitCode).toBe(1);
      expect(errorOf(result.stderr)).toMatchObject({
        code: 'TIR_LOAD_BALANCER_SECURITY_GROUP_FAILED',
        done_ids: [1, 2, 3, 4, 5]
      });
      const bodies = writes(fixture.server).map(
        (request) => JSON.parse(request.body) as unknown
      );
      expect(bodies).toEqual([
        { security_groups_ids: [1, 2, 3, 4, 5] },
        { security_groups_ids: [6, 7] }
      ]);
    } finally {
      await fixture.stop();
    }
  });

  it('reads metrics and logs, and makes a monitoring outage exit 5', async () => {
    const fixture = await start({
      [`GET ${LB}metrics_summary/`]: () =>
        ok({
          request_count: {
            current_value: '3.25',
            metric_name: 'Requests / sec',
            unit: 'req/s'
          }
        }),
      [`GET ${LB}metrics/error_rate/`]: () =>
        failed(
          412,
          'Monitoring data not available at this moment!',
          'Precondition Failed'
        ),
      [`GET ${LB}logs/`]: () => ({
        body: {
          logs: [
            { container_name: 'proxy', logs: ['GET / 200'], pod_name: 'lb-0' }
          ]
        },
        status: 200
      })
    });
    try {
      const metrics = await fixture.run(['metric', 'list', '9001']);
      expect(json(metrics.stdout)).toMatchObject({
        interval: '1h',
        items: [{ key: 'request_count', value: 3.25 }]
      });

      const outage = await fixture.run([
        'metric',
        'get',
        '9001',
        '--metric',
        'error_rate'
      ]);
      expect(outage.exitCode).toBe(5);
      expect(errorOf(outage.stderr).code).toBe('API_REQUEST_FAILED');

      const logs = await fixture.run(['log', 'list', '9001', '--lines', '50']);
      expect(logs.exitCode).toBe(0);
      expect(json(logs.stdout)).toEqual({
        action: 'log-list',
        items: [{ container: 'proxy', lines: ['GET / 200'], pod: 'lb-0' }],
        load_balancer_id: 9001
      });
      const query = fixture.server.requests.find(
        (request) => request.pathname === `${LB}logs/`
      )?.query;
      expect(query).toMatchObject({ last_n_lines: '50' });
      expect(query).not.toHaveProperty('last_n_seconds');
    } finally {
      await fixture.stop();
    }
  });

  it('reports no logs instead of a bare upstream Success', async () => {
    const fixture = await start({
      // The cluster acks an empty read with a status envelope carrying no logs.
      [`GET ${LB}logs/`]: () => ({
        body: { code: 200, status: 'Success' },
        status: 200
      })
    });
    try {
      const logs = await fixture.run(['log', 'list', '9001', '--lines', '20']);
      expect(logs.exitCode).toBe(0);
      expect(json(logs.stdout)).toEqual({
        action: 'log-list',
        items: [],
        load_balancer_id: 9001
      });
      expect(logs.stdout).not.toContain('Success');
    } finally {
      await fixture.stop();
    }
  });

  it('reads the balancer before any alert route and maps the not-ready refusal', async () => {
    const fixture = await start({
      'GET /gpu/gateway/9009/': () => failed(404, 'Gateway not found'),
      [`GET ${LB}alerts/`]: () =>
        ok([
          {
            alert: { id: 301, metric_type: 'Error rate', name: '5xx above 5%' },
            id: 3301
          }
        ]),
      [`POST ${LB}alerts/`]: () =>
        failed(
          412,
          'Load balancer is not ready. Alerts can be attached once it is running.',
          'Precondition Failed'
        ),
      [`DELETE ${LB}alerts/3301/`]: () => ok({})
    });
    try {
      const foreign = await fixture.run(['alert', 'list', '9009']);
      expect(foreign.exitCode).toBe(1);
      expect(errorOf(foreign.stderr).code).toBe('TIR_NOT_FOUND');
      expect(
        fixture.server.requests.some((request) =>
          request.pathname.includes('/9009/alerts/')
        )
      ).toBe(false);

      const listed = await fixture.run(['alert', 'list', '9001']);
      expect(json(listed.stdout)).toMatchObject({
        items: [{ alert_id: 301, attachment_id: 3301 }]
      });

      const attach = await fixture.run([
        'alert',
        'attach',
        '9001',
        '--alert-id',
        '302'
      ]);
      expect(attach.exitCode).toBe(1);
      expect(errorOf(attach.stderr).code).toBe('TIR_NOT_RUNNING');

      const detach = await fixture.run([
        'alert',
        'detach',
        '9001',
        '--alert-id',
        '301',
        '--force'
      ]);
      expect(detach.exitCode).toBe(0);
      expect(json(detach.stdout)).toMatchObject({ done_ids: [301] });
    } finally {
      await fixture.stop();
    }
  });

  it('keeps the project in a role refusal', async () => {
    const fixture = await start({
      'GET /gpu/gateway/': () =>
        failed(
          403,
          "You don't have permission to access this service. Contact your admin.",
          'Forbidden'
        )
    });
    try {
      const result = await fixture.run(['list']);
      expect(result.exitCode).toBe(1);
      expect(errorOf(result.stderr)).toMatchObject({
        code: 'TIR_FORBIDDEN',
        message: expect.stringContaining('project 91011 (Delhi)') as unknown
      });
    } finally {
      await fixture.stop();
    }
  });
});
