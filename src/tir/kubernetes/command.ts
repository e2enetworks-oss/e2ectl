import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirKubernetesResult } from './formatter.js';
import { TirKubernetesNodePoolService } from './node-pool-service.js';
import { TirKubernetesService } from './service.js';
import type {
  TirKubernetesCommandResult,
  TirKubernetesContextOptions,
  TirKubernetesCreateOptions,
  TirKubernetesDeleteOptions,
  TirKubernetesKubeconfigGetOptions,
  TirKubernetesKubeconfigUpdateOptions,
  TirKubernetesMetricOptions,
  TirKubernetesNodePoolCreateOptions,
  TirKubernetesNodePoolDeleteOptions,
  TirKubernetesReservedIpOptions,
  TirKubernetesRuntime,
  TirKubernetesScaleOptions,
  TirKubernetesUpdateOptions
} from './types.js';
import {
  KUBERNETES_CREATE_WAIT_TIMEOUT,
  KUBERNETES_DELETE_WAIT_TIMEOUT,
  KUBERNETES_NODE_POOL_DELETE_WAIT_TIMEOUT,
  KUBERNETES_NODE_POOL_WAIT_TIMEOUT,
  KUBERNETES_SCALE_WAIT_TIMEOUT
} from './waits.js';

interface GlobalOptions {
  json?: boolean;
}

const POST_COMMIT_CHOICES = ['auto-renew', 'hourly'];
const BILLING_CHOICES = ['hourly', 'committed'];
const INTERVAL_CHOICES = ['5m', '15m', '1h', '6h', '1d', '7d', '30d'];
const PLAN_LIST_JSON = formatTirCommand('kubernetes plan list --json');

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function addWaitOptions(
  command: Command,
  defaultTimeout: string,
  help: string
): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      defaultTimeout
    );
}

export function buildTirKubernetesCommand(runtime: CliRuntime): Command {
  const pollIntervalMs = (runtime as CliRuntime & { pollIntervalMs?: number })
    .pollIntervalMs;
  const dependencies: TirKubernetesRuntime = {
    confirm: (message) => runtime.confirm(message),
    createTirKubernetesClient: (credentials) =>
      runtime.createTirKubernetesClient(credentials),
    createTirPlanClient: (credentials) =>
      runtime.createTirPlanClient(credentials),
    createTirReservedIpClient: (credentials) =>
      runtime.createTirReservedIpClient(credentials),
    createTirVpcClient: (credentials) =>
      runtime.createTirVpcClient(credentials),
    get isInteractive() {
      return runtime.isInteractive;
    },
    prompt: (message) => runtime.prompt(message),
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
    stderr: runtime.stderr,
    store: runtime.store
  };
  const service = new TirKubernetesService(dependencies);
  const command = new Command('kubernetes').description(
    'Manage TIR Kubernetes clusters: the control plane, worker pools, the VPC they join and kubectl access.'
  );
  const write = (
    result: TirKubernetesCommandResult,
    commandInstance: Command
  ): void => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirKubernetesResult(result, json));
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir kubernetes command'
  );

  command.addCommand(buildVersionCommand(service, write));
  command.addCommand(buildPlanCommand(service, write));

  addTirContextOptions(
    command
      .command('list')
      .description('List the Kubernetes clusters in the project and location.')
  ).action(
    async (options: TirKubernetesContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <clusterId>')
      .description(
        'Show one cluster: status, version, VPC, API endpoint, pools and nodes.'
      )
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(clusterId, options), commandInstance);
    }
  );

  addTirContextOptions(buildCreateCommand(command)).action(
    async (options: TirKubernetesCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('delete <clusterId>')
        .description(
          'Delete a cluster, its pools, nodes and volumes. Asks first.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      KUBERNETES_DELETE_WAIT_TIMEOUT,
      'Wait until the cluster is gone.'
    )
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(clusterId, options), commandInstance);
    }
  );

  command.addCommand(buildKubeconfigCommands(service, write));
  command.addCommand(
    buildNodePoolCommands(new TirKubernetesNodePoolService(dependencies), write)
  );
  command.addCommand(buildReservedIpCommands(service, write));
  command.addCommand(buildMetricCommands(service, write));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

type Write = (
  result: TirKubernetesCommandResult,
  commandInstance: Command
) => void;

