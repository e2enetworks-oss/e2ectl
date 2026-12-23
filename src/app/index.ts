#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';

import {
  CliError,
  EXIT_CODES,
  formatError,
  formatErrorJson,
  isCliError
} from '../core/errors.js';
import { withoutTirWord } from './metadata.js';
import { createProgram } from './program.js';
import {
  createRuntime,
  type CliRuntime,
  type OutputWriter
} from './runtime.js';

// TIR commands that moved or were renamed under `tir container`, so typing
// the old form names the new one. Only the suggestion changes; there is no
// alias.
const MOVED_TIR_SUBCOMMANDS: Record<string, string[] | undefined> = {
  image: ['container', 'image'],
  plan: ['container', 'plan'],
  instance: ['container']
};

async function main(): Promise<void> {
  // A reader that stops early (| head, | grep -q) closes the pipe; that is
  // a normal end, not a crash.
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') {
      throw error;
    }

    process.exit(0);
  });
  process.exitCode = await runCli(process.argv);
}

if (isMainModule()) {
  void main();
}

export async function runCli(
  argv: string[],
  runtime: CliRuntime = createRuntime(),
  stderr: OutputWriter = process.stderr
): Promise<number> {
  const program = createProgram(runtime);
  const json = argv.slice(2).includes('--json');
  prepareProgramForCli(program, json);
  const args = withHelpAtAnyDepth(
    program,
    withTirByDefault(program, argv.slice(2))
  );

  try {
    rejectUnknownCommand(program, args);
    await program.parseAsync([...argv.slice(0, 2), ...args]);
    return EXIT_CODES.success;
  } catch (error: unknown) {
    if (isCommanderSuccessExit(error)) {
      return EXIT_CODES.success;
    }

    const normalizedError = normalizeCliExecutionError(error, program, args);
    stderr.write(
      json ? formatErrorJson(normalizedError) : formatError(normalizedError)
    );

    return isCliError(normalizedError)
      ? normalizedError.exitCode
      : EXIT_CODES.general;
  }
}

function isMainModule(): boolean {
  const entrypoint = process.argv[1];

  return (
    entrypoint !== undefined &&
    pathsReferToSameFile(entrypoint, fileURLToPath(import.meta.url))
  );
}

export function pathsReferToSameFile(
  leftPath: string,
  rightPath: string
): boolean {
  return (
    resolvePathForMainCheck(leftPath) === resolvePathForMainCheck(rightPath)
  );
}

function prepareProgramForCli(program: Command, json: boolean): void {
  program.allowExcessArguments(false);
  program.configureOutput({
    outputError: () => {},
    writeErr: () => {}
  });
  program.exitOverride();

  // A command group run on its own shows its help. Under --json that would
  // put text on stdout and exit 0, so it is a usage error instead. Every
  // group gets the action, so a group defined without one still shows its
  // help instead of Commander's internal "(outputHelp)" error.
  if (program.commands.length > 0) {
    program.action(() => {
      if (json) {
        throw subcommandRequiredError(program);
      }
      program.outputHelp();
    });
  }

  for (const command of program.commands) {
    prepareProgramForCli(command, json);
  }
}

function subcommandRequiredError(group: Command): CliError {
  const groupPath = formatCommandPath(group);
  const names = group.commands
    .map((command) => command.name())
    .filter((name) => name !== 'help');

  return new CliError(`${groupPath} needs a command.`, {
    code: 'COMMAND_REQUIRED',
    details: [`Commands: ${names.join(', ')}`],
    exitCode: EXIT_CODES.usage,
    suggestion: `Run ${groupPath} --help to see the commands.`
  });
}

