// API quirks:
// - The list is per account (active_iam); projects are not tied to a
//   location, so the list needs no project or location.
// - Member calls are project-scoped, so they carry the TIR account, project
//   and location.
// - An unknown project is refused like a project the caller cannot use.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirProjectApiItem, TirProjectMemberApiItem } from './types.js';

const PROJECTS_PATH = '/projects/';

export interface TirProjectClient {
  listMembers(projectId: string): Promise<TirProjectMemberApiItem[]>;
  listProjects(accountId: string): Promise<TirProjectApiItem[]>;
}

export class TirProjectApiClient implements TirProjectClient {
  constructor(private readonly transport: ApiTransport) {}

  async listMembers(projectId: string): Promise<TirProjectMemberApiItem[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirProjectMemberApiItem[]>
    >(`/projects/${projectId}/members/`);

    return response.data;
  }

  async listProjects(accountId: string): Promise<TirProjectApiItem[]> {
    const response = await this.transport.get<ApiEnvelope<TirProjectApiItem[]>>(
      PROJECTS_PATH,
      { includeProjectContext: false, query: { active_iam: accountId } }
    );

    return response.data;
  }
}
