import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import {
  addAlertCommands,
  addSshKeyCommands,
  addStorageCommands,
  addVpcCommands,
  addVpcIpCommands
} from './attach-command.js';
import { TirTrainingClusterAttachService } from './attach-service.js';
import { POST_COMMIT_BEHAVIORS } from './billing.js';
import { noChangeNote, renderTirTrainingClusterResult } from './formatter.js';
import { buildHealthCheckCommand } from './health-check-command.js';
import { PRESET_NAMES } from './health-check-selection.js';
import { buildLoginCommand } from './login-command.js';
import { addMetricCommands, addNodeAndJobCommands } from './node-command.js';
import { TirTrainingClusterNodeService } from './node-service.js';
import {
  RESTART_SCOPES,
  TirTrainingClusterService,
  type TirTrainingClusterServiceDependencies
} from './service.js';
import { addSlurmCommands } from './slurm-command.js';
import { TirTrainingClusterSlurmService } from './slurm-service.js';
import type { TirTrainingClusterCommandResult } from './types.js';
import { TRAINING_CLUSTER_DEFAULT_WAIT_TIMEOUT } from './wait.js';
import { collect, FORCE_HELP } from './command-flags.js';

interface GlobalOptions {
  json?: boolean;
}

const WAIT_TIMEOUT_HELP = 'How long --wait waits, like 30s, 10m or 1h30m.';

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
  const attachService = new TirTrainingClusterAttachService(dependencies);
  const nodeService = new TirTrainingClusterNodeService(dependencies);
  const slurmService = new TirTrainingClusterSlurmService(dependencies);
  const command = new Command('training-cluster').description(
    'Manage TIR training clusters: GPU nodes with a managed Slurm scheduler. You SSH to the login node and submit jobs with sbatch.'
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
    'Show help for a training-cluster command'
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
  addSshKeyCommands(command, attachService, run);
  addNodeAndJobCommands(command, nodeService, run);
  for (const type of ['sfs', 'pfs', 'dataset'] as const) {
    addStorageCommands(command, attachService, run, type);
  }
  addSlurmCommands(command, slurmService, run);
  addMetricCommands(command, nodeService, run);
  addNetworkCommands(command, service, run);
  addVpcCommands(command, attachService, run);
  addVpcIpCommands(command, attachService, run);
  addAlertCommands(command, attachService, run);
  command.addCommand(buildLoginCommand(runtime, dependencies));
  command.addCommand(buildHealthCheckCommand(runtime, dependencies));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

export type Run = <TArgs extends unknown[]>(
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
        "Create a training cluster. Needs an SSH key and at least one SFS, which holds each user's home directory. On a free-credit account, the cluster is deleted if your credits go negative."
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
          'What happens at the end of the committed term. delete: the cluster is deleted at the end of the term. Default: auto-renew; on a plan that cannot renew, hourly when a matching hourly plan exists, else delete.'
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
        'One of your SSH keys (ssh-key list). Repeat for more. The keys log in as the admin user on image versions that have one, else as root.',
        collect
      )
      .option(
        '--security-group-id <id>',
        "Security group with port 22 open (default: the project's SSH security group)."
      )
      .option(
        '--sfs-id <id:path>',
        'Mount an SFS at a path, like 77:/shared. Repeat for more. At least one is required.',
        collect,
        []
      )
      .option(
        '--home-sfs-id <id>',
        "SFS that holds each user's home directory: one of the --sfs-id ids (default: the first --sfs-id)."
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
          'What happens at the end of the committed term. Default: auto-renew; on a plan that cannot renew, hourly when a matching hourly plan exists, else delete.'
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
    "A running cluster's reserved public IPs. Reserve one with reserved-ip reserve."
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
