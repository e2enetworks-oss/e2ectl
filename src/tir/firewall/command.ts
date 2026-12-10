import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirFirewallResult } from './formatter.js';
import {
  FIREWALL_CREATE_WAIT_TIMEOUT,
  FIREWALL_DELETE_WAIT_TIMEOUT,
  FIREWALL_POWER_WAIT_TIMEOUT,
  FIREWALL_REBUILD_WAIT_TIMEOUT,
  TirFirewallService
} from './service.js';
import type {
  TirFirewallCommandResult,
  TirFirewallContextOptions,
  TirFirewallCreateOptions,
  TirFirewallForceOptions,
  TirFirewallPortOptions,
  TirFirewallStateOptions,
  TirFirewallUpdateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

type Write = (result: TirFirewallCommandResult, command: Command) => void;

const ID = '<firewallId>';
const ID_HELP = 'Firewall id from list.';
const BILLING_NOTE =
  'A firewall is billed by the hour while it runs: from when it first runs until you stop or delete it. Its reserved IP is billed on its own.';

function collectSources(
  value: string,
  previous: string[] | false | undefined
): string[] {
  return Array.isArray(previous) ? [...previous, value] : [value];
}

function example(...lines: string[]): string {
  return `\nExample:\n${lines.map((line) => `  ${formatTirCommand(`firewall ${line}`)}`).join('\n')}\n`;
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

function addAdminSource(command: Command, help: string): Command {
  return command
    .option('--admin-source <ip-or-cidr>', help, collectSources)
    .option(
      '--no-admin-source',
      'No allowed sources: nobody can open the FortiGate UI until you add one.'
    );
}

export function buildTirFirewallCommand(runtime: CliRuntime): Command {
  const service = new TirFirewallService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirFirewallClient: (credentials) =>
      runtime.createTirFirewallClient(credentials),
    createTirPlanClient: (credentials) =>
      runtime.createTirPlanClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    store: runtime.store
  });
  const command = new Command('firewall').description(
    `Manage TIR firewalls: a managed FortiGate for one VPC, offered in Delhi and Chennai. Every VM in the VPC reaches the internet through it; policies, NAT and VPN are set in the FortiGate UI. ${BILLING_NOTE}`
  );
  const write: Write = (result, commandInstance) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirFirewallResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir firewall command');

  const plan = new Command('plan').description(
    'Firewall plans for this location.'
  );
  plan.helpCommand(
    'help [command]',
    'Show help for a tir firewall plan command'
  );
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List the plans with their size, the protection their licence includes and the hourly price; the plan id is what --plan-id takes.'
      )
  ).action(
    async (options: TirFirewallContextOptions, commandInstance: Command) => {
      write(await service.planList(options), commandInstance);
    }
  );
  command.addCommand(plan);

  addTirContextOptions(
    command
      .command('list')
      .description('List the firewalls in this project and location.')
  ).action(
    async (options: TirFirewallContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get')
      .description(
        'Show a firewall: status, plan, public and egress IPs, the FortiGate UI address and who may open it, and the published ports. Never the password.'
      )
      .argument(ID, ID_HELP)
  ).action(
    async (
      id: string,
      options: TirFirewallContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      addAdminSource(
        command
          .command('create')
          .description(
            `Create a firewall for an active VPC that has no firewall yet. It protects every active subnet of the VPC and answers on an available reserved IP. ${BILLING_NOTE}`
          )
          .requiredOption(
            '--name <name>',
            'Name: 1-32 lowercase letters, digits and dashes, starting and ending with a letter or digit.'
          )
          .requiredOption(
            '--vpc-id <id>',
            `The VPC to protect, from ${formatTirCommand('vpc list')}.`
          )
          .requiredOption(
            '--plan-id <id>',
            `The plan id from ${formatTirCommand('firewall plan list')}.`
          )
          .requiredOption(
            '--reserved-ip-id <id>',
            `An available reserved IP from ${formatTirCommand('reserved-ip list')}: the public IP of the firewall and its FortiGate UI.`
          ),
        'An IPv4 address or CIDR that may open the FortiGate UI. Repeat for more, up to 10. Left out: anyone (0.0.0.0/0), with a warning.'
      ),
      FIREWALL_CREATE_WAIT_TIMEOUT,
      'Wait until the firewall is running.'
    ).addHelpText(
      'after',
      example(
        'create --name edge --vpc-id <vpc-id> --plan-id <plan-id> --reserved-ip-id <reserved-ip-id> --admin-source 203.0.113.4 --wait'
      )
    )
  ).action(
    async (options: TirFirewallCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    addAdminSource(
      command
        .command('update')
        .description(
          'Replace who may open the FortiGate UI. Closing it to everyone (--no-admin-source) asks first.'
        )
        .argument(ID, ID_HELP)
        .option('--force', 'Skip the confirmation.'),
      'An IPv4 address or CIDR that may open the FortiGate UI. Repeat for more, up to 10; the list replaces the current one. 0.0.0.0/0 allows anyone.'
    ).addHelpText(
      'after',
      example(
        'update <firewall-id> --admin-source 203.0.113.4 --admin-source 198.51.100.0/24'
      )
    )
  ).action(
    async (
      id: string,
      options: TirFirewallUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('start')
        .description(
          'Start a stopped firewall with its FortiGate configuration as you left it. Billing by the hour starts again.'
        )
        .argument(ID, ID_HELP),
      FIREWALL_POWER_WAIT_TIMEOUT,
      'Wait until the firewall is running.'
    )
  ).action(
    async (
      id: string,
      options: TirFirewallStateOptions,
      commandInstance: Command
    ) => {
      write(await service.start(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('stop')
        .description(
          "Stop a running firewall. Everything that passes through it (the VPC's internet access, port forwards, VPN) stops until you start it; the configuration is kept and billing stops. Asks first."
        )
        .argument(ID, ID_HELP)
        .option('--force', 'Skip the confirmation.'),
      FIREWALL_POWER_WAIT_TIMEOUT,
      'Wait until the firewall is stopped.'
    )
  ).action(
    async (
      id: string,
      options: TirFirewallStateOptions,
      commandInstance: Command
    ) => {
      write(await service.stop(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('rebuild')
        .description(
          'Reset a running or failed firewall to factory settings: its FortiGate configuration is erased and a new one-time admin password is made. Traffic stops for a few minutes. Asks first.'
        )
        .argument(ID, ID_HELP)
        .option('--force', 'Skip the confirmation.'),
      FIREWALL_REBUILD_WAIT_TIMEOUT,
      'Wait until the firewall is running again.'
    )
  ).action(
    async (
      id: string,
      options: TirFirewallStateOptions,
      commandInstance: Command
    ) => {
      write(await service.rebuild(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('delete')
        .description(
          'Delete a firewall and its FortiGate configuration; VMs in the VPC reach the internet directly again. It is billed until the delete finishes; the reserved IP is kept. Always asks.'
        )
        .argument(ID, ID_HELP)
        .option(
          '--force',
          'Skip typing the firewall name to confirm. Needed with --json or without a terminal.'
        ),
      FIREWALL_DELETE_WAIT_TIMEOUT,
      'Wait until the firewall is gone.'
    )
  ).action(
    async (
      id: string,
      options: TirFirewallStateOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(id, options), commandInstance);
    }
  );

  command.addCommand(buildPortCommand(service, write));
  command.addCommand(buildCredentialCommand(service, write));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function addPortOptions(command: Command): Command {
  return command
    .argument(ID, ID_HELP)
    .requiredOption(
      '--port <port>',
      'Port from 1 to 65535; 10443 and 10022 are the FortiGate admin ports.'
    )
    .addOption(
      new Option('--protocol <protocol>', 'Protocol.')
        .choices(['tcp', 'udp'])
        .default('tcp')
    );
}

function buildPortCommand(service: TirFirewallService, write: Write): Command {
  const port = new Command('port').description(
    'Ports the public IP opens and forwards to the FortiGate (up to 64). Add every port your VIPs or VPN use; get lists them.'
  );
  port.helpCommand(
    'help [command]',
    'Show help for a tir firewall port command'
  );

  addTirContextOptions(
    addPortOptions(
      port.command('add').description('Publish one port on the public IP.')
    ).addHelpText('after', example('port add <firewall-id> --port 443'))
  ).action(
    async (
      id: string,
      options: TirFirewallPortOptions,
      commandInstance: Command
    ) => {
      write(await service.portAdd(id, options), commandInstance);
    }
  );

  addTirContextOptions(
    addPortOptions(
      port
        .command('remove')
        .description(
          'Close one port on the public IP; traffic your FortiGate forwards on it stops. Asks first.'
        )
    ).option('--force', 'Skip the confirmation.')
  ).action(
    async (
      id: string,
      options: TirFirewallPortOptions,
      commandInstance: Command
    ) => {
      write(await service.portRemove(id, options), commandInstance);
    }
  );

  return port;
}

function buildCredentialCommand(
  service: TirFirewallService,
  write: Write
): Command {
  const credential = new Command('credential').description(
    'The FortiGate admin password.'
  );
  credential.helpCommand(
    'help [command]',
    'Show help for a tir firewall credential command'
  );

  addTirContextOptions(
    credential
      .command('get')
      .description(
        'Show the FortiGate UI address, username and admin password of a running firewall, once: TIR deletes its copy as it answers, so save it. After a rebuild a new password can be shown once. Always asks.'
      )
      .argument(ID, ID_HELP)
      .option('--force', 'Skip the confirmation.')
  ).action(
    async (
      id: string,
      options: TirFirewallForceOptions,
      commandInstance: Command
    ) => {
      write(await service.credentialGet(id, options), commandInstance);
    }
  );

  return credential;
}
