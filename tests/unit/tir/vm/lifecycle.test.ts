import { AppError } from '../../../../src/core/errors.js';
import { VM, createHarness, failureOf, readsOf } from './harness.js';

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

describe('tir vm list and get', () => {
  it('lists VMs only, with VM details in the get view', async () => {
    const harness = await createHarness();

    expect(await harness.run(['list'])).toMatchObject({
      action: 'list',
      items: [{ id: 4102, status: 'ready' }]
    });
    expect(harness.notebooks.listNotebooks).toHaveBeenCalledWith(
      'vm',
      undefined
    );

    await harness.run(['list', '--status', 'saving_image,ready']);
    expect(harness.notebooks.listNotebooks).toHaveBeenLastCalledWith(
      'vm',
      'Saving Image,ready'
    );

    await harness.run(['list', '--status', 'pending']);
    expect(harness.notebooks.listNotebooks).toHaveBeenLastCalledWith(
      'vm',
      'Pending'
    );

    const output = await harness.run(['get', '4102'], { json: false });
    expect(output).toContain('Status: Running');
    expect(output).toContain('Private IP: 192.168.0.9');
    expect(output).toContain('the project private network');
    expect(output).toContain('SSH: ssh root@203.0.113.24');
  });

  it('refuses a container id on a VM command', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ kind: 'container' }) }
    });

    await expect(harness.run(['get', '4102'])).rejects.toMatchObject({
      code: 'TIR_IS_CONTAINER',
      exitCode: 1
    });
  });

  it('shows the launch stage, reason and recovery mode', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          progress: {
            can_relaunch: true,
            message: 'Starting your VM',
            percent: 72,
            reason: 'No capacity',
            stage: 'booting'
          },
          rescue_mode: true
        })
      }
    });

    const output = await harness.run(['get', '4102'], { json: false });
    expect(output).toContain('Stage: booting (72%)');
    expect(output).toContain('Reason: No capacity');
    expect(output).toContain('Recovery mode: on');
  });
});

describe('tir vm lifecycle', () => {
  it('does nothing on a running VM, and stops without a prompt', async () => {
    const started = await createHarness();
    expect(await started.run(['start', '4102'])).toMatchObject({
      action: 'start',
      changed: false
    });
    expect(started.notebooks.runAction).not.toHaveBeenCalled();

    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          {},
          { status: 'terminating' },
          { status: 'stopped' }
        )
      }
    });
    const stopped = await harness.run(['stop', '4102', '--wait']);
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(stopped).toMatchObject({
      action: 'stop',
      cancelled: false,
      changed: true,
      item: { status: 'stopped' },
      waited: true
    });
  });

  it('asks before a stop erases local NVMe, and honours --force', async () => {
    const declined = await createHarness({
      notebooks: { getNotebook: readsOf({ node_local_storage: 500 }) },
      interactive: true
    });
    declined.confirm.mockResolvedValue(false);
    expect(await declined.run(['stop', '4102'], { json: false })).toBe(
      'Cancelled; nothing changed.\n'
    );
    expect(declined.confirm).toHaveBeenCalledWith(
      'Stop VM 4102? Its local NVMe storage at /mnt/local is erased.'
    );
    expect(declined.notebooks.runAction).not.toHaveBeenCalled();

    const script = await createHarness({
      notebooks: { getNotebook: readsOf({ node_local_storage: 500 }) }
    });
    await expect(script.run(['stop', '4102'])).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED'
    });
    expect(script.notebooks.runAction).not.toHaveBeenCalled();
    expect(await script.run(['stop', '4102', '--force'])).toMatchObject({
      action: 'stop',
      cancelled: false,
      changed: true
    });
  });

  it('refuses to restart a stopped VM, and waits one interval on a restart', async () => {
    const stopped = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    await expect(stopped.run(['restart', '4102'])).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING',
      exitCode: 1
    });
    expect(stopped.notebooks.runAction).not.toHaveBeenCalled();

    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          {},
          { progress: { ...VM.progress, stage: 'restarting' } },
          { progress: { ...VM.progress, stage: 'ready' } }
        )
      }
    });
    expect(await harness.run(['restart', '4102', '--wait'])).toMatchObject({
      action: 'restart',
      changed: true,
      item: { status: 'ready' },
      waited: true
    });
  });

  it('names the charge of keeping the public IP', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['delete', '4102', '--reserve-public-ip'])
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        expect.stringContaining(
          'Keeping its public IP 203.0.113.24 charges one month now and is billed monthly until you release it.'
        )
      ]
    });
    expect(harness.notebooks.deleteNotebook).not.toHaveBeenCalled();
  });

  it('deletes with the public IP kept, waiting until the VM is gone', async () => {
    let reads = 0;
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() => {
          reads += 1;
          if (reads === 1) {
            return Promise.resolve(VM);
          }
          return Promise.reject(
            new AppError('Bad Request', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 404
            })
          );
        })
      }
    });

    const result = await harness.run([
      'delete',
      '4102',
      '--reserve-public-ip',
      '--force',
      '--wait'
    ]);

    expect(result).toEqual({
      action: 'delete',
      cancelled: false,
      reserved_public_ip: '203.0.113.24',
      vm_id: 4102,
      waited: true
    });
    expect(harness.notebooks.deleteNotebook).toHaveBeenCalledWith(4102, true);
  });

  it('refuses to relaunch a VM that cannot be relaunched', async () => {
    const harness = await createHarness();

    await expect(harness.run(['relaunch', '4102'])).rejects.toMatchObject({
      code: 'TIR_VM_NOT_RELAUNCHABLE',
      exitCode: 1
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('relaunches a stuck launch', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { progress: { ...VM.progress, can_relaunch: true } },
          { status: 'queuing' },
          { status: 'ready' }
        )
      }
    });

    expect(await harness.run(['relaunch', '4102', '--wait'])).toMatchObject({
      action: 'relaunch',
      changed: true,
      waited: true
    });
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(4102, 'relaunch');
  });
});

