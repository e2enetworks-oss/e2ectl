import { AppError } from '../../../../src/core/errors.js';
import {
  actionsSent,
  CLUSTER,
  clientMocks,
  runCli,
  SKU,
  type ClientMocks,
  type RunOutput
} from './fixtures.js';

// Project 4242 holds slice 401 of private cluster 31 (gpu-pool), whose plan
// is committed. Its nodes have local storage 91 (free), 92 (in use) and
// 93 (free).
const SLICE = {
  free_nodes_count: 3,
  id: 401,
  is_local_pv_enabled: true,
  nodes_count: 4,
  parent_private_cluster_id: 31,
  private_cluster_name: 'gpu-pool'
};
const NODES = [
  { id: 91, is_local_pv_available: true },
  { id: 92, is_local_pv_available: false },
  { id: 93, is_local_pv_available: true }
].map((storage) => ({
  local_pv: [storage],
  name: `e2e_node_10${storage.id}`
}));

const ON_PRIVATE = {
  ...CLUSTER,
  committed_info: {
    end_date: '2027-02-18',
    updation_policy: 'auto_renew'
  },
  private_cloud_id: 401,
  private_cloud_name: 'gpu-pool',
  sku_details: {
    ...CLUSTER.sku_details,
    plan: {
      committed_days: 90,
      currency: 'INR',
      sku_item_price_id: 815,
      sku_type: 'committed',
      unit_price: 450000
    }
  }
};

const TC = ['tir', 'training-cluster'];
const CREATE = [
  ...TC,
  'create',
  '--name',
  'llm-train-b',
  '--nodes',
  '2',
  '--image-version-id',
  '12',
  '--ssh-key-id',
  '301',
  '--sfs-id',
  '77:/shared'
];
const ON_31 = [...CREATE, '--private-cluster-id', '31'];

function privateMocks(slice: object = SLICE) {
  return {
    listNodes: vi.fn(() => Promise.resolve(NODES)),
    listProjectAllocations: vi.fn(() => Promise.resolve([slice]))
  };
}

function mocksWith(free: number | null): ClientMocks {
  const mocks = clientMocks();
  mocks.listPlans.mockResolvedValue([
    { ...SKU, available_inventory_count: free }
  ] as never);
  mocks.createCluster.mockResolvedValue({
    ...ON_PRIVATE,
    status: 'Creating'
  });
  mocks.getCluster.mockResolvedValue(ON_PRIVATE);
  return mocks;
}

async function run(
  args: string[],
  mocks: ClientMocks,
  options: Parameters<typeof runCli>[2] & {
    privateCluster?: ReturnType<typeof privateMocks>;
  } = {}
): Promise<RunOutput> {
  const client = options.privateCluster ?? privateMocks();
  return await runCli(args, mocks, {
    ...options,
    runtime: { createTirPrivateClusterClient: () => client as never }
  });
}

