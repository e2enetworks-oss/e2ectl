import type { Command, Option } from 'commander';

import { createProgram } from '../../../src/app/program.js';
import { createTestRuntime } from '../../helpers/runtime.js';

// The frozen TIR grammar: a leaf is a verb, a group is a noun, and every
// reference id is on purpose. A rename or a new shape fails here.
const VERBS = new Set([
  'list',
  'get',
  'create',
  'update',
  'delete',
  'start',
  'stop',
  'restart',
  'relaunch',
  'upgrade',
  'resize',
  'scale',
  'terminate',
  'reboot',
  'restore',
  'enable',
  'disable',
  'attach',
  'detach',
  'add',
  'remove',
  'grant',
  'revoke',
  'import',
  'block',
  'unblock',
  'connect',
  'reset-password',
  'rebuild',
  'reserve',
  'configure',
  'test',
  'upload',
  'download',
  'empty',
  'reconfigure',
  'help'
]);

const GROUPING_WORDS = new Set(['action', 'catalog', 'network']);

// Every -id flag the shipped tree and the planned products use on purpose.
const REFERENCE_ID_FLAGS = new Set([
  '--account-id',
  '--alert-id',
  '--autoscale-group-id',
  '--certificate-id',
  '--channel-id',
  '--committed-plan-id',
  '--container-id',
  '--control-plane-committed-plan-id',
  '--control-plane-plan-id',
  '--database-id',
  '--dataset-id',
  '--endpoint-id',
  '--framework-version-id',
  '--group-id',
  '--hf-integration-id',
  '--home-sfs-id',
  '--hugging-face-id',
  '--image-version-id',
  '--local-storage-id',
  '--model-id',
  '--myaccount-project-id',
  '--myaccount-vpc-id',
  '--node-pool-committed-plan-id',
  '--node-pool-plan-id',
  '--parameter-group-id',
  '--pfs-id',
  '--plan-id',
  '--private-cluster-id',
  '--project-id',
  '--registry-id',
  '--request-id',
  '--reserved-ip-id',
  '--run-id',
  '--security-group-id',
  '--sfs-id',
  '--snapshot-id',
  '--ssh-key-id',
  '--startup-script-id',
  '--subnet-id',
  '--template-id',
  '--training-cluster-id',
  '--user-id',
  '--vector-db-id',
  '--version-id',
  '--vm-id',
  '--vpc-id',
  '--vpc-ip-id'
]);

const BANNED_FLAGS = new Set([
  '--backend-type',
  '--target',
  '--vm-slug',
  '--model-slug'
]);

const BANNED_WINDOW_FLAGS = new Set([
  '--range',
  '--lookback',
  '--window',
  '--period',
  '--page',
  '--per-page'
]);

const INTERVAL_CHOICES = new Set([
  '5m',
  '15m',
  '30m',
  '1h',
  '3h',
  '6h',
  '12h',
  '1d',
  '7d',
  '30d'
]);

// --count is a batch quantity here, never a node count.
const COUNT_ALLOWED_PATHS = new Set(['tir vm create']);

const SIZE_FLAGS = ['--disk', '--size'];
const MEMBER_COUNT_FLAGS = ['--nodes', '--vms', '--workers'];
// One letter from a count flag; a member is named with --<noun>-name.
const BARE_MEMBER_FLAGS = ['--node', '--pod', '--replica', '--vm', '--worker'];
const REPLICA_FLAG_PATHS = [
  'tir training-cluster log list --replica-name',
  'tir vector-db create --replication-factor'
];
const VERB_PAIRS = [
  ['create', 'delete'],
  ['add', 'remove'],
  ['attach', 'detach']
] as const;

const POST_COMMIT_BASE = ['auto-renew', 'hourly'];
const DELETE_POST_COMMIT_PRODUCTS = new Set([
  'container',
  'vm',
  'training-cluster',
  'endpoint',
  'load-balancer',
  'private-cluster'
]);

interface TreeNode {
  command: Command;
  path: string[];
}

function tirTree(): Command {
  const tir = createProgram(createTestRuntime()).commands.find(
    (command) => command.name() === 'tir'
  );
  if (tir === undefined) {
    throw new Error('the tir command is not registered');
  }
  return tir;
}

function walk(command: Command, prefix: string[] = []): TreeNode[] {
  const path = [...prefix, command.name()];
  const children = command.commands.filter((child) => child.name() !== 'help');
  if (children.length === 0) {
    return [{ command, path }];
  }
  return [{ command, path }, ...children.flatMap((child) => walk(child, path))];
}

function isLeaf(command: Command): boolean {
  return (
    command.commands.filter((child) => child.name() !== 'help').length === 0
  );
}

function optionLongNames(command: Command): string[] {
  return command.options.map((option: Option) => option.long ?? '');
}

function findOption(command: Command, long: string): Option | undefined {
  return command.options.find((option) => option.long === long);
}

function pathText(path: string[]): string {
  return path.join(' ');
}

