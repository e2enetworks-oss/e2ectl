import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { renderTirFirewallResult } from './formatter.js';
import { TirFirewallService } from './service.js';
import type { TirFirewallContextOptions } from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirFirewallCommand(runtime: CliRuntime): Command {
  const service = new TirFirewallService({
    createTirFirewallClient: (credentials) =>
      runtime.createTirFirewallClient(credentials),
    store: runtime.store
  });
  const command = new Command('firewall').description(
    'Manage tir firewall resources.'
  );

  command.helpCommand('help [command]', 'Show help for a firewall command');

  addTirContextOptions(
    command.command('list').description('List firewall items.')
  ).action(
    async (options: TirFirewallContextOptions, commandInstance: Command) => {
      const result = await service.list(options);
      runtime.stdout.write(
        renderTirFirewallResult(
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
