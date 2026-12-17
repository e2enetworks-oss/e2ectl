// API quirks:
// - Runs and node lists are always paged, at most 100 nodes a page.
// - Nodes are sent by the name node list shows (e2e_node_1001), not by their
//   Slurm name.
// - A cluster has at most one schedule. Reading it when there is none is a
//   404, as for a cluster that does not exist; only the text tells them apart.
// - Cancelling a run that has finished is a 409.
import { AppError } from '../../core/errors.js';
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import { tirApiText } from '../api.js';
import type {
  TirHealthCheckApiActiveRun,
  TirHealthCheckApiCheck,
  TirHealthCheckApiNode,
  TirHealthCheckApiNodeDetail,
  TirHealthCheckApiNodes,
  TirHealthCheckApiRun,
  TirHealthCheckApiSchedule,
  TirHealthCheckRunBody,
  TirHealthCheckScheduleBody
} from './health-check-types.js';

const PER_PAGE = 100;

export interface TirHealthCheckClient {
  cancelRun(clusterId: number, runId: number): Promise<void>;
  createRun(clusterId: number, body: TirHealthCheckRunBody): Promise<number>;
  createSchedule(
    clusterId: number,
    body: TirHealthCheckScheduleBody
  ): Promise<TirHealthCheckApiSchedule>;
  deleteSchedule(clusterId: number, scheduleId: number): Promise<void>;
  getNode(
    clusterId: number,
    nodeName: string
  ): Promise<TirHealthCheckApiNodeDetail>;
  getRun(clusterId: number, runId: number): Promise<TirHealthCheckApiRun>;
  // Null when the cluster has none.
  getSchedule(clusterId: number): Promise<TirHealthCheckApiSchedule | null>;
  listChecks(): Promise<TirHealthCheckApiCheck[]>;
  // Every node with its latest run, and the runs in progress.
  listNodes(clusterId: number): Promise<TirHealthCheckApiNodes>;
  updateSchedule(
    clusterId: number,
    scheduleId: number,
    body: TirHealthCheckScheduleBody | { is_enabled: boolean }
  ): Promise<TirHealthCheckApiSchedule>;
}

// Every page repeats the fields that are not its rows.
interface Paged<TData> extends ApiEnvelope<TData> {
  total_page_number: number;
}

interface NodePage extends Paged<TirHealthCheckApiNode[]> {
  active_runs: TirHealthCheckApiActiveRun[];
}

export class TirHealthCheckApiClient implements TirHealthCheckClient {
  constructor(private readonly transport: ApiTransport) {}

  async cancelRun(clusterId: number, runId: number): Promise<void> {
    await this.transport.post(`${checksPath(clusterId)}${runId}/cancel/`, {
      body: {}
    });
  }

  async createRun(
    clusterId: number,
    body: TirHealthCheckRunBody
  ): Promise<number> {
    const response = await this.transport.post<ApiEnvelope<{ id: number }>>(
      checksPath(clusterId),
      { body }
    );
    return response.data.id;
  }

  async createSchedule(
    clusterId: number,
    body: TirHealthCheckScheduleBody
  ): Promise<TirHealthCheckApiSchedule> {
    const response = await this.transport.post<
      ApiEnvelope<TirHealthCheckApiSchedule>
    >(schedulePath(clusterId), { body });
    return response.data;
  }

  async deleteSchedule(clusterId: number, scheduleId: number): Promise<void> {
    await this.transport.delete(`${schedulePath(clusterId)}${scheduleId}/`);
  }

  async getNode(
    clusterId: number,
    nodeName: string
  ): Promise<TirHealthCheckApiNodeDetail> {
    const response = await this.transport.get<
      ApiEnvelope<TirHealthCheckApiNodeDetail>
    >(`${checksPath(clusterId)}nodes/${encodeURIComponent(nodeName)}/`);
    return response.data;
  }

  async getRun(
    clusterId: number,
    runId: number
  ): Promise<TirHealthCheckApiRun> {
    const pages = await this.pages<Paged<TirHealthCheckApiRun>>(
      `${checksPath(clusterId)}${runId}/`
    );
    return {
      ...pages[0]!.data,
      nodes: pages.flatMap((page) => page.data.nodes)
    };
  }

  async getSchedule(
    clusterId: number
  ): Promise<TirHealthCheckApiSchedule | null> {
    try {
      const response = await this.transport.get<
        ApiEnvelope<TirHealthCheckApiSchedule>
      >(schedulePath(clusterId));
      return response.data;
    } catch (error: unknown) {
      if (
        error instanceof AppError &&
        error.httpStatus === 404 &&
        /no health check schedule/i.test(
          `${tirApiText(error)} ${error.message}`
        )
      ) {
        return null;
      }
      throw error;
    }
  }

  async listChecks(): Promise<TirHealthCheckApiCheck[]> {
    const response = await this.transport.get<
      ApiEnvelope<TirHealthCheckApiCheck[]>
    >('/node-history/checks/', { query: { include_multi_node: 'true' } });
    return response.data;
  }

  async listNodes(clusterId: number): Promise<TirHealthCheckApiNodes> {
    const pages = await this.pages<NodePage>(`${checksPath(clusterId)}nodes/`);
    return {
      activeRuns: pages[0]!.active_runs,
      nodes: pages.flatMap((page) => page.data)
    };
  }

  async updateSchedule(
    clusterId: number,
    scheduleId: number,
    body: TirHealthCheckScheduleBody | { is_enabled: boolean }
  ): Promise<TirHealthCheckApiSchedule> {
    const response = await this.transport.request<
      ApiEnvelope<TirHealthCheckApiSchedule>
    >({
      body,
      method: 'PUT',
      path: `${schedulePath(clusterId)}${scheduleId}/`
    });
    return response.data;
  }

  private async pages<TPage extends { total_page_number: number }>(
    path: string
  ): Promise<TPage[]> {
    const pages: TPage[] = [];
    let total = 1;
    while (pages.length < total) {
      const page = await this.transport.get<TPage>(path, {
        query: {
          page_no: String(pages.length + 1),
          per_page: String(PER_PAGE)
        }
      });
      pages.push(page);
      total = page.total_page_number;
    }
    return pages;
  }
}

function checksPath(clusterId: number): string {
  return `/distributed_jobs_v2/cluster/${clusterId}/health-checks/`;
}

function schedulePath(clusterId: number): string {
  return `${checksPath(clusterId)}schedule/`;
}
