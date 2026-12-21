import {
  apiError,
  bodyOf,
  createHarness,
  failureOf,
  lb,
  SECURITY_GROUP
} from './harness.js';

describe('tir load-balancer list and get', () => {
  it('filters, sorts and trims list items locally', async () => {
    const harness = await createHarness({
      client: {
        listLoadBalancers: vi.fn(() =>
          Promise.resolve([
            lb({ created_at: '2026-12-01T00:00:00Z', id: 1, name: 'web-b' }),
            lb({
              created_at: '2026-12-02T00:00:00Z',
              id: 2,
              name: 'web-a',
              status: 'Initializing'
            }),
            lb({ id: 3, name: 'api', status: 'Failed' }),
            lb({
              id: 4,
              lb_type: 'L4',
              name: 'web-tcp',
              sku_item_price_id: null
            })
          ])
        )
      }
    });

    const result = (await harness.run([
      'list',
      '--name',
      'WEB',
      '--status',
      'running,initializing',
      '--sort',
      'name',
      '--order',
      'desc'
    ])) as { items: Record<string, unknown>[] };

    expect(result.items.map((item) => item.id)).toEqual([4, 1, 2]);
    expect(result.items[0]).toMatchObject({
      billing: { plan_id: null },
      type: 'l4'
    });
    expect(result.items[0]).not.toHaveProperty('backend_groups');
    expect(result.items[0]).not.toHaveProperty('rules');
    expect(result.items[0]).toMatchObject({
      backend_group_count: 1,
      rule_count: 1
    });
    expect(harness.client.listLoadBalancers).toHaveBeenCalledWith();
  });

  it('sorts by created time and refuses unknown filters', async () => {
    const harness = await createHarness({
      client: {
        listLoadBalancers: vi.fn(() =>
          Promise.resolve([
            lb({ created_at: '2026-12-02T00:00:00Z', id: 2 }),
            lb({ created_at: null, id: 1 })
          ])
        )
      }
    });
    const result = (await harness.run(['list', '--sort', 'created-at'])) as {
      items: { id: number }[];
    };
    expect(result.items.map((item) => item.id)).toEqual([1, 2]);

    expect(
      (await failureOf(harness.run(['list', '--status', 'sleeping']))).code
    ).toBe('USAGE');
  });

  it('prints a human list with the next step', async () => {
    const harness = await createHarness();
    const output = await harness.run(['list'], { json: false });
    expect(output).toContain('Web Traffic (HTTP/HTTPS)');
    expect(output).toContain('External');
    expect(output).toContain('Next: e2ectl tir load-balancer get <id>');

    const empty = await createHarness({
      client: { listLoadBalancers: vi.fn(() => Promise.resolve([])) }
    });
    expect(await empty.run(['list'], { json: false })).toBe(
      'No load balancers found.\n'
    );
  });

  it('gets a balancer with groups, rules and resolved target ids', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['get', '9001'])) as {
      item: Record<string, unknown>;
    };

    expect(result.item).toMatchObject({
      billing: {
        billing_type: 'hourly',
        committed_days: null,
        committed_end_date: null,
        instances: 2,
        plan: 'Web 50K',
        plan_id: 4102,
        post_commit_behavior: null
      },
      certificate: { managed: true, source: 'platform' },
      progress: { steps: [] },
      status: 'running',
      type: 'l7'
    });
    expect(result.item.backend_groups).toMatchObject([
      {
        algorithm: 'round-robin',
        health_check: { path: '/healthz', protocol: 'http' },
        protocol: 'http',
        targets: [
          { resource_ref: 'n-web-1-a1b2', vm_id: 501 },
          { resource_ref: 'n-web-2-c3d4', vm_id: 502 }
        ]
      }
    ]);
    expect(result.item.rules).toMatchObject([
      {
        groups: [
          {
            backend_group_id: 7001,
            backend_group_name: 'default-pool',
            percent: 100
          }
        ],
        match: {},
        name: 'catch-all',
        status: 'active'
      }
    ]);
    expect(JSON.stringify(result)).not.toContain('created_by');
  });

  it('maps a committed balancer and shows its first-launch steps', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(
            lb({
              committed_days: 30,
              committed_info: {
                end_date: '2027-01-07T00:00:00Z',
                updation_policy: 'convert_to_hourly_billing'
              },
              configuration_state: {
                detail: 'internal wording',
                state: 'needs_backends'
              },
              plan_type: 'committed',
              progress_steps: [
                {
                  key: 'provision',
                  label: 'Provisioning',
                  message: 'the data plane is busy',
                  status: 'active'
                }
              ],
              stage_message: 'Waiting for an address',
              status: 'Initializing',
              target_groups: []
            })
          )
        )
      }
    });

    const result = (await harness.run(['get', '9001'])) as {
      item: Record<string, unknown>;
    };

    expect(result.item).toMatchObject({
      billing: {
        billing_type: 'committed',
        committed_days: 30,
        committed_end_date: '2027-01-07T00:00:00Z',
        post_commit_behavior: 'hourly'
      },
      configuration_state: {
        detail: expect.stringContaining('answers 503') as unknown,
        state: 'needs_backends'
      },
      progress: {
        message: 'Waiting for an address',
        steps: [{ key: 'provision', message: null, status: 'active' }]
      },
      status: 'initializing'
    });

    const human = await harness.run(['get', '9001'], { json: false });
    expect(human).toContain('Term Ends:');
    expect(human).toContain('answers 503');
    expect(human).toContain('Progress:');
  });

  it('says a balancer outside this project is not found', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.reject(apiError(404, 'Gateway not found'))
        )
      }
    });

    const error = await failureOf(harness.run(['get', '9001']));

    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.message).toBe(
      'Load balancer 9001 was not found in project 91011 (Delhi).'
    );
    expect(error.details.join(' ')).not.toMatch(/gateway/i);
  });
});

