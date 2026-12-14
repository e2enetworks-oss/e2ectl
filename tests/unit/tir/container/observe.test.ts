import { AppError } from '../../../../src/core/errors.js';
import { createHarness, failureOf, readsOf } from './harness.js';

const SAVED = {
  created_at: '2026-12-05T10:00:00Z',
  created_by: { email: 'someone@example.com' },
  e2e_registry_id: 301,
  e2e_registry_name: 'team-ns',
  id: 55,
  image_name: 'torch-env',
  image_tag: 'v1',
  size: 812.5,
  status: 'Succeeded'
};

describe('tir container log, event and metric list', () => {
  it('reads 1000 lines by default and flattens the cluster reply', async () => {
    const harness = await createHarness();
    harness.notebooks.getLogs.mockResolvedValue([
      {
        container_name: 'notebook',
        logs: ['line one', 'line two'],
        pod_name: 'p-0'
      }
    ]);

    expect(await harness.run(['log', 'list', '4821'])).toEqual({
      action: 'log-list',
      container_id: 4821,
      items: [{ line: 'line one' }, { line: 'line two' }]
    });
    expect(harness.notebooks.getLogs).toHaveBeenCalledWith(4821, {
      lines: 1000
    });

    await harness.run(['log', 'list', '4821', '--seconds', '60']);
    expect(harness.notebooks.getLogs).toHaveBeenLastCalledWith(4821, {
      seconds: 60
    });
  });

  it('refuses --lines with --seconds, and a stopped container', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['log', 'list', '4821', '--lines', '5', '--seconds', '5'])
    ).rejects.toMatchObject({ exitCode: 2 });

    harness.notebooks.getNotebook.mockImplementation(
      readsOf({ status: 'stopped' })
    );
    await expect(harness.run(['log', 'list', '4821'])).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING',
      message: 'Logs are available only while the container is running.'
    });
    expect(harness.notebooks.getLogs).not.toHaveBeenCalled();
  });

  it('lists events as rows', async () => {
    const harness = await createHarness();
    harness.notebooks.getEvents.mockResolvedValue([
      { age: '2m', message: 'Pulling image', reason: 'Pulling', type: 'Normal' }
    ]);

    expect(await harness.run(['event', 'list', '4821'])).toEqual({
      action: 'event-list',
      container_id: 4821,
      items: [
        {
          age: '2m',
          message: 'Pulling image',
          reason: 'Pulling',
          type: 'Normal'
        }
      ]
    });
    expect(
      await harness.run(['event', 'list', '4821'], { json: false })
    ).toContain('Pulling image');
  });

  it('sends 30d as 1mn and turns the figures into numbers', async () => {
    const harness = await createHarness();
    harness.notebooks.getMetrics.mockResolvedValue({
      cpu_metrics: {
        avg_cpu_utilization: '12.5',
        avg_memory_utilization: '',
        uptime: '3600'
      },
      gpu_performance_metrics: {
        avg_memory_bandwidth: '0.25',
        avg_tensor_throughput: '',
        pcie_throughput: '1048576'
      },
      local_storage_metrics: null
    });

    const result = (await harness.run([
      'metric',
      'list',
      '4821',
      '--interval',
      '30d'
    ])) as {
      items: { name: string; unit: string; value: number | null }[];
      interval: string;
    };

    expect(harness.notebooks.getMetrics).toHaveBeenCalledWith(4821, '1mn');
    expect(result.interval).toBe('30d');
    expect(result.items).toEqual([
      { name: 'cpu_utilization', unit: 'percent', value: 12.5 },
      { name: 'memory_utilization', unit: 'percent', value: null },
      { name: 'uptime', unit: 'seconds', value: 3600 },
      { name: 'gpu_memory_bandwidth', unit: 'percent', value: 25 },
      { name: 'gpu_tensor_activity', unit: 'percent', value: null },
      { name: 'gpu_pcie_throughput', unit: 'bytes_per_second', value: 1048576 }
    ]);
    const table = await harness.run(['metric', 'list', '4821'], {
      json: false
    });
    expect(table).toContain('12.5%');
    expect(table).toContain('1h 0m');
    expect(table).toContain('1 MB/s');
    expect(table).not.toContain('memory_utilization');
    expect(table).not.toContain('gpu_tensor_activity');
  });

  it('refuses metrics on a stopped container', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });

    await expect(harness.run(['metric', 'list', '4821'])).rejects.toMatchObject(
      {
        message: 'Metrics are available only while the container is running.'
      }
    );
  });
});

