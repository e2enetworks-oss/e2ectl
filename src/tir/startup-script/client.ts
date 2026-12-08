// API quirks:
// - There is no get by id: <id>/ answers PUT and DELETE only, so get reads
//   the list.
// - A rename does not check that the name is free; the service does.
// - Update refusals come back as 412, not 400.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirStartupScriptApiItem,
  TirStartupScriptWriteRequest
} from './types.js';

const STARTUP_SCRIPTS_PATH = '/notebooks/init-script/';

export interface TirStartupScriptClient {
  createStartupScript(
    body: Required<TirStartupScriptWriteRequest>
  ): Promise<TirStartupScriptApiItem>;
  deleteStartupScript(id: number): Promise<void>;
  listStartupScripts(): Promise<TirStartupScriptApiItem[]>;
  updateStartupScript(
    id: number,
    body: TirStartupScriptWriteRequest
  ): Promise<TirStartupScriptApiItem>;
}

export class TirStartupScriptApiClient implements TirStartupScriptClient {
  constructor(private readonly transport: ApiTransport) {}

  async createStartupScript(
    body: Required<TirStartupScriptWriteRequest>
  ): Promise<TirStartupScriptApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirStartupScriptApiItem>
    >(STARTUP_SCRIPTS_PATH, { body });

    return response.data;
  }

  async deleteStartupScript(id: number): Promise<void> {
    await this.transport.delete(`${STARTUP_SCRIPTS_PATH}${id}/`);
  }

  async listStartupScripts(): Promise<TirStartupScriptApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirStartupScriptApiItem[]>>(
        STARTUP_SCRIPTS_PATH
      );

    return response.data;
  }

  async updateStartupScript(
    id: number,
    body: TirStartupScriptWriteRequest
  ): Promise<TirStartupScriptApiItem> {
    const response = await this.transport.request<
      ApiEnvelope<TirStartupScriptApiItem>
    >({ body, method: 'PUT', path: `${STARTUP_SCRIPTS_PATH}${id}/` });

    return response.data;
  }
}