// TIR is the default platform: a first word that is a TIR command and not a
// top-level one runs under tir, so "e2ectl vm list" is "e2ectl tir vm list".
// MyAccount commands keep their "myaccount" word.
function withTirByDefault(program: Command, args: string[]): string[] {
  const tir = program.commands.find((command) => command.name() === 'tir');
  const isTopLevelOption = (arg: string) =>
    program.options.some(
      (option) => option.long === arg || option.short === arg
    );
  let position = args.findIndex((arg) => !isTopLevelOption(arg));
  if (args[position] === 'help') {
    position = args.findIndex(
      (arg, index) => index > position && !isTopLevelOption(arg)
    );
  }
  const word = args[position];
  if (tir === undefined || word === undefined || word.startsWith('-')) {
    return args;
  }
  const names = (command: Command) => [command.name(), ...command.aliases()];
  const isTopLevel = program.commands.some((command) =>
    names(command).includes(word)
  );
  const isTirCommand = tir.commands.some((command) =>
    names(command).includes(word)
  );
  return isTopLevel || !isTirCommand
    ? args
    : [...args.slice(0, position), 'tir', ...args.slice(position)];
}

// "help myaccount node snapshot", "myaccount help node snapshot" and
// "--json help myaccount node" show the same page as
// "myaccount node snapshot --help"; Commander's own help command only
// follows one word. "help" counts only while the words still name command
// groups, so a value such as a snapshot named "help" is left alone.
function withHelpAtAnyDepth(program: Command, args: string[]): string[] {
  const words = readCommandWords(program, args);
  let group = program;

  for (const [index, word] of words.entries()) {
    if (word === 'help' && index < words.length - 1) {
      const position = args.indexOf('help');
      return [
        ...args.slice(0, position),
        ...args.slice(position + 1),
        '--help'
      ];
    }

    const next = group.commands.find(
      (command) => command.name() === word || command.aliases().includes(word)
    );
    if (next === undefined || next.commands.length === 0) {
      return args;
    }

    group = next;
  }

  return args;
}

// Checks the command words typed (before any option) against the command
// tree before Commander parses, so an unknown word is named the same way at
// every level and whether or not options follow it. Every command group
// shows its help when run on its own, which stops Commander from reporting
// unknown words itself. Hints repeat only command words, never option
// values, so a password typed on the line is not echoed back.
function rejectUnknownCommand(program: Command, args: string[]): void {
  const words = readCommandWords(program, args);
  let group = program;

  for (const [index, word] of words.entries()) {
    if (group.commands.length === 0) {
      return;
    }

    if (word === 'help') {
      continue;
    }

    const next = group.commands.find(
      (command) => command.name() === word || command.aliases().includes(word)
    );
    if (next === undefined) {
      throw unknownCommandError(group, word, words.slice(index + 1));
    }

    group = next;
  }
}

// Top-level options such as --json take no value, so they are skipped
// wherever they appear. Any other option ends the command words: what
// follows belongs to that option or to the command itself.
function readCommandWords(program: Command, args: string[]): string[] {
  const words: string[] = [];

  for (const arg of args) {
    const isTopLevelOption = program.options.some(
      (option) => option.long === arg || option.short === arg
    );
    if (isTopLevelOption) {
      continue;
    }

    if (arg.startsWith('-')) {
      break;
    }

    words.push(arg);
  }

  return words;
}

