import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirSfsResult } from './formatter.js';
import { TirSfsService } from './service.js';
import type {
  TirSfsCommandResult,
  TirSfsContextOptions,
  TirSfsCreateOptions,
  TirSfsDeleteOptions,
  TirSfsResizeOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirSfsCommand(runtime: CliRuntime): Command {
  const service = new TirSfsService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirSfsClient: (credentials) =>
      runtime.createTirSfsClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
  const command = new Command('sfs').description(
    'Manage TIR shared file systems (SFS): storage that containers, VMs and training clusters mount.'
  );
  const write = (result: TirSfsCommandResult, commandInstance: Command) => {
    if (result.action === 'resize' && !result.changed) {
      runtime.stderr.write(
        `SFS ${result.sfs_id} is already ${result.item.size_gb ?? '?'} GB; nothing changed.\n`
      );
    }
    runtime.stdout.write(
      renderTirSfsResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand('help [command]', 'Show help for a tir sfs command');

  addTirContextOptions(
    command.command('list').description('List the SFS in this project.')
  ).action(async (options: TirSfsContextOptions, commandInstance: Command) => {
    write(await service.list(options), commandInstance);
  });

  addTirContextOptions(
    command.command('get <sfsId>').description('Show one SFS.')
  ).action(
    async (
      sfsId: string,
      options: TirSfsContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(sfsId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create an SFS. It is ready at once; mount it on a container or training cluster.'
      )
      .requiredOption(
        '--name <name>',
        'Name: up to 30 lowercase letters, digits and dashes, starting with a letter.'
      )
      .requiredOption('--size <size>', 'Size in GB, 250 or more.')
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('sfs create --name shared --size 500')}\n`
      )
  ).action(async (options: TirSfsCreateOptions, commandInstance: Command) => {
    write(await service.create(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('resize <sfsId>')
      .description(
        'Grow an SFS. It stays mounted and online; it cannot shrink.'
      )
      .requiredOption('--size <size>', 'New size in GB, above the current one.')
  ).action(
    async (
      sfsId: string,
      options: TirSfsResizeOptions,
      commandInstance: Command
    ) => {
      write(await service.resize(sfsId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <sfsId>')
      .description('Delete an SFS that nothing mounts, and its files.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      sfsId: string,
      options: TirSfsDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(sfsId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
