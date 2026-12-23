import { createRequire } from 'node:module';

interface PackageMetadata {
  bin?: Record<string, string> | string;
  name: string;
  version: string;
}

const require = createRequire(import.meta.url);
const packageMetadata = require('../../package.json') as PackageMetadata;

function resolveCliCommandName(metadata: PackageMetadata): string {
  if (typeof metadata.bin === 'string') {
    return metadata.name;
  }

  if (metadata.bin !== undefined) {
    const [commandName] = Object.keys(metadata.bin);

    if (commandName !== undefined) {
      return commandName;
    }
  }

  return metadata.name;
}

export const CLI_COMMAND_NAME = resolveCliCommandName(packageMetadata);
export const CLI_VERSION = packageMetadata.version;

export function formatCliCommand(argumentsText: string): string {
  return withoutTirWord(`${CLI_COMMAND_NAME} ${argumentsText}`);
}

// TIR commands run without the word tir, so a printed command leaves it out.
// tir configure keeps it: e2ectl configure is the full setup.
export function withoutTirWord(commandLine: string): string {
  return commandLine
    .replace(
      new RegExp(`^${CLI_COMMAND_NAME} tir(?: (?!configure\\b)|$)`),
      `${CLI_COMMAND_NAME} `
    )
    .trimEnd();
}
