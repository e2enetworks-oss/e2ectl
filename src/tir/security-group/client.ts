// API quirks:
// - Lists are whole unless page_no and per_page are sent, so none are sent.
// - Rules are replaced on their own route with a bare JSON array, and the
//   attached resources pick them up in the background.
// - A rename does not check that the name is free; the service does.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirSecurityGroupApiItem,
  TirSecurityGroupCreateRequest,
  TirSecurityGroupRuleInput,
  TirSecurityGroupUpdateRequest
} from './types.js';

const SECURITY_GROUPS_PATH = '/security_groups/';

export interface TirSecurityGroupClient {
  createSecurityGroup(
    body: TirSecurityGroupCreateRequest
  ): Promise<TirSecurityGroupApiItem>;
  deleteSecurityGroup(id: number): Promise<void>;
  getSecurityGroup(id: number): Promise<TirSecurityGroupApiItem>;
  listSecurityGroups(): Promise<TirSecurityGroupApiItem[]>;
  replaceRules(id: number, rules: TirSecurityGroupRuleInput[]): Promise<void>;
  updateSecurityGroup(
    id: number,
    body: TirSecurityGroupUpdateRequest
  ): Promise<void>;
}

export class TirSecurityGroupApiClient implements TirSecurityGroupClient {
  constructor(private readonly transport: ApiTransport) {}

  async createSecurityGroup(
    body: TirSecurityGroupCreateRequest
  ): Promise<TirSecurityGroupApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirSecurityGroupApiItem>
    >(SECURITY_GROUPS_PATH, { body });

    return response.data;
  }

  async deleteSecurityGroup(id: number): Promise<void> {
    await this.transport.delete(`${SECURITY_GROUPS_PATH}${id}/`);
  }

  async getSecurityGroup(id: number): Promise<TirSecurityGroupApiItem> {
    const response = await this.transport.get<
      ApiEnvelope<TirSecurityGroupApiItem>
    >(`${SECURITY_GROUPS_PATH}${id}/`);

    return response.data;
  }

  async listSecurityGroups(): Promise<TirSecurityGroupApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirSecurityGroupApiItem[]>>(
        SECURITY_GROUPS_PATH
      );

    return response.data;
  }

  async replaceRules(
    id: number,
    rules: TirSecurityGroupRuleInput[]
  ): Promise<void> {
    await this.transport.request({
      body: rules,
      method: 'PUT',
      path: `${SECURITY_GROUPS_PATH}${id}/rules/`
    });
  }

  async updateSecurityGroup(
    id: number,
    body: TirSecurityGroupUpdateRequest
  ): Promise<void> {
    await this.transport.request({
      body,
      method: 'PUT',
      path: `${SECURITY_GROUPS_PATH}${id}/`
    });
  }
}
