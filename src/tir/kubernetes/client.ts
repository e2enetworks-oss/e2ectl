// API quirks:
// - `kind` comes from the query string on create and version list and the
//   view overrides any body value, so it is always sent as soft_isolation.
// - A cluster's detail GET also advances a lagging status server-side; list
//   and get are the only cluster reads, and --wait polls get by id.
// - Node pool list comes from the cluster detail: there is no pool list
//   route, only a POST on node-pools/.
// - A cluster that is already deleting answers delete with data:{}; the
//   command builds its output from the id.
// - Monitoring interval "30d" is "1mn" on the wire.
// - Ids in bodies are JSON integers.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirKubernetesApiAutoscaling,
  TirKubernetesApiCluster,
  TirKubernetesApiKubeconfig,
  TirKubernetesApiLbIp,
  TirKubernetesApiLbIpList,
  TirKubernetesApiMonitoring,
  TirKubernetesApiNodeMonitoring,
  TirKubernetesApiVersion
} from './types.js';

const CLUSTERS_PATH = '/tenant_clusters/';
const VERSIONS_PATH = '/tenant_clusters/k8s_versions/';

export interface TirKubernetesClient {
  attachLbIps(
    clusterId: number,
    reservedIpIds: number[]
  ): Promise<TirKubernetesApiLbIp[]>;
  createCluster(
    body: Record<string, unknown>
  ): Promise<TirKubernetesApiCluster>;
  createNodePool(
    clusterId: number,
    body: Record<string, unknown>
  ): Promise<unknown>;
  deleteCluster(id: number): Promise<void>;
  deleteNodePool(clusterId: number, nodePoolId: number): Promise<void>;
  detachLbIp(
    clusterId: number,
    reservedIpId: number
  ): Promise<TirKubernetesApiLbIp>;
  getAutoscaling(
    clusterId: number,
    nodePoolId: number
  ): Promise<TirKubernetesApiAutoscaling>;
  getCluster(id: number): Promise<TirKubernetesApiCluster>;
  getKubeconfig(id: number): Promise<TirKubernetesApiKubeconfig>;
  getMonitoring(
    clusterId: number,
    interval: string
  ): Promise<TirKubernetesApiMonitoring>;
  getNodeMonitoring(
    clusterId: number,
    hostname: string,
    interval: string
  ): Promise<TirKubernetesApiNodeMonitoring>;
  listClusters(): Promise<TirKubernetesApiCluster[]>;
  listLbIps(clusterId: number): Promise<TirKubernetesApiLbIpList>;
  listVersions(): Promise<TirKubernetesApiVersion[]>;
  updateAutoscaling(
    clusterId: number,
    nodePoolId: number,
    body: Record<string, unknown>
  ): Promise<TirKubernetesApiAutoscaling>;
  updateCommittedPlan(
    clusterId: number,
    nodePoolId: number,
    body: Record<string, unknown>
  ): Promise<unknown>;
  updateNodePoolConfig(
    clusterId: number,
    nodePoolId: number,
    body: Record<string, unknown>
  ): Promise<unknown>;
}

export class TirKubernetesApiClient implements TirKubernetesClient {
  constructor(private readonly transport: ApiTransport) {}

  async listVersions(): Promise<TirKubernetesApiVersion[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirKubernetesApiVersion[]>
    >(VERSIONS_PATH, { query: { kind: 'soft_isolation' } });
    return response.data;
  }

  async listClusters(): Promise<TirKubernetesApiCluster[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirKubernetesApiCluster[]>>(
        CLUSTERS_PATH
      );
    return response.data;
  }

  async getCluster(id: number): Promise<TirKubernetesApiCluster> {
    const response = await this.transport.get<
      ApiEnvelope<TirKubernetesApiCluster>
    >(`${CLUSTERS_PATH}${id}/`);
    return response.data;
  }

  async createCluster(
    body: Record<string, unknown>
  ): Promise<TirKubernetesApiCluster> {
    const response = await this.transport.post<
      ApiEnvelope<TirKubernetesApiCluster>
    >(CLUSTERS_PATH, { body, query: { kind: 'soft_isolation' } });
    return response.data;
  }

  async deleteCluster(id: number): Promise<void> {
    await this.transport.delete(`${CLUSTERS_PATH}${id}/`);
  }

