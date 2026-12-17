// API quirks:
// - A project has one login server per location. Users and groups belong to
//   it, so every cluster there shares them; only access is per cluster.
// - A 200 reply can list ids it left out in errors or group_errors.
// - Deleting users and taking access from groups send the ids in the body.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirLoginApiCreatedGroup,
  TirLoginApiCreatedUser,
  TirLoginApiErrors,
  TirLoginApiGroup,
  TirLoginApiServer,
  TirLoginApiUser
} from './login-types.js';

const LOGIN_PATH = '/persistent_login/';

export interface TirLoginClient {
  attachGroups(
    serverId: number,
    clusterId: number,
    groupIds: number[]
  ): Promise<void>;
  createGroup(
    serverId: number,
    body: { identity_ids: number[]; name: string }
  ): Promise<TirLoginApiCreatedGroup>;
  createUser(
    serverId: number,
    body: {
      allow_ssh: boolean;
      identity_group_ids: number[];
      login_name: string;
      ssh_keys: number[];
    }
  ): Promise<TirLoginApiCreatedUser>;
  deleteGroup(serverId: number, groupId: number): Promise<void>;
  deleteUser(serverId: number, userId: number): Promise<void>;
  detachGroups(
    serverId: number,
    clusterId: number,
    groupIds: number[]
  ): Promise<void>;
  disable(clusterId: number): Promise<void>;
  enable(
    clusterId: number,
    storage: { pfs_id: number } | { sfs_id: number }
  ): Promise<void>;
  listGroups(serverId: number): Promise<TirLoginApiGroup[]>;
  listGroupUsers(serverId: number, groupId: number): Promise<TirLoginApiUser[]>;
  listServers(): Promise<TirLoginApiServer[]>;
  listUsers(serverId: number): Promise<TirLoginApiUser[]>;
  updateMembers(
    serverId: number,
    groupId: number,
    body: { members_to_add: number[]; members_to_remove: number[] }
  ): Promise<TirLoginApiErrors>;
  updateUserKeys(
    serverId: number,
    userId: number,
    body: { keys_to_add: number[]; keys_to_remove: number[] }
  ): Promise<TirLoginApiErrors>;
}

export class TirLoginApiClient implements TirLoginClient {
  constructor(private readonly transport: ApiTransport) {}

  async attachGroups(
    serverId: number,
    clusterId: number,
    groupIds: number[]
  ): Promise<void> {
    await this.send('POST', accessPath(serverId, clusterId), {
      group_ids: groupIds
    });
  }

  async createGroup(
    serverId: number,
    body: { identity_ids: number[]; name: string }
  ): Promise<TirLoginApiCreatedGroup> {
    return await this.send('POST', `${LOGIN_PATH}${serverId}/groups/`, body);
  }

  async createUser(
    serverId: number,
    body: {
      allow_ssh: boolean;
      identity_group_ids: number[];
      login_name: string;
      ssh_keys: number[];
    }
  ): Promise<TirLoginApiCreatedUser> {
    return await this.send('POST', `${LOGIN_PATH}${serverId}/identity/`, body);
  }

  async deleteGroup(serverId: number, groupId: number): Promise<void> {
    await this.send('DELETE', `${LOGIN_PATH}${serverId}/groups/${groupId}/`);
  }

  async deleteUser(serverId: number, userId: number): Promise<void> {
    await this.send('DELETE', `${LOGIN_PATH}${serverId}/identity/`, {
      identity_ids: [userId]
    });
  }

  async detachGroups(
    serverId: number,
    clusterId: number,
    groupIds: number[]
  ): Promise<void> {
    await this.send('DELETE', accessPath(serverId, clusterId), {
      group_ids: groupIds
    });
  }

  async disable(clusterId: number): Promise<void> {
    await this.send('DELETE', `${LOGIN_PATH}cluster/${clusterId}/`);
  }

  async enable(
    clusterId: number,
    storage: { pfs_id: number } | { sfs_id: number }
  ): Promise<void> {
    await this.send('POST', `${LOGIN_PATH}cluster/${clusterId}/`, storage);
  }

  async listGroups(serverId: number): Promise<TirLoginApiGroup[]> {
    return await this.list(`${LOGIN_PATH}${serverId}/groups/`);
  }

  async listGroupUsers(
    serverId: number,
    groupId: number
  ): Promise<TirLoginApiUser[]> {
    return await this.list(
      `${LOGIN_PATH}${serverId}/groups/${groupId}/members/`
    );
  }

  async listServers(): Promise<TirLoginApiServer[]> {
    return await this.list(LOGIN_PATH);
  }

  async listUsers(serverId: number): Promise<TirLoginApiUser[]> {
    return await this.list(`${LOGIN_PATH}${serverId}/identity/`);
  }

  async updateMembers(
    serverId: number,
    groupId: number,
    body: { members_to_add: number[]; members_to_remove: number[] }
  ): Promise<TirLoginApiErrors> {
    return await this.send(
      'PUT',
      `${LOGIN_PATH}${serverId}/groups/${groupId}/members/`,
      body
    );
  }

  async updateUserKeys(
    serverId: number,
    userId: number,
    body: { keys_to_add: number[]; keys_to_remove: number[] }
  ): Promise<TirLoginApiErrors> {
    return await this.send(
      'PUT',
      `${LOGIN_PATH}${serverId}/identity/${userId}/`,
      body
    );
  }

  private async list<T>(path: string): Promise<T[]> {
    return (await this.transport.get<ApiEnvelope<T[]>>(path)).data;
  }

  private async send<T>(
    method: 'DELETE' | 'POST' | 'PUT',
    path: string,
    body?: object
  ): Promise<T> {
    const response = await this.transport.request<ApiEnvelope<T>>({
      method,
      path,
      ...(body === undefined ? {} : { body })
    });
    return response.data;
  }
}

function accessPath(serverId: number, clusterId: number): string {
  return `${LOGIN_PATH}${serverId}/cluster/${clusterId}/access/groups/`;
}
