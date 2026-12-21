import { AppError, EXIT_CODES } from '../../../../src/core/errors.js';
import { VM, createHarness, failureOf, readsOf } from './harness.js';

const BASE = [
  'create',
  '--name',
  'web-1',
  '--image-version-id',
  '98',
  '--plan-id',
  '1565',
  '--ssh-key-id',
  '701'
];

const COMMITTED = {
  committed_info: {
    end_date: '2027-01-03T09:35:18Z',
    next_sku_item_price: { plan: { sku_item_price_id: 2699 } },
    updation_policy: 'auto_renew'
  },
  sku_details: {
    ...VM.sku_details,
    plan: { sku_item_price_id: 2699, sku_type: 'committed' }
  }
};

function apiError(
  text: string,
  httpStatus: number,
  extra: { exitCode?: typeof EXIT_CODES.network } = {}
): AppError {
  return new AppError('Bad Request', {
    apiErrors: text,
    code: 'API_REQUEST_FAILED',
    httpStatus,
    ...extra
  });
}

describe('tir vm image and plan lists', () => {
  it('lists VM images', async () => {
    const harness = await createHarness();
    expect(await harness.run(['image', 'list'])).toMatchObject({
      action: 'image-list',
      items: [{ version_id: 98 }]
    });
  });

  it('lists plans with and without an image version', async () => {
    const harness = await createHarness();

    expect(await harness.run(['plan', 'list'])).toMatchObject({
      action: 'plan-list',
      image_version_id: null
    });
    expect(
      await harness.run(['plan', 'list', '--image-version-id', '98'])
    ).toMatchObject({ image_version_id: 98 });
    await expect(
      harness.run(['plan', 'list', '--image-version-id', '0'])
    ).rejects.toThrow(/Image version ID/);
  });
});

