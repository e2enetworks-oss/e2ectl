// The one client for /notebooks/, shared by instances and VMs.
// API quirks:
// - A 404 says "Bad Request" in its message; services decide by status.
// - errors is {} on success, and a string, list or dict on failure.
// - Statuses are mixed case ("ready", "Saving Image"); see toTirStatus.
// - kind filters the list only with is_advanced_search=true; without it
//   instances and VMs both come back (the rename check wants that).
// - The list and get ask the cluster for every status and public IP, so a
//   big project is slow. The list is never polled.
// - committed_info is on get only. reserve_ip and vpc_ips are null, not [],
//   when empty. e2e_registry_id is a string on get.
// - Action replies carry no notebook ({}); re-read for state. Rename
//   returns the notebook.
// - Plan specs on get are whole numbers; the plan list sends strings.
// - add_ons is a list on input and a {name: url} dict on output;
//   add_ons_update replaces the set and needs the key, even when empty.
// - Optional keys are left out, never null: reserve_ip_id null is refused.
//   image_tag must always be sent on a saved-image create.
// - Field names differ: create disk_size_in_gb, resize size; create
//   reserve_ip_id, actions reserved_ip_id.
// - A PUT on a committed notebook ignores the plan and changes only the
//   end-of-term action, so the services refuse plan changes there.
// - Logs and startup-script attach skip the per-project check; services
//   always read the notebook in the project first.
// - delete takes reserve_public_ip as "true" or "false".
// - The admin-lock text says "VM actions" for instances too; never shown.
// - A saved image has no get route (DELETE only), so waits read the list.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirNotebookAction,
  TirNotebookApiEvent,
  TirNotebookApiItem,
  TirNotebookApiMetrics,
  TirNotebookCreateRequest,
  TirNotebookImageRequest,
  TirNotebookKind,
  TirNotebookLogQuery,
  TirNotebookPlanRequest,
  TirSavedImageApiItem,
  TirSavedImageCreateRequest
} from './types.js';

const NOTEBOOKS_PATH = '/notebooks/';
const DATASETS_PATH = '/datasets/';

export interface TirNotebookClient {
  createNotebook(body: TirNotebookCreateRequest): Promise<TirNotebookApiItem>;
  createSavedImage(
    id: number,
    body: TirSavedImageCreateRequest
  ): Promise<TirSavedImageApiItem>;
  deleteNotebook(id: number, reservePublicIp: boolean): Promise<void>;
  deleteSavedImage(id: number, savedImageId: number): Promise<void>;
  // The account's largest disk in GB, which the dataset list carries.
  getDiskSizeLimit(): Promise<number | undefined>;
  getEvents(id: number): Promise<TirNotebookApiEvent[]>;
  // The cluster's reply as is; its shape is not fixed.
  getLogs(id: number, query: TirNotebookLogQuery): Promise<unknown>;
  getMetrics(
    id: number,
    interval: string | undefined
  ): Promise<TirNotebookApiMetrics>;
  getNotebook(id: number): Promise<TirNotebookApiItem>;
  // Without kind, instances and VMs together.
  listNotebooks(kind?: TirNotebookKind): Promise<TirNotebookApiItem[]>;
  listSavedImages(id: number): Promise<TirSavedImageApiItem[]>;
  resizeDisk(id: number, sizeGb: number): Promise<void>;
  restoreSavedImage(id: number, savedImageId: number): Promise<void>;
  runAction(
    id: number,
    action: TirNotebookAction,
    body?: Record<string, unknown>
  ): Promise<void>;
  updateImage(id: number, body: TirNotebookImageRequest): Promise<void>;
  updatePlan(id: number, body: TirNotebookPlanRequest): Promise<void>;
}

export class TirNotebookApiClient implements TirNotebookClient {
  constructor(private readonly transport: ApiTransport) {}

