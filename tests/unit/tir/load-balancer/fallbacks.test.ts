// Sparse API replies, rarer refusals and the paths they take.
import { AppError } from '../../../../src/core/errors.js';
import {
  explainError,
  withDoneIds
} from '../../../../src/tir/load-balancer/errors.js';
import { toLoadBalancerItem } from '../../../../src/tir/load-balancer/mappers.js';
import { toSeriesPoints } from '../../../../src/tir/load-balancer/observe.js';
import {
  algorithm,
  buildMatch,
  groupProtocol,
  parseForwards,
  requiredText
} from '../../../../src/tir/load-balancer/settings.js';
import { group as autoscaleGroup } from '../autoscale-group/harness.js';
import {
  CERTIFICATE,
  PLANS,
  SECURITY_GROUP,
  apiError,
  backendGroup,
  bodyOf,
  createHarness,
  domain,
  failureOf,
  lb,
  rule
} from './harness.js';

const WEB_50K = PLANS.GATEWAY[0]!;

// The reply with the given fields left out, as the API sometimes sends it.
function omit<T extends object>(value: T, ...keys: (keyof T)[]): T {
  const copy = { ...value } as Record<PropertyKey, unknown>;
  for (const key of keys) {
    delete copy[key];
  }
  return copy as T;
}

describe('tir load-balancer list and get on sparse replies', () => {
  it('sorts rows without a created time first and keeps ties in order', async () => {
    const harness = await createHarness({
      client: {
        listLoadBalancers: vi.fn(() =>
          Promise.resolve([
            lb({ created_at: '2026-12-03T00:00:00Z', id: 1 }),
            lb({ created_at: null, id: 2 }),
            lb({ created_at: null, id: 3 }),
            lb({ created_at: '2026-12-01T00:00:00Z', id: 4 })
          ])
        )
      }
    });

    const result = (await harness.run(['list', '--sort', 'created-at'])) as {
      items: { id: number }[];
    };

    expect(result.items.map((item) => item.id)).toEqual([2, 3, 4, 1]);
  });

  it('reads a balancer with no groups, rules, plan type or state', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(
            omit(
              lb({ configuration_state: null }),
              'plan_type',
              'rules',
              'target_groups'
            )
          )
        )
      }
    });

    const result = (await harness.run(['get', '9001'])) as {
      item: Record<string, unknown>;
    };

    expect(result.item).toMatchObject({
      backend_group_count: 0,
      backend_groups: [],
      billing: { billing_type: null },
      configuration_state: null,
      rule_count: 0,
      rules: []
    });
  });

  it('reads groups with missing fields and resolves pools that have a name', async () => {
    const harness = await createHarness({
      autoscale: {
        listGroups: vi.fn(() =>
          Promise.resolve([
            autoscaleGroup({ id: 21, vmpool_name: null }),
            autoscaleGroup({ id: 22, vmpool_name: 'ag-web-7f3a' })
          ])
        )
      },
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(
            lb({
              target_groups: [
                backendGroup({
                  algorithm: null,
                  backend_type: undefined,
                  protocol: null,
                  targets: undefined
                }),
                backendGroup({
                  algorithm: 'WEIGHTED',
                  health_check_config: { interval_seconds: 5, protocol: null },
                  id: 7002,
                  targets: [
                    {
                      id: 3,
                      ip_address: '10.0.0.5',
                      name: '',
                      port: 80,
                      resource_ref: '',
                      weight: 1
                    }
                  ]
                }),
                backendGroup({
                  backend_type: 'autoscale',
                  id: 7003,
                  targets: [
                    {
                      id: 4,
                      ip_address: null,
                      name: 'pool',
                      port: 80,
                      resource_ref: 'ag-web-7f3a',
                      weight: 1
                    }
                  ]
                })
              ]
            })
          )
        )
      }
    });

    const result = (await harness.run(['get', '9001'])) as {
      item: { backend_groups: Record<string, unknown>[] };
    };
    const [bare, weighted, pool] = result.item.backend_groups;

    expect(bare).toMatchObject({
      algorithm: null,
      backend_type: null,
      protocol: null,
      targets: []
    });
    expect(weighted).toMatchObject({
      algorithm: 'weighted',
      health_check: { protocol: null },
      targets: [{ name: null, resource_ref: null, vm_id: null }]
    });
    expect(pool).toMatchObject({
      targets: [{ autoscale_group_id: 22, resource_ref: 'ag-web-7f3a' }]
    });
  });

  it('maps a detail without target references to null ids', () => {
    const item = toLoadBalancerItem(lb(), { detail: true });
    expect(item.backend_groups?.[0]?.targets[0]).toMatchObject({
      resource_ref: 'n-web-1-a1b2',
      vm_id: null
    });
  });

  it('reads rules whose body is missing or empty', async () => {
    const harness = await createHarness({
      client: {
        listRules: vi.fn(() =>
          Promise.resolve([
            rule({ rules: undefined }),
            rule({ id: 8002, rules: {} })
          ])
        )
      }
    });

    const result = (await harness.run(['rule', 'list', '9001'])) as {
      items: { groups: unknown[] }[];
    };

    expect(result.items.map((item) => item.groups)).toEqual([[], []]);
  });

  it('reads an alert attachment whose alert is gone', async () => {
    const harness = await createHarness({
      client: {
        listAlerts: vi.fn(() => Promise.resolve([{ alert: null, id: 3301 }]))
      }
    });

    const result = (await harness.run(['alert', 'list', '9001'])) as {
      items: Record<string, unknown>[];
    };

    expect(result.items[0]).toEqual({
      alert_id: null,
      attachment_id: 3301,
      metric: null,
      name: null,
      operator: null,
      severity: null,
      threshold: null,
      unit: null
    });
  });

  it('prints attached security groups and autoscale backends', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            backendGroup({
              backend_type: 'autoscale',
              targets: [
                {
                  id: 1,
                  ip_address: null,
                  name: 'pool',
                  port: 80,
                  resource_ref: 'ag-web-7f3a',
                  weight: 1
                }
              ]
            })
          )
        ),
        listSecurityGroups: vi.fn(() => Promise.resolve([SECURITY_GROUP]))
      }
    });

    const groups = (await harness.run(['security-group', 'list', '9001'], {
      json: false
    })) as string;
    expect(groups).toContain('web-in');
    expect(groups).toContain('443');

    const backend = (await harness.run(
      ['backend-group', 'get', '9001', '7001'],
      { json: false }
    )) as string;
    expect(backend).toContain('Autoscale group');
    expect(backend).toContain('21 (ag-web-7f3a)');
  });

  it('shows help for the bare group command', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      const harness = await createHarness();
      await harness.run([], { json: false });
      expect(write).toHaveBeenCalledWith(expect.stringContaining('Usage'));
    } finally {
      write.mockRestore();
    }
  });
});

