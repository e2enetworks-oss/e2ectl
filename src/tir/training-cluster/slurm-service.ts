// The Slurm configuration, partitions and replica logs of a training
// cluster.
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizeRequiredString } from '../../core/normalize.js';
import { assertClusterId } from './checks.js';
import { JOB_STATUSES, RUNNING } from './constants.js';
import {
  act,
  call,
  type Context,
  contextFor,
  isCluster,
  read,
  readGated
} from './context.js';
import { slurmWriteError, tcCommand, usageError } from './errors.js';
import * as observe from './observe.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import {
  adoptLivePartitions,
  assertNodes,
  assertPartitionName,
  assertState,
  findPartition,
  isPlatformPartition,
  normalizeSlurmConfig,
  parseNodeList,
  partitionItems,
  readSlurmConfig,
  sameSlurmConfig,
  toLogLines,
  withResolvedDefault
} from './slurm.js';
import type {
  TirTrainingClusterApiItem,
  TirTrainingClusterContextOptions,
  TirTrainingClusterLogListResult,
  TirTrainingClusterLogOptions,
  TirTrainingClusterPartitionChangeResult,
  TirTrainingClusterPartitionListResult,
  TirTrainingClusterPartitionOptions,
  TirTrainingClusterPartitionRemoveResult,
  TirTrainingClusterSlurmConfig,
  TirTrainingClusterSlurmConfigGetResult,
  TirTrainingClusterSlurmConfigOptions,
  TirTrainingClusterSlurmConfigUpdateResult,
  TirTrainingClusterSlurmPartition
} from './types.js';

// On this version, a Slurm configuration change restarts the controller.
const CHART_RECREATES_CONTROLLER = '1.0.2';

export class TirTrainingClusterSlurmService {
  constructor(
    private readonly dependencies: TirTrainingClusterServiceDependencies
  ) {}

  // ---- Slurm configuration and partitions ----

