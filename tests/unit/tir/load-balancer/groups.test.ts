import { group as autoscaleGroup } from '../autoscale-group/harness.js';
import {
  apiError,
  backendGroup,
  bodyOf,
  createHarness,
  failureOf,
  HEALTH,
  lb,
  rule,
  VM
} from './harness.js';

describe('tir load-balancer backend-group create', () => {
  it('resolves VMs to the name the load balancer addresses them by', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'backend-group',
      'create',
      '9001',
      '--name',
      'default-pool',
      '--port',
      '8080',
      '--vm-id',
      '501',
      '--vm-id',
      '501:9090:3'
    ]);

    expect(harness.notebook.getNotebook).toHaveBeenCalledWith(501);
    expect(bodyOf(harness.client.createGroup)).toEqual({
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
      name: 'default-pool',
      port: 8080,
      protocol: 'HTTP',
      request_timeout_seconds: 300,
      retry_attempts: 0,
      targets: [
        { name: 'web-1', resource_ref: 'n-web-1-a1b2', weight: 1 },
        { name: 'web-1', port: 9090, resource_ref: 'n-web-1-a1b2', weight: 3 }
      ]
    });
    expect(result).toMatchObject({
      action: 'backend-group-create',
      items: [
        {
          backend_type: 'vm',
          id: 7002,
          targets: [
            { resource_ref: 'n-web-1-a1b2', vm_id: 501 },
            { vm_id: 501 }
          ]
        }
      ],
      load_balancer_id: 9001,
      waited: false
    });
  });

  it('checks model endpoints and Auto Scaling Groups with their owners', async () => {
    const harness = await createHarness();

    await harness.run([
      'backend-group',
      'create',
      '9001',
      '--name',
      'llm',
      '--protocol',
      'grpc',
      '--endpoint-id',
      '61',
      '--algorithm',
      'least-connection'
    ]);
    expect(harness.endpoint.getEndpoint).toHaveBeenCalledWith(61);
    expect(bodyOf(harness.client.createGroup)).toMatchObject({
      algorithm: 'LEAST_CONNECTION',
      backend_type: 'inference',
      health_check_config: { protocol: 'GRPC' },
      protocol: 'GRPC',
      targets: [{ name: 'llama', resource_ref: '61', weight: 1 }]
    });
    expect(
      bodyOf(harness.client.createGroup).health_check_config
    ).not.toHaveProperty('path');

    const result = (await harness.run([
      'backend-group',
      'create',
      '9001',
      '--name',
      'pool',
      '--port',
      '80',
      '--autoscale-group-id',
      '21'
    ])) as { items: { targets: Record<string, unknown>[] }[] };
    expect(harness.autoscale.getGroup).toHaveBeenCalledWith(21);
    expect(bodyOf(harness.client.createGroup, 1)).toMatchObject({
      backend_type: 'autoscale',
      targets: [{ resource_ref: 'ag-web-7f3a', weight: 1 }]
    });
    expect(result.items[0]?.targets[0]).toMatchObject({
      autoscale_group_id: 21,
      resource_ref: 'ag-web-7f3a'
    });
  });

  it('refuses a backend that is not ready, before the write', async () => {
    const vmStopped = await createHarness({
      notebook: {
        getNotebook: vi.fn(() => Promise.resolve({ ...VM, status: 'Stopped' }))
      }
    });
    const vmError = await failureOf(
      vmStopped.run([
        'backend-group',
        'create',
        '9001',
        '--name',
        'p',
        '--vm-id',
        '501'
      ])
    );
    expect(vmError.exitCode).toBe(2);
    expect(vmError.message).toBe(
      'VM 501 is stopped; only a ready one can be a backend.'
    );
    expect(vmError.suggestion).toContain('e2ectl tir vm list');

    const endpointBusy = await createHarness({
      endpoint: {
        getEndpoint: vi.fn(() =>
          Promise.resolve({ id: 61, name: 'llama', status: 'Deploying' })
        )
      }
    });
    const endpointError = await failureOf(
      endpointBusy.run([
        'backend-group',
        'create',
        '9001',
        '--name',
        'p',
        '--endpoint-id',
        '61'
      ])
    );
    expect(endpointError.code).toBe('TIR_ENDPOINT_NOT_READY');
    expect(endpointError.exitCode).toBe(2);
    expect(endpointError.suggestion).toContain('e2ectl tir endpoint list');

    const poolStopped = await createHarness({
      autoscale: {
        getGroup: vi.fn(() =>
          Promise.resolve(autoscaleGroup({ id: 21, status: 'Stopped' }))
        )
      }
    });
    const poolError = await failureOf(
      poolStopped.run([
        'backend-group',
        'create',
        '9001',
        '--name',
        'p',
        '--autoscale-group-id',
        '21'
      ])
    );
    expect(poolError.exitCode).toBe(2);
    expect(poolError.suggestion).toContain('e2ectl tir autoscale-group list');

    for (const harness of [vmStopped, endpointBusy, poolStopped]) {
      expect(harness.client.createGroup).not.toHaveBeenCalled();
    }
  });

  it('refuses bad member and health flags before any call', async () => {
    const harness = await createHarness();
    const cases = [
      ['--name', 'p'],
      ['--name', 'p', '--vm-id', '501', '--endpoint-id', '61'],
      ['--name', 'p', '--vm-id', '501:8080', '--vm-id', '501:8080'],
      ['--name', 'p', '--port', '80', '--vm-id', '501', '--vm-id', '501:80'],
      ['--name', 'p', '--vm-id', '501:70000'],
      ['--name', 'p', '--vm-id', '501:80:x'],
      ['--name', 'p', '--vm-id', '501:80:1:2'],
      ['--name', 'p', '--vm-id', 'abc'],
      ['--name', 'p', '--vm-id', '501', '--port', '0'],
      ['--name', 'p', '--vm-id', '501', '--health-check-protocol', 'grpc'],
      [
        '--name',
        'p',
        '--vm-id',
        '501',
        '--health-check-protocol',
        'tcp',
        '--health-check-path',
        '/x'
      ],
      ['--name', 'p', '--vm-id', '501', '--health-check-path', 'x'],
      ['--name', 'p', '--vm-id', '501', '--health-check-status-codes', ','],
      ['--name', 'p', '--vm-id', '501', '--health-check-status-codes', '700'],
      ['--name', 'p', '--vm-id', '501', '--health-check-interval', '0'],
      ['--name', ' ', '--vm-id', '501']
    ];
    for (const args of cases) {
      const error = await failureOf(
        harness.run(['backend-group', 'create', '9001', ...args])
      );
      expect(error.exitCode, args.join(' ')).toBe(2);
    }
    expect(harness.client.createGroup).not.toHaveBeenCalled();
  });

  it('takes groups while the balancer starts but not after a failed first launch', async () => {
    const starting = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ became_ready_at: null, status: 'Initializing' }))
        )
      }
    });
    await starting.run([
      'backend-group',
      'create',
      '9001',
      '--name',
      'p',
      '--vm-id',
      '501'
    ]);
    expect(starting.client.createGroup).toHaveBeenCalled();

    const failed = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ became_ready_at: null, status: 'Failed' }))
        )
      }
    });
    expect(
      (
        await failureOf(
          failed.run([
            'backend-group',
            'create',
            '9001',
            '--name',
            'p',
            '--vm-id',
            '501'
          ])
        )
      ).code
    ).toBe('TIR_NOT_RUNNING');
  });

  it('maps a taken name without the internal word', async () => {
    const harness = await createHarness({
      client: {
        createGroup: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'TARGET_GROUP with the same name already exists in the Project.'
            )
          )
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'backend-group',
        'create',
        '9001',
        '--name',
        'p',
        '--vm-id',
        '501'
      ])
    );
    expect(error.code).toBe('TIR_LOAD_BALANCER_NAME_TAKEN');
    expect(error.message).toBe(
      'A backend group named p already exists on this load balancer.'
    );
  });
});

