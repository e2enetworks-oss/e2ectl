import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { renderTirIntegrationResult } from './formatter.js';
import { TirIntegrationService } from './service.js';
import type {
  TirIntegrationCommandResult,
  TirIntegrationListOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirIntegrationCommand(runtime: CliRuntime): Command {
  const service = new TirIntegrationService({
    createTirIntegrationClient: (credentials) =>
      runtime.createTirIntegrationClient(credentials),
    store: runtime.store
  });
  const command = new Command('integration').description(
    'List the Integrations of this project (Hugging Face).'
  );
  const write = (
    result: TirIntegrationCommandResult,
    commandInstance: Command
  ) => {
    runtime.stdout.write(
      renderTirIntegrationResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir integration command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description(
        "List the project's integrations: id, name and type. The id is what --hf-integration-id takes. The token is never shown. Add an integration in the console."
      )
      .addOption(
        new Option('--type <type>', 'Integration type.')
          .choices(['hugging-face'])
          .default('hugging-face')
      )
  ).action(
    async (options: TirIntegrationListOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
