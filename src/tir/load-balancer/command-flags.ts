// The flags, help text and sub-command groups every load balancer command
// file builds with.
import { Command } from 'commander';

import { formatTirCommand } from '../api.js';
import type { TirLoadBalancerCommandResult } from './types.js';

export type Write = (
  result: TirLoadBalancerCommandResult,
  command: Command
) => void;

export const PRODUCT = 'load-balancer';
export const ID = '<loadBalancerId>';

export function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function example(...lines: string[]): string {
  const text = `\nExample:\n${lines.map((line) => `  ${formatTirCommand(`${PRODUCT} ${line}`)}`).join('\n')}\n`;
  return lines.some((line) => line.includes('<plan-id>'))
    ? `${text}Find <plan-id> with ${formatTirCommand(`${PRODUCT} plan list`)}.\n`
    : text;
}

export function addWait(
  command: Command,
  timeout: string,
  help: string
): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      timeout
    );
}

export function addForce(
  command: Command,
  help = 'Skip the confirmation.'
): Command {
  return command.option('--force', help);
}

export function addName(command: Command, create: boolean): Command {
  return create
    ? command.requiredOption(
        '--name <name>',
        'Name, unique on this load balancer.'
      )
    : command.option('--name <name>', 'New name.');
}

export function group(name: string, description: string): Command {
  const command = new Command(name).description(description);
  command.helpCommand(
    'help [command]',
    `Show help for a tir load-balancer ${name} command`
  );
  return command;
}
