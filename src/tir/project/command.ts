import { Command } from 'commander';

import {
  addProfileOption,
  addTirContextOptions
} from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { renderPlatformSetupResult } from '../../config/index.js';
import {
  renderTirProjectMemberResult,
  renderTirProjectResult
} from './formatter.js';
import { TirProjectService } from './service.js';
import { formatTirCommand } from '../api.js';
import { configureTir } from './configure.js';
import type { TirProjectContextOptions } from './types.js';

interface TirConfigureOptions {
  accountId?: string;
  profile?: string;
  location?: string;
  projectId?: string;
}

interface GlobalOptions {
  json?: boolean;
}

export function buildTirProjectCommand(runtime: CliRuntime): Command {
  const service = createService(runtime);
  const command = new Command('project').description(
    'List the projects in a TIR account, and the members of a project.'
  );

  command.helpCommand('help [command]', 'Show help for a tir project command');

  addProfileOption(
    command
      .command('list')
      .description(
        'List the projects in a TIR account: the one passed with --account-id, set in E2E_TIR_ACCOUNT_ID, or saved by tir configure.'
      )
  )
    .option(
      '--account-id <accountId>',
      'TIR account id (from tir account list).'
    )
    .action(
      async (options: TirProjectContextOptions, commandInstance: Command) => {
        const result = await service.list(options);
        runtime.stdout.write(
          renderTirProjectResult(
            result,
            commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
          )
        );
      }
    );

  command.addCommand(buildTirProjectMemberCommand(runtime, service));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildTirProjectMemberCommand(
  runtime: CliRuntime,
  service: TirProjectService
): Command {
  const command = new Command('member').description(
    'See who has access to a TIR project.'
  );

  command.helpCommand(
    'help [command]',
    'Show help for a tir project member command'
  );

  addTirContextOptions(
    command
      .command('list')
      .description(
        'List the members of a TIR project, with their name, email and project role. Your own access is the row with your email.'
      )
  ).action(
    async (options: TirProjectContextOptions, commandInstance: Command) => {
      const result = await service.listMembers(options);
      runtime.stdout.write(
        renderTirProjectMemberResult(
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

export function buildTirConfigureCommand(runtime: CliRuntime): Command {
  return addProfileOption(
    new Command('configure').description(
      'Choose the TIR account, project and location and save them in the profile. Every later tir command uses them unless a flag or E2E_TIR_* variable says otherwise. Asks in a terminal; give the flags in scripts.'
    )
  )
    .option(
      '--account-id <accountId>',
      'TIR account id (from tir account list).'
    )
    .option(
      '--project-id <projectId>',
      'TIR project id (from tir project list).'
    )
    .option('--location <location>', 'Delhi or Chennai.')
    .addHelpText(
      'after',
      `\nExample:\n  ${formatTirCommand('configure --account-id 12 --project-id 34 --location Delhi')}\n`
    )
    .action(async (options: TirConfigureOptions, commandInstance: Command) => {
      const json =
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
      const result = await configureTir(runtime, {
        profile: options.profile,
        canPrompt: runtime.isInteractive && !json,
        flagPrefix: '',
        platform: 'tir',
        values: {
          account: options.accountId,
          location: options.location,
          project: options.projectId
        }
      });
      runtime.stdout.write(renderPlatformSetupResult(result, json));
    });
}

function createService(runtime: CliRuntime): TirProjectService {
  return new TirProjectService({
    createTirProjectClient: (credentials) =>
      runtime.createTirProjectClient(credentials),
    store: runtime.store
  });
}
