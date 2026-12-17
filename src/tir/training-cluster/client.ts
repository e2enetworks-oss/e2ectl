// API quirks:
// - Every change goes through one route, PUT /cluster/<id>/, with an action
//   in the body. Its data is the cluster, a plain string or {}.
// - Lists are whole unless page_no and per_page are sent, so none are sent.
// - Node counts must be JSON numbers, not strings.
// - remove_dataset takes a list of ids; remove_sfs and remove_pfs take one.
// - The images route ignores its path value; it is always Slurm.
// - The reboot reply names the internal node; it is never read.
// - update_slurm_config replaces the whole configuration: a field left out
//   is cleared, so the CLI always sends every field.
// - Pod names carry an internal prefix; only their aliases are shown.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirPlanApiItem } from '../plan/index.js';
import type { TirVpcIpApiItem } from '../reserved-ip/index.js';
import {
  TirHealthCheckApiClient,
  type TirHealthCheckClient
} from './health-check-client.js';
import { TirLoginApiClient, type TirLoginClient } from './login-client.js';
import type {
  TirTrainingClusterApiAlert,
  TirTrainingClusterApiGpuSeries,
  TirTrainingClusterApiImage,
  TirTrainingClusterApiItem,
  TirTrainingClusterApiJobs,
  TirTrainingClusterApiJobSeries,
  TirTrainingClusterApiMonitoring,
  TirTrainingClusterApiOverview,
  TirTrainingClusterApiPartition,
  TirTrainingClusterApiPod,
  TirTrainingClusterApiStorage,
  TirTrainingClusterApiVpc,
  TirTrainingClusterCreateBody,
  TirTrainingClusterStorageType
} from './types.js';

const BASE_PATH = '/distributed_jobs_v2';
const CLUSTER_PATH = `${BASE_PATH}/cluster/`;

export type TirTrainingClusterLogFilter =
  { last_n_lines: string } | { last_n_seconds: string } | undefined;

export interface TirTrainingClusterClient {
  attachAlert(id: number, alertId: number): Promise<void>;
  // Returns the login node's address on the VPC.
  attachVpc(
    id: number,
    body: { subnet_id?: number; vpc_id: number }
  ): Promise<string | null>;
  createCluster(
    body: TirTrainingClusterCreateBody
  ): Promise<TirTrainingClusterApiItem>;
  deleteCluster(id: number): Promise<string>;
  // Takes the attachment's id, not the alert rule's.
  detachAlert(id: number, attachmentId: number): Promise<void>;
  detachVpc(id: number): Promise<void>;
  getCluster(id: number): Promise<TirTrainingClusterApiItem>;
  // The standard plan behind an IndiaAI plan; null when there is none.
  getIndiaAiCounterpart(skuId: number): Promise<TirPlanApiItem | null>;
  // Every node's GPU series over the interval; {} on a CPU cluster.
  getGpuSeries(
    id: number,
    interval: string
  ): Promise<TirTrainingClusterApiGpuSeries>;
  // The cluster's job series over the interval.
  getJobSeries(
    id: number,
    interval: string
  ): Promise<TirTrainingClusterApiJobSeries>;
  getMonitoring(id: number): Promise<TirTrainingClusterApiMonitoring>;
  // With the jobs too, and GPU figures averaged over the interval.
  getOverview(
    id: number,
    interval: string
  ): Promise<TirTrainingClusterApiOverview>;
  // The pod's log lines: strings, or objects with a logs list. The whole log
  // without a filter.
  getPodLogs(
    id: number,
    podName: string,
    filter: TirTrainingClusterLogFilter
  ): Promise<unknown>;
  // The cluster's machine type, its prices and how many more nodes fit next
  // to it.
  getUpgradePlans(id: number): Promise<TirPlanApiItem>;
  // The TIR VPC of the login node; null when it is on none.
  getVpc(id: number): Promise<TirTrainingClusterApiVpc | null>;
  listAlerts(id: number): Promise<TirTrainingClusterApiAlert[]>;
  listClusters(): Promise<TirTrainingClusterApiItem[]>;
  listImages(): Promise<TirTrainingClusterApiImage[]>;
  listJobs(id: number): Promise<TirTrainingClusterApiJobs>;
  // With a private cluster slice: its own machine type and free nodes.
  listPlans(privateCloudId?: number): Promise<TirPlanApiItem[]>;
  listPods(id: number): Promise<TirTrainingClusterApiPod[]>;
  listSecurityGroups(id: number): Promise<{ id: number; name: string }[]>;
  // The partitions Slurm knows now, the platform's own included.
  listSlurmPartitions(id: number): Promise<TirTrainingClusterApiPartition[]>;
  // Every storage of the project with is_mounted, or only the mounted ones.
  listStorage(
    id: number,
    type: TirTrainingClusterStorageType,
    mountedOnly: boolean
  ): Promise<TirTrainingClusterApiStorage[]>;
  listVpcIps(id: number): Promise<TirVpcIpApiItem[]>;
  readonly healthChecks: TirHealthCheckClient;
  // Login users and groups.
  readonly login: TirLoginClient;
  rebootNode(id: number, nodeName: string): Promise<void>;
  runAction(id: number, body: Record<string, unknown>): Promise<unknown>;
}