describe('tir load-balancer backend-group update', () => {
  it('keeps every health field it is not given', async () => {
    const harness = await createHarness();

    await harness.run([
      'backend-group',
      'update',
      '9001',
      '7001',
      '--health-check-interval',
      '5'
    ]);

    expect(bodyOf(harness.client.updateGroup)).toEqual({
      health_check_config: { ...HEALTH, interval_seconds: 5 }
    });
  });

  it('moves members that used the group port with it', async () => {
    const harness = await createHarness();

    await harness.run([
      'backend-group',
      'update',
      '9001',
      '7001',
      '--port',
      '8081'
    ]);

    expect(bodyOf(harness.client.updateGroup)).toEqual({
      port: 8081,
      targets: [
        {
          id: 1,
          name: 'web-1',
          port: 8081,
          resource_ref: 'n-web-1-a1b2',
          weight: 1
        },
        {
          id: 2,
          name: 'web-2',
          port: 9090,
          resource_ref: 'n-web-2-c3d4',
          weight: 1
        }
      ]
    });
  });

  it('replaces the members of the same kind and checks the probe for a new protocol', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'backend-group',
      'update',
      '9001',
      '7001',
      '--vm-id',
      '501',
      '--name',
      'pool-2',
      '--algorithm',
      'source-ip-hash',
      '--request-timeout',
      '60',
      '--retry-attempts',
      '2',
      '--protocol',
      'https'
    ]);

    expect(bodyOf(harness.client.updateGroup)).toEqual({
      algorithm: 'SOURCE_IP_HASH',
      backend_type: 'vm',
      name: 'pool-2',
      protocol: 'HTTPS',
      request_timeout_seconds: 60,
      retry_attempts: 2,
      targets: [{ name: 'web-1', resource_ref: 'n-web-1-a1b2', weight: 1 }]
    });
    expect(result).toMatchObject({
      action: 'backend-group-update',
      backend_group_id: 7001,
      changed: true
    });

    const grpc = await failureOf(
      harness.run([
        'backend-group',
        'update',
        '9001',
        '7001',
        '--protocol',
        'grpc'
      ])
    );
    expect(grpc.exitCode).toBe(2);
    expect(grpc.message).toContain('checked with tcp or grpc');
  });

  it('refuses a member given twice on the group port, before the write', async () => {
    const harness = await createHarness();
    const error = await failureOf(
      harness.run([
        'backend-group',
        'update',
        '9001',
        '7001',
        '--vm-id',
        '501',
        '--vm-id',
        '501:8080'
      ])
    );
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain('VM ID 501 is given more than once');
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('refuses another member kind and changes nothing when nothing differs', async () => {
    const harness = await createHarness();
    const error = await failureOf(
      harness.run([
        'backend-group',
        'update',
        '9001',
        '7001',
        '--endpoint-id',
        '61'
      ])
    );
    expect(error.exitCode).toBe(2);
    expect(error.suggestion).toContain('--vm-id');

    expect(
      await harness.run([
        'backend-group',
        'update',
        '9001',
        '7001',
        '--name',
        'default-pool',
        '--port',
        '8080',
        '--health-check-path',
        '/healthz'
      ])
    ).toMatchObject({ changed: false });
    expect(harness.client.updateGroup).not.toHaveBeenCalled();
  });

  it('maps a protocol clash and a missing group', async () => {
    const mixed = await createHarness({
      client: {
        updateGroup: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              "Changing this group's protocol would mix protocols in rule 'api'."
            )
          )
        )
      }
    });
    expect(
      (
        await failureOf(
          mixed.run([
            'backend-group',
            'update',
            '9001',
            '7001',
            '--protocol',
            'https'
          ])
        )
      ).code
    ).toBe('TIR_LOAD_BALANCER_PROTOCOL_MIX');

    const missing = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.reject(apiError(412, 'Target group not found.'))
        )
      }
    });
    const error = await failureOf(
      missing.run(['backend-group', 'get', '9001', '7009'])
    );
    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.message).toBe(
      'Backend group 7009 was not found on load balancer 9001.'
    );
  });
});

