// API quirks:
// - service picks the product: notebook (containers), vm or
//   kubernetes. kind=storage lists storage prices instead of machines.
// - The reply is grouped by series, with yes/no flags mixed in; see
//   TirPlanApiGroups.
// - The API accepts any location here, so the CLI checks it itself.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirPlanApiGroups, TirPlanQuery } from './types.js';

const PLANS_PATH = '/gpu_service/sku/';

export interface TirPlanClient {
  listPlans(query: TirPlanQuery): Promise<TirPlanApiGroups>;
}

export class TirPlanApiClient implements TirPlanClient {
  constructor(private readonly transport: ApiTransport) {}

  async listPlans(query: TirPlanQuery): Promise<TirPlanApiGroups> {
    const response = await this.transport.get<ApiEnvelope<TirPlanApiGroups>>(
      PLANS_PATH,
      {
        query: {
          framework: query.framework,
          image_version_id:
            query.imageVersionId === undefined
              ? undefined
              : String(query.imageVersionId),
          kind: query.kind,
          private_cloud_id:
            query.privateCloudId === undefined
              ? undefined
              : String(query.privateCloudId),
          service: query.service
        }
      }
    );

    return response.data;
  }
}