  async slurmConfigGet(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterSlurmConfigGetResult> {
    const id = assertClusterId(clusterId);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await read(context, id);
    return {
      action: 'slurm-config-get',
      item: normalizeSlurmConfig(cluster.slurm_config),
      training_cluster_id: id
    };
  }

  // Fields the file leaves out keep their saved value, so a partial file
  // never clears the rest.
  async slurmConfigUpdate(
    clusterId: string,
    options: TirTrainingClusterSlurmConfigOptions
  ): Promise<TirTrainingClusterSlurmConfigUpdateResult> {
    const id = assertClusterId(clusterId);
    const changes = await readSlurmConfig(options.slurmConfigFile);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await readGated(
      context,
      id,
      RUNNING,
      'Changing the Slurm configuration'
    );
    const current = normalizeSlurmConfig(cluster.slurm_config);
    const next = normalizeSlurmConfig({ ...current, ...changes });
    const result = {
      action: 'slurm-config-update' as const,
      cancelled: false,
      changed: false,
      item: current,
      training_cluster_id: id
    };
    if (sameSlurmConfig(current, next)) {
      return result;
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Apply this Slurm configuration to training cluster ${cluster.name} (${id})? ${reloadEffect(cluster)}`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    return {
      ...result,
      changed: true,
      item: await this.writeSlurmConfig(context, id, next)
    };
  }

  async partitionList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterPartitionListResult> {
    const id = assertClusterId(clusterId);
    const context = await contextFor(this.dependencies, options, id);
    const { config, live, nodes } = await this.partitionState(context, id);
    return {
      action: 'partition-list',
      items: partitionItems(live, config, nodes),
      training_cluster_id: id
    };
  }

  async partitionAdd(
    clusterId: string,
    options: TirTrainingClusterPartitionOptions
  ): Promise<TirTrainingClusterPartitionChangeResult> {
    const id = assertClusterId(clusterId);
    const name = normalizeRequiredString(
      options.name,
      'Partition name',
      '--name'
    );
    const partition = {
      ...applyPartitionFlags({ name, nodes: [] }, options),
      name
    };
    const context = await contextFor(this.dependencies, options, id);
    const { cluster, config, nodes } = await this.partitionState(context, id);
    assertPartitionName(config, name);
    assertNodes(partition.nodes, nodes);

    const next = {
      ...config,
      default_partition:
        options.default === true ? name : config.default_partition,
      partitions: [...config.partitions, partition]
    };
    // The partition as sent: the reply may not carry the configuration.
    await this.writeSlurmConfig(context, id, next);
    return {
      action: 'partition-add',
      changed: true,
      item: savedPartition(withResolvedDefault(next), name),
      training_cluster_id: id,
      ...controllerWarning(cluster)
    };
  }

  async partitionUpdate(
    clusterId: string,
    options: TirTrainingClusterPartitionOptions
  ): Promise<TirTrainingClusterPartitionChangeResult> {
    const id = assertClusterId(clusterId);
    const name = normalizeRequiredString(
      options.name,
      'Partition name',
      '--name'
    );
    const flags = [
      options.nodeName,
      options.state,
      options.maxTime,
      options.defaultTime,
      options.default,
      options.enable,
      options.disable,
      options.extraConfig
    ];
    if (flags.every((flag) => flag === undefined)) {
      throw usageError(
        'Pass at least one change.',
        'Use --node-name, --state, --max-time, --default-time, --extra-config, --default, --no-default, --enable or --disable.'
      );
    }
    const context = await contextFor(this.dependencies, options, id);
    const { cluster, config, nodes } = await this.partitionState(context, id);
    const index = assertSavedPartition(config, name, id);
    const before = config.partitions[index]!;
    const after = applyPartitionFlags(before, options);
    if (options.nodeName !== undefined) {
      assertNodes(after.nodes, nodes);
    }

    const isDefault =
      config.default_partition.toLowerCase() === before.name.toLowerCase();
    const next = {
      ...config,
      default_partition:
        options.default === true
          ? before.name
          : options.default === false && isDefault
            ? ''
            : config.default_partition,
      partitions: config.partitions.map((partition, at) =>
        at === index ? after : partition
      )
    };
    const result = {
      action: 'partition-update' as const,
      changed: false,
      item: savedPartition(withResolvedDefault(config), before.name),
      training_cluster_id: id
    };
    if (
      sameSlurmConfig(withResolvedDefault(config), withResolvedDefault(next))
    ) {
      return result;
    }

    await this.writeSlurmConfig(context, id, next);
    return {
      ...result,
      changed: true,
      item: savedPartition(withResolvedDefault(next), before.name),
      ...controllerWarning(cluster)
    };
  }

  async partitionRemove(
    clusterId: string,
    options: TirTrainingClusterPartitionOptions
  ): Promise<TirTrainingClusterPartitionRemoveResult> {
    const id = assertClusterId(clusterId);
    const name = normalizeRequiredString(
      options.name,
      'Partition name',
      '--name'
    );
    const context = await contextFor(this.dependencies, options, id);
    const { cluster, config } = await this.partitionState(context, id);
    const index = assertSavedPartition(config, name, id);
    const saved = config.partitions[index]!;
    const result = {
      action: 'partition-remove' as const,
      cancelled: false,
      name: saved.name,
      training_cluster_id: id,
      waited: false as const
    };

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Remove partition ${saved.name} of training cluster ${cluster.name} (${id})? Running jobs keep running; queued jobs that name it will not be scheduled.${controllerRestarts(cluster)}`,
      'partition name',
      saved.name
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await this.writeSlurmConfig(context, id, {
      ...config,
      partitions: config.partitions.filter((_, at) => at !== index)
    });
    return result;
  }

  // ---- logs ----

  async logList(
    clusterId: string,
    options: TirTrainingClusterLogOptions
  ): Promise<TirTrainingClusterLogListResult> {
    const id = assertClusterId(clusterId);
    const wanted =
      options.replicaName === undefined
        ? undefined
        : normalizeRequiredString(
            options.replicaName,
            'Replica name',
            '--replica-name'
          );
    const filter = observe.readLogFilter(options);
    const context = await contextFor(this.dependencies, options, id);
    await readGated(context, id, JOB_STATUSES, 'The log');
    const pods = await call(context, (c) => c.listPods(id));
    const aliases = pods.map((pod) => pod.alias);
    const result = {
      action: 'log-list' as const,
      lines: [] as string[],
      replica: null,
      replicas: aliases,
      training_cluster_id: id
    };

    // As in the console, the first replica unless one is named.
    const pod =
      wanted === undefined
        ? pods[0]
        : pods.find((candidate) => candidate.alias === wanted);
    if (pod === undefined) {
      if (wanted === undefined) {
        return result;
      }
      throw usageError(
        `Training cluster ${id} has no replica ${wanted}.`,
        aliases.length === 0
          ? 'It reports no replicas yet; try again shortly.'
          : `Pass --replica-name ${aliases.join(', ')}.`
      );
    }

    const data = await call(context, (c) => c.getPodLogs(id, pod.name, filter));
    return { ...result, lines: toLogLines(data), replica: pod.alias };
  }

  // ---- internals ----

  // The saved configuration with the partitions Slurm shows, and the node
  // names a partition may select. Partitions exist only while Running.
  private async partitionState(context: Context, id: number) {
    const cluster = await readGated(
      context,
      id,
      RUNNING,
      'Partition management'
    );
    const live = await call(context, (c) => c.listSlurmPartitions(id));
    const nodes = cluster.slurm_config_nodes ?? [];
    return {
      cluster,
      config: adoptLivePartitions(
        normalizeSlurmConfig(cluster.slurm_config),
        live,
        nodes
      ),
      live,
      nodes
    };
  }

  // The API applies the whole configuration at once and restores the old
  // one if that fails.
  private async writeSlurmConfig(
    context: Context,
    id: number,
    config: TirTrainingClusterSlurmConfig
  ): Promise<TirTrainingClusterSlurmConfig> {
    const sent = withResolvedDefault(config);
    let data: unknown;
    try {
      data = await act(context, id, {
        action: 'update_slurm_config',
        slurm_config: sent
      });
    } catch (error: unknown) {
      throw slurmWriteError(error, id);
    }
    return isCluster(data) && data.slurm_config !== undefined
      ? normalizeSlurmConfig(data.slurm_config)
      : sent;
  }
}

// The flags of partition add and update over a partition.
function applyPartitionFlags(
  partition: Partial<TirTrainingClusterSlurmPartition>,
  options: TirTrainingClusterPartitionOptions
): TirTrainingClusterSlurmPartition {
  if (options.enable === true && options.disable === true) {
    throw usageError(
      'Pass --enable or --disable, not both.',
      'Drop one of them.'
    );
  }
  const base = { ...emptyPartitionFor(partition), ...partition };
  return {
    ...base,
    ...(options.nodeName === undefined
      ? {}
      : { nodes: parseNodeList(options.nodeName) }),
    ...(options.state === undefined
      ? {}
      : { state: assertState(options.state) }),
    ...(options.maxTime === undefined
      ? {}
      : { max_time: options.maxTime.trim() }),
    ...(options.defaultTime === undefined
      ? {}
      : { default_time: options.defaultTime.trim() }),
    ...(options.extraConfig === undefined
      ? {}
      : { extra_config: options.extraConfig }),
    ...(options.enable === true ? { enabled: true } : {}),
    ...(options.disable === true ? { enabled: false } : {})
  };
}

function emptyPartitionFor(
  partition: Partial<TirTrainingClusterSlurmPartition>
): TirTrainingClusterSlurmPartition {
  return normalizeSlurmConfig({
    partitions: [{ ...partition } as TirTrainingClusterSlurmPartition]
  }).partitions[0]!;
}

function assertSavedPartition(
  config: TirTrainingClusterSlurmConfig,
  name: string,
  id: number
): number {
  if (isPlatformPartition(name)) {
    throw usageError(
      `Partition ${name} is managed by the platform and cannot be changed.`,
      `Add your own with ${tcCommand(`partition add ${id} --name <name> --node-name ALL`)}.`
    );
  }
  const index = findPartition(config, name);
  if (index === -1) {
    throw new CliError(`Training cluster ${id} has no partition ${name}.`, {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run ${tcCommand(`partition list ${id}`)}.`
    });
  }
  return index;
}

function savedPartition(
  config: TirTrainingClusterSlurmConfig,
  name: string
): TirTrainingClusterSlurmPartition & { default: boolean } {
  const partition = config.partitions[findPartition(config, name)]!;
  return {
    ...partition,
    default:
      config.default_partition.toLowerCase() === partition.name.toLowerCase()
  };
}

function reloadEffect(cluster: TirTrainingClusterApiItem): string {
  return `Slurm reloads slurm.conf; running jobs keep running and queued jobs use the new settings.${controllerRestarts(cluster)}`;
}

function controllerRestarts(cluster: TirTrainingClusterApiItem): string {
  return cluster.chart_version === CHART_RECREATES_CONTROLLER
    ? ' The controller restarts.'
    : '';
}

// Partition add and update do not ask, so the restart is a warning.
function controllerWarning(cluster: TirTrainingClusterApiItem): {
  warnings?: string[];
} {
  return cluster.chart_version === CHART_RECREATES_CONTROLLER
    ? {
        warnings: [
          `The controller of training cluster ${cluster.id} restarts to apply this change.`
        ]
      }
    : {};
}
