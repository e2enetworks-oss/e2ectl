import { ConfigStore } from '../../../../src/config/store.js';
import { TirPrivateClusterService } from '../../../../src/tir/private-cluster/service.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';
import {
  apiError,
  CLUSTER,
  clientMocks,
  H100,
  COMMIT_ONLY_H100,
  PLAN_GROUPS,
  planMocks,
  run
} from './fixtures.js';

const COMMITTED_COMMIT_ONLY = [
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

describe('tir private-cluster create edges', () => {
  it('defaults a plan that cannot renew with no sku id to delete without asking for a counterpart', async () => {
    const client = clientMocks();
    const plans = planMocks();
    const { sku_id: _skuId, ...noSku } = COMMIT_ONLY_H100;
    plans.listPlans.mockResolvedValueOnce({
      ...PLAN_GROUPS,
      PARTNER: [noSku]
    });

    await run(COMMITTED_COMMIT_ONLY, { client, plans });

    expect(client.getStandardCounterpart).not.toHaveBeenCalled();
    expect(client.createCluster).toHaveBeenCalledWith(
      expect.objectContaining({
        committed_instance_policy: 'auto_terminate',
        next_sku_item_price_id: null
      })
    );
  });

  it('refuses auto-renew on a plan that cannot renew', async () => {
    const client = clientMocks();
    await expect(
      run([...COMMITTED_COMMIT_ONLY, '--post-commit-behavior', 'auto-renew'], {
        client
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: 'Plan 8xH100-Commit cannot renew automatically.',
      suggestion: 'Pass --post-commit-behavior hourly or delete.'
    });
    expect(client.createCluster).not.toHaveBeenCalled();
  });

  it('refuses a plan with no price instead of asking about 0', async () => {
    const create = (price: {
      unit_price?: number | null;
    }): ReturnType<typeof run> => {
      const plans = planMocks();
      plans.listPlans.mockResolvedValueOnce({
        ...PLAN_GROUPS,
        GPU: [
          {
            ...H100,
            plans: [{ sku_item_price_id: 812, sku_type: 'hourly', ...price }]
          }
        ]
      } as typeof PLAN_GROUPS);
      return run(
        [
          'tir',
          'private-cluster',
          'create',
          '--name',
          'gpu-pool',
          '--plan-id',
          '812',
          '--nodes',
          '1'
        ],
        { confirmAnswer: false, plans }
      );
    };
    for (const price of [{}, { unit_price: null }]) {
      await expect(create(price)).rejects.toMatchObject({
        code: 'TIR_PLAN_PRICE_UNAVAILABLE',
        message: 'The price of plan 812 is unavailable.'
      });
    }
    // A price of 0 is a real price.
    expect((await create({ unit_price: 0 })).prompts).toEqual([
      'This bills 0 per hour for 1 GDC3.8xH100-30.1800 node, from now until you delete the private cluster, whether or not anything runs on them. Continue?'
    ]);
  });

  it('names no cluster id when a create runs out of free nodes', async () => {
    const client = clientMocks();
    client.createCluster.mockRejectedValueOnce(
      apiError(400, 'Not enough free nodes to assign')
    );
    await expect(
      run(
        [
          'tir',
          'private-cluster',
          'create',
          '--name',
          'gpu-pool',
          '--plan-id',
          '812',
          '--nodes',
          '2',
          '--force'
        ],
        { client }
      )
    ).rejects.toMatchObject({
      code: 'TIR_NO_CAPACITY',
      suggestion:
        'Run `e2ectl tir private-cluster get` to see how many nodes are unallocated.'
    });
  });

  it('keeps an API failure no rule knows', async () => {
    const client = clientMocks();
    const failure = apiError(500, 'Something odd happened');
    client.getCluster.mockRejectedValueOnce(failure);
    await expect(
      run(['tir', 'private-cluster', 'get', '31'], { client })
    ).rejects.toBe(failure);
  });

  it('passes a confirm failure other than a missing --force through', async () => {
    const store = new ConfigStore({
      configPath: createTestConfigPath('tir-private-cluster-edges')
    });
    await store.upsertProfile('default', {
      api_key: 'key',
      auth_token: 'token',
      tir: { account_id: '1', location: 'Delhi', project_id: '2' }
    });
    const broken = new Error('terminal closed');
    const client = clientMocks();
    const service = new TirPrivateClusterService({
      confirm: () => Promise.reject(broken),
      createTirPlanClient: () => planMocks(),
      createTirPrivateClusterClient: () => client,
      isInteractive: true,
      prompt: () => Promise.resolve(''),
      store
    });

    await expect(
      service.create({ name: 'gpu-pool', nodes: '2', planId: '812' })
    ).rejects.toBe(broken);
    // The parser blocks this value; the service still refuses it.
    await expect(
      service.create({
        billingType: 'committed',
        committedPlanId: '815',
        name: 'gpu-pool',
        nodes: '2',
        postCommitBehavior: 'never'
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message:
        '--post-commit-behavior "never" is not one of auto-renew, hourly, delete.'
    });
    expect(client.createCluster).not.toHaveBeenCalled();
  });
});

describe('tir private-cluster human output edges', () => {
  it('prints a create with an unknown node total', async () => {
    const client = clientMocks();
    const { nodes_count: _count, ...noCount } = CLUSTER;
    client.createCluster.mockResolvedValueOnce(noCount);
    const { stdout } = await run(
      [
        'tir',
        'private-cluster',
        'create',
        '--name',
        'gpu-pool',
        '--plan-id',
        '812',
        '--nodes',
        '2',
        '--force'
      ],
      { client }
    );
    expect(stdout).toContain(
      'Created private cluster gpu-pool (31) with ? nodes.'
    );
  });

  it('says one node in the singular after an allocation', async () => {
    const client = clientMocks();
    client.getCluster.mockResolvedValue({
      ...CLUSTER,
      nodes_distribution: [
        {
          private_cloud: {
            free_nodes_count: 2,
            nodes_count: 2,
            used_nodes_count: 0
          },
          project: { project_id: 2, project_name: 'research' }
        }
      ]
    });
    const { unassigned_nodes_count: _free, ...noFree } = CLUSTER;
    client.setProjectNodes.mockResolvedValueOnce(noFree);
    const { stdout } = await run(
      ['tir', 'private-cluster', 'allocation', 'remove', '31', '--nodes', '1'],
      { client }
    );
    expect(client.setProjectNodes).toHaveBeenCalledWith(31, 2, 1);
    expect(stdout).toBe(
      'Project 2 now holds 1 node of private cluster gpu-pool (31); ? unallocated.\n'
    );
  });

  it('lists a CPU plan by name, a GPU with no count by type, and no billing', async () => {
    const client = clientMocks();
    client.listClusters.mockResolvedValueOnce([
      {
        ...CLUSTER,
        id: 41,
        sku_details: {
          specs: {
            ...CLUSTER.sku_details.specs,
            gpu: '',
            gpu_card_type: 'A100'
          }
        }
      },
      {
        ...CLUSTER,
        id: 42,
        sku_details: { specs: { cpu: '8', gpu_card_type: '' } }
      }
    ]);
    const { stdout } = await run(['tir', 'private-cluster', 'list'], {
      client
    });
    const rows = stdout.split('\n');
    const row41 = rows.find((line) => line.includes(' 41 ')) ?? '';
    const row42 = rows.find((line) => line.includes(' 42 ')) ?? '';
    expect(row41).toContain('A100');
    expect(row41).not.toContain('x A100');
    expect(row42).toMatch(/42 +│ gpu-pool +│ ready +│ +│ +│/);

    client.getCluster.mockResolvedValueOnce({
      ...CLUSTER,
      sku_details: { specs: { cpu: '8', gpu_card_type: '', name: 'C3' } }
    });
    const detail = await run(['tir', 'private-cluster', 'get', '31'], {
      client
    });
    expect(detail.stdout).toMatch(/Billing: *\n/);
  });

  it('prints help when the group is run without a command', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      await run(['tir', 'private-cluster']);
      expect(write).toHaveBeenCalledWith(
        expect.stringContaining('Usage: e2ectl tir private-cluster')
      );
    } finally {
      write.mockRestore();
    }
  });
});