describe('tir training-cluster create on a private cluster', () => {
  it("sends the project's slice and no plan, asks nothing and says what is billed", async () => {
    const mocks = mocksWith(2);
    const asked: string[] = [];
    const output = JSON.parse(
      (await run(['--json', ...ON_31], mocks, { asked })).stdout
    ) as Record<string, unknown>;

    expect(mocks.listPlans.mock.calls).toEqual([[401]]);
    expect(mocks.createCluster).toHaveBeenCalledWith({
      dataset_mount_list: [],
      image_version_id: 12,
      lifecycle_script: '',
      name: 'llm-train-b',
      no_of_nodes: 2,
      pfs_mount_list: [],
      private_cloud_id: 401,
      script_added: false,
      security_group_id: 41,
      sfs_mount_list: [{ id: 77, mount_path: '/shared', name: 'shared-a' }],
      admin_ssh_key_ids: [],
      home_dir_sfs_id: 77,
      ssh_key_ids: [301]
    });
    expect(asked).toEqual([]);
    expect(output).toMatchObject({
      billing: { billing_type: 'private-cluster' },
      cancelled: false,
      items: [
        {
          billing: { billing_type: 'private-cluster', unit_price: null },
          private_cluster_name: 'gpu-pool'
        }
      ],
      warnings: [
        expect.stringContaining('Using security group 41'),
        'The training cluster runs on private cluster 31 (gpu-pool), whose plan covers the compute: it is not billed per hour.'
      ]
    });
  });

  it('sends one available local storage per node', async () => {
    const mocks = mocksWith(null);
    await run(
      [...ON_31, '--local-storage-id', '91', '--local-storage-id', '93'],
      mocks
    );
    expect(mocks.createCluster).toHaveBeenCalledWith(
      expect.objectContaining({
        local_storage_ids: [91, 93],
        private_cloud_id: 401
      })
    );
  });

  it.each([
    [['--plan-id', '9001'], '--plan-id'],
    [['--billing-type', 'committed'], '--billing-type committed'],
    [['--committed-plan-id', '9002'], '--committed-plan-id'],
    [['--post-commit-behavior', 'hourly'], '--post-commit-behavior']
  ])('refuses %j before any call', async (extra, flag) => {
    const mocks = mocksWith(2);
    const privateCluster = privateMocks();
    await expect(
      run([...ON_31, ...extra], mocks, { privateCluster })
    ).rejects.toMatchObject({
      exitCode: 2,
      message: `${flag} does not go with --private-cluster-id: the cluster's plan covers the compute.`,
      suggestion: expect.stringContaining('--nodes')
    });
    expect(privateCluster.listProjectAllocations).not.toHaveBeenCalled();
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it.each([
    [
      [...CREATE, '--plan-id', '9001', '--local-storage-id', '91'],
      '--local-storage-id needs --private-cluster-id.'
    ],
    [
      [...ON_31, '--local-storage-id', '91'],
      'Local storage is one per node: 2 nodes need 2 --local-storage-id, not 1.'
    ],
    [
      [
        ...ON_31,
        '--nodes',
        '1',
        '--local-storage-id',
        '91',
        '--local-storage-id',
        '93'
      ],
      'Local storage is one per node: 1 node needs 1 --local-storage-id, not 2.'
    ]
  ])('refuses local storage flags that do not fit', async (args, message) => {
    const mocks = mocksWith(2);
    await expect(run(args, mocks)).rejects.toMatchObject({
      exitCode: 2,
      message
    });
    expect(mocks.listPlans).not.toHaveBeenCalled();
  });

  it('names --private-cluster-id when neither it nor a plan is given', async () => {
    await expect(run(CREATE, clientMocks())).rejects.toMatchObject({
      exitCode: 2,
      suggestion: expect.stringContaining('--private-cluster-id')
    });
  });

  it.each([
    [1, 'has room for a training cluster of at most 1 node in this project'],
    [0, 'has no free nodes for a training cluster in this project']
  ])('refuses more nodes than the %i free', async (free, message) => {
    const mocks = mocksWith(free);
    await expect(run(ON_31, mocks)).rejects.toMatchObject({
      code: 'TIR_PRIVATE_CLUSTER_FULL',
      exitCode: 1,
      message: expect.stringContaining(message)
    });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it('reads an empty plan list or a 412 as no free nodes, and passes other failures on', async () => {
    const mocks = mocksWith(2);
    mocks.listPlans.mockResolvedValueOnce([]);
    await expect(run(ON_31, mocks)).rejects.toMatchObject({
      code: 'TIR_PRIVATE_CLUSTER_FULL'
    });

    const refused = (httpStatus: number) =>
      new AppError('TIR API request failed', {
        code: 'API_REQUEST_FAILED',
        httpStatus
      });
    mocks.listPlans.mockRejectedValueOnce(refused(412));
    await expect(run(ON_31, mocks)).rejects.toMatchObject({
      code: 'TIR_PRIVATE_CLUSTER_FULL'
    });

    mocks.listPlans.mockRejectedValueOnce(refused(503));
    await expect(run(ON_31, mocks)).rejects.toMatchObject({ httpStatus: 503 });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it.each([
    [SLICE, '92', 'TIR_TRAINING_CLUSTER_STORAGE_UNUSABLE', 'already in use'],
    [SLICE, '99', 'TIR_NOT_FOUND', "is not on this project's nodes"],
    [
      { ...SLICE, is_local_pv_enabled: false },
      '91',
      'TIR_TRAINING_CLUSTER_STORAGE_UNUSABLE',
      'has no local storage'
    ]
  ])(
    'refuses local storage it cannot use',
    async (slice, storage, code, message) => {
      const mocks = mocksWith(2);
      await expect(
        run([...ON_31, '--nodes', '1', '--local-storage-id', storage], mocks, {
          privateCluster: privateMocks(slice)
        })
      ).rejects.toMatchObject({
        code,
        exitCode: 1,
        message: expect.stringContaining(message)
      });
      expect(mocks.createCluster).not.toHaveBeenCalled();
    }
  );

  it('refuses a private cluster the project holds no nodes of', async () => {
    const mocks = mocksWith(2);
    await expect(
      run(ON_31, mocks, {
        privateCluster: privateMocks({ ...SLICE, nodes_count: 0 })
      })
    ).rejects.toMatchObject({ code: 'TIR_PRIVATE_CLUSTER_NOT_IN_PROJECT' });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });

  it('does not call it billed when --wait runs out', async () => {
    const mocks = mocksWith(2);
    mocks.getCluster.mockResolvedValue({
      ...ON_PRIVATE,
      status: 'Creating'
    });
    await expect(
      run([...ON_31, '--wait', '--wait-timeout', '1s'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      message: 'Training cluster 501 still exists.'
    });
  }, 10_000);
});

describe('tir training-cluster that runs on a private cluster', () => {
  it("shows the private cluster, never the private cluster's own price or term", async () => {
    const mocks = mocksWith(2);
    const item = (
      JSON.parse(
        (await run(['--json', ...TC, 'get', '501'], mocks)).stdout
      ) as { item: Record<string, unknown> }
    ).item;
    expect(item).toMatchObject({
      billing: {
        billing_type: 'private-cluster',
        committed_days: null,
        committed_until: null,
        currency: null,
        plan_id: null,
        post_commit_behavior: null,
        unit_price: null
      },
      private_cluster_name: 'gpu-pool'
    });
    expect(JSON.stringify(item)).not.toContain('401');

    const detail = (await run([...TC, 'get', '501'], mocks)).stdout;
    expect(detail).toContain('Private cluster gpu-pool');
    expect(detail).toContain('included in the private cluster plan');
    expect(detail).not.toContain('450000');

    mocks.listClusters.mockResolvedValue([
      ON_PRIVATE,
      { ...ON_PRIVATE, private_cloud_name: null }
    ] as never);
    const list = (await run([...TC, 'list'], mocks)).stdout;
    expect(list).toContain('private cluster gpu-pool');
    expect(list).not.toContain('committed');
  });

  it('grows by nodes the private cluster already pays for, without a price', async () => {
    const mocks = mocksWith(2);
    const asked: string[] = [];
    await run([...TC, 'scale', '501', '--nodes', '3'], mocks, {
      asked,
      confirm: true
    });
    expect(asked).toEqual([
      'Grow training cluster llm-train-a (501) to 3 nodes? The added node comes from private cluster gpu-pool, whose plan already covers it. Continue?'
    ]);
    expect(actionsSent(mocks)).toEqual([
      { action: 'scale_cluster', additional_nodes: 1 }
    ]);

    asked.length = 0;
    await run([...TC, 'scale', '501', '--nodes', '4'], mocks, {
      asked,
      confirm: false
    });
    expect(asked[0]).toContain(
      'The added nodes come from private cluster gpu-pool, whose plan already covers them.'
    );
    expect(mocks.runAction).toHaveBeenCalledTimes(1);
  });

  it('refuses to grow past the free nodes near it', async () => {
    const mocks = mocksWith(2);
    mocks.getUpgradePlans.mockResolvedValue({
      ...SKU,
      available_inventory_count: 0,
      plans: []
    });
    await expect(
      run([...TC, 'scale', '501', '--nodes', '3', '--force'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NO_CAPACITY' });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('shrinks by node name', async () => {
    const mocks = mocksWith(2);
    await run(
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
  });

  it('does not call it billed when the wait after scaling runs out', async () => {
    const mocks = mocksWith(2);
    await expect(
      run(
        [
          ...TC,
          'scale',
          '501',
          '--nodes',
          '3',
          '--force',
          '--wait',
          '--wait-timeout',
          '1s'
        ],
        mocks
      )
    ).rejects.toMatchObject({ message: 'Training cluster 501 still exists.' });
  }, 10_000);

  it('cannot be converted, even when the private cluster is committed', async () => {
    const mocks = mocksWith(2);
    await expect(
      run(
        [
          ...TC,
          'update',
          '501',
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '9002',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_NOT_CONVERTIBLE',
      message:
        'Training cluster llm-train-a (501) runs on private cluster gpu-pool, whose plan covers it; it cannot be converted to committed billing.'
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('never says billing stops when it is terminated or deleted', async () => {
    const mocks = mocksWith(2);
    const asked: string[] = [];
    const terminated = await run([...TC, 'terminate', '501'], mocks, {
      asked,
      confirm: true,
      typed: 'llm-train-a'
    });
    await run([...TC, 'delete', '501'], mocks, {
      asked,
      confirm: true,
      typed: 'llm-train-a'
    });

    expect(terminated.stdout).toBe(
      'Terminating training cluster 501. Its nodes go back to private cluster gpu-pool.\n'
    );
    expect(asked).toHaveLength(2);
    for (const question of asked) {
      expect(question).toContain(
        'Running jobs stop, its nodes go back to private cluster gpu-pool, which is still billed.'
      );
    }
  });

  it('does not say billing stopped when the wait for terminate runs out', async () => {
    const mocks = mocksWith(2);
    await expect(
      run(
        [
          ...TC,
          'terminate',
          '501',
          '--force',
          '--wait',
          '--wait-timeout',
          '1s'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      suggestion: expect.stringMatching(/^Check /)
    });
  }, 10_000);
});
