import { AppError } from '../../../../src/core/errors.js';
import { createHarness, failureOf, NOTEBOOK, readsOf } from './harness.js';

const COMMITTED_SKU = {
  ...NOTEBOOK.sku_details,
  plan: { sku_item_price_id: 2699, sku_type: 'committed' }
};

describe('tir container list and get', () => {
  it('lists containers only, with console labels in the table', async () => {
    const harness = await createHarness();

    const output = await harness.run(['list'], { json: false });

    expect(harness.notebooks.listNotebooks).toHaveBeenCalledWith('container');
    expect(output).toContain('Running');
    expect(output).toContain('GDC.V100-8.120GB');
    expect(output).toContain('Next: e2ectl tir container get <containerId>');
  });

  it('prints list and get as JSON envelopes', async () => {
    const harness = await createHarness();

    expect(await harness.run(['list'])).toMatchObject({
      action: 'list',
      items: [{ id: 4821, status: 'ready' }]
    });
    expect(await harness.run(['get', '4821'])).toMatchObject({
      action: 'get',
      item: { id: 4821, ssh: { command: 'ssh root@203.0.113.10' } }
    });
  });

  it('shows the get view with the lock and NVMe lines', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          is_actions_disabled: true,
          is_internet_blocked: true,
          node_local_storage: 900
        })
      }
    });

    const output = await harness.run(['get', '4821'], { json: false });

    expect(output).toContain('Locked: Actions are locked by E2E Networks.');
    expect(output).toContain('Blocked:');
    expect(output).toContain('900 GB at /mnt/local (erased on stop)');
    expect(output).toContain('SSH: ssh root@203.0.113.10');
  });

  it.each([
    [['get', '4821']],
    [['start', '4821']],
    [['delete', '4821', '--force']]
  ])('refuses a VM id on %j', async (args) => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ kind: 'vm' }) }
    });

    await expect(harness.run(args)).rejects.toMatchObject({
      code: 'TIR_IS_VM',
      exitCode: 1
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
    expect(harness.notebooks.deleteNotebook).not.toHaveBeenCalled();
  });

  it('refuses a bad id before any call', async () => {
    const harness = await createHarness();

    await expect(harness.run(['get', '0'])).rejects.toMatchObject({
      exitCode: 2
    });
    expect(harness.notebooks.getNotebook).not.toHaveBeenCalled();
  });
});

