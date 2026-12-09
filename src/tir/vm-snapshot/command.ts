import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { renderTirVmSnapshotResult } from './formatter.js';
import { TirVmSnapshotService } from './service.js';
import type { TirVmSnapshotContextOptions } from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirVmSnapshotCommand(runtime: CliRuntime): Command {
  const service = new TirVmSnapshotService({
    createTirVmSnapshotClient: (credentials) =>
      runtime.createTirVmSnapshotClient(credentials),
    store: runtime.store
  });
  const command = new Command('snapshot').description(
    'Snapshots of a VM disk.'
  );

  command.helpCommand(
    'help [command]',
    'Show help for a tir vm snapshot command'
  );

  addTirContextOptions(
    command.command('list').description('List vm-snapshot items.')
  ).action(
    async (options: TirVmSnapshotContextOptions, commandInstance: Command) => {
      const result = await service.list(options);
      runtime.stdout.write(
        renderTirVmSnapshotResult(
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
