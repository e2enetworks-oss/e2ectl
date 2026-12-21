import { AppError } from '../../../../src/core/errors.js';
import {
  createHarness,
  failureOf,
  NOTEBOOK,
  PINNED_DIGEST,
  PRIVATE_CLUSTER_PLANS,
  readsOf
} from './harness.js';

const BASE = [
  'create',
  '--name',
  'train-1',
  '--image-version-id',
  '12',
  '--plan-id',
  '1565'
];

describe('tir container create', () => {
  it('sends a pre-built create with the key text and the project SSH group', async () => {
    const harness = await createHarness();

    const result = await harness.run([...BASE, '--ssh-key-id', '77']);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith({
      cluster_type: 'tir-cluster',
      disk_size_in_gb: 200,
      image_type: 'pre-built',
      image_version_id: 12,
      instance_type: 'paid_usage',
      kind: 'container',
      name: 'train-1',
      public_key: ['ssh-ed25519 AAAA laptop'],
      security_group_id: 11442,
      sku_item_price_id: 1565
    });
    expect(result).toMatchObject({
      action: 'create',
      cancelled: false,
      items: [{ id: 4821, status: 'waiting' }],
      security_group_id: 11442,
      waited: false,
      warnings: [
        "Using security group 11442 (default-ssh), the project's SSH group."
      ]
    });
    // The API checks the name; no list is read for it.
    expect(harness.notebooks.listNotebooks).not.toHaveBeenCalled();
    expect(harness.plans.listPlans).toHaveBeenCalledWith({
      imageVersionId: 12,
      service: 'notebook'
    });
  });

  it('warns when the hourly plan is a spot plan', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'create',
      '--name',
      'spot-1',
      '--image-version-id',
      '12',
      '--plan-id',
      '1600'
    ]);

    expect(result).toMatchObject({
      warnings: expect.arrayContaining([
        'Plan SPOT.V100-8.120GB is a spot plan: E2E can stop this container at any time to reclaim capacity, and a reclaimed spot container cannot be started on a spot plan again.'
      ])
    });
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(harness.notebooks.createNotebook).toHaveBeenCalled();
  });

  it('prints the spot warning before the create is sent', async () => {
    const harness = await createHarness();
    const writeSpy = vi.spyOn(harness.stderr, 'write');

    await harness.run([
      'create',
      '--name',
      'spot-1',
      '--image-version-id',
      '12',
      '--plan-id',
      '1600'
    ]);

    expect(writeSpy).toHaveBeenCalledWith(
      expect.stringContaining('is a spot plan')
    );
    const warningOrder = writeSpy.mock.invocationCallOrder[0] ?? 0;
    const createOrder =
      harness.notebooks.createNotebook.mock.invocationCallOrder[0] ?? 0;
    expect(warningOrder).toBeLessThan(createOrder);
  });

  it('does not repeat the spot warning in human output', async () => {
    const harness = await createHarness();

    await harness.run(
      [
        'create',
        '--name',
        'spot-1',
        '--image-version-id',
        '12',
        '--plan-id',
        '1600'
      ],
      { json: false }
    );

    expect(harness.stderr.buffer.match(/is a spot plan/g)).toHaveLength(1);
  });

  it('includes 30 GB on a CPU plan and leaves unset keys out', async () => {
    const harness = await createHarness();

    await harness.run([
      'create',
      '--name',
      'cpu-1',
      '--image-version-id',
      '12',
      '--plan-id',
      '1700'
    ]);

    const body = harness.notebooks.createNotebook.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body.disk_size_in_gb).toBe(30);
    for (const key of [
      'reserve_ip_id',
      'security_group_id',
      'public_key',
      'vpc_id',
      'quantity',
      'app_id'
    ]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it('pins a registry image to its digest with the JupyterLab app', async () => {
    const harness = await createHarness();

    await harness.run([
      'create',
      '--name',
      'train-2',
      '--plan-id',
      '1565',
      '--registry-id',
      '301',
      '--registry-image',
      'torch-env:v1',
      '--jupyterlab'
    ]);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        app_id: 3,
        e2e_registry_image_url:
          'registry.example.com/team-ns/torch-env@sha256:abc123',
        image_type: 'custom',
        registry_namespace_id: 301
      })
    );
    expect(harness.plans.listPlans).toHaveBeenCalledWith({
      imageVersionId: undefined,
      service: 'notebook'
    });
  });

  it('resolves a short digest reference to the full image from tag list', async () => {
    const harness = await createHarness();

    await harness.run([
      'create',
      '--name',
      'train-3',
      '--plan-id',
      '1565',
      '--registry-id',
      '301',
      '--registry-image',
      `torch-env@${PINNED_DIGEST}`,
      '--jupyterlab'
    ]);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        app_id: 3,
        e2e_registry_image_url: `registry.example.com/team-ns/torch-env@${PINNED_DIGEST}`,
        image_type: 'custom',
        registry_namespace_id: 301
      })
    );
    expect(harness.registry.listArtifacts).toHaveBeenCalledWith(
      301,
      'torch-env'
    );
  });

  it('accepts the full digest reference that tag list prints', async () => {
    const harness = await createHarness();

    await harness.run([
      'create',
      '--name',
      'train-3',
      '--plan-id',
      '1565',
      '--registry-id',
      '301',
      '--registry-image',
      `registry.example.com/team-ns/torch-env@${PINNED_DIGEST}`,
      '--jupyterlab'
    ]);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        app_id: 3,
        e2e_registry_image_url: `registry.example.com/team-ns/torch-env@${PINNED_DIGEST}`,
        image_type: 'custom',
        registry_namespace_id: 301
      })
    );
  });

  it.each([
    ['abc123'],
    [`torch-env@sha256:${'a'.repeat(63)}`],
    [`torch-env@sha256:${'A'.repeat(64)}`],
    [`torch-env:1.4@sha256:${'a'.repeat(64)}`],
    [`@sha256:${'a'.repeat(64)}`],
    [`torch-env@sha256:`]
  ])(
    'refuses the malformed digest reference %s with no API call',
    async (value) => {
      const harness = await createHarness();

      await expect(
        harness.run([
          'create',
          '--name',
          'train-3',
          '--plan-id',
          '1565',
          '--registry-id',
          '301',
          '--registry-image',
          value
        ])
      ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
      expect(harness.registry.getRegistry).not.toHaveBeenCalled();
      expect(harness.registry.listArtifacts).not.toHaveBeenCalled();
      expect(harness.registry.listImageApps).not.toHaveBeenCalled();
      expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
    }
  );

  it('refuses a digest reference from another registry before creating', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'create',
        '--name',
        'train-3',
        '--plan-id',
        '1565',
        '--registry-id',
        '301',
        '--registry-image',
        `docker.io/someone/torch-env@${PINNED_DIGEST}`
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.registry.listArtifacts).not.toHaveBeenCalled();
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('refuses an unknown digest with TIR_NOT_FOUND and no create', async () => {
    const harness = await createHarness();
    harness.registry.listArtifacts?.mockResolvedValueOnce([
      { digest: 'sha256:abc123', tags: [{ name: 'v1' }] }
    ]);

    await expect(
      harness.run([
        'create',
        '--name',
        'train-3',
        '--plan-id',
        '1565',
        '--registry-id',
        '301',
        '--registry-image',
        `torch-env@${PINNED_DIGEST}`
      ])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: `Digest ${PINNED_DIGEST} was not found in torch-env.`
    });
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('sends a public image without an app rather than a pre-built id', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'create',
      '--name',
      'pub-1',
      '--plan-id',
      '1565',
      '--public-image',
      'ubuntu:24.04',
      '--ssh-key-id',
      '77'
    ]);

    const body = harness.notebooks.createNotebook.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      e2e_registry_image_url: 'ubuntu:24.04',
      image_type: 'public'
    });
    expect(body).not.toHaveProperty('app_id');
    expect(result).toMatchObject({
      warnings: [
        "Using security group 11442 (default-ssh), the project's SSH group."
      ]
    });
  });

  it('needs a key for a public image, which runs the base OS app', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'create',
        '--name',
        'pub-1',
        '--plan-id',
        '1565',
        '--public-image',
        'ubuntu:24.04'
      ])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'This image needs SSH. Pass --ssh-key-id <id>.',
      suggestion: expect.stringContaining('tir ssh-key create') as string
    });
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it.each([
    [['--public-image', 'ubuntu:24.04'], 'Pick one image source.'],
    [
      ['--public-image', 'ubuntu:24.04', '--registry-id', '301'],
      'Pick one image source.'
    ]
  ])('refuses image flags %j', async (extra, message) => {
    const harness = await createHarness();

    await expect(harness.run([...BASE, ...extra])).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message
    });
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('refuses create without an image source, or half a registry image', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'create',
        '--name',
        'x1',
        '--plan-id',
        '1565',
        '--registry-id',
        '301'
      ])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: '--registry-id and --registry-image go together.'
    });

    await expect(
      harness.run(['create', '--name', 'x1', '--plan-id', '1565'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'Give the image to start from.'
    });
  });

  it.each([['--encrypt-disk'], ['--add-on', 'gradio']])(
    'refuses %s with a public image',
    async (...flag) => {
      const harness = await createHarness();

      await expect(
        harness.run([
          'create',
          '--name',
          'p1',
          '--plan-id',
          '1565',
          '--public-image',
          'ubuntu:24.04',
          ...flag
        ])
      ).rejects.toMatchObject({ exitCode: 2 });
    }
  );

  it('says a committed container is deleted at the end of the term', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([
        ...BASE,
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--post-commit-behavior',
        'delete'
      ])
    ).rejects.toMatchObject({
      details: [
        'This charges 52000 INR for 30 days now and is not refunded. At the end of the term the container is deleted. Continue?'
      ]
    });
  });

  it('asks before a committed create and stops without a terminal', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        ...BASE,
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699'
      ])
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        'This charges 52000 INR for 30 days now and is not refunded. At the end of the term it renews and charges again. Continue?'
      ],
      exitCode: 2
    });
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it.each([
    [
      'auto-renew',
      { committed_instance_policy: 'auto_renew', next_sku_item_price_id: 2699 }
    ],
    [
      'hourly',
      {
        committed_instance_policy: 'convert_to_hourly_billing',
        next_sku_item_price_id: 1565
      }
    ],
    ['delete', { committed_instance_policy: 'auto_terminate' }]
  ])('builds the committed body for %s', async (behavior, expected) => {
    const harness = await createHarness();

    const result = await harness.run([
      ...BASE,
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--post-commit-behavior',
      behavior,
      '--force'
    ]);

    const body = harness.notebooks.createNotebook.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ ...expected, sku_item_price_id: 2699 });
    if (behavior === 'delete') {
      expect(body).not.toHaveProperty('next_sku_item_price_id');
    }
    expect(result).toMatchObject({
      billing: {
        billing_type: 'committed',
        committed_plan_id: 2699,
        post_commit_behavior: behavior
      }
    });
  });

  it.each([
    [
      ['--plan-id', '9999'],
      'Plan 9999 is not offered for image version 12 here.'
    ],
    [
      ['--billing-type', 'committed', '--committed-plan-id', '2800', '--force'],
      'Committed plan 2800 is not one of the committed options of plan GDC.V100-8.120GB.'
    ],
    [
      ['--committed-plan-id', '2699'],
      '--committed-plan-id needs --billing-type committed.'
    ],
    [
      ['--post-commit-behavior', 'hourly'],
      '--post-commit-behavior is for committed billing only.'
    ],
    [
      ['--disk', '15001'],
      '--disk must be a whole number of GB from 30 to 15000.'
    ],
    [['--disk', '2000'], '--disk can be at most 1000 GB on this account.']
  ])('refuses %j', async (extra, message) => {
    const harness = await createHarness();

    await expect(harness.run([...BASE, ...extra])).rejects.toMatchObject({
      exitCode: 2,
      message
    });
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('needs a key for an image that needs SSH, and an SSH group for keys', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'create',
        '--name',
        'os-1',
        '--image-version-id',
        '20',
        '--plan-id',
        '1565'
      ])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'This image needs SSH. Pass --ssh-key-id <id>.',
      suggestion: expect.stringContaining('tir ssh-key create') as string
    });

    harness.securityGroups.listSecurityGroups.mockResolvedValue([]);
    await expect(
      harness.run([...BASE, '--ssh-key-id', '77'])
    ).rejects.toMatchObject({
      exitCode: 2,
      suggestion: expect.stringContaining('--security-group-id') as string
    });
  });

  it('warns when the chosen group does not open port 22', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      ...BASE,
      '--ssh-key-id',
      '77',
      '--security-group-id',
      '900'
    ]);

    expect(result).not.toHaveProperty('security_group_id');
    expect(result).toMatchObject({
      warnings: [
        'Security group 900 does not open port 22, so SSH will not connect until it does.'
      ]
    });
  });

  it('warns when the default SSH group does not open port 22', async () => {
    const harness = await createHarness();
    harness.securityGroups.listSecurityGroups.mockResolvedValue([
      {
        created_at: '2026-12-01T10:00:00Z',
        description: null,
        id: 11442,
        is_ssh_port_enabled: false,
        is_ssh_security_group: true,
        name: 'default-ssh'
      }
    ]);

    const result = await harness.run([...BASE, '--ssh-key-id', '77']);

    expect(result).toMatchObject({
      security_group_id: 11442,
      warnings: [
        "Using security group 11442 (default-ssh), the project's SSH group. It does not open port 22, so SSH will not connect until it does."
      ]
    });
    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({ security_group_id: 11442 })
    );
  });

  it('checks the reserved IP, datasets and mounts before the create', async () => {
    const harness = await createHarness();
    harness.datasets.listDatasets.mockResolvedValue([
      { id: 88, name: 'imagenet', pvc: { volume_mode: 'Filesystem' } },
      { id: 89, name: 'raw-disk', pvc: { volume_mode: 'Block' } }
    ]);

    await harness.run([
      ...BASE,
      '--reserved-ip-id',
      '31',
      '--dataset-id',
      '88',
      '--sfs-id',
      '62',
      '--pfs-id',
      '5:/data',
      '--pfs-read-only'
    ]);
    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        dataset_id_list: [88],
        pfs_id: 5,
        pfs_path: '/data',
        pfs_read_only: true,
        reserve_ip_id: 31,
        sfs_id: 62,
        sfs_path: '/mnt/sfs'
      })
    );

    await expect(
      harness.run([...BASE, '--dataset-id', '89'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'raw-disk is a Block dataset: it can only be attached to a VM.'
    });
    await expect(
      harness.run([...BASE, '--sfs-id', '62:/data', '--pfs-id', '5:/data'])
    ).rejects.toMatchObject({ code: 'DUPLICATE_MOUNT_PATH', exitCode: 2 });
    await expect(
      harness.run([...BASE, '--sfs-id', '62:/home/jovyan'])
    ).rejects.toMatchObject({
      code: 'INVALID_MOUNT_PATH'
    });
  });

  it('offers PFS in Delhi only', async () => {
    const harness = await createHarness({ location: 'Chennai' });

    await expect(harness.run([...BASE, '--pfs-id', '5'])).rejects.toMatchObject(
      {
        exitCode: 2,
        message: 'PFS is offered in Delhi only. Use --location Delhi.'
      }
    );
  });

  it('turns the duplicate-name refusal into a plain message', async () => {
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed', {
              apiErrors:
                'A container or VM with the same name already exists in the Project.',
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });

    await expect(harness.run(BASE)).rejects.toMatchObject({
      code: 'TIR_CONTAINER_NAME_TAKEN',
      exitCode: 1,
      message: 'A container or VM named train-1 already exists in this project.'
    });
  });

  it('maps no capacity and missing credit to their codes', async () => {
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed', {
              apiErrors:
                'Inventory temporarily unavailable. Please try again after some time.',
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      }
    });

    await expect(harness.run(BASE)).rejects.toMatchObject({
      code: 'TIR_NO_CAPACITY',
      exitCode: 1
    });
  });

  it('waits until the container is running, with progress on stderr', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          { status: 'waiting' },
          { status: 'waiting' },
          { status: 'ready' }
        )
      }
    });

    const result = await harness.run([...BASE, '--wait']);

    expect(result).toMatchObject({
      items: [{ status: 'ready' }],
      waited: true
    });
    expect(harness.stderr.buffer).toContain('Container 4821: waiting');
    expect(harness.stderr.buffer).toContain('Container 4821: ready');
  });

  it('fails fast on error and names the created container', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'error' }) }
    });

    const error = await failureOf(harness.run([...BASE, '--wait']));

    expect(error).toMatchObject({
      code: 'TIR_CONTAINER_FAILED',
      doneIds: [4821],
      exitCode: 1
    });
    expect(harness.stdout.buffer).toBe('');
  });

  it('never exits 5 once the create went through', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request timed out', {
              code: 'API_TIMEOUT',
              exitCode: 5
            })
          )
        )
      }
    });

    const error = await failureOf(harness.run([...BASE, '--wait']));

    expect(error).toMatchObject({ doneIds: [4821], exitCode: 1 });
    expect(harness.stdout.buffer).toBe('');
  });

  it('times out with the contract text', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'waiting' }) }
    });

    const error = await failureOf(
      harness.run([...BASE, '--wait', '--wait-timeout', '1s'])
    );

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      doneIds: [4821],
      exitCode: 1,
      message: 'Container 4821 still exists and is billed.'
    });
  });

  it('prints the starting line without --wait', async () => {
    const harness = await createHarness();

    const output = await harness.run(BASE, { json: false });

    expect(output).toBe(
      'Container 4821 (train-1) is starting. Check it with e2ectl tir container get 4821, or wait with --wait.\n'
    );
    expect(NOTEBOOK.name).toBe('train-1');
  });
});