describe('tir vm create extras', () => {
  it('sends the disk, startup script and reserved IP', async () => {
    const harness = await createHarness();

    await harness.run([
      ...BASE,
      '--disk',
      '100',
      '--startup-script-id',
      '5',
      '--reserved-ip-id',
      '77'
    ]);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        disk_size_in_gb: 100,
        init_script_id_list: [5],
        reserve_ip_id: 77
      })
    );
  });

  it('refuses a bad disk at create', async () => {
    const harness = await createHarness();
    await expect(harness.run([...BASE, '--disk', 'abc'])).rejects.toMatchObject(
      { code: 'USAGE' }
    );
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('honours an explicit group that opens SSH and warns on one that does not', async () => {
    const open = await createHarness();
    open.securityGroups.getSecurityGroup.mockResolvedValue({
      id: 11442,
      is_ssh_port_enabled: true,
      is_ssh_security_group: true,
      name: 'default-ssh'
    });
    const result = await open.run([...BASE, '--security-group-id', '11442']);
    expect(result).not.toHaveProperty('warnings');

    const closed = await createHarness();
    closed.securityGroups.getSecurityGroup.mockResolvedValue({
      id: 900,
      is_ssh_port_enabled: false,
      is_ssh_security_group: false,
      name: 'web-only'
    });
    expect(
      await closed.run([...BASE, '--security-group-id', '900'])
    ).toMatchObject({
      warnings: [
        'Security group 900 does not open port 22, so SSH will not connect until it does.'
      ]
    });
  });

  it('refuses when the project has no SSH security group', async () => {
    const harness = await createHarness();
    harness.securityGroups.listSecurityGroups.mockResolvedValue([]);
    await expect(harness.run(BASE)).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('warns when the default SSH group does not open port 22', async () => {
    const harness = await createHarness();
    harness.securityGroups.listSecurityGroups.mockResolvedValue([
      {
        id: 11442,
        is_ssh_security_group: true,
        is_ssh_port_enabled: false,
        name: 'default-ssh'
      }
    ]);
    const result = await harness.run(BASE);
    expect(JSON.stringify(result)).toContain('It does not open port 22');
  });

  it('refuses unknown, unready and non-block datasets', async () => {
    const unknown = await createHarness();
    await expect(
      unknown.run([...BASE, '--dataset-id', '999'])
    ).rejects.toMatchObject({ code: 'USAGE' });

    const unready = await createHarness();
    unready.datasets.listDatasets.mockResolvedValue([
      {
        id: 65,
        name: 'scratch',
        pvc: { volume_mode: 'Block' },
        status: 'Creating',
        storage_type: 'pvc'
      }
    ]);
    await expect(
      unready.run([...BASE, '--dataset-id', '65'])
    ).rejects.toMatchObject({ code: 'USAGE' });

    const noStatus = await createHarness();
    noStatus.datasets.listDatasets.mockResolvedValue([
      {
        id: 65,
        name: 'scratch',
        pvc: { volume_mode: 'Block' },
        status: null,
        storage_type: 'pvc'
      }
    ]);
    await expect(
      noStatus.run([...BASE, '--dataset-id', '65'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses a VPC with no free IPs even when the count is unset', async () => {
    const harness = await createHarness();
    harness.vpc.getVpc.mockResolvedValue({
      available_ips: null,
      cidr: '172.16.0.0/24',
      id: 12,
      name: 'backend',
      status: 'Active',
      subnets: [{ id: 121 }]
    });
    await expect(
      harness.run([...BASE, '--vpc-id', '12'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('omits the subnet when the VPC has none', async () => {
    const harness = await createHarness();
    harness.vpc.getVpc.mockResolvedValue({
      available_ips: 10,
      cidr: '172.16.0.0/24',
      id: 12,
      name: 'backend',
      status: 'Active',
      subnets: null
    });
    await harness.run([...BASE, '--vpc-id', '12']);
    const body = harness.notebooks.createNotebook.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ vpc_id: 12 });
    expect(body).not.toHaveProperty('subnet_id');
  });

  it('cancels a committed create when the prompt is declined', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);

    const output = await harness.run(
      [...BASE, '--billing-type', 'committed', '--committed-plan-id', '2699'],
      { json: false }
    );
    expect(output).toContain('Creation cancelled');
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('reports an empty batch response as a partial create', async () => {
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.resolve({
            created: [],
            failed: [{ error: 'no capacity', name: 'web-1' }]
          })
        )
      }
    });
    const error = await failureOf(harness.run([...BASE, '--count', '2']));
    expect(error).toMatchObject({
      code: 'TIR_VM_PARTIAL_CREATE',
      doneIds: [],
      message: 'No VMs were launched.'
    });
  });

  it('maps create failures and passes unknown ones through', async () => {
    const taken = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.reject(apiError('same name already exists', 400))
        )
      }
    });
    await expect(taken.run(BASE)).rejects.toMatchObject({
      code: 'TIR_VM_NAME_TAKEN'
    });

    const dataset = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.reject(
            apiError('block_dataset_needs_new_flow in this location', 400)
          )
        )
      }
    });
    await expect(dataset.run(BASE)).rejects.toMatchObject({
      code: 'TIR_VM_DATASET_AT_CREATE'
    });

    const nullErrors = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.reject(
            new AppError('Bad Request', {
              apiErrors: null,
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });
    await expect(nullErrors.run(BASE)).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED'
    });

    const generic = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() => Promise.reject(new Error('boom')))
      }
    });
    await expect(generic.run(BASE)).rejects.toThrow('boom');
  });

  it('reads failed rows defensively from a 400 batch reply', async () => {
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.reject(
            new AppError('Bad Request', {
              apiErrors: {
                failed: [
                  null,
                  'not-an-object',
                  { error: 'no capacity', name: 'web-1' },
                  { error: { code: 1 } }
                ]
              },
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });
    const error = await failureOf(harness.run([...BASE, '--count', '2']));
    expect(error).toMatchObject({ code: 'TIR_VM_PARTIAL_CREATE' });
    expect(JSON.stringify(error)).toContain('web-1: no capacity');
    expect((error as { details: string[] }).details).toContain(': {"code":1}');
  });
});

