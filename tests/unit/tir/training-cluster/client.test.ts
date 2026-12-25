import { TirReservedIpApiClient } from '../../../../src/tir/reserved-ip/index.js';
import { TirTrainingClusterApiClient } from '../../../../src/tir/training-cluster/index.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

describe('TirTrainingClusterApiClient', () => {
  it("asks for a private cluster's own plan by the project's slice of it", async () => {
    const { calls, transport } = createStubTransport([]);
    await new TirTrainingClusterApiClient(transport).listPlans(401);
    expect(calls).toEqual([
      {
        method: 'GET',
        options: { query: { private_cloud_id: '401' } },
        path: '/distributed_jobs_v2/cluster/plans/'
      }
    ]);
  });

  it('calls the training routes with numbers as JSON numbers and no paging', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirTrainingClusterApiClient(transport);

    await client.listPlans();
    await client.listImages();
    await client.listClusters();
    await client.getCluster(501);
    await client.getUpgradePlans(501);
    await client.getMonitoring(501);
    await client.listJobs(501);
    await client.listStorage(501, 'sfs', true);
    await client.listStorage(501, 'dataset', false);
    await client.getStandardCounterpart('partner', 78);
    await client.rebootNode(501, 'e2e_node_1002');
    await client.deleteCluster(501);
    await client.listVpcIps(501);
    await client.getVpc(501);
    await client.attachVpc(501, { subnet_id: 32, vpc_id: 22 });
    await client.detachVpc(501);
    await client.listAlerts(501);
    await client.attachAlert(501, 71);
    await client.detachAlert(501, 9);
    await client.runAction(501, {
      action: 'scale_cluster',
      additional_nodes: 2
    });

    expect(calls).toEqual([
      {
        method: 'GET',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/plans/'
      },
      {
        method: 'GET',
        options: { query: { job_type: 'Slurm' } },
        path: '/distributed_jobs_v2/deployment_images/Slurm/'
      },
      {
        method: 'GET',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/'
      },
      {
        method: 'GET',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/'
      },
      {
        method: 'GET',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/upgrade-plans/'
      },
      {
        method: 'GET',
        options: { query: { sections: 'gpu_current_metrics,node_status' } },
        path: '/distributed_jobs_v2/cluster/501/monitoring/'
      },
      {
        method: 'GET',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/slurm-jobs/'
      },
      {
        method: 'GET',
        options: { query: { search_filter: 'mounted' } },
        path: '/distributed_jobs_v2/cluster/501/sfs/'
      },
      {
        method: 'GET',
        options: {},
        path: '/distributed_jobs_v2/cluster/501/dataset/'
      },
      { method: 'GET', options: undefined, path: '/partner/e2e_sku/78/' },
      {
        method: 'POST',
        options: { body: {} },
        path: '/distributed_jobs_v2/cluster/501/nodes/e2e_node_1002/reboot/'
      },
      {
        method: 'DELETE',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/'
      },
      {
        method: 'GET',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/vpc-ips/'
      },
      {
        method: 'GET',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/tir-vpc/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { subnet_id: 32, vpc_id: 22 },
          method: 'PUT',
          path: '/distributed_jobs_v2/cluster/501/tir-vpc/'
        }
      },
      {
        method: 'DELETE',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/tir-vpc/'
      },
      {
        method: 'GET',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/alerts/'
      },
      {
        method: 'POST',
        options: { body: { alert_id: 71 } },
        path: '/distributed_jobs_v2/cluster/501/alerts/'
      },
      {
        method: 'DELETE',
        options: undefined,
        path: '/distributed_jobs_v2/cluster/501/alerts/9/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { action: 'scale_cluster', additional_nodes: 2 },
          method: 'PUT',
          path: '/distributed_jobs_v2/cluster/501/'
        }
      }
    ]);
  });

  it('reads the standard counterpart as null when there is none', async () => {
    const empty = createStubTransport({});
    expect(
      await new TirTrainingClusterApiClient(
        empty.transport
      ).getStandardCounterpart('partner', 78)
    ).toBeNull();

    const found = createStubTransport({ name: 'GPU', plans: [] });
    expect(
      await new TirTrainingClusterApiClient(
        found.transport
      ).getStandardCounterpart('partner', 78)
    ).toEqual({ name: 'GPU', plans: [] });
  });

  it('returns delete text only when data is a string', async () => {
    const text = createStubTransport('Cluster deleted successfully');
    expect(
      await new TirTrainingClusterApiClient(text.transport).deleteCluster(501)
    ).toBe('Cluster deleted successfully');
    const other = createStubTransport({});
    expect(
      await new TirTrainingClusterApiClient(other.transport).deleteCluster(501)
    ).toBe('');
  });
});