  async getKubeconfig(id: number): Promise<TirKubernetesApiKubeconfig> {
    const response = await this.transport.get<
      ApiEnvelope<TirKubernetesApiKubeconfig>
    >(`${CLUSTERS_PATH}${id}/kubeconfig/`);
    return response.data;
  }

  async createNodePool(
    clusterId: number,
    body: Record<string, unknown>
  ): Promise<unknown> {
    const response = await this.transport.post<ApiEnvelope<unknown>>(
      `${CLUSTERS_PATH}${clusterId}/node-pools/`,
      { body }
    );
    return response.data;
  }

  async getAutoscaling(
    clusterId: number,
    nodePoolId: number
  ): Promise<TirKubernetesApiAutoscaling> {
    const response = await this.transport.get<
      ApiEnvelope<TirKubernetesApiAutoscaling>
    >(`${CLUSTERS_PATH}${clusterId}/node-pools/${nodePoolId}/autoscaling/`);
    return response.data;
  }

  async updateAutoscaling(
    clusterId: number,
    nodePoolId: number,
    body: Record<string, unknown>
  ): Promise<TirKubernetesApiAutoscaling> {
    const response = await this.transport.request<
      ApiEnvelope<TirKubernetesApiAutoscaling>
    >({
      body,
      method: 'PUT',
      path: `${CLUSTERS_PATH}${clusterId}/node-pools/${nodePoolId}/autoscaling/`
    });
    return response.data;
  }

  async updateNodePoolConfig(
    clusterId: number,
    nodePoolId: number,
    body: Record<string, unknown>
  ): Promise<unknown> {
    const response = await this.transport.request<ApiEnvelope<unknown>>({
      body,
      method: 'PUT',
      path: `${CLUSTERS_PATH}${clusterId}/node-pools/${nodePoolId}/config/`
    });
    return response.data;
  }

  async updateCommittedPlan(
    clusterId: number,
    nodePoolId: number,
    body: Record<string, unknown>
  ): Promise<unknown> {
    const response = await this.transport.request<ApiEnvelope<unknown>>({
      body,
      method: 'PUT',
      path: `${CLUSTERS_PATH}${clusterId}/node-pools/${nodePoolId}/committed-plan/`
    });
    return response.data;
  }

  async deleteNodePool(clusterId: number, nodePoolId: number): Promise<void> {
    await this.transport.delete(
      `${CLUSTERS_PATH}${clusterId}/node-pools/${nodePoolId}/`
    );
  }

  async listLbIps(clusterId: number): Promise<TirKubernetesApiLbIpList> {
    const response = await this.transport.get<
      ApiEnvelope<TirKubernetesApiLbIpList>
    >(`${CLUSTERS_PATH}${clusterId}/lb-ips/`);
    return response.data;
  }

  async attachLbIps(
    clusterId: number,
    reservedIpIds: number[]
  ): Promise<TirKubernetesApiLbIp[]> {
    const response = await this.transport.post<
      ApiEnvelope<{ lb_ips?: TirKubernetesApiLbIp[] }>
    >(`${CLUSTERS_PATH}${clusterId}/lb-ips/`, {
      body: { reserved_ip_ids: reservedIpIds }
    });
    return response.data.lb_ips ?? [];
  }

  async detachLbIp(
    clusterId: number,
    reservedIpId: number
  ): Promise<TirKubernetesApiLbIp> {
    const response = await this.transport.delete<
      ApiEnvelope<TirKubernetesApiLbIp>
    >(`${CLUSTERS_PATH}${clusterId}/lb-ips/${reservedIpId}/`);
    return response.data;
  }

  async getMonitoring(
    clusterId: number,
    interval: string
  ): Promise<TirKubernetesApiMonitoring> {
    const response = await this.transport.get<
      ApiEnvelope<TirKubernetesApiMonitoring>
    >(`${CLUSTERS_PATH}${clusterId}/monitoring/`, { query: { interval } });
    return response.data;
  }

  async getNodeMonitoring(
    clusterId: number,
    hostname: string,
    interval: string
  ): Promise<TirKubernetesApiNodeMonitoring> {
    const response = await this.transport.get<
      ApiEnvelope<TirKubernetesApiNodeMonitoring>
    >(
      `${CLUSTERS_PATH}${clusterId}/nodes/${encodeURIComponent(hostname)}/monitoring/`,
      { query: { interval } }
    );
    return response.data;
  }
}
