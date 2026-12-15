// API quirks:
// - Keys belong to the signed-in user, not to a project or location, so no
//   call sends the project context.
// - Create answers 200 with no id; the service lists again to find it.
// - get takes resource_type; anything but all, the per-kind values or
//   training_cluster is a server error, so it always sends all.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirSshKeyApiDetail,
  TirSshKeyApiItem,
  TirSshKeyCreateRequest
} from './types.js';

const SSH_KEYS_PATH = '/ssh_keys/';

export interface TirSshKeyClient {
  createSshKey(body: TirSshKeyCreateRequest): Promise<void>;
  deleteSshKey(id: number): Promise<void>;
  getSshKey(id: number): Promise<TirSshKeyApiDetail>;
  listSshKeys(): Promise<TirSshKeyApiItem[]>;
}

export class TirSshKeyApiClient implements TirSshKeyClient {
  constructor(private readonly transport: ApiTransport) {}

  async createSshKey(body: TirSshKeyCreateRequest): Promise<void> {
    await this.transport.post(SSH_KEYS_PATH, {
      body,
      includeProjectContext: false
    });
  }

  async deleteSshKey(id: number): Promise<void> {
    await this.transport.delete(`${SSH_KEYS_PATH}${id}/`, {
      includeProjectContext: false
    });
  }

  async getSshKey(id: number): Promise<TirSshKeyApiDetail> {
    const response = await this.transport.get<ApiEnvelope<TirSshKeyApiDetail>>(
      `${SSH_KEYS_PATH}${id}/`,
      {
        includeProjectContext: false,
        query: { resource_type: 'all' }
      }
    );

    return response.data;
  }

  async listSshKeys(): Promise<TirSshKeyApiItem[]> {
    const response = await this.transport.get<ApiEnvelope<TirSshKeyApiItem[]>>(
      SSH_KEYS_PATH,
      { includeProjectContext: false }
    );

    return response.data;
  }
}
