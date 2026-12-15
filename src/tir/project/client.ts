// API quirks:
// - The list is per account (active_iam); projects are not tied to a
//   location, so the list needs no project or location.
// - Create, get, update and delete are per account too. Create also takes
//   the location to set the project up in first; the other locations follow.
// - Update is a full PUT: project_name is required, and a missing
//   description keeps the current one.
// - Member calls are project-scoped, so they carry the TIR account, project
//   and location.
// - The account's user list, sent with project_id, leaves out the users
//   already in that project.
// - An invitation is account-level: it names the project, role and policies
//   the person gets once they accept.
// - An unknown project is refused like a project the caller cannot use.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirAccountUserApiItem,
  TirProjectApiDetail,
  TirProjectApiItem,
  TirProjectInviteRequest,
  TirProjectMemberAddRequest,
  TirProjectMemberApiDetail,
  TirProjectMemberApiItem,
  TirProjectMemberWriteRequest,
  TirProjectPolicyApiItem,
  TirProjectWriteRequest
} from './types.js';

const PROJECTS_PATH = '/projects/';

export interface TirProjectClient {
  addMember(
    projectId: string,
    body: TirProjectMemberAddRequest
  ): Promise<TirProjectMemberApiItem>;
  createProject(
    accountId: string,
    location: string | undefined,
    body: TirProjectWriteRequest
  ): Promise<TirProjectApiDetail>;
  deleteProject(accountId: string, projectId: number): Promise<void>;
  getMember(
    projectId: string,
    memberId: number
  ): Promise<TirProjectMemberApiDetail>;
  getProject(
    accountId: string,
    projectId: number
  ): Promise<TirProjectApiDetail>;
  inviteUser(body: TirProjectInviteRequest): Promise<void>;
  listAccountUsers(): Promise<TirAccountUserApiItem[]>;
  listMembers(projectId: string): Promise<TirProjectMemberApiItem[]>;
  listPolicies(): Promise<TirProjectPolicyApiItem[]>;
  listProjects(accountId: string): Promise<TirProjectApiItem[]>;
  removeMember(projectId: string, memberId: number): Promise<void>;
  updateMember(
    projectId: string,
    memberId: number,
    body: TirProjectMemberWriteRequest
  ): Promise<TirProjectMemberApiItem>;
  updateProject(
    accountId: string,
    projectId: number,
    body: TirProjectWriteRequest
  ): Promise<TirProjectApiDetail>;
}

export class TirProjectApiClient implements TirProjectClient {
  constructor(private readonly transport: ApiTransport) {}

  async addMember(
    projectId: string,
    body: TirProjectMemberAddRequest
  ): Promise<TirProjectMemberApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirProjectMemberApiItem>
    >(`${PROJECTS_PATH}${projectId}/members/`, { body });

    return response.data;
  }

  async createProject(
    accountId: string,
    location: string | undefined,
    body: TirProjectWriteRequest
  ): Promise<TirProjectApiDetail> {
    const response = await this.transport.post<
      ApiEnvelope<TirProjectApiDetail>
    >(PROJECTS_PATH, {
      body,
      includeProjectContext: false,
      query: { active_iam: accountId, location }
    });

    return response.data;
  }

  async deleteProject(accountId: string, projectId: number): Promise<void> {
    await this.transport.delete(`${PROJECTS_PATH}${projectId}/`, {
      includeProjectContext: false,
      query: { active_iam: accountId }
    });
  }

  async getMember(
    projectId: string,
    memberId: number
  ): Promise<TirProjectMemberApiDetail> {
    const response = await this.transport.get<
      ApiEnvelope<TirProjectMemberApiDetail>
    >(`${PROJECTS_PATH}${projectId}/members/${memberId}/`, {
      query: { policies: 'true' }
    });

    return response.data;
  }

  async getProject(
    accountId: string,
    projectId: number
  ): Promise<TirProjectApiDetail> {
    const response = await this.transport.get<ApiEnvelope<TirProjectApiDetail>>(
      `${PROJECTS_PATH}${projectId}/`,
      {
        includeProjectContext: false,
        query: { active_iam: accountId }
      }
    );

    return response.data;
  }

  async inviteUser(body: TirProjectInviteRequest): Promise<void> {
    await this.transport.post('/users/invites/create/', { body });
  }

  async listAccountUsers(): Promise<TirAccountUserApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirAccountUserApiItem[]>>(
        '/users/iams/'
      );

    return response.data;
  }

  async listMembers(projectId: string): Promise<TirProjectMemberApiItem[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirProjectMemberApiItem[]>
    >(`${PROJECTS_PATH}${projectId}/members/`);

    return response.data;
  }

  async listPolicies(): Promise<TirProjectPolicyApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirProjectPolicyApiItem[]>>(
        '/users/policies/'
      );

    return response.data;
  }

  async listProjects(accountId: string): Promise<TirProjectApiItem[]> {
    const response = await this.transport.get<ApiEnvelope<TirProjectApiItem[]>>(
      PROJECTS_PATH,
      { includeProjectContext: false, query: { active_iam: accountId } }
    );

    return response.data;
  }

  async removeMember(projectId: string, memberId: number): Promise<void> {
    await this.transport.delete(
      `${PROJECTS_PATH}${projectId}/members/${memberId}/`
    );
  }

  async updateMember(
    projectId: string,
    memberId: number,
    body: TirProjectMemberWriteRequest
  ): Promise<TirProjectMemberApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirProjectMemberApiItem>
    >({
      body,
      method: 'PUT',
      path: `${PROJECTS_PATH}${projectId}/members/${memberId}/`
    });

    return response.data;
  }

  async updateProject(
    accountId: string,
    projectId: number,
    body: TirProjectWriteRequest
  ): Promise<TirProjectApiDetail> {
    const response = await this.transport.request<
      ApiEnvelope<TirProjectApiDetail>
    >({
      body,
      includeProjectContext: false,
      method: 'PUT',
      path: `${PROJECTS_PATH}${projectId}/`,
      query: { active_iam: accountId }
    });

    return response.data;
  }
}
