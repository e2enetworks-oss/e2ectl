import { Command, Help } from 'commander';

import { CLI_COMMAND_NAME, CLI_VERSION, withoutTirWord } from './metadata.js';
import { buildConfigCommand } from '../config/index.js';
import { buildMyAccountCommand } from '../myaccount/index.js';
import { buildConfigureCommand } from './configure.js';
import { CliError, EXIT_CODES } from '../core/errors.js';
import { parseWaitTimeout } from '../core/waiter.js';
import { createRuntime, type CliRuntime } from './runtime.js';
import { buildTirCommand } from '../tir/index.js';

export function createProgram(runtime: CliRuntime = createRuntime()): Command {
  const program = new Command();

  program
    .name(CLI_COMMAND_NAME)
    .description('CLI for E2E Networks.')
    .version(CLI_VERSION)
    .option('--json', 'Emit deterministic JSON output; errors too. Never asks.')
    .option(
      '--no-input',
      'Never ask questions: fail and name the flag to add instead.'
    )
    .showSuggestionAfterError()
    .showHelpAfterError('(use --help for usage)');

  // Scripts and agents: with --json or --no-input nothing waits for an
  // answer, even inside a terminal.
  program.hook('preAction', (_program, command) => {
    assertWaitTimeoutUsed(command);
    const options = program.opts<{ input?: boolean; json?: boolean }>();
    if (options.json === true || options.input === false) {
      runtime.isInteractive = false;
    }
  });

  program.addCommand(buildConfigureCommand(runtime));
  program.addCommand(buildConfigCommand(runtime));
  // TIR first, so a suggestion for a product both platforms have names TIR.
  program.addCommand(buildTirCommand(runtime), { hidden: true });
  program.addCommand(buildMyAccountCommand(runtime));
  program.helpCommand('help [command]', 'Show help for a command');

  program.action(() => {
    program.outputHelp();
  });

  applyToEveryCommand(program);
  return program;
}

// --wait-timeout on its own would be ignored, and the script would go on as
// if the command had waited.
function assertWaitTimeoutUsed(command: Command): void {
  if (
    command.getOptionValueSource('waitTimeout') === 'cli' &&
    command.getOptionValue('wait') !== true
  ) {
    throw new CliError('--wait-timeout does nothing without --wait.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Add --wait, or leave out --wait-timeout.'
    });
  }
}

// Commander does not pass help or error settings down, so each command gets
// them: the global flags and "(required)" on every help page, and one error
// that names every missing flag.
function applyToEveryCommand(command: Command): void {
  command.configureHelp({
    commandUsage(cmd) {
      const usage = Help.prototype.commandUsage.call(this, cmd);
      // The tir group's own page keeps its word: its configure is not e2ectl configure.
      return cmd.name() === 'tir' && cmd.parent?.parent === null
        ? usage
        : withoutTirWord(usage);
    },
    optionDescription(option) {
      const text = Help.prototype.optionDescription.call(this, option);
      return option.mandatory ? `(required) ${text}` : text;
    },
    showGlobalOptions: true,
    // The top level lists the TIR commands as its own: they run without
    // the word tir. A name it already has, such as configure, stays its own.
    visibleCommands(cmd) {
      const visible = Help.prototype.visibleCommands.call(this, cmd);
      if (cmd.parent !== null) {
        return visible;
      }
      const tir = cmd.commands.find((child) => child.name() === 'tir');
      const names = new Set(visible.map((child) => child.name()));
      const tirCommands = (tir?.commands ?? []).filter(
        (child) => !names.has(child.name())
      );
      const myAccount = visible.findIndex(
        (child) => child.name() === 'myaccount'
      );
      return [
        ...visible.slice(0, myAccount),
        ...tirCommands,
        ...visible.slice(myAccount)
      ];
    }
  });

  // Checked as it is read: a bad duration must never surface after a create
  // has gone through.
  command.options
    .find((option) => option.long === '--wait-timeout')
    ?.argParser((value) => {
      parseWaitTimeout(value);
      return value;
    });

  const fail = command.error.bind(command);
  command.error = (message, options) => {
    const missing = command.options.filter(
      (option) =>
        option.mandatory &&
        command.getOptionValue(option.attributeName()) === undefined
    );
    return fail(
      options?.code === 'commander.missingMandatoryOptionValue' &&
        missing.length > 1
        ? `error: required options ${missing.map((option) => `'${option.flags}'`).join(', ')} not specified`
        : message,
      options
    );
  };

  command.commands.forEach(applyToEveryCommand);
}
