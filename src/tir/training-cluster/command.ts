import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { buildHealthCheckCommand } from './health-check-command.js';
import { PRESET_NAMES } from './health-check-selection.js';
import { buildLoginCommand } from './login-command.js';
import { noChangeNote, renderTirTrainingClusterResult } from './formatter.js';
import { METRIC_INTERVALS, METRIC_KEYS } from './observe.js';
import {
  POST_COMMIT_BEHAVIORS,
  RESTART_SCOPES,
  TirTrainingClusterService,
  type TirTrainingClusterServiceDependencies,
  TRAINING_CLUSTER_DEFAULT_WAIT_TIMEOUT
} from './service.js';
import type {
  TirTrainingClusterCommandResult,
  TirTrainingClusterStorageType,
  TirTrainingClusterVpcOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

const WAIT_TIMEOUT_HELP = 'How long --wait waits, like 30s, 10m or 1h30m.';
const FORCE_HELP = 'Skip the confirmation prompt.';

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function buildTirTrainingClusterCommand(runtime: CliRuntime): Command {
  const dependencies: TirTrainingClusterServiceDependencies = {
    confirm: (message) => runtime.confirm(message),
    createTirDatasetClient: (credentials) =>
      runtime.createTirDatasetClient(credentials),
    createTirPfsClient: (credentials) =>
      runtime.createTirPfsClient(credentials),
    createTirPrivateClusterClient: (credentials) =>
      runtime.createTirPrivateClusterClient(credentials),
    createTirReservedIpClient: (credentials) =>
      runtime.createTirReservedIpClient(credentials),
    createTirVpcClient: (credentials) =>
      runtime.createTirVpcClient(credentials),
    createTirSecurityGroupClient: (credentials) =>
      runtime.createTirSecurityGroupClient(credentials),
    createTirSfsClient: (credentials) =>
      runtime.createTirSfsClient(credentials),
    createTirSshKeyClient: (credentials) =>
      runtime.createTirSshKeyClient(credentials),
    createTirTrainingClusterClient: (credentials) =>
      runtime.createTirTrainingClusterClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    prompt: (message) => runtime.prompt(message),
    store: runtime.store
  };
  const service = new TirTrainingClusterService(dependencies);
  const command = new Command('training-cluster').description(
    'Manage TIR training clusters: GPU nodes with a managed Slurm scheduler. You SSH to the login node as root and submit jobs with sbatch.'
  );
  const write = (
    result: TirTrainingClusterCommandResult,
    commandInstance: Command
  ) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    const note = noChangeNote(result);
    if (note !== undefined) {
      runtime.stderr.write(`${note}\n`);
    }
    // --json carries warnings in the document; people read them here.
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirTrainingClusterResult(result, json));
  };
  const run =
    <TArgs extends unknown[]>(
      handler: (...args: TArgs) => Promise<TirTrainingClusterCommandResult>
    ) =>
    async (...args: [...TArgs, Command]) => {
      const commandInstance = args[args.length - 1] as Command;
      write(await handler(...(args.slice(0, -1) as TArgs)), commandInstance);
    };

  command.helpCommand(
    'help [command]',
    'Show help for a tir training-cluster command'
  );

  const plan = new Command('plan').description('Training cluster plans.');
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List GPU plans for training clusters, with per-node prices and free nodes.'
      )
  ).action(run((options: object) => service.planList(options)));
  command.addCommand(plan);

  const image = new Command('image').description('Training cluster images.');
  addTirContextOptions(
    image
      .command('list')
      .description('List the Slurm images and versions a cluster can run.')
  ).action(run((options: object) => service.imageList(options)));
  command.addCommand(image);

  addTirContextOptions(
    command
      .command('list')
      .description('List the training clusters in this project and location.')
  ).action(run((options: object) => service.list(options)));

  addTirContextOptions(
    command
      .command('get <clusterId>')
      .description('Show one training cluster and how to connect to it.')
  ).action(
    run((clusterId: string, options: object) => service.get(clusterId, options))
  );

  addCreateCommand(command, service, run);
  addLifecycleCommands(command, service, run);
  addSshKeyCommands(command, service, run);
  addNodeAndJobCommands(command, service, run);
  for (const type of ['sfs', 'pfs', 'dataset'] as const) {
    addStorageCommands(command, service, run, type);
  }
  addSlurmCommands(command, service, run);
  addMetricCommands(command, service, run);
  addNetworkCommands(command, service, run);
  addVpcCommands(command, service, run);
  addVpcIpCommands(command, service, run);
  addAlertCommands(command, service, run);
  command.addCommand(buildLoginCommand(runtime, dependencies));
  command.addCommand(buildHealthCheckCommand(runtime, dependencies));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

