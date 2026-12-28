// The nodes of a training cluster: list and reboot them, and read their
// jobs and metrics.
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizeRequiredString } from '../../core/normalize.js';
import { assertClusterId } from './checks.js';
import { JOB_STATUSES, NODE_STATUSES } from './constants.js';
import { call, contextFor, readGated } from './context.js';
import { tcCommand } from './errors.js';
import { toJobItems, toNodeItems } from './normalizers.js';
import * as observe from './observe.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import type {
  TirTrainingClusterContextOptions,
  TirTrainingClusterJobListResult,
  TirTrainingClusterMetricGetOptions,
  TirTrainingClusterMetricGetResult,
  TirTrainingClusterMetricListResult,
  TirTrainingClusterMetricOptions,
  TirTrainingClusterNodeListResult,
  TirTrainingClusterNodeRebootOptions,
  TirTrainingClusterNodeRebootResult
} from './types.js';

export class TirTrainingClusterNodeService {
  constructor(
    private readonly dependencies: TirTrainingClusterServiceDependencies
  ) {}

  // ---- nodes and jobs ----

  async nodeList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterNodeListResult> {
    const id = assertClusterId(clusterId);
    const context = await contextFor(this.dependencies, options, id);
    await readGated(context, id, NODE_STATUSES, 'The node list');
    return {
      action: 'node-list',
      items: toNodeItems(await call(context, (c) => c.getMonitoring(id))),
      training_cluster_id: id
    };
  }

  // Offered, as in the console, only for a node that reports GPU (XID)
  // errors and is not rebooting already.
  async nodeReboot(
    clusterId: string,
    options: TirTrainingClusterNodeRebootOptions
  ): Promise<TirTrainingClusterNodeRebootResult> {
    const id = assertClusterId(clusterId);
    const nodeName = normalizeRequiredString(
      options.nodeName,
      'Node name',
      '--node-name'
    );
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await readGated(
      context,
      id,
      NODE_STATUSES,
      'Rebooting a node'
    );
    const nodes = toNodeItems(await call(context, (c) => c.getMonitoring(id)));
    const node = nodes.find((candidate) => candidate.name === nodeName);
    assertRebootable(id, nodeName, node);

    const errors = node!.xid_errors
      .map(
        (xid) =>
          `${xid.gpu} XID ${xid.code}${xid.message === '' ? '' : ` (${xid.message})`}`
      )
      .join(', ');
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Reboot ${nodeName} of training cluster ${cluster.name} (${id})? Rebooting stops the jobs on this node. GPU errors: ${errors}.`
    );
    const result = {
      action: 'node-reboot' as const,
      cancelled: !confirmed,
      node_name: nodeName,
      training_cluster_id: id
    };
    if (confirmed) {
      await call(context, (c) => c.rebootNode(id, nodeName));
    }
    return result;
  }

  async jobList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterJobListResult> {
    const id = assertClusterId(clusterId);
    const context = await contextFor(this.dependencies, options, id);
    await readGated(context, id, JOB_STATUSES, 'The job list');
    const jobs = await call(context, (c) => c.listJobs(id));
    return {
      action: 'job-list',
      counts: { ...(jobs.job_status_count ?? {}) },
      items: toJobItems(jobs),
      training_cluster_id: id
    };
  }

  // ---- monitoring ----

  async metricList(
    clusterId: string,
    options: TirTrainingClusterMetricOptions
  ): Promise<TirTrainingClusterMetricListResult> {
    return await observe.metricList(this.observed(clusterId, options), options);
  }

  async metricGet(
    clusterId: string,
    options: TirTrainingClusterMetricGetOptions
  ): Promise<TirTrainingClusterMetricGetResult> {
    return await observe.metricGet(this.observed(clusterId, options), options);
  }

  private observed(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): observe.Load {
    return async () => {
      const id = assertClusterId(clusterId);
      const context = await contextFor(this.dependencies, options, id);
      await readGated(context, id, JOB_STATUSES, 'Monitoring');
      return { call: (run) => call(context, run), id };
    };
  }
}

function assertRebootable(
  id: number,
  nodeName: string,
  node: ReturnType<typeof toNodeItems>[number] | undefined
): void {
  const refuse = (message: string, code: string) =>
    new CliError(message, {
      code,
      exitCode: EXIT_CODES.general,
      suggestion: `Run ${tcCommand(`node list ${id}`)}.`
    });

  if (node === undefined) {
    throw refuse(
      `${nodeName} is not a node of training cluster ${id}.`,
      'TIR_NOT_FOUND'
    );
  }
  if (node.xid_errors.length === 0) {
    throw refuse(
      `${nodeName} reports no GPU errors. Reboot is offered only for nodes with GPU XID errors.`,
      'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE'
    );
  }
  if (node.status === 'rebooting') {
    throw refuse(
      `${nodeName} is already rebooting. Try again once it is back.`,
      'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE'
    );
  }
}
