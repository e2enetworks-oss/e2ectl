// The one client for /notebooks/, shared by containers and VMs.
// API quirks:
// - A 404 says "Bad Request" in its message; services decide by status.
// - errors is {} on success, and a string, list or dict on failure.
// - Statuses are mixed case ("ready", "Saving Image"); see toTirStatus.
// - kind filters the list only with is_advanced_search=true; without it
//   containers and VMs both come back (the rename check wants that).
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
// - A VPC IP attach answers once it is scheduled; the IP's connection
//   status moves from Connecting to Connected. An id that is not a VPC IP
//   fails with a 500, so services check the id first.
// - delete takes reserve_public_ip as "true" or "false".
// - The admin-lock text says "VM actions" for containers too; never shown.
// - A saved image has no get route (DELETE only), so waits read the list.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirNotebookAction,
  TirNotebookApiAlertAttachment,
  TirNotebookApiEvent,
  TirNotebookApiItem,
  TirNotebookApiMetrics,
  TirNotebookApiMountedDataset,
  TirNotebookApiMountedPfs,
  TirNotebookApiMountedSfs,
  TirNotebookApiSecurityGroup,
  TirNotebookBatchCreateApiItem,
  TirNotebookCreateRequest,
  TirNotebookImageRequest,
  TirNotebookKind,
  TirNotebookLogQuery,
  TirNotebookPlanRequest,
  TirNotebookSshKeyChange,
  TirSavedImageApiItem,
  TirSavedImageCreateRequest
} from './types.js';

const NOTEBOOKS_PATH = '/notebooks/';
const DATASETS_PATH = '/datasets/';

export interface TirNotebookClient {
  createNotebook(
    body: TirNotebookCreateRequest
  ): Promise<TirNotebookApiItem | TirNotebookBatchCreateApiItem>;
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
  // Without kind, containers and VMs together.
  listNotebooks(
    kind?: TirNotebookKind,
    status?: string
  ): Promise<TirNotebookApiItem[]>;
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

  // ---- Attach/detach child routes ----
  // One block at the end so parallel VM work can add its own routes
  // without touching the methods above.
  attachAlert(id: number, alertId: number): Promise<void>;
  attachDatasets(id: number, datasetIds: number[]): Promise<void>;
  attachSecurityGroups(id: number, groupIds: number[]): Promise<void>;
  attachStartupScripts(id: number, scriptIds: number[]): Promise<void>;
  attachVpcIp(id: number, vpcIpId: number): Promise<void>;
  detachAlert(id: number, attachmentId: number): Promise<void>;
  detachDatasets(id: number, datasetIds: number[]): Promise<void>;
  detachSecurityGroup(id: number, groupId: number): Promise<void>;
  detachStartupScripts(id: number, scriptIds: number[]): Promise<void>;
  detachVpcIp(id: number, vpcIpId: number): Promise<void>;
  listAttachedAlerts(id: number): Promise<TirNotebookApiAlertAttachment[]>;
  listMountedDatasets(id: number): Promise<TirNotebookApiMountedDataset[]>;
  listMountedPfs(id: number): Promise<TirNotebookApiMountedPfs[]>;
  listMountedSfs(id: number): Promise<TirNotebookApiMountedSfs[]>;
  listSecurityGroups(id: number): Promise<TirNotebookApiSecurityGroup[]>;
  mountPfs(
    id: number,
    pfsId: number,
    path: string,
    readOnly: boolean
  ): Promise<void>;
  mountSfs(id: number, sfsId: number, path: string): Promise<void>;
  unmountPfs(id: number, pfsId: number): Promise<void>;
  unmountSfs(id: number, sfsId: number): Promise<void>;
  updateSshKeys(id: number, body: TirNotebookSshKeyChange): Promise<void>;
}

export class TirNotebookApiClient implements TirNotebookClient {
  constructor(private readonly transport: ApiTransport) {}

