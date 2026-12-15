import { Command } from 'commander';

import { addProfileOption } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { readTextInput } from '../../core/text-input.js';
import { renderTirSshKeyResult } from './formatter.js';
import { TirSshKeyService } from './service.js';
import type {
  TirSshKeyCommandResult,
  TirSshKeyContextOptions,
  TirSshKeyCreateOptions,
  TirSshKeyDeleteOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirSshKeyCommand(runtime: CliRuntime): Command {
  const service = new TirSshKeyService({
    confirm: (message) => runtime.confirm(message),
    createTirSshKeyClient: (credentials) =>
      runtime.createTirSshKeyClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    readText: readTextInput,
    store: runtime.store
  });
  const command = new Command('ssh-key').description(
    'Manage your TIR SSH public keys. Keys belong to you, not to a project, so only the key and token are needed.'
  );
  const write = (result: TirSshKeyCommandResult, commandInstance: Command) => {
    runtime.stdout.write(
      renderTirSshKeyResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand('help [command]', 'Show help for a tir ssh-key command');

  addProfileOption(
    command.command('list').description('List your TIR SSH keys.')
  ).action(
    async (options: TirSshKeyContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addProfileOption(
    command
      .command('get <sshKeyId>')
      .description(
        'Show one SSH key and the containers, VMs and training clusters that use it.'
      )
  ).action(
    async (
      sshKeyId: string,
      options: TirSshKeyContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(sshKeyId, options), commandInstance);
    }
  );

  addProfileOption(
    command
      .command('create')
      .description(
        'Add a public key. If the same key is already saved, that key is returned and nothing is added.'
      )
      .requiredOption('--name <name>', 'Name for the key, up to 50 characters.')
      .requiredOption(
        '--public-key-file <path>',
        'Public key file (.pub), or - to read it from stdin.'
      )
  ).action(
    async (options: TirSshKeyCreateOptions, commandInstance: Command) => {
      const result = await service.create(options);
      // --json carries warnings in the document; people read them here.
      if (!(commandInstance.optsWithGlobals<GlobalOptions>().json ?? false)) {
        for (const warning of result.warnings ?? []) {
          runtime.stderr.write(`${warning}\n`);
        }
      }
      write(result, commandInstance);
    }
  );

  addProfileOption(
    command
      .command('delete <sshKeyId>')
      .description('Delete a key that nothing uses.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      sshKeyId: string,
      options: TirSshKeyDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(sshKeyId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
