// API quirks: none known yet. List each one here as you find it.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirFirewallItem } from './types.js';

const FIREWALL_PATH = '/firewall/';

export interface TirFirewallClient {
  listItems(): Promise<TirFirewallItem[]>;
}

export class TirFirewallApiClient implements TirFirewallClient {
  constructor(private readonly transport: ApiTransport) {}

  async listItems(): Promise<TirFirewallItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirFirewallItem[]>>(FIREWALL_PATH);

    return response.data;
  }
}
