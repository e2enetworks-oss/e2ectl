import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { renderTirTokenResult } from './formatter.js';
import { TirTokenService } from './service.js';
import type {
  TirTokenCommandResult,
  TirTokenContextOptions,
  TirTokenCreateOptions,
  TirTokenDeleteOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirTokenCommand(runtime: CliRuntime): Command {
  const service = new TirTokenService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirTokenClient: (credentials) =>
      runtime.createTirTokenClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
  const write = (result: TirTokenCommandResult, command: Command): void => {
    const json = command.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`Warning: ${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirTokenResult(result, json));
  };
  const command = new Command('token').description(
    'Manage the E2E API keys and tokens made in a TIR project. Create makes an E2E API key and token; delete revokes it. Personal Access Tokens are not Token Factory model API keys; manage those with `e2ectl tir token-factory`.'
  );

  command.helpCommand('help [command]', 'Show help for a tir token command');

  addTirContextOptions(
    command
      .command('list')
      .description(
        'List the API tokens you made in this project. Keys are masked.'
      )
  ).action(
    async (options: TirTokenContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create an E2E API key and token. They are shown once, here only.'
      )
      .requiredOption(
        '--name <name>',
        'Token name, unique across E2E (revoked tokens included).'
      )
  ).action(async (options: TirTokenCreateOptions, commandInstance: Command) => {
    write(await service.create(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('delete <tokenId>')
      .description(
        'Revoke an API token. Warns when it is the one e2ectl is using.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      tokenId: string,
      options: TirTokenDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(tokenId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
