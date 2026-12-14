import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { readTextInput } from '../../core/text-input.js';
import { renderTirSecurityGroupResult } from './formatter.js';
import { TirSecurityGroupService } from './service.js';
import type {
  TirSecurityGroupCommandResult,
  TirSecurityGroupContextOptions,
  TirSecurityGroupCreateOptions,
  TirSecurityGroupDeleteOptions,
  TirSecurityGroupUpdateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

const RULES_FILE_HELP =
  'JSON array of rules, or - to read it from stdin. Each rule: rule_type (inbound|outbound), protocol_type (SSH|CustomTCP|CustomUDP|AllTraffic, not AllTraffic inbound), ports (22, 80, 443 or 1024-65535; at least one for CustomTCP and CustomUDP), network_type (any|manual), cidr_ip (for manual), description. At least one inbound and one outbound rule.';

export function buildTirSecurityGroupCommand(runtime: CliRuntime): Command {
  const service = new TirSecurityGroupService({
    confirm: (message) => runtime.confirm(message),
    prompt: (message) => runtime.prompt(message),
    createTirSecurityGroupClient: (credentials) =>
      runtime.createTirSecurityGroupClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    readText: readTextInput,
    store: runtime.store
  });
  const command = new Command('security-group').description(
    'Manage the security groups (firewall rules) of a TIR project and location.'
  );
  const write = (
    result: TirSecurityGroupCommandResult,
    commandInstance: Command
  ) => {
    runtime.stdout.write(
      renderTirSecurityGroupResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir security-group command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description(
        'List security groups. The default one allows SSH and is used when you give SSH keys without a group.'
      )
  ).action(
    async (
      options: TirSecurityGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <securityGroupId>')
      .description('Show one security group with its rules and attachments.')
  ).action(
    async (
      securityGroupId: string,
      options: TirSecurityGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(securityGroupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('create')
      .description('Create a security group from a JSON rules file.')
      .requiredOption(
        '--name <name>',
        'Name: letters, digits, - and _, up to 255.'
      )
      .option('--description <text>', 'Description, up to 500 characters.')
      .requiredOption(
        '--rules-file <path>',
        `${RULES_FILE_HELP} The platform allows single hosts only; a rule for a whole subnet is not possible yet. Use one rule per address, or network_type: any.`
      )
  ).action(
    async (
      options: TirSecurityGroupCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update <securityGroupId>')
      .description(
        'Rename a security group, change its description, or replace all its rules. Attached resources pick up new rules in the background.'
      )
      .option('--name <name>', 'New name.')
      .option('--description <text>', 'New description; "" clears it.')
      .option(
        '--rules-file <path>',
        `Replaces every rule. ${RULES_FILE_HELP} The platform allows single hosts only; a rule for a whole subnet is not possible yet. Use one rule per address, or network_type: any.`
      )
  ).action(
    async (
      securityGroupId: string,
      options: TirSecurityGroupUpdateOptions,
      commandInstance: Command
    ) => {
      const result = await service.update(securityGroupId, options);
      // --json carries warnings in the document; people read them here.
      if (!(commandInstance.optsWithGlobals<GlobalOptions>().json ?? false)) {
        for (const warning of result.warnings ?? []) {
          runtime.stderr.write(`${warning}\n`);
        }
      }
      write(result, commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <securityGroupId>')
      .description(
        'Delete a security group. The default SSH group cannot be deleted.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      securityGroupId: string,
      options: TirSecurityGroupDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(securityGroupId, options), commandInstance);
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
