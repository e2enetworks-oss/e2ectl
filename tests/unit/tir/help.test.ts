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
  it.each([
    ['kubernetes node-pool get', 0, 'e2ectl tir kubernetes list'],
    [
      'kubernetes node-pool get',
      1,
      'e2ectl tir kubernetes node-pool list <clusterId>'
    ],
    ['vm snapshot create', 0, 'e2ectl tir vm list'],
    ['vm snapshot delete', 0, 'e2ectl tir vm snapshot list'],
    ['autoscale-group get', 0, 'e2ectl tir autoscale-group list'],
    ['alert group get', 0, 'e2ectl tir alert group list']
  ])('%s says where argument %i comes from', (path, index, source) => {
    expect(find(path).registeredArguments[index]?.description).toBe(
      `From \`${source}\`.`
    );
  });

  it.each([
    ['vm dataset attach', '--dataset-id', 'e2ectl tir dataset list'],
    ['vm dataset detach', '--dataset-id', 'e2ectl tir vm dataset list <vmId>'],
    [
      'container ssh-key detach',
      '--ssh-key-id',
      'e2ectl tir container get <containerId>'
    ],
    ['endpoint vpc attach', '--vpc-id', 'e2ectl tir vpc-ip list'],
    ['endpoint vpc detach', '--vpc-id', 'e2ectl tir endpoint get <endpointId>'],
    [
      'autoscale-group vpc detach',
      '--vpc-id',
      'e2ectl tir autoscale-group vpc get <groupId>'
    ],
    ['vm snapshot list', '--vm-id', 'e2ectl tir vm list']
  ])('%s %s names its source', (path, long, source) => {
    expect(flag(path, long).description).toContain(`\`${source}\``);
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
      'Every `e2ectl tir` command. Add `--help` to a command for its flags and examples.',
      ...tir.commands.flatMap((product) => [
        `## tir ${product.name()}`,
        lines(product, `tir ${product.name()}`).join('\n')
      ])
    ].join('\n\n');

    await expect(
      await format(page, { parser: 'markdown' })
    ).toMatchFileSnapshot('../../../docs/user-guides/tir-commands.md');
  });
});
