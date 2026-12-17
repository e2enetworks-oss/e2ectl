import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { loginNoChangeNote, renderLoginResult } from './login-formatter.js';
import {
  LOGIN_DEFAULT_WAIT_TIMEOUT,
  TirTrainingClusterLoginService
} from './login-service.js';
import type { TirLoginCommandResult } from './login-types.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';

const FORCE_HELP = 'Skip the confirmation prompt.';
const GROUP_ID_HELP = 'Login group id (login group list).';
const USER_ID_HELP = 'Login user id (login user list).';

type Service = TirTrainingClusterLoginService;
type Handler<TOptions> = (
  clusterId: string,
  options: TOptions
) => Promise<TirLoginCommandResult>;

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function buildLoginCommand(
  runtime: CliRuntime,
  dependencies: TirTrainingClusterServiceDependencies
): Command {
  const service = new TirTrainingClusterLoginService(dependencies);
  const command = new Command('login').description(
    'Login User Management: let people log in to a running cluster as themselves instead of root. A user gets access through a group. Users and groups are shared by all training clusters in the project and location.'
  );
  // Adds the context flags and runs the handler, for every command here.
  const on = <TOptions>(target: Command, handler: Handler<TOptions>): void => {
    addTirContextOptions(target).action(
      async (clusterId: string, options: TOptions, command: Command) => {
        const result = await handler(clusterId, options);
        const note = loginNoChangeNote(result);
        if (note !== undefined) {
          runtime.stderr.write(`${note}\n`);
        }
        const json = command.optsWithGlobals<{ json?: boolean }>().json;
        runtime.stdout.write(renderLoginResult(result, json ?? false));
      }
    );
  };

  addSwitchCommands(command, service, on);
  command.addCommand(buildUserCommand(service, on));
  command.addCommand(buildSshKeyCommand(service, on));
  command.addCommand(buildGroupCommand(service, on));
  command.addCommand(buildMemberCommand(service, on));
  return command;
}

type On = <TOptions>(target: Command, handler: Handler<TOptions>) => void;

function addSwitchCommands(command: Command, service: Service, on: On): void {
  on(
    command
      .command('get <clusterId>')
      .description(
        'Show whether login users are on, and where home directories are.'
      ),
    (id, options: Parameters<Service['get']>[1]) => service.get(id, options)
  );
  on(
    command
      .command('enable <clusterId>')
      .description(
        "Turn login users on. Asks first: the cluster's login service and controller restart. Home directories go on a mounted SFS or PFS."
      )
      .option(
        '--sfs-id <id>',
        'SFS for the home directories, mounted on the cluster (training-cluster sfs list).'
      )
      .option(
        '--pfs-id <id>',
        'PFS (Delhi only) for the home directories, mounted on the cluster (training-cluster pfs list).'
      )
      .option('--wait', 'Wait until login users can be added.')
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        LOGIN_DEFAULT_WAIT_TIMEOUT
      )
      .option('--force', FORCE_HELP)
      .addHelpText(
        'after',
        `\nExample:\n  ${formatTirCommand('training-cluster login enable 501 --sfs-id <sfs-id> --wait')}\nFind <sfs-id> with ${formatTirCommand('training-cluster sfs list 501')}.\n`
      ),
    (id, options: Parameters<Service['enable']>[1]) =>
      service.enable(id, options)
  );
  on(
    command
      .command('disable <clusterId>')
      .description(
        'Turn login users off on this cluster. Every group loses its access to it; users and groups are kept.'
      )
      .option('--force', FORCE_HELP),
    (id, options: Parameters<Service['disable']>[1]) =>
      service.disable(id, options)
  );
}

function buildUserCommand(service: Service, on: On): Command {
  const user = new Command('user').description(
    'Login users of the project and location.'
  );
  on(
    user
      .command('list <clusterId>')
      .description('List login users and their SSH keys.')
      .option(
        '--group-id <id>',
        'Only the users of this login group (login group list).'
      ),
    (id, options: Parameters<Service['userList']>[1]) =>
      service.userList(id, options)
  );
  on(
    user
      .command('create <clusterId>')
      .description(
        'Create a login user. It can log in once a group it is in has access. Pass its SSH keys now: a user created without one cannot get one later.'
      )
      .requiredOption(
        '--name <name>',
        'Login name, up to 32 characters. It can never be used again, even after a delete.'
      )
      .option(
        '--ssh-key-id <id>',
        'One of your SSH keys (tir ssh-key list). Repeat for more.',
        collect
      )
      .option(
        '--group-id <id>',
        'Login group to join (login group list). Repeat for more.',
        collect
      ),
    (id, options: Parameters<Service['userCreate']>[1]) =>
      service.userCreate(id, options)
  );
  on(
    user
      .command('delete <clusterId>')
      .description(
        'Delete a login user from every training cluster in the project and location. Asks you to type its name.'
      )
      .requiredOption('--user-id <id>', USER_ID_HELP)
      .option('--force', FORCE_HELP),
    (id, options: Parameters<Service['userDelete']>[1]) =>
      service.userDelete(id, options)
  );
  return user;
}

