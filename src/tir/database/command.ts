import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { readTextInput } from '../../core/text-input.js';
import { formatTirCommand } from '../api.js';
import { renderTirDatabaseResult } from './formatter.js';
import {
  DATABASE_CREATE_WAIT_TIMEOUT,
  DATABASE_DELETE_WAIT_TIMEOUT,
  DATABASE_RESIZE_WAIT_TIMEOUT,
  DATABASE_SNAPSHOT_WAIT_TIMEOUT,
  DATABASE_STOP_WAIT_TIMEOUT,
  DATABASE_VPC_WAIT_TIMEOUT,
  TirDatabaseService
} from './service.js';
import { DATABASE_INTERVALS } from './validators.js';
import type {
  TirDatabaseActivityOptions,
  TirDatabaseAlertAttachOptions,
  TirDatabaseAlertDetachOptions,
  TirDatabaseAllowlistUpdateOptions,
  TirDatabaseCommandResult,
  TirDatabaseConnectOptions,
  TirDatabaseContextOptions,
  TirDatabaseCreateOptions,
  TirDatabaseDeleteOptions,
  TirDatabaseExtensionAddOptions,
  TirDatabaseListOptions,
  TirDatabaseMetricGetOptions,
  TirDatabaseMetricOptions,
  TirDatabaseParameterGroupAttachOptions,
  TirDatabaseParameterGroupDetachOptions,
  TirDatabaseReplicaAddOptions,
  TirDatabaseReplicaRemoveOptions,
  TirDatabaseResizeOptions,
  TirDatabaseScheduleUpdateOptions,
  TirDatabaseSnapshotCreateOptions,
  TirDatabaseSnapshotDeleteOptions,
  TirDatabaseSnapshotRestoreOptions,
  TirDatabaseStateOptions,
  TirDatabaseUserResetPasswordOptions,
  TirDatabaseVpcAttachOptions,
  TirDatabaseVpcDetachOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

type Write = (
  result: TirDatabaseCommandResult,
  commandInstance: Command
) => void;

export function buildTirDatabaseCommand(runtime: CliRuntime): Command {
  const pollIntervalMs = (runtime as CliRuntime & { pollIntervalMs?: number })
    .pollIntervalMs;
  const service = new TirDatabaseService({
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
  });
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
  command.addCommand(buildExtensionCommand(service, write));
  command.addCommand(buildReplicaCommand(service, write));
  command.addCommand(buildAllowlistCommand(service, write));
  command.addCommand(buildParameterGroupCommand(service, write));
  command.addCommand(buildVpcCommand(service, write));
  command.addCommand(buildSnapshotCommand(service, write));
  command.addCommand(buildUserCommand(service, write));
  command.addCommand(buildMetricCommand(service, write));
  command.addCommand(buildNodeCommand(service, write));
  command.addCommand(buildActivityCommand(service, write));
  command.addCommand(buildAlertCommand(service, write));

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

function buildExtensionCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('extension').description(
    'Show the extensions the image can install, and add them to a database.'
  );
  addTirContextOptions(
    command.command('list').description('List the installable extensions.')
  ).action(
    async (options: TirDatabaseContextOptions, commandInstance: Command) => {
      write(await service.listExtensions(options), commandInstance);
    }
  );
  addTirContextOptions(
    command
      .command('add <databaseId>')
      .description(
        'Install extensions on a running database. Additions only; it does not restart.'
      )
      .requiredOption(
        '--extension <name>',
        'Extension to install. Repeat for more.',
        collectValues
      )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseExtensionAddOptions,
      commandInstance: Command
    ) => {
      write(await service.extensionAdd(databaseId, options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildReplicaCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('replica').description(
    'Add or remove a read replica.'
  );
  addTirContextOptions(
    withWait(
      command
        .command('add <databaseId>')
        .description(
          'Add one read replica on the primary plan and storage. It adds another node to the bill; storage is billed separately. Always asks first.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      DATABASE_RESIZE_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseReplicaAddOptions,
      commandInstance: Command
    ) => {
      write(await service.replicaAdd(databaseId, options), commandInstance);
    }
  );
  addTirContextOptions(
    withWait(
      command
        .command('remove <databaseId>')
        .description('Remove a named read replica. Always asks first.')
        .requiredOption(
          '--node-name <name>',
          'Replica node name from `tir database node list` or the `replica add` output.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      DATABASE_RESIZE_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseReplicaRemoveOptions,
      commandInstance: Command
    ) => {
      write(await service.replicaRemove(databaseId, options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildAllowlistCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('allowlist').description(
    'Show and replace the IP allowlist for the public endpoint.'
  );
  addTirContextOptions(
    command.command('list <databaseId>').description('Show the allowlist.')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseContextOptions,
      commandInstance: Command
    ) => {
      write(await service.allowlistList(databaseId, options), commandInstance);
    }
  );
  addTirContextOptions(
    command
      .command('update <databaseId>')
      .description(
        'Replace the whole allowlist with the given ranges. Entries left out lose access and the command asks first.'
      )
      .requiredOption(
        '--cidr <cidr[:label]>',
        'IPv4 address or CIDR to allow. Repeat for more.',
        collectValues
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseAllowlistUpdateOptions,
      commandInstance: Command
    ) => {
      write(
        await service.allowlistUpdate(databaseId, options),
        commandInstance
      );
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildParameterGroupCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('parameter-group').description(
    'Attach or detach a parameter group on a database.'
  );
  addTirContextOptions(
    withWait(
      command
        .command('attach <databaseId>')
        .description(
          'Attach a parameter group. Without --restart some settings apply only after a restart.'
        )
        .requiredOption(
          '--parameter-group-id <id>',
          'Parameter group to attach.'
        )
        .option('--restart', 'Restart every node after attaching.')
        .option('--force', 'Skip the restart confirmation prompt.'),
      DATABASE_CREATE_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseParameterGroupAttachOptions,
      commandInstance: Command
    ) => {
      write(
        await service.parameterGroupAttach(databaseId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    withWait(
      command
        .command('detach <databaseId>')
        .description(
          'Detach the parameter group. The database keeps its current settings until another group is attached.'
        )
        .option('--restart', 'Restart every node after detaching.')
        .option('--force', 'Skip the restart confirmation prompt.'),
      DATABASE_CREATE_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseParameterGroupDetachOptions,
      commandInstance: Command
    ) => {
      write(
        await service.parameterGroupDetach(databaseId, options),
        commandInstance
      );
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildVpcCommand(service: TirDatabaseService, write: Write): Command {
  const command = new Command('vpc').description(
    'Attach the database to a VPC or detach it. Every node restarts.'
  );
  addTirContextOptions(
    withWait(
      command
        .command('attach <databaseId>')
        .description(
          'Move the database onto a VPC subnet. Every node restarts and connections are dropped. Always asks first.'
        )
        .requiredOption('--vpc-id <id>', 'VPC to attach.')
        .option('--subnet-id <id>', 'Subnet of --vpc-id.')
        .option('--force', 'Skip the confirmation prompt.'),
      DATABASE_VPC_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseVpcAttachOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcAttach(databaseId, options), commandInstance);
    }
  );
  addTirContextOptions(
    withWait(
      command
        .command('detach <databaseId>')
        .description(
          'Detach the customer VPC and fall back onto the project default. Every node restarts. Always asks first.'
        )
        .requiredOption('--vpc-id <id>', 'The VPC currently attached.')
        .option('--force', 'Skip the confirmation prompt.'),
      DATABASE_VPC_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseVpcDetachOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcDetach(databaseId, options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildSnapshotCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('snapshot').description(
    'Take, list, delete and restore snapshots, and manage the automatic schedule.'
  );
  command.addCommand(buildScheduleCommand(service, write));

  addTirContextOptions(
    command
      .command('list <databaseId>')
      .description('List the snapshots, newest first.')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseContextOptions,
      commandInstance: Command
    ) => {
      write(await service.snapshotList(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    withWait(
      command
        .command('create <databaseId>')
        .description(
          'Take a snapshot of the primary. Snapshots consume storage, which is billed.'
        )
        .requiredOption(
          '--name <name>',
          'Snapshot name: 1-63 lowercase letters, digits and hyphens.'
        ),
      DATABASE_SNAPSHOT_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseSnapshotCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.snapshotCreate(databaseId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <databaseId> <snapshotId>')
      .description('Delete one snapshot. Always asks first.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      databaseId: string,
      snapshotId: string,
      options: TirDatabaseSnapshotDeleteOptions,
      commandInstance: Command
    ) => {
      write(
        await service.snapshotDelete(databaseId, snapshotId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    withWait(
      command
        .command('restore <databaseId> <snapshotId>')
        .description(
          'Create a new database from a completed snapshot. The source is untouched and the new database is billed.'
        )
        .requiredOption(
          '--name <name>',
          'Name for the new database: 3-50 lowercase letters, digits and hyphens; starts with a letter, ends with a letter or digit.'
        ),
      DATABASE_CREATE_WAIT_TIMEOUT
    )
  ).action(
    async (
      databaseId: string,
      snapshotId: string,
      options: TirDatabaseSnapshotRestoreOptions,
      commandInstance: Command
    ) => {
      write(
        await service.snapshotRestore(databaseId, snapshotId, options),
        commandInstance
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildScheduleCommand(
  service: TirDatabaseService,
  write: Write
): Command {
  const command = new Command('schedule').description(
    'Show or change the automatic snapshot schedule. All times are IST.'
  );
  addTirContextOptions(
    command
      .command('get <databaseId>')
      .description('Show the schedule as stored.')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseContextOptions,
      commandInstance: Command
    ) => {
      write(await service.scheduleGet(databaseId, options), commandInstance);
    }
  );
  addTirContextOptions(
    command
      .command('update <databaseId>')
      .description(
        'Turn automatic snapshots on or edit them. A flag left out keeps its current value. --disable turns them off and keeps existing snapshots.'
      )
      .option(
        '--cron <cron>',
        'Five-field cron in IST, at most once an hour. Daily "0 2 * * *", every 6 hours "0 */6 * * *", weekly "0 2 * * 0".'
      )
      .option('--retention <count>', 'How many snapshots to keep, 1-60.')
      .option(
        '--disable',
        'Turn the schedule off. Existing snapshots are kept.'
      )
      .option(
        '--force',
        'Skip the confirmation prompt when lowering retention.'
      )
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('database snapshot schedule update 9101 --cron "0 2 * * *" --retention 7')}\n`
      )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseScheduleUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.scheduleUpdate(databaseId, options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildUserCommand(service: TirDatabaseService, write: Write): Command {
  const command = new Command('user').description(
    'List the live database logins and reset a password.'
  );
  addTirContextOptions(
    command
      .command('list <databaseId>')
      .description('List the live customer logins. Platform roles are hidden.')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseContextOptions,
      commandInstance: Command
    ) => {
      write(await service.userList(databaseId, options), commandInstance);
    }
  );
  addTirContextOptions(
    command
      .command('reset-password <databaseId> <username>')
      .description(
        'Set a new password for a login. The password is never printed.'
      )
      .option(
        '--password-file <path>',
        'File with the new password, or - for stdin. Never pass the password itself.'
      )
  ).action(
    async (
      databaseId: string,
      username: string,
      options: TirDatabaseUserResetPasswordOptions,
      commandInstance: Command
    ) => {
      write(
        await service.userResetPassword(databaseId, username, options),
        commandInstance
      );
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

function buildAlertCommand(service: TirDatabaseService, write: Write): Command {
  const command = new Command('alert').description(
    'List, attach and detach database alerts.'
  );
  addTirContextOptions(
    command
      .command('list <databaseId>')
      .description('List the alerts attached to the database.')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseContextOptions,
      commandInstance: Command
    ) => {
      write(await service.alertList(databaseId, options), commandInstance);
    }
  );
  addTirContextOptions(
    command
      .command('attach <databaseId>')
      .description(
        `Attach an existing database alert. The rule comes from \`${formatTirCommand('alert list --resource-type database')}\`.`
      )
      .requiredOption(
        '--alert-id <id>',
        `Alert rule id (from \`${formatTirCommand('alert list --resource-type database')}\`).`
      )
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseAlertAttachOptions,
      commandInstance: Command
    ) => {
      write(await service.alertAttach(databaseId, options), commandInstance);
    }
  );
  addTirContextOptions(
    command
      .command('detach <databaseId>')
      .description('Detach an alert. Always asks first.')
      .requiredOption('--alert-id <id>', 'Alert rule id to detach.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      databaseId: string,
      options: TirDatabaseAlertDetachOptions,
      commandInstance: Command
    ) => {
      write(await service.alertDetach(databaseId, options), commandInstance);
    }
  );
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function withWait(command: Command, defaultTimeout: string): Command {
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

function collectValues(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function warningsOf(result: TirDatabaseCommandResult): readonly string[] {
  return 'warnings' in result && result.warnings !== undefined
    ? result.warnings
    : [];
}
