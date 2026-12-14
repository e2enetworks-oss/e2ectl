// API quirks:
// - The groups live under /notebooks/ but are top-level (not under a
//   notebook id).
// - A list is a bare array unless page and page_size are both sent; only
//   activity list sends them, for --limit.
// - Metrics take the window as `range`, and the day is spelled 24h.
// - The SSH key routes take public key text, not key ids.
// - A failed SSH key push answers 412; it is an outage, not a refusal.
// - A create or save that carries schedules answers each one in
//   scheduled_policy_results, even when the group write itself went through.
// - The load balancers that use a pool are found by its pool name, on the
//   gateway routes.
import { asUpstreamFailure } from '../api.js';
import type {
  ApiEnvelope,
  ApiTransport,
  HttpMethod
} from '../../http/index.js';
import type {
  TirAutoscaleGroupApiActivityRow,
  TirAutoscaleGroupApiAlertAttachment,
  TirAutoscaleGroupApiGroupMetrics,
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupApiLoadBalancerAttachment,
  TirAutoscaleGroupApiMonitoring,
  TirAutoscaleGroupApiPage,
  TirAutoscaleGroupApiReplica,
  TirAutoscaleGroupApiSchedule,
  TirAutoscaleGroupApiSecurityGroup,
  TirAutoscaleGroupApiSshKey,
  TirAutoscaleGroupApiTerminatedNode,
  TirAutoscaleGroupApiVpc
} from './types.js';

const GROUPS_PATH = '/notebooks/autoscale-groups/';

// Backend 4xx texts that mean an upstream call failed, not that the request
// was refused: a read exits 5 and a write is uncertain.
export const AUTOSCALE_GROUP_UPSTREAM_PATTERNS: readonly RegExp[] = [
  /Failed to update SSH keys on the cluster/i,
  /Could not attach the VPC/i,
  /Could not detach the VPC/i
];

export interface TirAutoscaleGroupActivityPage {
  next: number | null;
  rows: TirAutoscaleGroupApiActivityRow[];
}

export interface TirAutoscaleGroupClient {
  attachAlert(
    id: number,
    alertId: number
  ): Promise<TirAutoscaleGroupApiAlertAttachment>;
  attachSecurityGroup(id: number, securityGroupId: number): Promise<void>;
  createGroup(body: Record<string, unknown>): Promise<TirAutoscaleGroupApiItem>;
  createGroupFromVm(
    body: Record<string, unknown>
  ): Promise<TirAutoscaleGroupApiItem>;
  deleteGroup(id: number): Promise<void>;
  detachAlert(id: number, attachmentId: number): Promise<void>;
  detachSecurityGroup(id: number, securityGroupId: number): Promise<void>;
  getGroup(id: number): Promise<TirAutoscaleGroupApiItem>;
  getGroupMetrics(
    id: number,
    range: string
  ): Promise<TirAutoscaleGroupApiGroupMetrics>;
  getMonitoring(
    id: number,
    range: string,
    node: string | undefined
  ): Promise<TirAutoscaleGroupApiMonitoring>;
  getSshKeys(id: number): Promise<TirAutoscaleGroupApiSshKey[]>;
  getVpc(id: number): Promise<TirAutoscaleGroupApiVpc | null>;
  listActivity(
    id: number,
    pageSize: number | undefined
  ): Promise<TirAutoscaleGroupActivityPage>;
  listAlerts(id: number): Promise<TirAutoscaleGroupApiAlertAttachment[]>;
  listGroups(query: {
    search?: string;
    status?: string;
  }): Promise<TirAutoscaleGroupApiItem[]>;
  listLoadBalancers(
    poolName: string
  ): Promise<TirAutoscaleGroupApiLoadBalancerAttachment[]>;
  listNodes(
    id: number,
    terminated: boolean
  ): Promise<
    (TirAutoscaleGroupApiReplica | TirAutoscaleGroupApiTerminatedNode)[]
  >;
  listSchedules(id: number): Promise<TirAutoscaleGroupApiSchedule[]>;
  listSecurityGroups(id: number): Promise<TirAutoscaleGroupApiSecurityGroup[]>;
  relaunchGroup(id: number): Promise<TirAutoscaleGroupApiItem>;
  resizeGroup(
    id: number,
    cardinality: number
  ): Promise<TirAutoscaleGroupApiItem>;
  startGroup(id: number): Promise<TirAutoscaleGroupApiItem>;
  stopGroup(id: number): Promise<TirAutoscaleGroupApiItem>;
  updateGroup(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirAutoscaleGroupApiItem>;
  updateSshKeys(
    id: number,
    body: { ssh_keys_to_add?: string[]; ssh_keys_to_remove?: string[] }
  ): Promise<void>;
}

export class TirAutoscaleGroupApiClient implements TirAutoscaleGroupClient {
  constructor(private readonly transport: ApiTransport) {}

  async attachAlert(
    id: number,
    alertId: number
  ): Promise<TirAutoscaleGroupApiAlertAttachment> {
    return await this.send('POST', `${groupPath(id)}alerts/`, {
      alert_id: alertId
    });
  }

  async attachSecurityGroup(
    id: number,
    securityGroupId: number
  ): Promise<void> {
    await this.send(
      'POST',
      `${groupPath(id)}security-groups/${securityGroupId}/`
    );
  }

  async createGroup(
    body: Record<string, unknown>
  ): Promise<TirAutoscaleGroupApiItem> {
    return await this.send('POST', GROUPS_PATH, body);
  }

  async createGroupFromVm(
    body: Record<string, unknown>
  ): Promise<TirAutoscaleGroupApiItem> {
    return await this.send('POST', `${GROUPS_PATH}from-vm/`, body);
  }