describe('TirTrainingClusterApiClient Slurm, logs and security groups', () => {
  it('calls the read routes and unwraps their lists', async () => {
    const { calls, transport } = createStubTransport({
      partitions: [{ partition_name: 'all' }],
      pods: [{ alias: 'worker-0', name: 'w' }]
    });
    const client = new TirTrainingClusterApiClient(transport);

    expect(await client.listSlurmPartitions(501)).toEqual([
      { partition_name: 'all' }
    ]);
    expect(await client.listPods(501)).toEqual([
      { alias: 'worker-0', name: 'w' }
    ]);
    await client.getPodLogs(501, 'pod/0', { last_n_lines: '50' });
    await client.getPodLogs(501, 'pod/0', undefined);
    await client.listSecurityGroups(501);

    expect(calls.map((call) => call.path)).toEqual([
      '/distributed_jobs_v2/cluster/501/slurm-partitions/',
      '/distributed_jobs_v2/cluster/501/pods/',
      '/distributed_jobs_v2/cluster/501/pods/pod%2F0/logs/',
      '/distributed_jobs_v2/cluster/501/pods/pod%2F0/logs/',
      '/distributed_jobs_v2/cluster/501/security-groups/'
    ]);
    expect(calls[2]?.options).toEqual({ query: { last_n_lines: '50' } });
    expect(calls[3]?.options).toEqual({ query: {} });
  });

  it('reads the figures and series of one interval', async () => {
    const { calls, transport } = createStubTransport({ job_graphs: 'series' });
    const client = new TirTrainingClusterApiClient(transport);

    await client.getOverview(501, '5m');
    await client.getGpuSeries(501, '6h');
    expect(await client.getJobSeries(501, '1d')).toBe('series');

    expect(calls).toEqual([
      {
        method: 'GET',
        options: {
          query: {
            interval: '5m',
            sections: 'gpu_current_metrics,node_status,slurm_jobs'
          }
        },
        path: '/distributed_jobs_v2/cluster/501/monitoring/'
      },
      {
        method: 'GET',
        options: { query: { interval: '6h' } },
        path: '/distributed_jobs_v2/cluster/501/gpu-metrics/graph/'
      },
      {
        method: 'GET',
        options: { query: { interval: '1d' } },
        path: '/distributed_jobs_v2/cluster/501/slurm-jobs/'
      }
    ]);
  });

  it('reads missing partition and pod lists as empty', async () => {
    const client = new TirTrainingClusterApiClient(
      createStubTransport({}).transport
    );
    expect(await client.listSlurmPartitions(501)).toEqual([]);
    expect(await client.listPods(501)).toEqual([]);
  });
});

describe('TirReservedIpApiClient reserve', () => {
  it('keeps a training cluster address through the cluster action route', async () => {
    const { calls, transport } = createStubTransport({ id: 9 });
    await new TirReservedIpApiClient(transport).reserveTrainingClusterIp(501);
    expect(calls).toEqual([
      {
        method: 'REQUEST',
        options: {
          body: { action: 'reserve_ip' },
          method: 'PUT',
          path: '/distributed_jobs_v2/cluster/501/'
        }
      }
    ]);
  });
});
