import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirAlertResult } from './formatter.js';
import {
  TIR_ALERT_METRIC_HELP,
  TIR_ALERT_OPERATORS,
  TIR_ALERT_RESOURCE_TYPES,
  TIR_ALERT_SEVERITIES,
  TirAlertService
} from './service.js';
import type {
  TirAlertCommandResult,
  TirAlertContextOptions,
  TirAlertCreateOptions,
  TirAlertDeleteOptions,
  TirAlertGroupCreateOptions,
  TirAlertGroupTestOptions,
  TirAlertGroupUpdateOptions,
  TirAlertListOptions,
  TirAlertUpdateOptions
} from './types.js';

const SLACK_TOKEN_FILE_HELP =
  'Slack group, token mode: a file holding the bot token (xoxb-...), or - to read it from stdin.';
const CHANNEL_ID_HELP =
  'Slack group, token mode: the ID of the channel the bot posts to, such as C0123456789.';
const SLACK_GROUP_EXAMPLES = `\nA Slack group sends through an incoming webhook (--url) or a bot token (--slack-token-file with --channel-id).\n\nExamples:\n  ${formatTirCommand('alert group create --name ops-email --type email --member-email ops@example.com')}\n  ${formatTirCommand('alert group create --name ops-slack --type slack --slack-token-file ./slack-token --channel-id C0123456789')}\n`;

interface GlobalOptions {
  json?: boolean;
}

