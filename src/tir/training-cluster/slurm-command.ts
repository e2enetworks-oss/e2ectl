// The slurm-config, partition and log commands.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { Run } from './command.js';
import { TirTrainingClusterSlurmService } from './slurm-service.js';

const FORCE_HELP = 'Skip the confirmation prompt.';

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function addSlurmCommands(
  command: Command,
  service: TirTrainingClusterSlurmService,
  run: Run
): void {
  const slurmConfig = new Command('slurm-config').description(
    "A cluster's Slurm configuration: extra slurm.conf settings, prolog and epilog scripts, partitions and the default partition."
  );
  addTirContextOptions(
    slurmConfig
      .command('get <clusterId>')
      .description('Show the saved Slurm configuration.')
  ).action(
    run((clusterId: string, options: object) =>
      service.slurmConfigGet(clusterId, options)
    )
  );
  addTirContextOptions(
    slurmConfig
      .command('update <clusterId>')
      .description(
        'Apply a Slurm configuration to a running cluster. Fields the file leaves out keep their value; partitions replace the saved list.'
      )
      .requiredOption(
        '--slurm-config-file <path>',
        'The configuration as JSON, like the item of slurm-config get --json; - reads stdin.'
      )
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<
          TirTrainingClusterSlurmService['slurmConfigUpdate']
        >[1]
      ) => service.slurmConfigUpdate(clusterId, options)
    )
  );
  command.addCommand(slurmConfig);

  const partition = new Command('partition').description(
    'Slurm partitions of a running cluster. Each change rewrites slurm.conf; running jobs keep running.'
  );
  addTirContextOptions(
    partition
      .command('list <clusterId>')
      .description(
        "List the partitions: Slurm's live ones, the platform's, and saved ones Slurm does not show."
      )
  ).action(
    run((clusterId: string, options: object) =>
      service.partitionList(clusterId, options)
    )
  );
  for (const verb of ['add', 'update'] as const) {
    const sub = partition
      .command(`${verb} <clusterId>`)
      .description(
        verb === 'add'
          ? 'Add a partition (up to 20).'
          : 'Change a partition. A partition is renamed by removing it and adding it again.'
      )
      .requiredOption('--name <name>', 'Partition name.');
    const nodeHelp =
      'Slurm node, like slinky-0 or slinky-[0-3]; ALL for every node. Repeat for more.';
    if (verb === 'add') {
      sub.requiredOption('--node-name <name>', nodeHelp, collect);
    } else {
      sub.option(
        '--node-name <name>',
        `${nodeHelp} Replaces the list.`,
        collect
      );
    }
    sub
      .option(
        '--state <state>',
        `UP, DOWN, DRAIN or INACTIVE${verb === 'add' ? ' (default UP)' : ''}.`
      )
      .option(
        '--max-time <time>',
        `Longest job, like 24:00:00 or UNLIMITED${verb === 'add' ? ' (the default)' : ''}.`
      )
      .option('--default-time <time>', 'Time limit of a job that sets none.')
      .option(
        '--extra-config <text>',
        'Extra Slurm partition options, one Key=Value per line (DefCpuPerGPU, AllowGroups, ...).'
      )
      .option('--default', 'Make it the default partition.')
      .option('--disable', 'Keep it saved but out of slurm.conf.');
    if (verb === 'update') {
      sub
        .option(
          '--no-default',
          'Make the platform partition the default again.'
        )
        .option('--enable', 'Put a disabled partition back in slurm.conf.');
    }
    addTirContextOptions(sub).action(
      run(
        (
          clusterId: string,
          options: Parameters<TirTrainingClusterSlurmService['partitionAdd']>[1]
        ) =>
          verb === 'add'
            ? service.partitionAdd(clusterId, options)
            : service.partitionUpdate(clusterId, options)
      )
    );
  }
  addTirContextOptions(
    partition
      .command('remove <clusterId>')
      .description(
        'Remove a partition. Queued jobs that name it will not be scheduled.'
      )
      .requiredOption('--name <name>', 'Partition name.')
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<
          TirTrainingClusterSlurmService['partitionRemove']
        >[1]
      ) => service.partitionRemove(clusterId, options)
    )
  );
  command.addCommand(partition);

  const log = new Command('log').description(
    'Training cluster logs: the output of its login and worker replicas.'
  );
  addTirContextOptions(
    log
      .command('list <clusterId>')
      .description(
        "Print one replica's log, the first unless --replica-name names one."
      )
      .option(
        '--replica-name <name>',
        'Login or worker replica, like slurm-login or worker-0.'
      )
      .option(
        '--lines <n|all>',
        'The last n lines, or all of them (default 1000).'
      )
      .option('--seconds <n>', 'The lines from the last n seconds, instead.')
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterSlurmService['logList']>[1]
      ) => service.logList(clusterId, options)
    )
  );
  command.addCommand(log);
}
