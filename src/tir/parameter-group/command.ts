import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirParameterGroupResult } from './formatter.js';
import { TirParameterGroupService } from './service.js';
import type {
  TirParameterGroupCommandResult,
  TirParameterGroupContextOptions,
  TirParameterGroupCreateOptions,
  TirParameterGroupDeleteOptions,
  TirParameterGroupUpdateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirParameterGroupCommand(runtime: CliRuntime): Command {
  const service = new TirParameterGroupService({
    confirm: (message) => runtime.confirm(message),
    createTirParameterGroupClient: (credentials) =>
      runtime.createTirParameterGroupClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    prompt: (message) => runtime.prompt(message),
    store: runtime.store
  });
  const command = new Command('parameter-group').description(
    'Manage reusable PostgreSQL settings for TIR databases. A group belongs to one project and location and is visible only to the user who created it.'
  );
  const write = (
    result: TirParameterGroupCommandResult,
    commandInstance: Command
  ): void => {
    runtime.stdout.write(
      renderTirParameterGroupResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir parameter-group command'
  );

  command.addCommand(buildTemplateCommand(service, write));

  addTirContextOptions(
    command
      .command('list')
      .description(
        'List the parameter groups you created in this project and location.'
      )
  ).action(
    async (
      options: TirParameterGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <parameterGroupId>')
      .description(
        'Show one parameter group with its overrides and attached databases.'
      )
  ).action(
    async (
      parameterGroupId: string,
      options: TirParameterGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(parameterGroupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create a parameter group from a template. Overrides are optional.'
      )
      .requiredOption(
        '--name <name>',
        'Name: starts with a lowercase letter; lowercase letters, digits and hyphens; 3-63.'
      )
      .requiredOption(
        '--template-id <id>',
        `Template to base the group on (from ${formatTirCommand('parameter-group template list')}).`
      )
      .option('--description <text>', 'Description, up to 255 characters.')
      .option(
        '--parameter <name=value>',
        'Set an override. Repeat for more. The value may contain =.',
        collectValues
      )
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('parameter-group create --name fast-pg --template-id <template-id> --parameter max_connections=200')}\nFind <template-id> with ${formatTirCommand('parameter-group template list')}.\n`
      )
  ).action(
    async (
      options: TirParameterGroupCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update <parameterGroupId>')
      .description(
        'Edit a parameter group. --parameter merges into the current overrides and is applied to attached running databases now.'
      )
      .option('--name <name>', 'New name.')
      .option('--description <text>', 'New description, up to 255 characters.')
      .option(
        '--parameter <name=value>',
        'Set or replace an override. Repeat for more.',
        collectValues
      )
      .option(
        '--unset-parameter <name>',
        'Remove an override. Repeat for more.',
        collectValues
      )
      .option('--clear-parameters', 'Remove every override.')
      .option(
        '--force',
        'Skip the confirmation prompt when attached databases are updated.'
      )
  ).action(
    async (
      parameterGroupId: string,
      options: TirParameterGroupUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(parameterGroupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <parameterGroupId>')
      .description('Delete an unattached parameter group. Always asks first.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      parameterGroupId: string,
      options: TirParameterGroupDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(parameterGroupId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

type Write = (
  result: TirParameterGroupCommandResult,
  commandInstance: Command
) => void;

function buildTemplateCommand(
  service: TirParameterGroupService,
  write: Write
): Command {
  const command = new Command('template').description(
    'Show the parameter-group templates and the settings they tune.'
  );

  addTirContextOptions(
    command.command('list').description('List the parameter-group templates.')
  ).action(
    async (
      options: TirParameterGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.listTemplates(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <templateId>')
      .description('Show one template with every tunable parameter.')
  ).action(
    async (
      templateId: string,
      options: TirParameterGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.getTemplate(templateId, options), commandInstance);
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
