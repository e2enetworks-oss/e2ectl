import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirRegistryResult } from './formatter.js';
import { TirRegistryService } from './service.js';
import type {
  TirRegistryCommandResult,
  TirRegistryContextOptions,
  TirRegistryCreateOptions,
  TirRegistryForceOptions,
  TirRegistryRepositoryDeleteOptions,
  TirRegistryRepositoryOptions,
  TirRegistryTagDeleteOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

type Write = (result: TirRegistryCommandResult, command: Command) => void;

export function buildTirRegistryCommand(runtime: CliRuntime): Command {
  const service = new TirRegistryService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirRegistryClient: (credentials) =>
      runtime.createTirRegistryClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
  const write: Write = (result, commandInstance) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (
      (result.action === 'tag-delete' || result.action === 'tag-list') &&
      !json
    ) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirRegistryResult(result, json));
  };
  const command = new Command('registry').description(
    'Manage TIR container registries, for private images. Public images need no registry.'
  );

  command.helpCommand('help [command]', 'Show help for a tir registry command');

  addTirContextOptions(
    command.command('list').description('List the registries in this project.')
  ).action(
    async (options: TirRegistryContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <registryId>')
      .description('Show one registry: host, username and size.')
  ).action(
    async (
      registryId: string,
      options: TirRegistryContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(registryId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create a registry and its push and pull user. Storage is billed per GB.'
      )
      .requiredOption(
        '--name <name>',
        'Name: 5-40 lowercase letters and digits with at least one digit; single - or _ may join them. Unique per location across all accounts.'
      )
      .requiredOption(
        '--username <username>',
        'Push and pull user name: letters and digits. The platform adds a prefix; read the final username from `registry credential get`.'
      )
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('registry create --name teamimages1 --username ci')}\nThen: ${formatTirCommand('registry credential get <registryId>')}\n`
      )
  ).action(
    async (options: TirRegistryCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <registryId>')
      .description(
        'Delete a registry and every image in it. It runs in the background. Deleting and creating again is the only way to change the password.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      registryId: string,
      options: TirRegistryForceOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(registryId, options), commandInstance);
    }
  );

  command.addCommand(buildCredentialCommand(service, write));
  command.addCommand(buildRepositoryCommand(service, write));
  command.addCommand(buildTagCommand(service, write));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildCredentialCommand(
  service: TirRegistryService,
  write: Write
): Command {
  const command = new Command('credential').description(
    'Read the push and pull login of a registry.'
  );
  command.helpCommand(
    'help [command]',
    'Show help for a tir registry credential command'
  );

  addTirContextOptions(
    command
      .command('get <registryId>')
      .description(
        'Print the host, username and password for docker login. This prints a secret.'
      )
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('registry credential get 12 --json')} | jq -r .item.password | docker login <host> -u <username> --password-stdin\n`
      )
  ).action(
    async (
      registryId: string,
      options: TirRegistryContextOptions,
      commandInstance: Command
    ) => {
      write(await service.getCredential(registryId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildRepositoryCommand(
  service: TirRegistryService,
  write: Write
): Command {
  const command = new Command('repository').description(
    'List or delete the repositories in a registry.'
  );
  command.helpCommand(
    'help [command]',
    'Show help for a tir registry repository command'
  );

  addTirContextOptions(
    command
      .command('list <registryId>')
      .description('List every repository in a registry.')
  ).action(
    async (
      registryId: string,
      options: TirRegistryContextOptions,
      commandInstance: Command
    ) => {
      write(
        await service.listRepositories(registryId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    command
      .command('delete <registryId>')
      .description('Delete a repository and every image and tag in it.')
      .requiredOption('--repository <name>', 'Repository name.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      registryId: string,
      options: TirRegistryRepositoryDeleteOptions,
      commandInstance: Command
    ) => {
      write(
        await service.deleteRepository(registryId, options),
        commandInstance
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildTagCommand(service: TirRegistryService, write: Write): Command {
  const command = new Command('tag').description(
    'List or delete the tags of a repository.'
  );
  command.helpCommand(
    'help [command]',
    'Show help for a tir registry tag command'
  );

  addTirContextOptions(
    command
      .command('list <registryId>')
      .description(
        'List the newest tags of a repository with their digests and full image names. Older tags may be missing.'
      )
      .requiredOption('--repository <name>', 'Repository name.')
  ).action(
    async (
      registryId: string,
      options: TirRegistryRepositoryOptions,
      commandInstance: Command
    ) => {
      write(await service.listTags(registryId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <registryId>')
      .description(
        'Delete the image a tag points to. Every other tag on the same image goes too.'
      )
      .requiredOption('--repository <name>', 'Repository name.')
      .requiredOption('--tag <tag>', 'Tag name.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      registryId: string,
      options: TirRegistryTagDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.deleteTag(registryId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
