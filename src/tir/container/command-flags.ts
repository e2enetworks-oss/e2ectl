// Flag helpers every container command file builds with.
import type { Command } from 'commander';

import { CONTAINER_DEFAULT_WAIT_TIMEOUT } from './service.js';

export function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

const WAIT_HELP =
  'Wait until the container is running (status ready). SSH may take another minute.';

export function addWaitOptions(command: Command, help = WAIT_HELP): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      CONTAINER_DEFAULT_WAIT_TIMEOUT
    );
}
