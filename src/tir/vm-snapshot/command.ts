import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirVmSnapshotResult } from './formatter.js';
import {
  TirVmSnapshotService,
  VM_SNAPSHOT_CREATE_WAIT_TIMEOUT,
  VM_SNAPSHOT_RESTORE_WAIT_TIMEOUT,
  VM_SNAPSHOT_STATUSES,
  VM_SNAPSHOT_TYPES
} from './service.js';
import type {
  TirVmSnapshotCommandResult,
  TirVmSnapshotContextOptions,
  TirVmSnapshotCreateOptions,
  TirVmSnapshotDeleteOptions,
  TirVmSnapshotListOptions,
  TirVmSnapshotRestoreOptions,
  TirVmSnapshotScheduleUpdateOptions,
  TirVmSnapshotUpdateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

const BILLING_NOTE =
  'A ready snapshot is billed for the storage it keeps until you delete it, even after its VM is deleted.';

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function example(text: string): string {
  return `\nExample:\n  ${formatTirCommand(`vm snapshot ${text}`)}\n`;
}

function addWait(command: Command, timeout: string, help: string): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      timeout
    );
}

export function buildTirVmSnapshotCommand(runtime: CliRuntime): Command {
  const service = new TirVmSnapshotService(runtime);
  const command = new Command('snapshot').description(
    'Snapshots of a VM disk: take, restore, rename (update), delete and schedule them. A snapshot outlives its VM.'
  );
  const write = (
    result: TirVmSnapshotCommandResult,
    commandInstance: Command
  ): void => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirVmSnapshotResult(result, json));
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir vm snapshot command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description(
        "List the project's VM snapshots, newest first, including snapshots of deleted VMs."
      )
      .option('--vm-id <vmId>', 'Only the snapshots of this VM.')
      .option('--name <text>', 'Only names containing this text (any case).')
      .option(
        '--status <status>',
        `Only these statuses: ${VM_SNAPSHOT_STATUSES.join(', ')}. Comma-separated or repeated.`,
        collect
      )
      .option(
        '--type <type>',
        `Only these types: ${VM_SNAPSHOT_TYPES.join(', ')}. Comma-separated or repeated.`,
        collect
      )
  ).action(
    async (options: TirVmSnapshotListOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('create <vmId>')
        .description(
          `Take a snapshot of a running or stopped VM's disk. Does not ask; nothing is charged up front. ${BILLING_NOTE}`
        )
        .option(
          '--name <name>',
          'Letters, digits, - and _, up to 128 (default: the date and time).'
        )
        .addHelpText('after', example('create 4102 --name pre-upgrade --wait')),
      VM_SNAPSHOT_CREATE_WAIT_TIMEOUT,
      'Wait until the snapshot is ready.'
    )
  ).action(
    async (
      vmId: string,
      options: TirVmSnapshotCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.create(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update <snapshotId>')
      .description(
        "Rename a snapshot. The name is a label only. The snapshot's VM must still exist."
      )
      .requiredOption(
        '--name <name>',
        'New name: letters, digits, - and _, up to 255.'
      )
  ).action(
    async (
      snapshotId: string,
      options: TirVmSnapshotUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(snapshotId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <snapshotId>')
      .description(
        'Delete a snapshot, also after its VM is deleted; its storage billing stops. Always asks first.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      snapshotId: string,
      options: TirVmSnapshotDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(snapshotId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('restore <snapshotId>')
        .description(
          "Replace the VM's disk with the snapshot. Changes since it was taken are lost and the VM stays offline until it finishes; check `vm get` afterwards, because a local restore may start it and an object-storage restore leaves it stopped. Always asks first."
        )
        .option('--force', 'Skip the confirmation prompt.')
        .addHelpText('after', example('restore 9001 --force --wait')),
      VM_SNAPSHOT_RESTORE_WAIT_TIMEOUT,
      'Wait until the restore finishes.'
    )
  ).action(
    async (
      snapshotId: string,
      options: TirVmSnapshotRestoreOptions,
      commandInstance: Command
    ) => {
      write(await service.restore(snapshotId, options), commandInstance);
    }
  );

  command.addCommand(buildScheduleCommand(service, write));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildScheduleCommand(
  service: TirVmSnapshotService,
  write: (result: TirVmSnapshotCommandResult, command: Command) => void
): Command {
  const schedule = new Command('schedule').description(
    "A VM's automatic snapshots."
  );
  schedule.helpCommand('help [command]', 'Show help for a schedule command');

  addTirContextOptions(
    schedule
      .command('get <vmId>')
      .description(
        "Show the VM's automatic-snapshot schedule: on or off, cron (IST) and how many to keep."
      )
  ).action(
    async (
      vmId: string,
      options: TirVmSnapshotContextOptions,
      commandInstance: Command
    ) => {
      write(await service.scheduleGet(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    schedule
      .command('update <vmId>')
      .description(
        `Turn automatic snapshots on or change them (--cron and/or --retention), or off (--disable). A flag left out keeps its current value. Scheduled snapshots beyond the keep count are deleted, oldest first; manual ones are kept. ${BILLING_NOTE}`
      )
      .option(
        '--cron <cron>',
        "Five fields, read in IST: '0 2 * * *' daily at 02:00, '0 */6 * * *' every 6 hours, '0 2 * * 0' Sundays at 02:00."
      )
      .option(
        '--retention <n>',
        'How many scheduled snapshots to keep, 1 to 60. Lowering it below the count kept asks first.'
      )
      .option(
        '--disable',
        'Turn automatic snapshots off. Snapshots already taken are kept.'
      )
      .option('--force', 'Skip the confirmation prompt.')
      .addHelpText(
        'after',
        example("schedule update 4102 --cron '0 2 * * *' --retention 7")
      )
  ).action(
    async (
      vmId: string,
      options: TirVmSnapshotScheduleUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.scheduleUpdate(vmId, options), commandInstance);
    }
  );

  return schedule;
}