describe('tir load-balancer plan list', () => {
  it('keeps web plans with a price and adds their capacity', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['plan', 'list'])) as {
      items: Record<string, unknown>[];
    };

    expect(result.items.map((item) => item.name)).toEqual([
      'Web 50K',
      'Web 100K'
    ]);
    expect(result.items[0]).toMatchObject({
      committed: [{ days: 30, plan_id: 4103, price: 1500 }],
      hourly: { plan_id: 4102, price: 2.5 },
      lb_capacity: { connections: 10000, requests: 50000 }
    });
    expect(result.items[0]).not.toHaveProperty('node_count');
    const human = await harness.run(['plan', 'list'], { json: false });
    expect(human).toContain('Hourly INR (per instance)');
    expect(human).toContain('1500 for 30 days (id 4103)');
  });
});

describe('tir load-balancer create', () => {
  it('creates an HTTPS balancer with the console defaults', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102'
    ]);

    expect(bodyOf(harness.client.createLoadBalancer)).toEqual({
      algorithm: 'ROUND_ROBIN',
      backend_protocol: 'HTTP',
      client_timeout: 60,
      connection_timeout: 60,
      frontend_protocols: ['HTTPS'],
      ha: true,
      health_check: true,
      http_keep_alive_timeout: 60,
      lb_type: 'L7',
      listener_port: 443,
      name: 'web',
      scheme: 'internet-facing',
      server_timeout: 60,
      sku_item_price_id: 4102
    });
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(result).toEqual({
      action: 'create',
      cancelled: false,
      instances: 2,
      items: [expect.objectContaining({ id: 9001, status: 'running' })],
      waited: false
    });

    const human = await harness.run(
      ['create', '--name', 'web', '--plan-id', '4102'],
      { json: false }
    );
    expect(human).toContain(
      'Load balancer 9001 (web) on 2 instance(s) is starting at 5 INR per hour.'
    );
  });

  it('sends HTTP only on port 80, both with a redirect, and one instance', async () => {
    const harness = await createHarness();

    await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--protocol',
      'http',
      '--no-ha',
      '--connection-timeout',
      '30'
    ]);
    expect(bodyOf(harness.client.createLoadBalancer)).toMatchObject({
      connection_timeout: 30,
      frontend_protocols: ['HTTP'],
      ha: false,
      listener_port: 80
    });
    expect(bodyOf(harness.client.createLoadBalancer)).not.toHaveProperty(
      'http_redirect'
    );

    await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--protocol',
      'http',
      '--protocol',
      'https',
      '--no-redirect-http'
    ]);
    expect(bodyOf(harness.client.createLoadBalancer, 1)).toMatchObject({
      frontend_protocols: ['HTTP', 'HTTPS'],
      http_redirect: false,
      listener_port: 443
    });
  });

  it('refuses bad flags before any call', async () => {
    const harness = await createHarness();
    const cases = [
      ['--name', 'Web', '--plan-id', '4102'],
      ['--name', 'web', '--plan-id', '4102', '--redirect-http'],
      ['--name', 'web', '--plan-id', '4102', '--server-timeout', '0'],
      ['--name', 'web', '--plan-id', '4102', '--billing-type', 'committed'],
      ['--name', 'web', '--plan-id', '4102', '--committed-plan-id', '4103'],
      [
        '--name',
        'web',
        '--plan-id',
        '4102',
        '--post-commit-behavior',
        'delete'
      ],
      ['--name', 'web', '--plan-id', '4102', '--protocol', 'tcp']
    ];
    for (const args of cases) {
      const error = await failureOf(harness.run(['create', ...args]));
      expect(error.exitCode, args.join(' ')).toBe(2);
    }
    expect(harness.client.createLoadBalancer).not.toHaveBeenCalled();
  });

  it('checks the plan against the web plans of this location', async () => {
    const harness = await createHarness();
    for (const [planId, text] of [
      ['9999', 'is not a web load balancer plan in Delhi'],
      ['4201', 'is not a web load balancer plan'],
      ['4103', 'is a committed price']
    ] as const) {
      const error = await failureOf(
        harness.run(['create', '--name', 'web', '--plan-id', planId])
      );
      expect(error.code).toBe('USAGE');
      expect(error.exitCode).toBe(2);
      expect(error.message).toContain(text);
      if (planId === '4103') {
        expect(error.suggestion).toBe(
          'Pass --plan-id 4102 with --billing-type committed --committed-plan-id 4103.'
        );
      }
    }
    const wrongCommitted = await failureOf(
      harness.run([
        'create',
        '--name',
        'web',
        '--plan-id',
        '4105',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '4103'
      ])
    );
    expect(wrongCommitted.message).toContain(
      'is not a committed price of plan Web 100K'
    );
    expect(harness.client.createLoadBalancer).not.toHaveBeenCalled();
  });

  it('says a committed load balancer is deleted at the end of the term', async () => {
    const harness = await createHarness({ interactive: true });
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
        '4103',
        '--post-commit-behavior',
        'delete'
      ],
      { json: false }
    );
    expect(harness.confirm).toHaveBeenCalledWith(
      expect.stringContaining(
        'At the end of the term the load balancer is deleted. Continue?'
      )
    );
  });

  it('asks before a committed charge and sends the end-of-term plan', async () => {
    const harness = await createHarness({ interactive: true });
    const args = [
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '4103',
      '--post-commit-behavior',
      'hourly'
    ];

    await harness.run(args, { json: false });
    const result = await harness.run([...args, '--force']);

    expect(harness.confirm).toHaveBeenCalledWith(
      'This charges 3000 INR for 30 days for 2 instance(s) when the load balancer first starts serving, and is not refunded. At the end of the term it moves to hourly billing. Continue?'
    );
    expect(bodyOf(harness.client.createLoadBalancer)).toMatchObject({
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 4102,
      sku_item_price_id: 4103
    });
    expect(result).toMatchObject({
      billing: {
        billing_type: 'committed',
        committed_days: 30,
        committed_plan_id: 4103,
        currency: 'INR',
        post_commit_behavior: 'hourly',
        upfront_amount: 3000
      }
    });

    await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '4103',
      '--force'
    ]);
    expect(bodyOf(harness.client.createLoadBalancer, 2)).toMatchObject({
      committed_instance_policy: 'auto_renew',
      next_sku_item_price_id: 4103
    });

    await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '4103',
      '--post-commit-behavior',
      'delete',
      '--force'
    ]);
    expect(bodyOf(harness.client.createLoadBalancer, 3)).toMatchObject({
      committed_instance_policy: 'auto_terminate',
      next_sku_item_price_id: null
    });
  });

  it('needs --force for a committed create without a terminal, and can be cancelled', async () => {
    const committed = [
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
    const scripted = await createHarness();
    expect((await failureOf(scripted.run(committed))).code).toBe(
      'CONFIRMATION_REQUIRED'
    );
    expect(scripted.client.createLoadBalancer).not.toHaveBeenCalled();

    const declined = await createHarness({ confirm: false, interactive: true });
    expect(await declined.run(committed, { json: false })).toBe('Cancelled.\n');
    expect(declined.client.createLoadBalancer).not.toHaveBeenCalled();
  });

  it('waits until running and prints progress', async () => {
    const reads = [
      lb({
        stage_message: 'Getting an address',
        stage_percent: 40,
        status: 'Initializing'
      }),
      lb()
    ];
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() => Promise.resolve(reads.shift() ?? lb()))
      }
    });

    const result = await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--wait'
    ]);

    expect(result).toMatchObject({ waited: true });
    expect(harness.stderr.buffer).toContain(
      'Load balancer 9001: initializing 40% (Getting an address)'
    );
    expect(harness.stderr.buffer).toContain('Load balancer 9001: running 100%');
  });

  it('fails a wait that ends failed, with the id done', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(
            lb({
              failure_reason: 'No capacity in this location',
              status: 'Failed'
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run(['create', '--name', 'web', '--plan-id', '4102', '--wait'])
    );

    expect(error.code).toBe('TIR_LOAD_BALANCER_FAILED');
    expect(error.exitCode).toBe(1);
    expect(error.doneIds).toEqual([9001]);
    expect(error.message).toContain('No capacity in this location');
    expect(error.message).toContain('not billed');
  });

  it('times out a wait with the truthful not-billed text', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ status: 'Initializing' }))
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'create',
        '--name',
        'web',
        '--plan-id',
        '4102',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toEqual([9001]);
    expect(error.message).toBe(
      'Load balancer 9001 is still starting. It is not billed yet; billing starts when it reaches running.'
    );
  });

  it('turns a failed re-read into exit 1 with the id done', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.reject(apiError(503, 'Service Unavailable', { exitCode: 5 }))
        )
      }
    });

    const error = await failureOf(
      harness.run(['create', '--name', 'web', '--plan-id', '4102'])
    );

    expect(error.exitCode).toBe(1);
    expect(error.doneIds).toEqual([9001]);
  });

  it('warns about a create-time security group without 80/443 or that did not land', async () => {
    const harness = await createHarness({
      client: { listSecurityGroups: vi.fn(() => Promise.resolve([])) }
    });

    const result = await harness.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--protocol',
      'http',
      '--protocol',
      'https',
      '--security-group-id',
      '12'
    ]);

    expect(bodyOf(harness.client.createLoadBalancer)).toMatchObject({
      security_group_id: '12'
    });
    expect(result).toMatchObject({
      warnings: [
        'Security group 12 has no inbound rule for port 80; the load balancer may stop receiving public traffic on that port.',
        expect.stringContaining(
          'security group 12 may not be attached'
        ) as unknown
      ]
    });

    const landed = await createHarness({
      client: {
        listSecurityGroups: vi.fn(() => Promise.resolve([SECURITY_GROUP]))
      }
    });
    const quiet = await landed.run([
      'create',
      '--name',
      'web',
      '--plan-id',
      '4102',
      '--security-group-id',
      '12'
    ]);
    expect(quiet).not.toHaveProperty('warnings');
  });

  it('refuses a security group that is not in this project', async () => {
    const harness = await createHarness();
    harness.securityGroups.getSecurityGroup.mockRejectedValue(
      apiError(404, 'Security Group not found')
    );

    const error = await failureOf(
      harness.run([
        'create',
        '--name',
        'web',
        '--plan-id',
        '4102',
        '--security-group-id',
        '99'
      ])
    );

    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.message).toContain('Security group 99 was not found');
    expect(harness.client.createLoadBalancer).not.toHaveBeenCalled();
  });

  it('maps a taken name and missing credit', async () => {
    const taken = await createHarness({
      client: {
        createLoadBalancer: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'GATEWAY with the same name already exists in the Project.'
            )
          )
        )
      }
    });
    const nameError = await failureOf(
      taken.run(['create', '--name', 'web', '--plan-id', '4102'])
    );
    expect(nameError.code).toBe('TIR_LOAD_BALANCER_NAME_TAKEN');
    expect(nameError.message).toBe(
      'A load balancer named web already exists in this project.'
    );
    expect(nameError.details.join(' ')).not.toContain('GATEWAY');

    const broke = await createHarness({
      client: {
        createLoadBalancer: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'Insufficient Credits! Please buy additional 10 credits'
            )
          )
        )
      }
    });
    expect(
      (
        await failureOf(
          broke.run(['create', '--name', 'web', '--plan-id', '4102'])
        )
      ).code
    ).toBe('TIR_INSUFFICIENT_CREDIT');
  });
});