describe('tir container create validation extras', () => {
  it('refuses --pfs-read-only without --pfs-id', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([...BASE, '--pfs-read-only'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: '--pfs-read-only needs --pfs-id.'
    });
  });

  it('refuses an unknown dataset and an unknown PFS', async () => {
    const dataset = await createHarness();
    dataset.datasets.listDatasets.mockResolvedValue([
      { id: 88, name: 'imagenet', pvc: { volume_mode: 'Filesystem' } }
    ]);
    await expect(
      dataset.run([...BASE, '--dataset-id', '999'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'Dataset 999 is not in this project and location.'
    });

    const pfs = await createHarness();
    await expect(pfs.run([...BASE, '--pfs-id', '999'])).rejects.toMatchObject({
      exitCode: 2,
      message: 'PFS 999 is not in this project.'
    });
  });

  it('warns that add-ons are not installed on an image that needs SSH', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      ...BASE,
      '--image-version-id',
      '20',
      '--ssh-key-id',
      '77',
      '--add-on',
      'gradio'
    ]);

    expect(result).toMatchObject({
      warnings: expect.arrayContaining([
        'This image needs SSH, so its add-ons are not installed.'
      ]) as unknown
    });
  });

  describe('on a private cluster', () => {
    const CLUSTER = [
      'create',
      '--name',
      'train-2',
      '--image-version-id',
      '12',
      '--private-cluster-id',
      '31',
      '--cpu',
      '26',
      '--memory',
      '250'
    ];

    it('sends the slice and resources, with no plan', async () => {
      const harness = await createHarness();
      harness.plans.listPlans.mockResolvedValue(PRIVATE_CLUSTER_PLANS);

      const result = await harness.run([...CLUSTER, '--gpu', '1']);

      expect(harness.plans.listPlans).toHaveBeenCalledWith({
        imageVersionId: 12,
        privateCloudId: 77,
        service: 'notebook'
      });
      expect(harness.notebooks.createNotebook).toHaveBeenCalledWith({
        cluster_type: 'private-cluster',
        custom_sku: { cpu: 26, gpu: 1, memory: 250, type: 'custom' },
        disk_size_in_gb: 200,
        image_type: 'pre-built',
        image_version_id: 12,
        instance_type: 'paid_usage',
        kind: 'container',
        name: 'train-2',
        private_cloud_id: 77
      });
      expect(result).toMatchObject({
        cancelled: false,
        warnings: [
          'The container runs on private cluster 31 (gpu-pool), whose plan covers the compute: it is not billed per hour. Its workspace beyond the free 200 GB is still billed.'
        ]
      });
    });

    it('includes 30 GB of workspace without GPUs', async () => {
      const harness = await createHarness();
      harness.plans.listPlans.mockResolvedValue(PRIVATE_CLUSTER_PLANS);

      await harness.run(CLUSTER);

      expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
        expect.objectContaining({
          custom_sku: { cpu: 26, gpu: 0, memory: 250, type: 'custom' },
          disk_size_in_gb: 30
        })
      );
    });

    it('refuses a plan or committed billing on a private cluster', async () => {
      const harness = await createHarness();

      await expect(
        harness.run([...CLUSTER, '--plan-id', '1565'])
      ).rejects.toMatchObject({
        exitCode: 2,
        message:
          "--plan-id does not go with --private-cluster-id: the cluster's plan covers the compute."
      });
      await expect(
        harness.run([...CLUSTER, '--billing-type', 'committed'])
      ).rejects.toMatchObject({ exitCode: 2 });
      expect(
        harness.privateClusters.listProjectAllocations
      ).not.toHaveBeenCalled();
      expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
    });

    it('still needs a plan without a private cluster', async () => {
      const harness = await createHarness();

      await expect(
        harness.run(['create', '--name', 'x', '--image-version-id', '12'])
      ).rejects.toMatchObject({
        exitCode: 2,
        message: 'Pick a plan with --plan-id.'
      });
      expect(harness.plans.listPlans).not.toHaveBeenCalled();
    });
  });
});
