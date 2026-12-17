import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { formatTirExternalIntegrationCommand } from '../external-integration/index.js';
import { addTirPrivateClusterLaunchOptions } from '../private-cluster/index.js';
import { ASYNC_WORKER_CHOICES, METRIC_INTERVALS } from './checks.js';
import { renderTirEndpointResult } from './formatter.js';
import { TirEndpointService } from './service.js';
import type {
  TirEndpointAccessLogGetOptions,
  TirEndpointAlertAttachOptions,
  TirEndpointAlertDetachOptions,
  TirEndpointAsyncRequestListOptions,
  TirEndpointAsyncUpdateOptions,
  TirEndpointAutoscaleDisableOptions,
  TirEndpointAutoscaleUpdateOptions,
  TirEndpointCommandResult,
  TirEndpointContextOptions,
  TirEndpointCreateOptions,
  TirEndpointDeleteOptions,
  TirEndpointFrameworkListOptions,
  TirEndpointGetOptions,
  TirEndpointListOptions,
  TirEndpointLogListOptions,
  TirEndpointMetricOptions,
  TirEndpointPlanListOptions,
  TirEndpointWorkerRestartOptions,
  TirEndpointSecurityGroupAttachOptions,
  TirEndpointSecurityGroupDetachOptions,
  TirEndpointStateOptions,
  TirEndpointUpdateOptions,
  TirEndpointUpgradeOptions,
  TirEndpointVpcAttachOptions,
  TirEndpointVpcDetachOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

const WAIT_HELP: Record<string, string> = {
  create: 'Wait until the endpoint is ready (or idle when --min-workers is 0).',
  restart: 'Wait until the endpoint is ready again.',
  start: 'Wait until the endpoint is ready (or idle when it scales to zero).',
  stop: 'Wait until the endpoint is stopped.',
  update: 'Wait until the change settles.',
  upgrade: 'Wait until the endpoint is ready on the new plan.'
};

function addWaitOptions(
  command: Command,
  defaultTimeout: string,
  key: string
): Command {
  return command
    .option('--wait', WAIT_HELP[key] ?? 'Wait until the change settles.')
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      defaultTimeout
    );
}

const POST_COMMIT_CHOICES = ['auto-renew', 'hourly', 'delete'];

function addBillingOptions(command: Command): Command {
  return command
    .addOption(
      new Option('--billing-type <billingType>', 'How the plan is billed.')
        .choices(['hourly', 'committed'])
        .default('hourly')
    )
    .option(
      '--committed-plan-id <committedPlanId>',
      `Committed plan id from \`${formatTirCommand('endpoint plan list --json')}\`.`
    )
    .addOption(
      new Option(
        '--post-commit-behavior <behavior>',
        'What happens at the end of the committed term (default: auto-renew).'
      ).choices(POST_COMMIT_CHOICES)
    );
}

