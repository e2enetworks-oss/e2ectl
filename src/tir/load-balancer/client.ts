// API quirks:
// - The load balancer lives under /gateway/. A create without a plan id makes
//   a legacy gateway, not a load balancer, and the create accepts any price
//   id, so the CLI always sends a plan it has checked against the plan list.
// - Status casing is mixed; every status goes through toTirStatus.
// - The list ignores name and status filters; the CLI filters locally.
// - A create answers the write shape, without status or address; re-read it.
// - A plain update only changes the stored row; it is not pushed to a running
//   load balancer unless it carries rules, so the CLI only renames.
// - The detail nests every backend group and rule, and has no custom domain.
// - Backend groups are "target groups" on the wire; a missing one is a 412.
//   Their writes answer success even when the push to the load balancer
//   failed, and targets and the health check are replaced whole.
// - A rule keeps its match, forward groups and priority inside its `rules`
//   object; top-level copies are dropped.
// - Certificates are project-wide, not per location. The private key is
//   write-only and never comes back; the chain does, and is never read.
// - The custom domain read is what starts a free certificate once DNS points
//   here; nothing else moves a pending domain on.
// - Metrics answer wall-clock times in IST with no date, and values as
//   decimal strings. A failed monitoring query is a 412.
// - Logs come back in several shapes, sometimes without the usual envelope.
// - The security group bulk limit is 5, though its error says 10.
// - The alert list and detach routes are not scoped to the project, so the
//   service reads the load balancer first.
import { asUpstreamFailure } from '../api.js';
import type {
  ApiEnvelope,
  ApiTransport,
  HttpMethod
} from '../../http/index.js';
import type {
  TirLoadBalancerApiAlertAttachment,
  TirLoadBalancerApiCertificate,
  TirLoadBalancerApiDomain,
  TirLoadBalancerApiGroup,
  TirLoadBalancerApiItem,
  TirLoadBalancerApiMetricSummary,
  TirLoadBalancerApiRule,
  TirLoadBalancerApiSecurityGroup,
  TirLoadBalancerApiSeries
} from './types.js';

const BASE_PATH = '/gateway/';
const CERTIFICATES_PATH = `${BASE_PATH}certificates/`;

// Backend 4xx texts that mean an upstream call failed, not that the request
// was refused: a read exits 5 and a write is uncertain.
export const LOAD_BALANCER_UPSTREAM_PATTERNS: readonly RegExp[] = [
  /Monitoring data not available/i
];

// A failed log read is always the cluster's answer passed through.
const LOG_UPSTREAM_PATTERNS: readonly RegExp[] = [/[\s\S]/];