describe('tir load-balancer create and upgrade edge cases', () => {
  it('asks about a committed price that has no amount or term', async () => {
    const harness = await createHarness({
      confirm: false,
      interactive: true,
      plans: {
        GATEWAY: [
          {
            ...WEB_50K,
            plans: [
              WEB_50K.plans[0],
              {
                currency: 'INR',
                sku_item_price_id: 4103,
                sku_type: 'committed'
              }
            ]
          }
        ],
        is_free: false
      }
    });

    expect(
      await harness.run(
        [
          'create',
          '--name',
          'web',
          '--plan-id',
          '4102',
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '4103'
        ],
        { json: false }
      )
    ).toMatch(/cancelled/i);
    expect(harness.confirm).toHaveBeenCalledWith(
      'This charges the committed price of plan Web 50K for its term for 2 instance(s) when the load balancer first starts serving, and is not refunded. Continue?'
    );
    expect(harness.client.createLoadBalancer).not.toHaveBeenCalled();
  });

  it('sends a repeated protocol once', async () => {
    const harness = await createHarness();
    await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--protocol',
      'https',
      '--protocol',
      'HTTPS'
    ]);
    expect(bodyOf(harness.client.createLoadBalancer)).toMatchObject({
      frontend_protocols: ['HTTPS']
    });
  });

  it('warns about port 443 for groups whose rules are sparse', async () => {
    for (const securityGroup of [
      { ...SECURITY_GROUP, rules: undefined },
      {
        ...SECURITY_GROUP,
        rules: [
          { ports: [443], protocol_type: 'CustomTCP' },
          { protocol_type: 'CustomTCP', rule_type: 'inbound' }
        ]
      }
    ]) {
      const harness = await createHarness({
        client: {
          listSecurityGroups: vi.fn(() => Promise.resolve([securityGroup]))
        },
        securityGroup
      });
      const result = await harness.run([
        'create',
        '--name',
        'web',
        '--plan-id',
        '4102',
        '--security-group-id',
        '12'
      ]);
      expect(result).toMatchObject({
        warnings: [
          'Security group 12 has no inbound rule for port 443; the load balancer may stop receiving public traffic on that port.'
        ]
      });
    }
  });

  it('passes a failed security group read through unchanged', async () => {
    const harness = await createHarness();
    const failure = apiError(500, 'Internal error');
    harness.securityGroups.getSecurityGroup.mockRejectedValueOnce(failure);

    const error = await failureOf(
      harness.run([
        'create',
        '--name',
        'web',
        '--plan-id',
        '4102',
        '--security-group-id',
        '12'
      ])
    );

    expect(error).toBe(failure);
    expect(harness.client.createLoadBalancer).not.toHaveBeenCalled();
  });

  it('prints the stage without a percent while waiting', async () => {
    const reads = [
      lb({ stage_message: '', stage_percent: null, status: 'Initializing' }),
      lb()
    ];
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() => Promise.resolve(reads.shift() ?? lb()))
      }
    });

    await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--wait'
    ]);

    expect(harness.stderr.buffer).toContain(
      'Load balancer 9001: initializing\n'
    );
  });

  describe('poll interval', () => {
    afterEach(() => {
      delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
    });

    it('waits with the default or the test interval', async () => {
      for (const value of [undefined, '5']) {
        if (value !== undefined) {
          process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = value;
        }
        const harness = await createHarness({ defaultPollInterval: true });
        expect(
          await harness.run([
            'create',
            '--name',
            'web',
            '--plan-id',
            '4102',
            '--wait'
          ])
        ).toMatchObject({ waited: true });
      }
    });
  });

  it('names a committed term without an end date', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ committed_info: null, plan_type: 'committed' }))
        )
      }
    });
    const error = await failureOf(
      harness.run(['upgrade', '9001', '--plan-id', '4105'])
    );
    expect(error.code).toBe('TIR_LOAD_BALANCER_COMMITTED');
    expect(error.message).toBe(
      'The plan of load balancer 9001 is fixed until the end of its term.'
    );
  });

  it('counts one instance when the reply leaves the count out', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(omit(lb(), 'node_count', 'plan_type'))
        )
      },
      confirm: false,
      interactive: true
    });

    await harness.run(['upgrade', '9001', '--ha'], { json: false });

    expect(harness.confirm).toHaveBeenCalledWith(
      'Change load balancer 9001 to 2 instance(s) on Web 50K (50000 requests/sec)? It is billed at 2.5 INR per instance per hour from now; the time so far is billed at the old rate, and traffic moves as instances change. Continue?'
    );
  });

  it('names the plan when its hourly rate is unknown', async () => {
    const unpriced = await createHarness({
      confirm: false,
      interactive: true,
      plans: {
        GATEWAY: [
          {
            ...WEB_50K,
            plans: [{ ...WEB_50K.plans[0], unit_price: null }]
          }
        ],
        is_free: false
      }
    });
    await unpriced.run(['upgrade', '9001', '--no-ha'], { json: false });
    expect(unpriced.confirm).toHaveBeenCalledWith(
      expect.stringContaining(
        'on Web 50K (50000 requests/sec)? It is billed at the hourly rate of plan Web 50K per instance'
      )
    );

    const retired = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ plan: 'Web 20K', sku_item_price_id: 4999 }))
        )
      },
      confirm: false,
      interactive: true
    });
    await retired.run(['upgrade', '9001', '--no-ha'], { json: false });
    expect(retired.confirm).toHaveBeenCalledWith(
      expect.stringContaining(
        'to 1 instance(s) on Web 20K? It is billed at the hourly rate of plan Web 20K per instance'
      )
    );
  });
});

