// tir database snapshot: take, list, delete and restore snapshots, and the
// snapshot schedule.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import { withWait, type Write } from './command-flags.js';
import type { TirDatabaseSnapshotService } from './snapshot-service.js';
import type {
  TirDatabaseContextOptions,
  TirDatabaseScheduleUpdateOptions,
  TirDatabaseSnapshotCreateOptions,
  TirDatabaseSnapshotDeleteOptions,
  TirDatabaseSnapshotRestoreOptions
} from './types.js';
import {
  DATABASE_CREATE_WAIT_TIMEOUT,
  DATABASE_SNAPSHOT_WAIT_TIMEOUT
} from './wait.js';

export function buildSnapshotCommand(
  service: TirDatabaseSnapshotService,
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
  service: TirDatabaseSnapshotService,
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
