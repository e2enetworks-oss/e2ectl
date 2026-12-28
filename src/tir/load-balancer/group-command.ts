import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import {
  addForce,
  addName,
  collect,
  example,
  group,
  ID,
  type Write
} from './command-flags.js';
import type { TirLoadBalancerGroupService } from './group-service.js';
import { ALGORITHMS, GROUP_PROTOCOLS, HEALTH_PROTOCOLS } from './settings.js';
import type {
  TirLoadBalancerContextOptions,
  TirLoadBalancerForceOptions,
  TirLoadBalancerGroupOptions
} from './types.js';

function addGroupOptions(command: Command, create: boolean): Command {
  const current = create ? '' : ' Left out: the current value.';
  return addName(command, create)
    .addOption(
      new Option(
        '--protocol <protocol>',
        `How the load balancer talks to the backends (default http). All groups in one rule share a protocol.${current}`
      ).choices(GROUP_PROTOCOLS)
    )
    .option(
      '--port <port>',
      `Port the backends listen on, 1 to 65535 (default 80).${create ? '' : ' Members that used the group port move with it.'}`
    )
    .addOption(
      new Option(
        '--algorithm <algorithm>',
        `How requests are spread across the backends (default round-robin).${current}`
      ).choices(ALGORITHMS)
    )
    .option(
      '--vm-id <id[:port[:weight]]>',
      `A ready VM from ${formatTirCommand('vm list')}. Repeat for more; the port defaults to the group port and the weight to 1.${create ? '' : ' Replaces every member.'}`,
      collect
    )
    .option(
      '--endpoint-id <id[:port[:weight]]>',
      `A ready model endpoint from ${formatTirCommand('endpoint list')}. Repeat for more.${create ? '' : ' Replaces every member.'}`,
      collect
    )
    .option(
      '--autoscale-group-id <id[:port[:weight]]>',
      `A running Auto Scaling Group from ${formatTirCommand('autoscale-group list')}; traffic follows its scaling. Repeat for more.${create ? '' : ' Replaces every member.'}`,
      collect
    )
    .addOption(
      new Option(
        '--health-check-protocol <protocol>',
        `How each backend is checked: tcp or http for an http/https group, tcp or grpc for a grpc group.${current}`
      ).choices(HEALTH_PROTOCOLS)
    )
    .option(
      '--health-check-path <path>',
      `Path an http check requests (default /).${current}`
    )
    .option(
      '--health-check-status-codes <codes>',
      `Comma-separated codes an http check accepts (default 200).${current}`
    )
    .option(
      '--health-check-interval <seconds>',
      `Seconds between checks (default 10).${current}`
    )
    .option(
      '--health-check-timeout <seconds>',
      `Seconds a check may take (default 3).${current}`
    )
    .option(
      '--healthy-threshold <n>',
      `Passed checks before a backend takes traffic again (default 2).${current}`
    )
    .option(
      '--unhealthy-threshold <n>',
      `Failed checks before a backend stops taking traffic (default 3).${current}`
    )
    .option(
      '--request-timeout <seconds>',
      `Seconds a request may take (default 300, long for inference).${current}`
    )
    .option(
      '--retry-attempts <n>',
      `Retries for a failed request; 0 returns failures as they are (default 0).${current}`
    );
}

export function buildGroupCommand(
  service: TirLoadBalancerGroupService,
  write: Write
): Command {
  const groups = group(
    'backend-group',
    'Named pools of VMs, model endpoints or Auto Scaling Groups that rules forward to. Changes are free.'
  );
  addTirContextOptions(
    groups
      .command('list')
      .description('List the backend groups of a load balancer.')
      .argument(ID)
  ).action(
    async (
      id: string,
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.groupList(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    groups
      .command('get')
      .description('Show a backend group and its backends.')
      .argument(ID)
      .argument('<backendGroupId>')
  ).action(
    async (
      id: string,
      groupId: string,
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.groupGet(id, groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addGroupOptions(
      groups
        .command('create')
        .description(
          'Create a backend group of one kind: VMs, model endpoints or Auto Scaling Groups. A load balancer that is still starting takes groups too.'
        )
        .argument(ID),
      true
    ).addHelpText(
      'after',
      example(
        'backend-group create 9001 --name default-pool --port 8080 --vm-id 501'
      )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerGroupOptions,
      commandInstance: Command
    ) => {
      write(await service.groupCreate(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addGroupOptions(
      groups
        .command('update')
        .description(
          'Change a backend group. A member flag replaces every member; health check flags left out keep their current values.'
        )
        .argument(ID)
        .argument('<backendGroupId>'),
      false
    )
  ).action(
    async (
      id: string,
      groupId: string,
      options: TirLoadBalancerGroupOptions,
      commandInstance: Command
    ) => {
      write(await service.groupUpdate(id, groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      groups
        .command('delete')
        .description('Delete a backend group no rule forwards to. Always asks.')
        .argument(ID)
        .argument('<backendGroupId>')
    )
  ).action(
    async (
      id: string,
      groupId: string,
      options: TirLoadBalancerForceOptions,
      commandInstance: Command
    ) => {
      write(await service.groupDelete(id, groupId, options), commandInstance);
    }
  );
  return groups;
}