describe('tir load-balancer backend groups and rules on sparse replies', () => {
  it('updates a group whose stored fields are missing', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(
            backendGroup({
              algorithm: undefined,
              backend_type: undefined,
              port: undefined,
              protocol: undefined,
              targets: undefined
            })
          )
        )
      }
    });

    await harness.run([
      'backend-group',
      'update',
      '9001',
      '7001',
      '--algorithm',
      'least-connection',
      '--vm-id',
      '501'
    ]);

    expect(bodyOf(harness.client.updateGroup)).toEqual({
      algorithm: 'LEAST_CONNECTION',
      backend_type: 'vm',
      targets: [{ name: 'web-1', resource_ref: 'n-web-1-a1b2', weight: 1 }]
    });
  });

  it('refuses new members for a group of unknown kind', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(backendGroup({ backend_type: undefined }))
        )
      }
    });

    const error = await failureOf(
      harness.run(['backend-group', 'update', '9001', '7001', '--vm-id', '501'])
    );

    expect(error).toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message:
        'Backend group 7001 holds other backends; it cannot take VM ones.',
      suggestion: 'Pass --vm-id, or create another backend group.'
    });
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('dedupes health check codes on create', async () => {
    const harness = await createHarness();
    await harness.run([
      'backend-group',
      'create',
      '9001',
      '--name',
      'pool',
      '--vm-id',
      '501',
      '--health-check-status-codes',
      '200,204,200'
    ]);
    expect(bodyOf(harness.client.createGroup)).toMatchObject({
      health_check_config: { expected_statuses: [200, 204] }
    });
  });

  it('passes a failed endpoint read through unchanged', async () => {
    const harness = await createHarness();
    const failure = apiError(500, 'Internal error');
    harness.endpoint.getEndpoint.mockRejectedValueOnce(failure);

    const error = await failureOf(
      harness.run([
        'backend-group',
        'create',
        '9001',
        '--name',
        'llm',
        '--protocol',
        'grpc',
        '--endpoint-id',
        '61'
      ])
    );

    expect(error.httpStatus).toBe(500);
    expect(error.code).not.toBe('TIR_ENDPOINT_NOT_READY');
    expect(harness.client.createGroup).not.toHaveBeenCalled();
  });

  it('deletes a group when the balancer lists no rules or rule targets', async () => {
    for (const balancer of [
      omit(lb(), 'rules'),
      lb({ rules: [{ id: 8001, match: {}, name: 'catch-all' }] })
    ]) {
      const harness = await createHarness({
        client: {
          getLoadBalancer: vi.fn(() => Promise.resolve(balancer))
        }
      });
      await harness.run(['backend-group', 'delete', '9001', '7001', '--force']);
      expect(harness.client.deleteGroup).toHaveBeenCalledWith(9001, 7001);
    }
  });

  it('checks forwards against a balancer that lists no groups', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(omit(lb(), 'target_groups'))
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'rule',
        'create',
        '9001',
        '--name',
        'r',
        '--forward',
        '7001'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Backend group 7001 is not on load balancer 9001.'
    });
  });

  it('forwards to a group with no stored protocol, and once only', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(
            lb({ target_groups: [backendGroup({ protocol: undefined })] })
          )
        )
      }
    });

    await harness.run([
      'rule',
      'create',
      '9001',
      '--name',
      'r',
      '--forward',
      '7001'
    ]);
    expect(bodyOf(harness.client.createRule)).toMatchObject({
      route_name: 'r',
      rules: { groups: [{ target_group_id: 7001, weight: 100 }] }
    });

    const error = await failureOf(
      harness.run([
        'rule',
        'create',
        '9001',
        '--name',
        'r',
        '--forward',
        '7001',
        '--forward',
        '7001'
      ])
    );
    expect(error.message).toBe(
      'Backend group 7001 is forwarded to more than once.'
    );
  });

  it('rebuilds a rule with no stored body and adds a header condition', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(omit(lb(), 'target_groups'))
        ),
        getRule: vi.fn(() => Promise.resolve(rule({ rules: undefined })))
      }
    });

    await harness.run([
      'rule',
      'update',
      '9001',
      '8001',
      '--name',
      'api',
      '--header',
      'x-env=prod'
    ]);

    expect(bodyOf(harness.client.updateRule)).toEqual({
      route_name: 'api',
      rules: {
        groups: [],
        match: { headers: [{ name: 'x-env', type: 'Exact', value: 'prod' }] }
      }
    });
  });
});

