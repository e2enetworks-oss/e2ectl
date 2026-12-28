import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirPrivateClusterResult } from './formatter.js';
import { POST_COMMIT_BEHAVIORS, TirPrivateClusterService } from './service.js';
import type {
  TirPrivateClusterAllocationOptions,
  TirPrivateClusterCommandResult,
  TirPrivateClusterContextOptions,
  TirPrivateClusterCreateOptions,
  TirPrivateClusterForceOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirPrivateClusterCommand(runtime: CliRuntime): Command {
  const service = new TirPrivateClusterService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirPlanClient: (credentials) =>
      runtime.createTirPlanClient(credentials),
    createTirPrivateClusterClient: (credentials) =>
      runtime.createTirPrivateClusterClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
  const write = (
    result: TirPrivateClusterCommandResult,
    commandInstance: Command
  ) => {
    runtime.stdout.write(
      renderTirPrivateClusterResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  const command = new Command('private-cluster').description(
    'Manage TIR private clusters: dedicated GPU nodes your account rents and shares out to its projects. A private cluster belongs to the account and a location; Owner or Admin creates, deletes and allocates.'
  );
  command.helpCommand(
    'help [command]',
    'Show help for a private-cluster command'
  );

  const plan = new Command('plan').description(
    'Machine types and prices for a private cluster.'
  );
  plan.helpCommand('help [command]', 'Show help for a plan command');
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List the GPU plans a private cluster can use in this location, with free nodes. Committed plan ids and prices are in --json.'
      )
  ).action(async (options: TirPrivateClusterContextOptions, cmd: Command) => {
    write(await service.planList(options), cmd);
  });
  command.addCommand(plan);

  addTirContextOptions(
    command
      .command('list')
      .description('List the private clusters of the account in this location.')
  ).action(async (options: TirPrivateClusterContextOptions, cmd: Command) => {
    write(await service.list(options), cmd);
  });

  addTirContextOptions(
    command
      .command('get <clusterId>')
      .description(
        'Show one private cluster: plan, billing, nodes and how they are allocated to projects.'
      )
  ).action(
    async (
      clusterId: string,
      options: TirPrivateClusterContextOptions,
      cmd: Command
    ) => {
      write(await service.get(clusterId, options), cmd);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create a private cluster of dedicated GPU nodes. Billing starts at once for every node, used or not, until you delete it; nodes cannot be removed later. Asks first; --force skips.'
      )
      .requiredOption(
        '--name <name>',
        'Name, up to 50 characters, unique in the account.'
      )
      .option(
        '--plan-id <id>',
        `Hourly plan id from \`${formatTirCommand('private-cluster plan list')}\`, for hourly billing.`
      )
      .addOption(
        new Option(
          '--billing-type <type>',
          'How the plan is billed (default: hourly).'
        ).choices(['hourly', 'committed'])
      )
      .option(
        '--committed-plan-id <id>',
        `Committed plan id from \`${formatTirCommand('private-cluster plan list --json')}\`; charged up front.`
      )
      .addOption(
        new Option(
          '--post-commit-behavior <behavior>',
          'What happens at the end of the committed term. delete: the private cluster is deleted at the end of the term. Default: auto-renew; on a plan that cannot renew, hourly when a matching hourly plan exists, else delete.'
        ).choices(POST_COMMIT_BEHAVIORS)
      )
      .option(
        '--nodes <n>',
        "Number of nodes, up to the plan's free nodes.",
        '1'
      )
      .option('--force', 'Skip the billing confirmation prompt.')
      .addHelpText(
        'after',
        `\nExamples:\n  ${formatTirCommand('private-cluster create --name gpu-pool --plan-id <plan-id> --nodes 2')}\n  ${formatTirCommand('private-cluster create --name gpu-pool --billing-type committed --committed-plan-id <committed-plan-id> --post-commit-behavior hourly --nodes 2')}\nFind <plan-id> and <committed-plan-id> with ${formatTirCommand('private-cluster plan list --json')}.\n`
      )
  ).action(async (options: TirPrivateClusterCreateOptions, cmd: Command) => {
    write(await service.create(options), cmd);
  });

  const node = new Command('node').description(
    'The private cluster nodes the current project holds.'
  );
  node.helpCommand('help [command]', 'Show help for a node command');
  addTirContextOptions(
    node
      .command('list <clusterId>')
      .description(
        "List the project's nodes of a private cluster: free GPUs, CPU and memory, and each node's local storage for training-cluster create --local-storage-id."
      )
  ).action(
    async (
      clusterId: string,
      options: TirPrivateClusterContextOptions,
      cmd: Command
    ) => {
      write(await service.nodeList(clusterId, options), cmd);
    }
  );
  command.addCommand(node);

  const allocation = new Command('allocation').description(
    "Allocate a private cluster's nodes to projects, or take them back. The project is --project-id, or your configured project."
  );
  allocation.helpCommand(
    'help [command]',
    'Show help for an allocation command'
  );
  addTirContextOptions(
    allocation
      .command('add <clusterId>')
      .description(
        "Allocate more of the cluster's unallocated nodes to the project. No extra charge: the cluster's nodes are already billed."
      )
      .requiredOption('--nodes <n>', 'How many nodes to add.')
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('private-cluster allocation add 31 --nodes 2 --project-id 501')}\n`
      )
  ).action(
    async (
      clusterId: string,
      options: TirPrivateClusterAllocationOptions,
      cmd: Command
    ) => {
      write(await service.allocationAdd(clusterId, options), cmd);
    }
  );
  addTirContextOptions(
    allocation
      .command('remove <clusterId>')
      .description(
        "Return some of the project's free nodes to the cluster. Nodes running services cannot be removed. Billing does not change."
      )
      .requiredOption('--nodes <n>', 'How many nodes to remove.')
  ).action(
    async (
      clusterId: string,
      options: TirPrivateClusterAllocationOptions,
      cmd: Command
    ) => {
      write(await service.allocationRemove(clusterId, options), cmd);
    }
  );
  command.addCommand(allocation);

  addTirContextOptions(
    command
      .command('delete <clusterId>')
      .description(
        'Delete a private cluster once nothing runs on it. Its nodes go back to E2E and billing stops; a committed charge is not refunded.'
      )
      .option(
        '--force',
        'Skip typing the cluster name to confirm. Needed with --json or without a terminal.'
      )
  ).action(
    async (
      clusterId: string,
      options: TirPrivateClusterForceOptions,
      cmd: Command
    ) => {
      write(await service.delete(clusterId, options), cmd);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

// The flags a container, VM or endpoint create takes to run on a private
// cluster instead of a plan.
export function addTirPrivateClusterLaunchOptions(command: Command): Command {
  return command
    .option(
      '--private-cluster-id <privateClusterId>',
      `Run on this private cluster from \`${formatTirCommand('private-cluster list')}\` instead of a plan; the current project must hold nodes of it. Its plan covers the compute. Needs --cpu and --memory.`
    )
    .option('--cpu <n>', 'CPU cores, with --private-cluster-id.')
    .option('--memory <GB>', 'Memory in GB, with --private-cluster-id.')
    .option(
      '--gpu <n>',
      "GPUs of the cluster's type, with --private-cluster-id (default: 0)."
    );
}
