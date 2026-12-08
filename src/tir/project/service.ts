import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import type { TirProjectClient } from './client.js';
import type {
  TirProjectApiItem,
  TirProjectContextOptions,
  TirProjectItem,
  TirProjectListCommandResult,
  TirProjectMemberApiItem,
  TirProjectMemberItem,
  TirProjectMemberListCommandResult
} from './types.js';

export interface TirProjectServiceDependencies {
  createTirProjectClient(credentials: ResolvedTirCredentials): TirProjectClient;
  store: CredentialResolutionStore;
}

export class TirProjectService {
  constructor(private readonly dependencies: TirProjectServiceDependencies) {}

  async list(
    options: TirProjectContextOptions
  ): Promise<TirProjectListCommandResult> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'account'
    );
    const accountId = credentials.account_id ?? '';
    const client = this.dependencies.createTirProjectClient(credentials);

    return {
      account_id: Number(accountId),
      action: 'list',
      items: (await client.listProjects(accountId)).map(toTirProjectItem)
    };
  }

  async listMembers(
    options: TirProjectContextOptions
  ): Promise<TirProjectMemberListCommandResult> {
    const { client, projectId } = await this.memberRequest(options);
    const members = await client.listMembers(String(projectId));

    return {
      action: 'member-list',
      items: members
        .map(toTirProjectMemberItem)
        .sort((left, right) => left.id - right.id),
      project_id: projectId
    };
  }

  private async memberRequest(options: TirProjectContextOptions): Promise<{
    client: TirProjectClient;
    projectId: number;
  }> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );

    return {
      client: this.dependencies.createTirProjectClient(credentials),
      projectId: Number(credentials.project_id ?? '')
    };
  }
}

function toTirProjectItem(project: TirProjectApiItem): TirProjectItem {
  return {
    created_at: project.created_at ?? '',
    id: project.project_id,
    name: project.project_name
  };
}

function toTirProjectMemberItem(
  member: TirProjectMemberApiItem
): TirProjectMemberItem {
  const person = member.team_member?.iam_user?.added_user;

  return {
    email: person?.email ?? '',
    id: member.id,
    name: person?.name ?? '',
    role: member.role ?? ''
  };
}
