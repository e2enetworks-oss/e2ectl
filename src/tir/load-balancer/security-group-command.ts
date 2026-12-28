import type { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import { addForce, collect, group, ID, type Write } from './command-flags.js';
import type { TirLoadBalancerSecurityGroupService } from './security-group-service.js';
import type {
  TirLoadBalancerContextOptions,
  TirLoadBalancerSecurityGroupOptions
} from './types.js';

export function buildSecurityGroupCommand(
  service: TirLoadBalancerSecurityGroupService,
  write: Write
): Command {
  const securityGroup = group(
    'security-group',
    'Security groups on a load balancer. The first one closes open access; removing the last reopens it.'
  );
  addTirContextOptions(
    securityGroup
      .command('list')
      .description('List the security groups attached to a load balancer.')
      .argument(ID)
  ).action(
    async (
      id: string,
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.securityGroupList(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    securityGroup
      .command('attach')
      .description(
        'Attach security groups. Make sure they allow ports 80 and 443 in, or public traffic stops.'
      )
      .argument(ID)
      .requiredOption(
        '--security-group-id <id>',
        `A group from ${formatTirCommand('security-group list')}. Comma-separated or repeated.`,
        collect
      )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerSecurityGroupOptions,
      commandInstance: Command
    ) => {
      write(await service.securityGroupAttach(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      securityGroup
        .command('detach')
        .description('Detach security groups. Always asks.')
        .argument(ID)
        .requiredOption(
          '--security-group-id <id>',
          'An attached group. Comma-separated or repeated.',
          collect
        )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerSecurityGroupOptions,
      commandInstance: Command
    ) => {
      write(await service.securityGroupDetach(id, options), commandInstance);
    }
  );
  return securityGroup;
}
