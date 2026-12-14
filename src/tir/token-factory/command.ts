import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirTokenFactoryResult } from './formatter.js';
import { TirTokenFactoryService } from './service.js';
import type {
  TirTokenFactoryAnalyticsOptions,
  TirTokenFactoryApiKeyBlockOptions,
  TirTokenFactoryApiKeyCreateOptions,
  TirTokenFactoryApiKeyDeleteOptions,
  TirTokenFactoryCommandResult,
  TirTokenFactoryContextOptions,
  TirTokenFactoryModelListOptions,
  TirTokenFactoryModelMetricOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

type Write = (result: TirTokenFactoryCommandResult, command: Command) => void;

export function buildTirTokenFactoryCommand(runtime: CliRuntime): Command {
  const service = new TirTokenFactoryService({
    confirm: (message) => runtime.confirm(message),
    createTirTokenFactoryClient: (credentials) =>
      runtime.createTirTokenFactoryClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    note: (message) => {
      runtime.stderr.write(`${message}\n`);
    },
    prompt: (message) => runtime.prompt(message),
    store: runtime.store
  });
  const write: Write = (result, commandInstance) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    runtime.stdout.write(renderTirTokenFactoryResult(result, json));
  };

  const command = new Command('token-factory').description(
    'Manage Token Factory: list the models this project can call, manage their API keys, and see usage. Token Factory API keys are not Personal Access Tokens; manage those with `e2ectl tir token`.'
  );
  command.helpCommand(
    'help [command]',
    'Show help for a tir token-factory command'
  );

  command.addCommand(buildModelCommand(service, write));
  command.addCommand(buildApiKeyCommand(service, write));
  command.addCommand(buildAnalyticsCommand(service, write));
  command.addCommand(buildAccountCommand(service, write));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildModelCommand(
  service: TirTokenFactoryService,
  write: Write
): Command {
  const model = new Command('model').description(
    'Inspect the Token Factory models this project can call.'
  );
  model.helpCommand(
    'help [command]',
    'Show help for a tir token-factory model command'
  );

  addTirContextOptions(
    model
      .command('list')
      .description(
        'List the models this project can call, active only, with prices per million tokens.'
      )
      .option(
        '--search <text>',
        'Search the display name, model ID and creator (case-insensitive).'
      )
      .option(
        '--author <name>',
        'Show only models by this creator (exact match).'
      )
      .addOption(
        new Option('--sort <field>', 'Sort by context window or input price.')
          .choices(['context-window', 'input-price'])
          .default('context-window')
      )
      .addOption(
        new Option(
          '--order <order>',
          'Sort direction. For context-window, asc is smallest first and desc largest first; for input-price, asc is cheapest first and desc highest first.'
        )
          .choices(['asc', 'desc'])
          .default('asc')
      )
  ).action(
    async (
      options: TirTokenFactoryModelListOptions,
      commandInstance: Command
    ) => {
      write(await service.listModels(options), commandInstance);
    }
  );

  addTirContextOptions(
    model
      .command('get <model>')
      .description(
        'Show one model: its facts, prices and API base URL. <model> is the model ID from `e2ectl tir token-factory model list`.'
      )
  ).action(
    async (
      modelId: string,
      options: TirTokenFactoryContextOptions,
      commandInstance: Command
    ) => {
      write(await service.getModel(modelId, options), commandInstance);
    }
  );

  const metric = new Command('metric').description(
    "Inspect one model's requests, tokens, latency and cost."
  );
  metric.helpCommand(
    'help [command]',
    'Show help for a tir token-factory model metric command'
  );

  addTirContextOptions(
    metric
      .command('list <model>')
      .description(
        "Show one model's requests, tokens, latency and cost in this project. Cost is an estimate at the project's prices; the bill is final. Figures can be up to a minute old."
      )
      .addOption(
        new Option('--interval <interval>', 'Window to report.')
          .choices(['1h', '1d', '7d', '30d'])
          .default('1h')
      )
  ).action(
    async (
      modelId: string,
      options: TirTokenFactoryModelMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.listModelMetrics(modelId, options), commandInstance);
    }
  );

  metric.action(() => {
    metric.outputHelp();
  });
  model.addCommand(metric);
  model.action(() => {
    model.outputHelp();
  });

  return model;
}

