import { Command, Option } from 'commander';

import { addContextOptions } from '../../app/context-options.js';
import { formatMyAccountCommand } from '../api.js';
import type { CliRuntime } from '../../app/index.js';
import { renderVolumeResult, renderVolumeSnapshotResult } from './formatter.js';
import { VolumeService } from './service.js';
import type {
  VolumeContextOptions,
  VolumeCreateOptions,
  VolumeDeleteOptions,
  VolumePlansOptions,
  VolumeResizeOptions,
  VolumeSnapshotDeleteOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildVolumeCommand(runtime: CliRuntime): Command {
  const service = new VolumeService({
    confirm: (message) => runtime.confirm(message),
    createVolumeClient: (credentials) =>
      runtime.createVolumeClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
  const command = new Command('volume').description(
    'Manage MyAccount block storage volumes.'
  );

  command.helpCommand('help [command]', 'Show help for a volume command');
  command.addCommand(buildVolumePlanCommand(service, runtime));
  command.addCommand(buildVolumeSnapshotCommand(service, runtime));

  addContextOptions(
    command
      .command('list')
      .description(
        'List block storage volumes for the selected profile or environment credentials.'
      )
  ).action(async (options: VolumeContextOptions, commandInstance: Command) => {
    const result = await service.listVolumes(options);
    runtime.stdout.write(
      renderVolumeResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  });

  addContextOptions(
    command
      .command('create')
      .description(
        `Create a block storage volume. Inspect \`${formatMyAccountCommand('volume plan list')}\` first so the CLI can derive IOPS from a valid size.`
      )
      .requiredOption('--name <name>', 'Volume name.')
      .requiredOption('--size <size>', 'Volume size in GB.')
      .addOption(
        new Option('--billing-type <billingType>', 'Billing type.')
          .choices(['hourly', 'committed'])
          .default('hourly')
      )
      .option(
        '--committed-plan-id <committedPlanId>',
        `Committed volume plan identifier from \`${formatMyAccountCommand('volume plan list')}\`.`
      )
      .addOption(
        new Option(
          '--post-commit-behavior <behavior>',
          'What happens when the committed term ends (committed billing only).'
        )
          .choices(['auto-renew', 'hourly'])
          .default('auto-renew')
      )
  ).action(async (options: VolumeCreateOptions, commandInstance: Command) => {
    const result = await service.createVolume(options);
    runtime.stdout.write(
      renderVolumeResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  });

  addContextOptions(
    command
      .command('resize <volumeId>')
      .description(
        'Grow an attached volume to a larger size from volume plan list. E2E resizes it through the node it is attached to; the volume keeps its name and data.'
      )
      .requiredOption('--size <size>', 'New size in GB, from volume plan list.')
      .option('--force', 'Skip the confirmation prompt.')
      .addHelpText(
        'after',
        `\nExample:\n  ${formatMyAccountCommand('volume resize 5 --size 250 --force')}\nSizes come from ${formatMyAccountCommand('volume plan list')}.\n`
      )
  ).action(
    async (
      volumeId: string,
      options: VolumeResizeOptions,
      commandInstance: Command
    ) => {
      const result = await service.resizeVolume(volumeId, options);
      runtime.stdout.write(
        renderVolumeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command.command('get <volumeId>').description('Get details for a volume.')
  ).action(
    async (
      volumeId: string,
      options: VolumeContextOptions,
      commandInstance: Command
    ) => {
      const result = await service.getVolume(volumeId, options);
      runtime.stdout.write(
        renderVolumeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('delete <volumeId>')
      .description('Delete a volume.')
      .option('--force', 'Skip the interactive confirmation prompt.')
  ).action(
    async (
      volumeId: string,
      options: VolumeDeleteOptions,
      commandInstance: Command
    ) => {
      const result = await service.deleteVolume(volumeId, options);
      runtime.stdout.write(
        renderVolumeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildVolumePlanCommand(
  service: VolumeService,
  runtime: CliRuntime
): Command {
  const command = new Command('plan').description(
    'Discover volume plans before creation.'
  );

  command.helpCommand('help [command]', 'Show help for a volume plan command');
  addContextOptions(
    command
      .command('list')
      .description(
        'Discover available volume sizes, derived IOPS, and committed options before creation.'
      )
      .option(
        '--size <size>',
        'Inspect one size in GB with exact committed pricing.'
      )
      .option(
        '--available-only',
        'Hide sizes that are currently unavailable in inventory.'
      )
  ).action(async (options: VolumePlansOptions, commandInstance: Command) => {
    const result = await service.listVolumePlans(options);
    runtime.stdout.write(
      renderVolumeResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  });

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildVolumeSnapshotCommand(
  service: VolumeService,
  runtime: CliRuntime
): Command {
  const command = new Command('snapshot').description(
    'Take, list and delete volume snapshots, and restore one as a new volume (the volume is not changed). The volume must be attached to a node.'
  );
  const write = (
    result: Awaited<ReturnType<VolumeService['listSnapshots']>>,
    commandInstance: Command
  ): void => {
    runtime.stdout.write(
      renderVolumeSnapshotResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand(
    'help [command]',
    'Show help for a volume snapshot command'
  );

  addContextOptions(
    command
      .command('list <volumeId>')
      .description('List the snapshots of a volume.')
  ).action(
    async (
      volumeId: string,
      options: VolumeContextOptions,
      instance: Command
    ) => {
      write(await service.listSnapshots(volumeId, options), instance);
    }
  );

  addContextOptions(
    command
      .command('create <volumeId>')
      .description(
        'Take a snapshot of an attached volume. It is ready when snapshot list shows it.'
      )
      .requiredOption('--name <name>', 'Snapshot name.')
  ).action(
    async (
      volumeId: string,
      options: VolumeContextOptions & { name: string },
      instance: Command
    ) => {
      write(await service.createSnapshot(volumeId, options), instance);
    }
  );

  addContextOptions(
    command
      .command('delete <volumeId> <snapshotId>')
      .description('Delete a volume snapshot.')
      .option('--force', 'Skip the interactive confirmation prompt.')
  ).action(
    async (
      volumeId: string,
      snapshotId: string,
      options: VolumeSnapshotDeleteOptions,
      instance: Command
    ) => {
      write(
        await service.deleteSnapshot(volumeId, snapshotId, options),
        instance
      );
    }
  );

  addContextOptions(
    command
      .command('restore <volumeId> <snapshotId>')
      .description(
        'Restore a snapshot as a new volume. The volume is not changed; the new volume is billed like any volume.'
      )
      .requiredOption('--name <name>', 'Name for the new volume.')
  ).action(
    async (
      volumeId: string,
      snapshotId: string,
      options: VolumeContextOptions & { name: string },
      instance: Command
    ) => {
      write(
        await service.saveSnapshotAsVolume(volumeId, snapshotId, options),
        instance
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