describe('tir vm lifecycle extras', () => {
  it('resizes a VM whose disk size is unknown', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ disk_size_in_gb: null }) }
    });
    expect(
      await harness.run(['resize', '4102', '--disk', '100'])
    ).toMatchObject({ changed: true, disk_size_gb: 100 });
    expect(harness.notebooks.resizeDisk).toHaveBeenCalledWith(4102, 100);
  });

  it('stops a terminating VM without a call', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'terminating' }) }
    });
    expect(await harness.run(['stop', '4102'])).toMatchObject({
      action: 'stop',
      changed: false
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('refuses to keep a public IP that does not exist', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ public_ip: null }) }
    });
    await expect(
      harness.run(['delete', '4102', '--reserve-public-ip', '--force'])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(harness.notebooks.deleteNotebook).not.toHaveBeenCalled();
  });

  it('mentions the committed term in the delete question and can cancel', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) },
      interactive: true
    });
    harness.prompt.mockResolvedValue('web');
    const output = await harness.run(['delete', '4102'], { json: false });
    expect(output).toContain('Deletion cancelled.');
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining('committed time is not refunded')
    );
    expect(harness.notebooks.deleteNotebook).not.toHaveBeenCalled();
  });

  it('deletes once the VM name is typed', async () => {
    const harness = await createHarness({ interactive: true });
    harness.prompt.mockResolvedValue('web-1');
    await harness.run(['delete', '4102'], { json: false });
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining('Type the VM name to confirm (web-1)')
    );
    expect(harness.notebooks.deleteNotebook).toHaveBeenCalledWith(4102, false);
  });

  it('deletes without waiting or keeping an address', async () => {
    const harness = await createHarness();
    expect(await harness.run(['delete', '4102', '--force'])).toEqual({
      action: 'delete',
      cancelled: false,
      reserved_public_ip: null,
      vm_id: 4102,
      waited: false
    });
    expect(harness.notebooks.deleteNotebook).toHaveBeenCalledWith(4102, false);
  });

  it('narrates the delete on stderr while it waits', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(VM)
          .mockResolvedValueOnce(VM)
          .mockRejectedValue(apiError('gone', 404))
      }
    });
    await harness.run([
      'delete',
      '4102',
      '--force',
      '--wait',
      '--wait-timeout',
      '2s'
    ]);
    expect(harness.stderr.buffer).toContain('VM 4102: deleting');
  });

  it.each([
    ['start', 'stopped', 'ready', 'VM is already started'],
    ['stop', 'ready', 'stopped', 'VM is already stopped']
  ])(
    'reports unchanged when another caller won the %s',
    async (action, before, after, text) => {
      const refuse = (): Promise<never> => Promise.reject(apiError(text, 412));
      const raced = await createHarness({
        notebooks: {
          getNotebook: readsOf({ status: before }, { status: after }),
          runAction: vi.fn(refuse)
        }
      });
      expect(await raced.run([action, '4102'])).toMatchObject({
        action,
        changed: false
      });

      // The same 412 for another reason stays an error.
      const refused = await createHarness({
        notebooks: {
          getNotebook: readsOf({ status: before }, { status: before }),
          runAction: vi.fn(refuse)
        }
      });
      await expect(refused.run([action, '4102'])).rejects.toThrow();
    }
  );

  it('never reports a refused restart as done, though the VM is ready', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({ status: 'ready' }),
        runAction: vi.fn(() =>
          Promise.reject(
            apiError('Another start, stop or restart is still in progress', 412)
          )
        )
      }
    });
    await expect(harness.run(['restart', '4102'])).rejects.toMatchObject({
      code: 'TIR_VM_ACTION_IN_PROGRESS',
      exitCode: 1
    });
  });

  it('handles an already-deleting VM with and without a wait', async () => {
    const noWait = await createHarness({
      notebooks: {
        deleteNotebook: vi.fn(() =>
          Promise.reject(apiError('VM is already being deleted.', 400))
        )
      }
    });
    expect(
      await noWait.run(['delete', '4102', '--force', '--reserve-public-ip'])
    ).toMatchObject({ cancelled: false, reserved_public_ip: null });
    expect(noWait.stderr.buffer).toContain(
      'did not keep its public IP 203.0.113.24'
    );

    const waiting = await createHarness({
      notebooks: {
        deleteNotebook: vi.fn(() =>
          Promise.reject(apiError('VM is already being deleted.', 400))
        ),
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(VM)
          .mockRejectedValue(apiError('gone', 404))
      }
    });
    expect(
      await waiting.run([
        'delete',
        '4102',
        '--force',
        '--reserve-public-ip',
        '--wait',
        '--wait-timeout',
        '2s'
      ])
    ).toMatchObject({
      cancelled: false,
      reserved_public_ip: null,
      waited: true
    });
  });

  it('reports a reserving delete failure and passes a plain one through', async () => {
    const reserving = await createHarness({
      notebooks: {
        deleteNotebook: vi.fn(() =>
          Promise.reject(
            apiError(
              'You have reached the maximum limit for reserving IPs.',
              400
            )
          )
        )
      }
    });
    const error = await failureOf(
      reserving.run(['delete', '4102', '--force', '--reserve-public-ip'])
    );
    expect(error).toMatchObject({ code: 'TIR_RESERVED_IP_LIMIT' });
    expect(JSON.stringify(error)).toContain('without --reserve-public-ip');

    const plain = await createHarness({
      notebooks: {
        deleteNotebook: vi.fn(() =>
          Promise.reject(apiError('no capacity to keep it', 400))
        )
      }
    });
    expect(
      await failureOf(plain.run(['delete', '4102', '--force']))
    ).toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('backs off on network errors while waiting for a delete', async () => {
    const network = new AppError('network down', {
      code: 'NETWORK',
      exitCode: EXIT_CODES.network
    });
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(VM)
          .mockRejectedValue(network)
      }
    });
    await expect(
      harness.run([
        'delete',
        '4102',
        '--force',
        '--wait',
        '--wait-timeout',
        '2s'
      ])
    ).rejects.toMatchObject({
      code: 'WAIT_CHECK_FAILED',
      doneIds: [4102],
      exitCode: 1
    });
    expect(harness.stderr.buffer).toContain('check failed (network down)');
  });

  it('throws a non-network error while waiting for a delete', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(VM)
          .mockRejectedValue(new Error('unexpected'))
      }
    });
    await expect(
      harness.run([
        'delete',
        '4102',
        '--force',
        '--wait',
        '--wait-timeout',
        '2s'
      ])
    ).rejects.toThrow('unexpected');
  });

  it('prints capacity and stage wording while it waits', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { progress: null, status: 'stopped' },
          { progress: null, status: 'queuing' },
          {
            progress: {
              can_relaunch: false,
              message: null,
              percent: 50,
              reason: null,
              stage: null
            },
            status: 'waiting'
          },
          {
            progress: {
              can_relaunch: false,
              message: null,
              percent: null,
              reason: null,
              stage: 'booting'
            },
            status: 'waiting'
          },
          { status: 'ready' }
        )
      }
    });
    await harness.run(['start', '4102', '--wait', '--wait-timeout', '2s']);
    expect(harness.stderr.buffer).toContain('queuing (waiting for capacity)');
    expect(harness.stderr.buffer).toContain('waiting (50%)');
    expect(harness.stderr.buffer).toContain('waiting (booting)');
  });

  it('filters list by status and refuses an empty one', async () => {
    const harness = await createHarness();
    await harness.run(['list', '--status', 'mystery']);
    expect(harness.notebooks.listNotebooks).toHaveBeenLastCalledWith(
      'vm',
      'mystery'
    );
    await expect(
      harness.run(['list', '--status', '   '])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('tir vm update extras', () => {
  it('refuses an empty update and an hourly-only billing change', async () => {
    const harness = await createHarness();
    await expect(harness.run(['update', '4102'])).rejects.toMatchObject({
      code: 'USAGE'
    });
    await expect(
      harness.run(['update', '4102', '--billing-type', 'hourly'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('leaves an unchanged name alone and refuses a taken one', async () => {
    const same = await createHarness();
    expect(await same.run(['update', '4102', '--name', 'web-1'])).toMatchObject(
      { changed: false }
    );
    expect(same.notebooks.runAction).not.toHaveBeenCalled();

    const taken = await createHarness();
    taken.notebooks.listNotebooks.mockResolvedValue([
      VM,
      { ...VM, id: 9, name: 'web-2' }
    ]);
    await expect(
      taken.run(['update', '4102', '--name', 'web-2'])
    ).rejects.toMatchObject({ code: 'TIR_VM_NAME_TAKEN' });
  });

  it('leaves an already-set end-of-term action alone', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });
    expect(
      await harness.run([
        'update',
        '4102',
        '--post-commit-behavior',
        'auto-renew'
      ])
    ).toMatchObject({ changed: false, change: 'post_commit_behavior' });
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();
  });

  it('switches a committed VM back to hourly billing', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });
    await harness.run(['update', '4102', '--post-commit-behavior', 'hourly']);
    expect(harness.notebooks.updatePlan).toHaveBeenCalledWith(4102, {
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 1565,
      sku_item_price_id: 2699
    });
  });

  it('converts a stopped VM and waits for it to start', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({ status: 'stopped' }, { status: 'ready' })
      }
    });
    const result = await harness.run([
      'update',
      '4102',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--force',
      '--wait'
    ]);
    expect(result).toMatchObject({
      billing: {
        billing_type: 'committed',
        committed_plan_id: 2699,
        post_commit_behavior: 'auto-renew'
      },
      change: 'billing',
      changed: true,
      waited: true
    });
  });

  it('cancels a conversion when the prompt is declined', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      [
        'update',
        '4102',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699'
      ],
      { json: false }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();
  });

  it('refuses a conversion when the current plan is no longer offered', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          sku_details: {
            plan: { sku_item_price_id: 999, sku_type: 'hourly' }
          }
        })
      }
    });
    await expect(
      harness.run([
        'update',
        '4102',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_VM_PLAN_NOT_OFFERED' });
  });

  it('refuses a switch to hourly when the hourly plan is gone', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          sku_details: {
            plan: { sku_item_price_id: 2700, sku_type: 'committed' }
          }
        })
      }
    });
    await expect(
      harness.run(['update', '4102', '--post-commit-behavior', 'hourly'])
    ).rejects.toMatchObject({ code: 'TIR_VM_PLAN_NOT_OFFERED' });
  });
});

