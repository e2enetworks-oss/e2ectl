import type { Command } from 'commander';

import { CLI_COMMAND_NAME } from '../../../src/app/metadata.js';
import { createProgram } from '../../../src/app/program.js';
import { createTestRuntime } from '../../helpers/runtime.js';

// Every runnable command today, written as typed after `e2ectl`. A command
// lost or renamed by mistake fails here; new products may add more.
const EXPECTED_COMMANDS = [
  'configure',
  'profile import',
  'profile list',
  'profile set-default',
  'profile remove',
  'myaccount configure',
  'myaccount project list',
  'myaccount project create',
  'myaccount project star',
  'myaccount project unstar',
  'myaccount dbaas engine list',
  'myaccount dbaas plan list',
  'myaccount dbaas list',
  'myaccount dbaas get',
  'myaccount dbaas create',
  'myaccount dbaas vpc attach',
  'myaccount dbaas vpc detach',
  'myaccount dbaas public-ip attach',
  'myaccount dbaas public-ip detach',
  'myaccount dbaas whitelist list',
  'myaccount dbaas whitelist add',
  'myaccount dbaas whitelist remove',
  'myaccount dbaas reset-password',
  'myaccount dbaas delete',
  'myaccount lb list',
  'myaccount lb plan list',
  'myaccount lb get',
  'myaccount lb create',
  'myaccount lb update',
  'myaccount lb delete',
  'myaccount lb vpc attach',
  'myaccount lb vpc detach',
  'myaccount lb backend group list',
  'myaccount lb backend group add',
  'myaccount lb backend group update',
  'myaccount lb backend group remove',
  'myaccount lb backend server add',
  'myaccount lb backend server remove',
  'myaccount node os list',
  'myaccount node plan list',
  'myaccount node power-on',
  'myaccount node power-off',
  'myaccount node image create',
  'myaccount node reboot',
  'myaccount node protect',
  'myaccount node unprotect',
  'myaccount node public-ip detach',
  'myaccount node vpc attach',
  'myaccount node vpc detach',
  'myaccount node volume attach',
  'myaccount node volume detach',
  'myaccount node security-group attach',
  'myaccount node security-group detach',
  'myaccount node ssh-key attach',
  'myaccount node snapshot list',
  'myaccount node snapshot create',
  'myaccount node snapshot delete',
  'myaccount eos bucket list',
  'myaccount eos bucket create',
  'myaccount eos bucket delete',
  'myaccount eos key list',
  'myaccount eos key create',
  'myaccount eos key delete',
  'myaccount eos access list',
  'myaccount eos access grant',
  'myaccount eos access revoke',
  'myaccount node list',
  'myaccount node create',
  'myaccount node get',
  'myaccount node upgrade',
  'myaccount node delete',
  'myaccount image list',
  'myaccount image delete',
  'myaccount image update',
  'myaccount reserved-ip list',
  'myaccount reserved-ip get',
  'myaccount reserved-ip create',
  'myaccount reserved-ip reserve',
  'myaccount reserved-ip attach',
  'myaccount reserved-ip detach',
  'myaccount reserved-ip delete',
  'myaccount volume snapshot list',
  'myaccount volume snapshot create',
  'myaccount volume snapshot delete',
  'myaccount volume snapshot restore',
  'myaccount volume list',
  'myaccount volume resize',
  'myaccount volume plan list',
  'myaccount volume create',
  'myaccount volume get',
  'myaccount volume delete',
  'myaccount vpc list',
  'myaccount vpc plan list',
  'myaccount vpc create',
  'myaccount vpc get',
  'myaccount vpc delete',
  'myaccount security-group list',
  'myaccount security-group get',
  'myaccount security-group create',
  'myaccount security-group update',
  'myaccount security-group delete',
  'myaccount ssh-key list',
  'myaccount ssh-key create',
  'myaccount ssh-key get',
  'myaccount ssh-key delete',
  'myaccount ssl list',
  'myaccount support-ticket list',
  'myaccount support-ticket get',
  'myaccount support-ticket reply list',
  'myaccount support-ticket timeline',
  'myaccount support-ticket create',
  'myaccount support-ticket reply create',
  'myaccount support-ticket close',
  'myaccount support-ticket reopen',
  'tir account list',
  'tir project list',
  'tir configure',
  'tir container image list',
  'tir container plan list',
  'tir container list',
  'tir container get',
  'tir container create',
  'tir container update',
  'tir container upgrade',
  'tir container resize',
  'tir container start',
  'tir container stop',
  'tir container restart',
  'tir container delete',
  'tir container log list',
  'tir container event list',
  'tir container metric list',
  'tir container saved-image list',
  'tir container saved-image create',
  'tir container saved-image restore',
  'tir container saved-image delete'
];

function listRunnableCommands(
  command: Command,
  prefix: string[] = []
): string[] {
  const children = command.commands.filter((child) => child.name() !== 'help');

  if (children.length === 0) {
    return [prefix.join(' ')];
  }

  return children.flatMap((child) =>
    listRunnableCommands(child, [...prefix, child.name()])
  );
}

describe('createProgram', () => {
  it('refuses --wait-timeout without --wait before calling E2E', async () => {
    await expect(
      createProgram(createTestRuntime()).parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'tir',
        'vm',
        'stop',
        '4102',
        '--force',
        '--wait-timeout',
        '5m'
      ])
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: '--wait-timeout does nothing without --wait.'
    });
  });

  it('starts with configure, profile, tir and myaccount at the top level', () => {
    const program = createProgram();

    expect(program.name()).toBe(CLI_COMMAND_NAME);
    expect(
      program.commands.slice(0, 4).map((command) => command.name())
    ).toEqual(['configure', 'profile', 'tir', 'myaccount']);
  });

  it('registers every command under its expected name', () => {
    const commands = listRunnableCommands(createProgram());

    expect(EXPECTED_COMMANDS).toHaveLength(136);
    // Contains rather than equals, so the generator check in CI can add a
    // sample product without failing this test.
    expect(commands).toEqual(expect.arrayContaining(EXPECTED_COMMANDS));
  });

  it('shows --json and --no-input on a nested command help page', () => {
    const program = createProgram();
    const nodeList = program.commands
      .find((command) => command.name() === 'myaccount')
      ?.commands.find((command) => command.name() === 'node')
      ?.commands.find((command) => command.name() === 'list');

    const help = nodeList?.helpInformation() ?? '';

    expect(help).toContain('Global Options:');
    expect(help).toContain('--json');
    expect(help).toContain('--no-input');
  });

  it.each([
    ['myaccount configure', ['--profile', '--project-id', '--location']],
    [
      'tir configure',
      ['--profile', '--account-id', '--project-id', '--location']
    ],
    ['tir project list', ['--profile', '--account-id']],
    [
      'myaccount lb delete',
      [
        '--reserve-public-ip',
        '--force',
        '--profile',
        '--project-id',
        '--location'
      ]
    ],
    [
      'myaccount vpc create',
      [
        '--name',
        '--cidr-source',
        '--cidr',
        '--billing-type',
        '--committed-plan-id',
        '--post-commit-behavior',
        '--profile',
        '--project-id',
        '--location'
      ]
    ]
  ])('lists the %s options in order', (path, expected) => {
    let command: Command | undefined = createProgram();
    for (const name of path.split(' ')) {
      command = command?.commands.find((child) => child.name() === name);
    }

    expect(command?.options.map((option) => option.long)).toEqual(expected);
  });
});