function unknownCommandError(
  group: Command,
  word: string,
  laterWords: string[]
): CliError {
  const groupPath = formatCommandPath(group);
  const closest = findClosestCommandName(group, word);
  const moved =
    group.parent === null ? findMovedProduct(group, word, closest) : undefined;
  const movedSubcommand = findMovedTirSubcommand(group, word);

  let suggestion = `Run ${groupPath} --help to see the commands.`;
  if (moved !== undefined) {
    const commandPath = followSubcommands(moved.platform, [
      moved.productName,
      ...laterWords
    ]);
    suggestion =
      moved.platform.name() === 'myaccount'
        ? `MyAccount commands start with "myaccount". Did you mean "${commandPath}"?`
        : `Did you mean "${commandPath}"?`;
  } else if (movedSubcommand !== undefined) {
    const commandPath = followSubcommands(group, [
      ...movedSubcommand,
      ...laterWords
    ]);
    const typedPath = group.name() === 'tir' ? word : `${group.name()} ${word}`;
    suggestion = `${typedPath} is now "${commandPath}". Run ${groupPath} --help to see the commands.`;
  } else if (closest !== undefined) {
    suggestion = `Did you mean "${groupPath} ${closest}"? Run ${groupPath} --help to see the commands.`;
  }

  return new CliError(`Unknown command "${word}".`, {
    code: 'UNKNOWN_COMMAND',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

function findMovedTirSubcommand(
  group: Command,
  word: string
): string[] | undefined {
  const isTirGroup =
    group.name() === 'tir' &&
    group.parent !== null &&
    group.parent.parent === null;
  // Own keys only: "constructor" or "__proto__" must not match.
  return isTirGroup && Object.hasOwn(MOVED_TIR_SUBCOMMANDS, word)
    ? MOVED_TIR_SUBCOMMANDS[word]
    : undefined;
}

// Builds "e2ectl <platform> <product> <subcommand> ..." from the typed words,
// stopping at the first word that is not a subcommand. Only command names
// are repeated: a value typed in the wrong place (even a password) is not.
function followSubcommands(platform: Command, words: string[]): string {
  const path = [formatCommandPath(platform)];
  let group = platform;

  for (const word of words) {
    const next = group.commands.find((command) => command.name() === word);
    if (next === undefined) {
      break;
    }

    path.push(word);
    group = next;
  }

  return path.join(' ');
}

// At the top level, a word may be a product that moved under a platform
// (`node` is now `myaccount node`), or a near miss of one (`nod`). A near
// miss of a top-level command (`confg`) wins over a near miss of a product.
function findMovedProduct(
  program: Command,
  word: string,
  closestTopLevelName: string | undefined
): { platform: Command; productName: string } | undefined {
  const exact = findPlatformWithProduct(program, word);
  if (exact !== undefined) {
    return { platform: exact, productName: word };
  }

  const renamed = findRenamedTirProduct(program, word);
  if (renamed !== undefined) {
    return renamed;
  }

  if (closestTopLevelName !== undefined) {
    return undefined;
  }

  for (const platform of program.commands) {
    const productName = findClosestCommandName(platform, word);
    if (
      productName !== undefined &&
      findPlatformWithProduct(program, productName) === platform
    ) {
      return { platform, productName };
    }
  }

  return undefined;
}

// A platform is a top-level group whose commands have commands of their own
// (myaccount > node > list). config is not one: its commands are leaves.
function findPlatformWithProduct(
  program: Command,
  productName: string
): Command | undefined {
  return program.commands.find((platform) =>
    platform.commands.some(
      (product) => product.name() === productName && product.commands.length > 0
    )
  );
}

// A top-level word that is an old TIR product name maps to that product's
// current name under `tir`. Only a one-word mapping is a renamed product;
// the other entries are moved subcommands.
function findRenamedTirProduct(
  program: Command,
  word: string
): { platform: Command; productName: string } | undefined {
  if (!Object.hasOwn(MOVED_TIR_SUBCOMMANDS, word)) {
    return undefined;
  }

  const mapping = MOVED_TIR_SUBCOMMANDS[word];
  if (mapping === undefined || mapping.length !== 1) {
    return undefined;
  }

  const productName = mapping[0] as string;
  const tir = program.commands.find((command) => command.name() === 'tir');
  const exists =
    tir !== undefined &&
    tir.commands.some(
      (product) => product.name() === productName && product.commands.length > 0
    );

  return tir === undefined || !exists
    ? undefined
    : { platform: tir, productName };
}

// The nearest command name close enough to be a typo: none for words of one
// or two letters (one change would be half the word, so `ls` is not read as
// `lb`), one change for three or four letters, two for longer words.
function findClosestCommandName(
  group: Command,
  word: string
): string | undefined {
  const maxDistance = word.length <= 2 ? 0 : word.length <= 4 ? 1 : 2;
  let closest: { distance: number; name: string } | undefined;

  for (const command of group.commands) {
    const distance = editDistance(word, command.name());
    if (
      distance > 0 &&
      distance <= maxDistance &&
      (closest === undefined || distance < closest.distance)
    ) {
      closest = { distance, name: command.name() };
    }
  }

  return closest?.name;
}

// Number of single-letter inserts, deletes or changes that turn one word
// into the other.
function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      const changeCost = left[row - 1] === right[column - 1] ? 0 : 1;
      current[column] = Math.min(
        (previous[column] ?? 0) + 1,
        (current[column - 1] ?? 0) + 1,
        (previous[column - 1] ?? 0) + changeCost
      );
    }
    previous = current;
  }

  return previous[right.length] ?? 0;
}

