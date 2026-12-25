import { AppError } from '../../../../src/core/errors.js';
import { actionsSent, CLUSTER, clientMocks, runCli, SKU } from './fixtures.js';

const TC = ['tir', 'training-cluster'];
const CREATE = [
  ...TC,
  'create',
  '--name',
  'llm-train-b',
  '--plan-id',
  '9001',
  '--nodes',
  '2',
  '--image-version-id',
  '12',
  '--ssh-key-id',
  '301',
  '--sfs-id',
  '77:/shared'
];

function withStatus(status: string, extra: Record<string, unknown> = {}) {
  return { ...CLUSTER, status, ...extra };
}

function apiError(status: number, errors: unknown, message = 'Bad Request') {
  return new AppError(`TIR API request failed: ${message}`, {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

function json(output: { stdout: string }): Record<string, unknown> {
  return JSON.parse(output.stdout) as Record<string, unknown>;
}

describe('tir training-cluster discovery', () => {
  it('lists GPU plans only, as TIR plan items with free nodes and variant', async () => {
    const mocks = clientMocks();
    const output = json(await runCli(['--json', ...TC, 'plan', 'list'], mocks));

    expect(output).toEqual({
      action: 'plan-list',
      items: [
        expect.objectContaining({
          available_nodes: 4,
          hourly: { plan_id: 9001, price: 1990.5 },
          name: 'GPU-8xH100',
          sku_id: 77,
          variant: 'e2e'
        }),
        expect.objectContaining({ sku_id: 78, variant: 'partner' })
      ]
    });
    expect(JSON.stringify(output)).not.toContain('rack-internal');
  });

  it('says when no plans are offered, also for the empty-set 412', async () => {
    const mocks = clientMocks();
    mocks.listPlans.mockResolvedValueOnce([]);
    expect((await runCli([...TC, 'plan', 'list'], mocks)).stdout).toBe(
      'No training cluster plans are offered in Delhi right now.\n'
    );

    mocks.listPlans.mockRejectedValueOnce(
      apiError(412, 'Cluster SKUs not found')
    );
    expect((await runCli([...TC, 'plan', 'list'], mocks)).stdout).toContain(
      'No training cluster plans'
    );
  });

  it('lists images without internal images or versions', async () => {
    const output = json(
      await runCli(['--json', ...TC, 'image', 'list'], clientMocks())
    );
    expect(output).toEqual({
      action: 'image-list',
      items: [
        {
          description: 'Slurm 24.05',
          image_id: 3,
          image_name: 'Ubuntu Slurm',
          version: 'slurm-24.05-ubuntu22.04',
          version_id: 12
        }
      ]
    });
  });
});

describe('tir training-cluster list and get', () => {
  it('prints the allow-listed cluster object, never the creator or internal fields', async () => {
    const output = await runCli(['--json', ...TC, 'get', '501'], clientMocks());

    expect(json(output)).toEqual({
      action: 'get',
      item: {
        billing: {
          billing_type: 'hourly',
          committed_days: null,
          committed_until: null,
          currency: 'INR',
          plan_id: 9001,
          post_commit_behavior: null,
          unit_price: 1990.5
        },
        created_at: '2026-12-01T10:15:00Z',
        id: 501,
        image: {
          name: 'Ubuntu Slurm',
          version: 'slurm-24.05-ubuntu22.04',
          version_id: 12
        },
        name: 'llm-train-a',
        nodes: 2,
        plan: {
          gpu: { count: 8, memory: '640GB', type: 'H100' },
          memory: '2000GB',
          name: 'GPU-8xH100',
          vcpu: 208
        },
        private_cluster_name: null,
        ssh: {
          commands: ['ssh root@203.0.113.10'],
          public_ip: '203.0.113.10',
          reserved_ips: [],
          vpc_ip: null
        },
        ssh_keys: [{ id: 301, label: 'laptop' }],
        status: 'running',
        workers: { ready: 2, total: 2 }
      }
    });
    for (const secret of [
      'owner@example.com',
      '9000000000',
      'AAAA',
      'auto_repair'
    ]) {
      expect(output.stdout).not.toContain(secret);
    }
  });

  it('maps the committed end-of-term choice back to the flag spelling', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValueOnce({
      ...CLUSTER,
      committed_info: {
        end_date: '2027-01-01T00:00:00Z',
        updation_policy: 'auto_terminate'
      },
      sku_details: {
        ...CLUSTER.sku_details,
        plan: {
          committed_days: 30,
          sku_item_price_id: 9002,
          sku_type: 'committed'
        }
      }
    });
    const output = json(await runCli(['--json', ...TC, 'get', '501'], mocks));

    expect(output.item).toMatchObject({
      billing: {
        billing_type: 'committed',
        committed_days: 30,
        committed_until: '2027-01-01T00:00:00Z',
        post_commit_behavior: 'delete'
      }
    });
  });

  it('says the login address is not ready when there is none', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValueOnce(
      withStatus('Initializing Worker Nodes', { ssh_public_ip: '' })
    );
    const output = await runCli([...TC, 'get', '501'], mocks);

    expect(output.stdout).toContain('Initializing Worker Nodes');
    expect(output.stdout).toContain('The login address is not ready yet');
  });

  it('lists clusters with console status labels', async () => {
    const output = await runCli([...TC, 'list'], clientMocks());
    expect(output.stdout).toContain('llm-train-a');
    expect(output.stdout).toContain('Running');
    expect(output.stdout).toContain('8x H100');
  });

  it.each([['0'], ['-1'], ['abc']])(
    'refuses cluster id %s before any call',
    async (id) => {
      const mocks = clientMocks();
      await expect(runCli([...TC, 'get', id], mocks)).rejects.toMatchObject({
        exitCode: 2
      });
      expect(mocks.getCluster).not.toHaveBeenCalled();
    }
  );

  it('names the cluster, project and location on a 404', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockRejectedValueOnce(
      apiError(404, 'Invalid request, Cluster does not exist')
    );
    await expect(runCli([...TC, 'get', '502'], mocks)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'Training cluster 502 is not in project 4242 (Delhi).'
    });
  });
});

