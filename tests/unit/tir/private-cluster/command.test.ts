import { rebuildError } from '../../../../src/tir/api.js';
import { resolveTirPrivateClusterReference } from '../../../../src/tir/private-cluster/index.js';
import {
  apiError,
  CLUSTER,
  clientMocks,
  COMMITTED_CLUSTER,
  planMocks,
  run
} from './fixtures.js';

const ITEM = {
  allocations: [
    {
      free_nodes: 1,
      nodes: 3,
      project_id: 2,
      project_name: 'research',
      used_nodes: 2
    }
  ],
  billing: {
    billing_type: 'hourly',
    committed_days: null,
    committed_until: null,
    currency: 'INR',
    plan_id: 812,
    post_commit_behavior: null,
    unit_price: 250
  },
  created_at: '2026-11-20T09:00:00Z',
  id: 31,
  location: 'Delhi',
  name: 'gpu-pool',
  nodes: { allocated: 3, total: 4, unallocated: 1 },
  plan: {
    gpu: { count: 8, memory: '640GB', type: 'H100' },
    memory: '1800GB',
    name: 'GDC3.8xH100-30.1800',
    vcpu: 30
  },
  status: 'ready'
};

describe('tir private-cluster list, get and plan list', () => {
  it('lists clusters with nodes, plan, billing and projects, never the creator', async () => {
    const { stdout } = await run(['--json', 'tir', 'private-cluster', 'list']);

    expect(JSON.parse(stdout)).toEqual({ action: 'list', items: [ITEM] });
    expect(stdout).not.toContain('owner@example.com');
  });

  it('maps a committed cluster to its term and end-of-term behaviour', async () => {
    const client = clientMocks();
    client.getCluster.mockResolvedValueOnce(COMMITTED_CLUSTER);
    const { stdout } = await run(
      ['--json', 'tir', 'private-cluster', 'get', '31'],
      { client }
    );

    expect(client.getCluster).toHaveBeenCalledWith(31);
    expect(
      (JSON.parse(stdout) as { item: { billing: unknown } }).item.billing
    ).toEqual({
      billing_type: 'committed',
      committed_days: 90,
      committed_until: '2027-02-18T09:00:00Z',
      currency: 'INR',
      plan_id: 815,
      post_commit_behavior: 'hourly',
      unit_price: 450000
    });
  });

  it('copes with a cluster the API sends without optional fields', async () => {
    const client = clientMocks();
    client.getCluster.mockResolvedValueOnce({ id: 5, name: 'bare' });
    const { stdout } = await run(
      ['--json', 'tir', 'private-cluster', 'get', '5'],
      { client }
    );

    expect((JSON.parse(stdout) as { item: unknown }).item).toMatchObject({
      allocations: [],
      nodes: { allocated: null, total: null, unallocated: null },
      plan: { gpu: null, name: null, vcpu: null },
      status: ''
    });
  });

  it('rejects a cluster id that is not a positive number', async () => {
    await expect(
      run(['tir', 'private-cluster', 'get', 'abc'])
    ).rejects.toMatchObject({ code: 'INVALID_NUMERIC_ID' });
  });

  it('lists only the paid GPU and other-family plans the console offers', async () => {
    const plans = planMocks();
    const { stdout } = await run(
      ['--json', 'tir', 'private-cluster', 'plan', 'list'],
      { plans }
    );

    expect(plans.listPlans).toHaveBeenCalledWith({ service: 'private_cloud' });
    const parsed = JSON.parse(stdout) as {
      action: string;
      items: { name: string; series: string }[];
    };
    expect(parsed.action).toBe('plan-list');
    expect(parsed.items.map((item) => [item.name, item.series])).toEqual([
      ['GDC3.8xH100-30.1800', 'GPU'],
      ['8xH100-Commit', 'PARTNER']
    ]);
    expect(parsed.items[0]).toMatchObject({
      available_nodes: 6,
      committed: [{ days: 90, plan_id: 815, price: 450000 }],
      hourly: { plan_id: 812, price: 250 }
    });
  });
});