export function buildTirAlertCommand(runtime: CliRuntime): Command {
  const service = new TirAlertService({
    confirm: (message) => runtime.confirm(message),
    createTirAlertClient: (credentials) =>
      runtime.createTirAlertClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
  const write = (result: TirAlertCommandResult, command: Command): void => {
    if ('changed' in result && !result.changed) {
      runtime.stderr.write(
        'Nothing changed: the values given are the current ones.\n'
      );
    }
    runtime.stdout.write(
      renderTirAlertResult(
        result,
        command.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };
  const command = new Command('alert').description(
    'Manage TIR alert rules and the notification groups they tell.'
  );

  command.helpCommand('help [command]', 'Show help for a tir alert command');
  command.addCommand(buildGroupCommand(service, write));

  addTirContextOptions(
    command
      .command('list')
      .description('List the alert rules in this project and location.')
      .addOption(
        new Option(
          '--resource-type <type>',
          'Only rules for this kind of resource.'
        ).choices(TIR_ALERT_RESOURCE_TYPES)
      )
  ).action(async (options: TirAlertListOptions, commandInstance: Command) => {
    write(await service.list(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('get <alertId>')
      .description('Show one alert rule and the resources it is attached to.')
  ).action(
    async (
      alertId: string,
      options: TirAlertContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(alertId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        `Create an alert rule for one resource type: ${TIR_ALERT_RESOURCE_TYPES.join(', ')}. It watches nothing until you attach it, for example with \`${formatTirCommand('container alert attach <containerId> --alert-id <id>')}\`.`
      )
      .requiredOption('--name <name>', 'Rule name, unique in the project.')
      .addOption(
        new Option(
          '--resource-type <type>',
          'Kind of resource it watches. Not load-balancer, autoscale-group or database in Chennai3.'
        )
          .choices(TIR_ALERT_RESOURCE_TYPES)
          .makeOptionMandatory()
      )
      .requiredOption('--metric <metric>', TIR_ALERT_METRIC_HELP)
      .addOption(
        new Option(
          '--operator <operator>',
          'Comparison. Not taken by xid_error and slurm_nodes_down, which have a fixed condition.'
        ).choices(TIR_ALERT_OPERATORS)
      )
      .option(
        '--threshold <number>',
        'Value to compare with; 0 to 100 for percentage metrics. Not taken by xid_error and slurm_nodes_down.'
      )
      .addOption(
        new Option('--severity <severity>', 'Severity.')
          .choices(TIR_ALERT_SEVERITIES)
          .makeOptionMandatory()
      )
      .option(
        '--duration <duration>',
        'How long the condition must hold before it alerts, such as 30s, 5m or 1h.',
        '5m'
      )
      .requiredOption(
        '--group-id <id>',
        `Notification group to tell (from ${formatTirCommand('alert group list')}). Repeat for more.`,
        collectValues
      )
  ).action(async (options: TirAlertCreateOptions, commandInstance: Command) => {
    write(await service.create(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('update <alertId>')
      .description(
        'Change an alert rule. Only the flags given change; --group-id replaces the groups.'
      )
      .option('--name <name>', 'New rule name.')
      .option(
        '--metric <metric>',
        'New metric, for the same kind of resource. Changing to a metric other than xid_error or slurm_nodes_down needs --operator and --threshold.'
      )
      .addOption(
        new Option('--operator <operator>', 'New comparison.').choices(
          TIR_ALERT_OPERATORS
        )
      )
      .option('--threshold <number>', 'New value to compare with.')
      .addOption(
        new Option('--severity <severity>', 'New severity.').choices(
          TIR_ALERT_SEVERITIES
        )
      )
      .option('--duration <duration>', 'New duration, such as 5m.')
      .option(
        '--group-id <id>',
        'Notification group to tell. Repeat for more; the list replaces the current one.',
        collectValues
      )
  ).action(
    async (
      alertId: string,
      options: TirAlertUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(alertId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <alertId>')
      .description(
        'Delete an alert rule. It is detached from every resource it watches.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      alertId: string,
      options: TirAlertDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(alertId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildGroupCommand(
  service: TirAlertService,
  write: (result: TirAlertCommandResult, command: Command) => void
): Command {
  const command = new Command('group').description(
    'Manage the notification groups alert rules tell: email or Slack.'
  );

  command.helpCommand(
    'help [command]',
    'Show help for a tir alert group command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description('List the notification groups in this project.')
  ).action(
    async (options: TirAlertContextOptions, commandInstance: Command) => {
      write(await service.listGroups(options), commandInstance);
    }
  );

  addTirContextOptions(
    command.command('get <groupId>').description('Show one notification group.')
  ).action(
    async (
      groupId: string,
      options: TirAlertContextOptions,
      commandInstance: Command
    ) => {
      write(await service.getGroup(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description('Create a notification group.')
      .requiredOption('--name <name>', 'Group name, unique in the project.')
      .addOption(
        new Option('--type <type>', 'How the group is told.')
          .choices(['email', 'slack'])
          .makeOptionMandatory()
      )
      .option(
        '--member-email <email>',
        'Email group: a project member to tell. Repeat for more.',
        collectValues
      )
      .option(
        '--url <url>',
        'Slack group: the Slack incoming-webhook URL (https://hooks.slack.com/services/...).'
      )
      .option('--slack-token-file <path>', SLACK_TOKEN_FILE_HELP)
      .option('--channel-id <id>', CHANNEL_ID_HELP)
      .option('--description <text>', 'Description.')
      .addHelpText('after', SLACK_GROUP_EXAMPLES)
  ).action(
    async (options: TirAlertGroupCreateOptions, commandInstance: Command) => {
      write(await service.createGroup(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update <groupId>')
      .description(
        'Change a notification group. Only the flags given change; --member-email replaces the members.'
      )
      .option('--name <name>', 'New group name.')
      .option('--description <text>', 'New description.')
      .option(
        '--member-email <email>',
        'Email group: a project member to tell. Repeat for more; the list replaces the current one.',
        collectValues
      )
      .option('--url <url>', 'Slack group: a new Slack incoming-webhook URL.')
      .option(
        '--slack-token-file <path>',
        `${SLACK_TOKEN_FILE_HELP} Needs --channel-id.`
      )
      .option(
        '--channel-id <id>',
        `${CHANNEL_ID_HELP} Needs --slack-token-file.`
      )
  ).action(
    async (
      groupId: string,
      options: TirAlertGroupUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.updateGroup(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('test')
      .description(
        'Send a sample alert to Slack to check a webhook URL or a bot token and channel before you save them in a group.'
      )
      .option('--url <url>', 'The Slack incoming-webhook URL to test.')
      .option('--slack-token-file <path>', SLACK_TOKEN_FILE_HELP)
      .option('--channel-id <id>', CHANNEL_ID_HELP)
      .addHelpText(
        'after',
        `\nExamples:\n  ${formatTirCommand('alert group test --url https://hooks.slack.com/services/T000/B000/XXXX')}\n  ${formatTirCommand('alert group test --slack-token-file ./slack-token --channel-id C0123456789')}\n`
      )
  ).action(
    async (options: TirAlertGroupTestOptions, commandInstance: Command) => {
      write(await service.testGroup(options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function collectValues(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}
