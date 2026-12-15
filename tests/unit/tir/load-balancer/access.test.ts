import {
  ALERT_ATTACHMENT,
  apiError,
  createHarness,
  failureOf,
  lb,
  SECURITY_GROUP
} from './harness.js';

describe('tir load-balancer security-group', () => {
  it('lists attached groups with their inbound ports', async () => {
    const harness = await createHarness({
      client: {
        listSecurityGroups: vi.fn(() => Promise.resolve([SECURITY_GROUP]))
      }
    });
    expect(await harness.run(['security-group', 'list', '9001'])).toEqual({
      action: 'security-group-list',
      items: [
        {
          description: 'web',
          id: 12,
          inbound_ports: [443],
          name: 'web-in',
          rule_count: 2
        }
      ],
      load_balancer_id: 9001
    });
    const empty = await createHarness();
    expect(
      await empty.run(['security-group', 'list', '9001'], { json: false })
    ).toContain('open to anyone');
  });

  it('attaches in chunks of 5 and warns when the first group misses a port', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ frontend_protocols: [] }))
        )
      }
    });

    const result = await harness.run([
      'security-group',
      'attach',
      '9001',
      '--security-group-id',
      '1,2,3',
      '--security-group-id',
      '4,5,6,7'
    ]);

    expect(harness.client.attachSecurityGroups).toHaveBeenNthCalledWith(
      1,
      9001,
      [1, 2, 3, 4, 5]
    );
    expect(harness.client.attachSecurityGroups).toHaveBeenNthCalledWith(
      2,
      9001,
      [6, 7]
    );
    expect(result).toEqual({
      action: 'security-group-attach',
      done_ids: [1, 2, 3, 4, 5, 6, 7],
      load_balancer_id: 9001,
      security_group_ids: [1, 2, 3, 4, 5, 6, 7],
      warnings: [
        'Security group 1, 2, 3, 4, 5, 6, 7 has no inbound rule for port 80; the load balancer may stop receiving public traffic on that port.'
      ]
    });
  });

  it('skips groups already attached and does not warn after the first', async () => {
    const harness = await createHarness({
      client: {
        listSecurityGroups: vi.fn(() => Promise.resolve([SECURITY_GROUP]))
      }
    });
    expect(
      await harness.run([
        'security-group',
        'attach',
        '9001',
        '--security-group-id',
        '12'
      ])
    ).toEqual({
      action: 'security-group-attach',
      done_ids: [],
      load_balancer_id: 9001,
      security_group_ids: [12]
    });
    expect(harness.client.attachSecurityGroups).not.toHaveBeenCalled();
    expect(
      await harness.run(
        ['security-group', 'attach', '9001', '--security-group-id', '12'],
        { json: false }
      )
    ).toBe('Nothing to change on load balancer 9001.\n');
  });

  it('reports what landed when a later chunk fails', async () => {
    const attached = [{ ...SECURITY_GROUP, id: 1 }];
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
          .mockResolvedValue([
            ...attached,
            ...[2, 3, 4, 5, 6].map((id) => ({ ...SECURITY_GROUP, id }))
          ])
      }
    });

    const error = await failureOf(
      harness.run([
        'security-group',
        'attach',
        '9001',
        '--security-group-id',
        '1,2,3,4,5,6,7'
      ])
    );

    expect(error.code).toBe('TIR_LOAD_BALANCER_SECURITY_GROUP_FAILED');
    expect(error.doneIds).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('refuses duplicates and empty lists', async () => {
    const harness = await createHarness();
    for (const value of ['1,1', ',']) {
      expect(
        (
          await failureOf(
            harness.run([
              'security-group',
              'attach',
              '9001',
              '--security-group-id',
              value
            ])
          )
        ).exitCode
      ).toBe(2);
    }
  });

  it('detaches one at a time after asking, and warns about the last one', async () => {
    const harness = await createHarness({
      client: {
        listSecurityGroups: vi.fn(() => Promise.resolve([SECURITY_GROUP]))
      },
      interactive: true
    });

    expect(
      await harness.run(
        ['security-group', 'detach', '9001', '--security-group-id', '12'],
        { json: false }
      )
    ).toBe('Detached security group(s) 12 from load balancer 9001.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      'Detach security group(s) 12 from load balancer 9001? The load balancer will then accept traffic from anyone on its open ports. Continue?'
    );
    expect(harness.client.detachSecurityGroup).toHaveBeenCalledWith(9001, 12);
  });

  it('stops at the first failed detach with the ids done, and refuses one not attached', async () => {
    const harness = await createHarness({
      client: {
        detachSecurityGroup: vi
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(
            apiError(400, 'Security group removal failed')
          ),
        listSecurityGroups: vi.fn(() =>
          Promise.resolve([
            SECURITY_GROUP,
            { ...SECURITY_GROUP, id: 13 },
            { ...SECURITY_GROUP, id: 14 }
          ])
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'security-group',
        'detach',
        '9001',
        '--security-group-id',
        '12,13',
        '--force'
      ])
    );
    expect(error.doneIds).toEqual([12]);

    const missing = await failureOf(
      harness.run([
        'security-group',
        'detach',
        '9001',
        '--security-group-id',
        '99',
        '--force'
      ])
    );
    expect(missing.code).toBe('TIR_NOT_FOUND');

    const declined = await createHarness({
      client: {
        listSecurityGroups: vi.fn(() => Promise.resolve([SECURITY_GROUP]))
      },
      confirm: false,
      interactive: true
    });
    expect(
      await declined.run(
        ['security-group', 'detach', '9001', '--security-group-id', '12'],
        { json: false }
      )
    ).toBe('Cancelled.\n');
  });
});

