import { createHarness, failureOf, NOTEBOOK, readsOf } from './harness.js';

const COMMITTED = {
  committed_info: {
    end_date: '2027-01-03T09:35:18Z',
    next_sku_item_price: { plan: { sku_item_price_id: 2699 } },
    updation_policy: 'auto_renew'
  },
  sku_details: {
    ...NOTEBOOK.sku_details,
    plan: { sku_item_price_id: 2699, sku_type: 'committed' }
  }
};

describe('tir container update', () => {
  it.each([
    [['--name', 'a1', '--add-on', 'gradio'], 'Change one thing at a time.'],
    [[], 'Nothing to update.'],
    [
      ['--add-on', 'none', '--add-on', 'gradio'],
      '--add-on none clears the add-ons; do not give others with it.'
    ],
    [
      ['--billing-type', 'hourly'],
      'update converts an hourly container to committed billing only.'
    ]
  ])('refuses %j', async (flags, message) => {
    const harness = await createHarness();

    await expect(
      harness.run(['update', '4821', ...flags])
    ).rejects.toMatchObject({ exitCode: 2, message });
  });

  it('renames after checking the name across containers and VMs', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['update', '4821', '--name', 'train-2'])
    ).toMatchObject({
      action: 'update',
      change: 'name',
      changed: true
    });
    expect(harness.notebooks.listNotebooks).toHaveBeenCalledWith();
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(4821, 'rename', {
      name: 'train-2'
    });
  });

  it('refuses a taken name and skips the same name', async () => {
    const harness = await createHarness();
    harness.notebooks.listNotebooks.mockResolvedValue([
      NOTEBOOK,
      { ...NOTEBOOK, id: 99, kind: 'vm', name: 'vm-a' }
    ]);

    await expect(
      harness.run(['update', '4821', '--name', 'vm-a'])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_NAME_TAKEN',
      exitCode: 1,
      message: 'A container or VM named vm-a already exists in this location.'
    });
    expect(
      await harness.run(['update', '4821', '--name', 'train-1'])
    ).toMatchObject({ changed: false });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it.each([
    ['--name', 'new-name'],
    ['--add-on', 'gradio']
  ])(
    'refuses %s while the container is saving an image, with no write',
    async (flag, value) => {
      const harness = await createHarness({
        notebooks: { getNotebook: readsOf({ status: 'Saving Image' }) }
      });

      await expect(
        harness.run(['update', '4821', flag, value])
      ).rejects.toMatchObject({
        code: 'TIR_CONTAINER_SAVING_IMAGE',
        exitCode: 1
      });
      expect(harness.notebooks.runAction).not.toHaveBeenCalled();
    }
  );

  it.each([
    [['--add-on', 'none'], []],
    [
      ['--add-on', 'tensorboard', '--add-on', 'gradio'],
      ['gradio', 'tensorboard']
    ]
  ])('replaces the add-on set with %j', async (flags, expected) => {
    const harness = await createHarness();

    await harness.run(['update', '4821', ...flags]);
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(
      4821,
      'add_ons_update',
      { add_ons: expected }
    );
  });

  it('leaves the same add-ons alone and refuses them on an image that needs SSH', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['update', '4821', '--add-on', 'tensorboard'])
    ).toMatchObject({ changed: false });
    harness.notebooks.getNotebook.mockResolvedValue({
      ...NOTEBOOK,
      app: { is_ssh_required: true, name: 'base_os' }
    });
    await expect(
      harness.run(['update', '4821', '--add-on', 'gradio'])
    ).rejects.toMatchObject({
      exitCode: 1,
      message: 'This image needs SSH; add-ons are not available.'
    });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('changes the end-of-term action with the current committed id', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });

    await harness.run(['update', '4821', '--post-commit-behavior', 'hourly']);
    expect(harness.notebooks.updatePlan).toHaveBeenCalledWith(4821, {
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 1565,
      sku_item_price_id: 2699
    });

    expect(
      await harness.run([
        'update',
        '4821',
        '--post-commit-behavior',
        'auto-renew'
      ])
    ).toMatchObject({
      changed: false
    });
  });

  it('asks before a container is set to delete itself', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });
    harness.confirm.mockResolvedValue(false);
    const change = ['update', '4821', '--post-commit-behavior', 'delete'];
    expect(await harness.run(change, { json: false })).toContain('ancelled');
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();

    await harness.run([...change, '--force']);
    expect(harness.notebooks.updatePlan).toHaveBeenCalledWith(4821, {
      committed_instance_policy: 'auto_terminate',
      sku_item_price_id: 2699
    });
  });

  it('says to convert first when the container is hourly', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['update', '4821', '--post-commit-behavior', 'delete'])
    ).rejects.toMatchObject({
      exitCode: 2,
      suggestion:
        'Use --billing-type committed --committed-plan-id <id> to convert first.'
    });
  });

  it('asks before converting to committed', async () => {
    const harness = await createHarness();
    const convert = [
      'update',
      '4821',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699'
    ];

    await expect(harness.run(convert)).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED'
    });
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();

    expect(await harness.run([...convert, '--force'])).toMatchObject({
      billing: { committed_plan_id: 2699, post_commit_behavior: 'auto-renew' },
      change: 'billing',
      changed: true,
      waited: false
    });
    expect(harness.notebooks.updatePlan).toHaveBeenCalledWith(4821, {
      committed_instance_policy: 'auto_renew',
      next_sku_item_price_id: 2699,
      sku_item_price_id: 2699
    });
  });

  it('says a stopped container starts on convert, and waits for it', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: {
        getNotebook: readsOf(
          { status: 'stopped' },
          { status: 'waiting' },
          { status: 'ready' }
        )
      }
    });

    await harness.run(
      [
        'update',
        '4821',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--wait'
      ],
      { json: false }
    );
    expect(harness.confirm).toHaveBeenCalledWith(
      'Container 4821 is stopped; converting it also starts it. This charges 52000 INR for 30 days now and is not refunded. At the end of the term it renews and charges again. Continue?'
    );
    expect(harness.stderr.buffer).toContain('Container 4821: ready');
  });

  it('says a terminating container starts on convert, and waits for it', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: {
        getNotebook: readsOf(
          { status: 'terminating' },
          { status: 'waiting' },
          { status: 'ready' }
        )
      }
    });

    await harness.run(
      [
        'update',
        '4821',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--wait'
      ],
      { json: false }
    );
    expect(harness.confirm).toHaveBeenCalledWith(
      'Container 4821 is stopping; converting it also starts it. This charges 52000 INR for 30 days now and is not refunded. At the end of the term it renews and charges again. Continue?'
    );
    expect(harness.stderr.buffer).toContain('Container 4821: ready');
  });

  it('says a failed container starts on convert, and waits for it', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: {
        getNotebook: readsOf(
          { status: 'error' },
          { status: 'waiting' },
          { status: 'ready' }
        )
      }
    });

    await harness.run(
      [
        'update',
        '4821',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--wait'
      ],
      { json: false }
    );
    expect(harness.confirm).toHaveBeenCalledWith(
      'Container 4821 has failed; converting it also starts it. This charges 52000 INR for 30 days now and is not refunded. At the end of the term it renews and charges again. Continue?'
    );
    expect(harness.stderr.buffer).toContain('Container 4821: ready');
  });

  it('refuses to convert a spot or expired container', async () => {
    const convert = [
      'update',
      '4821',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--force'
    ];

    const spot = await createHarness({
      notebooks: {
        getNotebook: readsOf({ is_spot_instance: true, status: 'stopped' })
      }
    });
    await expect(spot.run(convert)).rejects.toMatchObject({
      code: 'TIR_CONTAINER_NOT_CONVERTIBLE',
      exitCode: 1
    });
    expect(spot.notebooks.updatePlan).not.toHaveBeenCalled();

    const expired = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'expired' }) }
    });
    await expect(expired.run(convert)).rejects.toMatchObject({
      code: 'TIR_CONTAINER_NOT_CONVERTIBLE',
      exitCode: 1
    });
    expect(expired.notebooks.updatePlan).not.toHaveBeenCalled();
  });

  it("refuses converting a committed container or to another plan's term", async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });
    const convert = [
      'update',
      '4821',
      '--billing-type',
      'committed',
      '--force'
    ];

    await expect(
      harness.run([...convert, '--committed-plan-id', '2699'])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_COMMITTED',
      exitCode: 1
    });
    harness.notebooks.getNotebook.mockResolvedValue(NOTEBOOK);
    await expect(
      harness.run([...convert, '--committed-plan-id', '2800'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('asks before an image change restarts a running container', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['update', '4821', '--image-version-id', '12'])
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED'
    });
    expect(
      await harness.run([
        'update',
        '4821',
        '--image-version-id',
        '12',
        '--force'
      ])
    ).toMatchObject({
      change: 'image',
      warnings: ['This restarts the container.']
    });
    expect(harness.notebooks.updateImage).toHaveBeenCalledWith(4821, {
      image_type: 'pre-built',
      image_version_id: 12
    });
  });

  it('changes the image of a stopped container without asking', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });

    expect(
      await harness.run(['update', '4821', '--public-image', 'ubuntu:24.04'])
    ).toMatchObject({
      changed: true,
      waited: false
    });
    expect(harness.notebooks.updateImage).toHaveBeenCalledWith(4821, {
      e2e_registry_image_url: 'ubuntu:24.04',
      image_type: 'public'
    });
  });

  it('refuses an image that does not run on the plan', async () => {
    const harness = await createHarness();
    harness.plans.listPlans.mockResolvedValue({ CPU: [] });

    await expect(
      harness.run(['update', '4821', '--image-version-id', '12', '--force'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: "Image version 12 does not run on this container's plan."
    });
    expect(harness.notebooks.updateImage).not.toHaveBeenCalled();
  });
});

