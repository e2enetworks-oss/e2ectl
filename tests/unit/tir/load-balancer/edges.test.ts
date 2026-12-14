import {
  apiError,
  backendGroup,
  bodyOf,
  CERTIFICATE,
  createHarness,
  domain,
  failureOf,
  lb,
  rule
} from './harness.js';

describe('tir load-balancer cancelled and refused writes', () => {
  it('writes nothing when a delete question is declined', async () => {
    const harness = await createHarness({
      client: {
        getDomain: vi.fn(() => Promise.resolve(domain())),
        getLoadBalancer: vi.fn(() => Promise.resolve(lb({ rules: [] })))
      },
      confirm: false,
      interactive: true
    });
    for (const args of [
      ['backend-group', 'delete', '9001', '7001'],
      ['rule', 'delete', '9001', '8001'],
      ['domain', 'delete', '9001'],
      ['certificate', 'delete', '41']
    ]) {
      expect(await harness.run(args, { json: false }), args.join(' ')).toMatch(
        /cancelled/i
      );
    }
    expect(harness.client.deleteGroup).not.toHaveBeenCalled();
    expect(harness.client.deleteRule).not.toHaveBeenCalled();
    expect(harness.client.deleteDomain).not.toHaveBeenCalled();
    expect(harness.client.deleteCertificate).not.toHaveBeenCalled();
  });

  it('maps failed renames, rule writes and domain removal', async () => {
    const taken = apiError(
      400,
      'GATEWAY_RULE with the same name already exists in the Project.'
    );
    const harness = await createHarness({
      client: {
        deleteDomain: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'No custom domain is configured on this load balancer.'
            )
          )
        ),
        deleteRule: vi.fn(() =>
          Promise.reject(apiError(404, 'Rule not found'))
        ),
        getDomain: vi.fn(() => Promise.resolve(domain())),
        updateLoadBalancer: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'GATEWAY with the same name already exists in the Project.'
            )
          )
        ),
        updateRule: vi.fn(() => Promise.reject(taken))
      }
    });

    expect(
      (await failureOf(harness.run(['update', '9001', '--name', 'shop'])))
        .message
    ).toBe('A load balancer named shop already exists in this project.');
    expect(
      (
        await failureOf(
          harness.run(['rule', 'update', '9001', '8001', '--name', 'api'])
        )
      ).message
    ).toBe('A rule named api already exists on this load balancer.');
    expect(
      (
        await failureOf(
          harness.run(['rule', 'delete', '9001', '8001', '--force'])
        )
      ).code
    ).toBe('TIR_NOT_FOUND');
    expect(
      (await failureOf(harness.run(['domain', 'delete', '9001', '--force'])))
        .code
    ).toBe('TIR_NOT_FOUND');
  });

  it('checks new forwards on a rule update', async () => {
    const harness = await createHarness();

    await harness.run([
      'rule',
      'update',
      '9001',
      '8001',
      '--forward',
      '7001:5'
    ]);
    expect(bodyOf(harness.client.updateRule)).toEqual({
      rules: { groups: [{ target_group_id: 7001, weight: 5 }], match: {} }
    });
    expect(
      (
        await failureOf(
          harness.run(['rule', 'update', '9001', '8001', '--forward', '7999'])
        )
      ).code
    ).toBe('TIR_NOT_FOUND');
  });

  it('reads a legacy single method and keeps header and query conditions on update', async () => {
    const harness = await createHarness({
      client: {
        getRule: vi.fn(() =>
          Promise.resolve(
            rule({
              rules: {
                groups: [{ target_group_id: 7001 }],
                match: {
                  headers: [{ name: 'x-env', value: 'prod' }],
                  method: 'get',
                  path: { value: '/api' },
                  query_params: [
                    { name: 'v', type: 'RegularExpression', value: '2' }
                  ]
                }
              }
            })
          )
        )
      }
    });

    expect(await harness.run(['rule', 'get', '9001', '8001'])).toMatchObject({
      item: {
        groups: [{ percent: 0, weight: 0 }],
        match: {
          headers: [{ name: 'x-env', type: 'Exact', value: 'prod' }],
          methods: ['GET'],
          path: { type: 'prefix', value: '/api' },
          query_params: [{ name: 'v', type: 'RegularExpression', value: '2' }]
        }
      }
    });
    const human = await harness.run(['rule', 'list', '9001'], { json: false });
    expect(human).toContain('All requests');

    await harness.run(['rule', 'update', '9001', '8001', '--method', 'post']);
    expect(bodyOf(harness.client.updateRule)).toMatchObject({
      rules: {
        match: {
          headers: [{ name: 'x-env', value: 'prod' }],
          methods: ['POST'],
          path: { value: '/api' }
        }
      }
    });
    expect(bodyOf(harness.client.updateRule).rules).not.toHaveProperty(
      'match.method'
    );
  });

  it('names the member kind a group already holds', async () => {
    for (const [type, flag, wanted] of [
      ['inference', '--vm-id', '--endpoint-id'],
      ['autoscale', '--endpoint-id', '--autoscale-group-id'],
      ['raw_ip', '--vm-id', '--vm-id']
    ] as const) {
      const harness = await createHarness({
        client: {
          getGroup: vi.fn(() =>
            Promise.resolve(backendGroup({ backend_type: type }))
          )
        }
      });
      const value = flag === '--vm-id' ? '501' : '61';
      const error = await failureOf(
        harness.run(['backend-group', 'update', '9001', '7001', flag, value])
      );
      expect(error.suggestion, type).toContain(wanted);
    }
  });

  it('takes any member kind on a group with no members', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(backendGroup({ backend_type: 'raw_ip', targets: [] }))
        )
      }
    });
    await harness.run([
      'backend-group',
      'update',
      '9001',
      '7001',
      '--endpoint-id',
      '61'
    ]);
    expect(bodyOf(harness.client.updateGroup)).toMatchObject({
      backend_type: 'inference',
      targets: [{ resource_ref: '61' }]
    });
  });

  it('fills a group with no stored health check from the defaults', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(backendGroup({ health_check_config: {} }))
        )
      }
    });
    await harness.run([
      'backend-group',
      'update',
      '9001',
      '7001',
      '--health-check-protocol',
      'tcp'
    ]);
    expect(bodyOf(harness.client.updateGroup)).toEqual({
      health_check_config: {
        healthy_threshold: 2,
        interval_seconds: 10,
        protocol: 'TCP',
        timeout_seconds: 3,
        unhealthy_threshold: 3
      }
    });
  });

  it('leaves a health check that is off turned off on a protocol change', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(backendGroup({ health_check_config: null }))
        )
      }
    });
    await harness.run([
      'backend-group',
      'update',
      '9001',
      '7001',
      '--protocol',
      'grpc'
    ]);
    expect(bodyOf(harness.client.updateGroup)).not.toHaveProperty(
      'health_check_config'
    );
  });

  it('turns the health check off with --no-health-check, as the console toggle does', async () => {
    const harness = await createHarness();
    await harness.run([
      'backend-group',
      'update',
      '9001',
      '7001',
      '--no-health-check'
    ]);
    expect(bodyOf(harness.client.updateGroup)).toEqual({
      health_check_config: null
    });
    await expect(
      harness.run([
        'backend-group',
        'update',
        '9001',
        '7001',
        '--no-health-check',
        '--health-check-interval',
        '5'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('keeps going when the backend lists for target ids fail', async () => {
    const harness = await createHarness({
      autoscale: {
        listGroups: vi.fn(() => Promise.reject(apiError(500, 'boom')))
      },
      client: {
        listGroups: vi.fn(() =>
          Promise.resolve([
            backendGroup({
              backend_type: 'autoscale',
              targets: [
                {
                  id: 5,
                  name: 'pool',
                  port: 80,
                  resource_ref: 'ag-web-7f3a',
                  weight: 1
                }
              ]
            })
          ])
        )
      }
    });
    const result = (await harness.run(['backend-group', 'list', '9001'])) as {
      items: { targets: Record<string, unknown>[] }[];
    };
    expect(result.items[0]?.targets[0]).toMatchObject({
      autoscale_group_id: null,
      resource_ref: 'ag-web-7f3a'
    });
    expect(
      await harness.run(['backend-group', 'get', '9001', '7001'], {
        json: false
      })
    ).toContain('Backend Group:');
  });

  it('reports the ids attached so far when the re-read after a failure fails too', async () => {
    const harness = await createHarness({
      client: {
        attachSecurityGroups: vi
          .fn()
          .mockResolvedValueOnce('ok')
          .mockRejectedValueOnce(
            apiError(400, 'Security group addition failed')
          ),
        listSecurityGroups: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockRejectedValue(apiError(500, 'boom'))
      }
    });
    const error = await failureOf(
      harness.run([
        'security-group',
        'attach',
        '9001',
        '--security-group-id',
        '1,2,3,4,5,6'
      ])
    );
    expect(error.doneIds).toEqual([1, 2, 3, 4, 5]);
  });

  it('accepts a certificate that names the domain exactly', async () => {
    const harness = await createHarness();
    await harness.run([
      'domain',
      'attach',
      '9001',
      '--domain',
      'example.com',
      '--certificate-id',
      String(CERTIFICATE.id)
    ]);
    expect(harness.client.setDomain).toHaveBeenCalled();
  });
});
