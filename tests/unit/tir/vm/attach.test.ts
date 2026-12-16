import { AppError } from '../../../../src/core/errors.js';
import { VM, createHarness, failureOf, readsOf } from './harness.js';

describe('tir vm ssh-key and security groups', () => {
  it('adds key text and verifies the key landed', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'ssh-key',
      'attach',
      '4102',
      '--ssh-key-id',
      '701'
    ]);

    expect(harness.notebooks.updateSshKeys).toHaveBeenCalledWith(4102, {
      ssh_keys_to_add: ['ssh-ed25519 AAAA laptop']
    });
    expect(harness.notebooks.getNotebook).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      action: 'ssh-key-attach',
      done_ids: [701],
      ssh_key_ids: [701],
      vm_id: 4102
    });
  });

  it('refuses keys without a security group and outside running/stopped', async () => {
    const noGroup = await createHarness();
    noGroup.notebooks.listSecurityGroups.mockResolvedValue([]);
    await expect(
      noGroup.run(['ssh-key', 'attach', '4102', '--ssh-key-id', '701'])
    ).rejects.toMatchObject({ code: 'TIR_VM_NO_SECURITY_GROUP', exitCode: 1 });

    const busy = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'waiting' }) }
    });
    await expect(
      busy.run(['ssh-key', 'attach', '4102', '--ssh-key-id', '701'])
    ).rejects.toMatchObject({ code: 'TIR_VM_BUSY', exitCode: 1 });
    expect(busy.notebooks.updateSshKeys).not.toHaveBeenCalled();
  });

  it('asks before detaching a key', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['ssh-key', 'detach', '4102', '--ssh-key-id', '701'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(harness.notebooks.updateSshKeys).not.toHaveBeenCalled();

    const result = await harness.run([
      'ssh-key',
      'detach',
      '4102',
      '--ssh-key-id',
      '701',
      '--force'
    ]);
    expect(harness.notebooks.updateSshKeys).toHaveBeenCalledWith(4102, {
      ssh_keys_to_remove: ['ssh-ed25519 AAAA laptop']
    });
    expect(result).toMatchObject({ done_ids: [701] });
  });

  it('refuses a detach while the VM is waiting, before asking', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'waiting' }) }
    });

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'detach',
        '4102',
        '--ssh-key-id',
        '701',
        '--force'
      ])
    );

    expect(error).toMatchObject({ code: 'TIR_VM_BUSY', exitCode: 1 });
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(harness.notebooks.updateSshKeys).not.toHaveBeenCalled();
  });

  it('lists groups and attaches at most five in one call', async () => {
    const harness = await createHarness();

    const listed = await harness.run(['security-group', 'list', '4102']);
    expect(listed).toMatchObject({
      action: 'security-group-list',
      items: [{ id: 11442, name: 'default-ssh', ssh_port_open: true }]
    });

    const attach = (...ids: string[]): string[] => [
      'security-group',
      'attach',
      '4102',
      ...ids.flatMap((id) => ['--security-group-id', id])
    ];
    await expect(
      harness.run(attach('1', '2', '3', '4', '5', '6'))
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Attach at most 5 security groups in one call.'
    });
    expect(harness.notebooks.attachSecurityGroups).not.toHaveBeenCalled();

    await harness.run(attach('1', '2', '3', '4', '5'));
    expect(harness.notebooks.attachSecurityGroups.mock.calls).toEqual([
      [4102, [1, 2, 3, 4, 5]]
    ]);
  });

  it('stops a multi-id detach at the first failure with the ids already done', async () => {
    let call = 0;
    const harness = await createHarness({
      notebooks: {
        detachSecurityGroup: vi.fn(() => {
          call += 1;
          return call === 1
            ? Promise.resolve()
            : Promise.reject(
                new AppError('Precondition Failed', {
                  apiErrors: 'At least one security group must be attached.',
                  code: 'API_REQUEST_FAILED',
                  exitCode: 1,
                  httpStatus: 412
                })
              );
        })
      }
    });

    const error = await failureOf(
      harness.run([
        'security-group',
        'detach',
        '4102',
        '--security-group-id',
        '11',
        '--security-group-id',
        '12',
        '--force'
      ])
    );

    expect(error).toMatchObject({ code: 'API_REQUEST_FAILED', doneIds: [11] });
  });

  it('skips a group already attached without posting', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'security-group',
      'attach',
      '4102',
      '--security-group-id',
      '11442'
    ]);
    expect(harness.notebooks.attachSecurityGroups).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      action: 'security-group-attach',
      done_ids: []
    });
  });

  it('reports the groups that landed when a chunk fails', async () => {
    let reads = 0;
    const harness = await createHarness({
      notebooks: {
        listSecurityGroups: vi.fn(() => {
          reads += 1;
          return Promise.resolve(
            reads === 1
              ? []
              : [
                  { id: 1, name: 'web' },
                  { id: 2, name: 'db' }
                ]
          );
        }),
        attachSecurityGroups: vi.fn(() =>
          Promise.reject(
            new AppError('Bad Request', {
              apiErrors: 'Security group addition failed',
              code: 'API_REQUEST_FAILED',
              exitCode: 1,
              httpStatus: 400
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'security-group',
        'attach',
        '4102',
        '--security-group-id',
        '1',
        '--security-group-id',
        '2',
        '--security-group-id',
        '3'
      ])
    );

    expect(error).toMatchObject({
      code: 'API_REQUEST_FAILED',
      doneIds: [1, 2]
    });
  });

  it('leaves groups that were already attached out of done ids on a failure', async () => {
    let reads = 0;
    const harness = await createHarness({
      notebooks: {
        listSecurityGroups: vi.fn(() => {
          reads += 1;
          return Promise.resolve(
            reads === 1
              ? [{ id: 9, name: 'ssh' }]
              : [
                  { id: 9, name: 'ssh' },
                  { id: 1, name: 'web' }
                ]
          );
        }),
        attachSecurityGroups: vi.fn(() =>
          Promise.reject(
            new AppError('Bad Request', {
              apiErrors: 'Security group addition failed',
              code: 'API_REQUEST_FAILED',
              exitCode: 1,
              httpStatus: 400
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'security-group',
        'attach',
        '4102',
        '--security-group-id',
        '9',
        '--security-group-id',
        '1',
        '--security-group-id',
        '2'
      ])
    );

    expect(error).toMatchObject({
      code: 'API_REQUEST_FAILED',
      doneIds: [1]
    });
  });

  it('lists security groups on a rescue or locked VM', async () => {
    const rescue = await createHarness({
      notebooks: { getNotebook: readsOf({ rescue_mode: true }) }
    });
    expect(await rescue.run(['security-group', 'list', '4102'])).toMatchObject({
      action: 'security-group-list',
      items: [{ id: 11442 }]
    });

    const locked = await createHarness({
      notebooks: { getNotebook: readsOf({ is_actions_disabled: true }) }
    });
    expect(await locked.run(['security-group', 'list', '4102'])).toMatchObject({
      action: 'security-group-list',
      items: [{ id: 11442 }]
    });
  });

  it('fails and names a teammate key a detach dropped', async () => {
    const before = {
      ...VM,
      ssh_keys: [
        { label: 'laptop', pk: 701, ssh_key: 'ssh-ed25519 AAAA laptop' },
        { label: 'teammate', pk: 702, ssh_key: 'ssh-ed25519 AAAA teammate' }
      ]
    };
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce({ ...before, ssh_keys: [] })
      }
    });

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'detach',
        '4102',
        '--ssh-key-id',
        '701',
        '--force'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_DROPPED',
      doneIds: [701],
      exitCode: 1
    });
    const text = JSON.stringify(error);
    expect(text).toContain('702');
    expect(text).toContain('Ask the owner of SSH key 702');
    expect(text).not.toContain('ssh-ed25519');
  });

  it('fails when a refused detach drops a teammate key in the rollback', async () => {
    const before = {
      ...VM,
      ssh_keys: [
        { label: 'laptop', pk: 701, ssh_key: 'ssh-ed25519 AAAA laptop' },
        { label: 'teammate', pk: 702, ssh_key: 'ssh-ed25519 AAAA teammate' }
      ]
    };
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce({
            ...before,
            ssh_keys: before.ssh_keys.filter((key) => key.pk !== 702)
          }),
        updateSshKeys: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed: SSH is required', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'detach',
        '4102',
        '--ssh-key-id',
        '701',
        '--force'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_DROPPED',
      doneIds: [],
      exitCode: 1
    });
    expect(JSON.stringify(error)).toContain('Ask the owner of SSH key 702');
  });

  it('reports an unknown detach key before asking and does not re-read', async () => {
    const harness = await createHarness();

    const error = await failureOf(
      harness.run(['ssh-key', 'detach', '4102', '--ssh-key-id', '702'])
    );

    expect(error).toMatchObject({ code: 'TIR_NOT_FOUND' });
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(harness.notebooks.updateSshKeys).not.toHaveBeenCalled();
    expect(harness.notebooks.getNotebook).toHaveBeenCalledTimes(1);
  });

  it('allows an ssh-key change while the VM is terminating', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'terminating' }) }
    });

    expect(
      await harness.run(['ssh-key', 'attach', '4102', '--ssh-key-id', '701'])
    ).toMatchObject({ action: 'ssh-key-attach', cancelled: false });
  });
});