function buildVersionCommand(
  service: TirKubernetesService,
  write: Write
): Command {
  const version = new Command('version').description(
    'The Kubernetes versions new clusters can use.'
  );
  addTirContextOptions(
    version
      .command('list')
      .description('List the versions offered for new clusters.')
  ).action(
    async (options: TirKubernetesContextOptions, commandInstance: Command) => {
      write(await service.listVersions(options), commandInstance);
    }
  );
  return version;
}

function buildPlanCommand(
  service: TirKubernetesService,
  write: Write
): Command {
  const plan = new Command('plan').description(
    'The plans a cluster runs on, plus the storage price.'
  );
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List Kubernetes plans with their hourly and committed plan ids, price and free nodes, plus the storage price per GB-month.'
      )
  ).action(
    async (options: TirKubernetesContextOptions, commandInstance: Command) => {
      write(await service.listPlans(options), commandInstance);
    }
  );
  return plan;
}

function buildCreateCommand(command: Command): Command {
  return addWaitOptions(
    command
      .command('create')
      .description(
        'Create a cluster with one worker pool. Asks first on a committed plan.'
      )
      .requiredOption(
        '--name <name>',
        'Cluster name: 1 to 128 characters, unique in the project.'
      )
      .requiredOption(
        '--version-id <id>',
        'Kubernetes version from `e2ectl tir kubernetes version list`.'
      )
      .requiredOption(
        '--vpc-id <id>',
        'Active TIR VPC from `e2ectl tir vpc list`; its first subnet is used. Create one with `e2ectl tir vpc create` (billed).'
      )
      .requiredOption(
        '--control-plane-plan-id <id>',
        `Hourly CPU plan id for the control plane, from \`${formatTirCommand('kubernetes plan list')}\`.`
      )
      .addOption(
        new Option(
          '--control-plane-billing-type <type>',
          'Control plane billing type.'
        ).choices(BILLING_CHOICES)
      )
      .option(
        '--control-plane-committed-plan-id <id>',
        `Committed plan id of the control plane plan from ${PLAN_LIST_JSON}.`
      )
      .addOption(
        new Option(
          '--control-plane-nodes <n>',
          'Control plane nodes: 1, 3 or 5.'
        )
          .choices(['1', '3', '5'])
          .default('3')
      )
      .addOption(
        new Option(
          '--control-plane-post-commit-behavior <behavior>',
          'What happens at the end of the control plane commitment (default: auto-renew).'
        ).choices(POST_COMMIT_CHOICES)
      )
      .option(
        '--node-pool-name <name>',
        'Worker pool name (default: worker-pool-1).'
      )
      .requiredOption(
        '--node-pool-plan-id <id>',
        `Hourly CPU or GPU plan id for the worker pool, from \`${formatTirCommand('kubernetes plan list')}\`.`
      )
      .addOption(
        new Option(
          '--node-pool-billing-type <type>',
          'Worker pool billing type.'
        ).choices(BILLING_CHOICES)
      )
      .option(
        '--node-pool-committed-plan-id <id>',
        `Committed plan id of the worker pool plan from ${PLAN_LIST_JSON}.`
      )
      .option('--node-pool-nodes <n>', 'Worker nodes, 1 to 25 (default: 1).')
      .option(
        '--node-pool-label <key=value>',
        'Add a worker label. Repeat for more.',
        collect
      )
      .option(
        '--node-pool-taint <key[=value]:Effect>',
        'Add a worker taint. Repeat for more.',
        collect
      )
      .addOption(
        new Option(
          '--node-pool-post-commit-behavior <behavior>',
          'What happens at the end of the worker pool commitment (default: auto-renew).'
        ).choices(POST_COMMIT_CHOICES)
      )
      .option('--force', 'Skip the confirmation prompt.'),
    KUBERNETES_CREATE_WAIT_TIMEOUT,
    'Wait until the cluster and its worker pool are ready.'
  ).addHelpText(
    'after',
    `\nExample:\n  ${formatTirCommand('kubernetes create --name prod --version-id <version-id> --vpc-id <vpc-id> --control-plane-plan-id <plan-id> --node-pool-plan-id <plan-id> --node-pool-nodes 2 --wait')}\n`
  );
}