describe('tir vm upgrade extras', () => {
  it('refuses billing on the current plan', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    await expect(
      harness.run([
        'upgrade',
        '4102',
        '--plan-id',
        '1565',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('upgrades a stopped VM onto a committed GPU plan', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    const result = await harness.run([
      'upgrade',
      '4102',
      '--plan-id',
      '2201',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2240',
      '--force'
    ]);
    expect(result).toMatchObject({
      action: 'upgrade',
      billing: { committed_plan_id: 2240 },
      changed: true
    });
    expect(harness.notebooks.updatePlan).toHaveBeenCalledWith(
      4102,
      expect.objectContaining({ sku_item_price_id: 2240 })
    );
  });

  it('cancels an upgrade and refuses unknown plans', async () => {
    const cancelled = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) },
      interactive: true
    });
    cancelled.confirm.mockResolvedValue(false);
    expect(
      await cancelled.run(['upgrade', '4102', '--plan-id', '2201'], {
        json: false
      })
    ).toContain('Cancelled; nothing changed.');
    expect(cancelled.notebooks.updatePlan).not.toHaveBeenCalled();

    const missing = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    await expect(
      missing.run(['upgrade', '4102', '--plan-id', '999', '--force'])
    ).rejects.toMatchObject({ code: 'USAGE' });

    const badPrice = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    await expect(
      badPrice.run([
        'upgrade',
        '4102',
        '--plan-id',
        '2201',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '9999',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('tir vm vpc state and errors', () => {
  it('does nothing when already on the VPC and its status is unknown', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({ tir_vpc: { status: null, vpc_id: 12 } })
      }
    });
    const result = await harness.run([
      'vpc',
      'attach',
      '4102',
      '--vpc-id',
      '12'
    ]);
    expect(harness.vpc.attachResource).not.toHaveBeenCalled();
    expect(result).toMatchObject({ done_ids: [], status: '' });
  });

  it('attaches to a stopped VM without a subnet and without warnings', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    harness.vpc.getVpc.mockResolvedValue({
      available_ips: 10,
      cidr: '172.16.0.0/24',
      id: 12,
      name: 'backend',
      status: 'Active',
      subnets: null
    });
    const result = await harness.run([
      'vpc',
      'attach',
      '4102',
      '--vpc-id',
      '12'
    ]);
    expect(harness.vpc.attachResource).toHaveBeenCalledWith(12, {
      resource_id: 4102,
      resource_type: 'vm'
    });
    expect(result).not.toHaveProperty('warnings');
  });

  it('cancels an attach on a running VM', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['vpc', 'attach', '4102', '--vpc-id', '12'],
      {
        json: false
      }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.vpc.attachResource).not.toHaveBeenCalled();
  });

  it('waits for a stopped attach to settle', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'stopped' },
          {
            status: 'ready',
            tir_vpc: { status: 'Attached', vpc_id: 12 },
            vpc_private_ip: '192.168.0.9'
          }
        )
      }
    });
    const result = await harness.run([
      'vpc',
      'attach',
      '4102',
      '--vpc-id',
      '12',
      '--wait',
      '--wait-timeout',
      '2s'
    ]);
    expect(result).toMatchObject({ done_ids: [12], private_ip: '192.168.0.9' });
  });

  it('detaches from a stopped VM and waits for the private network', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'stopped', tir_vpc: { status: 'Attached', vpc_id: 12 } },
          {
            status: 'ready',
            tir_vpc: null,
            vpc_private_ip: '192.168.0.9'
          }
        )
      }
    });
    const result = await harness.run([
      'vpc',
      'detach',
      '4102',
      '--vpc-id',
      '12',
      '--force',
      '--wait',
      '--wait-timeout',
      '2s'
    ]);
    expect(result).toMatchObject({ done_ids: [12] });
    expect(result).not.toHaveProperty('warnings');
  });

  it('cancels a detach on a stopped and on a running VM', async () => {
    const stopped = await createHarness({
      interactive: true,
      notebooks: {
        getNotebook: readsOf({
          status: 'stopped',
          tir_vpc: { status: 'Attached', vpc_id: 12 }
        })
      }
    });
    stopped.confirm.mockResolvedValue(false);
    expect(
      await stopped.run(['vpc', 'detach', '4102', '--vpc-id', '12'], {
        json: false
      })
    ).toContain('Cancelled; nothing changed.');
    expect(stopped.vpc.detachResource).not.toHaveBeenCalled();

    const running = await createHarness({
      interactive: true,
      notebooks: {
        getNotebook: readsOf({
          status: 'ready',
          tir_vpc: { status: 'Attached', vpc_id: 12 }
        })
      }
    });
    running.confirm.mockResolvedValue(false);
    await running.run(['vpc', 'detach', '4102', '--vpc-id', '12'], {
      json: false
    });
    expect(running.confirm).toHaveBeenCalledWith(
      expect.stringContaining('This restarts the VM.')
    );
  });

  it('times out a detach wait', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          status: 'stopped',
          tir_vpc: { status: 'Attached', vpc_id: 12 }
        })
      }
    });
    await expect(
      harness.run([
        'vpc',
        'detach',
        '4102',
        '--vpc-id',
        '12',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      message: 'VM 4102 is still detaching from its VPC.'
    });
  });

  it('passes a raw attach error and maps not-found and region errors', async () => {
    const generic = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    generic.vpc.attachResource.mockRejectedValue(new Error('boom'));
    await expect(
      generic.run(['vpc', 'attach', '4102', '--vpc-id', '12'])
    ).rejects.toThrow('boom');

    const missing = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    missing.vpc.attachResource.mockRejectedValue(
      new AppError('Not Found', {
        code: 'API_REQUEST_FAILED',
        httpStatus: 404
      })
    );
    await expect(
      missing.run(['vpc', 'attach', '4102', '--vpc-id', '12'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    const region = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    region.vpc.attachResource.mockRejectedValue(
      apiError('VPC is not available in this region', 412)
    );
    await expect(
      region.run(['vpc', 'attach', '4102', '--vpc-id', '12'])
    ).rejects.toMatchObject({ code: 'TIR_VM_VPC_UNAVAILABLE' });

    const sameRegion = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    sameRegion.vpc.attachResource.mockRejectedValue(
      apiError('resource and the VPC must be in the same region', 400)
    );
    await expect(
      sameRegion.run(['vpc', 'attach', '4102', '--vpc-id', '12'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('maps a detach that is no longer attached', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          status: 'stopped',
          tir_vpc: { status: 'Attached', vpc_id: 12 }
        })
      }
    });
    harness.vpc.detachResource.mockRejectedValue(
      apiError('VM is not attached to this VPC', 400)
    );
    await expect(
      harness.run(['vpc', 'detach', '4102', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_VM_VPC_NOT_ATTACHED' });
  });

  it('still waits for an already-deleting VM without reserving its IP', async () => {
    const harness = await createHarness({
      notebooks: {
        deleteNotebook: vi.fn(() =>
          Promise.reject(apiError('VM is already being deleted.', 400))
        ),
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(VM)
          .mockRejectedValue(apiError('gone', 404))
      }
    });
    expect(
      await harness.run([
        'delete',
        '4102',
        '--force',
        '--wait',
        '--wait-timeout',
        '2s'
      ])
    ).toMatchObject({
      cancelled: false,
      reserved_public_ip: null,
      waited: true
    });
  });

  it('falls back to the plain status while waiting', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { progress: null, status: 'stopped' },
          { progress: null, status: 'waiting' },
          { progress: null, status: 'ready' }
        )
      }
    });
    await harness.run(['start', '4102', '--wait', '--wait-timeout', '2s']);
    expect(harness.stderr.buffer).toContain('VM 4102: waiting');
  });
});