describe('tir load-balancer update', () => {
  it('renames and re-reads, or changes nothing', async () => {
    const harness = await createHarness();
    harness.client.getLoadBalancer
      .mockResolvedValueOnce(lb())
      .mockResolvedValueOnce(lb({ name: 'shop' }));

    expect(await harness.run(['update', '9001', '--name', 'shop'])).toEqual({
      action: 'update',
      cancelled: false,
      change: 'name',
      changed: true,
      item: expect.objectContaining({ name: 'shop' }) as unknown,
      load_balancer_id: 9001,
      waited: false
    });
    expect(harness.client.updateLoadBalancer).toHaveBeenCalledWith(9001, {
      name: 'shop'
    });

    const same = await createHarness();
    expect(await same.run(['update', '9001', '--name', 'web'])).toMatchObject({
      changed: false
    });
    expect(same.client.updateLoadBalancer).not.toHaveBeenCalled();
    expect(
      await same.run(['update', '9001', '--name', 'web'], { json: false })
    ).toBe('Load balancer 9001 was not changed.\n');
    expect(harness.confirm).not.toHaveBeenCalled();
  });

  it('needs a valid --name and a writable, ready balancer', async () => {
    const harness = await createHarness();
    expect((await failureOf(harness.run(['update', '9001']))).exitCode).toBe(2);
    expect(
      (
        await failureOf(
          harness.run(['update', '9001', '--name', 'x'.repeat(51)])
        )
      ).exitCode
    ).toBe(2);

    const legacy = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ sku_item_price_id: null }))
        )
      }
    });
    const legacyError = await failureOf(
      legacy.run(['update', '9001', '--name', 'shop'])
    );
    expect(legacyError.code).toBe('TIR_LOAD_BALANCER_NOT_SUPPORTED');
    expect(legacyError.exitCode).toBe(1);

    const starting = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ became_ready_at: null, status: 'Initializing' }))
        )
      }
    });
    expect(
      (await failureOf(starting.run(['update', '9001', '--name', 'shop']))).code
    ).toBe('TIR_NOT_RUNNING');
  });
});