function buildKubeconfigCommands(
  service: TirKubernetesService,
  write: Write
): Command {
  const kubeconfig = new Command('kubeconfig').description(
    'Read or save a cluster kubeconfig. Changes nothing on the cluster.'
  );
  addTirContextOptions(
    kubeconfig
      .command('get <clusterId>')
      .description(
        'Print the cluster kubeconfig (YAML) to stdout. It is a full admin credential and cannot be revoked.'
      )
      .option(
        '--context <name>',
        'Name for the context, cluster and user base.'
      )
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesKubeconfigGetOptions,
      commandInstance: Command
    ) => {
      write(await service.kubeconfigGet(clusterId, options), commandInstance);
    }
  );
  addTirContextOptions(
    kubeconfig
      .command('update <clusterId>')
      .description(
        'Merge the cluster kubeconfig into your kubeconfig file and switch to it. Never overwrites another entry without asking.'
      )
      .option(
        '--kubeconfig <path>',
        'File to update (default: the first $KUBECONFIG entry, else ~/.kube/config).'
      )
      .option(
        '--context <name>',
        'Name for the context, cluster and user base.'
      )
      .option(
        '--no-set-current-context',
        'Merge the context but leave current-context unchanged.'
      )
      .option('--force', 'Replace a conflicting entry without asking.')
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesKubeconfigUpdateOptions,
      commandInstance: Command
    ) => {
      write(
        await service.kubeconfigUpdate(clusterId, options),
        commandInstance
      );
    }
  );
  return kubeconfig;
}