describe('tir training-cluster create', () => {
  it('sends the create body with mount names and the default SSH group', async () => {
    const mocks = clientMocks();
    const output = await runCli(['--json', ...CREATE], mocks);

    expect(mocks.createCluster).toHaveBeenCalledWith({
      committed_instance_policy: '',
      dataset_mount_list: [],
      image_version_id: 12,
      lifecycle_script: '',
      name: 'llm-train-b',
      next_sku_item_price_id: null,
      no_of_nodes: 2,
      pfs_mount_list: [],
      script_added: false,
      security_group_id: 41,
      sfs_mount_list: [{ id: 77, mount_path: '/shared', name: 'shared-a' }],
      sku_id: 77,
      sku_item_price_id: 9001,
      admin_ssh_key_ids: [],
      home_dir_sfs_id: 77,
      ssh_key_ids: [301]
    });
    expect(json(output)).toMatchObject({
      action: 'create',
      billing: { billing_type: 'hourly' },
      cancelled: false,
      items: [{ id: 501, status: 'creating' }],
      security_group_id: 41,
      waited: false,
      warnings: [
        "Using security group 41 (Default-SSH-Security-Group), the project's SSH group."
      ]
    });
  });

  it('prints the default group on stderr in human mode', async () => {
    const output = await runCli(CREATE, clientMocks());
    expect(output.stderr).toContain('Using security group 41');
    expect(output.stdout).toContain(
      'Training cluster llm-train-a (501) is Creating.'
    );
  });

  it.each([
    [['--name', 'Bad_Name'], 'not allowed'],
    [['--name', `a${'b'.repeat(50)}`], 'not allowed'],
    [['--nodes', '0'], 'at least 1'],
    [['--ssh-key-id', '301'], 'more than once'],
    [['--sfs-id', '78'], 'Give a mount path'],
    [['--sfs-id', '78:/'], 'is not allowed'],
    [['--sfs-id', '78:/a//b'], 'is not allowed'],
    [['--sfs-id', '78:/x/'], 'is not allowed'],
    [['--dataset-id', '66'], 'Give a mount path'],
    [['--dataset-id', '66:/shared'], 'used more than once'],
    [['--sfs-id', '77:/other'], 'more than once'],
    [['--committed-plan-id', '9002'], 'needs --billing-type committed'],
    [['--post-commit-behavior', 'hourly'], 'needs --billing-type committed']
  ])('refuses %j before any call', async (extra, message) => {
    const mocks = clientMocks();
    await expect(runCli([...CREATE, ...extra], mocks)).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining(message)
    });
    expect(mocks.listPlans).not.toHaveBeenCalled();
  });

  it('needs an SFS for home directories, with the next step', async () => {
    const mocks = clientMocks();
    const args = [...CREATE.slice(0, -2), '--dataset-id', '66:/data'];
    await expect(runCli(args, mocks)).rejects.toMatchObject({
      exitCode: 2,
      message:
        "Mount at least one SFS with --sfs-id: it holds each user's home directory.",
      suggestion:
        'No SFS yet? Create one: `e2ectl sfs create --name <name> --size 250`'
    });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it('puts home directories on the SFS --home-sfs-id names', async () => {
    const mocks = clientMocks();
    await runCli(
      ['--json', ...CREATE, '--sfs-id', '78:/home2', '--home-sfs-id', '78'],
      mocks
    );
    expect(mocks.createCluster).toHaveBeenCalledWith(
      expect.objectContaining({ home_dir_sfs_id: 78 })
    );
  });

  it('refuses a --home-sfs-id that is not mounted, and sends nothing', async () => {
    const mocks = clientMocks();
    await expect(
      runCli([...CREATE, '--home-sfs-id', '99'], mocks)
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'SFS 99 is not mounted on this cluster.'
    });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it('gives the keys to the admin user on an image version that has one', async () => {
    const mocks = clientMocks();
    mocks.listImages.mockResolvedValue([
      {
        image_id: 3,
        name: 'Ubuntu Slurm',
        versions: [
          { default_admin: true, image_version_id: 12, version: 'admin' }
        ]
      }
    ]);
    await runCli(['--json', ...CREATE], mocks);
    expect(mocks.createCluster).toHaveBeenCalledWith(
      expect.objectContaining({ admin_ssh_key_ids: [301], ssh_key_ids: [] })
    );
  });

  it('accepts paths a notebook would refuse', async () => {
    const mocks = clientMocks();
    await runCli(
      [
        ...CREATE.slice(0, -2),
        '--sfs-id',
        '77:/datasets/x',
        '--dataset-id',
        '66:/home/jovyan',
        '--pfs-id',
        '88:/mnt/local'
      ],
      mocks
    );
    expect(mocks.createCluster.mock.calls[0]?.[0]).toMatchObject({
      dataset_mount_list: [
        { id: 66, mount_path: '/home/jovyan', name: 'corpus' }
      ],
      pfs_mount_list: [{ id: 88, mount_path: '/mnt/local', name: 'pfs-a' }],
      sfs_mount_list: [{ id: 77, mount_path: '/datasets/x', name: 'shared-a' }]
    });
  });

  it('refuses PFS outside Delhi before any call', async () => {
    const mocks = clientMocks();
    await expect(
      runCli([...CREATE, '--pfs-id', '88:/pfs'], mocks, { location: 'Chennai' })
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: 'PFS is offered in Delhi only. Use --location Delhi.'
    });
    expect(mocks.listPlans).not.toHaveBeenCalled();
  });

  it.each([
    [['--plan-id', '9500'], 'Plan 9500 is not a training cluster plan here.'],
    [['--plan-id', '1'], 'Plan 1 is not a training cluster plan here.'],
    [['--image-version-id', '14'], 'Image version 14 is not available.'],
    [['--image-version-id', '15'], 'Image version 15 is not available.'],
    [['--ssh-key-id', '399'], 'SSH key 399 is not one of your keys.']
  ])('refuses %j against the listings', async (extra, message) => {
    const mocks = clientMocks();
    const args = [...CREATE];
    const flag = extra[0]!;
    args[args.indexOf(flag) + 1] = extra[1]!;
    await expect(runCli(args, mocks)).rejects.toMatchObject({
      exitCode: 2,
      message
    });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it('refuses more nodes than the plan has free', async () => {
    const mocks = clientMocks();
    const args = [...CREATE];
    args[args.indexOf('--nodes') + 1] = '5';
    await expect(runCli(args, mocks)).rejects.toMatchObject({
      code: 'TIR_NO_CAPACITY',
      exitCode: 1,
      message: 'Plan GPU-8xH100 has only 4 free nodes right now.'
    });
  });

  it('catches a name already used in this location', async () => {
    const mocks = clientMocks();
    const args = [...CREATE];
    args[args.indexOf('--name') + 1] = 'llm-train-a';
    await expect(runCli(args, mocks)).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_NAME_TAKEN',
      exitCode: 1
    });
  });

  it('needs --security-group-id when the project has no SSH group', async () => {
    const mocks = clientMocks();
    await expect(
      runCli(CREATE, mocks, {
        runtime: {
          createTirSecurityGroupClient: () =>
            ({ listSecurityGroups: () => Promise.resolve([]) }) as never
        }
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      suggestion:
        'Pass --security-group-id <id>; run `e2ectl security-group list`.'
    });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it('sends the given security group without a warning', async () => {
    const mocks = clientMocks();
    const args = [...CREATE, '--security-group-id', '40'];
    await runCli(args, mocks);
    expect(mocks.createCluster.mock.calls[0]?.[0].security_group_id).toBe(40);
    expect(json(await runCli(['--json', ...args], mocks))).not.toHaveProperty(
      'warnings'
    );
  });

  it('warns when the given security group does not open port 22', async () => {
    const mocks = clientMocks();
    const output = await runCli(
      ['--json', ...CREATE, '--security-group-id', '40'],
      mocks,
      {
        runtime: {
          createTirSecurityGroupClient: () =>
            ({
              getSecurityGroup: (id: number) =>
                Promise.resolve({ id, is_ssh_port_enabled: false })
            }) as never
        }
      }
    );
    expect(mocks.createCluster.mock.calls[0]?.[0].security_group_id).toBe(40);
    expect(json(output)).toMatchObject({
      warnings: [
        'Security group 40 does not open port 22, so SSH will not connect until it does.'
      ]
    });
  });

  it.each([
    ['auto-renew', 9002, 'auto_renew', 9002],
    ['hourly', 9002, 'convert_to_hourly_billing', 9001],
    ['delete', 9002, 'auto_terminate', null]
  ])(
    'maps committed --post-commit-behavior %s',
    async (behavior, planId, policy, next) => {
      const mocks = clientMocks();
      const args = [
        ...CREATE.filter((_, i) => i < 5 || i > 6),
        '--billing-type',
        'committed',
        '--committed-plan-id',
        String(planId),
        '--post-commit-behavior',
        behavior,
        '--force'
      ];
      const output = json(await runCli(['--json', ...args], mocks));
      expect(mocks.createCluster.mock.calls[0]?.[0]).toMatchObject({
        committed_instance_policy: policy,
        next_sku_item_price_id: next,
        sku_id: 77,
        sku_item_price_id: planId
      });
      expect(output.billing).toEqual({
        billing_type: 'committed',
        committed_plan_id: planId,
        post_commit_behavior: behavior
      });
    }
  );

  it('handles commit-only end-of-term rules', async () => {
    const committed = (behavior: string) => [
      ...CREATE.filter((_, i) => i < 5 || i > 6),
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '9102',
      '--post-commit-behavior',
      behavior,
      '--force'
    ];

    await expect(
      runCli(committed('auto-renew'), clientMocks())
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'Plan GPU-8xH100-Commit cannot renew automatically.',
      suggestion: 'Pass --post-commit-behavior delete.'
    });

    await expect(
      runCli(committed('hourly'), clientMocks())
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'Plan GPU-8xH100-Commit has no hourly plan to switch to.',
      suggestion: 'Pass --post-commit-behavior delete.'
    });

    const mocks = clientMocks();
    mocks.getStandardCounterpart.mockResolvedValueOnce(SKU);
    await runCli(committed('hourly'), mocks);
    expect(mocks.getStandardCounterpart).toHaveBeenCalledWith('partner', 78);
    expect(mocks.createCluster.mock.calls[0]?.[0]).toMatchObject({
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 9001,
      sku_id: 78
    });
  });

  it('picks the console default end-of-term choice for a plan that cannot renew', async () => {
    const committed = [
      ...CREATE.filter((_, i) => i < 5 || i > 6),
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '9102',
      '--force'
    ];

    // No standard counterpart with an hourly plan: deleted at the end.
    const alone = clientMocks();
    const shown = await runCli(committed, alone);
    expect(alone.createCluster.mock.calls[0]?.[0]).toMatchObject({
      committed_instance_policy: 'auto_terminate',
      next_sku_item_price_id: null
    });
    expect(shown.stdout).toContain(
      'At the end of the term the training cluster is deleted.'
    );

    // A counterpart with an hourly plan: moves to hourly billing.
    const paired = clientMocks();
    paired.getStandardCounterpart.mockResolvedValue(SKU);
    const { stdout } = await runCli(['--json', ...committed], paired);
    expect(paired.createCluster.mock.calls[0]?.[0]).toMatchObject({
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 9001
    });
    expect(paired.getStandardCounterpart).toHaveBeenCalledTimes(1);
    expect(JSON.parse(stdout)).toMatchObject({
      billing: { post_commit_behavior: 'hourly' }
    });
  });

  it('asks before a committed charge; without a terminal it needs --force', async () => {
    const committed = [
      ...CREATE.filter((_, i) => i < 5 || i > 6),
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '9002'
    ];
    const mocks = clientMocks();
    await expect(runCli(committed, mocks)).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        'This charges 2000000 INR for 30 days now for 2 nodes and is not refunded. At the end of the term it renews and charges again. Continue?'
      ],
      exitCode: 2,
      message:
        'This charges for the full committed term now. Add --force to confirm.'
    });
    expect(mocks.createCluster).not.toHaveBeenCalled();

    const declined = await runCli(committed, mocks, { confirm: false });
    expect(declined.stdout).toBe('Create cancelled.\n');
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it('says a committed cluster is deleted at the end of the term', async () => {
    await expect(
      runCli(
        [
          ...CREATE.filter((_, i) => i < 5 || i > 6),
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '9002',
          '--post-commit-behavior',
          'delete'
        ],
        clientMocks()
      )
    ).rejects.toMatchObject({
      details: [
        'This charges 2000000 INR for 30 days now for 2 nodes and is not refunded. At the end of the term the training cluster is deleted. Continue?'
      ]
    });
  });

  it('refuses a committed plan with no price, even with --force', async () => {
    const mocks = clientMocks();
    const unpriced = {
      ...SKU,
      plans: SKU.plans.map((plan) => ({ ...plan, unit_price: null }))
    } as unknown as typeof SKU;
    mocks.listPlans.mockResolvedValueOnce([unpriced] as never);
    await expect(
      runCli(
        [
          ...CREATE.filter((_, i) => i < 5 || i > 6),
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '9002',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_PLAN_PRICE_UNAVAILABLE' });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it('rewrites the duplicate-name and failed-reservation replies', async () => {
    const mocks = clientMocks();
    mocks.listClusters.mockResolvedValue([]);
    mocks.createCluster.mockRejectedValueOnce(
      apiError(400, {
        name: ['InternalModel with the same name already exists.']
      })
    );
    const error = await runCli(CREATE, mocks).catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_NAME_TAKEN',
      exitCode: 1
    });
    expect((error as Error).message).not.toContain('InternalModel');

    mocks.createCluster.mockRejectedValueOnce(
      apiError(412, 'Cluster creation failed')
    );
    mocks.listClusters
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        withStatus('Failed', { id: 503, name: 'llm-train-b' })
      ]);
    await expect(runCli(CREATE, mocks)).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_CREATE_FAILED',
      details: ['Training cluster ID: 503'],
      suggestion: expect.stringContaining('delete 503')
    });
  });

  it('hides the internal chart text', async () => {
    const mocks = clientMocks();
    mocks.createCluster.mockRejectedValueOnce(
      apiError(400, {
        chart_version: ['That image cannot be used at this location']
      })
    );
    const error = await runCli(CREATE, mocks).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'TIR_TRAINING_CLUSTER_UNAVAILABLE' });
    expect((error as Error).message).not.toContain('admin');
  });

  it('gives the free-credit 403 a training-specific next step', async () => {
    const mocks = clientMocks();
    mocks.createCluster.mockRejectedValueOnce(
      new AppError('TIR API request failed: Forbidden', {
        apiErrors: 'Exceeded free resource limit of 2',
        code: 'TIR_FREE_LIMIT',
        httpStatus: 403
      })
    );
    const error = await runCli(CREATE, mocks).catch((e: unknown) => e);

    expect(error).toMatchObject({
      code: 'TIR_FREE_LIMIT',
      message:
        'Your account is on free credits and has reached its limit of 2 running containers and endpoints.',
      suggestion: expect.stringMatching(/containers or endpoints/)
    });
  });
});