  async deleteGroup(id: number): Promise<void> {
    await this.send('DELETE', groupPath(id));
  }

  async detachAlert(id: number, attachmentId: number): Promise<void> {
    await this.send('DELETE', `${groupPath(id)}alerts/${attachmentId}/`);
  }

  async detachSecurityGroup(
    id: number,
    securityGroupId: number
  ): Promise<void> {
    await this.send(
      'DELETE',
      `${groupPath(id)}security-groups/${securityGroupId}/`
    );
  }

  async getGroup(id: number): Promise<TirAutoscaleGroupApiItem> {
    return await this.read(groupPath(id));
  }

  async getGroupMetrics(
    id: number,
    range: string
  ): Promise<TirAutoscaleGroupApiGroupMetrics> {
    return await this.read(`${groupPath(id)}group-metrics/`, { range });
  }

  async getMonitoring(
    id: number,
    range: string,
    node: string | undefined
  ): Promise<TirAutoscaleGroupApiMonitoring> {
    return await this.read(`${groupPath(id)}monitoring/`, { node, range });
  }

  async getSshKeys(id: number): Promise<TirAutoscaleGroupApiSshKey[]> {
    const data = await this.read<{
      ssh_keys?: TirAutoscaleGroupApiSshKey[];
    } | null>(`${groupPath(id)}ssh-keys/`);
    return data?.ssh_keys ?? [];
  }

  async getVpc(id: number): Promise<TirAutoscaleGroupApiVpc | null> {
    return (
      (await this.read<TirAutoscaleGroupApiVpc | null>(
        `${groupPath(id)}vpc/`
      )) ?? null
    );
  }

  async listActivity(
    id: number,
    pageSize: number | undefined
  ): Promise<TirAutoscaleGroupActivityPage> {
    const path = `${groupPath(id)}activity/`;
    if (pageSize === undefined) {
      return {
        next: null,
        rows: await this.read<TirAutoscaleGroupApiActivityRow[]>(path)
      };
    }
    const page = await this.read<
      TirAutoscaleGroupApiPage<TirAutoscaleGroupApiActivityRow>
    >(path, { page: '1', page_size: String(pageSize) });
    return { next: page.next ?? null, rows: page.results };
  }

  async listAlerts(id: number): Promise<TirAutoscaleGroupApiAlertAttachment[]> {
    return await this.read(`${groupPath(id)}alerts/`);
  }

  async listGroups(query: {
    search?: string;
    status?: string;
  }): Promise<TirAutoscaleGroupApiItem[]> {
    return await this.read(GROUPS_PATH, query);
  }

  async listLoadBalancers(
    poolName: string
  ): Promise<TirAutoscaleGroupApiLoadBalancerAttachment[]> {
    return await this.read(
      `/gateway/autoscale-groups/${encodeURIComponent(poolName)}/attachments/`
    );
  }

  async listNodes(
    id: number,
    terminated: boolean
  ): Promise<
    (TirAutoscaleGroupApiReplica | TirAutoscaleGroupApiTerminatedNode)[]
  > {
    return await this.read(
      `${groupPath(id)}nodes/`,
      terminated ? { terminated: '1' } : {}
    );
  }

  async listSchedules(id: number): Promise<TirAutoscaleGroupApiSchedule[]> {
    return await this.read(`${groupPath(id)}scheduled-policies/`);
  }

  async listSecurityGroups(
    id: number
  ): Promise<TirAutoscaleGroupApiSecurityGroup[]> {
    return await this.read(`${groupPath(id)}security-groups/`);
  }

  async relaunchGroup(id: number): Promise<TirAutoscaleGroupApiItem> {
    return await this.send('POST', `${groupPath(id)}relaunch/`, {});
  }

  async resizeGroup(
    id: number,
    cardinality: number
  ): Promise<TirAutoscaleGroupApiItem> {
    return await this.send('PUT', `${groupPath(id)}resize/`, { cardinality });
  }

  async startGroup(id: number): Promise<TirAutoscaleGroupApiItem> {
    return await this.send('POST', `${groupPath(id)}start/`, {});
  }

  async stopGroup(id: number): Promise<TirAutoscaleGroupApiItem> {
    return await this.send('POST', `${groupPath(id)}stop/`, {});
  }

  async updateGroup(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirAutoscaleGroupApiItem> {
    return await this.send('PUT', groupPath(id), body);
  }

  async updateSshKeys(
    id: number,
    body: { ssh_keys_to_add?: string[]; ssh_keys_to_remove?: string[] }
  ): Promise<void> {
    await this.send('PUT', `${groupPath(id)}ssh-keys/`, body);
  }

  private async read<T>(
    path: string,
    query: Record<string, string | undefined> = {}
  ): Promise<T> {
    try {
      const response = await this.transport.get<ApiEnvelope<T>>(path, {
        query
      });
      return response.data;
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', AUTOSCALE_GROUP_UPSTREAM_PATTERNS);
    }
  }

  private async send<T>(
    method: Exclude<HttpMethod, 'GET'>,
    path: string,
    body?: Record<string, unknown>
  ): Promise<T> {
    try {
      const response = await this.transport.request<ApiEnvelope<T>>({
        ...(body === undefined ? {} : { body }),
        method,
        path
      });
      return response.data;
    } catch (error: unknown) {
      throw asUpstreamFailure(error, method, AUTOSCALE_GROUP_UPSTREAM_PATTERNS);
    }
  }
}

function groupPath(id: number): string {
  return `${GROUPS_PATH}${id}/`;
}
