import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { readTextInput } from '../../core/text-input.js';
import { renderTirStartupScriptResult } from './formatter.js';
import { TirStartupScriptService } from './service.js';
import type {
  TirStartupScriptCommandResult,
  TirStartupScriptContextOptions,
  TirStartupScriptCreateOptions,
  TirStartupScriptDeleteOptions,
  TirStartupScriptUpdateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirStartupScriptCommand(runtime: CliRuntime): Command {
  const service = new TirStartupScriptService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirStartupScriptClient: (credentials) =>
      runtime.createTirStartupScriptClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    readText: readTextInput,
    store: runtime.store
  });
  const command = new Command('startup-script').description(
    'Manage the Bash startup scripts of a TIR project. Containers and VMs run their scripts at every start.'
  );
  const json = (commandInstance: Command): boolean =>
    commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
  const write = (
    result: TirStartupScriptCommandResult,
    commandInstance: Command
  ) => {
    runtime.stdout.write(
      renderTirStartupScriptResult(result, json(commandInstance))
    );
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir startup-script command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description('List the startup scripts in the project.')
  ).action(
    async (
      options: TirStartupScriptContextOptions,
      commandInstance: Command
    ) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <startupScriptId>')
      .description('Show one startup script with its text.')
  ).action(
    async (
      startupScriptId: string,
      options: TirStartupScriptContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(startupScriptId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Save a Bash startup script. Give its text with --file or --script.'
      )
      .requiredOption(
        '--name <name>',
        'Name: starts with a letter, ends with a letter or digit; letters, digits, - and _; up to 50.'
      )
      .option('--file <path>', 'Script file, or - to read it from stdin.')
      .option('--script <text>', 'Script text.')
  ).action(
    async (
      options: TirStartupScriptCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update <startupScriptId>')
      .description(
        'Rename a startup script or replace its text. New text reaches every container and VM that uses it and runs at their next start.'
      )
      .option('--name <name>', 'New name.')
      .option('--file <path>', 'New script file, or - to read it from stdin.')
      .option('--script <text>', 'New script text.')
  ).action(
    async (
      startupScriptId: string,
      options: TirStartupScriptUpdateOptions,
      commandInstance: Command
    ) => {
      const result = await service.update(startupScriptId, options);
      // --json carries warnings in the document; people read them here.
      if (!json(commandInstance)) {
        for (const warning of result.warnings ?? []) {
          runtime.stderr.write(`${warning}\n`);
        }
      }
      write(result, commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <startupScriptId>')
      .description(
        'Delete a startup script. Refused while a container or VM uses it.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      startupScriptId: string,
      options: TirStartupScriptDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(startupScriptId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
