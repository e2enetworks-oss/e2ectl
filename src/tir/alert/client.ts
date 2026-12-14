// API quirks:
// - Alert rows hold display labels in metric_type, operator and so on; the
//   stored values are in the *_key fields.
// - Lists return every row when page_no and per_page are left out.
// - location is added to a new alert by the API from the request context;
//   sending it in the body is not needed.
// - Email groups take project member row ids, read from the project's
//   member list.
// - The group PUT reply holds the members as they were before the call;
//   re-read with GET.
// - A group's Slack URL and bot token are never returned; config keeps the
//   mode and, in token mode, the channel id.
// - The Slack test sends a sample alert from the API. A webhook Slack
//   refuses still answers 200 with Slack's status inside; a refused bot
//   token answers 400.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirAlertApiItem,
  TirAlertCreateRequest,
  TirAlertGroupApiItem,
  TirAlertGroupRequest,
  TirAlertSlackConfig,
  TirAlertSlackTestApiReply,
  TirAlertUpdateRequest,
  TirProjectMemberApiItem
} from './types.js';

const ALERTS_PATH = '/alerts/';
const GROUPS_PATH = '/alerts/monitoring-groups/';

export interface TirAlertClient {
  createAlert(body: TirAlertCreateRequest): Promise<TirAlertApiItem>;
  createGroup(body: TirAlertGroupRequest): Promise<TirAlertGroupApiItem>;
  deleteAlert(alertId: number): Promise<void>;
  getAlert(alertId: number): Promise<TirAlertApiItem>;
  getGroup(groupId: number): Promise<TirAlertGroupApiItem>;
  listAlerts(resourceType?: string): Promise<TirAlertApiItem[]>;
  listGroups(): Promise<TirAlertGroupApiItem[]>;
  listProjectMembers(projectId: string): Promise<TirProjectMemberApiItem[]>;
  testSlack(config: TirAlertSlackConfig): Promise<TirAlertSlackTestApiReply>;
  updateAlert(
    alertId: number,
    body: TirAlertUpdateRequest
  ): Promise<TirAlertApiItem>;
  updateGroup(
    groupId: number,
    body: TirAlertGroupRequest
  ): Promise<TirAlertGroupApiItem>;
}

export class TirAlertApiClient implements TirAlertClient {
  constructor(private readonly transport: ApiTransport) {}

  async createAlert(body: TirAlertCreateRequest): Promise<TirAlertApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirAlertApiItem>>(
      ALERTS_PATH,
      { body }
    );
    return response.data;
  }

  async createGroup(body: TirAlertGroupRequest): Promise<TirAlertGroupApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirAlertGroupApiItem>
    >(GROUPS_PATH, { body });
    return response.data;
  }

  async deleteAlert(alertId: number): Promise<void> {
    await this.transport.delete(`${ALERTS_PATH}${alertId}/`);
  }

  async getAlert(alertId: number): Promise<TirAlertApiItem> {
    const response = await this.transport.get<ApiEnvelope<TirAlertApiItem>>(
      `${ALERTS_PATH}${alertId}/`
    );
    return response.data;
  }

  async getGroup(groupId: number): Promise<TirAlertGroupApiItem> {
    const response = await this.transport.get<
      ApiEnvelope<TirAlertGroupApiItem>
    >(`${GROUPS_PATH}${groupId}/`);
    return response.data;
  }

  async listAlerts(resourceType?: string): Promise<TirAlertApiItem[]> {
    const response = await this.transport.get<ApiEnvelope<TirAlertApiItem[]>>(
      ALERTS_PATH,
      resourceType === undefined ? {} : { query: { service: resourceType } }
    );
    return response.data;
  }

  async listGroups(): Promise<TirAlertGroupApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirAlertGroupApiItem[]>>(
        GROUPS_PATH
      );
    return response.data;
  }

  async listProjectMembers(
    projectId: string
  ): Promise<TirProjectMemberApiItem[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirProjectMemberApiItem[]>
    >(`/projects/${projectId}/members/`);
    return response.data;
  }

  async testSlack(
    config: TirAlertSlackConfig
  ): Promise<TirAlertSlackTestApiReply> {
    const response = await this.transport.post<
      ApiEnvelope<TirAlertSlackTestApiReply>
    >(`${GROUPS_PATH}test-slack/`, { body: { config } });
    return response.data;
  }

  async updateAlert(
    alertId: number,
    body: TirAlertUpdateRequest
  ): Promise<TirAlertApiItem> {
    const response = await this.transport.request<ApiEnvelope<TirAlertApiItem>>(
      { body, method: 'PUT', path: `${ALERTS_PATH}${alertId}/` }
    );
    return response.data;
  }

  async updateGroup(
    groupId: number,
    body: TirAlertGroupRequest
  ): Promise<TirAlertGroupApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirAlertGroupApiItem>
    >({ body, method: 'PUT', path: `${GROUPS_PATH}${groupId}/` });
    return response.data;
  }
}
