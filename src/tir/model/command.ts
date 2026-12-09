import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { readTextInput } from '../../core/text-input.js';
import { formatTirCommand } from '../api.js';
import { renderTirModelResult } from './formatter.js';
import { TirModelService } from './service.js';
import type {
  TirModelCommandResult,
  TirModelContextOptions,
  TirModelCreateOptions,
  TirModelDeleteOptions,
  TirModelListOptions,
  TirModelObjectDeleteOptions,
  TirModelObjectListOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

const CREATE_EXAMPLES = `\nExamples:\n  ${formatTirCommand('model create --name support-bot --storage-type new')}\n  ${formatTirCommand('model create --name shared --storage-type existing --bucket my-bucket')}\n`;

export function buildTirModelCommand(runtime: CliRuntime): Command {
  const service = new TirModelService({
    confirm: (message) => runtime.confirm(message),
    createTirModelClient: (credentials) =>
      runtime.createTirModelClient(credentials),
    get isInteractive() {
      return runtime.isInteractive;
    },
    promptSecret: (message) => runtime.promptSecret(message),
    readText: readTextInput,
    store: runtime.store
  });
  const command = new Command('model').description(
    'Manage your model repositories: import a model, list its bucket files and delete it.'
  );
  const write = (result: TirModelCommandResult, commandInstance: Command) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirModelResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir model command');

  addTirContextOptions(
    command
      .command('list')
      .description('List the model repositories in this project and location.')
      .option(
        '--name <text>',
        'Only rows whose name contains this text. Comma-separated or repeated.',
        collect
      )
  ).action(async (options: TirModelListOptions, commandInstance: Command) => {
    write(await service.list(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('get <modelId>')
      .description(
        'Show one model repository. The bucket keys are never shown here; use credential get.'
      )
  ).action(
    async (
      modelId: string,
      options: TirModelContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(modelId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Import a model repository. A new bucket is billed at the Object Storage rate. It does not print the secret.'
      )
      .requiredOption(
        '--name <name>',
        'Name: a lowercase letter first, then lowercase letters, digits or dashes, up to 50. Unique in this project and location, including deleted names.'
      )
      .addOption(
        new Option(
          '--storage-type <storageType>',
          'new: create an EOS bucket. existing: use an EOS bucket you own. external: use an external S3 bucket.'
        )
          .choices(['new', 'existing', 'external'])
          .default('new')
      )
      .option('--bucket <name>', 'Bucket name, for existing and external.')
      .option('--access-key <key>', 'Access key, for external.')
      .option(
        '--secret-key-file <path>',
        'File holding the external bucket secret key, or - to read stdin. Never pass the key itself on the command line.'
      )
      .addHelpText('after', CREATE_EXAMPLES)
  ).action(
    async (options: TirModelCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <modelId>')
      .description(
        'Delete a model repository. A new bucket is deleted with its files; an existing or external bucket is kept.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      modelId: string,
      options: TirModelDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(modelId, options), commandInstance);
    }
  );

  const credential = new Command('credential').description(
    'Read the upload key of a model repository.'
  );
  credential.helpCommand(
    'help [command]',
    'Show help for a tir model credential command'
  );
  addTirContextOptions(
    credential
      .command('get <modelId>')
      .description(
        'Print the bucket endpoint, bucket, access key and secret key, for mc or s3 tools. This prints a secret.'
      )
  ).action(
    async (
      modelId: string,
      options: TirModelContextOptions,
      commandInstance: Command
    ) => {
      write(await service.getCredential(modelId, options), commandInstance);
    }
  );
  credential.action(() => {
    credential.outputHelp();
  });
  command.addCommand(credential);

  const object = new Command('object').description(
    'Browse and delete files in a model repository bucket.'
  );
  object.helpCommand('help [command]', 'Show help for a tir model object command');
  addTirContextOptions(
    object
      .command('list <modelId>')
      .description('List files and folders in the repository bucket.')
      .option('--prefix <path>', 'Only keys under this prefix.')
  ).action(
    async (
      modelId: string,
      options: TirModelObjectListOptions,
      commandInstance: Command
    ) => {
      write(await service.listObjects(modelId, options), commandInstance);
    }
  );
  addTirContextOptions(

    object
      .command('delete <modelId>')
      .description('Delete one object from the repository bucket.')
      .requiredOption('--object-name <name>', 'Exact key to delete.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      modelId: string,
      options: TirModelObjectDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.deleteObject(modelId, options), commandInstance);
    }
  );
  object.action(() => {
    object.outputHelp();
  });
  command.addCommand(object);

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
