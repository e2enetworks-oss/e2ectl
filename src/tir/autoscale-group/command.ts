import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { renderTirAutoscaleGroupResult } from './formatter.js';
import { TirAutoscaleGroupService } from './service.js';
import type { TirAutoscaleGroupContextOptions } from './types.js';

interface GlobalOptions {
  json?: boolean;
}

export function buildTirAutoscaleGroupCommand(runtime: CliRuntime): Command {
  const service = new TirAutoscaleGroupService({
    createTirAutoscaleGroupClient: (credentials) =>
      runtime.createTirAutoscaleGroupClient(credentials),
    store: runtime.store
  });
  const command = new Command('autoscale-group').description(
    'Manage tir autoscale-group resources.'
  );

  command.helpCommand(
    'help [command]',
    'Show help for a autoscale-group command'
  );

  addTirContextOptions(
    command.command('list').description('List autoscale-group items.')
  ).action(
    async (
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      const result = await service.list(options);
      runtime.stdout.write(
        renderTirAutoscaleGroupResult(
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