type Run = <TArgs extends unknown[]>(
  handler: (...args: TArgs) => Promise<TirTrainingClusterCommandResult>
) => (...args: [...TArgs, Command]) => Promise<void>;

function addCreateCommand(
  command: Command,
  service: TirTrainingClusterService,
  run: Run
): void {
  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create a training cluster. Needs an SSH key and at least one SFS, PFS or dataset mount. On a free-credit account, the cluster is deleted if your credits go negative.'
      )
      .requiredOption(
        '--name <name>',
        'Name: up to 50 lowercase letters, digits and dashes, starting with a letter. Unique in the project across locations.'
      )
      .option(
        '--plan-id <id>',
        `Hourly plan id from \`${formatTirCommand('training-cluster plan list')}\`, for hourly billing.`
      )
      .addOption(
        new Option(
          '--billing-type <type>',
          'How the plan is billed (default: hourly).'
        ).choices(['hourly', 'committed'])
      )
      .option(
        '--committed-plan-id <id>',
        `Committed plan id from \`${formatTirCommand('training-cluster plan list')}\`.`
      )
      .addOption(
        new Option(
          '--post-commit-behavior <behavior>',
          'What happens at the end of the committed term. delete: the cluster is deleted at the end of the term. Default: auto-renew; on an IndiaAI plan, hourly when a standard hourly plan exists, else delete.'
        ).choices(POST_COMMIT_BEHAVIORS)
      )
      .option(
        '--private-cluster-id <privateClusterId>',
        `Run on this private cluster from \`${formatTirCommand('private-cluster list')}\` instead of a plan; the current project must hold nodes of it. Its plan covers the compute.`
      )
      .option(
        '--local-storage-id <id>',
        `Local storage of a private cluster node, from \`${formatTirCommand('private-cluster node list')}\`. Repeat once per node.`,
        collect
      )
      .option(
        '--nodes <n>',
        "Number of nodes, up to the plan's Free Nodes or the private cluster's free nodes.",
        '1'
      )
      .requiredOption(
        '--image-version-id <id>',
        'Version ID from training-cluster image list.'
      )
      .requiredOption(
        '--ssh-key-id <id>',
        'One of your SSH keys (tir ssh-key list). Repeat for more.',
        collect
      )
      .option(
        '--security-group-id <id>',
        "Security group with port 22 open (default: the project's SSH security group)."
      )
      .option(
        '--sfs-id <id:path>',
        'Mount an SFS at a path, like 77:/shared. Repeat for more.',
        collect,
        []
      )
      .option(
        '--pfs-id <id:path>',
        'Mount a PFS (Delhi only) at a path, like 88:/pfs. Repeat for more.',
        collect,
        []
      )
      .option(
        '--dataset-id <id:path>',
        'Mount an object-storage dataset read-only at a path, like 66:/data. Repeat for more.',
        collect,
        []
      )
      .option(
        '--lifecycle-script-file <path>',
        'Script to run on the nodes as they start; - reads stdin.'
      )
      .option(
        '--slurm-config-file <path>',
        'Slurm configuration as JSON (extra slurm.conf, prolog and epilog scripts), like the item of slurm-config get --json without partitions; - reads stdin.'
      )
      .addOption(
        new Option(
          '--health-check-preset <preset>',
          'Check every node with this group of checks before the cluster is Running (training-cluster health-check list). Default: no checks.'
        ).choices(PRESET_NAMES)
      )
      .option(
        '--health-check <check>',
        'Check every node with this check before the cluster is Running, as <check> or <check>:<duration>, with a name and duration from training-cluster health-check list. Repeat for more.',
        collect
      )
      .option('--wait', 'Wait until every worker has joined (status running).')
      .option(
        '--wait-timeout <duration>',
        WAIT_TIMEOUT_HELP,
        TRAINING_CLUSTER_DEFAULT_WAIT_TIMEOUT
      )
      .option(
        '--force',
        'Skip the confirmation prompt for a committed (prepaid) cluster.'
      )
      .addHelpText(
        'after',
        `\nExamples:\n  ${formatTirCommand('training-cluster create --name llm-train-a --plan-id <plan-id> --nodes 2 --image-version-id <image-version-id> --ssh-key-id <ssh-key-id> --sfs-id <sfs-id>:/shared --wait')}\n  ${formatTirCommand('training-cluster create --name llm-train-b --private-cluster-id <private-cluster-id> --nodes 2 --image-version-id <image-version-id> --ssh-key-id <ssh-key-id> --sfs-id <sfs-id>:/shared --wait')}\nFind <plan-id> with ${formatTirCommand('training-cluster plan list')}, <image-version-id> with ${formatTirCommand('training-cluster image list')}, <ssh-key-id> with ${formatTirCommand('ssh-key list')} and <sfs-id> with ${formatTirCommand('sfs list')}.\n`
      )
  ).action(
    run((options: Parameters<TirTrainingClusterService['create']>[0]) =>
      service.create(options)
    )
  );
}

