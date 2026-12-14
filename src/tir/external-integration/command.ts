import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { readTextInput } from '../../core/text-input.js';
import { renderTirExternalIntegrationResult } from './formatter.js';
import { TirExternalIntegrationService } from './service.js';
import {
  formatTirExternalIntegrationCommand,
  TIR_EXTERNAL_INTEGRATION_COMMAND,
  TIR_EXTERNAL_INTEGRATION_TYPES,
  type TirExternalIntegrationCommandResult,
  type TirExternalIntegrationCreateOptions,
  type TirExternalIntegrationDeleteOptions,
  type TirExternalIntegrationListOptions,
  type TirExternalIntegrationUpdateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

const TOKEN_FILE_HELP =
  'File holding the Hugging Face token, GitHub access token or W&B key, or - to read stdin. Leave it out on a terminal to be asked with hidden input. Never pass the token itself on the command line.';

const CREATE_HELP = `\nE2E checks the token with Hugging Face, GitHub or W&B before saving it. The token is never printed.\n\nExamples:\n  ${formatTirExternalIntegrationCommand('create --type hugging-face --name hf-gated --token-file ./hf-token')}\n  ${formatTirExternalIntegrationCommand('create --type github --name ci-repos --token-file -')}\n  ${formatTirExternalIntegrationCommand('create --type weights-biases --name wandb-runs --wandb-username acme --wandb-project llm-finetune --token-file ./wandb-key')}\n`;

const UPDATE_HELP = `\nThe token is always asked for again, because E2E checks it on every update. A GitHub external integration cannot be updated; create a new one instead.\n\nExample:\n  ${formatTirExternalIntegrationCommand('update 812 --name hf-gated-2 --token-file ./hf-token')}\n`;

export function buildTirExternalIntegrationCommand(
  runtime: CliRuntime
): Command {
  const service = new TirExternalIntegrationService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirExternalIntegrationClient: (credentials) =>
      runtime.createTirExternalIntegrationClient(credentials),
    get isInteractive() {
      return runtime.isInteractive;
    },
    promptSecret: (message) => runtime.promptSecret(message),
    readText: readTextInput,
    store: runtime.store
  });
  const command = new Command(TIR_EXTERNAL_INTEGRATION_COMMAND).description(
    'Manage the External Integrations of this project: Hugging Face, GitHub and Weights & Biases.'
  );
  const write = (
    result: TirExternalIntegrationCommandResult,
    commandInstance: Command
  ) => {
    runtime.stdout.write(
      renderTirExternalIntegrationResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand(
    'help [command]',
    `Show help for a tir ${TIR_EXTERNAL_INTEGRATION_COMMAND} command`
  );

  addTirContextOptions(
    command
      .command('list')
      .description(
        "List the project's external integrations of one type: id, name and type. The id of a Hugging Face one is what --hf-integration-id takes. The token is never shown."
      )
      .addOption(
        new Option('--type <type>', 'Integration type.')
          .choices([...TIR_EXTERNAL_INTEGRATION_TYPES])
          .default('hugging-face')
      )
  ).action(
    async (
      options: TirExternalIntegrationListOptions,
      commandInstance: Command
    ) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create an external integration from your Hugging Face token, GitHub access token or W&B key.'
      )
      .addOption(
        new Option('--type <type>', 'Integration type.')
          .choices([...TIR_EXTERNAL_INTEGRATION_TYPES])
          .makeOptionMandatory()
      )
      .requiredOption(
        '--name <name>',
        'Name: a lowercase letter first, then lowercase letters, digits or dashes, up to 30. Unique in this project, including deleted names.'
      )
      .option('--token-file <path>', TOKEN_FILE_HELP)
      .option(
        '--wandb-username <username>',
        'W&B username, for weights-biases.'
      )
      .option(
        '--wandb-project <project>',
        'W&B project name, for weights-biases. The project must exist in W&B.'
      )
      .addHelpText('after', CREATE_HELP)
  ).action(
    async (
      options: TirExternalIntegrationCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update <integrationId>')
      .description(
        'Rename a Hugging Face or Weights & Biases external integration, or replace its token.'
      )
      .option('--name <name>', 'New name. Defaults to the current name.')
      .option('--token-file <path>', TOKEN_FILE_HELP)
      .option(
        '--wandb-username <username>',
        'W&B username, for weights-biases.'
      )
      .option(
        '--wandb-project <project>',
        'W&B project name, for weights-biases. Defaults to the current project.'
      )
      .addHelpText('after', UPDATE_HELP)
  ).action(
    async (
      integrationId: string,
      options: TirExternalIntegrationUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(integrationId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <integrationId>')
      .description(
        'Delete an external integration. E2E does not check whether an endpoint or job still uses it.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      integrationId: string,
      options: TirExternalIntegrationDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(integrationId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
