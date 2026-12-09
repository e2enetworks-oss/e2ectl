// API quirks: none known yet. List each one here as you find it.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirAutoscaleGroupItem } from './types.js';

const AUTOSCALE_GROUP_PATH = '/autoscale-group/';

export interface TirAutoscaleGroupClient {
  listItems(): Promise<TirAutoscaleGroupItem[]>;
}

export class TirAutoscaleGroupApiClient implements TirAutoscaleGroupClient {
  constructor(private readonly transport: ApiTransport) {}

  async listItems(): Promise<TirAutoscaleGroupItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirAutoscaleGroupItem[]>>(
        AUTOSCALE_GROUP_PATH
      );

    return response.data;
  }
}
