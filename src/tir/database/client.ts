// API quirks:
// - Resize is a PATCH; the shared transport's method union is GET/POST/PUT/
//   DELETE, so the call is cast here rather than widening shared types.
// - The bundled `update/` route answers `{code,updated,results}` without an
//   envelope when no action is sent; this client always sends one action.
// - `configuration/` may wrap its payload twice; the normaliser unwraps by shape.
import type {
  ApiEnvelope,
  ApiTransport,
  HttpMethod
} from '../../http/index.js';
import { asUpstreamFailure } from '../api.js';
import type {
  TirDatabaseAllowlistEntry,
  TirDatabaseApiAlertAttachment,
  TirDatabaseApiConfiguration,
  TirDatabaseApiConnect,
  TirDatabaseApiEngineVersion,
  TirDatabaseApiEvents,
  TirDatabaseApiExtension,
  TirDatabaseApiItem,
  TirDatabaseApiMetrics,
  TirDatabaseApiNode,
  TirDatabaseApiProvisioning,
  TirDatabaseApiSchedule,
  TirDatabaseApiSnapshot,
  TirDatabaseApiUser
} from './types.js';

const DATABASE_PATH = '/dbaas/';
const VERSIONS_PATH = '/dbaas/versions/';
const EXTENSIONS_PATH = '/dbaas/extensions/';

// A 4xx that wraps a failed upstream call: the read is retryable, a write is
// uncertain. `asUpstreamFailure` keeps 401/403/404 alone.
export const TIR_DATABASE_UPSTREAM_PATTERNS: readonly RegExp[] = [
  /Error occurred at backend!/i
];

export interface TirDatabaseAllowlistResponse {
  ip_allowlist: TirDatabaseAllowlistEntry[];
  public_endpoint?: boolean | null;
}

export interface TirDatabaseExtensionsResponse {
  already_installed: string[];
  extensions: string[];
  failed: Record<string, string>;
  installed: string[];
}

export interface TirDatabaseCreateRequest {
  admin_password: string;
  admin_username: string;
  disk_size?: number;
  engine: string;
  engine_version: string;
  extensions?: string[];
  ip_allowlist: TirDatabaseAllowlistEntry[];
  name: string;
  parameter_group_id?: number;
  pgvector_enabled: boolean;
  sku_item_price_id: number;
  vpc_id?: number;
}

// The bundled update route takes its own `action`; these are request payloads,
// not CLI result envelopes.
const UPDATE_ACTION_EXTENSIONS = 'extensions';
const UPDATE_ACTION_VPC = 'vpc';

export interface TirDatabaseVpcRequest {
  subnet_id?: number;
  vpc_action: 'attach' | 'detach';
  vpc_id: number;
}

export interface TirDatabaseScheduleRequest {
  cron_expression?: string;
  frequency?: 'custom_cron';
  retention_count?: number;
}

export interface TirDatabaseClient {
  addExtensions(
    id: number,
    names: string[]
  ): Promise<TirDatabaseExtensionsResponse>;
  addReplica(id: number): Promise<TirDatabaseApiItem>;
  attachAlert(
    id: number,
    alertId: number
  ): Promise<TirDatabaseApiAlertAttachment>;
  attachParameterGroup(id: number, parameterGroupId: number): Promise<void>;
  attachVpc(id: number, request: TirDatabaseVpcRequest): Promise<unknown>;
  connectDatabase(id: number): Promise<TirDatabaseApiConnect>;
  createDatabase(body: TirDatabaseCreateRequest): Promise<TirDatabaseApiItem>;
  createSnapshot(id: number, name: string): Promise<TirDatabaseApiSnapshot>;
  deleteDatabase(id: number): Promise<void>;
  deleteSchedule(id: number): Promise<void>;
  deleteSnapshot(id: number, snapshotId: number): Promise<void>;
  detachAlert(id: number, attachmentId: number): Promise<void>;
  detachParameterGroup(id: number): Promise<void>;
  detachVpc(id: number, vpcId: number): Promise<unknown>;
  getAllowlist(id: number): Promise<TirDatabaseAllowlistResponse>;
  getConfiguration(id: number): Promise<TirDatabaseApiConfiguration>;
  getDatabase(id: number): Promise<TirDatabaseApiItem>;
  getMetrics(
    id: number,
    range: string,
    node: string | undefined
  ): Promise<TirDatabaseApiMetrics>;
  getProvisioning(id: number): Promise<TirDatabaseApiProvisioning>;
  getSchedule(id: number): Promise<TirDatabaseApiSchedule>;
  listAlerts(id: number): Promise<TirDatabaseApiAlertAttachment[]>;
  listDatabases(): Promise<TirDatabaseApiItem[]>;
  listEngineVersions(engine: string): Promise<TirDatabaseApiEngineVersion[]>;
  listEvents(
    id: number,
    query: { category?: string; page: number; perPage: number }
  ): Promise<TirDatabaseApiEvents>;
  listExtensions(engine: string): Promise<{
    engine: string;
    extensions: TirDatabaseApiExtension[];
  }>;
  listNodes(id: number): Promise<TirDatabaseApiNode[]>;
  listSnapshots(id: number): Promise<TirDatabaseApiSnapshot[]>;
  listUsers(id: number): Promise<TirDatabaseApiUser[]>;
  relaunch(id: number): Promise<void>;
  removeReplica(id: number, name: string): Promise<TirDatabaseApiItem>;
  resetPassword(id: number, username: string, password: string): Promise<void>;
  resizeDatabase(id: number, diskSize: number): Promise<TirDatabaseApiItem>;
  restartDatabase(id: number): Promise<void>;
  restoreSnapshot(
    id: number,
    snapshotId: number,
    name: string
  ): Promise<TirDatabaseApiItem>;
  startDatabase(id: number): Promise<void>;
  stopDatabase(id: number): Promise<void>;
  updateAllowlist(
    id: number,
    entries: TirDatabaseAllowlistEntry[]
  ): Promise<TirDatabaseAllowlistEntry[]>;
  updateSchedule(
    id: number,
    request: TirDatabaseScheduleRequest
  ): Promise<TirDatabaseApiSchedule>;
}

