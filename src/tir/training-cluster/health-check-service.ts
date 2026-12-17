// Health checks of a training cluster's nodes: run them now or on a
// schedule, and see what each node's last checks found.
import { resolveStoredTirCredentials } from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import { afterWrite, toTirStatus } from '../api.js';
import { assertClusterId } from './checks.js';
import type { TirTrainingClusterClient } from './client.js';
import {
  notRunningError,
  tcCommand,
  usageError,
  type TrainingErrorContext
} from './errors.js';
import type { TirHealthCheckClient } from './health-check-client.js';
import {
  noScheduleError,
  rewriteHealthCheckError,
  runWaitTimeoutError,
  savedNodesError,
  scheduleExistsError,
  underCheckError,
  unknownNodeError,
  unsupportedError
} from './health-check-errors.js';
import {
  describeSchedule,
  isUnderCheck,
  toNodeDetailItem,
  toNodeItem,
  toRunDetailItem,
  toRunItem,
  toScheduleItem
} from './health-check-items.js';
import {
  assertScheduleChange,
  parseTiming,
  sameSchedule,
  savedTiming,
  scheduleBody,
  type Targets,
  type Timing
} from './health-check-schedule.js';
import {
  DEFAULT_PRESET,
  parseChecksInput,
  planChecks,
  planSavedChecks,
  readChecks,
  toCheckItem,
  toPresetItems,
  type ChecksPlan
} from './health-check-selection.js';
import type {
  TirHealthCheckApiNode,
  TirHealthCheckApiSchedule,
  TirHealthCheckListResult,
  TirHealthCheckNodeGetOptions,
  TirHealthCheckNodeGetResult,
  TirHealthCheckNodeListResult,
  TirHealthCheckRunDetailItem,
  TirHealthCheckRunGetResult,
  TirHealthCheckRunListResult,
  TirHealthCheckRunOptions,
  TirHealthCheckRunStartOptions,
  TirHealthCheckRunStartResult,
  TirHealthCheckRunStopOptions,
  TirHealthCheckRunStopResult,
  TirHealthCheckScheduleChangeResult,
  TirHealthCheckScheduleCreateOptions,
  TirHealthCheckScheduleCreateResult,
  TirHealthCheckScheduleDeleteResult,
  TirHealthCheckScheduleGetResult,
  TirHealthCheckScheduleOptions
} from './health-check-types.js';
import { toNodeItems } from './normalizers.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import { ALL_NODES, parseNodeList } from './slurm.js';
import type {
  TirTrainingClusterApiItem,
  TirTrainingClusterContextOptions,
  TirTrainingClusterForceOptions
} from './types.js';

const POLL_INTERVAL_MS = 15_000;
export const HEALTH_CHECK_DEFAULT_WAIT_TIMEOUT = '2h';
// The console's defaults for a new schedule: every day at 02:00 IST.
const DEFAULT_HOUR = 2;
const RUNNING = ['running'];
// The console shows results once the worker nodes are up.
const NODES_UP = ['health_check_running', 'running'];
// What a run does to its nodes, for every question that starts one.
const LOAD_NOTE =
  'drive every GPU to its power limit, and stop on a node as soon as you submit a job to it';

interface Context {
  client: TirTrainingClusterClient;
  errors: TrainingErrorContext & { id: number };
  id: number;
}

export class TirHealthCheckService {
  constructor(
    private readonly dependencies: TirTrainingClusterServiceDependencies
  ) {}

