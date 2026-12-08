// API quirks:
// - not_app_name=vm gives the container images (pre-built and base OS),
//   app_name=vm the VM images. The API ignores a category.
// - is_advanced_search=true is needed for app_name and not_app_name to apply.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirImageApiItem, TirImageQuery } from './types.js';

const IMAGES_PATH = '/gpu_service/image/';

export interface TirImageClient {
  listImages(query: TirImageQuery): Promise<TirImageApiItem[]>;
}

export class TirImageApiClient implements TirImageClient {
  constructor(private readonly transport: ApiTransport) {}

  async listImages(query: TirImageQuery): Promise<TirImageApiItem[]> {
    const response = await this.transport.get<ApiEnvelope<TirImageApiItem[]>>(
      IMAGES_PATH,
      {
        query: {
          app_name: query.appName,
          is_advanced_search: 'true',
          not_app_name: query.notAppName
        }
      }
    );

    return response.data;
  }
}
