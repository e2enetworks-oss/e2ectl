// Scale: the body that grows or shrinks a cluster, and its checks.
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizeRequiredString } from '../../core/normalize.js';
import { formatAddedCost } from '../api.js';
import { RUNNING } from './constants.js';
import { call, type Context } from './context.js';
import { notRunningError, tcCommand, usageError } from './errors.js';
import { toClusterItem, toNodeItems } from './normalizers.js';
import { onPrivateCluster, privateClusterName } from './private.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import type {
  TirTrainingClusterApiItem,
  TirTrainingClusterItem
} from './types.js';

export function assertUniqueNames(values: string[]): string[] {
  const names = values.map((value) =>
    normalizeRequiredString(value, 'Node name', '--remove-node-name')
  );
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated !== undefined) {
    throw usageError(
      `Node ${repeated} is given more than once.`,
      'Pass each --remove-node-name once.'
    );
  }
  return names;
}

export async function scaleUpBody(
  dependencies: TirTrainingClusterServiceDependencies,
  context: Context,
  item: TirTrainingClusterItem,
  request: {
    added: number;
    force: boolean | undefined;
    removeNames: string[];
  }
): Promise<Record<string, unknown> | undefined> {
  const { added, force, removeNames } = request;
  if (removeNames.length > 0) {
    throw usageError(
      '--remove-node-name is only for scaling down.',
      'Drop --remove-node-name, or pass a --nodes below the current count.'
    );
  }

  // Nodes must be close to the cluster, as the console checks.
  const upgrade = await call(context, (c) => c.getUpgradePlans(item.id));
  const free = upgrade.available_inventory_count ?? 0;
  if (added > free) {
    throw new CliError(
      free === 0
        ? 'No more nodes are free next to this cluster.'
        : `Only ${free} more node${free === 1 ? ' is' : 's are'} free next to this cluster.`,
      {
        code: 'TIR_NO_CAPACITY',
        exitCode: EXIT_CODES.general,
        suggestion:
          free === 0
            ? 'Try later.'
            : `Pass --nodes up to the current count plus ${free}, or try later.`
      }
    );
  }
  const cost = onPrivateCluster(item)
    ? `The added node${added === 1 ? '' : 's'} come${added === 1 ? 's' : ''} from ${privateClusterName(item)}, whose plan already covers ${added === 1 ? 'it' : 'them'}.`
    : formatAddedCost({
        added,
        currency: item.billing.currency,
        price: item.billing.unit_price,
        unit: 'node'
      });
  const confirmed = await confirmUnlessForced(
    dependencies,
    force,
    `Grow training cluster ${item.name} (${item.id}) to ${item.workers.total + added} nodes? ${cost} Continue?`
  );
  return confirmed
    ? { action: 'scale_cluster', additional_nodes: added }
    : undefined;
}

export async function scaleDownBody(
  dependencies: TirTrainingClusterServiceDependencies,
  context: Context,
  cluster: TirTrainingClusterApiItem,
  request: {
    force: boolean | undefined;
    removeNames: string[];
    removed: number;
  }
): Promise<Record<string, unknown> | undefined> {
  const { force, removeNames, removed } = request;
  const id = cluster.id;
  if (removeNames.length !== removed) {
    throw usageError(
      `Going down to that size removes ${removed} node${removed === 1 ? '' : 's'}; name exactly ${removed} with --remove-node-name.`,
      `Run ${tcCommand(`node list ${id}`)} to see the node names.`
    );
  }

  const names = toNodeItems(
    await call(context, (c) => c.getMonitoring(id))
  ).map((node) => node.name);
  const unknown = removeNames.find((name) => !names.includes(name));
  if (unknown !== undefined) {
    throw usageError(
      `${unknown} is not a node of training cluster ${id}.`,
      `Run ${tcCommand(`node list ${id}`)} to see the node names.`
    );
  }

  const confirmed = await confirmUnlessForced(
    dependencies,
    force,
    `Remove ${removeNames.join(', ')} from training cluster ${cluster.name} (${id})? Removing nodes stops the jobs on them and restarts the remaining workers.`
  );
  return confirmed
    ? {
        action: 'scale_down',
        node_alias_names: removeNames,
        scale_down_nodes_count: removed
      }
    : undefined;
}

export function assertScalable(item: TirTrainingClusterItem): void {
  const cluster = { id: item.id, name: item.name, status: item.status };
  if (item.status !== 'running') {
    throw notRunningError(cluster, RUNNING, 'Scaling');
  }
  if (item.billing.billing_type !== 'hourly' && !onPrivateCluster(item)) {
    throw new CliError(
      `Training cluster ${item.name} (${item.id}) is on committed billing. Scaling is available only on hourly billing or a private cluster.`,
      { code: 'TIR_TRAINING_CLUSTER_COMMITTED', exitCode: EXIT_CODES.general }
    );
  }
  if (item.workers.total < 1) {
    throw new CliError(
      `Training cluster ${item.name} (${item.id}) has no workers to scale.`,
      { code: 'TIR_TRAINING_CLUSTER_NO_WORKERS', exitCode: EXIT_CODES.general }
    );
  }
}

export function allWorkersReady(
  cluster: TirTrainingClusterApiItem,
  nodes: number
): boolean {
  const { workers } = toClusterItem(cluster);
  return workers.ready === workers.total && workers.total === nodes;
}