describe('tir private-cluster create', () => {
  const HOURLY = [
    'tir',
    'private-cluster',
    'create',
    '--name',
    'gpu-pool',
    '--plan-id',
    '812',
    '--nodes',
    '2'
  ];

  it('says what an hourly cluster costs and until when, then creates it', async () => {
    const client = clientMocks();
    const { prompts, stdout } = await run(HOURLY, {
      client,
      confirmAnswer: true
    });

    expect(prompts).toEqual([
      'This bills 500 INR per hour for 2 GDC3.8xH100-30.1800 nodes, from now until you delete the private cluster, whether or not anything runs on them. Continue?'
    ]);
    expect(client.createCluster).toHaveBeenCalledWith({
      is_mig_enabled: false,
      name: 'gpu-pool',
      nodes_count: 2,
      sku_item_price_id: 812
    });
    expect(stdout).toBe(
      'Created private cluster gpu-pool (31) with 4 nodes.\nAllocate nodes to a project with `e2ectl tir private-cluster allocation add 31 --nodes <n>`.\n'
    );
  });

  it('prints the created cluster and its billing as JSON', async () => {
    const { stdout } = await run(['--json', ...HOURLY, '--force']);

    expect(JSON.parse(stdout)).toEqual({
      action: 'create',
      billing: { billing_type: 'hourly' },
      cancelled: false,
      items: [ITEM],
      waited: false
    });
  });

  it('creates nothing when the prompt is declined', async () => {
    const client = clientMocks();
    const { stdout } = await run(HOURLY, {
      client,
      confirmAnswer: false
    });

    expect(client.createCluster).not.toHaveBeenCalled();
    expect(stdout).toBe('Create cancelled.\n');
  });

  it('needs --force without a terminal and names the charge', async () => {
    const client = clientMocks();
    const failure = run(['--json', ...HOURLY], { client });

    await expect(failure).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: [expect.stringContaining('500 INR per hour')],
      message:
        'This starts hourly billing for every node. Add --force to confirm.'
    });
    expect(client.createCluster).not.toHaveBeenCalled();
  });

  it('charges a committed term up front, says what happens after it, and renews on the same plan by default', async () => {
    const client = clientMocks();
    const { prompts } = await run(
      [
        'tir',
        'private-cluster',
        'create',
        '--name',
        'gpu-pool',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '815',
        '--nodes',
        '2'
      ],
      { client, confirmAnswer: true }
    );

    expect(prompts).toEqual([
      'This charges 900000 INR for 90 days now for 2 nodes and is not refunded. At the end of the term it renews and charges again. Continue?'
    ]);
    expect(client.createCluster).toHaveBeenCalledWith({
      committed_instance_policy: 'auto_renew',
      is_mig_enabled: false,
      name: 'gpu-pool',
      next_sku_item_price_id: 815,
      nodes_count: 2,
      sku_item_price_id: 815
    });
  });

  it('says a committed charge needs --force without a terminal', async () => {
    await expect(
      run([
        'tir',
        'private-cluster',
        'create',
        '--name',
        'gpu-pool',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '815'
      ])
    ).rejects.toMatchObject({
      message:
        'This charges for the full committed term now. Add --force to confirm.'
    });
  });

  it.each([
    ['hourly', 'convert_to_hourly_billing', 812],
    ['delete', 'auto_terminate', null]
  ])('sends the end-of-term choice %s', async (behavior, policy, next) => {
    const client = clientMocks();
    await run(
      [
        '--json',
        'tir',
        'private-cluster',
        'create',
        '--name',
        'gpu-pool',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '815',
        '--plan-id',
        '812',
        '--post-commit-behavior',
        behavior,
        '--force'
      ],
      { client }
    );

    expect(client.createCluster).toHaveBeenCalledWith(
      expect.objectContaining({
        committed_instance_policy: policy,
        next_sku_item_price_id: next
      })
    );
  });

  it('defaults a commitment that cannot renew to hourly, or delete without a counterpart', async () => {
    const client = clientMocks();
    const base = [
      '--json',
      'tir',
      'private-cluster',
      'create',
      '--name',
      'gov',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '915',
      '--force'
    ];

    // No --post-commit-behavior: the console derives hourly from the plan.
    await run(base, { client });
    expect(client.getStandardCounterpart).toHaveBeenCalledTimes(1);
    expect(client.getStandardCounterpart).toHaveBeenCalledWith('partner', 91);
    expect(client.createCluster).toHaveBeenCalledWith(
      expect.objectContaining({
        committed_instance_policy: 'convert_to_hourly_billing',
        next_sku_item_price_id: 812,
        sku_item_price_id: 915
      })
    );

    // Without a standard counterpart the console default is delete.
    client.getStandardCounterpart.mockResolvedValueOnce(null as never);
    client.createCluster.mockClear();
    await run(base, { client });
    expect(client.createCluster).toHaveBeenCalledWith(
      expect.objectContaining({
        committed_instance_policy: 'auto_terminate',
        next_sku_item_price_id: null,
        sku_item_price_id: 915
      })
    );

    // The human output says what happens at the end of the term.
    const shown = await run(base.slice(1), { client });
    expect(shown.stdout).toContain(
      'At the end of the term it moves to hourly billing.'
    );
  });

  it('moves an explicit hourly choice to its standard plan', async () => {
    const client = clientMocks();
    const base = [
      '--json',
      'tir',
      'private-cluster',
      'create',
      '--name',
      'gov',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '915',
      '--force'
    ];

    await run([...base, '--post-commit-behavior', 'hourly'], { client });
    expect(client.getStandardCounterpart).toHaveBeenCalledWith('partner', 91);
    expect(client.createCluster).toHaveBeenCalledWith(
      expect.objectContaining({
        committed_instance_policy: 'convert_to_hourly_billing',
        next_sku_item_price_id: 812,
        sku_item_price_id: 915
      })
    );

    client.getStandardCounterpart.mockResolvedValueOnce(null as never);
    await expect(
      run([...base, '--post-commit-behavior', 'hourly'], { client })
    ).rejects.toMatchObject({
      message: expect.stringContaining('no hourly plan to switch to')
    });
  });

  it.each([
    [['--name', 'x'], 'Pass --plan-id'],
    [
      ['--name', 'x', '--billing-type', 'committed'],
      'needs --committed-plan-id'
    ],
    [
      ['--name', 'x', '--plan-id', '812', '--committed-plan-id', '815'],
      'needs --billing-type committed'
    ],
    [
      ['--name', 'x', '--plan-id', '812', '--post-commit-behavior', 'delete'],
      'needs --billing-type committed'
    ],
    [['--name', 'x'.repeat(51), '--plan-id', '812'], 'the most is 50'],
    [
      ['--name', 'x', '--plan-id', '999'],
      'Plan 999 is not an hourly private cluster plan'
    ],
    [
      ['--name', 'x', '--plan-id', '5'],
      'Plan 5 is not an hourly private cluster plan'
    ],
    [['--name', 'x', '--plan-id', '812', '--nodes', '0'], 'at least 1'],
    [
      [
        '--name',
        'x',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '915',
        '--plan-id',
        '812'
      ],
      'different machine types'
    ]
  ])('refuses %j before any charge', async (flags, text) => {
    const client = clientMocks();
    await expect(
      run(['tir', 'private-cluster', 'create', ...flags, '--force'], {
        client
      })
    ).rejects.toMatchObject({ message: expect.stringContaining(text) });
    expect(client.createCluster).not.toHaveBeenCalled();
  });

  it('keeps a create with an unknown result uncertain, whatever its text', async () => {
    const client = clientMocks();
    client.createCluster.mockRejectedValueOnce(
      rebuildError(apiError(500, 'Private cluster name is already in use.'), {
        code: 'TIR_WRITE_UNCERTAIN',
        suggestion: undefined
      })
    );
    await expect(run([...HOURLY, '--force'], { client })).rejects.toMatchObject(
      {
        code: 'TIR_WRITE_UNCERTAIN'
      }
    );
  });

  it('refuses more nodes than the plan has free', async () => {
    await expect(
      run([...HOURLY.slice(0, -1), '7', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_NO_CAPACITY',
      message: 'Plan GDC3.8xH100-30.1800 has only 6 free nodes right now.'
    });
  });

  it.each([
    [
      'Private cluster name is already in use. Please choose a different name.',
      'TIR_PRIVATE_CLUSTER_NAME_TAKEN',
      'A private cluster named "gpu-pool" already exists in this account.'
    ],
    [
      'Inventory temporarily unavailable. Please try again after some time.',
      'TIR_NO_CAPACITY',
      undefined
    ],
    [
      'sku_item_price_id: Insufficient Credits! Please buy additional 65698.82 credits to launch the resource',
      'TIR_INSUFFICIENT_CREDIT',
      'The account needs 65698.82 more credits to create this private cluster.'
    ],
    [
      'Insufficient Credits',
      'TIR_INSUFFICIENT_CREDIT',
      'The account does not have enough credit for this private cluster.'
    ],
    ['Failed to create private cluster', 'TIR_WRITE_UNCERTAIN', undefined]
  ])('explains a refused create: %s', async (text, code, message) => {
    const client = clientMocks();
    client.createCluster.mockRejectedValueOnce(apiError(400, text));

    await expect(run([...HOURLY, '--force'], { client })).rejects.toMatchObject(
      { code, ...(message === undefined ? {} : { message }) }
    );
  });

  it('says only an Owner or Admin can create', async () => {
    const client = clientMocks();
    client.createCluster.mockRejectedValueOnce(
      apiError(
        403,
        "You don't have permission to access this service. Please verify your policy or project."
      )
    );

    await expect(run([...HOURLY, '--force'], { client })).rejects.toMatchObject(
      {
        code: 'TIR_FORBIDDEN',
        message: expect.stringContaining('account Owner or Admin')
      }
    );
  });

  it('passes other failures through unchanged', async () => {
    const client = clientMocks();
    const failure = new Error('socket closed');
    client.createCluster.mockRejectedValueOnce(failure);

    await expect(run([...HOURLY, '--force'], { client })).rejects.toBe(failure);
  });
});