function addLifecycleCommands(
  command: Command,
  service: TirTrainingClusterService,
  run: Run
): void {
  addTirContextOptions(
    command
      .command('delete <clusterId>')
      .description(
        'Delete a training cluster. Returns when the record is gone; mounted storage is kept.'
      )
      .option('--force', FORCE_HELP)
  ).action(
    run((clusterId: string, options: object) =>
      service.delete(clusterId, options)
    )
  );

  addTirContextOptions(
    command
      .command('terminate <clusterId>')
      .description(
        'Stop a training cluster for good: nodes are released and billing stops (a private cluster stays billed). The record stays until you delete it.'
      )
      .option('--force', FORCE_HELP)
      .option('--wait', 'Wait until it is terminated.')
      .option(
        '--wait-timeout <duration>',
        WAIT_TIMEOUT_HELP,
        TRAINING_CLUSTER_DEFAULT_WAIT_TIMEOUT
      )
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['terminate']>[1]
      ) => service.terminate(clusterId, options)
    )
  );

  addTirContextOptions(
    command
      .command('scale <clusterId>')
      .description(
        'Change the node count of a running cluster on hourly billing or a private cluster. Always asks first; going up shows the price. Going down needs the nodes to remove (from node list).'
      )
      .requiredOption('--nodes <n>', 'The new total number of nodes.')
      .option(
        '--remove-node-name <name>',
        'A node to remove when going down, like e2e_node_1004. Repeat for each.',
        collect,
        []
      )
      .option('--force', FORCE_HELP)
      .option('--wait', 'Wait until every worker is ready.')
      .option(
        '--wait-timeout <duration>',
        WAIT_TIMEOUT_HELP,
        TRAINING_CLUSTER_DEFAULT_WAIT_TIMEOUT
      )
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['scale']>[1]
      ) => service.scale(clusterId, options)
    )
  );

  addTirContextOptions(
    command
      .command('restart <clusterId>')
      .description(
        'Restart a running cluster: all of it, its workers, or its login service.'
      )
      .addOption(
        new Option('--scope <scope>', 'What to restart.')
          .choices(RESTART_SCOPES)
          .default('cluster')
      )
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['restart']>[1]
      ) => service.restart(clusterId, options)
    )
  );

  addTirContextOptions(
    command
      .command('reconfigure <clusterId>')
      .description(
        "Apply the cluster's saved settings to it again (the console's Reconfigure Cluster), from Creating until Running."
      )
      .option('--force', FORCE_HELP)
  ).action(
    run((clusterId: string, options: object) =>
      service.reconfigure(clusterId, options)
    )
  );

  addTirContextOptions(
    command
      .command('update <clusterId>')
      .description(
        'Change the image of a running cluster, or convert a running hourly cluster to committed billing. One change per call.'
      )
      .option(
        '--image-version-id <id>',
        'New image version from training-cluster image list; nodes restart in turn.'
      )
      .addOption(
        new Option(
          '--billing-type <type>',
          'committed: convert to committed billing.'
        ).choices(['hourly', 'committed'])
      )
      .option(
        '--committed-plan-id <id>',
        `Committed plan id from \`${formatTirCommand('training-cluster plan list')}\`.`
      )
      .addOption(
        new Option(
          '--post-commit-behavior <behavior>',
          'What happens at the end of the committed term. Default: auto-renew; on an IndiaAI plan, hourly when a standard hourly plan exists, else delete.'
        ).choices(POST_COMMIT_BEHAVIORS)
      )
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['update']>[1]
      ) => service.update(clusterId, options)
    )
  );
}

function addSshKeyCommands(
  command: Command,
  service: TirTrainingClusterService,
  run: Run
): void {
  const sshKey = new Command('ssh-key').description(
    'Add or remove SSH keys on a running training cluster.'
  );
  for (const side of ['attach', 'detach'] as const) {
    const sideCommand = sshKey
      .command(`${side} <clusterId>`)
      .description(
        side === 'attach'
          ? 'Add your SSH keys. Keys other members added stay.'
          : 'Remove SSH keys. At least one must stay.'
      )
      .requiredOption(
        '--ssh-key-id <id>',
        'SSH key id. Repeat for more.',
        collect
      );
    // Attach does not ask, so it takes no --force.
    if (side === 'detach') {
      sideCommand.option('--force', FORCE_HELP);
    }
    addTirContextOptions(sideCommand).action(
      run(
        (
          clusterId: string,
          options: Parameters<TirTrainingClusterService['sshKeyAttach']>[1]
        ) =>
          side === 'attach'
            ? service.sshKeyAttach(clusterId, options)
            : service.sshKeyDetach(clusterId, options)
      )
    );
  }
  command.addCommand(sshKey);
}