describe('tir container saved-image', () => {
  it('lists saved images without owner fields', async () => {
    const harness = await createHarness();
    harness.notebooks.listSavedImages.mockResolvedValue([SAVED]);

    const result = await harness.run(['saved-image', 'list', '4821']);

    expect(result).toEqual({
      action: 'saved-image-list',
      container_id: 4821,
      items: [
        {
          created_at: '2026-12-05T10:00:00Z',
          id: 55,
          name: 'torch-env',
          registry_id: 301,
          registry_namespace: 'team-ns',
          size_mb: 812.5,
          status: 'succeeded',
          tag: 'v1'
        }
      ]
    });
    expect(JSON.stringify(result)).not.toContain('someone@example.com');
  });

  it('always sends a tag and waits on the list', async () => {
    const harness = await createHarness();
    const replies = [
      [{ ...SAVED, status: 'Building' }],
      [{ ...SAVED, status: 'Pushing' }],
      [SAVED]
    ];
    harness.notebooks.listSavedImages.mockImplementation(() =>
      Promise.resolve(replies.length > 1 ? replies.shift() : replies[0])
    );

    const result = await harness.run([
      'saved-image',
      'create',
      '4821',
      '--name',
      'torch-env',
      '--registry-id',
      '301',
      '--wait'
    ]);

    expect(harness.notebooks.createSavedImage).toHaveBeenCalledWith(4821, {
      image_name: 'torch-env',
      image_tag: 'latest',
      registry_namespace_id: 301
    });
    expect(result).toMatchObject({
      items: [{ id: 55, status: 'succeeded' }],
      waited: true
    });
    expect(harness.stderr.buffer).toContain('Saved image 55: pushing');
  });

  it('reports a failed save with the saved image as done', async () => {
    const harness = await createHarness();
    harness.notebooks.listSavedImages.mockResolvedValue([
      { ...SAVED, status: 'Failed' }
    ]);

    await expect(
      harness.run([
        'saved-image',
        'create',
        '4821',
        '--name',
        'torch-env',
        '--registry-id',
        '301',
        '--wait'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_SAVED_IMAGE_FAILED',
      doneIds: [55],
      exitCode: 1
    });
  });

  it.each([
    [['--name', 'Torch_Env'], 2],
    [['--name', 'torch-env', '--tag', '-v1'], 2]
  ])('refuses %j', async (flags, exitCode) => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'saved-image',
        'create',
        '4821',
        '--registry-id',
        '301',
        ...flags
      ])
    ).rejects.toMatchObject({ exitCode });
  });

  it('saves only a running container', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });

    await expect(
      harness.run([
        'saved-image',
        'create',
        '4821',
        '--name',
        'torch-env',
        '--registry-id',
        '301'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING',
      message: 'Container 4821 must be running.'
    });
    expect(harness.notebooks.createSavedImage).not.toHaveBeenCalled();
  });

  it('restores only an image saved from this container', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['saved-image', 'restore', '4821', '56', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      suggestion: expect.stringContaining(
        '--registry-id and --registry-image'
      ) as string
    });
    expect(harness.notebooks.restoreSavedImage).not.toHaveBeenCalled();
  });

  it.each([
    ['Pushing', 'Saved image 55 is still being saved'],
    ['Failed', 'Saved image 55 has failed'],
    ['Not_found', 'Saved image 55 is missing']
  ])(
    'restores only a saved image that has succeeded (%s)',
    async (status, problem) => {
      const harness = await createHarness();
      harness.notebooks.listSavedImages.mockResolvedValue([
        { ...SAVED, status }
      ]);

      await expect(
        harness.run(['saved-image', 'restore', '4821', '55', '--force'])
      ).rejects.toMatchObject({
        code: 'TIR_CONTAINER_SAVED_IMAGE_NOT_READY',
        exitCode: 1,
        message: `${problem}; restore it once it has succeeded.`
      });
      expect(harness.notebooks.restoreSavedImage).not.toHaveBeenCalled();
      expect(harness.confirm).not.toHaveBeenCalled();
    }
  );

  it.each(['Building', 'Pushing'])(
    'refuses to delete a saved image that is still being saved (%s)',
    async (status) => {
      const harness = await createHarness();
      harness.notebooks.listSavedImages.mockResolvedValue([
        { ...SAVED, status }
      ]);

      await expect(
        harness.run(['saved-image', 'delete', '4821', '55', '--force'])
      ).rejects.toMatchObject({
        code: 'TIR_CONTAINER_SAVED_IMAGE_NOT_READY',
        exitCode: 1,
        message:
          'Saved image 55 is still being saved; delete it when it has finished.'
      });
      expect(harness.notebooks.deleteSavedImage).not.toHaveBeenCalled();
      expect(harness.confirm).not.toHaveBeenCalled();
    }
  );

  it('refuses to restore while the container is saving an image, with no write', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'Saving Image' }) }
    });

    await expect(
      harness.run(['saved-image', 'restore', '4821', '55', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_SAVING_IMAGE',
      exitCode: 1
    });
    expect(harness.notebooks.restoreSavedImage).not.toHaveBeenCalled();
  });

  it('asks before a restore restarts a running container', async () => {
    const harness = await createHarness();
    harness.notebooks.listSavedImages.mockResolvedValue([SAVED]);

    await expect(
      harness.run(['saved-image', 'restore', '4821', '55'])
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED'
    });
    expect(
      await harness.run(['saved-image', 'restore', '4821', '55', '--force'])
    ).toMatchObject({
      action: 'saved-image-restore',
      cancelled: false,
      changed: true,
      saved_image_id: 55,
      warnings: ['This restarts the container.']
    });
    expect(harness.notebooks.restoreSavedImage).toHaveBeenCalledWith(4821, 55);
  });

  it('waits for the container to come back after a restore', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({ status: 'waiting' }, { status: 'ready' })
      }
    });
    harness.notebooks.listSavedImages.mockResolvedValue([SAVED]);

    expect(
      await harness.run([
        'saved-image',
        'restore',
        '4821',
        '55',
        '--force',
        '--wait'
      ])
    ).toMatchObject({
      action: 'saved-image-restore',
      item: { status: 'ready' },
      waited: true
    });
  });

  it('does not wait for a restore on a stopped container', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    harness.notebooks.listSavedImages.mockResolvedValue([SAVED]);

    expect(
      await harness.run([
        'saved-image',
        'restore',
        '4821',
        '55',
        '--force',
        '--wait'
      ])
    ).toMatchObject({
      action: 'saved-image-restore',
      waited: false
    });
  });

  it('always asks before deleting a saved image', async () => {
    const harness = await createHarness();
    harness.notebooks.listSavedImages.mockResolvedValue([SAVED]);

    await expect(
      harness.run(['saved-image', 'delete', '4821', '55'])
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        'Delete saved image 55 (torch-env:v1)? It is deleted from the registry too.'
      ]
    });
    expect(
      await harness.run(['saved-image', 'delete', '4821', '55', '--force'])
    ).toEqual({
      action: 'saved-image-delete',
      cancelled: false,
      container_id: 4821,
      saved_image_id: 55,
      waited: false
    });
    expect(harness.notebooks.deleteSavedImage).toHaveBeenCalledWith(4821, 55);
  });

  it('explains a saved image still in use by a resource', async () => {
    const harness = await createHarness({
      notebooks: {
        deleteSavedImage: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed', {
              apiErrors:
                'Cannot delete this image as it is currently in use by one or more resources. (web-ctr)',
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });
    harness.notebooks.listSavedImages.mockResolvedValue([SAVED]);

    const error = await failureOf(
      harness.run(['saved-image', 'delete', '4821', '55', '--force'])
    );

    expect(error).toMatchObject({
      code: 'TIR_CONTAINER_SAVED_IMAGE_IN_USE',
      message: 'Saved image 55 is still in use by web-ctr.'
    });
  });

  it('prints the saved images table', async () => {
    const harness = await createHarness();
    harness.notebooks.listSavedImages.mockResolvedValue([SAVED]);

    const output = await harness.run(['saved-image', 'list', '4821'], {
      json: false
    });
    expect(output).toContain('torch-env');
    expect(output).toContain('Succeeded');
    expect(output).toContain('812.5 MB');
  });
});