export class TirDatabaseApiClient implements TirDatabaseClient {
  constructor(private readonly transport: ApiTransport) {}

  async listDatabases(): Promise<TirDatabaseApiItem[]> {
    return this.run('GET', async () => {
      const response =
        await this.transport.get<ApiEnvelope<TirDatabaseApiItem[]>>(
          DATABASE_PATH
        );
      return response.data;
    });
  }

  async getDatabase(id: number): Promise<TirDatabaseApiItem> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiItem>
      >(`${DATABASE_PATH}${id}/`);
      return response.data;
    });
  }

  async createDatabase(
    body: TirDatabaseCreateRequest
  ): Promise<TirDatabaseApiItem> {
    return this.run('POST', async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirDatabaseApiItem>
      >(DATABASE_PATH, { body });
      return response.data;
    });
  }

  async resizeDatabase(
    id: number,
    diskSize: number
  ): Promise<TirDatabaseApiItem> {
    return this.run('PATCH' as unknown as HttpMethod, async () => {
      const response = await this.transport.request<
        ApiEnvelope<TirDatabaseApiItem>
      >({
        body: { disk_size: diskSize },
        method: 'PATCH' as never,
        path: `${DATABASE_PATH}${id}/`
      });
      return response.data;
    });
  }

  async deleteDatabase(id: number): Promise<void> {
    await this.run('DELETE', () =>
      this.transport.delete(`${DATABASE_PATH}${id}/`)
    );
  }

  async startDatabase(id: number): Promise<void> {
    await this.run('POST', () =>
      this.transport.post(`${DATABASE_PATH}${id}/start/`, { body: {} })
    );
  }

  async stopDatabase(id: number): Promise<void> {
    await this.run('POST', () =>
      this.transport.post(`${DATABASE_PATH}${id}/stop/`, { body: {} })
    );
  }

  async restartDatabase(id: number): Promise<void> {
    await this.run('POST', () =>
      this.transport.post(`${DATABASE_PATH}${id}/restart/`, { body: {} })
    );
  }

  async relaunch(id: number): Promise<void> {
    // The reply carries only a status; the caller re-reads the row.
    await this.run('POST', () =>
      this.transport.post(`${DATABASE_PATH}${id}/provisioning/`, { body: {} })
    );
  }

  async getProvisioning(id: number): Promise<TirDatabaseApiProvisioning> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiProvisioning>
      >(`${DATABASE_PATH}${id}/provisioning/`);
      return response.data;
    });
  }

  async getConfiguration(id: number): Promise<TirDatabaseApiConfiguration> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiConfiguration>
      >(`${DATABASE_PATH}${id}/configuration/`);
      return response.data;
    });
  }

  async connectDatabase(id: number): Promise<TirDatabaseApiConnect> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiConnect>
      >(`${DATABASE_PATH}${id}/connect/`);
      return response.data;
    });
  }

  async addReplica(id: number): Promise<TirDatabaseApiItem> {
    return this.run('POST', async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirDatabaseApiItem>
      >(`${DATABASE_PATH}${id}/replica/`, { body: {} });
      return response.data;
    });
  }

  async removeReplica(id: number, name: string): Promise<TirDatabaseApiItem> {
    return this.run('DELETE', async () => {
      const response = await this.transport.delete<
        ApiEnvelope<TirDatabaseApiItem>
      >(`${DATABASE_PATH}${id}/replica/`, {
        query: { instance_name: name }
      });
      return response.data;
    });
  }

  async getAllowlist(id: number): Promise<TirDatabaseAllowlistResponse> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseAllowlistResponse>
      >(`${DATABASE_PATH}${id}/allowlist/`);
      return response.data;
    });
  }

  async updateAllowlist(
    id: number,
    entries: TirDatabaseAllowlistEntry[]
  ): Promise<TirDatabaseAllowlistEntry[]> {
    return this.run('PUT', async () => {
      const response = await this.transport.request<
        ApiEnvelope<{ ip_allowlist: TirDatabaseAllowlistEntry[] }>
      >({
        body: { ip_allowlist: entries },
        method: 'PUT',
        path: `${DATABASE_PATH}${id}/allowlist/`
      });
      return response.data.ip_allowlist;
    });
  }

  async attachParameterGroup(
    id: number,
    parameterGroupId: number
  ): Promise<void> {
    await this.run('PUT', () =>
      this.transport.request({
        body: {},
        method: 'PUT',
        path: `${DATABASE_PATH}${id}/parameter-group/${parameterGroupId}/attach/`
      })
    );
  }

  async detachParameterGroup(id: number): Promise<void> {
    await this.run('PUT', () =>
      this.transport.request({
        body: {},
        method: 'PUT',
        path: `${DATABASE_PATH}${id}/parameter-group/detach/`
      })
    );
  }

  async addExtensions(
    id: number,
    names: string[]
  ): Promise<TirDatabaseExtensionsResponse> {
    return this.run('POST', async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirDatabaseExtensionsResponse>
      >(`${DATABASE_PATH}${id}/update/`, {
        body: { action: UPDATE_ACTION_EXTENSIONS, extensions: names }
      });
      return response.data;
    });
  }

  async attachVpc(
    id: number,
    request: TirDatabaseVpcRequest
  ): Promise<unknown> {
    return this.run('POST', async () => {
      const response = await this.transport.post<ApiEnvelope<unknown>>(
        `${DATABASE_PATH}${id}/update/`,
        { body: { action: UPDATE_ACTION_VPC, ...request } }
      );
      return response.data;
    });
  }

  async detachVpc(id: number, vpcId: number): Promise<unknown> {
    return this.attachVpc(id, {
      vpc_action: 'detach',
      vpc_id: vpcId
    });
  }

  async listSnapshots(id: number): Promise<TirDatabaseApiSnapshot[]> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiSnapshot[]>
      >(`${DATABASE_PATH}${id}/snapshots/`);
      return response.data;
    });
  }

  async createSnapshot(
    id: number,
    name: string
  ): Promise<TirDatabaseApiSnapshot> {
    return this.run('POST', async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirDatabaseApiSnapshot>
      >(`${DATABASE_PATH}${id}/snapshots/`, { body: { name } });
      return response.data;
    });
  }

  async deleteSnapshot(id: number, snapshotId: number): Promise<void> {
    await this.run('DELETE', () =>
      this.transport.delete(`${DATABASE_PATH}${id}/snapshots/${snapshotId}/`)
    );
  }

  async restoreSnapshot(
    id: number,
    snapshotId: number,
    name: string
  ): Promise<TirDatabaseApiItem> {
    return this.run('POST', async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirDatabaseApiItem>
      >(`${DATABASE_PATH}${id}/snapshots/${snapshotId}/restore/`, {
        body: { name }
      });
      return response.data;
    });
  }

  async getSchedule(id: number): Promise<TirDatabaseApiSchedule> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiSchedule>
      >(`${DATABASE_PATH}${id}/snapshots/schedule/`);
      return response.data;
    });
  }

  async updateSchedule(
    id: number,
    request: TirDatabaseScheduleRequest
  ): Promise<TirDatabaseApiSchedule> {
    return this.run('POST', async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirDatabaseApiSchedule>
      >(`${DATABASE_PATH}${id}/snapshots/schedule/`, { body: request });
      return response.data;
    });
  }

  async deleteSchedule(id: number): Promise<void> {
    await this.run('DELETE', () =>
      this.transport.delete(`${DATABASE_PATH}${id}/snapshots/schedule/`)
    );
  }

  async listUsers(id: number): Promise<TirDatabaseApiUser[]> {
    const data = await this.run('GET', async () => {
      const response = await this.transport.get<ApiEnvelope<unknown>>(
        `${DATABASE_PATH}${id}/users/`
      );
      return response.data;
    });
    return usersFrom(data);
  }

  async resetPassword(
    id: number,
    username: string,
    password: string
  ): Promise<void> {
    await this.run('POST', () =>
      this.transport.post(
        `${DATABASE_PATH}${id}/users/${encodeURIComponent(username)}/reset-password/`,
        { body: { password } }
      )
    );
  }

  async listNodes(id: number): Promise<TirDatabaseApiNode[]> {
    const data = await this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<
          | TirDatabaseApiNode[]
          | { data?: TirDatabaseApiNode[]; instances?: TirDatabaseApiNode[] }
        >
      >(`${DATABASE_PATH}${id}/instances/`);
      return response.data;
    });
    if (Array.isArray(data)) {
      return data;
    }
    return data.instances ?? data.data ?? [];
  }

  async getMetrics(
    id: number,
    range: string,
    node: string | undefined
  ): Promise<TirDatabaseApiMetrics> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiMetrics>
      >(`${DATABASE_PATH}${id}/metrics/`, {
        query: { node, range }
      });
      return response.data;
    });
  }

  async listEvents(
    id: number,
    query: { category?: string; page: number; perPage: number }
  ): Promise<TirDatabaseApiEvents> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiEvents>
      >(`${DATABASE_PATH}${id}/events/`, {
        query: {
          category: query.category,
          page: String(query.page),
          per_page: String(query.perPage)
        }
      });
      return response.data;
    });
  }

  async listAlerts(id: number): Promise<TirDatabaseApiAlertAttachment[]> {
    const data = await this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<
          | TirDatabaseApiAlertAttachment[]
          | { data?: TirDatabaseApiAlertAttachment[] }
        >
      >(`${DATABASE_PATH}${id}/alerts/`);
      return response.data;
    });
    return Array.isArray(data) ? data : (data.data ?? []);
  }

  async attachAlert(
    id: number,
    alertId: number
  ): Promise<TirDatabaseApiAlertAttachment> {
    return this.run('POST', async () => {
      const response = await this.transport.post<
        ApiEnvelope<TirDatabaseApiAlertAttachment>
      >(`${DATABASE_PATH}${id}/alerts/`, { body: { alert_id: alertId } });
      return response.data;
    });
  }

  async detachAlert(id: number, attachmentId: number): Promise<void> {
    await this.run('DELETE', () =>
      this.transport.delete(`${DATABASE_PATH}${id}/alerts/${attachmentId}/`)
    );
  }

  async listEngineVersions(
    engine: string
  ): Promise<TirDatabaseApiEngineVersion[]> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<TirDatabaseApiEngineVersion[]>
      >(VERSIONS_PATH, { query: { engine } });
      return response.data;
    });
  }

  async listExtensions(engine: string): Promise<{
    engine: string;
    extensions: TirDatabaseApiExtension[];
  }> {
    return this.run('GET', async () => {
      const response = await this.transport.get<
        ApiEnvelope<{
          engine: string;
          extensions: TirDatabaseApiExtension[];
        }>
      >(EXTENSIONS_PATH, { query: { engine } });
      return response.data;
    });
  }

  // Every call goes through this, so an upstream 4xx is retryable on a read
  // and uncertain on a write, as the shared rule requires.
  private async run<T>(method: HttpMethod, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error: unknown) {
      throw asUpstreamFailure(error, method, TIR_DATABASE_UPSTREAM_PATTERNS);
    }
  }
}

type UsersPayload = TirDatabaseApiUser[] | { users?: TirDatabaseApiUser[] };

// The users reply is passed through from the database service still wrapped
// in its own envelope ({ code, data: { users } }), as the console's
// unwrapProxied handles. Accept that, a bare { users } or a bare list.
function usersFrom(data: unknown): TirDatabaseApiUser[] {
  let payload = data as UsersPayload | { data?: unknown } | null | undefined;
  if (
    payload !== null &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    'data' in payload &&
    !('users' in payload)
  ) {
    payload = payload.data as UsersPayload | null | undefined;
  }
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload !== null && typeof payload === 'object' && 'users' in payload) {
    return Array.isArray(payload.users) ? payload.users : [];
  }
  return [];
}
