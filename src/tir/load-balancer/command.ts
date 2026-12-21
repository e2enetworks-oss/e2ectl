import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { buildAlertCommand } from './alert-command.js';
import { TirLoadBalancerAlertService } from './alert-service.js';
import {
  addForce,
  addWait,
  collect,
  example,
  group,
  ID,
  PRODUCT,
  type Write
} from './command-flags.js';
import {
  buildCertificateCommand,
  buildDomainCommand
} from './domain-command.js';
import { TirLoadBalancerDomainService } from './domain-service.js';
import { renderTirLoadBalancerResult } from './formatter.js';
import { buildGroupCommand } from './group-command.js';
import { TirLoadBalancerGroupService } from './group-service.js';
import { METRIC_INTERVALS, METRIC_KEYS } from './observe.js';
import { buildRuleCommand } from './rule-command.js';
import { TirLoadBalancerRuleService } from './rule-service.js';
import { buildSecurityGroupCommand } from './security-group-command.js';
import { TirLoadBalancerSecurityGroupService } from './security-group-service.js';
import {
  LOAD_BALANCER_CREATE_WAIT_TIMEOUT,
  LOAD_BALANCER_DELETE_WAIT_TIMEOUT,
  TirLoadBalancerService
} from './service.js';
import type {
  TirLoadBalancerContextOptions,
  TirLoadBalancerCreateOptions,
  TirLoadBalancerDeleteOptions,
  TirLoadBalancerListOptions,
  TirLoadBalancerLogOptions,
  TirLoadBalancerMetricOptions,
  TirLoadBalancerUpdateOptions,
  TirLoadBalancerUpgradeOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

const BILLING_NOTE =
  'It is billed by the hour from when it first runs until it is deleted; HA (2 copies) doubles the rate.';

export function buildTirLoadBalancerCommand(runtime: CliRuntime): Command {
  const service = new TirLoadBalancerService(runtime);
  const command = new Command(PRODUCT).description(
    `Manage TIR web (HTTP/HTTPS) load balancers: backend groups, routing rules, custom domains, certificates, logs, metrics, security groups and alerts. ${BILLING_NOTE}`
  );
  const write: Write = (result, commandInstance) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirLoadBalancerResult(result, json));
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir load-balancer command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description('List the load balancers in the project and location.')
      .option('--name <text>', 'Only load balancers whose name contains this.')
      .option(
        '--status <status>',
        'Only these statuses, such as initializing, running, stopped or failed. Comma-separated or repeated.',
        collect
      )
      .addOption(
        new Option('--sort <field>', 'Sort the list.').choices([
          'name',
          'status',
          'created-at'
        ])
      )
      .addOption(
        new Option('--order <order>', 'Sort order (default asc).').choices([
          'asc',
          'desc'
        ])
      )
  ).action(
    async (options: TirLoadBalancerListOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get')
      .description(
        'Show a load balancer: status, address, plan, capacity, protocols, timeouts, backend groups and rules.'
      )
      .argument(ID)
  ).action(
    async (
      id: string,
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      addForce(
        command
          .command('create')
          .description(
            `Create a web (HTTP/HTTPS) load balancer on a plan. ${BILLING_NOTE} A committed plan charges its whole term once, when it first serves, and asks first. Add backend groups and rules after.`
          )
          .requiredOption(
            '--name <name>',
            'Lowercase letters, digits and hyphens, starting with a letter; up to 50.'
          )
          .requiredOption(
            '--plan-id <id>',
            `Hourly plan id from \`${formatTirCommand(`${PRODUCT} plan list`)}\`, for either billing type.`
          )
          .addOption(
            new Option('--billing-type <type>', 'How the plan is billed.')
              .choices(['hourly', 'committed'])
              .default('hourly')
          )
          .option(
            '--committed-plan-id <id>',
            `Committed plan id of the same plan from \`${formatTirCommand(`${PRODUCT} plan list --json`)}\`.`
          )
          .addOption(
            new Option(
              '--post-commit-behavior <behavior>',
              'What happens at the end of the committed term (default: auto-renew). delete: the load balancer is deleted at the end of the term.'
            ).choices(['auto-renew', 'hourly', 'delete'])
          )
          .option('--ha', 'Run 2 instances (the default); each is billed.')
          .option('--no-ha', 'Run 1 instance.')
          .addOption(
            new Option(
              '--protocol <protocol>',
              'A protocol clients connect with (default https). Repeat for both.'
            )
              .choices(['http', 'https'])
              .argParser(collect)
          )
          .option(
            '--redirect-http',
            'With both protocols: redirect HTTP to HTTPS (the default).'
          )
          .option('--no-redirect-http', 'With both protocols: serve HTTP too.')
          .option(
            '--security-group-id <id>',
            'Attach this security group; it closes the open access a new load balancer starts with.'
          )
          .option(
            '--connection-timeout <seconds>',
            'Seconds to connect to a backend.',
            '60'
          )
          .option(
            '--client-timeout <seconds>',
            'Seconds a client connection may idle.',
            '60'
          )
          .option(
            '--server-timeout <seconds>',
            'Seconds a backend may take to answer.',
            '60'
          )
          .option(
            '--keep-alive-timeout <seconds>',
            'Seconds an HTTP keep-alive connection stays open.',
            '60'
          )
          .addHelpText(
            'after',
            example('create --name web --plan-id <plan-id> --wait')
          ),
        'Skip the committed-charge question.'
      ),
      LOAD_BALANCER_CREATE_WAIT_TIMEOUT,
      'Wait until the load balancer is running.'
    )
  ).action(
    async (options: TirLoadBalancerCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update')
      .description(
        'Rename a load balancer. Never asks; nothing about billing changes.'
      )
      .argument(ID)
      .option('--name <name>', 'New name.')
  ).action(
    async (
      id: string,
      options: TirLoadBalancerUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addForce(
      command
        .command('upgrade')
        .description(
          'Change the plan or HA of a running hourly load balancer. It is billed at the new rate from now. Always asks first; an HA change also moves traffic.'
        )
        .argument(ID)
        .option(
          '--plan-id <id>',
          `Hourly plan id from \`${formatTirCommand(`${PRODUCT} plan list`)}\`.`
        )
        .option('--ha', 'Run 2 instances.')
        .option('--no-ha', 'Run 1 instance.')
        .addHelpText(
          'after',
          example('upgrade <load-balancer-id> --plan-id <plan-id>')
        )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerUpgradeOptions,
      commandInstance: Command
    ) => {
      write(await service.upgrade(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      addForce(
        command
          .command('delete')
          .description(
            'Delete a load balancer with its listeners, backend groups and rules. Always asks. It keeps billing until deletion finishes.'
          )
          .argument(ID)
      ),
      LOAD_BALANCER_DELETE_WAIT_TIMEOUT,
      'Wait until the load balancer is gone.'
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(id, options), commandInstance);
    }
  );

  const domains = new TirLoadBalancerDomainService(runtime);
  command.addCommand(buildPlanCommand(service, write));
  command.addCommand(
    buildGroupCommand(new TirLoadBalancerGroupService(runtime), write)
  );
  command.addCommand(
    buildRuleCommand(new TirLoadBalancerRuleService(runtime), write)
  );
  command.addCommand(buildDomainCommand(domains, write));
  command.addCommand(buildCertificateCommand(domains, write));
  command.addCommand(buildMetricCommand(service, write));
  command.addCommand(buildLogCommand(service, write));
  command.addCommand(
    buildSecurityGroupCommand(
      new TirLoadBalancerSecurityGroupService(runtime),
      write
    )
  );
  command.addCommand(
    buildAlertCommand(new TirLoadBalancerAlertService(runtime), write)
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildPlanCommand(
  service: TirLoadBalancerService,
  write: Write
): Command {
  const plan = group('plan', 'Web load balancer plans for this location.');
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List the plans with their capacity and hourly and committed prices per instance; the plan id is what --plan-id takes.'
      )
  ).action(
    async (
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.planList(options), commandInstance);
    }
  );
  return plan;
}

function addInterval(command: Command): Command {
  return command.addOption(
    new Option('--interval <window>', 'The window to read.')
      .choices(METRIC_INTERVALS)
      .default('1h')
  );
}

function buildMetricCommand(
  service: TirLoadBalancerService,
  write: Write
): Command {
  const metric = group('metric', 'Load balancer traffic, speed and health.');
  addTirContextOptions(
    addInterval(
      metric
        .command('list')
        .description('Show the current value of every metric.')
        .argument(ID)
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metricList(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addInterval(
      metric
        .command('get')
        .description('Show one metric over time; --json has the series.')
        .argument(ID)
        .addOption(
          new Option('--metric <key>', 'The metric to read.')
            .choices(METRIC_KEYS)
            .makeOptionMandatory()
        )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metricGet(id, options), commandInstance);
    }
  );
  return metric;
}

function buildLogCommand(
  service: TirLoadBalancerService,
  write: Write
): Command {
  const log = group('log', "The load balancer's own output.");
  addTirContextOptions(
    log
      .command('list')
      .description('Show a snapshot of the latest lines (not a live tail).')
      .argument(ID)
      .option('--lines <n>', 'The last n lines (default 1000).')
      .option('--seconds <n>', 'The lines from the last n seconds, instead.')
      .option('--filter <text>', 'Only lines that contain this, any case.')
  ).action(
    async (
      id: string,
      options: TirLoadBalancerLogOptions,
      commandInstance: Command
    ) => {
      write(await service.logList(id, options), commandInstance);
    }
  );
  return log;
}