  async createNotebook(
    body: TirNotebookCreateRequest
  ): Promise<TirNotebookApiItem | TirNotebookBatchCreateApiItem> {
    // quantity > 1 answers {created, failed} instead of one notebook.
    const response = await this.transport.post<
      ApiEnvelope<TirNotebookApiItem | TirNotebookBatchCreateApiItem>
    >(NOTEBOOKS_PATH, { body });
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

  async listNotebooks(
    kind?: TirNotebookKind,
    status?: string
  ): Promise<TirNotebookApiItem[]> {
    // No page_no or per_page: the whole list comes back as one array.
    const response = await this.transport.get<
      ApiEnvelope<TirNotebookApiItem[]>
    >(NOTEBOOKS_PATH, {
      query: {
        ...(kind === undefined
          ? {}
          : { is_advanced_search: 'true', kind: kind }),
        ...(status === undefined ? {} : { status })
      }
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

  // ---- Attach/detach child routes ----
  async attachAlert(id: number, alertId: number): Promise<void> {
    await this.transport.post(`${notebookPath(id)}alerts/`, {
      body: { alert_id: alertId }
    });
  }

  async attachDatasets(id: number, datasetIds: number[]): Promise<void> {
    await this.transport.request({
      body: { dataset_id_dict: { dataset_ids_to_mount: datasetIds } },
      method: 'PUT',
      path: `${notebookPath(id)}mounted-datasets/`
    });
  }

  async attachSecurityGroups(id: number, groupIds: number[]): Promise<void> {
    await this.transport.post(`${notebookPath(id)}security-groups/`, {
      body: { security_groups_ids: groupIds }
    });
  }

  async attachStartupScripts(id: number, scriptIds: number[]): Promise<void> {
    await this.transport.request({
      body: { init_scripts_to_add: scriptIds },
      method: 'PUT',
      path: `${notebookPath(id)}init-script/`
    });
  }

  async attachVpcIp(id: number, vpcIpId: number): Promise<void> {
    await this.transport.post(`${notebookPath(id)}vpc_ips/${vpcIpId}/`, {
      body: {}
    });
  }

  async detachAlert(id: number, attachmentId: number): Promise<void> {
    await this.transport.delete(`${notebookPath(id)}alerts/${attachmentId}/`);
  }

  async detachDatasets(id: number, datasetIds: number[]): Promise<void> {
    await this.transport.request({
      body: { dataset_id_dict: { dataset_ids_to_unmount: datasetIds } },
      method: 'PUT',
      path: `${notebookPath(id)}mounted-datasets/`
    });
  }

  async detachSecurityGroup(id: number, groupId: number): Promise<void> {
    await this.transport.delete(
      `${notebookPath(id)}security-groups/${groupId}/`
    );
  }

  async detachStartupScripts(id: number, scriptIds: number[]): Promise<void> {
    await this.transport.request({
      body: { init_scripts_to_remove: scriptIds },
      method: 'PUT',
      path: `${notebookPath(id)}init-script/`
    });
  }

  async detachVpcIp(id: number, vpcIpId: number): Promise<void> {
    await this.transport.delete(`${notebookPath(id)}vpc_ips/${vpcIpId}/`);
  }

  async listAttachedAlerts(
    id: number
  ): Promise<TirNotebookApiAlertAttachment[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirNotebookApiAlertAttachment[]>
    >(`${notebookPath(id)}alerts/`);
    return response.data;
  }

  async listMountedDatasets(
    id: number
  ): Promise<TirNotebookApiMountedDataset[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirNotebookApiMountedDataset[]>
    >(`${notebookPath(id)}mounted-datasets/`, {
      query: { search_filter: 'mounted' }
    });
    return response.data;
  }

  async listMountedPfs(id: number): Promise<TirNotebookApiMountedPfs[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirNotebookApiMountedPfs[]>
    >(`${notebookPath(id)}mounted-pfs/`, {
      query: { search_filter: 'mounted' }
    });
    return response.data;
  }

  async listMountedSfs(id: number): Promise<TirNotebookApiMountedSfs[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirNotebookApiMountedSfs[]>
    >(`${notebookPath(id)}mounted-sfs/`, {
      query: { search_filter: 'mounted' }
    });
    return response.data;
  }

  async listSecurityGroups(id: number): Promise<TirNotebookApiSecurityGroup[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirNotebookApiSecurityGroup[]>
    >(`${notebookPath(id)}security-groups/`);
    return response.data;
  }

  async mountPfs(
    id: number,
    pfsId: number,
    path: string,
    readOnly: boolean
  ): Promise<void> {
    await this.transport.request({
      body: {
        action: 'mount',
        pfs_ids: [pfsId],
        pfs_path: path,
        read_only: readOnly
      },
      method: 'PUT',
      path: `${notebookPath(id)}mounted-pfs/`
    });
  }

  async mountSfs(id: number, sfsId: number, path: string): Promise<void> {
    await this.transport.request({
      body: { action: 'mount', sfs_ids: [sfsId], sfs_path: path },
      method: 'PUT',
      path: `${notebookPath(id)}mounted-sfs/`
    });
  }

  async unmountPfs(id: number, pfsId: number): Promise<void> {
    await this.transport.request({
      body: { action: 'unmount', pfs_ids: [pfsId] },
      method: 'PUT',
      path: `${notebookPath(id)}mounted-pfs/`
    });
  }

  async unmountSfs(id: number, sfsId: number): Promise<void> {
    await this.transport.request({
      body: { action: 'unmount', sfs_ids: [sfsId] },
      method: 'PUT',
      path: `${notebookPath(id)}mounted-sfs/`
    });
  }

  async updateSshKeys(
    id: number,
    body: TirNotebookSshKeyChange
  ): Promise<void> {
    await this.transport.request({
      body,
      method: 'PUT',
      path: `${notebookPath(id)}ssh-keys/`
    });
  }
}

function notebookPath(id: number): string {
  return `${NOTEBOOKS_PATH}${id}/`;
}

function savedImagesPath(id: number): string {
  return `${notebookPath(id)}save_image/`;
}
