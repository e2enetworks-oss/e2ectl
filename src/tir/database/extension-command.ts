// tir database extension: list the installable extensions and add them.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { collectValues, type Write } from './command-flags.js';
import type { TirDatabaseExtensionService } from './extension-service.js';
import type {
  TirDatabaseContextOptions,
  TirDatabaseExtensionAddOptions
} from './types.js';

export function buildExtensionCommand(
  service: TirDatabaseExtensionService,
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