describe('tir vm plan and billing changes', () => {
  it('refuses upgrade while running, on a committed VM, and asks when stopped', async () => {
    const running = await createHarness();
    await expect(
      running.run(['upgrade', '4102', '--plan-id', '2201', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_VM_NOT_STOPPED', exitCode: 1 });

    const committed = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });
    await expect(
      committed.run(['upgrade', '4102', '--plan-id', '2201'])
    ).rejects.toMatchObject({ code: 'TIR_VM_COMMITTED', exitCode: 1 });

    const stopped = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'stopped' },
          { status: 'stopped' },
          { status: 'ready' }
        )
      }
    });
    const refused = await failureOf(
      stopped.run(['upgrade', '4102', '--plan-id', '2201'])
    );
    expect(refused).toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        expect.stringContaining('billed at 210 INR per VM per hour. Continue?')
      ],
      exitCode: 2
    });

    const upgraded = await stopped.run([
      'upgrade',
      '4102',
      '--plan-id',
      '2201',
      '--force',
      '--wait'
    ]);
    expect(upgraded).toMatchObject({
      action: 'upgrade',
      changed: true,
      waited: true
    });
    expect(stopped.notebooks.updatePlan).toHaveBeenCalledWith(4102, {
      sku_item_price_id: 2201
    });
  });

  it('does not write when the plan is already selected', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });

    expect(
      await harness.run(['upgrade', '4102', '--plan-id', '1565'])
    ).toMatchObject({ action: 'upgrade', changed: false });
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();
  });

  it('renames after checking VMs and containers', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['update', '4102', '--name', 'web-2'])
    ).toMatchObject({
      action: 'update',
      change: 'name',
      changed: true
    });
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(4102, 'rename', {
      name: 'web-2'
    });
  });

  it('converts an hourly VM with the current plan committed id', async () => {
    const harness = await createHarness();

    await harness.run([
      'update',
      '4102',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--force'
    ]);

    expect(harness.notebooks.updatePlan).toHaveBeenCalledWith(4102, {
      committed_instance_policy: 'auto_renew',
      next_sku_item_price_id: 2699,
      sku_item_price_id: 2699
    });
  });

  it('changes the end-of-term action on a committed VM', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });

    // Only a move to delete asks first.
    const change = ['update', '4102', '--post-commit-behavior', 'delete'];
    await expect(harness.run(change)).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED'
    });
    const asked = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });
    asked.confirm.mockResolvedValue(false);
    expect(await asked.run(change, { json: false })).toContain('ancelled');
    expect(asked.confirm).toHaveBeenCalledWith(
      expect.stringMatching(
        /^VM 4102 will be deleted when its committed term ends.*Continue\?$/
      )
    );
    expect(asked.notebooks.updatePlan).not.toHaveBeenCalled();

    await harness.run([...change, '--force']);

    expect(harness.notebooks.updatePlan).toHaveBeenCalledWith(4102, {
      committed_instance_policy: 'auto_terminate',
      sku_item_price_id: 2699
    });
  });

  it('refuses more than one change and end-of-term on an hourly VM', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'update',
        '4102',
        '--name',
        'a1',
        '--post-commit-behavior',
        'delete'
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      harness.run(['update', '4102', '--post-commit-behavior', 'delete'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
  });

  it('says a refused disk resize changed nothing', async () => {
    const harness = await createHarness();
    harness.notebooks.resizeDisk.mockRejectedValueOnce(
      new AppError('Precondition Failed', {
        apiErrors: 'VM Disk Size updation failed',
        code: 'API_REQUEST_FAILED',
        exitCode: 1,
        httpStatus: 412
      })
    );
    await expect(
      harness.run(['resize', '4102', '--disk', '500'])
    ).rejects.toMatchObject({
      code: 'TIR_DISK_RESIZE_FAILED',
      exitCode: 1,
      message:
        'E2E could not change the disk size. The saved size and price stay the same.'
    });
  });

  it('grows the disk and refuses a smaller one', async () => {
    const harness = await createHarness();

    const result = await harness.run(['resize', '4102', '--disk', '100']);
    expect(harness.notebooks.resizeDisk).toHaveBeenCalledWith(4102, 100);
    expect(result).toMatchObject({
      action: 'resize',
      changed: true,
      disk_size_gb: 100,
      warnings: [
        'The new size can take a few minutes to show inside the VM.',
        'Storage above the 30 GB included with this plan is billed per GB per 720-hour month.'
      ]
    });

    expect(await harness.run(['resize', '4102', '--disk', '30'])).toMatchObject(
      { changed: false }
    );
    await expect(
      harness.run(['resize', '4102', '--disk', '20'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('applies the guard order and its recovery-mode exemptions', async () => {
    const locked = await createHarness({
      notebooks: { getNotebook: readsOf({ is_actions_disabled: true }) }
    });
    await expect(locked.run(['start', '4102'])).rejects.toMatchObject({
      code: 'TIR_LOCKED',
      exitCode: 1
    });

    const rescue = await createHarness({
      notebooks: { getNotebook: readsOf({ rescue_mode: true }) }
    });
    await expect(rescue.run(['restart', '4102'])).rejects.toMatchObject({
      code: 'TIR_VM_RECOVERY_MODE',
      exitCode: 1
    });

    const start = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { rescue_mode: true, status: 'stopped' },
          {},
          { status: 'ready' }
        )
      }
    });
    expect(await start.run(['start', '4102'])).toMatchObject({
      action: 'start',
      changed: true
    });
  });

  it('reports a failed launch with its reason and a relaunch hint', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'stopped' },
          {
            progress: {
              can_relaunch: true,
              message: null,
              percent: 40,
              reason: 'We could not start your VM.',
              stage: 'failed'
            },
            status: 'error'
          }
        )
      }
    });

    const error = await failureOf(harness.run(['start', '4102', '--wait']));
    expect(error).toMatchObject({
      code: 'TIR_VM_FAILED',
      exitCode: 1,
      message: expect.stringContaining('We could not start your VM.') as string,
      suggestion: expect.stringContaining('vm relaunch 4102') as string
    });
  });
});