describe('tir container start, stop and restart', () => {
  it.each(['start', 'stop', 'restart'])(
    'refuses %s while the container is saving an image, with no write',
    async (verb) => {
      const harness = await createHarness({
        notebooks: { getNotebook: readsOf({ status: 'Saving Image' }) }
      });

      await expect(harness.run([verb, '4821'])).rejects.toMatchObject({
        code: 'TIR_CONTAINER_SAVING_IMAGE',
        exitCode: 1
      });
      expect(harness.notebooks.runAction).not.toHaveBeenCalled();
    }
  );

  it('refuses to start a stopping container', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'terminating' }) }
    });

    await expect(harness.run(['start', '4821'])).rejects.toMatchObject({
      code: 'TIR_CONTAINER_STOPPING',
      exitCode: 1
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('refuses to restart a queuing container', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'queuing' }) }
    });

    await expect(harness.run(['restart', '4821'])).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING',
      exitCode: 1
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it.each(['ready', 'waiting'])(
    'leaves a %s container alone on start',
    async (status) => {
      const harness = await createHarness({
        notebooks: { getNotebook: readsOf({ status }) }
      });

      expect(await harness.run(['start', '4821'])).toMatchObject({
        action: 'start',
        changed: false,
        container_id: 4821,
        waited: false
      });
      expect(harness.notebooks.runAction).not.toHaveBeenCalled();
      expect(harness.stderr.buffer).toContain('nothing changed');
    }
  );

  it('starts and waits for ready', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'stopped' },
          { status: 'waiting' },
          { status: 'ready' }
        )
      }
    });

    expect(await harness.run(['start', '4821', '--wait'])).toMatchObject({
      changed: true,
      item: { status: 'ready' },
      waited: true
    });
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(4821, 'start');
  });

  it('treats a 412 race on start as already started', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({ status: 'stopped' }, { status: 'waiting' }),
        runAction: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed', {
              apiErrors: 'Container is already started',
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      }
    });

    expect(await harness.run(['start', '4821'])).toMatchObject({
      changed: false
    });
  });

  it('names the spot reclaim and the upgrade way out', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({ status: 'stopped' }),
        runAction: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed', {
              apiErrors:
                "can't start terminated spot instance node. You can upgrade to GPU or CPU plan ",
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      }
    });

    await expect(harness.run(['start', '4821'])).rejects.toMatchObject({
      code: 'TIR_CONTAINER_SPOT_PREEMPTED',
      exitCode: 1,
      suggestion: expect.stringContaining(
        'tir container upgrade 4821'
      ) as string
    });
  });

  it('refuses start and stop on a committed container', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ sku_details: COMMITTED_SKU }) }
    });

    await expect(harness.run(['stop', '4821'])).rejects.toMatchObject({
      code: 'TIR_CONTAINER_COMMITTED'
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('refuses writes on a locked container with no write call', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ is_actions_disabled: true }) }
    });

    await expect(harness.run(['stop', '4821'])).rejects.toMatchObject({
      code: 'TIR_LOCKED',
      exitCode: 1
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('lets stop through an abuse flag, but not start', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ is_internet_blocked: true }) }
    });

    expect(await harness.run(['stop', '4821'])).toMatchObject({
      changed: true
    });
    harness.notebooks.getNotebook.mockResolvedValue({
      ...NOTEBOOK,
      is_internet_blocked: true,
      status: 'stopped'
    });
    await expect(harness.run(['start', '4821'])).rejects.toMatchObject({
      code: 'TIR_BLOCKED'
    });
  });

  it('asks before a stop only when local NVMe would be erased', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ node_local_storage: 900 }) }
    });

    await expect(harness.run(['stop', '4821'])).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED'
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();

    expect(await harness.run(['stop', '4821', '--force'])).toMatchObject({
      cancelled: false,
      changed: true
    });
  });

  it('stops without asking and waits for stopped', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'ready' },
          { status: 'terminating' },
          { status: 'stopped' }
        )
      }
    });

    expect(await harness.run(['stop', '4821', '--wait'])).toMatchObject({
      cancelled: false,
      item: { status: 'stopped' },
      waited: true
    });
  });

  it.each(['stopped', 'terminating'])(
    'leaves a %s container alone on stop',
    async (status) => {
      const harness = await createHarness({
        notebooks: { getNotebook: readsOf({ status }) }
      });

      expect(await harness.run(['stop', '4821'])).toMatchObject({
        cancelled: false,
        changed: false
      });
      expect(harness.notebooks.runAction).not.toHaveBeenCalled();
    }
  );

  it('refuses restart while stopped', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });

    await expect(harness.run(['restart', '4821'])).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING',
      suggestion: expect.stringContaining('tir container start 4821') as string
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('restarts and waits after a first pause', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'ready' },
          { status: 'waiting' },
          { status: 'ready' }
        )
      }
    });

    expect(await harness.run(['restart', '4821', '--wait'])).toMatchObject({
      action: 'restart',
      changed: true,
      waited: true
    });
    expect(harness.stderr.buffer).toContain('Container 4821: waiting');
  });
});