describe('tir container human output', () => {
  it('prints the state verbs, delete and restore in words', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });

    expect(await harness.run(['start', '4821'], { json: false })).toBe(
      'Done: container 4821 (train-1) is Stopped.\n'
    );
    expect(
      await harness.run(['resize', '4821', '--disk', '200'], { json: false })
    ).toBe(
      'Nothing changed: container 4821 (train-1) is Stopped, workspace 200 GB.\n'
    );
    expect(
      await harness.run(['delete', '4821', '--force'], { json: false })
    ).toBe('Deleted container 4821.\n');
  });

  it('prints the image and plan lists as tables', async () => {
    const harness = await createHarness();

    const images = await harness.run(['image', 'list'], { json: false });
    expect(images).toContain('PyTorch');
    expect(images).toContain(
      'Next: e2ectl tir container plan list --image-version-id <version-id>'
    );
    expect(await harness.run(['plan', 'list'], { json: false })).toContain(
      'GDC.V100-8.120GB'
    );
  });

  it('prints the get view of a committed, stopped container on a custom image', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          committed_info: {
            end_date: '2027-01-03T09:35:18Z',
            updation_policy: 'convert_to_hourly_billing'
          },
          e2e_registry_image_url:
            'registry.example.com/team-ns/torch-env@sha256:abc123',
          image_details: null,
          image_type: 'custom',
          is_ssh_enabled: false,
          public_ip: '',
          sku_details: {
            plan: { sku_item_price_id: 2699, sku_type: 'committed' },
            specs: { cpu: 8, memory: 32, name: 'C3.32GB', series: 'CPU' }
          },
          status: 'stopped'
        })
      }
    });

    const output = await harness.run(['get', '4821'], { json: false });
    expect(output).toContain('At term end: hourly');
    expect(output).toContain('GPU: none');
    expect(output).toContain('SSH: off (no SSH key)');
    expect(output).toContain('App: when running');
    expect(output).toContain(
      'registry.example.com/team-ns/torch-env@sha256:abc123'
    );
  });

  it('says when lists are empty', async () => {
    const harness = await createHarness();
    harness.notebooks.listNotebooks.mockResolvedValue([]);

    expect(await harness.run(['list'], { json: false })).toContain(
      'No containers in this project and location.'
    );
    expect(
      await harness.run(['saved-image', 'list', '4821'], { json: false })
    ).toBe('No images saved from this container.\n');
    expect(await harness.run(['event', 'list', '4821'], { json: false })).toBe(
      'No recent events.\n'
    );
  });
});