describe('tir private-cluster allocation', () => {
  it('adds nodes to the project by sending its new total', async () => {
    const client = clientMocks();
    const { stdout } = await run(
      [
        '--json',
        'tir',
        'private-cluster',
        'allocation',
        'add',
        '31',
        '--nodes',
        '1'
      ],
      { client }
    );

    expect(client.setProjectNodes).toHaveBeenCalledWith(31, 2, 4);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'allocation-add',
      allocated_nodes: 4,
      private_cluster_id: 31,
      project_id: 2
    });
  });

  it('gives a project with no nodes yet its first ones', async () => {
    const client = clientMocks();
    await run(
      [
        'tir',
        'private-cluster',
        'allocation',
        'add',
        '31',
        '--nodes',
        '1',
        '--project-id',
        '7'
      ],
      { client }
    );

    expect(client.setProjectNodes).toHaveBeenCalledWith(31, 7, 1);
  });

  it('refuses more nodes than are unallocated', async () => {
    const client = clientMocks();
    await expect(
      run(
        ['tir', 'private-cluster', 'allocation', 'add', '31', '--nodes', '2'],
        {
          client
        }
      )
    ).rejects.toMatchObject({
      code: 'TIR_NO_CAPACITY',
      message: 'Private cluster gpu-pool (31) has 1 unallocated node.',
      suggestion: 'Pass --nodes 1 or fewer.'
    });

    client.getCluster.mockResolvedValueOnce({
      ...CLUSTER,
      unassigned_nodes_count: 0
    });
    await expect(
      run(
        ['tir', 'private-cluster', 'allocation', 'add', '31', '--nodes', '1'],
        {
          client
        }
      )
    ).rejects.toMatchObject({
      suggestion: expect.stringContaining('allocation remove 31')
    });
    expect(client.setProjectNodes).not.toHaveBeenCalled();
  });

  it('removes free nodes from the project by sending its new total', async () => {
    const client = clientMocks();
    const { stdout } = await run(
      ['tir', 'private-cluster', 'allocation', 'remove', '31', '--nodes', '1'],
      { client }
    );

    expect(client.setProjectNodes).toHaveBeenCalledWith(31, 2, 2);
    expect(stdout).toBe(
      'Project 2 now holds 2 nodes of private cluster gpu-pool (31); 1 unallocated.\n'
    );
  });

  it.each([
    [
      ['--nodes', '1', '--project-id', '7'],
      'USAGE',
      'Project 7 holds no nodes'
    ],
    [['--nodes', '4'], 'USAGE', 'Project 2 holds 3 nodes'],
    [
      ['--nodes', '2'],
      'TIR_PRIVATE_CLUSTER_NODES_IN_USE',
      'Only 1 of project 2'
    ],
    [['--nodes', 'two'], 'USAGE', 'whole number']
  ])('refuses to remove %j', async (flags, code, text) => {
    const client = clientMocks();
    await expect(
      run(['tir', 'private-cluster', 'allocation', 'remove', '31', ...flags], {
        client
      })
    ).rejects.toMatchObject({ code, message: expect.stringContaining(text) });
    expect(client.setProjectNodes).not.toHaveBeenCalled();
  });

  it('says to delete services first when none of the nodes are free', async () => {
    const client = clientMocks();
    client.getCluster.mockResolvedValueOnce({
      ...CLUSTER,
      nodes_distribution: [
        {
          private_cloud: { free_nodes_count: 0, nodes_count: 3 },
          project: { project_id: 2, project_name: 'research' }
        }
      ]
    });

    await expect(
      run(
        [
          'tir',
          'private-cluster',
          'allocation',
          'remove',
          '31',
          '--nodes',
          '1'
        ],
        {
          client
        }
      )
    ).rejects.toMatchObject({
      suggestion: 'Delete or stop the services on those nodes first.'
    });
  });

  it.each([
    [
      'Cannot remove the final node while the following resources are in stopped state: Endpoints: llm (stopped). Please delete them or update your SKU before proceeding.',
      'TIR_PRIVATE_CLUSTER_IN_USE'
    ],
    [
      'Cannot reduce by 1 nodes. Only 0 free nodes available in project.',
      'TIR_PRIVATE_CLUSTER_NODES_IN_USE'
    ],
    ['Not enough free nodes to assign to project', 'TIR_NO_CAPACITY'],
    ['Failed to reshuffle nodes across private clouds', 'TIR_WRITE_UNCERTAIN']
  ])('explains a refused move: %s', async (text, code) => {
    const client = clientMocks();
    client.setProjectNodes.mockRejectedValueOnce(apiError(412, text));

    await expect(
      run(
        [
          'tir',
          'private-cluster',
          'allocation',
          'remove',
          '31',
          '--nodes',
          '1'
        ],
        {
          client
        }
      )
    ).rejects.toMatchObject({ code });
  });
});

