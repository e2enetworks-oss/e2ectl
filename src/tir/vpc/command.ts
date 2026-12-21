import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirVpcResult } from './formatter.js';
import { TirVpcService, VPC_DEFAULT_WAIT_TIMEOUT } from './service.js';
import type {
  TirVpcCommandResult,
  TirVpcContextOptions,
  TirVpcCreateOptions,
  TirVpcDeleteOptions,
  TirVpcUpdateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirVpcCommand(runtime: CliRuntime): Command {
  const pollIntervalMs = (runtime as CliRuntime & { pollIntervalMs?: number })
    .pollIntervalMs;
  const service = new TirVpcService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirVpcClient: (credentials) =>
      runtime.createTirVpcClient(credentials),
    get isInteractive() {
      return runtime.isInteractive;
    },
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
    progress: (line) => {
      runtime.stderr.write(line);
    },
    store: runtime.store
  });
  const command = new Command('vpc').description(
    'Manage TIR VPCs: private networks for VMs, and the network a soft-isolation Kubernetes cluster joins.'
  );
  const write = (
    result: TirVpcCommandResult,
    commandInstance: Command
  ): void => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    runtime.stdout.write(renderTirVpcResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir vpc command');

  addTirContextOptions(
    command
      .command('list')
      .description('List the VPCs in the project and location.')
  ).action(async (options: TirVpcContextOptions, commandInstance: Command) => {
    write(await service.list(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('get <vpcId>')
      .description(
        'Show one VPC: its range, status, free IPs and how many resources use it.'
      )
  ).action(
    async (
      vpcId: string,
      options: TirVpcContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(vpcId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Create a VPC from a private IPv4 range. It is billed while it exists.'
      )
      .requiredOption(
        '--name <name>',
        'Name: starts with a letter, ends with a letter or digit; letters, digits, - and _; up to 50. Not "default".'
      )
      .requiredOption(
        '--cidr <cidr>',
        'Private IPv4 range with a /16 to /28 prefix, such as 172.16.0.0/24.'
      )
      .option('--wait', 'Wait until the VPC is active.')
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        VPC_DEFAULT_WAIT_TIMEOUT
      )
      .addHelpText(
        'after',
        `\nA VPC is billed while it exists, from the moment its network is ready.\n\nExample:\n  ${formatTirCommand('vpc create --name backend --cidr 172.16.0.0/24 --wait')}\n`
      )
  ).action(async (options: TirVpcCreateOptions, commandInstance: Command) => {
    write(await service.create(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('update <vpcId>')
      .description('Rename a VPC.')
      .requiredOption('--name <name>', 'New name.')
  ).action(
    async (
      vpcId: string,
      options: TirVpcUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(vpcId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <vpcId>')
      .description('Delete a VPC that nothing uses. Always asks first.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      vpcId: string,
      options: TirVpcDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(vpcId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