describe('tir load-balancer upgrade', () => {
  it('asks with the new rate before a plan-only change', async () => {
    const harness = await createHarness({ interactive: true });

    const result = await harness.run([
      'upgrade',
      '9001',
      '--plan-id',
      '4105',
      '--force'
    ]);

    expect(harness.client.resizeLoadBalancer).toHaveBeenCalledWith(9001, {
      sku_item_price_id: 4105
    });
    expect(result).toMatchObject({
      action: 'upgrade',
      changed: true,
      item: { billing: { plan_id: 4105 } },
      warnings: [
        'Load balancer 9001 is billed at 4.5 INR per instance per hour from now; the time so far is billed at the old rate.'
      ]
    });
    expect(result).not.toHaveProperty('billing');

    const declined = await createHarness({ confirm: false, interactive: true });
    expect(
      await declined.run(['upgrade', '9001', '--plan-id', '4105'], {
        json: false
      })
    ).toBe('Cancelled.\n');
    expect(String(declined.confirm.mock.calls[0]?.[0])).toMatch(
      /^Change load balancer 9001 to 2 instances on .*\? It is billed at 4\.5 INR per instance per hour from now; the time so far is billed at the old rate\. Continue\?$/
    );
    expect(declined.client.resizeLoadBalancer).not.toHaveBeenCalled();
  });

  it('asks before an HA change and sends only ha', async () => {
    const harness = await createHarness({ interactive: true });

    await harness.run(['upgrade', '9001', '--no-ha'], { json: false });

    expect(harness.confirm).toHaveBeenCalledWith(
      'Change load balancer 9001 to 1 instance on Web 50K (50000 requests/sec)? It is billed at 2.5 INR per instance per hour from now; the time so far is billed at the old rate. Traffic moves as instances change. Continue?'
    );
    expect(harness.client.resizeLoadBalancer).toHaveBeenCalledWith(9001, {
      ha: false
    });

    const declined = await createHarness({ confirm: false, interactive: true });
    expect(
      await declined.run(['upgrade', '9001', '--no-ha', '--plan-id', '4105'], {
        json: false
      })
    ).toBe('Cancelled.\n');
    expect(declined.client.resizeLoadBalancer).not.toHaveBeenCalled();
  });

  it('changes nothing when plan and HA already match', async () => {
    const harness = await createHarness();
    expect(
      await harness.run(['upgrade', '9001', '--plan-id', '4102', '--ha'])
    ).toMatchObject({
      changed: false,
      warnings: ['Plan and instance count are unchanged.']
    });
    expect(harness.client.resizeLoadBalancer).not.toHaveBeenCalled();
  });

  it('refuses a committed target, a committed or stopped balancer and no flags', async () => {
    const harness = await createHarness();
    expect((await failureOf(harness.run(['upgrade', '9001']))).exitCode).toBe(
      2
    );
    const committedTarget = await failureOf(
      harness.run(['upgrade', '9001', '--plan-id', '4103'])
    );
    expect(committedTarget.code).toBe('USAGE');
    expect(committedTarget.exitCode).toBe(2);
    expect(committedTarget.suggestion).toBe('Pass --plan-id 4102.');

    const committed = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(
            lb({
              committed_info: { end_date: '2027-01-07' },
              plan_type: 'committed'
            })
          )
        )
      }
    });
    const lock = await failureOf(
      committed.run(['upgrade', '9001', '--plan-id', '4105'])
    );
    expect(lock.code).toBe('TIR_LOAD_BALANCER_COMMITTED');
    expect(lock.message).toContain('2027-01-07');

    const stopped = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() => Promise.resolve(lb({ status: 'Stopped' })))
      }
    });
    expect(
      (await failureOf(stopped.run(['upgrade', '9001', '--plan-id', '4105'])))
        .code
    ).toBe('TIR_NOT_RUNNING');
  });

  it('maps the resize refusals', async () => {
    for (const [text, code] of [
      [
        'The load balancer must be Running to resize (current status: Stopped).',
        'TIR_NOT_RUNNING'
      ],
      [
        'Only load balancers can be resized.',
        'TIR_LOAD_BALANCER_NOT_SUPPORTED'
      ],
      [
        'The selected plan does not fit a L7 load balancer.',
        'TIR_LOAD_BALANCER_PLAN_NOT_OFFERED'
      ],
      [
        'The plan and HA of a committed load balancer cannot change until its term ends (07 Jan 2027).',
        'TIR_LOAD_BALANCER_COMMITTED'
      ],
      ['Choose a different plan or HA setting.', 'TIR_LOAD_BALANCER_INVALID']
    ] as const) {
      const harness = await createHarness({
        client: {
          resizeLoadBalancer: vi.fn(() => Promise.reject(apiError(400, text)))
        }
      });
      const error = await failureOf(
        harness.run(['upgrade', '9001', '--plan-id', '4105', '--force'])
      );
      expect(error.code, text).toBe(code);
    }
  });
});