function buildSshKeyCommand(service: Service, on: On): Command {
  const sshKey = new Command('ssh-key').description(
    "A login user's SSH keys. A change can take a few minutes to apply."
  );
  on(
    sshKey
      .command('attach <clusterId>')
      .description('Let your SSH keys log in as a login user.')
      .requiredOption('--user-id <id>', USER_ID_HELP)
      .requiredOption(
        '--ssh-key-id <id>',
        'One of your SSH keys (tir ssh-key list). Repeat for more.',
        collect
      ),
    (id, options: Parameters<Service['sshKeyAttach']>[1]) =>
      service.sshKeyAttach(id, options)
  );
  on(
    sshKey
      .command('detach <clusterId>')
      .description('Stop SSH keys from logging in as a login user.')
      .requiredOption('--user-id <id>', USER_ID_HELP)
      .requiredOption(
        '--ssh-key-id <id>',
        'SSH key id from login user list. Repeat for more.',
        collect
      )
      .option('--force', FORCE_HELP),
    (id, options: Parameters<Service['sshKeyDetach']>[1]) =>
      service.sshKeyDetach(id, options)
  );
  return sshKey;
}

function buildGroupCommand(service: Service, on: On): Command {
  const group = new Command('group').description(
    'Login groups, and which of them can log in to a cluster.'
  );
  on(
    group
      .command('list <clusterId>')
      .description(
        'List login groups, their users, and whether they have access to this cluster.'
      ),
    (id, options: Parameters<Service['groupList']>[1]) =>
      service.groupList(id, options)
  );
  on(
    group
      .command('create <clusterId>')
      .description('Create a login group.')
      .requiredOption('--name <name>', 'Group name, up to 50 characters.')
      .option(
        '--user-id <id>',
        'Login user to put in it (login user list). Repeat for more.',
        collect
      )
      .option('--allow-access', 'Also let the group log in to this cluster.'),
    (id, options: Parameters<Service['groupCreate']>[1]) =>
      service.groupCreate(id, options)
  );
  on(
    group
      .command('delete <clusterId>')
      .description(
        'Delete a login group from every training cluster; its users are kept. Asks you to type its name.'
      )
      .requiredOption('--group-id <id>', GROUP_ID_HELP)
      .option('--force', FORCE_HELP),
    (id, options: Parameters<Service['groupDelete']>[1]) =>
      service.groupDelete(id, options)
  );
  on(
    group
      .command('attach <clusterId>')
      .description('Let login groups log in to this cluster.')
      .requiredOption(
        '--group-id <id>',
        `${GROUP_ID_HELP} Repeat for more.`,
        collect
      ),
    (id, options: Parameters<Service['groupAttach']>[1]) =>
      service.groupAttach(id, options)
  );
  on(
    group
      .command('detach <clusterId>')
      .description('Stop login groups from logging in to this cluster.')
      .requiredOption(
        '--group-id <id>',
        `${GROUP_ID_HELP} Repeat for more.`,
        collect
      )
      .option('--force', FORCE_HELP),
    (id, options: Parameters<Service['groupDetach']>[1]) =>
      service.groupDetach(id, options)
  );
  return group;
}

function buildMemberCommand(service: Service, on: On): Command {
  const member = new Command('member').description(
    'The users of a login group.'
  );
  for (const side of ['attach', 'detach'] as const) {
    const target = member
      .command(`${side} <clusterId>`)
      .description(
        side === 'attach'
          ? 'Put login users in a group. They get the access the group has.'
          : 'Take login users out of a group. They lose the access it gave.'
      )
      .requiredOption('--group-id <id>', GROUP_ID_HELP)
      .requiredOption(
        '--user-id <id>',
        `${USER_ID_HELP} Repeat for more.`,
        collect
      );
    // Attach does not ask, so it takes no --force.
    if (side === 'detach') {
      target.option('--force', FORCE_HELP);
    }
    on(target, (id, options: Parameters<Service['memberAttach']>[1]) =>
      side === 'attach'
        ? service.memberAttach(id, options)
        : service.memberDetach(id, options)
    );
  }
  return member;
}
