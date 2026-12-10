import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { renderTirModelLibraryResult } from './formatter.js';
import { TirModelLibraryService } from './service.js';
import type {
  TirModelLibraryCommandResult,
  TirModelLibraryListOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirModelLibraryCommand(runtime: CliRuntime): Command {
  const service = new TirModelLibraryService({
    createTirModelLibraryClient: (credentials) =>
      runtime.createTirModelLibraryClient(credentials),
    store: runtime.store
  });
  const command = new Command('model-library').description(
    'Browse the public model catalogue. Read only.'
  );
  const write = (
    result: TirModelLibraryCommandResult,
    commandInstance: Command
  ) => {
    runtime.stdout.write(
      renderTirModelLibraryResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir model-library command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description(
        'List the catalogue models visible to this account, with a client-side --search over name, provider and slug.'
      )
      .option(
        '--search <text>',
        'Only rows whose name, provider or slug contains this text.'
      )
  ).action(
    async (options: TirModelLibraryListOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <slug>')
      .description(
        'Show one catalogue model: its HF id, whether it needs a Hugging Face external integration, and the GPU sizes it fits. Prints the framework/plan discovery steps, not a ready deploy command.'
      )
  ).action(
    async (
      slug: string,
      options: TirModelLibraryListOptions,
      commandInstance: Command
    ) => {
      write(await service.get(slug, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
