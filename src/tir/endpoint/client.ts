// API quirks:
// - Endpoint list filters (name/status/framework) are ignored unless
//   is_advanced_search=true, so the caller always sets it when filtering.
// - A missing endpoint detail answers 401 "inference not found", not 404.
// - Update is a non-partial full replace; the caller builds the whole body.
// - Replica list/get/DELETE and access logs are not project-scoped on the
//   server, so every command must do the project-scoped endpoint pre-read.
// - The monitoring window is capped at 7d by the backend.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import { asUpstreamFailure } from '../api.js';
import type {
  TirEndpointApiItem,
  TirEndpointContainerLog,
  TirEndpointFrameworkApi
} from './types.js';

const INFERENCE_PATH = '/serving/inference/';
const PAGE_SIZE = 100;

// A call whose backend wraps a failed upstream call. A read is retried by
// the waiter, so it exits 5 rather than looking like a refusal. An update
// saves the record before the upstream call, so a write may have partly
// applied and is TIR_WRITE_UNCERTAIN.
const UPSTREAM_PATTERNS = [
  /updation_failed/i,
  /updation failed/i,
  /cluster service/i,
  /temporarily unavailable/i,
  /error while updating the inference/i,
  /failed to update endpoint container configuration/i
];

export interface TirEndpointListQuery {
  framework?: string;
  orderBy?: string;
  status?: string;
}

export interface TirEndpointClient {
  attachAlert(id: number, alertId: number): Promise<unknown>;
  attachSecurityGroup(id: number, securityGroupId: number): Promise<unknown>;
  attachVpcIp(id: number, vpcIpId: number): Promise<unknown>;
  createEndpoint(body: Record<string, unknown>): Promise<TirEndpointApiItem>;
  deleteEndpoint(id: number): Promise<void>;
  deleteReplica(id: number, podName: string): Promise<void>;
  detachAlert(id: number, attachmentId: number): Promise<void>;
  detachSecurityGroup(id: number, securityGroupId: number): Promise<void>;
  detachVpcIp(id: number, vpcIpId: number): Promise<void>;
  endpointAction(
    id: number,
    body: Record<string, unknown>,
    path?: string
  ): Promise<unknown>;
  getAccessLog(id: number, file: string): Promise<string[]>;
  getAsyncConfig(id: number): Promise<Record<string, unknown>>;
  getEndpoint(id: number): Promise<TirEndpointApiItem>;
  getLogs(
    id: number,
    podName: string,
    query: { lines?: number; seconds?: number }
  ): Promise<TirEndpointContainerLog[]>;
  getMonitoring(
    id: number,
    section: 'gpu' | 'overview',
    query: { interval: string; replica?: string }
  ): Promise<Record<string, unknown>>;
  getReplica(id: number, podName: string): Promise<Record<string, unknown>>;
  listAccessLogFiles(id: number): Promise<string[]>;
  listAlertAttachments(id: number): Promise<Record<string, unknown>[]>;
  listAsyncStatus(
    id: number,
    query: Record<string, string>,
    maxRows?: number
  ): Promise<{ rows: Record<string, unknown>[]; total: number | undefined }>;
  listEndpoints(query: TirEndpointListQuery): Promise<TirEndpointApiItem[]>;
  listFrameworks(): Promise<TirEndpointFrameworkApi[]>;
  listReplicas(id: number): Promise<Record<string, unknown>[]>;
  listSecurityGroups(id: number): Promise<Record<string, unknown>[]>;
  updateEndpoint(id: number, body: Record<string, unknown>): Promise<unknown>;
}

export class TirEndpointApiClient implements TirEndpointClient {
  constructor(private readonly transport: ApiTransport) {}

  async attachAlert(id: number, alertId: number): Promise<unknown> {
    return await this.transport.post(`${INFERENCE_PATH}${id}/alerts/`, {
      body: { alert_id: alertId }
    });
  }

  async attachSecurityGroup(
    id: number,
    securityGroupId: number
  ): Promise<unknown> {
    return await this.transport.post(
      `${INFERENCE_PATH}${id}/security-groups/${securityGroupId}/`
    );
  }

  async attachVpcIp(id: number, vpcIpId: number): Promise<unknown> {
    return await this.transport.post(
      `${INFERENCE_PATH}${id}/vpc_ips/${vpcIpId}/`,
      { body: {} }
    );
  }