function formatCommandPath(command: Command): string {
  const names: string[] = [];

  for (
    let current: Command | null = command;
    current !== null;
    current = current.parent
  ) {
    names.unshift(current.name());
  }

  return withoutTirWord(names.join(' '));
}

function isCommanderSuccessExit(error: unknown): error is CommanderError {
  return (
    error instanceof CommanderError &&
    (error.code === 'commander.helpDisplayed' ||
      error.code === 'commander.version' ||
      (error.code === 'commander.help' && error.exitCode === 0))
  );
}

function normalizeCliExecutionError(
  error: unknown,
  program: Command,
  args: string[]
): unknown {
  if (error instanceof CommanderError) {
    return (
      retiredNameError(program, args, error) ?? commanderErrorToCliError(error)
    );
  }

  return error;
}

// The two flags this rename removed get a visible hint instead of
// Commander's bare "unknown option" or "invalid choice". Only a Commander
// error reaches here, so the hint never hides a working spelling.
function retiredNameError(
  program: Command,
  args: string[],
  error: CommanderError
): CliError | undefined {
  const commandPath = commandWordsFrom(program, args).join(' ');
  const message = error.message;

  if (
    commandPath === 'tir reserved-ip reserve' &&
    /'--instance-id(=[^']*)?'/.test(message)
  ) {
    return new CliError('--instance-id is now --container-id.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Run e2ectl reserved-ip reserve --help to see the flag.'
    });
  }

  if (
    (commandPath === 'tir alert create' || commandPath === 'tir alert list') &&
    message.includes('--resource-type') &&
    message.includes("'instance'")
  ) {
    return new CliError(
      '--resource-type instance is now --resource-type container.',
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: `Run ${withoutTirWord(`e2ectl ${commandPath}`)} --help to see the resource types.`
      }
    );
  }

  return undefined;
}

function commandWordsFrom(program: Command, args: string[]): string[] {
  const path: string[] = [];
  let group = program;

  for (const word of readCommandWords(program, args)) {
    if (word === 'help') {
      continue;
    }

    const next = group.commands.find((command) => command.name() === word);
    if (next === undefined) {
      break;
    }

    path.push(word);
    group = next;
  }

  return path;
}

function commanderErrorToCliError(error: CommanderError): CliError {
  const [firstLine = 'Invalid command usage.', ...remainingLines] =
    error.message
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

  return new CliError(stripCommanderErrorPrefix(firstLine), {
    code: 'INVALID_USAGE',
    ...(remainingLines.length === 0 ? {} : { details: remainingLines }),
    exitCode: EXIT_CODES.usage,
    suggestion: 'Run the command again with --help for usage.'
  });
}

function stripCommanderErrorPrefix(message: string): string {
  return message.replace(/^error:\s*/i, '');
}

function resolvePathForMainCheck(filePath: string): string {
  const absolutePath = path.resolve(filePath);

  try {
    return realpathSync(absolutePath);
  } catch {
    return absolutePath;
  }
}

export { createProgram } from './program.js';
export {
  createRuntime,
  type CliRuntime,
  type OutputWriter
} from './runtime.js';