describe('tir private-cluster delete', () => {
  it('names what is lost, and that a committed charge is not refunded', async () => {
    const client = clientMocks();
    client.getCluster.mockResolvedValueOnce(COMMITTED_CLUSTER);
    const { prompts, stdout } = await run(
      ['tir', 'private-cluster', 'delete', '31'],
      { client, typed: 'gpu-pool' }
    );

    // As in the console, the cluster name is typed to confirm.
    expect(prompts).toEqual([
      'Delete private cluster gpu-pool (31)? Its 4 nodes go back to E2E and billing stops. The committed charge already paid is not refunded. This cannot be undone.\nType the cluster name to confirm (gpu-pool): '
    ]);
    expect(client.deleteCluster).toHaveBeenCalledWith(31);
    expect(stdout).toBe('Deleted private cluster 31.\n');
  });

  it('deletes nothing when the prompt is declined', async () => {
    const client = clientMocks();
    const { prompts, stdout } = await run(
      ['tir', 'private-cluster', 'delete', '31'],
      { client, typed: 'gpu' }
    );

    expect(prompts[0]).not.toContain('refunded');
    expect(client.deleteCluster).not.toHaveBeenCalled();
    expect(stdout).toBe('Deletion cancelled.\n');
  });

  it('prints a delete as JSON', async () => {
    const { stdout } = await run([
      '--json',
      'tir',
      'private-cluster',
      'delete',
      '31',
      '--force'
    ]);

    expect(JSON.parse(stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      private_cluster_id: 31,
      waited: false
    });
  });

  it('lists the services that still run on it', async () => {
    const client = clientMocks();
    client.deleteCluster.mockRejectedValueOnce(
      apiError(
        412,
        'Cannot delete Private Cluster with existing services: Instances: nb-1 (Running) , Endpoints: llm (Running).'
      )
    );

    await expect(
      run(['tir', 'private-cluster', 'delete', '31', '--force'], { client })
    ).rejects.toMatchObject({
      code: 'TIR_PRIVATE_CLUSTER_IN_USE',
      message:
        'Private cluster 31 still runs: Instances: nb-1 (Running) , Endpoints: llm (Running).'
    });
  });

  it('says a cluster that is not here was not found', async () => {
    const client = clientMocks();
    client.getCluster.mockRejectedValueOnce(
      apiError(400, 'Private cluster not found')
    );

    await expect(
      run(['tir', 'private-cluster', 'delete', '99', '--force'], { client })
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Private cluster 99 was not found in Delhi.'
    });
    expect(client.deleteCluster).not.toHaveBeenCalled();
  });
});