function buildApiKeyCommand(
  service: TirTokenFactoryService,
  write: Write
): Command {
  const apiKey = new Command('api-key').description(
    "Manage this project's Token Factory API keys. A key belongs to the project and is shown in full only when it is created."
  );
  apiKey.helpCommand(
    'help [command]',
    'Show help for a tir token-factory api-key command'
  );

  addTirContextOptions(
    apiKey
      .command('list')
      .description(
        'List the project API keys, newest first. Revoked keys are not listed; the creator is not shown.'
      )
  ).action(
    async (
      options: TirTokenFactoryContextOptions,
      commandInstance: Command
    ) => {
      write(await service.listApiKeys(options), commandInstance);
    }
  );

  addTirContextOptions(
    apiKey
      .command('create')
      .description(
        'Create an API key for this project. Creating it is free; requests made with it are billed per token to the account that owns the project until the key is revoked. The full key is shown once.'
      )
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('token-factory api-key create --name production --expires-in 90d')}\n`
      )
      .requiredOption('--name <name>', 'Key name: 1-100 characters.')
      .addOption(
        new Option(
          '--expires-in <duration>',
          'When the key expires. Leave it out for a key that never expires.'
        ).choices(['30d', '90d', '365d'])
      )
  ).action(
    async (
      options: TirTokenFactoryApiKeyCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.createApiKey(options), commandInstance);
    }
  );

  addTirContextOptions(
    apiKey
      .command('block <id>')
      .description(
        'Block one API key. Requests with it are refused from the next request until it is unblocked; reversible and not billed.'
      )
      .option(
        '--reason <text>',
        'Why the key is blocked: at most 200 characters.'
      )
  ).action(
    async (
      id: string,
      options: TirTokenFactoryApiKeyBlockOptions,
      commandInstance: Command
    ) => {
      write(await service.blockApiKey(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    apiKey
      .command('unblock <id>')
      .description(
        'Unblock a key this project blocked. A key blocked by Token Factory support stays blocked.'
      )
  ).action(
    async (
      id: string,
      options: TirTokenFactoryContextOptions,
      commandInstance: Command
    ) => {
      write(await service.unblockApiKey(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    apiKey
      .command('delete <id>')
      .description(
        'Revoke one API key permanently. Requests with it fail at once; revoking does not refund charges already made. This cannot be undone.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      id: string,
      options: TirTokenFactoryApiKeyDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.deleteApiKey(id, options), commandInstance);
    }
  );

  apiKey.action(() => {
    apiKey.outputHelp();
  });

  return apiKey;
}

function buildAnalyticsCommand(
  service: TirTokenFactoryService,
  write: Write
): Command {
  const analytics = new Command('analytics').description(
    "See this project's Token Factory usage."
  );
  analytics.helpCommand(
    'help [command]',
    'Show help for a tir token-factory analytics command'
  );

  addTirContextOptions(
    analytics
      .command('get')
      .description(
        "Show the project's requests and tokens over a window, the change from the window before, and a per-model table. Figures can be up to a minute old."
      )
      .addOption(
        new Option('--interval <interval>', 'Window to report.')
          .choices(['1d', '7d', '30d'])
          .default('30d')
      )
  ).action(
    async (
      options: TirTokenFactoryAnalyticsOptions,
      commandInstance: Command
    ) => {
      write(await service.getAnalytics(options), commandInstance);
    }
  );

  analytics.action(() => {
    analytics.outputHelp();
  });

  return analytics;
}

function buildAccountCommand(
  service: TirTokenFactoryService,
  write: Write
): Command {
  const account = new Command('account').description(
    'Check whether Token Factory is blocked for this project.'
  );
  account.helpCommand(
    'help [command]',
    'Show help for a tir token-factory account command'
  );

  addTirContextOptions(
    account
      .command('get')
      .description(
        'Show whether Token Factory is blocked for this project and why: a negative balance, a suspension or a support block. This is what the console banner reads.'
      )
  ).action(
    async (
      options: TirTokenFactoryContextOptions,
      commandInstance: Command
    ) => {
      write(await service.getAccount(options), commandInstance);
    }
  );

  account.action(() => {
    account.outputHelp();
  });

  return account;
}
