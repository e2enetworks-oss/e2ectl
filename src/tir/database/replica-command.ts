// tir database replica: add or remove a read replica.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { withWait, type Write } from './command-flags.js';
import type { TirDatabaseReplicaService } from './replica-service.js';
import type {
  TirDatabaseReplicaAddOptions,
  TirDatabaseReplicaRemoveOptions
} from './types.js';
import { DATABASE_RESIZE_WAIT_TIMEOUT } from './wait.js';

export function buildReplicaCommand(
  service: TirDatabaseReplicaService,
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