describe('tir container delete', () => {
  it('always asks', async () => {
    const harness = await createHarness();

    await expect(harness.run(['delete', '4821'])).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        'Delete container 4821 (train-1) and its workspace? The workspace cannot be recovered.'
      ]
    });
    expect(harness.notebooks.deleteNotebook).not.toHaveBeenCalled();
  });

  it('says committed time is not refunded for a committed container', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          sku_details: { plan: { sku_type: 'committed' } }
        } as never)
      }
    });

    await expect(harness.run(['delete', '4821'])).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        'Delete container 4821 (train-1) and its workspace? The workspace cannot be recovered, and committed time is not refunded.'
      ]
    });
  });

  it('names the charge of keeping the public IP', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['delete', '4821', '--reserve-public-ip'])
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        expect.stringContaining(
          'Keeping its public IP 203.0.113.10 charges one month now and is billed monthly until you release it.'
        )
      ]
    });
    expect(harness.notebooks.deleteNotebook).not.toHaveBeenCalled();
  });

  it('keeps the public IP when asked', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['delete', '4821', '--reserve-public-ip', '--force'])
    ).toEqual({
      action: 'delete',
      cancelled: false,
      container_id: 4821,
      reserved_public_ip: '203.0.113.10',
      waited: false
    });
    expect(harness.notebooks.deleteNotebook).toHaveBeenCalledWith(4821, true);
  });

  it('reports a wrong typed name as cancelled', async () => {
    const harness = await createHarness({ interactive: true });
    harness.prompt.mockResolvedValue('train');

    expect(await harness.run(['delete', '4821'], { json: false })).toBe(
      'Deletion cancelled.\n'
    );
    expect(harness.notebooks.deleteNotebook).not.toHaveBeenCalled();
  });

  it('deletes once the container name is typed', async () => {
    const harness = await createHarness({ interactive: true });
    harness.prompt.mockResolvedValue('train-1');

    await harness.run(['delete', '4821'], { json: false });
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining('Type the container name to confirm (train-1)')
    );
    expect(harness.notebooks.deleteNotebook).toHaveBeenCalledWith(4821, false);
  });

  it('refuses --reserve-public-ip without a public IP, and while saving an image', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ public_ip: '' }) }
    });

    await expect(
      harness.run(['delete', '4821', '--reserve-public-ip', '--force'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'Container 4821 has no public IP to keep.'
    });

    harness.notebooks.getNotebook.mockResolvedValue({
      ...NOTEBOOK,
      status: 'Saving Image'
    });
    await expect(
      harness.run(['delete', '4821', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_SAVING_IMAGE',
      exitCode: 1
    });
  });
});

describe('tir container resize', () => {
  it('says a refused disk resize changed nothing', async () => {
    const harness = await createHarness();
    harness.notebooks.resizeDisk.mockRejectedValueOnce(
      new AppError('Precondition Failed', {
        apiErrors: 'Container Disk Size updation failed',
        code: 'API_REQUEST_FAILED',
        exitCode: 1,
        httpStatus: 412
      })
    );
    await expect(
      harness.run(['resize', '4821', '--disk', '500'])
    ).rejects.toMatchObject({
      code: 'TIR_DISK_RESIZE_FAILED',
      exitCode: 1,
      message:
        'E2E could not change the disk size. The saved size and price stay the same.'
    });
  });

  it('grows the workspace and warns it takes a while to show', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['resize', '4821', '--disk', '500'])
    ).toMatchObject({
      action: 'resize',
      changed: true,
      disk_size_gb: 500,
      waited: false,
      warnings: [
        'The new size can take a few minutes to show inside the container.',
        'Storage above the 200 GB included with this plan is billed per GB per 720-hour month.'
      ]
    });
    expect(harness.notebooks.resizeDisk).toHaveBeenCalledWith(4821, 500);
  });

  it('still names the included size when the reply omits it', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.resolve({
            ...NOTEBOOK,
            free_disk_size_in_gb: null
          })
        )
      }
    });

    expect(
      await harness.run(['resize', '4821', '--disk', '500'])
    ).toMatchObject({
      warnings: [
        'The new size can take a few minutes to show inside the container.',
        'Storage above the 200 GB included with this plan is billed per GB per 720-hour month.'
      ]
    });
  });

  it('uses the generic storage line when the plan specs are missing too', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.resolve({
            ...NOTEBOOK,
            free_disk_size_in_gb: null,
            sku_details: null
          })
        )
      }
    });

    expect(
      await harness.run(['resize', '4821', '--disk', '500'])
    ).toMatchObject({
      warnings: [
        'The new size can take a few minutes to show inside the container.',
        "Storage above the plan's included size is billed per GB per 720-hour month."
      ]
    });
  });

  it('does nothing for the same size', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['resize', '4821', '--disk', '200'])
    ).toMatchObject({
      changed: false,
      disk_size_gb: 200
    });
    expect(harness.notebooks.resizeDisk).not.toHaveBeenCalled();
  });

  it.each(['100', '1001'])('refuses --disk %s', async (size) => {
    const harness = await createHarness();

    await expect(
      harness.run(['resize', '4821', '--disk', size])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: '--disk must be more than 200 GB and at most 1000 GB.'
    });
    expect(harness.notebooks.resizeDisk).not.toHaveBeenCalled();
  });

  it('falls back to 15000 GB when the account limit cannot be read', async () => {
    const harness = await createHarness({
      notebooks: {
        getDiskSizeLimit: vi.fn(() =>
          Promise.reject(
            new AppError('Forbidden', {
              code: 'TIR_FORBIDDEN',
              httpStatus: 403
            })
          )
        )
      }
    });

    await harness.run(['resize', '4821', '--disk', '5000']);
    expect(harness.notebooks.resizeDisk).toHaveBeenCalledWith(4821, 5000);
  });

  it('names the container when the re-read after the write fails', async () => {
    const reads = readsOf({});
    const harness = await createHarness({ notebooks: { getNotebook: reads } });
    harness.notebooks.resizeDisk.mockImplementation(() => {
      reads.mockRejectedValue(
        new AppError('TIR API request failed', {
          code: 'API_NETWORK_ERROR',
          exitCode: 5
        })
      );
      return Promise.resolve();
    });

    const error = await failureOf(
      harness.run(['resize', '4821', '--disk', '500'])
    );
    expect(error).toMatchObject({ doneIds: [4821], exitCode: 1 });
    expect(harness.stdout.buffer).toBe('');
  });
});