const WITH_RESERVED_IP = {
  reserve_ip: [{ id: 77, ip_address: '203.0.113.77' }]
};

describe('tir vm IP attachments', () => {
  it('refuses to detach a reserved IP the VM does not have', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'reserved-ip',
        'detach',
        '4102',
        '--reserved-ip-id',
        '77',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_RESERVED_IP_NOT_ATTACHED' });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('says what to do when the last IP cannot be detached', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(WITH_RESERVED_IP),
        runAction: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed', {
              apiErrors:
                'If Security Groups are attached, at least one IP (floating or reserved) must be attached.',
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });
    await expect(
      harness.run([
        'reserved-ip',
        'detach',
        '4102',
        '--reserved-ip-id',
        '77',
        '--force'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_VM_LAST_IP',
      suggestion: expect.stringContaining('reserved-ip attach 4102') as string
    });
  });

  it('never sends a reserved-IP detach without ip_type', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(WITH_RESERVED_IP) }
    });

    await harness.run([
      'reserved-ip',
      'detach',
      '4102',
      '--reserved-ip-id',
      '77',
      '--force'
    ]);

    expect(harness.notebooks.runAction).toHaveBeenCalledWith(
      4102,
      'detach_reserve_ip',
      { ip_type: 'reserved', reserved_ip_id: 77 }
    );
  });

  it('asks before releasing the floating IP', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['public-ip', 'detach', '4102'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    await harness.run(['public-ip', 'detach', '4102', '--force']);
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(
      4102,
      'detach_floating_ip',
      { ip_type: 'floating' }
    );
  });
});

