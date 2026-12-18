import { CliError } from '../../../../src/core/errors.js';
import {
  assertNoPlanOnPrivateCluster,
  describeTirPrivateClusterBilling,
  readTirPrivateClusterLaunchFlags,
  resolveTirPrivateClusterLaunch,
  type TirPrivateClusterClient
} from '../../../../src/tir/private-cluster/index.js';
import type { TirPlanClient } from '../../../../src/tir/plan/index.js';

// The project's slice 77 of private cluster 31.
const SLICE = {
  free_nodes_count: 1,
  id: 77,
  nodes_count: 2,
  parent_private_cluster_id: 31,
  private_cluster_name: 'gpu-pool',
  sku_details: { specs: { gpu_card_type: 'H100' } }
};

const CAPACITY = {
  CPU: [],
  GPU: [],
  private_cloud_details: {
    max_available_cpu: 52,
    max_available_gpu: 2,
    max_available_memory: 500
  }
};

function clients(plans: unknown = CAPACITY) {
  const plan = { listPlans: vi.fn(() => Promise.resolve(plans)) };
  const privateCluster = {
    listProjectAllocations: vi.fn(() => Promise.resolve([SLICE]))
  };
  return {
    plan: plan as unknown as TirPlanClient & typeof plan,
    privateCluster: privateCluster as unknown as TirPrivateClusterClient &
      typeof privateCluster
  };
}

function caught(run: () => unknown): CliError {
  try {
    run();
  } catch (error: unknown) {
    return error as CliError;
  }
  throw new Error('expected an error');
}

describe('private cluster launch flags', () => {
  it('is off without --private-cluster-id', () => {
    expect(readTirPrivateClusterLaunchFlags({})).toBeUndefined();
  });

  it('refuses a resource flag without --private-cluster-id', () => {
    const error = caught(() => readTirPrivateClusterLaunchFlags({ gpu: '1' }));
    expect(error.message).toBe('--gpu is for a create on a private cluster.');
    expect(error.exitCode).toBe(2);
  });

  it('needs --cpu and --memory', () => {
    const error = caught(() =>
      readTirPrivateClusterLaunchFlags({ cpu: '4', privateClusterId: '31' })
    );
    expect(error.message).toBe(
      'A create on a private cluster needs --cpu and --memory.'
    );
  });

  it('reads the cluster and resources, with no GPUs by default', () => {
    expect(
      readTirPrivateClusterLaunchFlags({
        cpu: '4',
        memory: '16',
        privateClusterId: '31'
      })
    ).toEqual({ cpu: 4, gpu: 0, memory: 16, privateClusterId: 31 });
    expect(
      readTirPrivateClusterLaunchFlags({
        cpu: '26',
        gpu: '1',
        memory: '250',
        privateClusterId: '31'
      })
    ).toEqual({ cpu: 26, gpu: 1, memory: 250, privateClusterId: 31 });
  });

  it.each([
    [{ planId: '1565' }, '--plan-id'],
    [{ billingType: 'committed' }, '--billing-type committed'],
    [{ committedPlanId: '2699' }, '--committed-plan-id'],
    [{ postCommitBehavior: 'hourly' }, '--post-commit-behavior']
  ])('refuses %o on a private cluster', (options, flag) => {
    const error = caught(() => {
      assertNoPlanOnPrivateCluster(options);
    });
    expect(error.message).toBe(
      `${flag} does not go with --private-cluster-id: the cluster's plan covers the compute.`
    );
  });

  it('accepts the default hourly billing type', () => {
    expect(() => {
      assertNoPlanOnPrivateCluster({ billingType: 'hourly' });
    }).not.toThrow();
  });
});

describe('resolveTirPrivateClusterLaunch', () => {
  const flags = { cpu: 26, gpu: 1, memory: 250, privateClusterId: 31 };
  const context = { location: 'Delhi', projectId: '91011' };

  it('sends the project slice and the resources', async () => {
    const fakes = clients();

    const launch = await resolveTirPrivateClusterLaunch(
      fakes,
      flags,
      { imageVersionId: 12, service: 'notebook' },
      context
    );

    expect(fakes.plan.listPlans).toHaveBeenCalledWith({
      imageVersionId: 12,
      privateCloudId: 77,
      service: 'notebook'
    });
    expect(launch.body).toEqual({
      cluster_type: 'private-cluster',
      custom_sku: { cpu: 26, gpu: 1, memory: 250, type: 'custom' },
      private_cloud_id: 77
    });
    expect(describeTirPrivateClusterBilling(launch, 'The VM')).toBe(
      'The VM runs on private cluster 31 (gpu-pool), whose plan covers the compute: it is not billed per hour.'
    );
    expect(
      describeTirPrivateClusterBilling(
        {
          ...launch,
          reference: { ...launch.reference, private_cluster_name: null }
        },
        'The container',
        { freeGb: 200, label: 'Its workspace' }
      )
    ).toBe(
      'The container runs on private cluster 31, whose plan covers the compute: it is not billed per hour. Its workspace beyond the free 200 GB is still billed.'
    );
  });

  it('refuses more than the cluster has free for one workload', async () => {
    await expect(
      resolveTirPrivateClusterLaunch(
        clients(),
        { ...flags, gpu: 4 },
        { service: 'vm' },
        context
      )
    ).rejects.toMatchObject({
      code: 'TIR_PRIVATE_CLUSTER_FULL',
      exitCode: 1,
      message:
        'Private cluster 31 has room for at most 52 CPU cores, 2 GPUs and 500 GB of memory in one workload in this project right now.'
    });
  });

  it('leaves the check to TIR when the reply has no capacity', async () => {
    const launch = await resolveTirPrivateClusterLaunch(
      clients({ CPU: [] }),
      { ...flags, cpu: 999 },
      { service: 'vm' },
      context
    );
    expect(launch.body.private_cloud_id).toBe(77);
  });

  it('names an unknown figure when the reply leaves one out', async () => {
    await expect(
      resolveTirPrivateClusterLaunch(
        clients({ private_cloud_details: { max_available_cpu: 8 } }),
        flags,
        { service: 'vm' },
        context
      )
    ).rejects.toThrow(
      'Private cluster 31 has room for at most 8 CPU cores, ? GPUs and ? GB of memory'
    );
  });

  it('refuses a cluster the project holds no nodes of', async () => {
    await expect(
      resolveTirPrivateClusterLaunch(
        clients(),
        { ...flags, privateClusterId: 32 },
        { service: 'vm' },
        context
      )
    ).rejects.toMatchObject({ code: 'TIR_PRIVATE_CLUSTER_NOT_IN_PROJECT' });
  });
});
