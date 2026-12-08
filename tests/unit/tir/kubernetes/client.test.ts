import type {
  ApiEnvelope,
  ApiRequestOptions,
  ApiTransport
} from '../../../../src/http/index.js';
import { TirKubernetesApiClient } from '../../../../src/tir/kubernetes/client.js';

interface Call {
  method: 'DELETE' | 'GET' | 'POST' | 'REQUEST';
  options: unknown;
  path?: string;
}

function stub(data: unknown = []) {
  const calls: Call[] = [];
  const reply = () =>
    Promise.resolve({
      code: 200,
      data,
      errors: {},
      message: 'OK'
    } as ApiEnvelope<unknown>);
  const transport = {
    delete: (path: string, options?: unknown) => {
      calls.push({ method: 'DELETE', options, path });
      return reply();
    },
    get: (path: string, options?: unknown) => {
      calls.push({ method: 'GET', options, path });
      return reply();
    },
    post: (path: string, options?: unknown) => {
      calls.push({ method: 'POST', options, path });
      return reply();
    },
    request: (options: ApiRequestOptions<unknown>) => {
      calls.push({ method: 'REQUEST', options });
      return reply();
    }
  } as unknown as ApiTransport;
  return { calls, transport };
}

describe('TirKubernetesApiClient paths', () => {
  it('lists versions and clusters', async () => {
    const { calls, transport } = stub([]);
    const client = new TirKubernetesApiClient(transport);

    await client.listVersions();
    await client.listClusters();
    await client.getCluster(103);

    expect(calls).toEqual([
      {
        method: 'GET',
        options: { query: { kind: 'soft_isolation' } },
        path: '/tenant_clusters/k8s_versions/'
      },
      { method: 'GET', options: undefined, path: '/tenant_clusters/' },
      { method: 'GET', options: undefined, path: '/tenant_clusters/103/' }
    ]);
  });

  it('creates a cluster with the kind query', async () => {
    const { calls, transport } = stub({});
    const client = new TirKubernetesApiClient(transport);

    await client.createCluster({ name: 'prod' });

    expect(calls).toEqual([
      {
        method: 'POST',
        options: {
          body: { name: 'prod' },
          query: { kind: 'soft_isolation' }
        },
        path: '/tenant_clusters/'
      }
    ]);
  });

  it('deletes a cluster and returns nothing', async () => {
    const { calls, transport } = stub({});
    const client = new TirKubernetesApiClient(transport);

    await expect(client.deleteCluster(103)).resolves.toBeUndefined();
    expect(calls[0]).toEqual({
      method: 'DELETE',
      options: undefined,
      path: '/tenant_clusters/103/'
    });
  });

  it('gets a kubeconfig', async () => {
    const { calls, transport } = stub({ kubeconfig: 'yaml' });
    const client = new TirKubernetesApiClient(transport);

    const result = await client.getKubeconfig(103);

    expect(result).toEqual({ kubeconfig: 'yaml' });
    expect(calls[0]?.path).toBe('/tenant_clusters/103/kubeconfig/');
  });

  it('creates, reads and updates node pools and autoscaling', async () => {
    const { calls, transport } = stub({});
    const client = new TirKubernetesApiClient(transport);

    await client.createNodePool(103, { name: 'workers' });
    await client.getAutoscaling(103, 411);
    await client.updateAutoscaling(103, 411, { min_replicas: 2 });
    await client.updateNodePoolConfig(103, 411, { labels: [] });
    await client.updateCommittedPlan(103, 411, { sku_item_price_id: 1 });
    await client.deleteNodePool(103, 411);

    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['POST', '/tenant_clusters/103/node-pools/'],
      ['GET', '/tenant_clusters/103/node-pools/411/autoscaling/'],
      ['REQUEST', undefined],
      ['REQUEST', undefined],
      ['REQUEST', undefined],
      ['DELETE', '/tenant_clusters/103/node-pools/411/']
    ]);
    expect(calls[2]?.options).toEqual({
      body: { min_replicas: 2 },
      method: 'PUT',
      path: '/tenant_clusters/103/node-pools/411/autoscaling/'
    });
    expect(calls[3]?.options).toEqual({
      body: { labels: [] },
      method: 'PUT',
      path: '/tenant_clusters/103/node-pools/411/config/'
    });
    expect(calls[4]?.options).toEqual({
      body: { sku_item_price_id: 1 },
      method: 'PUT',
      path: '/tenant_clusters/103/node-pools/411/committed-plan/'
    });
  });

  it('lists, attaches and detaches LoadBalancer IPs', async () => {
    const { calls, transport } = stub({
      lb_ips: [{ id: 901, ip_address: '203.0.113.21' }]
    });
    const client = new TirKubernetesApiClient(transport);

    const attached = await client.attachLbIps(103, [901, 902]);
    await client.detachLbIp(103, 901);
    await client.listLbIps(103);

    expect(attached).toEqual([{ id: 901, ip_address: '203.0.113.21' }]);
    expect(calls[0]).toEqual({
      method: 'POST',
      options: { body: { reserved_ip_ids: [901, 902] } },
      path: '/tenant_clusters/103/lb-ips/'
    });
    expect(calls[1]).toEqual({
      method: 'DELETE',
      options: undefined,
      path: '/tenant_clusters/103/lb-ips/901/'
    });
    expect(calls[2]).toEqual({
      method: 'GET',
      options: undefined,
      path: '/tenant_clusters/103/lb-ips/'
    });
  });

  it('returns an empty attach list when the reply has no lb_ips', async () => {
    const { transport } = stub({});
    const client = new TirKubernetesApiClient(transport);

    await expect(client.attachLbIps(103, [901])).resolves.toEqual([]);
  });

  it('reads cluster and node monitoring with the interval and encoded host', async () => {
    const { calls, transport } = stub({});
    const client = new TirKubernetesApiClient(transport);

    await client.getMonitoring(103, '1mn');
    await client.getNodeMonitoring(103, 'node/one', '1mn');

    expect(calls[0]).toEqual({
      method: 'GET',
      options: { query: { interval: '1mn' } },
      path: '/tenant_clusters/103/monitoring/'
    });
    expect(calls[1]).toEqual({
      method: 'GET',
      options: { query: { interval: '1mn' } },
      path: '/tenant_clusters/103/nodes/node%2Fone/monitoring/'
    });
  });
});
