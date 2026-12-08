import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirDatasetResult } from './formatter.js';
import { DATASET_DEFAULT_WAIT_TIMEOUT, TirDatasetService } from './service.js';
import type {
  TirDatasetCommandResult,
  TirDatasetContextOptions,
  TirDatasetCreateOptions,
  TirDatasetDeleteOptions,
  TirDatasetListOptions,
  TirDatasetUpdateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirDatasetCommand(runtime: CliRuntime): Command {
  const service = new TirDatasetService({
    confirm: (message) => runtime.confirm(message),
    createTirDatasetClient: (credentials) =>
      runtime.createTirDatasetClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    store: runtime.store
  });
  const command = new Command('dataset').description(
    'Manage TIR datasets: object storage (eos) buckets and disks that containers and training clusters mount.'
  );
  const write = (result: TirDatasetCommandResult, commandInstance: Command) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (result.action === 'update' && !result.changed) {
      runtime.stderr.write(
        `Dataset ${result.dataset_id} is already ${result.item.size_gb ?? '?'} GB; nothing changed.\n`
      );
    }
    if (result.action === 'update' && !json) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirDatasetResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir dataset command');

  addTirContextOptions(
    command
      .command('list')
      .description('List the datasets in this project and location.')
      .addOption(
        new Option('--type <type>', 'Only object storage or disks.').choices([
          'eos',
          'disk'
        ])
      )
  ).action(async (options: TirDatasetListOptions, commandInstance: Command) => {
    write(await service.list(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('get <datasetId>')
      .description(
        'Show one dataset. Keys are never shown; see credential get.'
      )
  ).action(
    async (
      datasetId: string,
      options: TirDatasetContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(datasetId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create a dataset: a new object storage bucket (--type eos) or a disk (--type disk).'
      )
      .requiredOption(
        '--name <name>',
        'Name: lowercase letters, digits and dashes, up to 50. For eos it is also the bucket name (at least 3 characters, unique across all E2E Object Storage accounts).'
      )
      .addOption(
        new Option('--type <type>', 'Object storage or a disk.')
          .choices(['eos', 'disk'])
          .makeOptionMandatory()
      )
      .addOption(
        new Option(
          '--encryption <encryption>',
          'eos: none, sse-kms or sse-c (Delhi only). disk: none or sse-kms (filesystem disks only).'
        )
          .choices(['none', 'sse-kms', 'sse-c'])
          .default('none')
      )
      .option('--size <size>', 'disk: size in GB, 10 or more.')
      .addOption(
        new Option(
          '--volume-mode <mode>',
          'disk: filesystem (default) for containers, block (a raw, unencrypted disk) for VMs.'
        ).choices(['filesystem', 'block'])
      )
      .option('--wait', 'Wait until the dataset is ok.')
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        DATASET_DEFAULT_WAIT_TIMEOUT
      )
      .addHelpText(
        'after',
        `\nExamples:\n  ${formatTirCommand('dataset create --name imagenet-sub --type eos --wait')}\n  ${formatTirCommand('dataset create --name scratch --type disk --size 100')}\n`
      )
  ).action(
    async (options: TirDatasetCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update <datasetId>')
      .description('Grow a disk dataset. It stays online; it cannot shrink.')
      .requiredOption('--size <size>', 'New size in GB, above the current one.')
  ).action(
    async (
      datasetId: string,
      options: TirDatasetUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(datasetId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <datasetId>')
      .description(
        'Delete a dataset that nothing mounts. An eos dataset deletes its bucket and every object in it.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      datasetId: string,
      options: TirDatasetDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(datasetId, options), commandInstance);
    }
  );

  const credential = new Command('credential').description(
    'Read the upload key of an object storage dataset.'
  );
  credential.helpCommand(
    'help [command]',
    'Show help for a tir dataset credential command'
  );
  addTirContextOptions(
    credential
      .command('get <datasetId>')
      .description(
        'Print the endpoint, bucket, access key and secret key of an eos dataset, for mc or s3 tools. This prints a secret.'
      )
  ).action(
    async (
      datasetId: string,
      options: TirDatasetContextOptions,
      commandInstance: Command
    ) => {
      write(await service.getCredential(datasetId, options), commandInstance);
    }
  );
  credential.action(() => {
    credential.outputHelp();
  });
  command.addCommand(credential);

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