describe('tir load-balancer delete', () => {
  it('asks, deletes and waits until the balancer is gone', async () => {
    const harness = await createHarness({ interactive: true, typed: 'web' });
    harness.client.getLoadBalancer
      .mockResolvedValueOnce(lb())
      .mockResolvedValueOnce(lb())
      .mockRejectedValueOnce(apiError(404, 'Gateway not found'));

    const output = await harness.run(['delete', '9001', '--wait'], {
      json: false
    });

    expect(harness.prompt).toHaveBeenCalledWith(
      'Delete load balancer 9001 (web) with its listeners, backend groups and routing rules? This cannot be undone and it keeps billing until deletion finishes.\nType the load balancer name to confirm (web): '
    );
    expect(harness.client.deleteLoadBalancer).toHaveBeenCalledWith(9001);
    expect(output).toBe('Deleted load balancer 9001.\n');
    expect(harness.stderr.buffer).toContain(
      'deleting (shows running until deletion finishes)'
    );
  });

  it('adds the committed and still-starting lines to the question; a wrong name cancels', async () => {
    const harness = await createHarness({ interactive: true, typed: 'Web' });
    harness.client.getLoadBalancer.mockResolvedValue(
      lb({ plan_type: 'committed', status: 'Initializing' })
    );

    expect(await harness.run(['delete', '9001'], { json: false })).toBe(
      'Deletion cancelled.\n'
    );
    const question = harness.prompt.mock.calls[0]?.[0] as string;
    expect(question).toContain('The remaining committed term is not refunded.');
    expect(question).toContain('It is still starting');
    expect(harness.client.deleteLoadBalancer).not.toHaveBeenCalled();
  });

  it('reports a delete already running as uncertain', async () => {
    const harness = await createHarness({
      client: {
        deleteLoadBalancer: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'Failed to delete load balancer. Please try again later.'
            )
          )
        )
      }
    });

    const error = await failureOf(harness.run(['delete', '9001', '--force']));

    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.message).toBe('Load balancer 9001 may already be deleting.');
  });

  it('times out a delete wait saying it still bills', async () => {
    const harness = await createHarness();

    const error = await failureOf(
      harness.run([
        'delete',
        '9001',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.doneIds).toEqual([9001]);
    expect(error.message).toContain('keeps billing until deletion finishes');
  });

  it('prints the human delete lines', async () => {
    const harness = await createHarness();
    expect(
      await harness.run(['delete', '9001', '--force'], { json: false })
    ).toContain('Deleting load balancer 9001. It keeps billing');
  });
});