describe('tir load-balancer backend-group list, get and delete', () => {
  it('lists groups and leaves an unknown backend without an id', async () => {
    const harness = await createHarness({
      client: {
        listGroups: vi.fn(() =>
          Promise.resolve([
            backendGroup({
              targets: [
                {
                  id: 3,
                  name: 'gone',
                  port: 80,
                  resource_ref: 'n-gone-0000',
                  weight: 1
                }
              ]
            }),
            backendGroup({
              backend_type: 'inference',
              health_check_config: null,
              id: 7003,
              name: 'llm',
              targets: [
                {
                  id: 4,
                  name: 'llama',
                  port: 80,
                  resource_ref: '61',
                  weight: 1
                }
              ]
            })
          ])
        )
      },
      notebook: {
        listNotebooks: vi.fn(() => Promise.reject(apiError(500, 'boom')))
      }
    });

    const result = (await harness.run(['backend-group', 'list', '9001'])) as {
      items: { health_check: unknown; targets: Record<string, unknown>[] }[];
    };

    expect(result.items[0]?.targets[0]).toMatchObject({
      resource_ref: 'n-gone-0000',
      vm_id: null
    });
    expect(result.items[1]).toMatchObject({
      health_check: null,
      targets: [{ endpoint_id: 61 }]
    });
    const human = await harness.run(['backend-group', 'list', '9001'], {
      json: false
    });
    expect(human).toContain('HTTP /healthz every 10s');
    expect(human).toContain('Off');
  });

  it('shows one group with its backends', async () => {
    const harness = await createHarness();
    const human = await harness.run(['backend-group', 'get', '9001', '7001'], {
      json: false
    });
    expect(human).toContain('Backend Group:');
    expect(human).toContain('501 (n-web-1-a1b2)');
  });

  it('refuses to delete a group a rule uses, before asking', async () => {
    const harness = await createHarness({ interactive: true });

    const error = await failureOf(
      harness.run(['backend-group', 'delete', '9001', '7001'], { json: false })
    );

    expect(error.code).toBe('TIR_LOAD_BALANCER_IN_USE');
    expect(error.message).toContain('rule catch-all');
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(harness.client.deleteGroup).not.toHaveBeenCalled();
  });

  it('asks and deletes an unused group', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() => Promise.resolve(lb({ rules: [] })))
      },
      interactive: true
    });

    expect(
      await harness.run(['backend-group', 'delete', '9001', '7001'], {
        json: false
      })
    ).toBe('Deleted backend group 7001 from load balancer 9001.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      'Delete backend group default-pool and its 2 backends from load balancer 9001? Continue?'
    );

    const raced = await createHarness({
      client: {
        deleteGroup: vi.fn(() =>
          Promise.reject(
            apiError(
              412,
              'This target group is still referenced by a routing rule. Remove it from the rule first.'
            )
          )
        ),
        getLoadBalancer: vi.fn(() => Promise.resolve(lb({ rules: [] })))
      }
    });
    const error = await failureOf(
      raced.run(['backend-group', 'delete', '9001', '7001', '--force'])
    );
    expect(error.code).toBe('TIR_LOAD_BALANCER_IN_USE');
    expect(error.details.join(' ')).not.toMatch(/target group/i);
  });
});

