import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { renderTirReservedIpResult, renderTirVpcIpList } from './formatter.js';
import { TirReservedIpService } from './service.js';
import type {
  TirReservedIpCommandResult,
  TirReservedIpContextOptions,
  TirReservedIpCreateOptions,
  TirReservedIpDeleteOptions,
  TirReservedIpReserveOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

function createService(runtime: CliRuntime): TirReservedIpService {
  return new TirReservedIpService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirNotebookClient: (credentials) =>
      runtime.createTirNotebookClient(credentials),
    createTirReservedIpClient: (credentials) =>
      runtime.createTirReservedIpClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
}

export function buildTirReservedIpCommand(runtime: CliRuntime): Command {
  const service = createService(runtime);
  const command = new Command('reserved-ip').description(
    'Manage public reserved IPs of a TIR project and location. Attach one from the resource, for example tir container reserved-ip attach.'
  );
  const write = (
    result: TirReservedIpCommandResult,
    commandInstance: Command
  ) => {
    runtime.stdout.write(
      renderTirReservedIpResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir reserved-ip command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description(
        "List reserved IPs, with your limit and how many are left. For one IP, use --json and jq, for example: jq '.items[] | select(.id == 77)'."
      )
  ).action(
    async (options: TirReservedIpContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description(
        'Reserve a new public IP. It charges one month now and is billed monthly while reserved; see the console for the price. Asks first.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (options: TirReservedIpCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <reservedIpId>')
      .description('Release a reserved IP that is not attached to anything.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      reservedIpId: string,
      options: TirReservedIpDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(reservedIpId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('reserve')
      .description(
        'Keep the public IP a resource has now as a reserved IP. Charges one month now and is billed monthly while reserved. Asks first.'
      )
      .option('--container-id <id>', 'Keep the public IP a container has now.')
      .option('--vm-id <id>', 'Keep the public IP a VM has now.')
      .option(
        '--training-cluster-id <id>',
        "Keep the training cluster's login address."
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (options: TirReservedIpReserveOptions, commandInstance: Command) => {
      write(await service.reserve(options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

export function buildTirVpcIpCommand(runtime: CliRuntime): Command {
  const service = createService(runtime);
  const command = new Command('vpc-ip').description(
    'VPC IPs reserved from your MyAccount VPCs. Attach one from the resource, for example tir container vpc-ip attach.'
  );
  command.helpCommand('help [command]', 'Show help for a tir vpc-ip command');
  addTirContextOptions(
    command
      .command('list')
      .description(
        'List the VPC IPs of the project and location, with their ids. Reserve or release one in the console.'
      )
  ).action(
    async (options: TirReservedIpContextOptions, commandInstance: Command) => {
      runtime.stdout.write(
        renderTirVpcIpList(
          await service.listVpcIps(options),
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
