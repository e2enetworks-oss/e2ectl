// Flag helpers every database command file builds with.
import type { Command } from 'commander';

import type { TirDatabaseCommandResult } from './types.js';

export type Write = (
  result: TirDatabaseCommandResult,
  commandInstance: Command
) => void;

export function withWait(command: Command, defaultTimeout: string): Command {
  return command
    .option('--wait', 'Wait until the change settles.')
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      defaultTimeout
    );
}

export function collectValues(
  value: string,
  previous: string[] = []
): string[] {
  return [...previous, value];
}