  async createEndpoint(
    body: Record<string, unknown>
  ): Promise<TirEndpointApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirEndpointApiItem>>(
      INFERENCE_PATH,
      { body }
    );
    return response.data;
  }

  async deleteEndpoint(id: number): Promise<void> {
    await this.transport.delete(`${INFERENCE_PATH}${id}/`);
  }

  async deleteReplica(id: number, podName: string): Promise<void> {
    await this.transport.delete(
      `${INFERENCE_PATH}${id}/replicas/${encodeURIComponent(podName)}/`
    );
  }

  async detachAlert(id: number, attachmentId: number): Promise<void> {
    await this.transport.delete(
      `${INFERENCE_PATH}${id}/alerts/${attachmentId}/`
    );
  }

  async detachSecurityGroup(
    id: number,
    securityGroupId: number
  ): Promise<void> {
    await this.transport.delete(
      `${INFERENCE_PATH}${id}/security-groups/${securityGroupId}/`
    );
  }

  async detachVpcIp(id: number, vpcIpId: number): Promise<void> {
    await this.transport.delete(`${INFERENCE_PATH}${id}/vpc_ips/${vpcIpId}/`);
  }

  async endpointAction(
    id: number,
    body: Record<string, unknown>,
    path = `${INFERENCE_PATH}${id}/`
  ): Promise<unknown> {
    try {
      return await this.transport.request({ body, method: 'PUT', path });
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'PUT', UPSTREAM_PATTERNS);
    }
  }

  async getAccessLog(id: number, file: string): Promise<string[]> {
    return await this.readLines(id, 'access-logs/', { file_name: file });
  }

  async getAsyncConfig(id: number): Promise<Record<string, unknown>> {
    return await this.readRecord(id, 'async_config/');
  }

  async getEndpoint(id: number): Promise<TirEndpointApiItem> {
    try {
      const response = await this.transport.get<
        ApiEnvelope<TirEndpointApiItem>
      >(`${INFERENCE_PATH}${id}/`);
      return response.data;
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }

  // The reply is the cluster's own JSON with no envelope: one entry per
  // container, each with its lines.
  async getLogs(
    id: number,
    podName: string,
    query: { lines?: number; seconds?: number }
  ): Promise<TirEndpointContainerLog[]> {
    try {
      return await this.transport.request<TirEndpointContainerLog[]>({
        method: 'GET',
        parseResponse: toContainerLogs,
        path: `${INFERENCE_PATH}${id}/logs/${encodeURIComponent(podName)}/`,
        query:
          query.lines === undefined
            ? { last_n_seconds: String(query.seconds ?? '') }
            : { last_n_lines: String(query.lines) }
      });
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }

  async getMonitoring(
    id: number,
    section: 'gpu' | 'overview',
    query: { interval: string; replica?: string }
  ): Promise<Record<string, unknown>> {
    const path =
      section === 'gpu'
        ? `${INFERENCE_PATH}${id}/monitoring/gpu-compute/`
        : `${INFERENCE_PATH}${id}/monitoring/overview/`;
    try {
      const response = await this.transport.get<
        ApiEnvelope<Record<string, unknown>>
      >(path, {
        query: {
          interval: query.interval,
          ...(query.replica === undefined
            ? {}
            : { selected_replica: query.replica })
        }
      });
      return response.data;
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }

  async getReplica(
    id: number,
    podName: string
  ): Promise<Record<string, unknown>> {
    return await this.readRecord(
      id,
      `replicas/${encodeURIComponent(podName)}/`
    );
  }

  // The reply is a plain list of hourly file names.
  async listAccessLogFiles(id: number): Promise<string[]> {
    return (
      await this.readList<unknown>(id, 'access-logs/list-per-hour/')
    ).filter((name): name is string => typeof name === 'string' && name !== '');
  }

  async listAlertAttachments(id: number): Promise<Record<string, unknown>[]> {
    return await this.readList(id, 'alerts/');
  }

  // Stops once it has more than maxRows rows; left out, it reads them all.
  async listAsyncStatus(
    id: number,
    query: Record<string, string>,
    maxRows = Number.POSITIVE_INFINITY
  ): Promise<{ rows: Record<string, unknown>[]; total: number | undefined }> {
    const rows: Record<string, unknown>[] = [];
    let total: number | undefined;
    for (let page = 1; page <= 1000; page += 1) {
      try {
        const response = await this.transport.get<
          ApiEnvelope<Record<string, unknown>[]> & { total_count?: number }
        >(`${INFERENCE_PATH}${id}/async_status/`, {
          query: {
            ...query,
            page_no: String(page),
            per_page: String(PAGE_SIZE)
          }
        });
        const data = Array.isArray(response.data) ? response.data : [];
        rows.push(...data);
        total = response.total_count;
        if (data.length < PAGE_SIZE || rows.length > maxRows) {
          break;
        }
        if (total !== undefined && rows.length >= total) {
          break;
        }
      } catch (error: unknown) {
        throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
      }
    }
    return { rows, total };
  }

  async listEndpoints(
    query: TirEndpointListQuery
  ): Promise<TirEndpointApiItem[]> {
    const items: TirEndpointApiItem[] = [];
    const advanced =
      query.status !== undefined || query.framework !== undefined;
    for (let page = 1; page <= 1000; page += 1) {
      let rows: TirEndpointApiItem[];
      let total: number | undefined;
      try {
        const response = await this.transport.get<
          ApiEnvelope<TirEndpointApiItem[]> & { total_count?: number }
        >(INFERENCE_PATH, {
          query: {
            ...(query.status === undefined ? {} : { status: query.status }),
            ...(query.framework === undefined
              ? {}
              : { framework: query.framework }),
            ...(query.orderBy === undefined ? {} : { order_by: query.orderBy }),
            ...(advanced ? { is_advanced_search: 'true' } : {}),
            page_no: String(page),
            per_page: String(PAGE_SIZE)
          }
        });
        rows = Array.isArray(response.data) ? response.data : [];
        total = response.total_count;
      } catch (error: unknown) {
        throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
      }

      items.push(...rows);
      if (rows.length < PAGE_SIZE) {
        break;
      }
      if (total !== undefined && items.length >= total) {
        break;
      }
    }
    return items;
  }

  async listFrameworks(): Promise<TirEndpointFrameworkApi[]> {
    try {
      const response = await this.transport.get<
        ApiEnvelope<TirEndpointFrameworkApi[]>
      >(`${INFERENCE_PATH}framework-details/`);
      return Array.isArray(response.data) ? response.data : [];
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }

  async listReplicas(id: number): Promise<Record<string, unknown>[]> {
    return await this.readList(id, 'replicas/');
  }

  async listSecurityGroups(id: number): Promise<Record<string, unknown>[]> {
    return await this.readList(id, 'security-groups/');
  }

  async updateEndpoint(
    id: number,
    body: Record<string, unknown>
  ): Promise<unknown> {
    return await this.transport.request({
      body,
      method: 'PUT',
      path: `${INFERENCE_PATH}${id}/`
    });
  }

  private async readLines(
    id: number,
    suffix: string,
    query: Record<string, string>
  ): Promise<string[]> {
    try {
      const response = await this.transport.get<ApiEnvelope<unknown>>(
        `${INFERENCE_PATH}${id}/${suffix}`,
        { query }
      );
      return toStringLines(response.data);
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }

  private async readRecord(
    id: number,
    suffix: string
  ): Promise<Record<string, unknown>> {
    try {
      const response = await this.transport.get<
        ApiEnvelope<Record<string, unknown>>
      >(`${INFERENCE_PATH}${id}/${suffix}`);
      return response.data ?? {};
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }

  private async readList<T = Record<string, unknown>>(
    id: number,
    suffix: string
  ): Promise<T[]> {
    try {
      const response = await this.transport.get<ApiEnvelope<T[]>>(
        `${INFERENCE_PATH}${id}/${suffix}`
      );
      return Array.isArray(response.data) ? response.data : [];
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', UPSTREAM_PATTERNS);
    }
  }
}

// {"logs": [{"container_name": ..., "logs": [...]}]}, also inside an
// envelope; anything else is a shape this client cannot read.
function toContainerLogs(payload: unknown): TirEndpointContainerLog[] {
  const body =
    isRecord(payload) && 'data' in payload && 'code' in payload
      ? payload.data
      : payload;
  const groups = isRecord(body) ? body.logs : undefined;
  if (!Array.isArray(groups)) {
    throw new Error('Expected a logs list.');
  }
  return groups.filter(isRecord).map((group) => ({
    container_name:
      typeof group.container_name === 'string' ? group.container_name : '',
    lines: toStringLines(group.logs)
  }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A logs reply is either a string or an array of strings; normalise both.
function toStringLines(data: unknown): string[] {
  if (typeof data === 'string') {
    return data.split('\n').filter((line) => line !== '');
  }
  if (Array.isArray(data)) {
    return data.map((line) => String(line));
  }
  return [];
}