function addNodeAndJobCommands(
  command: Command,
  service: TirTrainingClusterService,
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
        options: Parameters<TirTrainingClusterService['nodeReboot']>[1]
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

function addStorageCommands(
  command: Command,
  service: TirTrainingClusterService,
  run: Run,
  type: TirTrainingClusterStorageType
): void {
  const label = { dataset: 'datasets', pfs: 'PFS (Delhi only)', sfs: 'SFS' }[
    type
  ];
  const flag = `--${type}-id`;
  const group = new Command(type).description(
    `${label[0]!.toUpperCase()}${label.slice(1)} mounted on a running training cluster.`
  );

  addTirContextOptions(
    group.command('list <clusterId>').description(`List the mounted ${label}.`)
  ).action(
    run((clusterId: string, options: object) =>
      service.storageList(type, clusterId, options)
    )
  );
  addTirContextOptions(
    group
      .command('attach <clusterId>')
      .description(`Mount ${label}${type === 'dataset' ? ' (read-only)' : ''}.`)
      .requiredOption(
        `${flag} <id:path>`,
        'Id and mount path, like 77:/mnt/data. Repeat for more.',
        collect
      )
  ).action(
    run((clusterId: string, options: object) =>
      service.storageAttach(type, clusterId, options)
    )
  );
  addTirContextOptions(
    group
      .command('detach <clusterId>')
      .description(`Unmount ${label}. At least one storage must stay mounted.`)
      .requiredOption(`${flag} <id>`, 'Id. Repeat for more.', collect)
      .option('--force', FORCE_HELP)
  ).action(
    run((clusterId: string, options: object) =>
      service.storageDetach(type, clusterId, options)
    )
  );
  command.addCommand(group);
}

function addSlurmCommands(
  command: Command,
  service: TirTrainingClusterService,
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
        options: Parameters<TirTrainingClusterService['slurmConfigUpdate']>[1]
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
          options: Parameters<TirTrainingClusterService['partitionAdd']>[1]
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
        options: Parameters<TirTrainingClusterService['partitionRemove']>[1]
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
        options: Parameters<TirTrainingClusterService['logList']>[1]
      ) => service.logList(clusterId, options)
    )
  );
  command.addCommand(log);
}

function addMetricCommands(
  command: Command,
  service: TirTrainingClusterService,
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
        options: Parameters<TirTrainingClusterService['metricList']>[1]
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
        options: Parameters<TirTrainingClusterService['metricGet']>[1]
      ) => service.metricGet(clusterId, options)
    )
  );
  command.addCommand(metric);
}

function addNetworkCommands(
  command: Command,
  service: TirTrainingClusterService,
  run: Run
): void {
  const securityGroup = new Command('security-group').description(
    "A running cluster's security groups; their inbound rules are its open ports."
  );
  addTirContextOptions(
    securityGroup
      .command('list <clusterId>')
      .description('List the security groups attached to a cluster.')
  ).action(
    run((clusterId: string, options: object) =>
      service.securityGroupList(clusterId, options)
    )
  );
  addTirContextOptions(
    securityGroup
      .command('attach <clusterId>')
      .description(
        'Attach up to five security groups. After a failure, reports which landed.'
      )
      .requiredOption(
        '--security-group-id <id>',
        `Security group from ${formatTirCommand('security-group list')}. Repeat for up to five.`,
        collect
      )
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['securityGroupAttach']>[1]
      ) => service.securityGroupAttach(clusterId, options)
    )
  );
  addTirContextOptions(
    securityGroup
      .command('detach <clusterId>')
      .description('Detach security groups. At least one must stay.')
      .requiredOption(
        '--security-group-id <id>',
        'Attached security group id. Repeat for more.',
        collect
      )
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['securityGroupDetach']>[1]
      ) => service.securityGroupDetach(clusterId, options)
    )
  );
  command.addCommand(securityGroup);

  const reservedIp = new Command('reserved-ip').description(
    "A running cluster's reserved public IPs. Reserve one with tir reserved-ip reserve."
  );
  addTirContextOptions(
    reservedIp
      .command('attach <clusterId>')
      .description(
        'Attach an available reserved IP from this project and location.'
      )
      .requiredOption(
        '--reserved-ip-id <id>',
        `Available IP from ${formatTirCommand('reserved-ip list')}.`
      )
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['reservedIpAttach']>[1]
      ) => service.reservedIpAttach(clusterId, options)
    )
  );
  addTirContextOptions(
    reservedIp
      .command('detach <clusterId>')
      .description(
        'Detach a reserved IP; it stays reserved and billed. The cluster must keep one public IP.'
      )
      .requiredOption(
        '--reserved-ip-id <id>',
        `Attached reserved IP id from \`${formatTirCommand('reserved-ip list')}\`.`
      )
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['reservedIpDetach']>[1]
      ) => service.reservedIpDetach(clusterId, options)
    )
  );
  command.addCommand(reservedIp);
}

