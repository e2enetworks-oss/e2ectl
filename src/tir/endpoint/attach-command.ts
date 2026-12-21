// The endpoint commands for what is attached to it: alerts, security groups
// and its VPC IP.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import type { TirEndpointService } from './service.js';
import type {
  TirEndpointAlertAttachOptions,
  TirEndpointAlertDetachOptions,
  TirEndpointCommandResult,
  TirEndpointContextOptions,
  TirEndpointSecurityGroupAttachOptions,
  TirEndpointSecurityGroupDetachOptions,
  TirEndpointVpcAttachOptions,
  TirEndpointVpcDetachOptions
} from './types.js';

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function addTirEndpointAttachCommands(
  command: Command,
  service: TirEndpointService,
  write: (result: TirEndpointCommandResult, commandInstance: Command) => void
): void {
  const alert = new Command('alert').description(
    'Alerts attached to a model endpoint.'
  );
  addTirContextOptions(
    alert.command('list <endpointId>').description('List the alerts attached.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointContextOptions,
      commandInstance: Command
    ) => {
      write(await service.alertList(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('attach <endpointId>')
      .description('Attach alerts. The endpoint must be ready.')
      .requiredOption(
        '--alert-id <id>',
        `Alert id from \`${formatTirCommand('alert list --resource-type endpoint')}\`. Repeat for more.`,
        collect
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAlertAttachOptions,
      commandInstance: Command
    ) => {
      write(await service.alertAttach(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('detach <endpointId>')
      .description('Detach alerts. Always asks first.')
      .requiredOption('--alert-id <id>', 'Alert id. Repeat for more.', collect)
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointAlertDetachOptions,
      commandInstance: Command
    ) => {
      write(await service.alertDetach(endpointId, options), commandInstance);
    }
  );
  alert.action(() => {
    alert.outputHelp();
  });
  command.addCommand(alert);

  const securityGroup = new Command('security-group').description(
    'Security groups attached to a model endpoint.'
  );
  addTirContextOptions(
    securityGroup
      .command('list <endpointId>')
      .description('List the security groups attached.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointContextOptions,
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupList(endpointId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('attach <endpointId>')
      .description('Attach security groups to a model endpoint.')
      .requiredOption(
        '--security-group-id <id>',
        'Security group id. Repeat for more.',
        collect
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointSecurityGroupAttachOptions,
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupAttach(endpointId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('detach <endpointId>')
      .description('Detach security groups. Always asks first.')
      .requiredOption(
        '--security-group-id <id>',
        'Security group id. Repeat for more.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointSecurityGroupDetachOptions,
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupDetach(endpointId, options),
        commandInstance
      );
    }
  );
  securityGroup.action(() => {
    securityGroup.outputHelp();
  });
  command.addCommand(securityGroup);

  const vpc = new Command('vpc-ip').description(
    'The VPC IP attached to a model endpoint.'
  );
  addTirContextOptions(
    vpc
      .command('attach <endpointId>')
      .description(
        'Connect a reserved VPC IP so the endpoint is reachable on your VPC.'
      )
      .requiredOption(
        '--vpc-ip-id <id>',
        `VPC IP id from \`${formatTirCommand('vpc-ip list')}\`.`
      )
  ).action(
    async (
      endpointId: string,
      options: TirEndpointVpcAttachOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcAttach(endpointId, options), commandInstance);
    }
  );
  addTirContextOptions(
    vpc
      .command('detach <endpointId>')
      .description('Disconnect the VPC IP. Always asks first.')
      .requiredOption('--vpc-ip-id <id>', 'VPC IP id to disconnect.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      endpointId: string,
      options: TirEndpointVpcDetachOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcDetach(endpointId, options), commandInstance);
    }
  );
  vpc.action(() => {
    vpc.outputHelp();
  });
  command.addCommand(vpc);
}
