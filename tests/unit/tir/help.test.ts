import type { Command, Option } from 'commander';
import { format } from 'prettier';

import { createProgram } from '../../../src/app/program.js';

const tir = createProgram().commands.find(
  (command) => command.name() === 'tir'
)!;

function find(path: string): Command {
  return path
    .split(' ')
    .reduce(
      (command, name) =>
        command.commands.find((child) => child.name() === name)!,
      tir
    );
}

function leaves(command: Command): Command[] {
  return command.commands.length === 0
    ? [command]
    : command.commands.flatMap(leaves);
}

function flag(path: string, long: string): Option {
  return find(path).options.find((option) => option.long === long)!;
}

// Markdown drops a bare <name> as an HTML tag; code spans keep theirs.
function escapeTags(text: string): string {
  return text
    .split('`')
    .map((part, index) => (index % 2 === 0 ? part.replace(/</g, '\\<') : part))
    .join('`');
}

describe('tir help', () => {
  // The service refuses these when they are missing, so help must say so.
  it.each([
    ['kubernetes create', '--vpc-id'],
    ['autoscale-group create', '--ssh-key-id'],
    ['vector-db resize', '--disk'],
    ['vector-db scale', '--nodes'],
    ['database create', '--cidr'],
    ['database allowlist update', '--cidr'],
    ['database extension add', '--extension'],
    ['load-balancer backend-group create', '--name'],
    ['load-balancer rule create', '--name'],
    ['load-balancer rule create', '--forward']
  ])('%s marks %s as required', (path, long) => {
    expect(flag(path, long).mandatory).toBe(true);
  });

  it('gives every required flag in every example', () => {
    const examples = leaves(tir).flatMap((command) => {
      let help = '';
      command.configureOutput({ writeOut: (text) => (help += text) });
      command.outputHelp();
      const required = command.options.filter((option) => option.mandatory);
      return help
        .split('\n')
        .map((line) => line.trim())
        .filter(
          (line) =>
            line.startsWith('e2ectl ') && line.includes(` ${command.name()} `)
        )
        .map((line) => ({
          line,
          missing: required
            .map((option) => option.long!)
            .filter((long) => !line.includes(`${long} `))
        }));
    });
    expect(examples.length).toBeGreaterThan(40);
    expect(examples.filter(({ missing }) => missing.length > 0)).toEqual([]);
  });

  it.each([
    ['load-balancer backend-group update', '--name'],
    ['load-balancer rule update', '--name'],
    ['load-balancer rule update', '--forward']
  ])('%s leaves %s optional', (path, long) => {
    expect(flag(path, long).mandatory).toBe(false);
  });

  it.each([
    ['kubernetes node-pool get', 0, 'e2ectl kubernetes list'],
    [
      'kubernetes node-pool get',
      1,
      'e2ectl kubernetes node-pool list <clusterId>'
    ],
    ['vm snapshot create', 0, 'e2ectl vm list'],
    ['vm snapshot delete', 0, 'e2ectl vm snapshot list'],
    ['autoscale-group get', 0, 'e2ectl autoscale-group list'],
    ['alert group get', 0, 'e2ectl alert group list']
  ])('%s says where argument %i comes from', (path, index, source) => {
    expect(find(path).registeredArguments[index]?.description).toBe(
      `From \`${source}\`.`
    );
  });

  it.each([
    ['vm dataset attach', '--dataset-id', 'e2ectl dataset list'],
    ['vm dataset detach', '--dataset-id', 'e2ectl vm dataset list <vmId>'],
    [
      'container ssh-key detach',
      '--ssh-key-id',
      'e2ectl container get <containerId>'
    ],
    ['endpoint vpc-ip attach', '--vpc-ip-id', 'e2ectl vpc-ip list'],
    [
      'endpoint vpc-ip detach',
      '--vpc-ip-id',
      'e2ectl endpoint get <endpointId>'
    ],
    [
      'autoscale-group vpc detach',
      '--vpc-id',
      'e2ectl autoscale-group vpc get <groupId>'
    ],
    ['vm snapshot list', '--vm-id', 'e2ectl vm list'],
    [
      'container alert attach',
      '--alert-id',
      'e2ectl alert list --resource-type container'
    ],
    ['vm alert attach', '--alert-id', 'e2ectl alert list --resource-type vm']
  ])('%s %s names its source', (path, long, source) => {
    expect(flag(path, long).description).toContain(`\`${source}\``);
  });

  it('sends --group-id of a login command to the login groups', () => {
    const options = leaves(find('training-cluster login'))
      .flatMap((command) => command.options)
      .filter((option) => option.long === '--group-id');
    expect(options).not.toHaveLength(0);
    for (const option of options) {
      expect(option.description).toContain('login group list');
      expect(option.description).not.toContain('alert');
    }
  });

  it('gives every id argument a source', () => {
    const bare = leaves(tir).flatMap((command) =>
      command.registeredArguments
        .filter(
          (argument) =>
            argument.name().endsWith('Id') && argument.description === ''
        )
        .map((argument) => `${command.name()} ${argument.name()}`)
    );
    expect(bare).toEqual([]);
  });

  // Commander prints the default itself.
  it('never writes a default twice', () => {
    const doubled = leaves(tir).flatMap((command) =>
      command.options
        .filter(
          (option) =>
            option.defaultValue !== undefined &&
            !Array.isArray(option.defaultValue) &&
            /\(default/.test(option.description)
        )
        .map((option) => `${command.name()} ${option.flags}`)
    );
    expect(doubled).toEqual([]);
  });

  it('marks a required flag', () => {
    expect(find('vpc create').helpInformation()).toMatch(
      /--name <name> +\(required\) Name/
    );
  });

  // The page lists every command. After a help change, update it with
  // `npx vitest run tests/unit/tir/help.test.ts -u`.
  it('matches the command reference in the docs', async () => {
    const lines = (command: Command, path: string): string[] =>
      command.commands.length === 0
        ? [
            `- \`e2ectl ${path}${command.registeredArguments.map((argument) => ` <${argument.name()}>`).join('')}\`: ${escapeTags(command.description())}`
          ]
        : command.commands.flatMap((child) =>
            lines(child, `${path} ${child.name()}`)
          );
    const page = [
      '# TIR Command Reference',
      'Every TIR command. Add `--help` to a command for its flags.',
      ...tir.commands.flatMap((product) => {
        // tir configure keeps its word: e2ectl configure is the full setup.
        const path =
          product.name() === 'configure' ? 'tir configure' : product.name();
        return [`## ${path}`, lines(product, path).join('\n')];
      })
    ].join('\n\n');

    await expect(
      await format(page, { parser: 'markdown' })
    ).toMatchFileSnapshot('../../../docs/user-guides/tir-commands.md');
  });
});
