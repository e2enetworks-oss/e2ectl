// API quirks:
// - A private cluster belongs to the account, not a project: these routes
//   read only the location. A cluster that is not the account's, or not in
//   this location, is a 400 "Private cluster not found", not a 404.
// - Create, delete and node moves finish before the reply; there is no
//   status to wait on.
// - Node moves go through PUT <id>/actions/?action=move_nodes and take the
//   project's new total, not a difference. A move that changes nothing is a
//   412.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirPlanApiItem } from '../plan/index.js';
import type {
  TirPrivateClusterApiItem,
  TirPrivateClusterApiNode,
  TirPrivateClusterApiProjectAllocation,
  TirPrivateClusterCreateBody
} from './types.js';

const PRIVATE_CLUSTER_PATH = '/private-cluster/';
const PROJECT_ALLOCATIONS_PATH = '/node-allocations/';

export interface TirPrivateClusterClient {
  createCluster(
    body: TirPrivateClusterCreateBody
  ): Promise<TirPrivateClusterApiItem>;
  deleteCluster(id: number): Promise<void>;
  getCluster(id: number): Promise<TirPrivateClusterApiItem>;
  // The standard plan behind an IndiaAI plan; null when there is none.
  getIndiaAiCounterpart(skuId: number): Promise<TirPlanApiItem | null>;
  listClusters(): Promise<TirPrivateClusterApiItem[]>;
  // The nodes of one slice, by the slice's id.
  listNodes(privateCloudId: number): Promise<TirPrivateClusterApiNode[]>;
  // The private cluster slices the current project holds.
  listProjectAllocations(): Promise<TirPrivateClusterApiProjectAllocation[]>;
  // Sets the number of nodes a project holds in the cluster.
  setProjectNodes(
    id: number,
    projectId: number,
    nodes: number
  ): Promise<TirPrivateClusterApiItem>;
}

export class TirPrivateClusterApiClient implements TirPrivateClusterClient {
  constructor(private readonly transport: ApiTransport) {}

  async createCluster(
    body: TirPrivateClusterCreateBody
  ): Promise<TirPrivateClusterApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirPrivateClusterApiItem>
    >(PRIVATE_CLUSTER_PATH, { body });
    return response.data;
  }

  async deleteCluster(id: number): Promise<void> {
    await this.transport.delete(`${PRIVATE_CLUSTER_PATH}${id}/`);
  }

  async getCluster(id: number): Promise<TirPrivateClusterApiItem> {
    const response = await this.transport.get<
      ApiEnvelope<TirPrivateClusterApiItem>
    >(`${PRIVATE_CLUSTER_PATH}${id}/`);
    return response.data;
  }

  async getIndiaAiCounterpart(skuId: number): Promise<TirPlanApiItem | null> {
    const response = await this.transport.get<
      ApiEnvelope<Partial<TirPlanApiItem>>
    >(`/indiaai/e2e_sku/${skuId}/`);
    return response.data.plans === undefined
      ? null
      : (response.data as TirPlanApiItem);
  }

  async listClusters(): Promise<TirPrivateClusterApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirPrivateClusterApiItem[]>>(
        PRIVATE_CLUSTER_PATH
      );
    return response.data;
  }

  async listNodes(privateCloudId: number): Promise<TirPrivateClusterApiNode[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirPrivateClusterApiNode[]>
    >(`${PROJECT_ALLOCATIONS_PATH}${privateCloudId}/nodes-info/`);
    return response.data;
  }

  async listProjectAllocations(): Promise<
    TirPrivateClusterApiProjectAllocation[]
  > {
    const response = await this.transport.get<
      ApiEnvelope<TirPrivateClusterApiProjectAllocation[]>
    >(PROJECT_ALLOCATIONS_PATH);
    return response.data;
  }

  async setProjectNodes(
    id: number,
    projectId: number,
    nodes: number
  ): Promise<TirPrivateClusterApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirPrivateClusterApiItem>
    >({
      body: {
        nodes_distribution: [{ nodes_count: nodes, project_id: projectId }]
      },
      method: 'PUT',
      path: `${PRIVATE_CLUSTER_PATH}${id}/actions/`,
      query: { action: 'move_nodes' }
    });
    return response.data;
  }
}