describe('tir container saved-image edge paths', () => {
  it('reports a declined restore and delete as cancelled', async () => {
    const restore = await createHarness({ interactive: true });
    restore.notebooks.listSavedImages.mockResolvedValue([SAVED]);
    restore.confirm.mockResolvedValue(false);
    expect(
      await restore.run(['saved-image', 'restore', '4821', '55'], {
        json: false
      })
    ).toContain('cancelled');
    expect(restore.notebooks.restoreSavedImage).not.toHaveBeenCalled();

    const remove = await createHarness({ interactive: true });
    remove.notebooks.listSavedImages.mockResolvedValue([SAVED]);
    remove.confirm.mockResolvedValue(false);
    expect(
      await remove.run(['saved-image', 'delete', '4821', '55'], {
        json: false
      })
    ).toContain('cancelled');
    expect(remove.notebooks.deleteSavedImage).not.toHaveBeenCalled();
  });

  it('defaults an empty tag to latest', async () => {
    const harness = await createHarness();
    harness.notebooks.listSavedImages.mockResolvedValue([SAVED]);

    await harness.run([
      'saved-image',
      'create',
      '4821',
      '--name',
      'torch-env',
      '--tag',
      '',
      '--registry-id',
      '301'
    ]);
    expect(harness.notebooks.createSavedImage).toHaveBeenCalledWith(4821, {
      image_name: 'torch-env',
      image_tag: 'latest',
      registry_namespace_id: 301
    });
  });

  it('times out while the saved image keeps building', async () => {
    const harness = await createHarness();
    harness.notebooks.listSavedImages.mockResolvedValue([
      { ...SAVED, status: 'Building' }
    ]);

    await expect(
      harness.run([
        'saved-image',
        'create',
        '4821',
        '--name',
        'torch-env',
        '--registry-id',
        '301',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT' });
  });

  it('fails when the saved image disappears from the list', async () => {
    const harness = await createHarness();
    harness.notebooks.listSavedImages.mockResolvedValue([]);

    await expect(
      harness.run([
        'saved-image',
        'create',
        '4821',
        '--name',
        'torch-env',
        '--registry-id',
        '301',
        '--wait'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_SAVED_IMAGE_FAILED'
    });
  });
});