describe('tir container upgrade', () => {
  const STOPPED = { status: 'stopped' };

  it('refuses a committed container and names update', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });

    await expect(
      harness.run(['upgrade', '4821', '--plan-id', '1700', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_COMMITTED',
      suggestion: expect.stringContaining(
        'tir container update 4821 --post-commit-behavior'
      ) as string
    });
  });

  it('does nothing for the same plan', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['upgrade', '4821', '--plan-id', '1565'])
    ).toMatchObject({
      cancelled: false,
      changed: false
    });
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();
  });

  it('says to stop a running container first', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['upgrade', '4821', '--plan-id', '1700', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_NOT_STOPPED',
      suggestion: expect.stringContaining(
        'tir container stop 4821 --wait'
      ) as string
    });
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();
  });

  it('names the billable workspace when moving from GPU to CPU', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf(STOPPED) }
    });

    await harness.run(['upgrade', '4821', '--plan-id', '1700'], {
      json: false
    });
    expect(harness.confirm).toHaveBeenCalledWith(
      'Container 4821 moves to plan C3.32GB and starts, billed at 6 INR per container per hour. Its included workspace drops from 200 GB to 30 GB; 170 GB becomes billable. Continue?'
    );
    expect(harness.notebooks.updatePlan).toHaveBeenCalledWith(4821, {
      sku_item_price_id: 1700
    });
  });

  it('warns about reclamation when moving to a spot plan', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf(STOPPED) }
    });

    await harness.run(['upgrade', '4821', '--plan-id', '1600'], {
      json: false
    });
    expect(harness.confirm).toHaveBeenCalledWith(
      'Container 4821 moves to plan SPOT.V100-8.120GB and starts, billed at 30 INR per container per hour. Plan SPOT.V100-8.120GB is a spot plan: E2E can stop this container at any time to reclaim capacity, and a reclaimed spot container cannot be started on a spot plan again. Continue?'
    );
    expect(harness.stderr.buffer).not.toContain('is a spot plan');
  });

  it('prints the spot warning on stderr when --force skips the question', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(STOPPED) }
    });

    await harness.run(['upgrade', '4821', '--plan-id', '1600', '--force']);

    expect(harness.confirm).not.toHaveBeenCalled();
    expect(harness.stderr.buffer).toContain('is a spot plan');
    expect(harness.notebooks.updatePlan).toHaveBeenCalled();
  });

  it('prints the spot warning on stderr for human output with --force', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(STOPPED) }
    });

    await harness.run(['upgrade', '4821', '--plan-id', '1600', '--force'], {
      json: false
    });

    expect(harness.stderr.buffer).toContain('is a spot plan');
  });

  it('names the upfront charge when the new plan is committed', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(STOPPED) }
    });

    const error = await failureOf(
      harness.run([
        'upgrade',
        '4821',
        '--plan-id',
        '1700',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2800'
      ])
    );
    expect(error).toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect((error as { details: string[] }).details[0]).toContain(
      'This charges 3000 INR for 30 days now and is not refunded. At the end of the term it renews and charges again. Continue?'
    );
  });

  it('waits through the stale stopped reads after a plan change', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(STOPPED, STOPPED, STOPPED, { status: 'ready' })
      }
    });

    expect(
      await harness.run([
        'upgrade',
        '4821',
        '--plan-id',
        '1700',
        '--force',
        '--wait'
      ])
    ).toMatchObject({
      changed: true,
      item: { status: 'ready' },
      waited: true
    });
  });

  it('gives up when it stays stopped', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(STOPPED) }
    });

    await expect(
      harness.run(['upgrade', '4821', '--plan-id', '1700', '--force', '--wait'])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_FAILED',
      doneIds: [4821],
      exitCode: 1
    });
  });
});