export function buildTirEndpointCommand(runtime: CliRuntime): Command {
  const service = new TirEndpointService({
    confirm: (message) => runtime.confirm(message),
    createTirDatasetClient: (credentials) =>
      runtime.createTirDatasetClient(credentials),
    createTirEndpointClient: (credentials) =>
      runtime.createTirEndpointClient(credentials),
    createTirModelClient: (credentials) =>
      runtime.createTirModelClient(credentials),
    createTirPlanClient: (credentials) =>
      runtime.createTirPlanClient(credentials),
    createTirPrivateClusterClient: (credentials) =>
      runtime.createTirPrivateClusterClient(credentials),
    createTirReservedIpClient: (credentials) =>
      runtime.createTirReservedIpClient(credentials),
    get isInteractive() {
      return runtime.isInteractive;
    },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    prompt: (message) => runtime.prompt(message),
    store: runtime.store
  });
  const command = new Command('endpoint').description(
    'Model endpoints (inference): deploy a model from a framework, then manage, monitor and debug it.'
  );
  const write = (
    result: TirEndpointCommandResult,
    commandInstance: Command
  ) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirEndpointResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir endpoint command');

  // --- discovery -----------------------------------------------------------
  const framework = new Command('framework').description(
    'The frameworks and versions a model endpoint can run.'
  );
  addTirContextOptions(
    framework
      .command('list')
      .description(
        'List the frameworks and versions visible to this account. Marks which ones create can deploy.'
      )
  ).action(
    async (
      options: TirEndpointFrameworkListOptions,
      commandInstance: Command
    ) => {
      write(await service.frameworkList(options), commandInstance);
    }
  );
  framework.action(() => {
    framework.outputHelp();
  });
  command.addCommand(framework);

  const plan = new Command('plan').description(
    'The plans a model endpoint can run on.'
  );
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List CPU and GPU plans for a framework-mode create, with hourly and committed ids.'
      )
      .requiredOption(
        '--framework <framework>',
        'Framework from `endpoint framework list`.'
      )
  ).action(
    async (options: TirEndpointPlanListOptions, commandInstance: Command) => {
      write(await service.planList(options), commandInstance);
    }
  );
  plan.action(() => {
    plan.outputHelp();
  });
  command.addCommand(plan);

  // --- lifecycle -----------------------------------------------------------
  addTirContextOptions(
    command
      .command('list')
      .description('List the model endpoints in this project and location.')
      .option(
        '--name <text>',
        'Case-sensitive name substring. Comma-separated or repeated.',
        collect
      )
      .option(
        '--status <status>',
        'Filter by status. Comma-separated or repeated.',
        collect
      )
      .option(
        '--framework <framework>',
        'Filter by framework. Comma-separated or repeated.',
        collect
      )
      .addOption(
        new Option('--sort <field>', 'Sort field.').choices([
          'name',
          'status',
          'updated_at'
        ])
      )
      .addOption(
        new Option('--order <order>', 'Sort order.').choices(['asc', 'desc'])
      )
  ).action(
    async (options: TirEndpointListOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <endpointId>')
      .description(
        'Show one model endpoint: plan, workers, status, URL, committed term and env keys.'
      )
      .option(
        '--show-env',
        'Include env-var values in --json (human output always masks them).'
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointGetOptions,
      commandInstance: Command
    ) => {
      write(await service.get(endpointId, options), commandInstance);
    }
  );

  addTirPrivateClusterLaunchOptions(
    addBillingOptions(
      addWaitOptions(
        addTirContextOptions(
          command
            .command('create')
            .description(
              'Create a framework-mode model endpoint on a plan, or on a private cluster with --private-cluster-id. Hourly create states its rate; committed create asks before the charge.'
            )
            .addHelpText(
              'after',
              `\nExamples:\n  ${formatTirCommand('endpoint create --name qwen-chat --framework vllm --framework-version-id <framework-version-id> --hugging-face-id Qwen/Qwen3-8B --hf-integration-id <integration-id> --plan-id <plan-id> --min-workers 1 --max-workers 1 --wait')}\n  ${formatTirCommand('endpoint create --name reranker --framework custom --framework-version-id <framework-version-id> --public-image ghcr.io/acme/reranker:1.2 --plan-id <plan-id> --wait')}\n  ${formatTirCommand('endpoint create --name qwen-private --framework vllm --framework-version-id <framework-version-id> --hugging-face-id Qwen/Qwen3-8B --hf-integration-id <integration-id> --private-cluster-id <private-cluster-id> --cpu 26 --memory 250 --gpu 1')}\nFind <framework-version-id> with ${formatTirCommand('endpoint framework list')}, <plan-id> with ${formatTirCommand('endpoint plan list --framework vllm')}, <private-cluster-id> with ${formatTirCommand('private-cluster list')} and <integration-id> with ${formatTirExternalIntegrationCommand('list --type hugging-face')}; if there is none, create a Hugging Face external integration with ${formatTirExternalIntegrationCommand('create --type hugging-face --name <name> --token-file <path>')}.\n`
            )
            .requiredOption(
              '--name <name>',
              'Endpoint name: lowercase letters, digits and single dashes, up to 50.'
            )
            .option(
              '--plan-id <planId>',
              `Hourly plan id from \`${formatTirCommand('endpoint plan list')}\`. Required unless --private-cluster-id.`
            )
            .requiredOption(
              '--framework <framework>',
              'Framework from `endpoint framework list`.'
            )
            .requiredOption(
              '--framework-version-id <id>',
              'Version id from `endpoint framework list --json`.'
            )
            .option(
              '--model-id <id>',
              'Model repository id from `e2ectl tir model list`.'
            )
            .option(
              '--model-path <prefix>',
              'Path prefix inside the repository bucket.'
            )
            .addOption(
              new Option(
                '--model-serve-type <type>',
                'full or peft (vllm only); required for vllm/sglang with --model-id.'
              ).choices(['full', 'peft'])
            )
            .option('--hugging-face-id <org/name>', 'Hugging Face model id.')
            .option(
              '--hf-integration-id <id>',
              `Integration id from \`${formatTirCommand('external-integration list --type hugging-face')}\`; required with --hugging-face-id.`
            )
            .option('--public-image <name:tag>', 'Public image; custom only.')
            .option(
              '--command <cmd>',
              'Container command as a JSON list; custom only.'
            )
            .option(
              '--args <text>',
              'Container args as a JSON list, one item per argument; custom only.'
            )
            .option(
              '--engine-arg <KEY=VALUE>',
              'vllm/sglang engine arg, by field name from framework list. Repeat for more.',
              collect
            )
            .option(
              '--env <KEY=VALUE>',
              'Environment variable. Repeat for more.',
              collect
            )
            .option(
              '--env-file <path>',
              'Read KEY=VALUE lines from a file, or - for stdin.'
            )
            .option(
              '--disk <GB>',
              'Disk per worker in GB, from 10 to 2000 (default 100).'
            )
            .option(
              '--min-workers <n>',
              'Minimum workers (0 means scale to zero).',
              '1'
            )
            .option('--max-workers <n>', 'Maximum workers.', '1')
            .addOption(
              new Option(
                '--metric <metric>',
                'Autoscale trigger, required when max > min.'
              ).choices(['concurrency', 'request-rate', 'custom'])
            )
            .option(
              '--custom-metric <name>',
              'Custom trigger name, with --metric custom.'
            )
            .option(
              '--threshold <n>',
              'Average metric value that adds a worker.'
            )
            .option(
              '--stability-period <seconds>',
              'Autoscale stability period (default 60).'
            )
            .option(
              '--initial-cooldown <seconds>',
              'Autoscale initial cooldown (default 300).'
            )
            .option('--force', 'Skip the confirmation prompt.')
        ),
        '30m',
        'create'
      )
    )
  ).action(
    async (options: TirEndpointCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <endpointId>')
      .description(
        'Delete a model endpoint. Workers stop billing when the delete succeeds; a committed charge is not refunded.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(endpointId, options), commandInstance);
    }
  );

  addWaitOptions(
    addTirContextOptions(
      command
        .command('start <endpointId>')
        .description(
          'Start a stopped model endpoint. Workers resume and billing restarts.'
        )
    ),
    '20m',
    'start'
  ).action(
    async (
      endpointId: string,
      options: TirEndpointStateOptions,
      commandInstance: Command
    ) => {
      write(await service.start(endpointId, options), commandInstance);
    }
  );

  addWaitOptions(
    addTirContextOptions(
      command
        .command('stop <endpointId>')
        .description(
          'Stop an hourly model endpoint; workers stop billing. Committed endpoints cannot be stopped.'
        )
    ),
    '15m',
    'stop'
  ).action(
    async (
      endpointId: string,
      options: TirEndpointStateOptions,
      commandInstance: Command
    ) => {
      write(await service.stop(endpointId, options), commandInstance);
    }
  );

  addWaitOptions(
    addTirContextOptions(
      command
        .command('restart <endpointId>')
        .description(
          'Restart the workers of a ready model endpoint. Always asks first.'
        )
        .option('--force', 'Skip the confirmation prompt.')
    ),
    '10m',
    'restart'
  ).action(
    async (
      endpointId: string,
      options: TirEndpointStateOptions,
      commandInstance: Command
    ) => {
      write(await service.restart(endpointId, options), commandInstance);
    }
  );

  addBillingOptions(
    addWaitOptions(
      addTirContextOptions(
        command
          .command('upgrade <endpointId>')
          .description(
            "Change the plan of an hourly endpoint. Refused on a committed endpoint. Always asks first and shows the price; a running endpoint's workers restart."
          )
          .requiredOption(
            '--plan-id <planId>',
            `Hourly plan id from \`${formatTirCommand('endpoint plan list')}\`.`
          )
          .option('--force', 'Skip the confirmation prompt.')
      ),
      '30m',
      'upgrade'
    )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointUpgradeOptions,
      commandInstance: Command
    ) => {
      write(await service.upgrade(endpointId, options), commandInstance);
    }
  );

  addWaitOptions(
    addTirContextOptions(
      command
        .command('update <endpointId>')
        .description(
          'Rename, change env vars, or change the custom container. Asks when the endpoint is running, because it restarts, and for --post-commit-behavior delete.'
        )
        .option(
          '--name <name>',
          'New name; on a custom endpoint, not with container or env changes.'
        )
        .option('--public-image <name:tag>', 'New public image; custom only.')
        .option('--command <cmd>', 'New command as a JSON list; custom only.')
        .option('--args <text>', 'New args as a JSON list; custom only.')
        .option(
          '--env <KEY=VALUE>',
          'Add a variable or change its value; the others stay. Repeat for more.',
          collect
        )
        .option(
          '--env-file <path>',
          'Read KEY=VALUE lines from a file, or - for stdin.'
        )
        .option(
          '--remove-env <KEY>',
          'Remove a variable. Repeat for more.',
          collect
        )
        .addOption(
          new Option(
            '--post-commit-behavior <behavior>',
            'What happens at the end of the committed term. delete asks first.'
          ).choices(POST_COMMIT_CHOICES)
        )
        .option('--force', 'Skip the confirmation prompt.')
    ),
    '20m',
    'update'
  ).action(
    async (
      endpointId: string,
      options: TirEndpointUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(endpointId, options), commandInstance);
    }
  );

  // --- autoscaling ---------------------------------------------------------
  const autoscale = new Command('autoscale').description(
    'The worker policy of a model endpoint.'
  );
  addTirContextOptions(
    autoscale
      .command('update <endpointId>')
      .description(
        'Set the autoscaling worker policy. Raising the minimum asks first and shows the price.'
      )
      .requiredOption('--min-workers <n>', 'Minimum workers.')
      .requiredOption('--max-workers <n>', 'Maximum workers.')
      .addOption(
        new Option('--metric <metric>', 'Autoscale trigger.').choices([
          'concurrency',
          'request-rate',
          'custom'
        ])
      )
      .option(
        '--custom-metric <name>',
        'Custom trigger name, with --metric custom.'
      )
      .requiredOption(
        '--threshold <n>',
        'Average metric value that adds a worker.'
      )
      .option('--stability-period <seconds>', 'Stability period (default 60).')
      .option('--initial-cooldown <seconds>', 'Initial cooldown (default 300).')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAutoscaleUpdateOptions,
      commandInstance: Command
    ) => {
      write(
        await service.autoscaleUpdate(endpointId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    autoscale
      .command('disable <endpointId>')
      .description(
        'Turn autoscaling off and fix the worker count. Always asks first.'
      )
      .requiredOption('--workers <n>', 'Fixed worker count (1 or more).')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAutoscaleDisableOptions,
      commandInstance: Command
    ) => {
      write(
        await service.autoscaleDisable(endpointId, options),
        commandInstance
      );
    }
  );
  autoscale.action(() => {
    autoscale.outputHelp();
  });
  command.addCommand(autoscale);

  // --- logs and monitoring -------------------------------------------------
  const log = new Command('log').description('Worker logs.');
  addTirContextOptions(
    log
      .command('list <endpointId>')
      .description("One worker's log lines.")
      .requiredOption(
        '--worker-name <name>',
        'Worker name, from `endpoint worker list`.'
      )
      .option('--lines <n>', 'Number of lines (1 or more).')
      .option('--seconds <n>', 'Lines from the last seconds (1 or more).')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointLogListOptions,
      commandInstance: Command
    ) => {
      write(await service.logList(endpointId, options), commandInstance);
    }
  );
  log.action(() => {
    log.outputHelp();
  });
  command.addCommand(log);

  const accessLog = new Command('access-log').description(
    'Hourly request-log files.'
  );
  addTirContextOptions(
    accessLog
      .command('list <endpointId>')
      .description('List the request-log files available for this endpoint.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointContextOptions,
      commandInstance: Command
    ) => {
      write(await service.accessLogList(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    accessLog
      .command('get <endpointId>')
      .description('Print one request-log file.')
      .requiredOption(
        '--file <name>',
        'File name from `endpoint access-log list`.'
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAccessLogGetOptions,
      commandInstance: Command
    ) => {
      write(await service.accessLogGet(endpointId, options), commandInstance);
    }
  );
  accessLog.action(() => {
    accessLog.outputHelp();
  });
  command.addCommand(accessLog);

  const worker = new Command('worker').description(
    'The workers of a model endpoint.'
  );
  addTirContextOptions(
    worker
      .command('list <endpointId>')
      .description('List the workers with status and node.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointContextOptions,
      commandInstance: Command
    ) => {
      write(await service.workerList(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    worker
      .command('get <endpointId> <workerName>')
      .description('Show one worker, including its events.')
  ).action(
    async (
      endpointId: string,
      workerName: string,
      options: TirEndpointContextOptions,
      commandInstance: Command
    ) => {
      write(
        await service.workerGet(endpointId, workerName, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    worker
      .command('restart <endpointId> <workerName>')
      .description(
        'Remove one worker so a new one takes its place. Always asks first.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      workerName: string,
      options: TirEndpointWorkerRestartOptions,
      commandInstance: Command
    ) => {
      write(
        await service.workerRestart(endpointId, workerName, options),
        commandInstance
      );
    }
  );
  worker.action(() => {
    worker.outputHelp();
  });
  command.addCommand(worker);

  const metric = new Command('metric').description('Monitoring metrics.');
  addTirContextOptions(
    metric
      .command('list <endpointId>')
      .description(
        'Current or summary value of every metric. For the series, run metric get.'
      )
      .addOption(
        new Option('--section <section>', 'Dashboard section.')
          .choices(['overview', 'gpu'])
          .default('overview')
      )
      .addOption(
        new Option('--interval <interval>', 'Time window.')
          .choices([...METRIC_INTERVALS])
          .default('5m')
      )
      .option('--worker-name <name|all>', 'One worker, or all.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metricList(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    metric
      .command('get <endpointId>')
      .description("One metric's series.")
      .requiredOption(
        '--metric <key>',
        'Metric key from `endpoint metric list --json`.'
      )
      .addOption(
        new Option('--section <section>', 'Dashboard section.')
          .choices(['overview', 'gpu'])
          .default('overview')
      )
      .addOption(
        new Option('--interval <interval>', 'Time window.')
          .choices([...METRIC_INTERVALS])
          .default('5m')
      )
      .option('--worker-name <name|all>', 'One worker, or all.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metricGet(endpointId, options), commandInstance);
    }
  );
  metric.action(() => {
    metric.outputHelp();
  });
  command.addCommand(metric);

  // --- links ---------------------------------------------------------------
  const alert = new Command('alert').description(
    'Alerts attached to a model endpoint.'
  );
  addTirContextOptions(
    alert.command('list <endpointId>').description('List the alerts attached.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointContextOptions,
      commandInstance: Command
    ) => {
      write(await service.alertList(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('attach <endpointId>')
      .description('Attach alerts. The endpoint must be ready.')
      .requiredOption(
        '--alert-id <id>',
        `Alert id from \`${formatTirCommand('alert list --resource-type endpoint')}\`. Repeat for more.`,
        collect
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAlertAttachOptions,
      commandInstance: Command
    ) => {
      write(await service.alertAttach(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('detach <endpointId>')
      .description('Detach alerts. Always asks first.')
      .requiredOption('--alert-id <id>', 'Alert id. Repeat for more.', collect)
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAlertDetachOptions,
      commandInstance: Command
    ) => {
      write(await service.alertDetach(endpointId, options), commandInstance);
    }
  );
  alert.action(() => {
    alert.outputHelp();
  });
  command.addCommand(alert);

  const securityGroup = new Command('security-group').description(
    'Security groups attached to a model endpoint.'
  );
  addTirContextOptions(
    securityGroup
      .command('list <endpointId>')
      .description('List the security groups attached.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointContextOptions,
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupList(endpointId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('attach <endpointId>')
      .description('Attach security groups to a model endpoint.')
      .requiredOption(
        '--security-group-id <id>',
        'Security group id. Repeat for more.',
        collect
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointSecurityGroupAttachOptions,
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupAttach(endpointId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('detach <endpointId>')
      .description('Detach security groups. Always asks first.')
      .requiredOption(
        '--security-group-id <id>',
        'Security group id. Repeat for more.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointSecurityGroupDetachOptions,
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupDetach(endpointId, options),
        commandInstance
      );
    }
  );
  securityGroup.action(() => {
    securityGroup.outputHelp();
  });
  command.addCommand(securityGroup);

  const vpc = new Command('vpc-ip').description(
    'The VPC IP attached to a model endpoint.'
  );
  addTirContextOptions(
    vpc
      .command('attach <endpointId>')
      .description(
        'Connect a reserved VPC IP so the endpoint is reachable on your VPC.'
      )
      .requiredOption(
        '--vpc-ip-id <id>',
        `VPC IP id from \`${formatTirCommand('vpc-ip list')}\`.`
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointVpcAttachOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcAttach(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    vpc
      .command('detach <endpointId>')
      .description('Disconnect the VPC IP. Always asks first.')
      .requiredOption('--vpc-ip-id <id>', 'VPC IP id to disconnect.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointVpcDetachOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcDetach(endpointId, options), commandInstance);
    }
  );
  vpc.action(() => {
    vpc.outputHelp();
  });
  command.addCommand(vpc);

  // --- async ---------------------------------------------------------------
  const asyncCommand = new Command('async').description('Async invocations.');
  addTirContextOptions(
    asyncCommand
      .command('get <endpointId>')
      .description('Show the async configuration.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointContextOptions,
      commandInstance: Command
    ) => {
      write(await service.asyncGet(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    asyncCommand
      .command('update <endpointId>')
      .description(
        'Enable or disable async queues and their dataset destination. While async stays enabled, settings you do not pass are kept; disabling clears them.'
      )
      .requiredOption('--enabled <true|false>', 'Whether async is enabled.')
      .option(
        '--dataset-id <id>',
        'Dataset destination. Required when no dataset is set yet.'
      )
      .option(
        '--queue <route>',
        'Queue target route, such as api/v1/completion. Repeat for more; they are named QUEUE_1, QUEUE_2 and so on in order, and replace the current ones.',
        collect
      )
      .addOption(
        new Option(
          '--concurrent-workers <n>',
          'Concurrent async workers (4 when async is first enabled).'
        ).choices([...ASYNC_WORKER_CHOICES])
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAsyncUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.asyncUpdate(endpointId, options), commandInstance);
    }
  );
  const asyncRequest = new Command('request').description(
    'Async request statuses.'
  );
  addTirContextOptions(
    asyncRequest
      .command('list <endpointId>')
      .description('List async request statuses.')
      .option('--request-id <id>', 'One request id.')
      .addOption(
        new Option('--interval <interval>', 'Window.')
          .choices(['1h', '1d', '7d', '30d'])
          .default('1h')
      )
      .option('--limit <n>', 'Rows to return (0 means all).', '50')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAsyncRequestListOptions,
      commandInstance: Command
    ) => {
      write(
        await service.asyncRequestList(endpointId, options),
        commandInstance
      );
    }
  );
  asyncRequest.action(() => {
    asyncRequest.outputHelp();
  });
  asyncCommand.addCommand(asyncRequest);
  asyncCommand.action(() => {
    asyncCommand.outputHelp();
  });
  command.addCommand(asyncCommand);

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