describe('tir load-balancer alert', () => {
  it('reads the balancer before listing its alerts', async () => {
    const harness = await createHarness();

    expect(await harness.run(['alert', 'list', '9001'])).toEqual({
      action: 'alert-list',
      items: [
        {
          alert_id: 301,
          attachment_id: 3301,
          metric: 'Error rate',
          name: '5xx error rate above 5%',
          operator: '>',
          severity: 'Warning',
          threshold: 5,
          unit: '%'
        }
      ],
      load_balancer_id: 9001
    });
    expect(harness.client.getLoadBalancer).toHaveBeenCalledWith(9001);
    expect(
      await harness.run(['alert', 'list', '9001'], { json: false })
    ).toContain('> 5 %');
  });

  it('stops before the alert routes when the balancer is not in this project', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.reject(apiError(404, 'Gateway not found'))
        )
      }
    });
    for (const args of [
      ['alert', 'list', '9001'],
      ['alert', 'attach', '9001', '--alert-id', '301'],
      ['alert', 'detach', '9001', '--alert-id', '301', '--force']
    ]) {
      expect((await failureOf(harness.run(args))).code).toBe('TIR_NOT_FOUND');
    }
    expect(harness.client.listAlerts).not.toHaveBeenCalled();
    expect(harness.client.attachAlert).not.toHaveBeenCalled();
    expect(harness.client.detachAlert).not.toHaveBeenCalled();
  });

  it('attaches alerts to a running balancer and refuses one already on it', async () => {
    const harness = await createHarness();
    expect(
      await harness.run(['alert', 'attach', '9001', '--alert-id', '302,303'])
    ).toEqual({
      action: 'alert-attach',
      alert_ids: [302, 303],
      done_ids: [302, 303],
      load_balancer_id: 9001
    });
    expect(harness.client.attachAlert).toHaveBeenCalledWith(9001, 302);

    const already = await failureOf(
      harness.run(['alert', 'attach', '9001', '--alert-id', '301'])
    );
    expect(already.code).toBe('TIR_LOAD_BALANCER_ALERT_MISMATCH');

    const stopped = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() => Promise.resolve(lb({ status: 'Stopped' })))
      }
    });
    expect(
      (
        await failureOf(
          stopped.run(['alert', 'attach', '9001', '--alert-id', '302'])
        )
      ).code
    ).toBe('TIR_NOT_RUNNING');
  });

  it('maps attach refusals and keeps the ids done', async () => {
    const harness = await createHarness({
      client: {
        attachAlert: vi
          .fn()
          .mockResolvedValueOnce({ id: 1 })
          .mockRejectedValueOnce(
            apiError(
              400,
              '{"non_field_errors": ["Alert is invalid for this load balancer."]}'
            )
          )
      }
    });
    const error = await failureOf(
      harness.run(['alert', 'attach', '9001', '--alert-id', '302,303'])
    );
    expect(error.code).toBe('TIR_LOAD_BALANCER_ALERT_MISMATCH');
    expect(error.doneIds).toEqual([302]);
    expect(error.suggestion).toContain(
      'e2ectl tir alert list --resource-type load-balancer'
    );

    for (const [status, text, code] of [
      [
        412,
        'Load balancer is not ready. Alerts can be attached once it is running.',
        'TIR_NOT_RUNNING'
      ],
      [
        412,
        'Failed to attach the alert to the load balancer.',
        'TIR_WRITE_UNCERTAIN'
      ]
    ] as const) {
      const failing = await createHarness({
        client: {
          attachAlert: vi.fn(() => Promise.reject(apiError(status, text)))
        }
      });
      expect(
        (
          await failureOf(
            failing.run(['alert', 'attach', '9001', '--alert-id', '302'])
          )
        ).code
      ).toBe(code);
    }
  });

  it('detaches by the attachment of each alert after asking', async () => {
    const harness = await createHarness({ interactive: true });

    expect(
      await harness.run(['alert', 'detach', '9001', '--alert-id', '301'], {
        json: false
      })
    ).toBe('Detached alert(s) 301 from load balancer 9001.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      'Detach alert(s) 301 from load balancer 9001? The alerts are kept. Continue?'
    );
    expect(harness.client.detachAlert).toHaveBeenCalledWith(9001, 3301);

    const missing = await failureOf(
      harness.run(['alert', 'detach', '9001', '--alert-id', '999', '--force'])
    );
    expect(missing.code).toBe('TIR_NOT_FOUND');

    const failing = await createHarness({
      client: {
        detachAlert: vi.fn(() =>
          Promise.reject(
            apiError(412, 'Failed to detach the alert from the load balancer.')
          )
        )
      }
    });
    const error = await failureOf(
      failing.run(['alert', 'detach', '9001', '--alert-id', '301', '--force'])
    );
    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.doneIds).toEqual([]);

    const declined = await createHarness({ confirm: false, interactive: true });
    expect(
      await declined.run(['alert', 'detach', '9001', '--alert-id', '301'], {
        json: false
      })
    ).toBe('Cancelled.\n');
    expect(ALERT_ATTACHMENT.id).toBe(3301);
  });

  it('refuses to change the alerts of a legacy or L4 row', async () => {
    for (const row of [{ sku_item_price_id: null }, { lb_type: 'L4' }]) {
      const harness = await createHarness({
        client: { getLoadBalancer: vi.fn(() => Promise.resolve(lb(row))) }
      });
      for (const args of [
        ['alert', 'attach', '9001', '--alert-id', '302'],
        ['alert', 'detach', '9001', '--alert-id', '301', '--force']
      ]) {
        const error = await failureOf(harness.run(args));
        expect(error.code, args[1]).toBe('TIR_LOAD_BALANCER_NOT_SUPPORTED');
        expect(error.message).toBe(
          'Load balancer 9001 is a legacy or network (TCP) load balancer; this command supports web load balancers only.'
        );
      }
      expect(harness.client.detachAlert).not.toHaveBeenCalled();
    }
  });
});