describe('tir container update edge paths', () => {
  const CONVERT = [
    'update',
    '4821',
    '--billing-type',
    'committed',
    '--committed-plan-id',
    '2699'
  ];

  it('reports a declined billing conversion as cancelled', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);

    expect(await harness.run(CONVERT, { json: false })).toContain(
      'Cancelled; nothing changed.'
    );
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();
  });

  it('reports a declined image change as cancelled with the restart note', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);

    expect(
      await harness.run(['update', '4821', '--image-version-id', '12'], {
        json: false
      })
    ).toContain('Cancelled');
    expect(harness.notebooks.updateImage).not.toHaveBeenCalled();
  });

  it('refuses an image that needs SSH while SSH is off', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ is_ssh_enabled: false }) }
    });

    await expect(
      harness.run(['update', '4821', '--image-version-id', '20', '--force'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'Image version 20 needs SSH, and SSH is off on container 4821.'
    });
    expect(harness.notebooks.updateImage).not.toHaveBeenCalled();
  });

  it('refuses upgrading to the current plan with billing flags', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });

    await expect(
      harness.run([
        'upgrade',
        '4821',
        '--plan-id',
        '1565',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699'
      ])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: "Plan 1565 is already this container's plan."
    });
  });

  it('reports a declined upgrade as cancelled', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    harness.confirm.mockResolvedValue(false);

    expect(
      await harness.run(['upgrade', '4821', '--plan-id', '1700'], {
        json: false
      })
    ).toContain('Cancelled');
    expect(harness.notebooks.updatePlan).not.toHaveBeenCalled();
  });

  it('omits the workspace line when nothing becomes billable', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: {
        getNotebook: readsOf({
          disk_size_in_gb: 30,
          free_disk_size_in_gb: 30,
          sku_details: {
            ...NOTEBOOK.sku_details,
            plan: {
              ...NOTEBOOK.sku_details?.plan,
              sku_item_price_id: 1700
            }
          },
          status: 'stopped'
        })
      }
    });

    await harness.run(['upgrade', '4821', '--plan-id', '1565'], {
      json: false
    });
    expect(harness.confirm.mock.calls[0]?.[0]).not.toContain('billable');
  });

  it('refuses when the current plan is no longer offered', async () => {
    const harness = await createHarness();
    harness.plans.listPlans.mockResolvedValue({ CPU: [], GPU: [] });

    await expect(harness.run([...CONVERT, '--force'])).rejects.toMatchObject({
      code: 'TIR_CONTAINER_PLAN_NOT_OFFERED'
    });
  });

  it('refuses a post-commit move when the hourly plan is gone', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });
    harness.plans.listPlans.mockResolvedValue({ CPU: [], GPU: [] });

    await expect(
      harness.run(['update', '4821', '--post-commit-behavior', 'hourly'])
    ).rejects.toMatchObject({ code: 'TIR_CONTAINER_PLAN_NOT_OFFERED' });
  });

  it('names the container when a plan write fails', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(COMMITTED) }
    });
    harness.notebooks.updatePlan.mockRejectedValue(new Error('boom'));

    await expect(
      harness.run(['update', '4821', '--post-commit-behavior', 'hourly'])
    ).rejects.toThrow('boom');
  });
});
