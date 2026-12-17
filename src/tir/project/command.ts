import { Command, Option } from 'commander';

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
import {
  TIR_PROJECT_ROLES,
  type TirProjectCommandResult,
  type TirProjectContextOptions,
  type TirProjectCreateOptions,
  type TirProjectDeleteOptions,
  type TirProjectMemberAddOptions,
  type TirProjectMemberCommandResult,
  type TirProjectMemberRemoveOptions,
  type TirProjectMemberUpdateOptions,
  type TirProjectUpdateOptions
} from './types.js';

interface TirConfigureOptions {
  accountId?: string;
  profile?: string;
  location?: string;
  projectId?: string;
}

interface GlobalOptions {
  json?: boolean;
}

const ACCOUNT_ID_HELP = 'TIR account id (from tir account list).';
const ROLE_CHOICES = Object.keys(TIR_PROJECT_ROLES);
const ROLE_LIMIT_HELP =
  'You can give only a role below your own project role; the API refuses the rest.';
const POLICY_HELP =
  'Project policy by name, as shown under Project Settings > Policies in the console. Repeat for more. Needed for --role member; leads and managers get their access from the role.';

function isJson(commandInstance: Command): boolean {
  return commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
}

function collectValues(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function buildTirProjectCommand(runtime: CliRuntime): Command {
  const service = createService(runtime);
  const command = new Command('project').description(
    'Create, change and delete the projects in a TIR account, and manage who is in them.'
  );
  const write = (result: TirProjectCommandResult, commandInstance: Command) => {
    const json = isJson(commandInstance);
    // --json carries warnings in the document; people read them here.
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirProjectResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir project command');

  addProfileOption(
    command
      .command('list')
      .description(
        'List the projects in a TIR account: the one passed with --account-id, set in E2E_TIR_ACCOUNT_ID, or saved by tir configure.'
      )
  )
    .option('--account-id <accountId>', ACCOUNT_ID_HELP)
    .action(
      async (options: TirProjectContextOptions, commandInstance: Command) => {
        write(await service.list(options), commandInstance);
      }
    );

  addProfileOption(
    command
      .command('create')
      .description(
        'Create a project in a TIR account. It works in every location; the account Owner, its Admins and Team Leads are added to it, and so are you.'
      )
      .requiredOption(
        '--name <name>',
        'Project name: up to 50 letters, digits, underscores and hyphens, not used by another project in the account.'
      )
      .option('--description <text>', 'What the project is for (optional).')
      .option('--account-id <accountId>', ACCOUNT_ID_HELP)
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('project create --name research-team --description "Model training"')}\n`
      )
  ).action(
    async (options: TirProjectCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addProfileOption(
    command
      .command('update <projectId>')
      .description(
        "Rename a project or change its description. A flag left out keeps the project's value."
      )
      .option(
        '--name <name>',
        'New name: up to 50 letters, digits, underscores and hyphens.'
      )
      .option('--description <text>', 'New description; pass "" to clear it.')
      .option('--account-id <accountId>', ACCOUNT_ID_HELP)
  ).action(
    async (
      projectId: string,
      options: TirProjectUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(projectId, options), commandInstance);
    }
  );

  addProfileOption(
    command
      .command('delete <projectId>')
      .description(
        'Delete a project and every resource in it, in every location. The API does not refuse while resources exist: containers, VMs, endpoints, datasets, training clusters and the rest are deleted in the background, and members lose access. It cannot be undone.'
      )
      .option(
        '--force',
        'Skip typing the project name to confirm. Needed with --json or without a terminal.'
      )
      .option('--account-id <accountId>', ACCOUNT_ID_HELP)
  ).action(
    async (
      projectId: string,
      options: TirProjectDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(projectId, options), commandInstance);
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
    'See and manage who has access to a TIR project.'
  );
  const write = (
    result: TirProjectMemberCommandResult,
    commandInstance: Command
  ) => {
    runtime.stdout.write(
      renderTirProjectMemberResult(result, isJson(commandInstance))
    );
  };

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
      write(await service.listMembers(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <memberId>')
      .description(
        "Show one member's role and current policies (member id from member list)."
      )
  ).action(
    async (
      memberId: string,
      options: TirProjectContextOptions,
      commandInstance: Command
    ) => {
      write(await service.getMember(memberId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('add')
      .description(
        'Give someone access to the project. A user already in the account is added now; any other email gets an invitation and joins once they accept it.'
      )
      .requiredOption('--email <email>', "The person's email address.")
      .addOption(
        new Option('--role <role>', `Project role. ${ROLE_LIMIT_HELP}`)
          .choices(ROLE_CHOICES)
          .makeOptionMandatory()
      )
      .option('--policy <name>', POLICY_HELP, collectValues)
      .addHelpText(
        'after',
        `\nExamples:\n  ${formatTirCommand('project member add --email asha@example.com --role project-lead')}\n  ${formatTirCommand('project member add --email ravi@example.com --role member --policy <policy-name>')}\n`
      )
  ).action(
    async (options: TirProjectMemberAddOptions, commandInstance: Command) => {
      write(await service.addMember(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('update <memberId>')
      .description(
        "Change a member's project role or policies (member id from member list). A flag left out keeps the current value; --policy replaces the member's policies."
      )
      .addOption(
        new Option(
          '--role <role>',
          `New project role. ${ROLE_LIMIT_HELP}`
        ).choices(ROLE_CHOICES)
      )
      .option('--policy <name>', POLICY_HELP, collectValues)
  ).action(
    async (
      memberId: string,
      options: TirProjectMemberUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.updateMember(memberId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('remove <memberId>')
      .description(
        "Take away a member's access to the project (member id from member list). SSH keys they attached to resources stay until removed."
      )
      .option(
        '--force',
        "Skip typing the member's email to confirm. Needed with --json or without a terminal."
      )
  ).action(
    async (
      memberId: string,
      options: TirProjectMemberRemoveOptions,
      commandInstance: Command
    ) => {
      write(await service.removeMember(memberId, options), commandInstance);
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
    .option('--account-id <accountId>', ACCOUNT_ID_HELP)
    .option(
      '--project-id <projectId>',
      'TIR project id (from tir project list).'
    )
    .option('--location <location>', 'Delhi, Chennai or Chennai3.')
    .addHelpText(
      'after',
      `\nExample:\n  ${formatTirCommand('configure --account-id 12 --project-id 34 --location Delhi')}\n`
    )
    .action(async (options: TirConfigureOptions, commandInstance: Command) => {
      const json = isJson(commandInstance);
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
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    prompt: (message) => runtime.prompt(message),
    store: runtime.store
  });
}