const ROOT_FLAGS = createProgram(createTestRuntime()).options.map(
  (option) => option.long ?? ''
);

describe('tir command-tree grammar', () => {
  const nodes = walk(tirTree());

  it('names every leaf with a verb', () => {
    const bad = nodes
      .filter(({ command }) => isLeaf(command))
      .filter(({ command }) => !VERBS.has(command.name()))
      .map(({ path }) => pathText(path));
    expect(bad).toEqual([]);
  });

  it('names every group with a noun, not a verb or a grouping word', () => {
    const bad = nodes
      .filter(({ command }) => !isLeaf(command))
      .filter(
        ({ command }) =>
          VERBS.has(command.name()) || GROUPING_WORDS.has(command.name())
      )
      .map(({ path }) => pathText(path));
    expect(bad).toEqual([]);
  });

  it('words group help without a wrong article or a doubled noun', () => {
    const bad = nodes
      .filter(({ command }) => !isLeaf(command))
      .filter(({ command }) =>
        /Show help for a [aeiou]|container's container/iu.test(
          command.helpInformation()
        )
      )
      .map(({ path }) => pathText(path));
    expect(bad).toEqual([]);
  });

  it('never shows a made-up catalogue id in a help example', () => {
    // Plan, image, framework, template and engine ids differ per project and
    // location, so a copied example must name the list command instead.
    const bad: string[] = [];
    for (const { command, path } of nodes) {
      if (!isLeaf(command)) {
        continue;
      }
      let text = '';
      command.configureOutput({
        writeOut: (chunk) => {
          text += chunk;
        }
      });
      command.outputHelp();
      for (const line of text.split('\n')) {
        if (
          line.trim().startsWith('e2ectl ') &&
          /--(?:committed-plan-id|db-version|framework-version-id|image-version-id|plan-id|template-id) \d/u.test(
            line
          )
        ) {
          bad.push(`${pathText(path)}: ${line.trim()}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('gives every create with many flags a help example of its own flags', () => {
    const missing: string[] = [];
    const unknown: string[] = [];
    for (const { command, path } of nodes) {
      if (!isLeaf(command)) {
        continue;
      }
      let text = '';
      command.configureOutput({
        writeOut: (chunk) => {
          text += chunk;
        }
      });
      command.outputHelp();
      const named = [
        ['tir', 'endpoint', 'create'],
        ['tir', 'token-factory', 'api-key', 'create'],
        ['tir', 'vector-db', 'create']
      ].some((wanted) => pathText(wanted) === pathText(path));
      if (named && !/Examples?:/u.test(text)) {
        missing.push(pathText(path));
      }
      for (const line of text.split('\n')) {
        if (!line.trim().startsWith(`e2ectl ${pathText(path)} `)) {
          continue;
        }
        // Only this command's part of a pipeline; root flags such as --json
        // belong to the program.
        const own = line.split('|')[0] ?? '';
        for (const flag of own.match(/--[a-z][a-z-]*/gu) ?? []) {
          if (
            findOption(command, flag) === undefined &&
            ROOT_FLAGS.every((root) => root !== flag)
          ) {
            unknown.push(`${pathText(path)} ${flag}`);
          }
        }
      }
    }
    expect({ missing, unknown }).toEqual({ missing: [], unknown: [] });
  });

  it('names the update command where vm snapshot help offers a rename', () => {
    const snapshot = nodes.find(
      ({ path }) => pathText(path) === 'tir vm snapshot'
    );
    expect(snapshot?.command.description()).toContain('rename (update)');
  });

  it('spells the --disk value <GB> everywhere', () => {
    const bad = nodes
      .map(({ command, path }) => ({
        disk: findOption(command, '--disk'),
        path
      }))
      .filter(({ disk }) => disk !== undefined && disk.flags !== '--disk <GB>')
      .map(({ path }) => pathText(path));
    expect(bad).toEqual([]);
  });

  it('never uses "instance" in a command or flag name', () => {
    const bad: string[] = [];
    for (const { command, path } of nodes) {
      if (path.some((part) => /instance/i.test(part))) {
        bad.push(pathText(path));
      }
      for (const long of optionLongNames(command)) {
        if (/instance/i.test(long)) {
          bad.push(`${pathText(path)} ${long}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('pairs every --wait with --wait-timeout', () => {
    const bad = nodes
      .filter(({ command }) => findOption(command, '--wait') !== undefined)
      .filter(
        ({ command }) => findOption(command, '--wait-timeout') === undefined
      )
      .map(({ path }) => pathText(path));
    expect(bad).toEqual([]);
  });

  it('uses --interval for a metric window and no other window flag', () => {
    const bad: string[] = [];
    for (const { command, path } of nodes) {
      for (const option of command.options) {
        const long = option.long ?? '';
        if (BANNED_WINDOW_FLAGS.has(long)) {
          bad.push(`${pathText(path)} ${long}`);
        }
        if (long === '--interval') {
          const choices = option.argChoices ?? [];
          if (choices.length === 0) {
            bad.push(`${pathText(path)} --interval has no choices`);
          }
          for (const choice of choices) {
            if (!INTERVAL_CHOICES.has(choice)) {
              bad.push(`${pathText(path)} --interval ${choice}`);
            }
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('keeps every -id flag on the purpose-built allowlist', () => {
    const bad: string[] = [];
    for (const { command, path } of nodes) {
      for (const long of optionLongNames(command)) {
        if (/-id$/u.test(long) && !REFERENCE_ID_FLAGS.has(long)) {
          bad.push(`${pathText(path)} ${long}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('never uses a banned flag spelling', () => {
    const bad: string[] = [];
    for (const { command, path } of nodes) {
      for (const long of optionLongNames(command)) {
        if (BANNED_FLAGS.has(long)) {
          bad.push(`${pathText(path)} ${long}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('resizes storage in GB, and scales how many members run', () => {
    const has = (command: Command, flags: string[]) =>
      flags.some((flag) => findOption(command, flag) !== undefined);
    const bad = nodes
      .filter(({ command }) => isLeaf(command))
      .filter(
        ({ command }) =>
          (command.name() === 'resize' &&
            (!has(command, SIZE_FLAGS) || has(command, MEMBER_COUNT_FLAGS))) ||
          (command.name() === 'scale' &&
            (!has(command, MEMBER_COUNT_FLAGS) || has(command, SIZE_FLAGS)))
      )
      .map(({ path }) => pathText(path));
    expect(bad).toEqual([]);
  });

  it('names one member with --<noun>-name and keeps replica for two flags', () => {
    const flags = nodes.flatMap(({ command, path }) =>
      optionLongNames(command).map((long) => ({
        long,
        text: `${pathText(path)} ${long}`
      }))
    );
    expect(
      flags
        .filter(({ long }) => BARE_MEMBER_FLAGS.includes(long))
        .map(({ text }) => text)
    ).toEqual([]);
    expect(
      flags
        .filter(({ long }) => /replica/u.test(long))
        .map(({ text }) => text)
        .sort()
    ).toEqual(REPLICA_FLAG_PATHS);
  });

  it('undoes a verb with its own pair', () => {
    const bad: string[] = [];
    for (const { command, path } of nodes) {
      const verbs = new Set(command.commands.map((child) => child.name()));
      for (const [open, undo] of VERB_PAIRS) {
        if (
          verbs.has(undo) &&
          !verbs.has(open) &&
          VERB_PAIRS.some(([other]) => verbs.has(other))
        ) {
          bad.push(`${pathText(path)} has ${undo} without ${open}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('allows --count only on the shipped batch paths', () => {
    const bad: string[] = [];
    for (const { command, path } of nodes) {
      if (findOption(command, '--count') === undefined) {
        continue;
      }
      if (!COUNT_ALLOWED_PATHS.has(pathText(path))) {
        bad.push(pathText(path));
      }
    }
    expect(bad).toEqual([]);
  });

  it('bans --framework-version-id only on endpoint plan list', () => {
    const bad = nodes
      .filter(
        ({ command, path }) =>
          pathText(path) === 'tir endpoint plan list' &&
          findOption(command, '--framework-version-id') !== undefined
      )
      .map(({ path }) => pathText(path));
    expect(bad).toEqual([]);
  });

  it('keeps the billing trio together and its choices right', () => {
    const bad: string[] = [];
    for (const { command, path } of nodes) {
      for (const option of command.options) {
        const long = option.long ?? '';
        const match = /^--(.*)billing-type$/u.exec(long);
        if (match === null) {
          continue;
        }
        const prefix = match[1] ?? '';
        const committed = `--${prefix}committed-plan-id`;
        const postCommit = `--${prefix}post-commit-behavior`;
        if (findOption(command, committed) === undefined) {
          bad.push(`${pathText(path)} ${long} without ${committed}`);
        }
        const post = findOption(command, postCommit);
        if (post === undefined) {
          bad.push(`${pathText(path)} ${long} without ${postCommit}`);
          continue;
        }
        expectChoices(option, ['hourly', 'committed'], path, bad);
        const product = path[1] ?? '';
        const allowed = DELETE_POST_COMMIT_PRODUCTS.has(product)
          ? [...POST_COMMIT_BASE, 'delete']
          : POST_COMMIT_BASE;
        expectChoices(post, allowed, path, bad);
      }
    }
    expect(bad).toEqual([]);
  });

  it('shows --json and --no-input at the root', () => {
    const program = createProgram(createTestRuntime());
    const longs = optionLongNames(program);
    expect(longs).toEqual(expect.arrayContaining(['--json', '--no-input']));
  });
});

function expectChoices(
  option: Option,
  expected: string[],
  path: string[],
  bad: string[]
): void {
  const actual = [...(option.argChoices ?? [])];
  if (
    actual.length !== expected.length ||
    expected.some((choice) => !actual.includes(choice))
  ) {
    bad.push(
      `${pathText(path)} ${option.long} is ${actual.join('|')}, want ${expected.join('|')}`
    );
  }
}