describe('tir load-balancer domains, certificates and security groups', () => {
  it('notes a domain that disappears while waiting', async () => {
    const harness = await createHarness();
    harness.client.getDomain
      .mockResolvedValueOnce(domain({ status: 'pending_dns' }))
      .mockResolvedValue(null);

    await harness.run(['domain', 'get', '9001', '--wait']);

    expect(harness.stderr.buffer).toContain('removed');
  });

  it('refuses a certificate whose domains are not listed', async () => {
    const harness = await createHarness({
      client: {
        listCertificates: vi.fn(() =>
          Promise.resolve([{ ...CERTIFICATE, domains: undefined }])
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'domain',
        'attach',
        '9001',
        '--domain',
        'api.example.com',
        '--certificate-id',
        '41'
      ])
    );

    expect(error.message).toBe(
      'Certificate 41 does not cover api.example.com.'
    );
    expect(harness.client.setDomain).not.toHaveBeenCalled();
  });

  it('prints an attach whose reply carries no domain', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(omit(lb(), 'frontend_protocols'))
        ),
        setDomain: vi.fn(() => Promise.resolve({}))
      }
    });

    expect(
      await harness.run(
        [
          'domain',
          'attach',
          '9001',
          '--domain',
          'api.example.com',
          '--certificate-id',
          '41',
          '--force'
        ],
        { json: false }
      )
    ).toBe('Attached the domain to load balancer 9001.\nNo custom domain.\n');
  });

  it('deletes a certificate whose users are not listed', async () => {
    const harness = await createHarness({
      client: {
        listCertificates: vi.fn(() =>
          Promise.resolve([{ ...CERTIFICATE, in_use_by: undefined }])
        )
      }
    });

    await harness.run(['certificate', 'delete', '41', '--force']);

    expect(harness.client.deleteCertificate).toHaveBeenCalledWith(41);
  });

  it('warns about the listener ports a first security group leaves closed', async () => {
    const both = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(omit(lb(), 'frontend_protocols'))
        )
      }
    });
    const http = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ frontend_protocols: ['HTTP'] }))
        )
      }
    });

    for (const harness of [both, http]) {
      expect(
        await harness.run([
          'security-group',
          'attach',
          '9001',
          '--security-group-id',
          '12'
        ])
      ).toMatchObject({
        warnings: [
          'Security group 12 has no inbound rule for port 80; the load balancer may stop receiving public traffic on that port.'
        ]
      });
    }
  });
});