describe('tir vm wait wording and guards', () => {
  it('keeps the create wording for a boot that does not finish', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({ status: 'stopped' }, { status: 'waiting' })
      }
    });

    const error = await failureOf(
      harness.run(['start', '4102', '--wait', '--wait-timeout', '1s'])
    );

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      message: 'VM 4102 still exists and is billed.'
    });
    expect(JSON.stringify(error)).toContain(
      'A VM waiting for capacity can take hours to start.'
    );
  });

  it('uses its own wording when a delete wait times out', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({}) }
    });

    const error = await failureOf(
      harness.run([
        'delete',
        '4102',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      message: 'VM 4102 is still being deleted.'
    });
    const text = JSON.stringify(error);
    expect(text).toContain('Billing stopped when the delete began.');
    expect(text).not.toContain('waiting for capacity');
  });

  it('notes on stderr when the VM is already being deleted', async () => {
    const harness = await createHarness({
      notebooks: {
        deleteNotebook: vi.fn(() =>
          Promise.reject(
            new AppError('Bad Request', {
              apiErrors: 'VM is already being deleted.',
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });

    expect(await harness.run(['delete', '4102', '--force'])).toMatchObject({
      action: 'delete',
      cancelled: false
    });
    expect(harness.stderr.buffer).toContain(
      'VM 4102 is already being deleted.'
    );
  });

  it('uses its own wording when a VPC wait times out', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          {},
          {
            status: 'ready',
            tir_vpc: {
              ip_address: '172.16.0.9',
              status: 'Attaching',
              vpc_id: 12
            }
          }
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'vpc',
        'attach',
        '4102',
        '--vpc-id',
        '12',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      message: 'VM 4102 is still attaching to its VPC.'
    });
    const text = JSON.stringify(error);
    expect(text).toContain('to see the VPC status');
    expect(text).not.toContain('waiting for capacity');
  });

  it('passes a raw 400 from the VPC attach through', async () => {
    const harness = await createHarness();
    harness.vpc.attachResource.mockRejectedValue(
      new AppError('Bad Request', {
        apiErrors: '{"detail":"invalid subnet"}',
        code: 'API_REQUEST_FAILED',
        httpStatus: 400
      })
    );

    await expect(
      harness.run(['vpc', 'attach', '4102', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 1 });
  });

  it('lets VPC attach ignore the lock and abuse flag but not recovery mode', async () => {
    const allowed = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          is_actions_disabled: true,
          is_internet_blocked: true
        })
      }
    });
    expect(
      await allowed.run(['vpc', 'attach', '4102', '--vpc-id', '12', '--force'])
    ).toMatchObject({ action: 'vpc-attach', done_ids: [12] });
    expect(allowed.vpc.attachResource).toHaveBeenCalled();

    const rescue = await createHarness({
      notebooks: { getNotebook: readsOf({ rescue_mode: true }) }
    });
    await expect(
      rescue.run(['vpc', 'attach', '4102', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_VM_RECOVERY_MODE', exitCode: 1 });
    expect(rescue.vpc.attachResource).not.toHaveBeenCalled();
  });

  it('refuses start on an abuse-flagged VM but still stops it', async () => {
    const blocked = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          is_internet_blocked: true,
          status: 'stopped'
        })
      }
    });
    await expect(blocked.run(['start', '4102'])).rejects.toMatchObject({
      code: 'TIR_BLOCKED',
      exitCode: 1
    });
    expect(blocked.notebooks.runAction).not.toHaveBeenCalled();

    const stop = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { is_internet_blocked: true, status: 'ready' },
          { is_internet_blocked: true, status: 'stopped' }
        )
      }
    });
    expect(await stop.run(['stop', '4102', '--wait'])).toMatchObject({
      action: 'stop',
      cancelled: false,
      changed: true
    });
  });

  it('waits out a short stopped spell on an upgrade and fails after four reads', async () => {
    const recovered = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'stopped' },
          { status: 'stopped' },
          { status: 'stopped' },
          { status: 'stopped' },
          { status: 'ready' }
        )
      }
    });
    expect(
      await recovered.run([
        'upgrade',
        '4102',
        '--plan-id',
        '2201',
        '--force',
        '--wait'
      ])
    ).toMatchObject({ action: 'upgrade', changed: true, waited: true });

    const stuck = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'stopped' },
          { status: 'stopped' },
          { status: 'stopped' },
          { status: 'stopped' },
          { status: 'stopped' }
        )
      }
    });
    const error = await failureOf(
      stuck.run(['upgrade', '4102', '--plan-id', '2201', '--force', '--wait'])
    );
    expect(error).toMatchObject({ code: 'TIR_VM_FAILED', exitCode: 1 });
  });
});
