import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirLoadBalancerResult } from './formatter.js';
import { METRIC_INTERVALS, METRIC_KEYS } from './observe.js';
import {
  LOAD_BALANCER_CREATE_WAIT_TIMEOUT,
  LOAD_BALANCER_DELETE_WAIT_TIMEOUT,
  LOAD_BALANCER_DOMAIN_WAIT_TIMEOUT,
  TirLoadBalancerService
} from './service.js';
import {
  ALGORITHMS,
  GROUP_PROTOCOLS,
  HEALTH_PROTOCOLS,
  PATH_TYPES
} from './settings.js';
import type {
  TirLoadBalancerAlertOptions,
  TirLoadBalancerCertificateCreateOptions,
  TirLoadBalancerCommandResult,
  TirLoadBalancerContextOptions,
  TirLoadBalancerCreateOptions,
  TirLoadBalancerDeleteOptions,
  TirLoadBalancerDomainAttachOptions,
  TirLoadBalancerDomainGetOptions,
  TirLoadBalancerForceOptions,
  TirLoadBalancerGroupOptions,
  TirLoadBalancerListOptions,
  TirLoadBalancerLogOptions,
  TirLoadBalancerMetricOptions,
  TirLoadBalancerRuleOptions,
  TirLoadBalancerSecurityGroupOptions,
  TirLoadBalancerUpdateOptions,
  TirLoadBalancerUpgradeOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

type Write = (result: TirLoadBalancerCommandResult, command: Command) => void;

const PRODUCT = 'load-balancer';
const ID = '<loadBalancerId>';
const BILLING_NOTE =
  'It is billed by the hour from when it first runs until it is deleted; HA (2 copies) doubles the rate.';

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function example(...lines: string[]): string {
  const text = `\nExample:\n${lines.map((line) => `  ${formatTirCommand(`${PRODUCT} ${line}`)}`).join('\n')}\n`;
  return lines.some((line) => line.includes('<plan-id>'))
    ? `${text}Find <plan-id> with ${formatTirCommand(`${PRODUCT} plan list`)}.\n`
    : text;
}

function addWait(command: Command, timeout: string, help: string): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      timeout
    );
}

function addForce(command: Command, help = 'Skip the confirmation.'): Command {
  return command.option('--force', help);
}

