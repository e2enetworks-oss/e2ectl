import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirPfsResult } from './formatter.js';
import { PFS_DEFAULT_WAIT_TIMEOUT, TirPfsService } from './service.js';
import type {
  TirPfsCommandResult,
  TirPfsContextOptions,
  TirPfsCreateOptions,
  TirPfsDeleteOptions,
  TirPfsResizeOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirPfsCommand(runtime: CliRuntime): Command {
  const service = new TirPfsService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirPfsClient: (credentials) =>
      runtime.createTirPfsClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    store: runtime.store
  });
  const command = new Command('pfs').description(
    'Manage TIR parallel file systems (PFS), offered in Delhi only.'
  );
  const write = (result: TirPfsCommandResult, commandInstance: Command) => {
    if (result.action === 'resize' && !result.changed) {
      runtime.stderr.write(
        `PFS ${result.pfs_id} is already ${result.item.size_gb ?? '?'} GB; nothing changed.\n`
      );
    }
    runtime.stdout.write(
      renderTirPfsResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand('help [command]', 'Show help for a tir pfs command');

  addTirContextOptions(
    command.command('list').description('List the PFS in this project.')
  ).action(async (options: TirPfsContextOptions, commandInstance: Command) => {
    write(await service.list(options), commandInstance);
  });

  addTirContextOptions(
    command.command('get <pfsId>').description('Show one PFS.')
  ).action(
    async (
      pfsId: string,
      options: TirPfsContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(pfsId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create a PFS. It takes a while to set up; pass --wait to wait until it is ok.'
      )
      .requiredOption(
        '--name <name>',
        'Name: up to 50 lowercase letters, digits and dashes, starting with a letter.'
      )
      .requiredOption('--size <size>', 'Size in GB, 1000 or more.')
      .option('--wait', 'Wait until the PFS is ok.')
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        PFS_DEFAULT_WAIT_TIMEOUT
      )
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('pfs create --name scratch --size 2000 --wait')}\n`
      )
  ).action(async (options: TirPfsCreateOptions, commandInstance: Command) => {
    write(await service.create(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('resize <pfsId>')
      .description(
        'Grow a PFS that is ok. With --wait, also checks that the new size applied.'
      )
      .requiredOption('--size <size>', 'New size in GB, above the current one.')
      .option('--wait', 'Wait until the PFS is ok at the new size.')
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        PFS_DEFAULT_WAIT_TIMEOUT
      )
  ).action(
    async (
      pfsId: string,
      options: TirPfsResizeOptions,
      commandInstance: Command
    ) => {
      write(await service.resize(pfsId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <pfsId>')
      .description('Delete a PFS that nothing mounts, and its files.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      pfsId: string,
      options: TirPfsDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(pfsId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