describe('tir load-balancer rules', () => {
  it('creates a catch-all rule that forwards everything', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'rule',
      'create',
      '9001',
      '--name',
      'catch-all',
      '--forward',
      '7001'
    ]);

    expect(bodyOf(harness.client.createRule)).toEqual({
      route_name: 'catch-all',
      rules: { groups: [{ target_group_id: 7001, weight: 100 }], match: {} }
    });
    expect(result).toMatchObject({
      action: 'rule-create',
      items: [
        { groups: [{ backend_group_name: 'default-pool', percent: 100 }] }
      ]
    });
  });

  it('builds every condition and keeps the priority inside rules', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(
            lb({
              target_groups: [
                backendGroup(),
                backendGroup({ id: 7003, name: 'canary' })
              ]
            })
          )
        )
      }
    });

    await harness.run([
      'rule',
      'create',
      '9001',
      '--name',
      'api-v2',
      '--path',
      '/api/v2',
      '--path-type',
      'exact',
      '--method',
      'get,post',
      '--method',
      'GET',
      '--header',
      'x-env=prod',
      '--header-regex',
      'user-agent=^curl',
      '--header-present',
      'x-canary',
      '--query-param',
      'v=2',
      '--query-param-regex',
      'q=a.*',
      '--priority',
      '5',
      '--forward',
      '7001',
      '--forward',
      '7003'
    ]);

    expect(harness.client.createRule).toHaveBeenCalledTimes(1);
    expect(bodyOf(harness.client.createRule)).toEqual({
      route_name: 'api-v2',
      rules: {
        groups: [
          { target_group_id: 7001, weight: 50 },
          { target_group_id: 7003, weight: 50 }
        ],
        match: {
          headers: [
            { name: 'x-env', type: 'Exact', value: 'prod' },
            { name: 'user-agent', type: 'RegularExpression', value: '^curl' },
            { name: 'x-canary', type: 'Present', value: '' }
          ],
          methods: ['GET', 'POST'],
          path: { type: 'exact', value: '/api/v2' },
          query_params: [
            { name: 'v', type: 'Exact', value: '2' },
            { name: 'q', type: 'RegularExpression', value: 'a.*' }
          ]
        },
        priority: 5
      }
    });
    const human = await harness.run(['rule', 'list', '9001'], { json: false });
    expect(human).toContain('All requests');
  });

  it('refuses bad forwards and conditions before any call', async () => {
    const harness = await createHarness();
    const cases = [
      ['--name', 'r'],
      ['--name', 'r', '--forward', '7001:90', '--forward', '7002'],
      ['--name', 'r', '--forward', '7001:0'],
      ['--name', 'r', '--forward', '7001:1001'],
      ['--name', 'r', '--forward', '7001:1:2'],
      ['--name', 'r', '--forward', '7001', '--path', 'api'],
      ['--name', 'r', '--forward', '7001', '--path-type', 'exact'],
      ['--name', 'r', '--forward', '7001', '--method', 'FETCH'],
      ['--name', 'r', '--forward', '7001', '--method', ','],
      ['--name', 'r', '--forward', '7001', '--header', 'novalue'],
      ['--name', 'r', '--forward', '7001', '--header', '=v'],
      ['--name', 'r', '--forward', '7001', '--header-present', ' '],
      ['--name', 'r', '--forward', '7001', '--priority', 'x']
    ];
    for (const args of cases) {
      const error = await failureOf(
        harness.run(['rule', 'create', '9001', ...args])
      );
      expect(error.exitCode, args.join(' ')).toBe(2);
    }
    expect(harness.client.createRule).not.toHaveBeenCalled();
  });

  it('checks the groups exist, share a protocol and the balancer runs', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(
            lb({
              target_groups: [
                backendGroup(),
                backendGroup({ id: 7004, protocol: 'GRPC' })
              ]
            })
          )
        )
      }
    });
    expect(
      (
        await failureOf(
          harness.run([
            'rule',
            'create',
            '9001',
            '--name',
            'r',
            '--forward',
            '7999'
          ])
        )
      ).code
    ).toBe('TIR_NOT_FOUND');
    expect(
      (
        await failureOf(
          harness.run([
            'rule',
            'create',
            '9001',
            '--name',
            'r',
            '--forward',
            '7001',
            '--forward',
            '7004'
          ])
        )
      ).code
    ).toBe('TIR_LOAD_BALANCER_PROTOCOL_MIX');

    const stopped = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() => Promise.resolve(lb({ status: 'Stopped' })))
      }
    });
    expect(
      (
        await failureOf(
          stopped.run([
            'rule',
            'create',
            '9001',
            '--name',
            'r',
            '--forward',
            '7001'
          ])
        )
      ).code
    ).toBe('TIR_NOT_RUNNING');
  });

  it('updates by merging into the stored rule', async () => {
    const stored = rule({
      rules: {
        extra: 'kept',
        groups: [{ target_group_id: 7001, weight: 100 }],
        match: { methods: ['GET'], path: { type: 'prefix', value: '/api' } },
        priority: 3
      }
    });
    const harness = await createHarness({
      client: { getRule: vi.fn(() => Promise.resolve(stored)) }
    });

    await harness.run([
      'rule',
      'update',
      '9001',
      '8001',
      '--path-type',
      'exact'
    ]);
    expect(bodyOf(harness.client.updateRule)).toEqual({
      rules: {
        extra: 'kept',
        groups: [{ target_group_id: 7001, weight: 100 }],
        match: { methods: ['GET'], path: { type: 'exact', value: '/api' } },
        priority: 3
      }
    });

    await harness.run([
      'rule',
      'update',
      '9001',
      '8001',
      '--clear-conditions',
      '--name',
      'all'
    ]);
    expect(bodyOf(harness.client.updateRule, 1)).toMatchObject({
      route_name: 'all',
      rules: { match: {} }
    });

    expect(
      await harness.run(['rule', 'update', '9001', '8001', '--priority', '3'])
    ).toMatchObject({ changed: false });
    expect(harness.client.updateRule).toHaveBeenCalledTimes(2);
    expect(
      (
        await failureOf(
          harness.run([
            'rule',
            'update',
            '9001',
            '8001',
            '--clear-conditions',
            '--path',
            '/x'
          ])
        )
      ).exitCode
    ).toBe(2);
  });

  it('gets, lists, and deletes a rule after asking', async () => {
    const harness = await createHarness({ interactive: true });
    expect(await harness.run(['rule', 'get', '9001', '8001'])).toMatchObject({
      action: 'rule-get',
      item: { id: 8001, name: 'catch-all' }
    });
    expect(
      await harness.run(['rule', 'get', '9001', '8001'], { json: false })
    ).toContain('When:');
    const deleting = await createHarness({ interactive: true });
    expect(
      await deleting.run(['rule', 'delete', '9001', '8001'], { json: false })
    ).toBe('Deleted rule 8001 from load balancer 9001.\n');
    expect(deleting.confirm).toHaveBeenCalledWith(
      'Delete rule catch-all? Requests it matched will fall through to the remaining rules. Continue?'
    );

    const missing = await createHarness({
      client: {
        getRule: vi.fn(() => Promise.reject(apiError(404, 'Rule not found')))
      }
    });
    const error = await failureOf(missing.run(['rule', 'get', '9001', '8009']));
    expect(error.message).toBe(
      'Rule 8009 was not found on load balancer 9001.'
    );
  });

  it('maps a rule on a balancer that is not up yet', async () => {
    const harness = await createHarness({
      client: {
        createRule: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              "Load balancer is in 'Initializing' state and has no data plane yet. Routing rules can only be added once it reaches Running."
            )
          )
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
    expect(error.code).toBe('TIR_NOT_RUNNING');
    expect(error.message).not.toContain('data plane');
  });
});