export interface TirLoadBalancerClient {
  attachAlert(id: number, alertId: number): Promise<unknown>;
  attachSecurityGroups(id: number, ids: number[]): Promise<unknown>;
  createCertificate(
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiCertificate>;
  createGroup(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiGroup>;
  createLoadBalancer(body: Record<string, unknown>): Promise<{ id: number }>;
  createRule(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiRule>;
  deleteCertificate(id: number): Promise<void>;
  deleteDomain(id: number): Promise<void>;
  deleteGroup(id: number, groupId: number): Promise<void>;
  deleteLoadBalancer(id: number): Promise<void>;
  deleteRule(id: number, ruleId: number): Promise<void>;
  detachAlert(id: number, attachmentId: number): Promise<void>;
  detachSecurityGroup(id: number, securityGroupId: number): Promise<void>;
  getDomain(id: number): Promise<TirLoadBalancerApiDomain | null>;
  getGroup(id: number, groupId: number): Promise<TirLoadBalancerApiGroup>;
  getLoadBalancer(id: number): Promise<TirLoadBalancerApiItem>;
  getLogs(id: number, query: Record<string, string>): Promise<unknown>;
  getMetric(
    id: number,
    metric: string,
    interval: string
  ): Promise<TirLoadBalancerApiSeries>;
  getMetricSummary(
    id: number,
    interval: string
  ): Promise<Record<string, TirLoadBalancerApiMetricSummary>>;
  getRule(id: number, ruleId: number): Promise<TirLoadBalancerApiRule>;
  listAlerts(id: number): Promise<TirLoadBalancerApiAlertAttachment[]>;
  listCertificates(): Promise<TirLoadBalancerApiCertificate[]>;
  listGroups(id: number): Promise<TirLoadBalancerApiGroup[]>;
  listLoadBalancers(): Promise<TirLoadBalancerApiItem[]>;
  listRules(id: number): Promise<TirLoadBalancerApiRule[]>;
  listSecurityGroups(id: number): Promise<TirLoadBalancerApiSecurityGroup[]>;
  resizeLoadBalancer(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiItem>;
  setDomain(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiDomain>;
  updateGroup(
    id: number,
    groupId: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiGroup>;
  updateLoadBalancer(id: number, body: Record<string, unknown>): Promise<void>;
  updateRule(
    id: number,
    ruleId: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiRule>;
}

export class TirLoadBalancerApiClient implements TirLoadBalancerClient {
  constructor(private readonly transport: ApiTransport) {}

  async attachAlert(id: number, alertId: number): Promise<unknown> {
    return await this.send('POST', `${lbPath(id)}alerts/`, {
      alert_id: alertId
    });
  }

  async attachSecurityGroups(id: number, ids: number[]): Promise<unknown> {
    return await this.send('POST', `${lbPath(id)}security-groups/`, {
      security_groups_ids: ids
    });
  }

  async createCertificate(
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiCertificate> {
    return await this.send('POST', CERTIFICATES_PATH, body);
  }

  async createGroup(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiGroup> {
    return await this.send('POST', `${lbPath(id)}target-groups/`, body);
  }

  async createLoadBalancer(
    body: Record<string, unknown>
  ): Promise<{ id: number }> {
    return await this.send('POST', BASE_PATH, body);
  }

  async createRule(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiRule> {
    return await this.send('POST', `${lbPath(id)}rules/`, body);
  }

  async deleteCertificate(id: number): Promise<void> {
    await this.send('DELETE', `${CERTIFICATES_PATH}${id}/`);
  }

  async deleteDomain(id: number): Promise<void> {
    await this.send('DELETE', `${lbPath(id)}custom-domain/`);
  }

  async deleteGroup(id: number, groupId: number): Promise<void> {
    await this.send('DELETE', `${lbPath(id)}target-groups/${groupId}/`);
  }

  async deleteLoadBalancer(id: number): Promise<void> {
    await this.send('DELETE', lbPath(id));
  }

  async deleteRule(id: number, ruleId: number): Promise<void> {
    await this.send('DELETE', `${lbPath(id)}rules/${ruleId}/`);
  }

  async detachAlert(id: number, attachmentId: number): Promise<void> {
    await this.send('DELETE', `${lbPath(id)}alerts/${attachmentId}/`);
  }

  async detachSecurityGroup(
    id: number,
    securityGroupId: number
  ): Promise<void> {
    await this.send(
      'DELETE',
      `${lbPath(id)}security-groups/${securityGroupId}/`
    );
  }

  async getDomain(id: number): Promise<TirLoadBalancerApiDomain | null> {
    return (
      (await this.read<TirLoadBalancerApiDomain | null>(
        `${lbPath(id)}custom-domain/`
      )) ?? null
    );
  }

  async getGroup(
    id: number,
    groupId: number
  ): Promise<TirLoadBalancerApiGroup> {
    return await this.read(`${lbPath(id)}target-groups/${groupId}/`);
  }

  async getLoadBalancer(id: number): Promise<TirLoadBalancerApiItem> {
    return await this.read(lbPath(id));
  }

  // The reply is the cluster's own JSON: unwrap the envelope when there is
  // one, and hand back whatever shape is inside.
  async getLogs(id: number, query: Record<string, string>): Promise<unknown> {
    try {
      return await this.transport.request<unknown>({
        method: 'GET',
        // The logs arrive inside the cluster's own {code/status, data} envelope;
        // take its data (undefined when the reply is a bare "Success" ack with
        // no logs), and otherwise hand back the shape as it is.
        parseResponse: (payload) =>
          isRecord(payload) && ('code' in payload || 'status' in payload)
            ? payload.data
            : payload,
        path: `${lbPath(id)}logs/`,
        query
      });
    } catch (error: unknown) {
      throw asUpstreamFailure(error, 'GET', LOG_UPSTREAM_PATTERNS);
    }
  }

  async getMetric(
    id: number,
    metric: string,
    interval: string
  ): Promise<TirLoadBalancerApiSeries> {
    return await this.read(
      `${lbPath(id)}metrics/${encodeURIComponent(metric)}/`,
      { interval }
    );
  }

  async getMetricSummary(
    id: number,
    interval: string
  ): Promise<Record<string, TirLoadBalancerApiMetricSummary>> {
    return await this.read(`${lbPath(id)}metrics_summary/`, { interval });
  }

  async getRule(id: number, ruleId: number): Promise<TirLoadBalancerApiRule> {
    return await this.read(`${lbPath(id)}rules/${ruleId}/`);
  }

  async listAlerts(id: number): Promise<TirLoadBalancerApiAlertAttachment[]> {
    return await this.read(`${lbPath(id)}alerts/`);
  }

  async listCertificates(): Promise<TirLoadBalancerApiCertificate[]> {
    return await this.read(CERTIFICATES_PATH);
  }

  async listGroups(id: number): Promise<TirLoadBalancerApiGroup[]> {
    return await this.read(`${lbPath(id)}target-groups/`);
  }

  async listLoadBalancers(): Promise<TirLoadBalancerApiItem[]> {
    return await this.read(BASE_PATH);
  }

  async listRules(id: number): Promise<TirLoadBalancerApiRule[]> {
    return await this.read(`${lbPath(id)}rules/`);
  }

  async listSecurityGroups(
    id: number
  ): Promise<TirLoadBalancerApiSecurityGroup[]> {
    return await this.read(`${lbPath(id)}security-groups/`);
  }

  async resizeLoadBalancer(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiItem> {
    return await this.send('PUT', `${lbPath(id)}resize/`, body);
  }

  async setDomain(
    id: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiDomain> {
    return await this.send('POST', `${lbPath(id)}custom-domain/`, body);
  }

  async updateGroup(
    id: number,
    groupId: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiGroup> {
    return await this.send(
      'PUT',
      `${lbPath(id)}target-groups/${groupId}/`,
      body
    );
  }

  async updateLoadBalancer(
    id: number,
    body: Record<string, unknown>
  ): Promise<void> {
    await this.send('PUT', lbPath(id), body);
  }

  async updateRule(
    id: number,
    ruleId: number,
    body: Record<string, unknown>
  ): Promise<TirLoadBalancerApiRule> {
    return await this.send('PUT', `${lbPath(id)}rules/${ruleId}/`, body);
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
      throw asUpstreamFailure(error, 'GET', LOAD_BALANCER_UPSTREAM_PATTERNS);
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
      throw asUpstreamFailure(error, method, LOAD_BALANCER_UPSTREAM_PATTERNS);
    }
  }
}

function lbPath(id: number): string {
  return `${BASE_PATH}${id}/`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