describe('tir load-balancer helpers', () => {
  it('refuses values Commander would normally catch', () => {
    expect(() => groupProtocol('tcp')).toThrow(
      '--protocol must be one of http, https, grpc.'
    );
    expect(() => algorithm('random')).toThrow(/^--algorithm must be one of/);
    expect(() => requiredText(undefined, '--name')).toThrow(
      '--name must be 1 to 255 characters.'
    );
    expect(() => buildMatch({ path: '/api', pathType: 'glob' }, {})).toThrow(
      /^--path-type must be one of/
    );
  });

  it('splits an even forward with the remainder on the first group', () => {
    expect(parseForwards(['1', '2', '3'])).toEqual([
      { target_group_id: 1, weight: 34 },
      { target_group_id: 2, weight: 33 },
      { target_group_id: 3, weight: 33 }
    ]);
  });

  it('leaves blank labels and odd values out of a metric series', () => {
    const points = toSeriesPoints(
      {
        time_series: [null as unknown as string, '12:00AM'],
        value_series: [5, Number.POSITIVE_INFINITY]
      },
      new Date('2026-12-08T18:31:00Z')
    );
    expect(points).toEqual([
      { label: null, time: null, value: 5 },
      { label: '12:00AM', time: '2026-12-08T18:30:00Z', value: null }
    ]);
  });

  it('words refusals that name no group, rule or domain', () => {
    const cases: [number, string, string][] = [
      [404, 'Rule not found', 'Rule  was not found on load balancer 9001.'],
      [
        400,
        'Target group was not found (or is not active) on this load balancer',
        'Backend group  is not on load balancer 9001.'
      ],
      [
        400,
        'Target group not found',
        'Backend group  was not found on load balancer 9001.'
      ],
      [
        400,
        'Target group is still referenced by a routing rule',
        'Backend group  is used by a rule. Update or delete that rule first.'
      ],
      [
        400,
        'api.example.com is already attached to another load balancer',
        'Another load balancer already serves this domain.'
      ]
    ];
    for (const [status, text, message] of cases) {
      expect(
        explainError(apiError(status, text), { id: 9001 }),
        text
      ).toMatchObject({ message });
    }
  });

  it('passes a non-CLI error through untouched', () => {
    const error = new Error('boom');
    expect(withDoneIds(error, [9001])).toBe(error);
    expect(withDoneIds(new AppError('x', { code: 'X' }), [9001])).toMatchObject(
      { doneIds: [9001] }
    );
  });
});
