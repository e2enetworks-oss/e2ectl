import { TirPrivateClusterApiClient } from '../../../../src/tir/private-cluster/index.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

describe('TirPrivateClusterApiClient', () => {
  it('calls the private cluster routes with numbers as JSON numbers', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirPrivateClusterApiClient(transport);

    await client.listClusters();
    await client.getCluster(31);
    await client.createCluster({
      is_mig_enabled: false,
      name: 'gpu-pool',
      nodes_count: 2,
      sku_item_price_id: 812
    });
    await client.setProjectNodes(31, 501, 3);
    await client.deleteCluster(31);
    await client.listProjectAllocations();
    await client.listNodes(401);

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/private-cluster/' },
      { method: 'GET', options: undefined, path: '/private-cluster/31/' },
      {
        method: 'POST',
        options: {
          body: {
            is_mig_enabled: false,
            name: 'gpu-pool',
            nodes_count: 2,
            sku_item_price_id: 812
          }
        },
        path: '/private-cluster/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { nodes_distribution: [{ nodes_count: 3, project_id: 501 }] },
          method: 'PUT',
          path: '/private-cluster/31/actions/',
          query: { action: 'move_nodes' }
        }
      },
      { method: 'DELETE', options: undefined, path: '/private-cluster/31/' },
      { method: 'GET', options: undefined, path: '/node-allocations/' },
      {
        method: 'GET',
        options: undefined,
        path: '/node-allocations/401/nodes-info/'
      }
    ]);
  });

  it('reads the standard plan behind a plan that cannot renew, or none', async () => {
    const found = createStubTransport({ name: 'GDC3', plans: [] });
    await expect(
      new TirPrivateClusterApiClient(found.transport).getStandardCounterpart(
        'partner',
        91
      )
    ).resolves.toEqual({ name: 'GDC3', plans: [] });
    expect(found.calls[0]?.path).toBe('/partner/e2e_sku/91/');

    const none = createStubTransport({});
    await expect(
      new TirPrivateClusterApiClient(none.transport).getStandardCounterpart(
        'partner',
        91
      )
    ).resolves.toBeNull();
  });
});
