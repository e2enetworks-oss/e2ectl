// tir database allowlist and tir database user: the IP allowlist and the
// database logins.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { TirDatabaseAccessService } from './access-service.js';
import { collectValues, type Write } from './command-flags.js';
import type {
  TirDatabaseAllowlistUpdateOptions,
  TirDatabaseContextOptions,
  TirDatabaseUserResetPasswordOptions
} from './types.js';

export function buildAllowlistCommand(
  service: TirDatabaseAccessService,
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

export function buildUserCommand(
  service: TirDatabaseAccessService,
  write: Write
): Command {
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