describe('tir training-cluster status gates', () => {
  it.each([
    [['scale', '501', '--nodes', '3'], 'Failed'],
    [
      [
        'update',
        '501',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '9002',
        '--force'
      ],
      'Terminated'
    ],
    [
      ['ssh-key', 'attach', '501', '--ssh-key-id', '302'],
      'Initializing Worker Nodes'
    ],
    [['update', '501', '--image-version-id', '12', '--force'], 'Creating'],
    [['sfs', 'attach', '501', '--sfs-id', '79:/c'], 'Terminating'],
    [['restart', '501', '--force'], 'Creating'],
    [['node', 'list', '501'], 'Creating'],
    [['job', 'list', '501'], 'Initializing Worker Nodes']
  ])('refuses %j when the cluster is %s', async (args, status) => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue(withStatus(status));
    await expect(runCli([...TC, ...args], mocks)).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING',
      exitCode: 1,
      message: expect.stringContaining(`is ${status}.`)
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('refuses to scale a committed cluster or one without workers', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValueOnce({
      ...CLUSTER,
      sku_details: {
        ...CLUSTER.sku_details,
        plan: { sku_item_price_id: 9002, sku_type: 'committed' }
      }
    });
    await expect(
      runCli([...TC, 'scale', '501', '--nodes', '3'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_TRAINING_CLUSTER_COMMITTED' });

    mocks.getCluster.mockResolvedValueOnce(
      withStatus('Running', { workers: { ready: 0, total: 0 } })
    );
    await expect(
      runCli([...TC, 'scale', '501', '--nodes', '3'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_TRAINING_CLUSTER_NO_WORKERS' });
    expect(mocks.getUpgradePlans).not.toHaveBeenCalled();
  });
});

describe('tir training-cluster no-ops', () => {
  it.each([['Terminating'], ['Terminated']])(
    'terminate on %s writes nothing and exits 0',
    async (status) => {
      const mocks = clientMocks();
      mocks.getCluster.mockResolvedValue(withStatus(status));
      const output = await runCli(['--json', ...TC, 'terminate', '501'], mocks);
      expect(json(output)).toMatchObject({
        action: 'terminate',
        cancelled: false,
        changed: false,
        waited: false
      });
      expect(output.stderr).toContain('nothing changed');
      expect(mocks.runAction).not.toHaveBeenCalled();
    }
  );

  it('scale to the current size and image update to the current version write nothing', async () => {
    const mocks = clientMocks();
    expect(
      json(
        await runCli(['--json', ...TC, 'scale', '501', '--nodes', '2'], mocks)
      )
    ).toMatchObject({ changed: false, nodes: { after: 2, before: 2 } });
    expect(
      json(
        await runCli(
          ['--json', ...TC, 'update', '501', '--image-version-id', '12'],
          mocks
        )
      )
    ).toMatchObject({ change: 'image', changed: false });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });
});

describe('tir training-cluster prompts', () => {
  it.each([
    [['delete', '501']],
    [['terminate', '501']],
    [['scale', '501', '--nodes', '1', '--remove-node-name', 'e2e_node_1002']],
    [['restart', '501']],
    [['update', '501', '--image-version-id', '16']],
    [['ssh-key', 'detach', '501', '--ssh-key-id', '301']],
    [['sfs', 'detach', '501', '--sfs-id', '77']],
    [['node', 'reboot', '501', '--node-name', 'e2e_node_1002']]
  ])('%j needs --force without a terminal', async (args) => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      ssh_keys: [
        { label: 'laptop', pk: 301 },
        { label: 'ci', pk: 302 }
      ]
    });
    mocks.listImages.mockResolvedValue([
      {
        image_id: 3,
        name: 'Ubuntu Slurm',
        versions: [{ image_version_id: 16, version: 'next' }]
      }
    ]);
    await expect(runCli([...TC, ...args], mocks)).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      exitCode: 2
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
    expect(mocks.deleteCluster).not.toHaveBeenCalled();
    expect(mocks.rebootNode).not.toHaveBeenCalled();
  });

  it('deletes with --force and reports cancelled on a wrong typed name', async () => {
    const mocks = clientMocks();
    expect(
      json(await runCli(['--json', ...TC, 'delete', '501', '--force'], mocks))
    ).toEqual({
      action: 'delete',
      cancelled: false,
      message: 'Cluster deleted successfully',
      training_cluster_id: 501,
      waited: false
    });

    const declined = await runCli([...TC, 'delete', '501'], mocks, {
      confirm: true,
      runtime: { prompt: () => Promise.resolve('llm-train') }
    });
    expect(declined.stdout).toBe('Deletion cancelled.\n');
    expect(mocks.deleteCluster).toHaveBeenCalledTimes(1);
  });

  it('deletes once the cluster name is typed', async () => {
    const mocks = clientMocks();
    const prompt = vi.fn(() => Promise.resolve('llm-train-a'));
    await runCli([...TC, 'delete', '501'], mocks, {
      confirm: false,
      runtime: { prompt }
    });
    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Type the training cluster name to confirm (llm-train-a)'
      )
    );
    expect(mocks.deleteCluster).toHaveBeenCalledTimes(1);
  });
});

describe('tir training-cluster typed terminate', () => {
  it('terminates once the cluster name is typed, and a wrong name cancels', async () => {
    const mocks = clientMocks();
    const wrong = await runCli([...TC, 'terminate', '501'], mocks, {
      confirm: true,
      runtime: { prompt: () => Promise.resolve('llm-train') }
    });
    expect(wrong.stdout).toContain('ancel');
    expect(mocks.runAction).not.toHaveBeenCalled();

    const prompt = vi.fn(() => Promise.resolve('llm-train-a'));
    await runCli([...TC, 'terminate', '501'], mocks, {
      confirm: false,
      runtime: { prompt }
    });
    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Type the training cluster name to confirm (llm-train-a)'
      )
    );
    expect(mocks.runAction).toHaveBeenCalledTimes(1);
  });
});

