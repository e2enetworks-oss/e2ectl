// API quirks:
// - The list can still carry a Deleted firewall; the console hides it, and
//   so does the service.
// - published-ports and admin-access take the whole list: a PUT replaces it.
// - The admin password POST answers once: the API deletes its only copy as
//   it answers, and every later call is a 409.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirFirewallApiCredential,
  TirFirewallApiItem,
  TirFirewallApiPort,
  TirFirewallApiPorts
} from './types.js';

const FIREWALL_PATH = '/firewall/';

export interface TirFirewallCreateBody {
  admin_allowed_sources?: string[];
  name: string;
  reserved_ip_id: number;
  sku_item_price_id: number;
  vpc_id: number;
}

export type TirFirewallAction = 'rebuild' | 'start' | 'stop';

export interface TirFirewallClient {
  createFirewall(body: TirFirewallCreateBody): Promise<TirFirewallApiItem>;
  deleteFirewall(id: number): Promise<void>;
  getFirewall(id: number): Promise<TirFirewallApiItem>;
  listFirewalls(): Promise<TirFirewallApiItem[]>;
  listPublishedPorts(id: number): Promise<TirFirewallApiPorts | null>;
  runAction(id: number, action: TirFirewallAction): Promise<TirFirewallApiItem>;
  setAdminSources(id: number, sources: string[]): Promise<TirFirewallApiItem>;
  setPublishedPorts(
    id: number,
    ports: TirFirewallApiPort[]
  ): Promise<TirFirewallApiPorts | null>;
  showAdminPassword(id: number): Promise<TirFirewallApiCredential>;
}

function firewallPath(id: number, suffix = ''): string {
  return `${FIREWALL_PATH}${id}/${suffix}`;
}

export class TirFirewallApiClient implements TirFirewallClient {
  constructor(private readonly transport: ApiTransport) {}

  async createFirewall(
    body: TirFirewallCreateBody
  ): Promise<TirFirewallApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirFirewallApiItem>>(
      FIREWALL_PATH,
      { body: { ...body } }
    );
    return response.data;
  }

  async deleteFirewall(id: number): Promise<void> {
    await this.transport.delete(firewallPath(id));
  }

  async getFirewall(id: number): Promise<TirFirewallApiItem> {
    const response = await this.transport.get<ApiEnvelope<TirFirewallApiItem>>(
      firewallPath(id)
    );
    return response.data;
  }

  async listFirewalls(): Promise<TirFirewallApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirFirewallApiItem[]>>(
        FIREWALL_PATH
      );
    return response.data;
  }

  async listPublishedPorts(id: number): Promise<TirFirewallApiPorts | null> {
    const response = await this.transport.get<
      ApiEnvelope<TirFirewallApiPorts | null>
    >(firewallPath(id, 'published-ports/'));
    return response.data;
  }

  async runAction(
    id: number,
    action: TirFirewallAction
  ): Promise<TirFirewallApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirFirewallApiItem>
    >({ body: { action }, method: 'PUT', path: firewallPath(id, 'actions/') });
    return response.data;
  }

  async setAdminSources(
    id: number,
    sources: string[]
  ): Promise<TirFirewallApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirFirewallApiItem>
    >({
      body: { allowed_sources: sources },
      method: 'PUT',
      path: firewallPath(id, 'admin-access/')
    });
    return response.data;
  }

  async setPublishedPorts(
    id: number,
    ports: TirFirewallApiPort[]
  ): Promise<TirFirewallApiPorts | null> {
    const response = await this.transport.request<
      ApiEnvelope<TirFirewallApiPorts | null>
    >({
      body: { ports },
      method: 'PUT',
      path: firewallPath(id, 'published-ports/')
    });
    return response.data;
  }

  async showAdminPassword(id: number): Promise<TirFirewallApiCredential> {
    const response = await this.transport.post<
      ApiEnvelope<TirFirewallApiCredential>
    >(firewallPath(id, 'admin-access/password/'), { body: {} });
    return response.data;
  }
}
