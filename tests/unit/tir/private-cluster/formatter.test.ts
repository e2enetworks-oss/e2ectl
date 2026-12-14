import {
  CLUSTER,
  clientMocks,
  COMMITTED_CLUSTER,
  planMocks,
  run
} from './fixtures.js';

describe('tir private-cluster human output', () => {
  it('lists clusters as a table', async () => {
    const { stdout } = await run(['tir', 'private-cluster', 'list']);

    expect(stdout).toContain('gpu-pool');
    expect(stdout).toContain('8x H100');
    expect(stdout).toMatch(/Allocated/);
  });

  it('says how to create one when there is none', async () => {
    const client = clientMocks();
    client.listClusters.mockResolvedValueOnce([]);

    expect(
      (await run(['tir', 'private-cluster', 'list'], { client })).stdout
    ).toBe(
      'No private clusters in this location. Create one with `e2ectl tir private-cluster create`.\n'
    );
  });

  it('shows an hourly cluster with its project allocations', async () => {
    const { stdout } = await run(['tir', 'private-cluster', 'get', '31']);

    expect(stdout).toContain('Billing: hourly at 250 INR per node per hour');
    expect(stdout).toContain('Nodes: 4 total, 3 allocated, 1 available');
    expect(stdout).toContain('Project allocations:');
    expect(stdout).toContain('research');
  });

  it('shows a committed cluster with its term and what follows it', async () => {
    const client = clientMocks();
    client.getCluster.mockResolvedValueOnce({
      ...COMMITTED_CLUSTER,
      nodes_distribution: []
    });
    const { stdout } = await run(['tir', 'private-cluster', 'get', '31'], {
      client
    });

    expect(stdout).toContain(
      'Billing: committed at 450000 INR per node for 90 days, until 2027-02-18T09:00:00Z, then hourly'
    );
    expect(stdout).toContain('No project holds nodes of this private cluster.');
  });

  it('shows what it can of a cluster without plan details', async () => {
    const client = clientMocks();
    client.getCluster.mockResolvedValueOnce({
      ...CLUSTER,
      committed_info: null,
      nodes_count: null,
      sku_details: {
        plan: { sku_type: 'committed' },
        specs: { name: 'C3.8GB' }
      }
    });
    const { stdout } = await run(['tir', 'private-cluster', 'get', '31'], {
      client
    });

    expect(stdout).toContain('Plan: C3.8GB (plan id -)');
    expect(stdout).toContain('Billing: committed\n');
    expect(stdout).toContain('Nodes: - total');
  });

  it('shows plans with their free-node count, or says there are none', async () => {
    const { stdout } = await run(['tir', 'private-cluster', 'plan', 'list']);
    expect(stdout).toContain('GDC3.8xH100-30.1800');
    expect(stdout).toMatch(/Free Nodes/);
    expect(stdout).toMatch(/\b6\b/);

    const plans = planMocks();
    plans.listPlans.mockResolvedValueOnce({ GPU: [] });
    expect(
      (await run(['tir', 'private-cluster', 'plan', 'list'], { plans })).stdout
    ).toBe(
      'No private cluster plans are offered in this location right now.\n'
    );
  });
});