describe('tir vm VPC', () => {
  it('asks on a running VM and sends the subnet', async () => {
    const harness = await createHarness();

    const refused = await failureOf(
      harness.run(['vpc', 'attach', '4102', '--vpc-id', '12'])
    );
    expect(refused).toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      exitCode: 2
    });

    const result = await harness.run([
      'vpc',
      'attach',
      '4102',
      '--vpc-id',
      '12',
      '--force'
    ]);
    expect(harness.vpc.attachResource).toHaveBeenCalledWith(12, {
      resource_id: 4102,
      resource_type: 'vm',
      subnet_id: 121
    });
    expect(result).toMatchObject({
      action: 'vpc-attach',
      done_ids: [12],
      private_ip: '192.168.0.9',
      vpc_ids: [12]
    });
  });

  it('does nothing when the VM is already on the VPC', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          tir_vpc: { status: 'Attached', vpc_id: 12, vpc_name: 'backend' }
        })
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
    expect(result).toMatchObject({ done_ids: [], status: 'attached' });
  });

  it('detaches only the VPC the VM is on', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          tir_vpc: { status: 'Attached', vpc_id: 12, vpc_name: 'backend' }
        })
      }
    });

    await expect(
      harness.run(['vpc', 'detach', '4102', '--vpc-id', '13'])
    ).rejects.toMatchObject({ code: 'TIR_VM_VPC_NOT_ATTACHED', exitCode: 1 });

    await harness.run(['vpc', 'detach', '4102', '--vpc-id', '12', '--force']);
    expect(harness.vpc.detachResource).toHaveBeenCalledWith(12, {
      resource_id: 4102,
      resource_type: 'vm'
    });
  });
});