describe('tir training-cluster terminate, scale, restart, update', () => {
  it('terminates and re-reads the cluster', async () => {
    const mocks = clientMocks();
    mocks.runAction.mockResolvedValueOnce('Cluster terminated successfully');
    mocks.getCluster
      .mockResolvedValueOnce(CLUSTER)
      .mockResolvedValueOnce(withStatus('Terminating'));
    const output = json(
      await runCli(['--json', ...TC, 'terminate', '501', '--force'], mocks)
    );
    expect(actionsSent(mocks)).toEqual([{ action: 'terminate_cluster' }]);
    expect(output).toMatchObject({
      changed: true,
      item: { status: 'terminating' },
      waited: false
    });
  });

  it('scales up by the difference after checking free nodes nearby', async () => {
    const mocks = clientMocks();
    const output = json(
      await runCli(
        ['--json', ...TC, 'scale', '501', '--nodes', '4', '--force'],
        mocks
      )
    );
    expect(actionsSent(mocks)).toEqual([
      { action: 'scale_cluster', additional_nodes: 2 }
    ]);
    expect(output).toMatchObject({
      action: 'scale',
      cancelled: false,
      changed: true,
      nodes: { after: 4, before: 2 },
      removed_node_names: [],
      training_cluster_id: 501
    });

    await expect(
      runCli([...TC, 'scale', '501', '--nodes', '5'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_NO_CAPACITY',
      message: 'Only 2 more nodes are free next to this cluster.'
    });
  });

  it.each([
    [0, 'No more nodes are free next to this cluster.'],
    [1, 'Only 1 more node is free next to this cluster.']
  ])(
    'says how many nodes are free when there are %i',
    async (free, message) => {
      const mocks = clientMocks();
      mocks.getUpgradePlans.mockResolvedValue({
        ...SKU,
        available_inventory_count: free
      });
      await expect(
        runCli([...TC, 'scale', '501', '--nodes', '5'], mocks)
      ).rejects.toMatchObject({ code: 'TIR_NO_CAPACITY', message });
    }
  );

  it('asks with the price before adding nodes', async () => {
    const mocks = clientMocks();
    await expect(
      runCli([...TC, 'scale', '501', '--nodes', '4'], mocks)
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [
        expect.stringMatching(
          /to 4 nodes\? This adds 2 nodes at [\d.]+ INR per node per hour, [\d.]+ INR per hour more\. Continue\?$/
        )
      ]
    });
    expect(actionsSent(mocks)).toEqual([]);
  });

  it('scales down by name, checking count and membership', async () => {
    const mocks = clientMocks();
    await runCli(
      [
        ...TC,
        'scale',
        '501',
        '--nodes',
        '1',
        '--remove-node-name',
        'e2e_node_1002',
        '--force'
      ],
      mocks
    );
    expect(actionsSent(mocks)).toEqual([
      {
        action: 'scale_down',
        node_alias_names: ['e2e_node_1002'],
        scale_down_nodes_count: 1
      }
    ]);

    await expect(
      runCli([...TC, 'scale', '501', '--nodes', '1', '--force'], mocks)
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      runCli(
        [
          ...TC,
          'scale',
          '501',
          '--nodes',
          '1',
          '--remove-node-name',
          'e2e_node_9',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'e2e_node_9 is not a node of training cluster 501.'
    });
  });

  it.each([
    ['cluster', 'restart_cluster'],
    ['workers', 'restart_workers'],
    ['login', 'restart_loginset']
  ])('restarts scope %s with %s and item null', async (scope, action) => {
    const mocks = clientMocks();
    mocks.runAction.mockResolvedValueOnce('Cluster restarted successfully');
    const output = json(
      await runCli(
        ['--json', ...TC, 'restart', '501', '--scope', scope, '--force'],
        mocks
      )
    );
    expect(actionsSent(mocks)).toEqual([{ action }]);
    expect(output).toEqual({
      action: 'restart',
      cancelled: false,
      changed: true,
      item: null,
      scope,
      training_cluster_id: 501,
      waited: false
    });
  });

  it('converts to committed on the current machine type', async () => {
    const mocks = clientMocks();
    const output = json(
      await runCli(
        [
          '--json',
          ...TC,
          'update',
          '501',
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '9002',
          '--post-commit-behavior',
          'hourly',
          '--force'
        ],
        mocks
      )
    );
    expect(actionsSent(mocks)).toEqual([
      {
        action: 'convert_to_committed',
        committed_instance_policy: 'convert_to_hourly_billing',
        next_sku_item_price_id: 9001,
        sku_item_price_id: 9002
      }
    ]);
    expect(output).toMatchObject({ change: 'billing', changed: true });
  });

  it('takes the renewal rule from the cluster, not upgrade-plans', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      sku_details: {
        ...CLUSTER.sku_details,
        specs: { ...CLUSTER.sku_details!.specs!, variant: 'partner' }
      }
    });
    mocks.getUpgradePlans.mockResolvedValue({ ...SKU, variant: 'e2e' });

    await expect(
      runCli(
        [
          ...TC,
          'update',
          '501',
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '9002',
          '--post-commit-behavior',
          'auto-renew',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining('cannot renew automatically')
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it.each([
    [['--committed-plan-id', '9002'], 'returns to hourly billing only'],
    [['--billing-type', 'hourly'], 'returns to hourly billing only'],
    [['--post-commit-behavior', 'delete'], 'only be set when converting'],
    [['--billing-type', 'committed'], 'needs --committed-plan-id'],
    [[], 'exactly one change'],
    [
      ['--image-version-id', '12', '--billing-type', 'committed'],
      'exactly one change'
    ]
  ])('update %j is a usage error', async (extra, message) => {
    const mocks = clientMocks();
    await expect(
      runCli([...TC, 'update', '501', ...extra], mocks)
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining(message)
    });
    expect(mocks.getCluster).not.toHaveBeenCalled();
  });

  it('refuses to convert a committed, private or CPU cluster', async () => {
    const convert = [
      ...TC,
      'update',
      '501',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '9002',
      '--force'
    ];
    for (const cluster of [
      { ...CLUSTER, private_cloud_id: 9 },
      {
        ...CLUSTER,
        sku_details: { ...CLUSTER.sku_details, specs: { series: 'CPU' } }
      }
    ]) {
      const mocks = clientMocks();
      mocks.getCluster.mockResolvedValue(cluster);
      await expect(runCli(convert, mocks)).rejects.toMatchObject({
        code: 'TIR_TRAINING_CLUSTER_NOT_CONVERTIBLE'
      });
      expect(mocks.runAction).not.toHaveBeenCalled();
    }

    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      sku_details: {
        ...CLUSTER.sku_details,
        plan: { sku_item_price_id: 9002, sku_type: 'committed' }
      }
    });
    await expect(runCli(convert, mocks)).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_COMMITTED'
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('rewrites the infrastructure failure as a write that may be partly applied', async () => {
    const mocks = clientMocks();
    mocks.runAction.mockRejectedValueOnce(
      apiError(
        412,
        'Failed to update cluster on infrastructure',
        'Precondition Failed'
      )
    );
    await expect(
      runCli([...TC, 'scale', '501', '--nodes', '3', '--force'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1,
      suggestion: expect.stringContaining('node list 501')
    });
  });

  it.each([
    [
      "Chart 'v1.0' is no longer supported at Delhi",
      'TIR_TRAINING_CLUSTER_RETIRED_VERSION'
    ],
    [
      "Chart 'v1.0' cannot render against operator CRD generation 'v1beta1' now installed at Delhi, so this cluster cannot be modified.",
      'TIR_TRAINING_CLUSTER_RETIRED_VERSION'
    ],
    [
      "No active Slurm configuration exists for location 'Delhi'.",
      'TIR_TRAINING_CLUSTER_UNAVAILABLE'
    ]
  ])('hides the API guard text in "%s"', async (text, code) => {
    const mocks = clientMocks();
    mocks.runAction.mockRejectedValueOnce(apiError(412, text));
    const error = await runCli(
      [...TC, 'restart', '501', '--force'],
      mocks
    ).catch((e: unknown) => e);

    expect(error).toMatchObject({ code });
    const failure = error as AppError;
    const shown = [
      failure.message,
      ...failure.details,
      failure.suggestion ?? ''
    ].join('\n');
    expect(shown).not.toMatch(/Chart|operator|Slurm configuration|admin/);
  });
});

describe('tir training-cluster ssh keys', () => {
  it('adds only the caller own new keys and keeps keys other members added', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      ssh_keys: [{ label: 'colleague', pk: 350 }]
    });
    const output = json(
      await runCli(
        ['--json', ...TC, 'ssh-key', 'attach', '501', '--ssh-key-id', '302'],
        mocks
      )
    );
    expect(actionsSent(mocks)).toEqual([
      { action: 'update_ssh_keys', ssh_key_ids: [350, 302] }
    ]);
    expect(output).toEqual({
      action: 'ssh-key-attach',
      done_ids: [302],
      ssh_key_ids: [302],
      training_cluster_id: 501
    });

    await expect(
      runCli([...TC, 'ssh-key', 'attach', '501', '--ssh-key-id', '399'], mocks)
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'SSH key 399 is not one of your keys.'
    });
  });

  it('does nothing for keys already attached, with a warning', async () => {
    const mocks = clientMocks();
    const output = await runCli(
      ['--json', ...TC, 'ssh-key', 'attach', '501', '--ssh-key-id', '301'],
      mocks
    );
    expect(json(output)).toMatchObject({
      done_ids: [],
      warnings: [expect.stringContaining('301 is already on')]
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('refuses to remove the last key and removes the rest', async () => {
    const mocks = clientMocks();
    await expect(
      runCli(
        [...TC, 'ssh-key', 'detach', '501', '--ssh-key-id', '301', '--force'],
        mocks
      )
    ).rejects.toMatchObject({ exitCode: 2 });

    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      ssh_keys: [
        { label: 'laptop', pk: 301 },
        { label: 'ci', pk: 302 }
      ]
    });
    const output = json(
      await runCli(
        [
          '--json',
          ...TC,
          'ssh-key',
          'detach',
          '501',
          '--ssh-key-id',
          '302',
          '--force'
        ],
        mocks
      )
    );
    expect(actionsSent(mocks)).toEqual([
      { action: 'update_ssh_keys', ssh_key_ids: [301] }
    ]);
    expect(output).toMatchObject({ cancelled: false, done_ids: [302] });
  });

  it("changes the admin user's keys on a cluster that has one", async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      admin_ssh_keys: [
        { label: 'colleague', pk: 350 },
        { label: 'laptop', pk: 301 }
      ],
      default_admin_login: 'admin',
      ssh_keys: []
    });
    await runCli(
      ['--json', ...TC, 'ssh-key', 'attach', '501', '--ssh-key-id', '302'],
      mocks
    );
    await runCli(
      [
        '--json',
        ...TC,
        'ssh-key',
        'detach',
        '501',
        '--ssh-key-id',
        '301',
        '--force'
      ],
      mocks
    );
    expect(actionsSent(mocks)).toEqual([
      { action: 'update_ssh_keys', ssh_key_ids: [350, 301, 302] },
      { action: 'update_ssh_keys', ssh_key_ids: [350] }
    ]);
  });
});