describe('resolveTirPrivateClusterReference', () => {
  it("finds the current project's slice of a cluster", async () => {
    const client = clientMocks();
    client.listProjectAllocations.mockResolvedValueOnce([
      { id: 400, nodes_count: 0, parent_private_cluster_id: 31 },
      {
        free_nodes_count: 1,
        id: 401,
        nodes_count: 2,
        parent_private_cluster_id: 31,
        private_cluster_name: 'gpu-pool',
        sku_details: { specs: { gpu_card_type: 'H100' } }
      }
    ] as never);

    await expect(
      resolveTirPrivateClusterReference(client, 31, {
        location: 'Delhi',
        projectId: '2'
      })
    ).resolves.toEqual({
      free_nodes: 1,
      gpu_type: 'H100',
      has_local_storage: false,
      private_cloud_id: 401,
      private_cluster_id: 31,
      private_cluster_name: 'gpu-pool'
    });
  });

  it('refuses a cluster the project holds no nodes of', async () => {
    const client = clientMocks();
    client.listProjectAllocations.mockResolvedValueOnce([
      { id: 400, nodes_count: 0, parent_private_cluster_id: 31 }
    ] as never);

    await expect(
      resolveTirPrivateClusterReference(client, 31, {
        location: 'Delhi',
        projectId: '2'
      })
    ).rejects.toMatchObject({
      code: 'TIR_PRIVATE_CLUSTER_NOT_IN_PROJECT',
      message: 'Private cluster 31 has no nodes in project 2 (Delhi).'
    });
    await expect(
      resolveTirPrivateClusterReference(client, 32, {})
    ).rejects.toMatchObject({
      message:
        'Private cluster 32 has no nodes in the current project (this location).'
    });
  });
});
