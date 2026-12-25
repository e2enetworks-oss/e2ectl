import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import {
  addForce,
  addName,
  collect,
  example,
  group,
  ID,
  type Write
} from './command-flags.js';
import type { TirLoadBalancerRuleService } from './rule-service.js';
import { PATH_TYPES } from './settings.js';
import type {
  TirLoadBalancerContextOptions,
  TirLoadBalancerForceOptions,
  TirLoadBalancerRuleOptions
} from './types.js';

function addRuleOptions(command: Command, create: boolean): Command {
  return addName(command, create)
    .addOption(
      new Option(
        '--forward <group-id[:weight]>',
        `A backend group to send matching requests to. Repeat for a weighted split such as 7002:90 and 7003:10; give every --forward a weight or none (an even split).${create ? '' : ' Replaces the destinations.'}`
      )
        .argParser(collect)
        .makeOptionMandatory(create)
    )
    .option(
      '--priority <n>',
      'Breaks ties between equally specific rules; lower wins, unset sorts last.'
    )
    .option('--path <path>', 'Match this request path, such as /api/v2.')
    .addOption(
      new Option(
        '--path-type <type>',
        'How --path matches (default prefix).'
      ).choices(PATH_TYPES)
    )
    .option(
      '--method <method>',
      'Match these HTTP methods (any of them). Comma-separated or repeated.',
      collect
    )
    .option(
      '--header <name=value>',
      'Match a header with this exact value. Repeat for more.',
      collect
    )
    .option(
      '--header-regex <name=value>',
      'Match a header against this regular expression. Repeat for more.',
      collect
    )
    .option(
      '--header-present <name>',
      'Match when this header is present. Repeat for more.',
      collect
    )
    .option(
      '--query-param <name=value>',
      'Match a query parameter with this exact value. Repeat for more.',
      collect
    )
    .option(
      '--query-param-regex <name=value>',
      'Match a query parameter against this regular expression. Repeat for more.',
      collect
    );
}

export function buildRuleCommand(
  service: TirLoadBalancerRuleService,
  write: Write
): Command {
  const rules = group(
    'rule',
    'Routing rules: match requests by path, method, header or query and forward them to backend groups. Conditions of different kinds must all match. Changes are free.'
  );
  addTirContextOptions(
    rules
      .command('list')
      .description('List the rules of a load balancer.')
      .argument(ID)
  ).action(
    async (
      id: string,
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.ruleList(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    rules
      .command('get')
      .description('Show a rule.')
      .argument(ID)
      .argument('<ruleId>')
  ).action(
    async (
      id: string,
      ruleId: string,
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.ruleGet(id, ruleId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addRuleOptions(
      rules
        .command('create')
        .description(
          'Create a rule on a running load balancer. With no conditions it matches every request.'
        )
        .argument(ID),
      true
    ).addHelpText(
      'after',
      example(
        'rule create 9001 --name catch-all --forward 7001',
        'rule create 9001 --name api-v2 --path /api/v2 --forward 7002:90 --forward 7003:10'
      )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerRuleOptions,
      commandInstance: Command
    ) => {
      write(await service.ruleCreate(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addRuleOptions(
      rules
        .command('update')
        .description(
          'Change a rule. Each condition kind given replaces that kind; everything left out is kept.'
        )
        .argument(ID)
        .argument('<ruleId>'),
      false
    ).option(
      '--clear-conditions',
      'Remove every condition, so the rule matches every request.'
    )
  ).action(
    async (
      id: string,
      ruleId: string,
      options: TirLoadBalancerRuleOptions,
      commandInstance: Command
    ) => {
      write(await service.ruleUpdate(id, ruleId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      rules
        .command('delete')
        .description('Delete a rule. Always asks.')
        .argument(ID)
        .argument('<ruleId>')
    )
  ).action(
    async (
      id: string,
      ruleId: string,
      options: TirLoadBalancerForceOptions,
      commandInstance: Command
    ) => {
      write(await service.ruleDelete(id, ruleId, options), commandInstance);
    }
  );
  return rules;
}
