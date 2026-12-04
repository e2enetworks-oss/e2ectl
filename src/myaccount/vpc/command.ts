import { Command, Option } from 'commander';

import { addContextOptions } from '../../app/context-options.js';
import { formatMyAccountCommand } from '../api.js';
import type { CliRuntime } from '../../app/index.js';
import { renderVpcResult } from './formatter.js';
import {
  VpcService,
  type VpcContextOptions,
  type VpcCreateOptions,
  type VpcDeleteOptions
} from './service.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildVpcCommand(runtime: CliRuntime): Command {
  const service = new VpcService({
    confirm: (message) => runtime.confirm(message),
    createVpcClient: (credentials) => runtime.createVpcClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    store: runtime.store
  });
  const command = new Command('vpc').description(
    'Manage MyAccount VPC networks.'
  );

  command.helpCommand('help [command]', 'Show help for a vpc command');
  command.addCommand(buildVpcPlanCommand(service, runtime));

  addContextOptions(
    command
      .command('list')
      .description(
        'List VPC networks for the selected profile or environment credentials.'
      )
  ).action(async (options: VpcContextOptions, commandInstance: Command) => {
    const result = await service.listVpcs(options);
    runtime.stdout.write(
      renderVpcResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  });

  addContextOptions(
    command
      .command('create')
      .description(
        `Create a VPC. Inspect \`${formatMyAccountCommand('vpc plan list')}\` first to choose hourly or committed billing intentionally. Follow-up commands use the VPC ID shown in the response.`
      )
      .requiredOption('--name <name>', 'VPC name.')
      .addOption(
        new Option('--billing-type <billingType>', 'Billing type.')
          .choices(['hourly', 'committed'])
          .default('hourly')
      )
      .requiredOption(
        '--cidr-source <cidrSource>',
        'CIDR source: e2e or custom.'
      )
      .option(
        '--cidr <cidr>',
        'Custom IPv4 CIDR block to use when cidr-source is custom.'
      )
      .option(
        '--committed-plan-id <committedPlanId>',
        `Committed VPC plan identifier from \`${formatMyAccountCommand('vpc plan list')}\`.`
      )
      .addOption(
        new Option(
          '--post-commit-behavior <behavior>',
          'What happens when the committed term ends (committed billing only).'
        )
          .choices(['auto-renew', 'hourly'])
          .default('auto-renew')
      )
  ).action(async (options: VpcCreateOptions, commandInstance: Command) => {
    const result = await service.createVpc(options);
    runtime.stdout.write(
      renderVpcResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  });

  addContextOptions(
    command
      .command('get <vpcId>')
      .description(
        'Get details for a VPC by its canonical VPC ID (the network_id shown by create/list output).'
      )
  ).action(
    async (
      vpcId: string,
      options: VpcContextOptions,
      commandInstance: Command
    ) => {
      const result = await service.getVpc(vpcId, options);
      runtime.stdout.write(
        renderVpcResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('delete <vpcId>')
      .description(
        'Delete a VPC by its canonical VPC ID (the network_id shown by create/list output).'
      )
      .option('--force', 'Skip the interactive confirmation prompt.')
  ).action(
    async (
      vpcId: string,
      options: VpcDeleteOptions,
      commandInstance: Command
    ) => {
      const result = await service.deleteVpc(vpcId, options);
      runtime.stdout.write(
        renderVpcResult(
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

function buildVpcPlanCommand(
  service: VpcService,
  runtime: CliRuntime
): Command {
  const command = new Command('plan').description(
    'Discover VPC plans before creation.'
  );

  command.helpCommand('help [command]', 'Show help for a vpc plan command');

  addContextOptions(
    command
      .command('list')
      .description(
        'Discover hourly and committed VPC billing options before creation.'
      )
  ).action(async (options: VpcContextOptions, commandInstance: Command) => {
    const result = await service.listVpcPlans(options);
    runtime.stdout.write(
      renderVpcResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  });

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
