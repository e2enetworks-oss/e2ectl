// tir database parameter-group, vpc and alert: attach and detach what a
// database links to.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import type { TirDatabaseAttachService } from './attach-service.js';
import { withWait, type Write } from './command-flags.js';
import type {
  TirDatabaseAlertAttachOptions,
  TirDatabaseAlertDetachOptions,
  TirDatabaseContextOptions,
  TirDatabaseParameterGroupAttachOptions,
  TirDatabaseParameterGroupDetachOptions,
  TirDatabaseVpcAttachOptions,
  TirDatabaseVpcDetachOptions
} from './types.js';
import {
  DATABASE_CREATE_WAIT_TIMEOUT,
  DATABASE_VPC_WAIT_TIMEOUT
} from './wait.js';

export function buildParameterGroupCommand(
  service: TirDatabaseAttachService,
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

export function buildVpcCommand(
  service: TirDatabaseAttachService,
  write: Write
): Command {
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

export function buildAlertCommand(
  service: TirDatabaseAttachService,
  write: Write
): Command {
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