describe('tir training-cluster nodes and jobs', () => {
  it('joins XID errors to nodes and keeps Slurm states as sent', async () => {
    const output = json(
      await runCli(['--json', ...TC, 'node', 'list', '501'], clientMocks())
    );
    const items = output.items as Record<string, unknown>[];
    expect(items).toHaveLength(4);
    expect(items[1]).toEqual({
      gpu: { total: 8 },
      name: 'e2e_node_1002',
      slurm_name: 'slinky-1',
      state: 'MIXED',
      status: 'ready',
      xid_errors: [
        { code: 79, gpu: 'gpu-3', message: 'GPU has fallen off the bus' }
      ]
    });
    expect(items[0]).toMatchObject({ xid_errors: [] });
  });

  it('reboots only a node with XID errors that is not rebooting', async () => {
    const mocks = clientMocks();
    const output = json(
      await runCli(
        [
          '--json',
          ...TC,
          'node',
          'reboot',
          '501',
          '--node-name',
          'e2e_node_1002',
          '--force'
        ],
        mocks
      )
    );
    expect(mocks.rebootNode).toHaveBeenCalledWith(501, 'e2e_node_1002');
    expect(output).toEqual({
      action: 'node-reboot',
      cancelled: false,
      node_name: 'e2e_node_1002',
      training_cluster_id: 501
    });

    await expect(
      runCli(
        [
          ...TC,
          'node',
          'reboot',
          '501',
          '--node-name',
          'e2e_node_1001',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE',
      message: expect.stringContaining('reports no GPU errors')
    });

    const rebooting = structuredClone(
      (await import('./fixtures.js')).MONITORING
    );
    rebooting.node_status.nodes[1]!.status = 'rebooting';
    mocks.getMonitoring.mockResolvedValueOnce(rebooting);
    await expect(
      runCli(
        [
          ...TC,
          'node',
          'reboot',
          '501',
          '--node-name',
          'e2e_node_1002',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE',
      message: 'e2e_node_1002 is already rebooting. Try again once it is back.'
    });
    expect(mocks.rebootNode).toHaveBeenCalledTimes(1);
  });

  it('passes the reboot race 409 through and hides the infrastructure reply', async () => {
    const mocks = clientMocks();
    mocks.rebootNode.mockRejectedValueOnce(
      apiError(409, 'The node is already rebooting. Try again once it is back.')
    );
    await expect(
      runCli(
        [
          ...TC,
          'node',
          'reboot',
          '501',
          '--node-name',
          'e2e_node_1002',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE',
      exitCode: 1
    });

    mocks.rebootNode.mockRejectedValueOnce(
      apiError(412, 'Failed to trigger node reboot.')
    );
    const error = await runCli(
      [
        ...TC,
        'node',
        'reboot',
        '501',
        '--node-name',
        'e2e_node_1002',
        '--force'
      ],
      mocks
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ message: 'TIR could not reboot the node.' });
  });

  it('labels platform checks and keeps open-ended counts', async () => {
    const mocks = clientMocks();
    const output = json(
      await runCli(['--json', ...TC, 'job', 'list', '501'], mocks)
    );
    expect(output.counts).toMatchObject({ CANCELLED: 1, RUNNING: 1 });
    expect(output.items).toEqual([
      expect.objectContaining({
        job_id: 41,
        platform_health_check: false,
        state: 'RUNNING'
      }),
      expect.objectContaining({
        job_id: 42,
        platform_health_check: true,
        state: 'CANCELLED'
      })
    ]);
    expect(
      (await runCli([...TC, 'job', 'list', '501'], mocks)).stdout
    ).toContain('Platform check');
  });
});

describe('tir training-cluster storage', () => {
  it('lists mounted storage with read-only and login-home flags', async () => {
    const output = json(
      await runCli(['--json', ...TC, 'sfs', 'list', '501'], clientMocks())
    );
    expect(output).toEqual({
      action: 'sfs-list',
      items: [
        {
          holds_login_homes: false,
          id: 77,
          mount_path: '/shared',
          name: 'shared-a',
          read_only: false
        },
        {
          holds_login_homes: false,
          id: 78,
          mount_path: '/shared-b',
          name: 'shared-b',
          read_only: false
        }
      ],
      training_cluster_id: 501
    });
  });

  it('attaches in one call with the stored name and never prompts', async () => {
    const mocks = clientMocks();
    const output = json(
      await runCli(
        ['--json', ...TC, 'sfs', 'attach', '501', '--sfs-id', '79:/c'],
        mocks
      )
    );
    expect(actionsSent(mocks)).toEqual([
      {
        action: 'add_sfs',
        sfs_mount_list: [{ id: 79, mount_path: '/c', name: 'shared-c' }]
      }
    ]);
    expect(output).toEqual({
      action: 'sfs-attach',
      done_ids: [79],
      sfs_ids: [79],
      training_cluster_id: 501
    });
  });

  it('says a disk dataset cannot be mounted', async () => {
    const mocks = clientMocks();
    await expect(
      runCli(
        [...TC, 'dataset', 'attach', '501', '--dataset-id', '4375:/data'],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: expect.stringContaining('or it is a disk'),
      suggestion: 'Run `e2ectl dataset list --type eos`.'
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('exits 1 for an id that is not in the project, like create', async () => {
    const mocks = clientMocks();
    await expect(
      runCli([...TC, 'sfs', 'attach', '501', '--sfs-id', '80:/new'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: expect.stringContaining('not in this project')
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it.each([
    [['--sfs-id', '77:/new'], 'already mounted'],
    [['--sfs-id', '79:/shared'], 'already used'],
    [['--sfs-id', '79:/a', '--sfs-id', '78:/a'], 'used more than once'],
    [['--sfs-id', '79'], 'Give a mount path']
  ])('attach %j is refused locally', async (extra, message) => {
    const mocks = clientMocks();
    await expect(
      runCli([...TC, 'sfs', 'attach', '501', ...extra], mocks)
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining(message)
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('detaches SFS one per call and reports what was done before a failure', async () => {
    const mocks = clientMocks();
    mocks.listStorage.mockImplementation((_id, type, mounted) =>
      Promise.resolve(
        type === 'sfs'
          ? SFS_MOUNTED
          : type === 'dataset' && mounted
            ? [{ id: 66, mount_path: '/data', name: 'corpus' }]
            : []
      )
    );
    mocks.runAction
      .mockResolvedValueOnce(CLUSTER)
      .mockRejectedValueOnce(apiError(400, 'Something else went wrong'));
    const error = await runCli(
      [
        ...TC,
        'sfs',
        'detach',
        '501',
        '--sfs-id',
        '77',
        '--sfs-id',
        '78',
        '--force'
      ],
      mocks
    ).catch((e: unknown) => e);
    expect(actionsSent(mocks)).toEqual([
      { action: 'remove_sfs', sfs_id: 77 },
      { action: 'remove_sfs', sfs_id: 78 }
    ]);
    expect(error).toMatchObject({ doneIds: [77], exitCode: 1 });
  });

  it('detaches datasets in one call, all or nothing', async () => {
    const mocks = clientMocks();
    mocks.listStorage.mockImplementation((_id, type) =>
      Promise.resolve(
        type === 'dataset'
          ? [{ id: 66, mount_path: '/data', name: 'corpus' }]
          : SFS_MOUNTED
      )
    );
    mocks.runAction.mockRejectedValueOnce(apiError(400, 'nope'));
    await expect(
      runCli(
        [...TC, 'dataset', 'detach', '501', '--dataset-id', '66', '--force'],
        mocks
      )
    ).rejects.toMatchObject({ doneIds: [] });
    expect(actionsSent(mocks)).toEqual([
      { action: 'remove_dataset', dataset_ids: [66] }
    ]);
  });

  it('keeps one mount, the login home volume and only mounted ids', async () => {
    const mocks = clientMocks();
    mocks.listStorage.mockImplementation((_id, type) =>
      Promise.resolve(
        type === 'sfs'
          ? [
              {
                id: 77,
                is_persistent_storage: false,
                mount_path: '/shared',
                name: 'shared-a'
              }
            ]
          : []
      )
    );
    await expect(
      runCli(
        [...TC, 'sfs', 'detach', '501', '--sfs-id', '77', '--force'],
        mocks
      )
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining('at least one')
    });
    await expect(
      runCli(
        [...TC, 'sfs', 'detach', '501', '--sfs-id', '78', '--force'],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    mocks.listStorage.mockImplementation((_id, type) =>
      Promise.resolve(
        type === 'sfs'
          ? [
              {
                id: 77,
                is_persistent_storage: true,
                mount_path: '/home',
                name: 'homes'
              },
              { id: 78, mount_path: '/b', name: 'b' }
            ]
          : []
      )
    );
    await expect(
      runCli(
        [...TC, 'sfs', 'detach', '501', '--sfs-id', '77', '--force'],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LOGIN_HOME_VOLUME',
      suggestion: expect.stringContaining('login disable 501') as unknown
    });

    mocks.getCluster.mockResolvedValue({ ...CLUSTER, ldap_by_default: true });
    await expect(
      runCli(
        [...TC, 'sfs', 'detach', '501', '--sfs-id', '77', '--force'],
        mocks
      )
    ).rejects.toMatchObject({
      suggestion:
        'This cluster has had login users from the start, so it keeps this volume until the cluster is deleted.'
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it.each([['list'], ['attach'], ['detach']])(
    'refuses pfs %s outside Delhi before any call',
    async (verb) => {
      const mocks = clientMocks();
      const extra =
        verb === 'list' ? [] : ['--pfs-id', verb === 'attach' ? '88:/p' : '88'];
      await expect(
        runCli([...TC, 'pfs', verb, '501', ...extra], mocks, {
          location: 'Chennai'
        })
      ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
      expect(mocks.getCluster).not.toHaveBeenCalled();
    }
  );
});

const SFS_MOUNTED = [
  { id: 77, is_mounted: true, mount_path: '/shared', name: 'shared-a' },
  { id: 78, is_mounted: true, mount_path: '/shared-b', name: 'shared-b' }
];

describe('tir training-cluster cancelled and validation paths', () => {
  const TWO_KEYS = {
    ...CLUSTER,
    ssh_keys: [
      { label: 'laptop', pk: 301 },
      { label: 'ci', pk: 302 }
    ]
  };

  it('reports declined prompts as cancelled', async () => {
    const terminate = await runCli([...TC, 'terminate', '501'], clientMocks(), {
      confirm: false
    });
    expect(terminate.stdout).toMatch(/cancel/i);

    const restart = await runCli(
      [...TC, 'restart', '501', '--scope', 'cluster'],
      clientMocks(),
      { confirm: false }
    );
    expect(restart.stdout).toMatch(/cancel/i);

    const resizeMocks = clientMocks();
    const resize = await runCli(
      [
        ...TC,
        'scale',
        '501',
        '--nodes',
        '1',
        '--remove-node-name',
        'e2e_node_1002'
      ],
      resizeMocks,
      { confirm: false }
    );
    expect(resize.stdout).toMatch(/cancel/i);

    const ssh = clientMocks();
    ssh.getCluster.mockResolvedValue(TWO_KEYS);
    const detach = await runCli(
      [...TC, 'ssh-key', 'detach', '501', '--ssh-key-id', '301'],
      ssh,
      { confirm: false }
    );
    expect(detach.stdout).toMatch(/cancel/i);

    const storage = await runCli(
      [...TC, 'sfs', 'detach', '501', '--sfs-id', '77'],
      clientMocks(),
      { confirm: false }
    );
    expect(storage.stdout).toMatch(/cancel/i);

    const imageMocks = clientMocks();
    imageMocks.listImages.mockResolvedValue([
      {
        image_id: 3,
        name: 'Ubuntu Slurm',
        versions: [{ image_version_id: 16, version: 'next' }]
      }
    ]);
    const image = await runCli(
      [...TC, 'update', '501', '--image-version-id', '16'],
      imageMocks,
      { confirm: false }
    );
    expect(image.stdout).toMatch(/cancel/i);
  });

  it('warns that root SSH stops when the new image adds an admin user', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      ldap_by_default: true,
      persistent_login_enabled: true
    });
    mocks.listImages.mockResolvedValue([
      {
        image_id: 3,
        name: 'Ubuntu Slurm',
        versions: [
          { default_admin: true, image_version_id: 16, version: 'next' },
          { image_version_id: 17, version: 'plain' }
        ]
      }
    ]);
    const asked: string[] = [];
    for (const version of ['16', '17']) {
      await runCli(
        [...TC, 'update', '501', '--image-version-id', version],
        mocks,
        { asked, confirm: false }
      );
    }
    expect(asked[0]).toContain(
      'Root SSH login then stops: log in as admin-501 and use sudo for root.'
    );
    expect(asked[1]).not.toContain('Root SSH');
  });

  it('refuses local validation errors before any write', async () => {
    const cases: [[string, ...string[]], string][] = [
      [
        ['scale', '501', '--nodes', '2', '--remove-node-name', 'e2e_node_1002'],
        'nothing to remove'
      ],
      [
        ['scale', '501', '--nodes', '3', '--remove-node-name', 'e2e_node_1002'],
        'only for scaling down'
      ],
      [
        [
          'scale',
          '501',
          '--nodes',
          '1',
          '--remove-node-name',
          'e2e_node_1002',
          '--remove-node-name',
          'e2e_node_1002'
        ],
        'more than once'
      ]
    ];

    for (const [args, message] of cases) {
      const mocks = clientMocks();
      await expect(runCli([...TC, ...args], mocks)).rejects.toMatchObject({
        exitCode: 2,
        message: expect.stringContaining(message) as string
      });
      expect(mocks.runAction).not.toHaveBeenCalled();
    }
  });

  it('refuses a node that is not part of the cluster', async () => {
    const mocks = clientMocks();

    await expect(
      runCli(
        [
          ...TC,
          'node',
          'reboot',
          '501',
          '--node-name',
          'not-a-node',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      exitCode: 1,
      message: 'not-a-node is not a node of training cluster 501.'
    });
    expect(mocks.rebootNode).not.toHaveBeenCalled();
  });
});