function addGroupOptions(command: Command, create: boolean): Command {
  const current = create ? '' : ' Left out: the current value.';
  return command
    .option(
      '--name <name>',
      create ? 'Name, unique on this load balancer.' : 'New name.'
    )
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
    .option(
      '--no-health-check',
      `Turn the health check off; every backend takes traffic.${create ? '' : ' Any health check flag turns it on again.'}`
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

function addRuleOptions(command: Command, create: boolean): Command {
  return command
    .option(
      '--name <name>',
      create ? 'Name, unique on this load balancer.' : 'New name.'
    )
    .option(
      '--forward <group-id[:weight]>',
      `A backend group to send matching requests to. Repeat for a weighted split such as 7002:90 and 7003:10; give every --forward a weight or none (an even split).${create ? '' : ' Replaces the destinations.'}`,
      collect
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
      .argument(ID, 'Load balancer id from list.')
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
            `The plan's hourly price id from ${formatTirCommand(`${PRODUCT} plan list`)}, for either billing type.`
          )
          .addOption(
            new Option('--billing-type <type>', 'How the plan is billed.')
              .choices(['hourly', 'committed'])
              .default('hourly')
          )
          .option(
            '--committed-plan-id <id>',
            'With --billing-type committed: a committed price id of the same plan.'
          )
          .addOption(
            new Option(
              '--post-commit-behavior <behavior>',
              'With --billing-type committed: what happens when the term ends (default auto-renew).'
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
      .argument(ID, 'Load balancer id from list.')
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
          'Change the plan or HA of a running hourly load balancer. It is billed at the new rate from now; an HA change moves traffic and asks first.'
        )
        .argument(ID, 'Load balancer id from list.')
        .option(
          '--plan-id <id>',
          `An hourly price id from ${formatTirCommand(`${PRODUCT} plan list`)}.`
        )
        .option('--ha', 'Run 2 instances.')
        .option('--no-ha', 'Run 1 instance.')
        .addHelpText(
          'after',
          example('upgrade <load-balancer-id> --plan-id <plan-id>')
        ),
      'Skip the HA question.'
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
          .argument(ID, 'Load balancer id from list.')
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

  command.addCommand(buildPlanCommand(service, write));
  command.addCommand(buildGroupCommand(service, write));
  command.addCommand(buildRuleCommand(service, write));
  command.addCommand(buildDomainCommand(service, write));
  command.addCommand(buildCertificateCommand(service, write));
  command.addCommand(buildMetricCommand(service, write));
  command.addCommand(buildLogCommand(service, write));
  command.addCommand(buildSecurityGroupCommand(service, write));
  command.addCommand(buildAlertCommand(service, write));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function group(name: string, description: string): Command {
  const command = new Command(name).description(description);
  command.helpCommand(
    'help [command]',
    `Show help for a tir load-balancer ${name} command`
  );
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

function buildGroupCommand(
  service: TirLoadBalancerService,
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
      .argument(ID, 'Load balancer id from list.')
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
      .argument(ID, 'Load balancer id from list.')
      .argument('<backendGroupId>', 'Backend group id from backend-group list.')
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
        .argument(ID, 'Load balancer id from list.'),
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
        .argument(ID, 'Load balancer id from list.')
        .argument(
          '<backendGroupId>',
          'Backend group id from backend-group list.'
        ),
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
        .argument(ID, 'Load balancer id from list.')
        .argument(
          '<backendGroupId>',
          'Backend group id from backend-group list.'
        )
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

function buildRuleCommand(
  service: TirLoadBalancerService,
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
      .argument(ID, 'Load balancer id from list.')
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
      .argument(ID, 'Load balancer id from list.')
      .argument('<ruleId>', 'Rule id from rule list.')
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
        .argument(ID, 'Load balancer id from list.'),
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
        .argument(ID, 'Load balancer id from list.')
        .argument('<ruleId>', 'Rule id from rule list.'),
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
        .argument(ID, 'Load balancer id from list.')
        .argument('<ruleId>', 'Rule id from rule list.')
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

function buildDomainCommand(
  service: TirLoadBalancerService,
  write: Write
): Command {
  const domain = group(
    'domain',
    'Your own domain on a load balancer, beside its E2E address. Free of charge.'
  );
  addTirContextOptions(
    addWait(
      domain
        .command('get')
        .description(
          'Show the custom domain and its status. Each check is what requests a free certificate once your CNAME points here.'
        )
        .argument(ID, 'Load balancer id from list.'),
      LOAD_BALANCER_DOMAIN_WAIT_TIMEOUT,
      'Keep checking until the domain is active or failed.'
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerDomainGetOptions,
      commandInstance: Command
    ) => {
      write(await service.domainGet(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      domain
        .command('attach')
        .description(
          'Attach or replace the custom domain. A free certificate (Chennai only) turns HTTP on and asks first; elsewhere upload one with certificate create.'
        )
        .argument(ID, 'Load balancer id from list.')
        .requiredOption(
          '--domain <name>',
          'Your domain, such as api.example.com.'
        )
        .addOption(
          new Option(
            '--cert-mode <mode>',
            'acme: a free certificate (default in Chennai); upload: one you uploaded (default elsewhere).'
          ).choices(['acme', 'upload'])
        )
        .option(
          '--certificate-id <id>',
          `With --cert-mode upload: a certificate from ${formatTirCommand(`${PRODUCT} certificate list`)}.`
        )
        .addHelpText(
          'after',
          example(
            'domain attach 9001 --domain api.example.com --cert-mode upload --certificate-id 41'
          )
        )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerDomainAttachOptions,
      commandInstance: Command
    ) => {
      write(await service.domainAttach(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      domain
        .command('delete')
        .description(
          'Remove the custom domain; the E2E address keeps working. Always asks.'
        )
        .argument(ID, 'Load balancer id from list.')
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerForceOptions,
      commandInstance: Command
    ) => {
      write(await service.domainDelete(id, options), commandInstance);
    }
  );
  return domain;
}

function buildCertificateCommand(
  service: TirLoadBalancerService,
  write: Write
): Command {
  const certificate = group(
    'certificate',
    'TLS certificates you upload for custom domains, shared by the whole project. Free of charge.'
  );
  addTirContextOptions(
    certificate
      .command('list')
      .description(
        'List the project certificates with their domains, expiry and the load balancers using them.'
      )
  ).action(
    async (
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.certificateList(options), commandInstance);
    }
  );
  addTirContextOptions(
    certificate
      .command('create')
      .description(
        'Upload a PEM certificate chain and its unencrypted private key. The key is never shown again.'
      )
      .requiredOption('--name <name>', 'Name, unique in the project.')
      .requiredOption(
        '--cert-file <path>',
        'The PEM chain, leaf first, or - for stdin.'
      )
      .option(
        '--private-key-file <path>',
        'The PEM private key, or - for stdin. Left out in a terminal, it is asked for without echo.'
      )
      .addHelpText(
        'after',
        example(
          'certificate create --name star-example --cert-file ./chain.pem --private-key-file ./key.pem'
        )
      )
  ).action(
    async (
      options: TirLoadBalancerCertificateCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.certificateCreate(options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      certificate
        .command('delete')
        .description('Delete a certificate no load balancer uses. Always asks.')
        .argument('<certificateId>', 'Certificate id from certificate list.')
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerForceOptions,
      commandInstance: Command
    ) => {
      write(await service.certificateDelete(id, options), commandInstance);
    }
  );
  return certificate;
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
        .argument(ID, 'Load balancer id from list.')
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
        .argument(ID, 'Load balancer id from list.')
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
      .argument(ID, 'Load balancer id from list.')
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

function buildSecurityGroupCommand(
  service: TirLoadBalancerService,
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
      .argument(ID, 'Load balancer id from list.')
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
      .argument(ID, 'Load balancer id from list.')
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
        .argument(ID, 'Load balancer id from list.')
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

function buildAlertCommand(
  service: TirLoadBalancerService,
  write: Write
): Command {
  const alert = group(
    'alert',
    `Alerts on a load balancer. Create the alert with ${formatTirCommand('alert create --resource-type load-balancer')}.`
  );
  addTirContextOptions(
    alert
      .command('list')
      .description(
        'List the alerts attached to a load balancer. A new one already carries a few default alerts.'
      )
      .argument(ID, 'Load balancer id from list.')
  ).action(
    async (
      id: string,
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.alertList(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('attach')
      .description('Attach alerts to a running load balancer.')
      .argument(ID, 'Load balancer id from list.')
      .requiredOption(
        '--alert-id <id>',
        `An alert from ${formatTirCommand('alert list --resource-type load-balancer')}. Comma-separated or repeated.`,
        collect
      )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerAlertOptions,
      commandInstance: Command
    ) => {
      write(await service.alertAttach(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      alert
        .command('detach')
        .description(
          'Detach alerts; the alerts themselves are kept. Always asks.'
        )
        .argument(ID, 'Load balancer id from list.')
        .requiredOption(
          '--alert-id <id>',
          'An attached alert. Comma-separated or repeated.',
          collect
        )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerAlertOptions,
      commandInstance: Command
    ) => {
      write(await service.alertDetach(id, options), commandInstance);
    }
  );
  return alert;
}
