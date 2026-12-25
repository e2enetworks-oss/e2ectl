import { Command } from 'commander';

import { CLI_COMMAND_NAME } from '../app/metadata.js';
import type { CliRuntime } from '../app/index.js';
import { renderConfigResult } from './formatter.js';
import { ConfigService, type ImportProfilesInput } from './service.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildConfigCommand(runtime: CliRuntime): Command {
  const service = new ConfigService({
    confirm: (message) => runtime.confirm(message),
    credentialValidator: runtime.credentialValidator,
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    prompt: (message) => runtime.prompt(message),
    store: runtime.store
  });
  const command = new Command('profile').description(
    `Manage the ${CLI_COMMAND_NAME} profiles saved on this computer: list, import, set the default, remove.`
  );

  command.helpCommand('help [command]', 'Show help for a profile command');

  command
    .command('import')
    .description(
      'Import profiles from a downloaded credential JSON file and optionally save shared default project/location values.'
    )
    .requiredOption('--file <path>', 'Path to the downloaded credential file.')
    .option(
      '--myaccount-project-id <projectId>',
      'Optional default project id to apply to every imported profile.'
    )
    .option(
      '--myaccount-location <location>',
      'Optional default location (Delhi or Chennai) to apply to every imported profile.'
    )
    .option('--default <profile>', 'Profile to make default after import.')
    .option('--force', 'Overwrite existing profiles without confirmation.')
    .action(async (options: ImportProfilesInput, commandInstance: Command) => {
      const result = await service.importProfiles(options);
      runtime.stdout.write(
        renderConfigResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    });

  command
    .command('list')
    .description('List saved profiles with masked secrets and default context.')
    .action(
      async (_options: Record<string, never>, commandInstance: Command) => {
        const result = await service.listProfiles();
        runtime.stdout.write(
          renderConfigResult(
            result,
            commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
          )
        );
      }
    );

  command
    .command('set-default')
    .description('Set the default saved profile.')
    .argument('<profile>', 'Saved profile to make default.')
    .action(async (profile: string, _options, commandInstance: Command) => {
      const result = await service.setDefault({ profile });
      runtime.stdout.write(
        renderConfigResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    });

  command
    .command('remove')
    .description('Remove a saved profile.')
    .argument('<profile>', 'Saved profile to remove.')
    .action(async (profile: string, _options, commandInstance: Command) => {
      const result = await service.removeProfile({ profile });
      runtime.stdout.write(
        renderConfigResult(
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
