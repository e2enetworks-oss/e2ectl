// The node, job and metric commands.
import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { Run } from './command.js';
import { TirTrainingClusterNodeService } from './node-service.js';
import { METRIC_INTERVALS, METRIC_KEYS } from './observe.js';

const FORCE_HELP = 'Skip the confirmation prompt.';

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function addNodeAndJobCommands(
  command: Command,
  service: TirTrainingClusterNodeService,
  run: Run
): void {
  const node = new Command('node').description('Training cluster nodes.');
  addTirContextOptions(
    node
      .command('list <clusterId>')
      .description('List the nodes, their Slurm state and GPU (XID) errors.')
  ).action(
    run((clusterId: string, options: object) =>
      service.nodeList(clusterId, options)
    )
  );
  addTirContextOptions(
    node
      .command('reboot <clusterId>')
      .description('Reboot a node that reports GPU (XID) errors.')
      .requiredOption(
        '--node-name <name>',
        'Node from node list, like e2e_node_1002.'
      )
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterNodeService['nodeReboot']>[1]
      ) => service.nodeReboot(clusterId, options)
    )
  );
  command.addCommand(node);

  const job = new Command('job').description(
    'Training cluster jobs. Submit and cancel jobs over SSH with sbatch and scancel.'
  );
  addTirContextOptions(
    job
      .command('list <clusterId>')
      .description(
        'List the Slurm queue (refreshed every 15 s). Platform GPU checks are labelled.'
      )
  ).action(
    run((clusterId: string, options: object) =>
      service.jobList(clusterId, options)
    )
  );
  command.addCommand(job);
}

export function addMetricCommands(
  command: Command,
  service: TirTrainingClusterNodeService,
  run: Run
): void {
  const metric = new Command('metric').description(
    'GPU use, memory, temperature and power of the nodes, and job counts.'
  );
  const nodeHelp =
    'Only this node, from node list. Repeat for several (default: every node).';
  addTirContextOptions(
    metric
      .command('list <clusterId>')
      .description(
        'Show every figure of a cluster and its nodes. GPU figures are averages over the last 5 minutes; job and node counts are current.'
      )
      .option(
        '--node-name <name>',
        `${nodeHelp} Also shows each of its GPUs.`,
        collect
      )
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterNodeService['metricList']>[1]
      ) => service.metricList(clusterId, options)
    )
  );
  addTirContextOptions(
    metric
      .command('get <clusterId>')
      .description(
        'Show the latest value of one metric; --json has the series. A GPU metric has one series per node, the average of its GPUs.'
      )
      .addOption(
        new Option('--metric <key>', 'The metric to read.')
          .choices(METRIC_KEYS)
          .makeOptionMandatory()
      )
      .addOption(
        new Option('--interval <interval>', 'The window to read.')
          .choices(METRIC_INTERVALS)
          .default('5m')
      )
      .option('--node-name <name>', `${nodeHelp} GPU metrics only.`, collect)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterNodeService['metricGet']>[1]
      ) => service.metricGet(clusterId, options)
    )
  );
  command.addCommand(metric);
}