describe('tir container stop and delete edge paths', () => {
  it('reports a declined NVMe stop as cancelled', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf({ node_local_storage: 900 }) }
    });
    harness.confirm.mockResolvedValue(false);

    expect(await harness.run(['stop', '4821'], { json: false })).toContain(
      'Cancelled; nothing changed.'
    );
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it.each([
    [
      400,
      'You have reached the maximum limit for reserving IPs.',
      'API_REQUEST_FAILED',
      'no IP was reserved'
    ],
    [
      400,
      'VPC IP Attach is currently in progress. Please wait for it to complete.',
      'TIR_WRITE_UNCERTAIN',
      'e2ectl tir reserved-ip list'
    ],
    [
      412,
      'Container deletion failed',
      'TIR_WRITE_UNCERTAIN',
      'e2ectl tir reserved-ip list'
    ],
    [400, 'Disable rescue mode first.', 'API_REQUEST_FAILED', undefined],
    [
      400,
      'Save Image operation is currently in progress. Please wait for it to complete.',
      'API_REQUEST_FAILED',
      undefined
    ]
  ])(
    'says whether the IP can be billed when a delete fails: %i %s',
    async (httpStatus, apiErrors, code, hint) => {
      const harness = await createHarness();
      harness.notebooks.deleteNotebook.mockRejectedValue(
        new AppError('TIR API request failed', {
          apiErrors,
          code: 'API_REQUEST_FAILED',
          httpStatus
        })
      );

      await expect(
        harness.run(['delete', '4821', '--reserve-public-ip', '--force'])
      ).rejects.toMatchObject({
        code,
        suggestion:
          hint === undefined
            ? undefined
            : (expect.stringContaining(hint) as unknown)
      });
    }
  );

  it('passes a plain delete failure through', async () => {
    const harness = await createHarness();
    harness.notebooks.deleteNotebook.mockRejectedValue(
      new AppError('TIR API request failed', {
        apiErrors: 'nope',
        code: 'API_REQUEST_FAILED',
        httpStatus: 500
      })
    );

    await expect(
      harness.run(['delete', '4821', '--force'])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED', httpStatus: 500 });
  });
});
