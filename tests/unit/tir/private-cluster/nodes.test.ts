import { clientMocks, run } from './fixtures.js';

const SLICE = {
  free_nodes_count: 1,
  id: 401,
  is_local_pv_enabled: true,
  nodes_count: 2,
  parent_private_cluster_id: 31,
  private_cluster_name: 'gpu-pool'
};

const NODES = [
  {
    free_cpu: 200,
    free_gpu: 8,
    free_memory: 1900,
    local_pv: [
      {
        id: 91,
        is_local_pv_available: true,
        local_pv_usage_info: '',
        pv_display_name: 'nvme-a',
        size: 7000
      }
    ],
    name: 'e2e_node_1001',
    worker_type: 'internal-worker-7'
  },
  {
    free_cpu: 0,
    free_gpu: 0,
    free_memory: 0,
    local_pv: [
      {
        id: 92,
        is_local_pv_available: false,
        local_pv_usage_info: 'Assigned to training cluster llm-train-a',
        pv_display_name: 'nvme-b',
        size: 7000
      }
    ],
    name: 'e2e_node_1002'
  }
];

const LIST = ['tir', 'private-cluster', 'node', 'list', '31'];

function mocks(slice: object = SLICE, nodes: object[] = NODES) {
  const client = clientMocks();
  client.listProjectAllocations.mockResolvedValue([slice] as never);
  client.listNodes.mockResolvedValue(nodes as never);
  return client;
}

describe('tir private-cluster node list', () => {
  it("lists the project's nodes with free resources and local storage", async () => {
    const client = mocks();
    const { stdout } = await run(['--json', ...LIST], { client });

    expect(client.listNodes).toHaveBeenCalledWith(401);
    expect(JSON.parse(stdout)).toEqual({
      action: 'node-list',
      items: [
        {
          free: { gpu: 8, memory_gb: 1900, vcpu: 200 },
          local_storage: {
            available: true,
            id: 91,
            name: 'nvme-a',
            size_gb: 7000,
            usage: null
          },
          name: 'e2e_node_1001'
        },
        {
          free: { gpu: 0, memory_gb: 0, vcpu: 0 },
          local_storage: {
            available: false,
            id: 92,
            name: 'nvme-b',
            size_gb: 7000,
            usage: 'Assigned to training cluster llm-train-a'
          },
          name: 'e2e_node_1002'
        }
      ],
      private_cluster_id: 31
    });
    expect(stdout).not.toContain('internal-worker');
  });

  it('shows local storage columns only when the cluster has it', async () => {
    const withStorage = (await run(LIST, { client: mocks() })).stdout;
    expect(withStorage).toContain('Local Storage ID');
    expect(withStorage).toContain('nvme-a');

    const without = await run(LIST, {
      client: mocks({ ...SLICE, is_local_pv_enabled: false })
    });
    expect(without.stdout).toContain('e2e_node_1001');
    expect(without.stdout).not.toContain('Local Storage');
  });

  it('prints gaps for what the API leaves out, and says when there are no nodes', async () => {
    const sparse = await run(LIST, {
      client: mocks(SLICE, [
        { name: 'e2e_node_1003' },
        { local_pv: [{ id: 93 }], name: 'e2e_node_1004' }
      ])
    });
    expect(sparse.stdout).toContain('e2e_node_1003');
    expect(sparse.stdout).toContain('93');

    const none = await run(LIST, { client: mocks(SLICE, []) });
    expect(none.stdout).toBe(
      'No free nodes: training clusters use all of them.\n'
    );
  });

  it('refuses a cluster the project holds no nodes of', async () => {
    await expect(
      run(LIST, { client: mocks({ ...SLICE, nodes_count: 0 }) })
    ).rejects.toMatchObject({ code: 'TIR_PRIVATE_CLUSTER_NOT_IN_PROJECT' });
  });
});
