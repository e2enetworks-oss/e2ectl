import { Command } from 'commander';

import { addContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/index.js';
import { formatMyAccountCommand } from '../api.js';
import { renderReservedIpResult } from './formatter.js';
import {
  ReservedIpService,
  type ReservedIpContextOptions,
  type ReservedIpCommandResult,
  type ReservedIpDeleteOptions,
  type ReservedIpNodeTargetOptions,
  type ReservedIpReserveOptions
} from './service.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildReservedIpCommand(runtime: CliRuntime): Command {
  const service = new ReservedIpService({
    confirm: (message) => runtime.confirm(message),
    createLoadBalancerClient: (credentials) =>
      runtime.createLoadBalancerClient(credentials),
    createNodeClient: (credentials) => runtime.createNodeClient(credentials),
    createReservedIpClient: (credentials) =>
      runtime.createReservedIpClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
  const write = (
    result: ReservedIpCommandResult,
    commandInstance: Command
  ): void => {
    runtime.stdout.write(
      renderReservedIpResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };
  const nodeIdHelp = `Node id shown by ${formatMyAccountCommand('node list')} or ${formatMyAccountCommand('node get')}.`;
  const command = new Command('reserved-ip').description(
    'Manage MyAccount reserved IP addresses.'
  );

  command.helpCommand('help [command]', 'Show help for a reserved-ip command');

  addContextOptions(
    command.command('list').description('List reserved IPs.')
  ).action(
    async (options: ReservedIpContextOptions, commandInstance: Command) => {
      const result = await service.listReservedIps(options);
      runtime.stdout.write(
        renderReservedIpResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('get <ipAddress>')
      .description('Get details for one reserved IP by ip_address.')
  ).action(
    async (
      ipAddress: string,
      options: ReservedIpContextOptions,
      commandInstance: Command
    ) => {
      const result = await service.getReservedIp(ipAddress, options);
      runtime.stdout.write(
        renderReservedIpResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('create')
      .description('Allocate a new reserved IP from the default network.')
  ).action(
    async (options: ReservedIpContextOptions, commandInstance: Command) => {
      write(await service.createReservedIp(options), commandInstance);
    }
  );

  addContextOptions(
    command
      .command('reserve')
      .description(
        "Preserve a node's or an external load balancer's current public IP as a reserved IP. Pass exactly one of --node-id or --lb-id."
      )
      .option('--node-id <nodeId>', nodeIdHelp)
      .option(
        '--lb-id <lbId>',
        `Load balancer id shown by ${formatMyAccountCommand('lb list')}.`
      )
  ).action(
    async (options: ReservedIpReserveOptions, commandInstance: Command) => {
      write(await service.reservePublicIp(options), commandInstance);
    }
  );

  addContextOptions(
    command
      .command('attach <ipAddress>')
      .description('Attach a reserved IP to a node.')
      .requiredOption('--node-id <nodeId>', nodeIdHelp)
  ).action(
    async (
      ipAddress: string,
      options: ReservedIpNodeTargetOptions,
      commandInstance: Command
    ) => {
      write(
        await service.attachReservedIpToNode(ipAddress, options),
        commandInstance
      );
    }
  );

  addContextOptions(
    command
      .command('detach <ipAddress>')
      .description('Detach a reserved IP from a node.')
      .requiredOption('--node-id <nodeId>', nodeIdHelp)
  ).action(
    async (
      ipAddress: string,
      options: ReservedIpNodeTargetOptions,
      commandInstance: Command
    ) => {
      write(
        await service.detachReservedIpFromNode(ipAddress, options),
        commandInstance
      );
    }
  );

  addContextOptions(
    command
      .command('delete <ipAddress>')
      .description('Delete a reserved IP.')
      .option('--force', 'Skip the interactive confirmation prompt.')
  ).action(
    async (
      ipAddress: string,
      options: ReservedIpDeleteOptions,
      commandInstance: Command
    ) => {
      const result = await service.deleteReservedIp(ipAddress, options);
      runtime.stdout.write(
        renderReservedIpResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