export class TirTrainingClusterApiClient implements TirTrainingClusterClient {
  readonly healthChecks: TirHealthCheckClient;
  readonly login: TirLoginClient;

  constructor(private readonly transport: ApiTransport) {
    this.healthChecks = new TirHealthCheckApiClient(transport);
    this.login = new TirLoginApiClient(transport);
  }

  async attachAlert(id: number, alertId: number): Promise<void> {
    await this.transport.post(`${CLUSTER_PATH}${id}/alerts/`, {
      body: { alert_id: alertId }
    });
  }

  async attachVpc(
    id: number,
    body: { subnet_id?: number; vpc_id: number }
  ): Promise<string | null> {
    const response = await this.transport.request<
      ApiEnvelope<{ login_ip_address?: string | null } | null>
    >({ body, method: 'PUT', path: `${CLUSTER_PATH}${id}/tir-vpc/` });
    return response.data?.login_ip_address ?? null;
  }

  async createCluster(
    body: TirTrainingClusterCreateBody
  ): Promise<TirTrainingClusterApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirTrainingClusterApiItem>
    >(CLUSTER_PATH, { body });
    return response.data;
  }

  async deleteCluster(id: number): Promise<string> {
    const response = await this.transport.delete<ApiEnvelope<unknown>>(
      `${CLUSTER_PATH}${id}/`
    );
    return typeof response.data === 'string' ? response.data : '';
  }

  async detachAlert(id: number, attachmentId: number): Promise<void> {
    await this.transport.delete(`${CLUSTER_PATH}${id}/alerts/${attachmentId}/`);
  }

  async detachVpc(id: number): Promise<void> {
    await this.transport.delete(`${CLUSTER_PATH}${id}/tir-vpc/`);
  }

  async getVpc(id: number): Promise<TirTrainingClusterApiVpc | null> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiVpc | null>
    >(`${CLUSTER_PATH}${id}/tir-vpc/`);
    return response.data;
  }

  async getCluster(id: number): Promise<TirTrainingClusterApiItem> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiItem>
    >(`${CLUSTER_PATH}${id}/`);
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

  async getGpuSeries(
    id: number,
    interval: string
  ): Promise<TirTrainingClusterApiGpuSeries> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiGpuSeries>
    >(`${CLUSTER_PATH}${id}/gpu-metrics/graph/`, { query: { interval } });
    return response.data;
  }

  async getJobSeries(
    id: number,
    interval: string
  ): Promise<TirTrainingClusterApiJobSeries> {
    const response = await this.transport.get<
      ApiEnvelope<{ job_graphs: TirTrainingClusterApiJobSeries }>
    >(`${CLUSTER_PATH}${id}/slurm-jobs/`, { query: { interval } });
    return response.data.job_graphs;
  }

  async getMonitoring(id: number): Promise<TirTrainingClusterApiMonitoring> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiMonitoring>
    >(`${CLUSTER_PATH}${id}/monitoring/`, {
      query: { sections: 'gpu_current_metrics,node_status' }
    });
    return response.data;
  }

  async getOverview(
    id: number,
    interval: string
  ): Promise<TirTrainingClusterApiOverview> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiOverview>
    >(`${CLUSTER_PATH}${id}/monitoring/`, {
      query: {
        interval,
        sections: 'gpu_current_metrics,node_status,slurm_jobs'
      }
    });
    return response.data;
  }

  async getPodLogs(
    id: number,
    podName: string,
    filter: TirTrainingClusterLogFilter
  ): Promise<unknown> {
    const response = await this.transport.get<ApiEnvelope<unknown>>(
      `${CLUSTER_PATH}${id}/pods/${encodeURIComponent(podName)}/logs/`,
      { query: { ...filter } }
    );
    return response.data;
  }

  async getUpgradePlans(id: number): Promise<TirPlanApiItem> {
    const response = await this.transport.get<ApiEnvelope<TirPlanApiItem>>(
      `${CLUSTER_PATH}${id}/upgrade-plans/`
    );
    return response.data;
  }

  async listAlerts(id: number): Promise<TirTrainingClusterApiAlert[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiAlert[]>
    >(`${CLUSTER_PATH}${id}/alerts/`);
    return response.data;
  }

  async listClusters(): Promise<TirTrainingClusterApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirTrainingClusterApiItem[]>>(
        CLUSTER_PATH
      );
    return response.data;
  }

  async listImages(): Promise<TirTrainingClusterApiImage[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiImage[]>
    >(`${BASE_PATH}/deployment_images/Slurm/`, {
      query: { job_type: 'Slurm' }
    });
    return response.data;
  }

  async listJobs(id: number): Promise<TirTrainingClusterApiJobs> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiJobs>
    >(`${CLUSTER_PATH}${id}/slurm-jobs/`);
    return response.data;
  }

  async listPlans(privateCloudId?: number): Promise<TirPlanApiItem[]> {
    const response = await this.transport.get<ApiEnvelope<TirPlanApiItem[]>>(
      `${CLUSTER_PATH}plans/`,
      privateCloudId === undefined
        ? undefined
        : { query: { private_cloud_id: String(privateCloudId) } }
    );
    return response.data;
  }

  async listPods(id: number): Promise<TirTrainingClusterApiPod[]> {
    const response = await this.transport.get<
      ApiEnvelope<{ pods?: TirTrainingClusterApiPod[] | null }>
    >(`${CLUSTER_PATH}${id}/pods/`);
    return response.data.pods ?? [];
  }

  async listSecurityGroups(
    id: number
  ): Promise<{ id: number; name: string }[]> {
    const response = await this.transport.get<
      ApiEnvelope<{ id: number; name: string }[]>
    >(`${CLUSTER_PATH}${id}/security-groups/`);
    return response.data;
  }

  async listSlurmPartitions(
    id: number
  ): Promise<TirTrainingClusterApiPartition[]> {
    const response = await this.transport.get<
      ApiEnvelope<{ partitions?: TirTrainingClusterApiPartition[] | null }>
    >(`${CLUSTER_PATH}${id}/slurm-partitions/`);
    return response.data.partitions ?? [];
  }

  async listStorage(
    id: number,
    type: TirTrainingClusterStorageType,
    mountedOnly: boolean
  ): Promise<TirTrainingClusterApiStorage[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirTrainingClusterApiStorage[]>
    >(`${CLUSTER_PATH}${id}/${type}/`, {
      ...(mountedOnly ? { query: { search_filter: 'mounted' } } : {})
    });
    return response.data;
  }

  async listVpcIps(id: number): Promise<TirVpcIpApiItem[]> {
    const response = await this.transport.get<ApiEnvelope<TirVpcIpApiItem[]>>(
      `${CLUSTER_PATH}${id}/vpc-ips/`
    );
    return response.data;
  }

  async rebootNode(id: number, nodeName: string): Promise<void> {
    await this.transport.post(
      `${CLUSTER_PATH}${id}/nodes/${encodeURIComponent(nodeName)}/reboot/`,
      { body: {} }
    );
  }

  async runAction(id: number, body: Record<string, unknown>): Promise<unknown> {
    const response = await this.transport.request<ApiEnvelope<unknown>>({
      body,
      method: 'PUT',
      path: `${CLUSTER_PATH}${id}/`
    });
    return response.data;
  }
}
