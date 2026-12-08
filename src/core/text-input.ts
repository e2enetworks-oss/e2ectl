import { readFile } from 'node:fs/promises';

import { CliError, EXIT_CODES } from './errors.js';

// Reads the text a flag points at: a file, or stdin when the path is "-".
// flag names the option in the error ("--rules-file").
export async function readTextInput(
  path: string,
  flag: string
): Promise<string> {
  try {
    if (path !== '-') {
      return await readFile(path, 'utf8');
    }

    process.stdin.setEncoding('utf8');
    let text = '';
    for await (const chunk of process.stdin) {
      text += String(chunk);
    }
    return text;
  } catch (error: unknown) {
    throw new CliError(
      path === '-'
        ? `Could not read ${flag} from stdin.`
        : `Could not read ${flag} file: ${path}`,
      {
        cause: error,
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: `Check that ${path === '-' ? 'something is piped in' : 'the file exists and is readable'}, then run the command again.`
      }
    );
  }
}