  async createNotebook(
    body: TirNotebookCreateRequest
  ): Promise<TirNotebookApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirNotebookApiItem>>(
      NOTEBOOKS_PATH,
      { body }
    );
    return response.data;
  }

  async createSavedImage(
    id: number,
    body: TirSavedImageCreateRequest
  ): Promise<TirSavedImageApiItem> {
    const response = await this.transport.post<
      ApiEnvelope<TirSavedImageApiItem>
    >(savedImagesPath(id), { body });
    return response.data;
  }

  async deleteNotebook(id: number, reservePublicIp: boolean): Promise<void> {
    await this.transport.delete(notebookPath(id), {
      query: { reserve_public_ip: String(reservePublicIp) }
    });
  }

  async deleteSavedImage(id: number, savedImageId: number): Promise<void> {
    await this.transport.delete(`${savedImagesPath(id)}${savedImageId}/`);
  }

  async getDiskSizeLimit(): Promise<number | undefined> {
    const response = await this.transport.get<
      ApiEnvelope<unknown> & { max_pvc_size_limit?: number | null }
    >(DATASETS_PATH, { query: { page_no: '1', per_page: '1' } });
    return response.max_pvc_size_limit ?? undefined;
  }

  async getEvents(id: number): Promise<TirNotebookApiEvent[]> {
    const response = await this.transport.get<
      ApiEnvelope<{ pod_events?: TirNotebookApiEvent[] | null } | null>
    >(`${notebookPath(id)}events/`);
    return response.data?.pod_events ?? [];
  }

  async getLogs(id: number, query: TirNotebookLogQuery): Promise<unknown> {
    const response = await this.transport.get<ApiEnvelope<unknown>>(
      `${notebookPath(id)}logs/`,
      {
        query: {
          last_n_lines:
            query.lines === undefined ? undefined : `${query.lines}`,
          last_n_seconds:
            query.seconds === undefined ? undefined : `${query.seconds}`
        }
      }
    );
    return response.data;
  }

  async getMetrics(
    id: number,
    interval: string | undefined
  ): Promise<TirNotebookApiMetrics> {
    const response = await this.transport.get<
      ApiEnvelope<TirNotebookApiMetrics>
    >(`${notebookPath(id)}metrics/gauge/all/`, { query: { interval } });
    return response.data;
  }

  async getNotebook(id: number): Promise<TirNotebookApiItem> {
    const response = await this.transport.get<ApiEnvelope<TirNotebookApiItem>>(
      notebookPath(id)
    );
    return response.data;
  }

  async listNotebooks(kind?: TirNotebookKind): Promise<TirNotebookApiItem[]> {
    // No page_no or per_page: the whole list comes back as one array.
    const response = await this.transport.get<
      ApiEnvelope<TirNotebookApiItem[]>
    >(NOTEBOOKS_PATH, {
      query:
        kind === undefined ? {} : { is_advanced_search: 'true', kind: kind }
    });
    return response.data;
  }

  async listSavedImages(id: number): Promise<TirSavedImageApiItem[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirSavedImageApiItem[]>
    >(savedImagesPath(id));
    return response.data;
  }

  async resizeDisk(id: number, sizeGb: number): Promise<void> {
    await this.transport.request({
      body: { size: sizeGb },
      method: 'PUT',
      path: `${notebookPath(id)}pvc/upgrade/`
    });
  }

  async restoreSavedImage(id: number, savedImageId: number): Promise<void> {
    await this.transport.request({
      body: {},
      method: 'PUT',
      path: `${savedImagesPath(id)}${savedImageId}/restore/`
    });
  }

  async runAction(
    id: number,
    action: TirNotebookAction,
    body: Record<string, unknown> = {}
  ): Promise<void> {
    await this.transport.request({
      body,
      method: 'PUT',
      path: `${notebookPath(id)}actions/`,
      query: { action }
    });
  }

  async updateImage(id: number, body: TirNotebookImageRequest): Promise<void> {
    await this.transport.request({
      body,
      method: 'PUT',
      path: `${notebookPath(id)}image_update/`
    });
  }

  async updatePlan(id: number, body: TirNotebookPlanRequest): Promise<void> {
    await this.transport.request({
      body,
      method: 'PUT',
      path: notebookPath(id)
    });
  }
}

function notebookPath(id: number): string {
  return `${NOTEBOOKS_PATH}${id}/`;
}

function savedImagesPath(id: number): string {
  return `${notebookPath(id)}save_image/`;
}
