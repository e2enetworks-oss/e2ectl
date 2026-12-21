import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { readTextInput } from '../../core/text-input.js';
import { formatTirCommand } from '../api.js';
import { TirDatabaseAccessService } from './access-service.js';
import { buildAllowlistCommand, buildUserCommand } from './access-command.js';
import { TirDatabaseAttachService } from './attach-service.js';
import {
  buildAlertCommand,
  buildParameterGroupCommand,
  buildVpcCommand
} from './attach-command.js';
import { buildExtensionCommand } from './extension-command.js';
import { TirDatabaseExtensionService } from './extension-service.js';
import { renderTirDatabaseResult } from './formatter.js';
import { buildReplicaCommand } from './replica-command.js';
import { TirDatabaseReplicaService } from './replica-service.js';
import {
  TirDatabaseService,
  type TirDatabaseServiceDependencies
} from './service.js';
import { buildSnapshotCommand } from './snapshot-command.js';
import { TirDatabaseSnapshotService } from './snapshot-service.js';
import { DATABASE_INTERVALS } from './validators.js';
import {
  DATABASE_CREATE_WAIT_TIMEOUT,
  DATABASE_DELETE_WAIT_TIMEOUT,
  DATABASE_RESIZE_WAIT_TIMEOUT,
  DATABASE_STOP_WAIT_TIMEOUT
} from './wait.js';
import type {
  TirDatabaseActivityOptions,
  TirDatabaseCommandResult,
  TirDatabaseConnectOptions,
  TirDatabaseContextOptions,
  TirDatabaseCreateOptions,
  TirDatabaseDeleteOptions,
  TirDatabaseListOptions,
  TirDatabaseMetricGetOptions,
  TirDatabaseMetricOptions,
  TirDatabaseResizeOptions,
  TirDatabaseStateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export type Write = (
  result: TirDatabaseCommandResult,
  commandInstance: Command
) => void;

export function buildTirDatabaseCommand(runtime: CliRuntime): Command {
  const pollIntervalMs = (runtime as CliRuntime & { pollIntervalMs?: number })
    .pollIntervalMs;
  const dependencies: TirDatabaseServiceDependencies = {
    confirm: (message) => runtime.confirm(message),
    createTirDatabaseClient: (credentials) =>
      runtime.createTirDatabaseClient(credentials),
    createTirParameterGroupClient: (credentials) =>
      runtime.createTirParameterGroupClient(credentials),
    createTirPlanClient: (credentials) =>
      runtime.createTirPlanClient(credentials),
    get isInteractive() {
      return runtime.isInteractive;
    },
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
    progress: (line) => {
      runtime.stderr.write(line);
    },
    prompt: (message) => runtime.prompt(message),
    promptSecret: (message) => runtime.promptSecret(message),
    readText: readTextInput,
    store: runtime.store
  };
  const service = new TirDatabaseService(dependencies);
  const extensions = new TirDatabaseExtensionService(dependencies);
  const replicas = new TirDatabaseReplicaService(dependencies);
  const access = new TirDatabaseAccessService(dependencies);
  const attach = new TirDatabaseAttachService(dependencies);
  const snapshots = new TirDatabaseSnapshotService(dependencies);
  const command = new Command('database').description(
    'Manage TIR managed PostgreSQL databases: create, connect, scale, snapshot and watch them.'
  );
  const write: Write = (result, commandInstance) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json) {
      for (const warning of warningsOf(result)) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirDatabaseResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir database command');

  command.addCommand(buildPlanCommand(service, write));
  command.addCommand(buildEngineCommand(service, write));
  command.addCommand(buildExtensionCommand(extensions, write));
  command.addCommand(buildReplicaCommand(replicas, write));
  command.addCommand(buildAllowlistCommand(access, write));
  command.addCommand(buildParameterGroupCommand(attach, write));
  command.addCommand(buildVpcCommand(attach, write));
  command.addCommand(buildSnapshotCommand(snapshots, write));
  command.addCommand(buildUserCommand(access, write));
  command.addCommand(buildMetricCommand(service, write));
  command.addCommand(buildNodeCommand(service, write));
  command.addCommand(buildActivityCommand(service, write));
  command.addCommand(buildAlertCommand(attach, write));

  addTirContextOptions(
    command
      .command('list')
      .description(
        'List the databases in the project and location, newest first.'
      )
      .option(
        '--status <status>',
        'Only these statuses (comma-separated or repeated).',
        collectValues
      )
      .option(
        '--name <text>',
        'Only names containing this text (case-insensitive).'
      )
  ).action(
    async (options: TirDatabaseListOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <databaseId>')
      .description(
        'Show one database with its endpoints, VPC, allowlist, parameter group and launch progress.'
      )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create a single-node PostgreSQL database. It is billed from creation; a launch can take up to 25 minutes.'
      )
      .requiredOption(
        '--name <name>',
        'Name: 3-50 lowercase letters, digits and hyphens; starts with a letter, ends with a letter or digit.'
      )
      .option('--engine <engine>', 'Engine. Only postgresql.', 'postgresql')
      .requiredOption(
        '--db-version <version>',
        `PostgreSQL version (from \`${formatTirCommand('database engine list')}\`).`
      )
      .requiredOption(
        '--plan-id <id>',
        `Hourly plan id from \`${formatTirCommand('database plan list')}\`.`
      )
      .option('--disk <GB>', 'Disk size in GB, 30-2000. Grows only.', '100')
      .requiredOption(
        '--cidr <cidr[:label]>',
        'IPv4 address or CIDR allowed to connect. Repeat for more.',
        collectValues
      )
      .option(
        '--admin-username <name>',
        'First login: lowercase, letters, digits and underscores. Default admin.'
      )
      .option(
        '--admin-password-file <path>',
        'File with the admin password, or - for stdin: 12-64 characters with an uppercase letter, a lowercase letter, a digit and a symbol. Never pass the password itself.'
      )
      .option(
        '--parameter-group-id <id>',
        `Parameter group to attach (from \`${formatTirCommand('parameter-group list')}\`).`
      )
      .option(
        '--extension <name>',
        'Extension to install. Repeat for more; this replaces the default set.',
        collectValues
      )
      .option(
        '--no-default-extensions',
        'Install no optional extensions. Cannot be combined with --extension.'
      )
      .option(
        '--vpc-id <id>',
        `VPC to place the database on (from \`${formatTirCommand('vpc list')}\`).`
      )
      .option('--wait', 'Wait until the database is running or degraded.')
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        DATABASE_CREATE_WAIT_TIMEOUT
      )
      .addHelpText(
        'after',
        `\nIt is billed from creation, whether or not the launch succeeds. Leave --admin-password-file out on a terminal to be asked with hidden input.\n\nExample:\n  ${formatTirCommand('database create --name orders --db-version <db-version> --plan-id <plan-id> --disk 100 --cidr 203.0.113.42 --admin-username admin --admin-password-file - --wait')}\nFind <db-version> with ${formatTirCommand('database engine list')} and <plan-id> with ${formatTirCommand('database plan list')}.\n`
      )
  ).action(
    async (options: TirDatabaseCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    withWait(
      command
        .command('start <databaseId>')
        .description('Start a stopped database.'),
      DATABASE_CREATE_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseStateOptions,
      commandInstance: Command
    ) => {
      write(await service.start(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    withWait(
      command
        .command('stop <databaseId>')
        .description(
          'Stop a running database. Data and storage are kept; connections are dropped. Stopping does not end charges; charges run until you delete the database.'
        ),
      DATABASE_STOP_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseStateOptions,
      commandInstance: Command
    ) => {
      write(await service.stop(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    withWait(
      command
        .command('restart <databaseId>')
        .description('Restart every node of a running database.'),
      DATABASE_CREATE_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseStateOptions,
      commandInstance: Command
    ) => {
      write(await service.restart(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    withWait(
      command
        .command('resize <databaseId>')
        .description('Grow the disk. Storage never shrinks.')
        .requiredOption('--disk <GB>', 'New disk size in GB, 30-2000.'),
      DATABASE_RESIZE_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseResizeOptions,
      commandInstance: Command
    ) => {
      write(await service.resize(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('relaunch <databaseId>')
      .description('Re-run a launch that ended failed.')
      .option('--wait', 'Wait until the database is running or degraded.')
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        DATABASE_CREATE_WAIT_TIMEOUT
      )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseStateOptions,
      commandInstance: Command
    ) => {
      write(await service.relaunch(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <databaseId>')
      .description(
        'Delete a database, its nodes, storage and snapshots. Billing continues until the delete finishes. Always asks first.'
      )
      .option('--force', 'Skip the confirmation prompt.')
      .option('--wait', 'Wait until it is gone.')
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        DATABASE_DELETE_WAIT_TIMEOUT
      )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('connect <databaseId>')
      .description(
        'Show how to connect: host, port, database, login and SSL. Never prints a password.'
      )
      .addOption(
        new Option(
          '--purpose <purpose>',
          'application for reads and writes; reporting for the read-only replica.'
        )
          .choices(['application', 'reporting'])
          .default('application')
      )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseConnectOptions,
      commandInstance: Command
    ) => {
      write(await service.connect(databaseId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildPlanCommand(service: TirDatabaseService, write: Write): Command {
  const command = new Command('plan').description(
    'Show the hourly database plans.'
  );
  addTirContextOptions(
    command
      .command('list')
      .description('List the hourly database plans, cheapest first.')
  ).action(
    async (options: TirDatabaseContextOptions, commandInstance: Command) => {
      write(await service.listPlans(options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildEngineCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('engine').description(
    'Show the launchable PostgreSQL versions.'
  );
  addTirContextOptions(
    command
      .command('list')
      .description('List the launchable PostgreSQL versions.')
  ).action(
    async (options: TirDatabaseContextOptions, commandInstance: Command) => {
      write(await service.listEngines(options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildMetricCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('metric').description(
    'Show the database metrics.'
  );
  addTirContextOptions(
    addInterval(
      command
        .command('list <databaseId>')
        .description(
          'Show current, average, peak and minimum for every metric.'
        )
        .option('--node-name <name>', 'Node to read. Default is the primary.')
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metricList(databaseId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addInterval(
      command
        .command('get <databaseId>')
        .description('Show one metric series.')
        .requiredOption(
          '--metric <key>',
          'Metric key, such as cpu_utilization.'
        )
        .option('--node-name <name>', 'Node to read. Default is the primary.')
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseMetricGetOptions,
      commandInstance: Command
    ) => {
      write(await service.metricGet(databaseId, options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildNodeCommand(service: TirDatabaseService, write: Write): Command {
  const command = new Command('node').description(
    'Show the primary and replica nodes.'
  );
  addTirContextOptions(
    command
      .command('list <databaseId>')
      .description('List the primary and each replica with live usage.')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseContextOptions,
      commandInstance: Command
    ) => {
      write(await service.nodeList(databaseId, options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildActivityCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('activity').description(
    'Show the activity trail.'
  );
  addTirContextOptions(
    command
      .command('list <databaseId>')
      .description('List the activity trail, newest first.')
      .addOption(
        new Option(
          '--source <source>',
          'Only manual or automatic events.'
        ).choices(['manual', 'automatic'])
      )
      .option('--limit <n>', 'How many events, 0 for all.', '50')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseActivityOptions,
      commandInstance: Command
    ) => {
      write(await service.activityList(databaseId, options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

export function withWait(command: Command, defaultTimeout: string): Command {
  return command
    .option('--wait', 'Wait until the change settles.')
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      defaultTimeout
    );
}

function addInterval(command: Command): Command {
  return command.addOption(
    new Option('--interval <interval>', 'Window to read, such as 1h or 1d.')
      .choices([...DATABASE_INTERVALS])
      .default('1h')
  );
}

export function collectValues(
  value: string,
  previous: string[] = []
): string[] {
  return [...previous, value];
}

function warningsOf(result: TirDatabaseCommandResult): readonly string[] {
  return 'warnings' in result && result.warnings !== undefined
    ? result.warnings
    : [];
}