describe('tir vm storage', () => {
  it('hot-plugs a Block dataset without asking and asks for EOS', async () => {
    const block = await createHarness();
    const attached = await block.run([
      'dataset',
      'attach',
      '4102',
      '--dataset-id',
      '65'
    ]);
    expect(block.confirm).not.toHaveBeenCalled();
    expect(block.notebooks.attachDatasets).toHaveBeenCalledWith(4102, [65]);
    expect(attached).not.toHaveProperty('warnings');
    expect(attached).toMatchObject({ cancelled: false });

    const eos = await createHarness();
    await expect(
      eos.run(['dataset', 'attach', '4102', '--dataset-id', '31'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });

    const forced = await eos.run([
      'dataset',
      'attach',
      '4102',
      '--dataset-id',
      '31',
      '--force'
    ]);
    expect(forced).toMatchObject({ warnings: ['This restarts the VM.'] });
    expect(eos.notebooks.attachDatasets).toHaveBeenCalledWith(4102, [31]);
  });

  it('makes two calls for a mixed attach and refuses Filesystem', async () => {
    const mixed = await createHarness();
    await mixed.run([
      'dataset',
      'attach',
      '4102',
      '--dataset-id',
      '65',
      '--dataset-id',
      '31',
      '--force'
    ]);
    expect(mixed.notebooks.attachDatasets.mock.calls).toEqual([
      [4102, [65]],
      [4102, [31]]
    ]);

    const filesystem = await createHarness();
    await expect(
      filesystem.run(['dataset', 'attach', '4102', '--dataset-id', '66'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('asks before any dataset detach and adds the restart line for EOS', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['dataset', 'detach', '4102', '--dataset-id', '31'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(harness.notebooks.attachDatasets).not.toHaveBeenCalled();

    await harness.run([
      'dataset',
      'detach',
      '4102',
      '--dataset-id',
      '31',
      '--force'
    ]);
    expect(harness.notebooks.detachDatasets).toHaveBeenCalledWith(4102, [31]);
  });

  it('asks for SFS on a running VM and sends the mount path', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['sfs', 'attach', '4102', '--sfs-id', '9'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });

    const result = await harness.run([
      'sfs',
      'attach',
      '4102',
      '--sfs-id',
      '9:/shared',
      '--force'
    ]);
    expect(harness.notebooks.mountSfs).toHaveBeenCalledWith(4102, 9, '/shared');
    expect(result).toMatchObject({
      cancelled: false,
      mounts: [{ id: 9, path: '/shared' }],
      sfs_ids: [9],
      warnings: ['This restarts the VM.']
    });
  });

  it('refuses PFS outside Delhi', async () => {
    const harness = await createHarness({ location: 'Chennai' });

    await expect(
      harness.run(['pfs', 'attach', '4102', '--pfs-id', '5'])
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2
    });
    expect(harness.notebooks.mountPfs).not.toHaveBeenCalled();
  });
});

describe('tir vm alerts', () => {
  it('attaches only on a running VM', async () => {
    const stopped = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    await expect(
      stopped.run(['alert', 'attach', '4102', '--alert-id', '14'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING', exitCode: 1 });

    const harness = await createHarness();
    await harness.run(['alert', 'attach', '4102', '--alert-id', '14']);
    expect(harness.notebooks.attachAlert).toHaveBeenCalledWith(4102, 14);
  });

  it('refuses a container alert before any change', async () => {
    const harness = await createHarness();
    harness.alerts.getAlert
      .mockResolvedValueOnce({ id: 14, resource_type_key: 'vm' })
      .mockResolvedValueOnce({ id: 15, resource_type_key: 'notebook' });

    await expect(
      harness.run([
        'alert',
        'attach',
        '4102',
        '--alert-id',
        '14',
        '--alert-id',
        '15'
      ])
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message:
        'Alert 15 watches containers; pick a VM alert from `e2ectl tir alert list --resource-type vm`.'
    });
    expect(harness.notebooks.attachAlert).not.toHaveBeenCalled();
  });

  it('names an alert that does not exist', async () => {
    const harness = await createHarness();
    harness.alerts.getAlert.mockRejectedValueOnce(
      new AppError('Not found', {
        code: 'API_REQUEST_FAILED',
        exitCode: 1,
        httpStatus: 404
      })
    );
    await expect(
      harness.run(['alert', 'attach', '4102', '--alert-id', '16'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Alert 16 was not found in this project and location.'
    });
  });

  it('maps an alert id to its attachment id on detach', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'alert',
      'detach',
      '4102',
      '--alert-id',
      '14',
      '--force'
    ]);

    expect(harness.notebooks.detachAlert).toHaveBeenCalledWith(4102, 501);
    expect(result).toMatchObject({ alert_ids: [14], done_ids: [14] });
  });
});

describe('tir vm reserved IP attach', () => {
  it('attaches an available reserved IP', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'reserved-ip',
        'attach',
        '4102',
        '--reserved-ip-id',
        '77'
      ])
    ).toMatchObject({
      action: 'reserved-ip-attach',
      done_ids: [77],
      reserved_ip_ids: [77],
      vm_id: 4102
    });
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(
      4102,
      'attach_reserve_ip',
      { reserved_ip_id: 77 }
    );
  });

  it('reports a reserved IP attach failure with no ids done', async () => {
    const harness = await createHarness();
    harness.notebooks.runAction.mockRejectedValue(
      new AppError('TIR API request failed', {
        apiErrors: 'attach failed',
        code: 'API_REQUEST_FAILED',
        httpStatus: 400
      })
    );

    await expect(
      harness.run(['reserved-ip', 'attach', '4102', '--reserved-ip-id', '77'])
    ).rejects.toMatchObject({ doneIds: [] });
  });
});