function buildNodePoolCommands(
  service: TirKubernetesNodePoolService,
  write: Write
): Command {
  const pool = new Command('node-pool').description(
    'The control plane and worker pools of a cluster.'
  );

  addTirContextOptions(
    pool
      .command('list <clusterId>')
      .description('List the cluster control plane and worker pools.')
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesContextOptions,
      commandInstance: Command
    ) => {
      write(await service.nodePoolList(clusterId, options), commandInstance);
    }
  );

  addTirContextOptions(
    pool
      .command('get <clusterId> <nodePoolId>')
      .description(
        'Show one pool, its nodes and its size or autoscaling settings.'
      )
  ).action(
    async (
      clusterId: string,
      nodePoolId: string,
      options: TirKubernetesContextOptions,
      commandInstance: Command
    ) => {
      write(
        await service.nodePoolGet(clusterId, nodePoolId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    addWaitOptions(
      pool
        .command('create <clusterId>')
        .description(
          'Add a worker pool. Asks first on a committed plan, and before a GPU pool on a cluster without the GPU operator.'
        )
        .requiredOption('--name <name>', 'Worker pool name.')
        .requiredOption(
          '--plan-id <id>',
          `Hourly CPU or GPU plan id from \`${formatTirCommand('kubernetes plan list')}\`.`
        )
        .addOption(
          new Option(
            '--billing-type <type>',
            'How the plan is billed.'
          ).choices(BILLING_CHOICES)
        )
        .option(
          '--committed-plan-id <id>',
          `Committed plan id of that plan from ${PLAN_LIST_JSON}.`
        )
        .addOption(
          new Option(
            '--post-commit-behavior <behavior>',
            'What happens at the end of the committed term (default: auto-renew).'
          ).choices(POST_COMMIT_CHOICES)
        )
        .option('--nodes <n>', 'Worker nodes, 1 to 25 (default: 1).')
        .option('--label <key=value>', 'Add a label. Repeat for more.', collect)
        .option(
          '--taint <key[=value]:Effect>',
          'Add a taint. Repeat for more.',
          collect
        )
        .option('--force', 'Skip the confirmation prompt.'),
      KUBERNETES_NODE_POOL_WAIT_TIMEOUT,
      'Wait until the pool is ready.'
    ).addHelpText(
      'after',
      `\nExample:\n  ${formatTirCommand('kubernetes node-pool create 103 --name workers-2 --plan-id <plan-id> --nodes 2 --wait')}\n`
    )
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesNodePoolCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.nodePoolCreate(clusterId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      pool
        .command('scale <clusterId> <nodePoolId>')
        .description(
          'Set a fixed size with --nodes, or autoscale with --min-nodes/--max-nodes and a target. Worker pools only. Adding or removing nodes asks first.'
        )
        .option('--nodes <n>', 'Fixed worker nodes, 1 to 25.')
        .option('--min-nodes <n>', 'Autoscaling minimum, 1 to 25.')
        .option(
          '--max-nodes <n>',
          'Autoscaling maximum, above the minimum and up to 25.'
        )
        .option('--cpu-target <percent>', 'Autoscale on CPU, 20 to 90.')
        .option('--memory-target <percent>', 'Autoscale on memory, 20 to 90.')
        .option(
          '--polling-interval <seconds>',
          'Autoscaling interval, 15 to 300.'
        )
        .option('--scale-up-window <seconds>', 'Scale-up window, 0 to 3600.')
        .option(
          '--scale-down-window <seconds>',
          'Scale-down window, 0 to 3600.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      KUBERNETES_SCALE_WAIT_TIMEOUT,
      'Wait until a fixed size settles.'
    )
  ).action(
    async (
      clusterId: string,
      nodePoolId: string,
      options: TirKubernetesScaleOptions,
      commandInstance: Command
    ) => {
      write(
        await service.nodePoolScale(clusterId, nodePoolId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    pool
      .command('update <clusterId> <nodePoolId>')
      .description(
        'Replace labels/taints (worker pools), change a committed pool renewal, or move a pool to committed with --billing-type committed --committed-plan-id.'
      )
      .option(
        '--label <key=value>',
        'New full label set. Repeat for more.',
        collect
      )
      .option(
        '--taint <key[=value]:Effect>',
        'New full taint set. Repeat for more.',
        collect
      )
      .option('--clear-labels', 'Remove all labels.')
      .option('--clear-taints', 'Remove all taints.')
      .addOption(
        new Option('--billing-type <type>', 'How the plan is billed.').choices(
          BILLING_CHOICES
        )
      )
      .option(
        '--committed-plan-id <id>',
        `Committed plan id to move the pool to, from ${PLAN_LIST_JSON}.`
      )
      .addOption(
        new Option(
          '--post-commit-behavior <behavior>',
          'What happens at the end of the committed term. A pool moved to committed starts as auto-renew.'
        ).choices(POST_COMMIT_CHOICES)
      )
      .option('--force', 'Skip the committed-charge confirmation.')
  ).action(
    async (
      clusterId: string,
      nodePoolId: string,
      options: TirKubernetesUpdateOptions,
      commandInstance: Command
    ) => {
      write(
        await service.nodePoolUpdate(clusterId, nodePoolId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    addWaitOptions(
      pool
        .command('delete <clusterId> <nodePoolId>')
        .description('Delete a worker pool. Asks first.')
        .option('--force', 'Skip the confirmation prompt.'),
      KUBERNETES_NODE_POOL_DELETE_WAIT_TIMEOUT,
      'Wait until the pool is gone.'
    )
  ).action(
    async (
      clusterId: string,
      nodePoolId: string,
      options: TirKubernetesNodePoolDeleteOptions,
      commandInstance: Command
    ) => {
      write(
        await service.nodePoolDelete(clusterId, nodePoolId, options),
        commandInstance
      );
    }
  );

  return pool;
}

function buildReservedIpCommands(
  service: TirKubernetesService,
  write: Write
): Command {
  const reserved = new Command('reserved-ip').description(
    "The cluster's LoadBalancer IP pool."
  );
  addTirContextOptions(
    reserved
      .command('list <clusterId>')
      .description('List the reserved IPs in the LoadBalancer pool.')
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesContextOptions,
      commandInstance: Command
    ) => {
      write(await service.reservedIpList(clusterId, options), commandInstance);
    }
  );
  addTirContextOptions(
    reserved
      .command('attach <clusterId>')
      .description('Attach public reserved IPs to the LoadBalancer pool.')
      .requiredOption(
        '--reserved-ip-id <id>',
        'Available reserved IP from `e2ectl tir reserved-ip list`. Repeat for more.',
        collect
      )
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesReservedIpOptions,
      commandInstance: Command
    ) => {
      write(
        await service.reservedIpAttach(clusterId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    reserved
      .command('detach <clusterId>')
      .description(
        'Detach reserved IPs, one call each, stopping at the first failure. Asks first.'
      )
      .requiredOption(
        '--reserved-ip-id <id>',
        'Reserved IP id. Repeat for more.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesReservedIpOptions,
      commandInstance: Command
    ) => {
      write(
        await service.reservedIpDetach(clusterId, options),
        commandInstance
      );
    }
  );
  return reserved;
}

function buildMetricCommands(
  service: TirKubernetesService,
  write: Write
): Command {
  const metric = new Command('metric').description(
    'Cluster and per-node metrics, GPU included.'
  );
  addTirContextOptions(
    metric
      .command('list <clusterId>')
      .description('Show cluster health and one row per node.')
      .addOption(
        new Option('--interval <interval>', 'Metric window.')
          .choices(INTERVAL_CHOICES)
          .default('5m')
      )
      .option('--node-name <hostname>', "Show one node's metrics and series.")
  ).action(
    async (
      clusterId: string,
      options: TirKubernetesMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metricList(clusterId, options), commandInstance);
    }
  );
  return metric;
}
