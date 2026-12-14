// API quirks:
// - Groups are per-user, not per-project: list/get/update/delete return only
//   the caller's own groups, and a teammate's group answers 404.
// - `parameters` on update is a full replace, so the service composes the
//   merged set and sends it whole.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirParameterGroupApiItem,
  TirParameterGroupCreateRequest,
  TirParameterGroupTemplateApiItem,
  TirParameterGroupTemplateDetailApiItem,
  TirParameterGroupUpdateRequest
} from './types.js';

const PARAMETER_GROUPS_PATH = '/dbaas/parameter-group/';
const PARAMETER_GROUP_TEMPLATES_PATH = '/dbaas/parameter-group/templates/';

export interface TirParameterGroupClient {
  createParameterGroup(
    body: TirParameterGroupCreateRequest
  ): Promise<TirParameterGroupApiItem>;
  deleteParameterGroup(id: number): Promise<void>;
  getParameterGroup(id: number): Promise<TirParameterGroupApiItem>;
  getTemplate(id: number): Promise<TirParameterGroupTemplateDetailApiItem>;
  listParameterGroups(): Promise<TirParameterGroupApiItem[]>;
  listTemplates(): Promise<TirParameterGroupTemplateApiItem[]>;
  updateParameterGroup(
    id: number,
    body: TirParameterGroupUpdateRequest
  ): Promise<TirParameterGroupApiItem>;
}

export class TirParameterGroupApiClient implements TirParameterGroupClient {
  constructor(private readonly transport: ApiTransport) {}

  async listParameterGroups(): Promise<TirParameterGroupApiItem[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirParameterGroupApiItem[]>
    >(PARAMETER_GROUPS_PATH);

    return response.data;
  }

  async getParameterGroup(id: number): Promise<TirParameterGroupApiItem> {
    const response = await this.transport.get<
      ApiEnvelope<TirParameterGroupApiItem>
    >(`${PARAMETER_GROUPS_PATH}${id}/`);

    return response.data;
  }

  async createParameterGroup(
    body: TirParameterGroupCreateRequest
  ): Promise<TirParameterGroupApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirParameterGroupApiItem>
    >(PARAMETER_GROUPS_PATH, { body });

    return response.data;
  }

  async updateParameterGroup(
    id: number,
    body: TirParameterGroupUpdateRequest
  ): Promise<TirParameterGroupApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirParameterGroupApiItem>
    >({ body, method: 'PUT', path: `${PARAMETER_GROUPS_PATH}${id}/` });

    return response.data;
  }

  async deleteParameterGroup(id: number): Promise<void> {
    await this.transport.delete(`${PARAMETER_GROUPS_PATH}${id}/`);
  }

  async listTemplates(): Promise<TirParameterGroupTemplateApiItem[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirParameterGroupTemplateApiItem[]>
    >(PARAMETER_GROUP_TEMPLATES_PATH);

    return response.data;
  }

  async getTemplate(
    id: number
  ): Promise<TirParameterGroupTemplateDetailApiItem> {
    const response = await this.transport.get<
      ApiEnvelope<TirParameterGroupTemplateDetailApiItem>
    >(`${PARAMETER_GROUP_TEMPLATES_PATH}${id}/`);

    return response.data;
  }
}