  async list(
    options: TirTrainingClusterContextOptions
  ): Promise<TirHealthCheckListResult> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    const checks = await readChecks(
      this.dependencies.createTirTrainingClusterClient(credentials).healthChecks
    );
    return {
      action: 'health-check-list',
      items: checks.map(toCheckItem),
      presets: toPresetItems(checks)
    };
  }

  // ---- runs ----

  async runList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirHealthCheckRunListResult> {
    const context = await this.context(clusterId, options);
    const cluster = await this.cluster(context, NODES_UP, 'Health checks');
    const { activeRuns, nodes } = await this.call(context, (client) =>
      client.listNodes(context.id)
    );
    return {
      action: 'health-check-run-list',
      items: activeRuns.map((run) =>
        toRunItem(
          run,
          nodes
            .filter((node) => node.last_run?.id === run.id)
            .map((node) => node.alias)
        )
      ),
      queued:
        activeRuns.length === 0 &&
        toTirStatus(cluster.status) === 'health_check_running',
      training_cluster_id: context.id
    };
  }

  async runGet(
    clusterId: string,
    options: TirHealthCheckRunOptions
  ): Promise<TirHealthCheckRunGetResult> {
    const runId = assertRunId(options.runId);
    const context = await this.context(clusterId, options);
    await this.cluster(context, NODES_UP, 'Health checks');
    return {
      action: 'health-check-run-get',
      item: await this.readRun(context, runId),
      training_cluster_id: context.id
    };
  }

  async runStart(
    clusterId: string,
    options: TirHealthCheckRunStartOptions
  ): Promise<TirHealthCheckRunStartResult> {
    const names = parseNodeNames(options.nodeName);
    const input = parseChecksInput(options) ?? { preset: DEFAULT_PRESET };
    const timeoutMs = parseWaitTimeout(options.waitTimeout);
    const context = await this.context(clusterId, options);
    const { id } = context;
    const cluster = await this.cluster(
      context,
      RUNNING,
      'Running health checks'
    );
    const nodes = await this.freeNodes(context, names);
    const plan = planChecks(
      input,
      await this.call(context, readChecks),
      nodes.length
    );
    const result: TirHealthCheckRunStartResult = {
      action: 'health-check-run-start',
      cancelled: false,
      changed: false,
      item: null,
      training_cluster_id: id,
      waited: false,
      ...warningsOf(plan)
    };

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Run health checks on ${nodes.map(slurmName).join(', ')} of training cluster ${cluster.name} (${id})? They take ${plan.estimate} per node, ${LOAD_NOTE}. Leave the nodes alone until the run finishes.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    const runId = await this.call(context, (client) =>
      client.createRun(id, {
        ...plan.body,
        node_names: nodes.map((node) => node.alias)
      })
    );
    const item = await afterWrite(runId, () =>
      options.wait === true
        ? this.waitForRun(context, runId, timeoutMs)
        : this.readRun(context, runId)
    );
    return { ...result, changed: true, item, waited: options.wait === true };
  }

  async runStop(
    clusterId: string,
    options: TirHealthCheckRunStopOptions
  ): Promise<TirHealthCheckRunStopResult> {
    const runId = assertRunId(options.runId);
    const context = await this.context(clusterId, options);
    const { id } = context;
    const cluster = await this.cluster(context, NODES_UP, 'Health checks');
    const run = await this.readRun(context, runId);
    const result: TirHealthCheckRunStopResult = {
      action: 'health-check-run-stop',
      cancelled: false,
      changed: false,
      item: run,
      training_cluster_id: id
    };
    if (!isGoing(run)) {
      return result;
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Cancel health check run ${runId} on training cluster ${cluster.name} (${id})? ${
        run.kind === 'creation'
          ? 'Checks still running are cancelled, and the cluster becomes Running right away.'
          : `Checks still running on ${countNodes(run.node_count)} are cancelled.`
      } Results from checks that have finished are kept.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    let changed = true;
    try {
      await this.call(context, (client) => client.cancelRun(id, runId));
    } catch (error: unknown) {
      // It finished while we asked.
      if (!(error instanceof AppError) || error.httpStatus !== 409) {
        throw error;
      }
      changed = false;
    }
    return {
      ...result,
      changed,
      item: await afterWrite(runId, () => this.readRun(context, runId))
    };
  }

  // ---- results per node ----

  async nodeList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirHealthCheckNodeListResult> {
    const context = await this.context(clusterId, options);
    await this.cluster(context, NODES_UP, 'Health checks');
    const nodes = await this.nodes(context);
    return {
      action: 'health-check-node-list',
      items: nodes.map((node) => toNodeItem(node)),
      training_cluster_id: context.id
    };
  }

  async nodeGet(
    clusterId: string,
    options: TirHealthCheckNodeGetOptions
  ): Promise<TirHealthCheckNodeGetResult> {
    const names = parseNodeNames([options.nodeName]);
    if (names.length > 1 || names[0] === ALL_NODES) {
      throw usageError(
        'This shows one node.',
        'Pass one node with --node-name, like slinky-0.'
      );
    }
    const context = await this.context(clusterId, options);
    const { id } = context;
    await this.cluster(context, NODES_UP, 'Health checks');
    const { nodes } = await this.targets(context, names);
    const node = await this.call(context, (client) =>
      client.getNode(id, nodes[0]!.alias)
    );
    return {
      action: 'health-check-node-get',
      item: toNodeDetailItem({
        ...node,
        slurm_node_name: nodes[0]!.slurm_node_name
      }),
      training_cluster_id: id
    };
  }

  // ---- the schedule ----

  async scheduleGet(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirHealthCheckScheduleGetResult> {
    const context = await this.context(clusterId, options);
    await this.cluster(context, NODES_UP, 'Health checks');
    const schedule = await this.call(context, (client) =>
      client.getSchedule(context.id)
    );
    const result = {
      action: 'health-check-schedule-get' as const,
      training_cluster_id: context.id
    };
    if (schedule === null) {
      return { ...result, item: null };
    }
    const item = toScheduleItem(schedule);
    const noNodesLeft =
      !item.all_nodes &&
      (await this.savedTargets(context, schedule)).nodes.length === 0;
    return {
      ...result,
      item,
      ...(noNodesLeft
        ? {
            warnings: [
              'No nodes left to check: the nodes of this schedule are no longer in the cluster. Choose others with schedule update --node-name.'
            ]
          }
        : {})
    };
  }

  async scheduleCreate(
    clusterId: string,
    options: TirHealthCheckScheduleCreateOptions
  ): Promise<TirHealthCheckScheduleCreateResult> {
    const names = parseNodeNames(options.nodeName);
    const input = parseChecksInput(options) ?? { preset: DEFAULT_PRESET };
    const timing = parseTiming(options, {
      day_of_month: null,
      day_of_week: null,
      frequency: 'daily',
      hour: DEFAULT_HOUR
    });
    const context = await this.context(clusterId, options);
    const { id } = context;
    const cluster = await this.cluster(
      context,
      RUNNING,
      'Creating a health check schedule'
    );
    const saved = await this.call(context, (client) => client.getSchedule(id));
    if (saved !== null) {
      throw scheduleExistsError(id);
    }
    const targets = await this.targets(context, names);
    const plan = planChecks(
      input,
      await this.call(context, readChecks),
      targets.nodes.length
    );
    const result = {
      action: 'health-check-schedule-create' as const,
      training_cluster_id: id,
      ...warningsOf(plan)
    };
    if (!(await this.confirmSchedule(cluster, timing, plan, options.force))) {
      return { ...result, cancelled: true, items: [] };
    }

    const created = await this.call(context, (client) =>
      client.createSchedule(id, scheduleBody(timing, targets, plan))
    );
    return { ...result, cancelled: false, items: [toScheduleItem(created)] };
  }

  async scheduleUpdate(
    clusterId: string,
    options: TirHealthCheckScheduleOptions
  ): Promise<TirHealthCheckScheduleChangeResult> {
    const input = parseChecksInput(options);
    const names =
      options.nodeName === undefined
        ? undefined
        : parseNodeNames(options.nodeName);
    assertScheduleChange(options, input !== undefined || names !== undefined);
    const context = await this.context(clusterId, options);
    const { id } = context;
    const { cluster, schedule } = await this.savedSchedule(context);
    const timing = parseTiming(options, savedTiming(schedule));
    const targets =
      names === undefined
        ? await this.savedTargets(context, schedule)
        : await this.targets(context, names);
    if (targets.nodes.length === 0) {
      throw usageError(
        'The nodes of this schedule are no longer in the cluster.',
        'Choose others with --node-name.'
      );
    }
    const checks = await this.call(context, readChecks);
    const plan =
      input === undefined
        ? planSavedChecks(schedule, checks, targets.nodes.length)
        : planChecks(input, checks, targets.nodes.length);
    const gone =
      names === undefined && !targets.all
        ? schedule.node_names.filter(
            (name) => !targets.nodes.some((node) => node.alias === name)
          )
        : [];
    if (gone.length > 0) {
      plan.warnings.push(
        `No longer in the cluster, so left out of the schedule: ${gone.join(', ')}.`
      );
    }
    const body = scheduleBody(timing, targets, plan);
    const result: TirHealthCheckScheduleChangeResult = {
      action: 'health-check-schedule-update',
      cancelled: false,
      changed: false,
      item: toScheduleItem(schedule),
      training_cluster_id: id,
      ...warningsOf(plan)
    };
    if (sameSchedule(body, schedule)) {
      return result;
    }
    // A paused schedule runs nothing, so changing it needs no question.
    if (
      result.item.enabled &&
      !(await this.confirmSchedule(cluster, timing, plan, options.force))
    ) {
      return { ...result, cancelled: true };
    }

    const updated = await this.call(context, (client) =>
      client.updateSchedule(id, schedule.id, body)
    );
    return { ...result, changed: true, item: toScheduleItem(updated) };
  }

  async scheduleEnable(
    clusterId: string,
    options: TirTrainingClusterForceOptions
  ): Promise<TirHealthCheckScheduleChangeResult> {
    const context = await this.context(clusterId, options);
    const { cluster, schedule } = await this.savedSchedule(context);
    const result: TirHealthCheckScheduleChangeResult = {
      action: 'health-check-schedule-enable',
      cancelled: false,
      changed: false,
      item: toScheduleItem(schedule),
      training_cluster_id: context.id
    };
    if (result.item.enabled) {
      return result;
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Turn the health check schedule of training cluster ${cluster.name} (${context.id}) back on? ${result.item.summary}, its checks take over the idle nodes, ${LOAD_NOTE}.`
    );
    return confirmed
      ? await this.switchSchedule(context, result, true)
      : { ...result, cancelled: true };
  }

  async scheduleDisable(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirHealthCheckScheduleChangeResult> {
    const context = await this.context(clusterId, options);
    const { schedule } = await this.savedSchedule(context);
    const result: TirHealthCheckScheduleChangeResult = {
      action: 'health-check-schedule-disable',
      cancelled: false,
      changed: false,
      item: toScheduleItem(schedule),
      training_cluster_id: context.id
    };
    return result.item.enabled
      ? await this.switchSchedule(context, result, false)
      : result;
  }

  async scheduleDelete(
    clusterId: string,
    options: TirTrainingClusterForceOptions
  ): Promise<TirHealthCheckScheduleDeleteResult> {
    const context = await this.context(clusterId, options);
    const { cluster, schedule } = await this.savedSchedule(context);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Delete the health check schedule of training cluster ${cluster.name} (${context.id})? No more checks run on it. A run already in progress carries on, and past results stay.`
    );
    if (confirmed) {
      await this.call(context, (client) =>
        client.deleteSchedule(context.id, schedule.id)
      );
    }
    return {
      action: 'health-check-schedule-delete',
      cancelled: !confirmed,
      id: schedule.id,
      training_cluster_id: context.id,
      waited: false
    };
  }

  // ---- shared steps ----

  private async context(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<Context> {
    const id = assertClusterId(clusterId);
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      client: this.dependencies.createTirTrainingClusterClient(credentials),
      errors: {
        id,
        location: credentials.location ?? '',
        projectId: credentials.project_id ?? ''
      },
      id
    };
  }

  private async call<T>(
    context: Context,
    run: (client: TirHealthCheckClient) => Promise<T>
  ): Promise<T> {
    try {
      return await run(context.client.healthChecks);
    } catch (error: unknown) {
      throw rewriteHealthCheckError(error, context.errors);
    }
  }

  // The cluster, once it is known to have health checks and to be in a
  // status in which the console offers them.
  private async cluster(
    context: Context,
    allowed: string[],
    action: string
  ): Promise<TirTrainingClusterApiItem> {
    const { id } = context;
    const cluster = await this.call(context, () =>
      context.client.getCluster(id)
    );
    if (!supportsHealthChecks(cluster)) {
      throw unsupportedError({ id, name: cluster.name });
    }
    const status = toTirStatus(cluster.status);
    if (!allowed.includes(status)) {
      throw notRunningError(
        { id, name: cluster.name, status },
        allowed,
        action
      );
    }
    return cluster;
  }

  private async savedSchedule(context: Context): Promise<{
    cluster: TirTrainingClusterApiItem;
    schedule: TirHealthCheckApiSchedule;
  }> {
    const cluster = await this.cluster(context, NODES_UP, 'Health checks');
    const schedule = await this.call(context, (client) =>
      client.getSchedule(context.id)
    );
    if (schedule === null) {
      throw noScheduleError(context.id);
    }
    return { cluster, schedule };
  }

  // The nodes named, by the name Slurm or node list gives them.
  private async targets(context: Context, names: string[]): Promise<Targets> {
    const nodes = await this.nodes(context);
    if (names[0] === ALL_NODES) {
      return { all: true, nodes };
    }
    const find = (name: string) =>
      nodes.find(
        (node) => node.slurm_node_name === name || node.alias === name
      );
    const unknown = names.filter((name) => find(name) === undefined);
    if (unknown.length > 0) {
      throw unknownNodeError(context.id, unknown);
    }
    return {
      all: false,
      nodes: [...new Set(names.map((name) => find(name)!))]
    };
  }

  private async savedTargets(
    context: Context,
    schedule: TirHealthCheckApiSchedule
  ): Promise<Targets> {
    const nodes = await this.nodes(context);
    const { all_nodes: all, node_names: names } = schedule;
    return {
      all,
      nodes: all ? nodes : nodes.filter((node) => names.includes(node.alias))
    };
  }

  // Every worker with its latest run. That list keeps the Slurm name a node
  // had in the run; the current one is in the node status, as in the console.
  private async nodes(context: Context): Promise<TirHealthCheckApiNode[]> {
    const { nodes } = await this.call(context, (client) =>
      client.listNodes(context.id)
    );
    const monitoring = await this.call(context, () =>
      context.client.getMonitoring(context.id)
    );
    const names = new Map(
      toNodeItems(monitoring).map((node) => [node.name, node.slurm_name])
    );
    return nodes.map((node) => ({
      ...node,
      slurm_node_name: names.get(node.alias) ?? null
    }));
  }

  // ALL is every node not already being checked; a named one that is, is
  // refused, as E2E refuses the whole run.
  private async freeNodes(
    context: Context,
    names: string[]
  ): Promise<TirHealthCheckApiNode[]> {
    const { all, nodes } = await this.targets(context, names);
    const busy = nodes.filter(isUnderCheck);
    const free = nodes.filter(
      (node) => !isUnderCheck(node) && !(all && node.slurm_node_name === null)
    );
    if (busy.length > 0 && (!all || free.length === 0)) {
      throw underCheckError(context.id, busy.map(slurmName));
    }
    if (free.length === 0) {
      throw new CliError(
        `Slurm shows no nodes of training cluster ${context.id} right now.`,
        {
          code: 'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE',
          exitCode: EXIT_CODES.general,
          suggestion: `Check the node states with ${tcCommand(`node list ${context.id}`)}, then retry.`
        }
      );
    }
    return free;
  }

  private async confirmSchedule(
    cluster: TirTrainingClusterApiItem,
    timing: Timing,
    plan: ChecksPlan,
    force: boolean | undefined
  ): Promise<boolean> {
    return await confirmUnlessForced(
      this.dependencies,
      force,
      `Check training cluster ${cluster.name} (${cluster.id}) on a schedule? ${describeSchedule(timing)}, the checks take over the chosen nodes that are idle for ${plan.estimate}, ${LOAD_NOTE}. Busy nodes are skipped.`
    );
  }

  private async switchSchedule(
    context: Context,
    result: TirHealthCheckScheduleChangeResult,
    enabled: boolean
  ): Promise<TirHealthCheckScheduleChangeResult> {
    const schedule = await this.call(context, (client) =>
      client
        .updateSchedule(context.id, result.item.id, { is_enabled: enabled })
        .catch((error: unknown) => {
          throw savedNodesError(error, context.id);
        })
    );
    return { ...result, changed: true, item: toScheduleItem(schedule) };
  }

  private async readRun(
    context: Context,
    runId: number
  ): Promise<TirHealthCheckRunDetailItem> {
    return toRunDetailItem(
      await this.call(context, (client) => client.getRun(context.id, runId))
    );
  }

  private async waitForRun(
    context: Context,
    runId: number,
    timeoutMs: number
  ): Promise<TirHealthCheckRunDetailItem> {
    const result = await waitForStatus({
      describe: (run) =>
        `${run.checks_finished} of ${run.checks_total} checks reported`,
      isDone: (run) => !isGoing(run),
      // Failed checks are the answer asked for, not a failed command.
      isFailed: () => false,
      label: `Health check run ${runId}`,
      poll: {
        intervalMs: this.dependencies.pollIntervalMs ?? POLL_INTERVAL_MS,
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: () => this.readRun(context, runId)
    });
    if (result === undefined) {
      throw runWaitTimeoutError(context.id, runId);
    }
    return result.value;
  }
}

// ---- flags ----

function assertRunId(value: string): number {
  return normalizePositiveId(value, 'Run ID', '--run-id');
}

function parseNodeNames(values: string[]): string[] {
  const names = parseNodeList(values);
  if (names.length === 0) {
    throw usageError(
      'No nodes were given.',
      'Pass --node-name like slinky-0, or ALL for every node.'
    );
  }
  return names;
}

// ---- small rules ----

function supportsHealthChecks(cluster: TirTrainingClusterApiItem): boolean {
  return (
    typeof cluster.private_cloud_id === 'number' ||
    cluster.sku_details?.specs?.series?.toUpperCase() !== 'CPU'
  );
}

function isGoing(run: { status: string }): boolean {
  return run.status === 'pending' || run.status === 'running';
}

function slurmName(node: TirHealthCheckApiNode): string {
  return node.slurm_node_name ?? node.alias;
}

function countNodes(count: number): string {
  return count === 1 ? '1 node' : `${count} nodes`;
}

function warningsOf(plan: ChecksPlan): { warnings?: string[] } {
  return plan.warnings.length === 0 ? {} : { warnings: plan.warnings };
}
