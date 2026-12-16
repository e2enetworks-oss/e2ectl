import { AppError } from '../../../../src/core/errors.js';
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

describe('tir vm create', () => {
  it('sends a pre-built VM with the key text and the project SSH group', async () => {
    const harness = await createHarness();

    const result = await harness.run(BASE);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith({
      cluster_type: 'tir-cluster',
      disk_size_in_gb: 30,
      image_type: 'pre-built',
      image_version_id: 98,
      instance_type: 'paid_usage',
      kind: 'vm',
      name: 'web-1',
      public_key: ['ssh-ed25519 AAAA laptop'],
      security_group_id: 11442,
      sku_item_price_id: 1565
    });
    expect(result).toMatchObject({
      action: 'create',
      cancelled: false,
      items: [{ id: 4102, status: 'waiting' }],
      security_group_id: 11442,
      waited: false,
      warnings: [
        "Using security group 11442 (default-ssh), the project's SSH group."
      ]
    });
    expect(harness.plans.listPlans).toHaveBeenCalledWith({
      imageVersionId: 98,
      service: 'vm'
    });
    expect(harness.images.listImages).toHaveBeenCalledWith({ appName: 'vm' });
  });

  it('builds the committed bodies for auto-renew, hourly and delete', async () => {
    const auto = await createHarness();
    await auto.run([
      ...BASE,
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--force'
    ]);
    expect(auto.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        committed_instance_policy: 'auto_renew',
        next_sku_item_price_id: 2699,
        sku_item_price_id: 2699
      })
    );

    const hourly = await createHarness();
    await hourly.run([
      ...BASE,
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--post-commit-behavior',
      'hourly',
      '--force'
    ]);
    expect(hourly.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        committed_instance_policy: 'convert_to_hourly_billing',
        next_sku_item_price_id: 1565
      })
    );

    const del = await createHarness();
    await del.run([
      ...BASE,
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2699',
      '--post-commit-behavior',
      'delete',
      '--force'
    ]);
    const body = del.notebooks.createNotebook.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      committed_instance_policy: 'auto_terminate'
    });
    expect(body).not.toHaveProperty('next_sku_item_price_id');
  });

  it('says a committed VM is deleted at the end of the term', async () => {
    const harness = await createHarness({ interactive: true });
    await harness.run(
      [
        ...BASE,
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--post-commit-behavior',
        'delete'
      ],
      { json: false }
    );
    expect(harness.confirm).toHaveBeenCalledWith(
      expect.stringContaining(
        'is not refunded. At the end of the term the VM is deleted. Continue?'
      )
    );
  });

  it('asks for a committed charge and multiplies it over a count', async () => {
    const harness = await createHarness();

    const error = await failureOf(
      harness.run([
        ...BASE,
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '2699',
        '--count',
        '2'
      ])
    );

    expect(error).toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(JSON.stringify(error)).toContain('for 2 VMs');
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('adds quantity for a batch and refuses flags a batch cannot carry', async () => {
    const harness = await createHarness();

    await harness.run([...BASE, '--count', '3']);
    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'web-1', quantity: 3 })
    );

    await expect(
      harness.run([...BASE, '--count', '2', '--reserved-ip-id', '77'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      harness.run([...BASE, '--count', '2', '--dataset-id', '65'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(harness.run([...BASE, '--count', '11'])).rejects.toMatchObject(
      {
        exitCode: 2
      }
    );
  });

  it('refuses a container image, a committed plan id and a spot plan', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'create',
        '--name',
        'web-1',
        '--image-version-id',
        '12',
        '--plan-id',
        '1565',
        '--ssh-key-id',
        '701'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_IMAGE_VERSION_NOT_FOUND',
      exitCode: 2
    });

    await expect(
      harness.run([...BASE, '--plan-id', '2699'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });

    await expect(
      harness.run([...BASE, '--plan-id', '2900'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('takes Block datasets only at create', async () => {
    const harness = await createHarness();

    await harness.run([...BASE, '--dataset-id', '65']);
    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({ dataset_id_list: [65] })
    );

    await expect(
      harness.run([...BASE, '--dataset-id', '31'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      harness.run([...BASE, '--dataset-id', '66'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('reads the VPC and sends its single subnet, on any plan', async () => {
    const harness = await createHarness();

    await harness.run([...BASE, '--vpc-id', '12', '--plan-id', '2201']);
    expect(harness.vpc.getVpc).toHaveBeenCalledWith(12);
    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({ subnet_id: 121, vpc_id: 12 })
    );
  });

  it('refuses an inactive or a full VPC before create', async () => {
    const inactive = await createHarness();
    inactive.vpc.getVpc.mockResolvedValue({
      available_ips: 10,
      cidr: '172.16.0.0/24',
      id: 12,
      name: 'backend',
      status: 'Creating',
      subnets: [{ id: 121 }]
    });
    await expect(
      inactive.run([...BASE, '--vpc-id', '12'])
    ).rejects.toMatchObject({ exitCode: 2 });

    const full = await createHarness();
    full.vpc.getVpc.mockResolvedValue({
      available_ips: 0,
      id: 12,
      name: 'backend',
      status: 'Active',
      subnets: [{ id: 121 }]
    });
    await expect(full.run([...BASE, '--vpc-id', '12'])).rejects.toMatchObject({
      exitCode: 2
    });
  });

  it('requires a key and refuses an unknown one', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'create',
        '--name',
        'web-1',
        '--image-version-id',
        '98',
        '--plan-id',
        '1565'
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      harness.run([...BASE, '--ssh-key-id', '999'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND', exitCode: 1 });
  });

  it('warns about a group that does not open port 22', async () => {
    const harness = await createHarness();

    const result = await harness.run([...BASE, '--security-group-id', '900']);

    expect(result).toMatchObject({
      warnings: [
        'Security group 900 does not open port 22, so SSH will not connect until it does.'
      ]
    });
  });

  it('reports a partial batch with the ids that launched', async () => {
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.resolve({
            created: [{ ...VM, id: 4102 }],
            failed: [{ error: 'no capacity', name: 'web-2' }]
          })
        )
      }
    });

    const error = await failureOf(harness.run([...BASE, '--count', '2']));

    expect(error).toMatchObject({
      code: 'TIR_VM_PARTIAL_CREATE',
      doneIds: [4102],
      exitCode: 1
    });
    expect(JSON.stringify(error)).toContain('web-2: no capacity');
  });

  it('hides an internal reason in a failed batch row and keeps the VM name', async () => {
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.resolve({
            created: [{ ...VM, id: 4102 }],
            failed: [{ error: 'pods "x" is forbidden', name: 'web-2' }]
          })
        )
      }
    });

    const error = await failureOf(harness.run([...BASE, '--count', '2']));

    expect(error).toMatchObject({
      details: ['web-2: TIR could not create this VM.']
    });
  });

  it('keeps the ids of a partial batch when a row fails with field errors', async () => {
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.resolve({
            created: [{ ...VM, id: 4102 }],
            failed: [
              {
                error: {
                  name: ['A container or VM with the same name already exists.']
                },
                name: 'web-2'
              }
            ]
          })
        )
      }
    });

    const error = await failureOf(harness.run([...BASE, '--count', '2']));

    expect(error).toMatchObject({
      code: 'TIR_VM_PARTIAL_CREATE',
      details: [
        'web-2: {"name":["A container or VM with the same name already exists."]}'
      ],
      doneIds: [4102]
    });
  });

  it('maps a 400 all-failed batch to the partial-create error', async () => {
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() =>
          Promise.reject(
            new AppError('Bad Request', {
              apiErrors: {
                failed: [
                  { error: 'no capacity', name: 'web-1' },
                  { error: 'no capacity', name: 'web-2' }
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

    expect(error).toMatchObject({
      code: 'TIR_VM_PARTIAL_CREATE',
      doneIds: [],
      exitCode: 1,
      message: 'No VMs were launched.'
    });
    expect(JSON.stringify(error)).toContain('web-1: no capacity');
  });

  it('waits for every VM in a batch and reports every id when one fails', async () => {
    const created = [5001, 5002, 5003].map((id) => ({ ...VM, id }));
    const failed = {
      ...VM,
      id: 5001,
      progress: {
        ...VM.progress,
        can_relaunch: true,
        message: null,
        reason: 'No capacity',
        stage: 'failed'
      },
      status: 'error'
    };
    const harness = await createHarness({
      notebooks: {
        createNotebook: vi.fn(() => Promise.resolve({ created, failed: [] })),
        getNotebook: vi.fn((id: number) =>
          Promise.resolve(id === 5001 ? failed : { ...VM, id, status: 'ready' })
        )
      }
    });

    const error = await failureOf(
      harness.run([...BASE, '--count', '3', '--wait'])
    );

    expect(error).toMatchObject({
      code: 'TIR_VM_FAILED',
      doneIds: [5001, 5002, 5003],
      exitCode: 1
    });
    expect(harness.notebooks.getNotebook).toHaveBeenCalledWith(5001);
    expect(harness.notebooks.getNotebook).toHaveBeenCalledWith(5002);
    expect(harness.notebooks.getNotebook).toHaveBeenCalledWith(5003);
  });

  it('prints the launch stage and percent while it waits', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf(
          {
            progress: {
              ...VM.progress,
              percent: 40,
              stage: 'provisioning_disk'
            },
            status: 'waiting'
          },
          { status: 'ready' }
        )
      }
    });

    await harness.run([...BASE, '--wait', '--wait-timeout', '5s']);

    expect(harness.stderr.buffer).toContain(
      'VM 4102: waiting (provisioning_disk 40%)'
    );
  });

  it('launches on a private cluster with resources and no plan', async () => {
    const harness = await createHarness();
    harness.plans.listPlans.mockResolvedValue({
      private_cloud_details: {
        max_available_cpu: 52,
        max_available_gpu: 2,
        max_available_memory: 500
      }
    });

    const result = await harness.run([
      'create',
      '--name',
      'gpu-1',
      '--image-version-id',
      '98',
      '--private-cluster-id',
      '31',
      '--cpu',
      '26',
      '--memory',
      '250',
      '--gpu',
      '1',
      '--ssh-key-id',
      '701',
      '--count',
      '2'
    ]);

    expect(harness.plans.listPlans).toHaveBeenCalledWith({
      imageVersionId: 98,
      privateCloudId: 77,
      service: 'vm'
    });
    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        cluster_type: 'private-cluster',
        custom_sku: { cpu: 26, gpu: 1, memory: 250, type: 'custom' },
        disk_size_in_gb: 200,
        private_cloud_id: 77,
        quantity: 2
      })
    );
    const body = harness.notebooks.createNotebook.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body).not.toHaveProperty('sku_item_price_id');
    expect(result).toMatchObject({
      warnings: expect.arrayContaining([
        'Each VM runs on private cluster 31, whose plan covers the compute: it is not billed per hour. Its disk beyond the free 200 GB is still billed.'
      ]) as unknown
    });
  });

  it('still needs --plan-id without a private cluster', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(BASE.filter((arg) => arg !== '--plan-id' && arg !== '1565'))
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'Pick a plan with --plan-id.'
    });
  });
});