function addVpcCommands(
  command: Command,
  service: TirTrainingClusterService,
  run: Run
): void {
  const vpc = new Command('vpc').description(
    "Put the cluster's login node on a TIR VPC, or take it off."
  );
  addTirContextOptions(
    vpc
      .command('get <clusterId>')
      .description("Show the cluster's VPC and the login node's address on it.")
  ).action(
    run((clusterId: string, options: object) =>
      service.vpcGet(clusterId, options)
    )
  );
  addTirContextOptions(
    vpc
      .command('attach <clusterId>')
      .description(
        'Put the login node on a VPC, replacing the one it is on. Asks first: the login node restarts.'
      )
      .requiredOption(
        '--vpc-id <id>',
        `VPC from \`${formatTirCommand('vpc list')}\`.`
      )
      .option('--force', FORCE_HELP)
  ).action(
    run((clusterId: string, options: TirTrainingClusterVpcOptions) =>
      service.vpcAttach(clusterId, options)
    )
  );
  addTirContextOptions(
    vpc
      .command('detach <clusterId>')
      .description(
        'Take the login node off its VPC. Asks first: the login node restarts.'
      )
      .requiredOption('--vpc-id <id>', 'VPC the cluster is on.')
      .option('--force', FORCE_HELP)
  ).action(
    run((clusterId: string, options: TirTrainingClusterVpcOptions) =>
      service.vpcDetach(clusterId, options)
    )
  );
  command.addCommand(vpc);
}

function addVpcIpCommands(
  command: Command,
  service: TirTrainingClusterService,
  run: Run
): void {
  const vpcIp = new Command('vpc-ip').description(
    'A VPC IP attached to the cluster earlier. New connections use training-cluster vpc.'
  );
  addTirContextOptions(
    vpcIp
      .command('list <clusterId>')
      .description('Show the VPC IP attached to a cluster and its connection.')
  ).action(
    run((clusterId: string, options: object) =>
      service.vpcIpList(clusterId, options)
    )
  );
  addTirContextOptions(
    vpcIp
      .command('detach <clusterId>')
      .description(
        'Detach the VPC IP; the cluster loses its VPC connection and the IP stays reserved.'
      )
      .requiredOption('--vpc-ip-id <id>', 'Attached VPC IP id.')
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['vpcIpDetach']>[1]
      ) => service.vpcIpDetach(clusterId, options)
    )
  );
  command.addCommand(vpcIp);
}

function addAlertCommands(
  command: Command,
  service: TirTrainingClusterService,
  run: Run
): void {
  const alert = new Command('alert').description(
    'Alert rules on a running cluster. Create one with tir alert create.'
  );
  addTirContextOptions(
    alert
      .command('list <clusterId>')
      .description('List the alert rules attached to a cluster.')
  ).action(
    run((clusterId: string, options: object) =>
      service.alertList(clusterId, options)
    )
  );
  addTirContextOptions(
    alert
      .command('attach <clusterId>')
      .description(
        'Attach alert rules. After a failure, reports which were attached.'
      )
      .requiredOption(
        '--alert-id <id>',
        `Alert rule from \`${formatTirCommand('alert list --resource-type training-cluster')}\`. Repeat for several.`,
        collect
      )
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['alertAttach']>[1]
      ) => service.alertAttach(clusterId, options)
    )
  );
  addTirContextOptions(
    alert
      .command('detach <clusterId>')
      .description('Detach alert rules from a cluster; the rules are kept.')
      .requiredOption(
        '--alert-id <id>',
        'Attached alert rule id. Repeat for several.',
        collect
      )
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterService['alertDetach']>[1]
      ) => service.alertDetach(clusterId, options)
    )
  );
  command.addCommand(alert);
}
