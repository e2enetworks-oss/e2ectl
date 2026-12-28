import { mkdtemp, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLI_COMMAND_NAME } from '../../../src/app/metadata.js';
import { ConfigStore } from '../../../src/config/store.js';
import {
  pathsReferToSameFile,
  runCli,
  type CliRuntime
} from '../../../src/app/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../helpers/runtime.js';

describe('runCli', () => {
  function createRuntimeFixture(options?: { isInteractive?: boolean }): {
    runtime: CliRuntime;
    stderr: MemoryWriter;
    stdout: MemoryWriter;
  } {
    const stdout = new MemoryWriter();
    const stderr = new MemoryWriter();

    return {
      runtime: createTestRuntime({
        isInteractive: options?.isInteractive ?? true,
        stderr,
        stdout,
        store: new ConfigStore({
          configPath: createTestConfigPath('app-cli')
        })
      }),
      stderr,
      stdout
    };
  }

  it.each([['--no-input'], ['--json']])(
    'turns prompts off with %s, even in a terminal',
    async (flag) => {
      const { runtime, stderr } = createRuntimeFixture({ isInteractive: true });

      const exitCode = await runCli(
        ['node', CLI_COMMAND_NAME, flag, 'configure'],
        runtime,
        stderr
      );

      expect(runtime.isInteractive).toBe(false);
      expect(exitCode).toBe(2);
      expect(stderr.buffer).toContain(
        'No TIR account, project and location given.'
      );
    }
  );

  it('names every missing required option in one error', async () => {
    const { runtime, stderr } = createRuntimeFixture();

    const exitCode = await runCli(
      ['node', CLI_COMMAND_NAME, 'tir', 'vpc', 'create'],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stderr.buffer).toBe(
      "Error: required options '--name <name>', '--cidr <cidr>' not specified\n\nNext step: Run the command again with --help for usage.\n"
    );
  });

  it('formats missing required options as CLI usage errors', async () => {
    const { runtime, stderr, stdout } = createRuntimeFixture();

    const exitCode = await runCli(
      [
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'create',
        '--plan',
        'plan-123'
      ],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stdout.buffer).toBe('');
    expect(stderr.buffer).toBe(
      "Error: required option '--name <name>' not specified\n\nNext step: Run the command again with --help for usage.\n"
    );
  });

  it.each([
    [
      ['node', 'list'],
      'Error: Unknown command "node".\n\nNext step: MyAccount commands start with "myaccount". Did you mean "e2ectl myaccount node list"?\n'
    ],
    [
      ['node', 'get', '123', '--profile', 'prod', '--json'],
      'Error: Unknown command "node".\n\nNext step: MyAccount commands start with "myaccount". Did you mean "e2ectl myaccount node get"?\n'
    ],
    [
      ['--json', 'dbaas', 'create', '--password', 'secret-value'],
      'Error: Unknown command "dbaas".\n\nNext step: MyAccount commands start with "myaccount". Did you mean "e2ectl myaccount dbaas create"?\n'
    ],
    [
      ['list'],
      'Error: Unknown command "list".\n\nNext step: Run e2ectl --help to see the commands.\n'
    ],
    [
      ['confg', 'list'],
      'Error: Unknown command "confg".\n\nNext step: Run e2ectl --help to see the commands.\n'
    ],
    [
      ['config', 'list'],
      'Error: Unknown command "config".\n\nNext step: config is now "e2ectl profile list". Run e2ectl --help to see the commands.\n'
    ],
    [
      ['myaccount', 'node', 'lst'],
      'Error: Unknown command "lst".\n\nNext step: Did you mean "e2ectl myaccount node list"? Run e2ectl myaccount node --help to see the commands.\n'
    ],
    [
      ['myaccount', 'nod', 'list', '--profile', 'prod'],
      'Error: Unknown command "nod".\n\nNext step: Did you mean "e2ectl myaccount node"? Run e2ectl myaccount --help to see the commands.\n'
    ],
    [
      ['myaccount', '--json', 'nod', 'list'],
      'Error: Unknown command "nod".\n\nNext step: Did you mean "e2ectl myaccount node"? Run e2ectl myaccount --help to see the commands.\n'
    ],
    [
      ['nod', 'list', '--profile', 'prod'],
      'Error: Unknown command "nod".\n\nNext step: MyAccount commands start with "myaccount". Did you mean "e2ectl myaccount node list"?\n'
    ],
    [
      ['dbaas', 'create', 'hunter2'],
      'Error: Unknown command "dbaas".\n\nNext step: MyAccount commands start with "myaccount". Did you mean "e2ectl myaccount dbaas create"?\n'
    ],
    [
      ['instance', 'list'],
      'Error: Unknown command "instance".\n\nNext step: instance is now "e2ectl container list". Run e2ectl --help to see the commands.\n'
    ],
    [
      ['instance', 'get', '4821'],
      'Error: Unknown command "instance".\n\nNext step: instance is now "e2ectl container get". Run e2ectl --help to see the commands.\n'
    ],
    [
      ['plan', 'list'],
      'Error: Unknown command "plan".\n\nNext step: plan is now "e2ectl container plan list". Run e2ectl --help to see the commands.\n'
    ],
    [
      ['ls'],
      'Error: Unknown command "ls".\n\nNext step: Run e2ectl --help to see the commands.\n'
    ],
    [
      ['myaccount', 'rm'],
      'Error: Unknown command "rm".\n\nNext step: Run e2ectl myaccount --help to see the commands.\n'
    ],
    [
      ['help', 'node'],
      'Error: Unknown command "node".\n\nNext step: MyAccount commands start with "myaccount". Did you mean "e2ectl myaccount node"?\n'
    ],
    [
      ['xyz', '--profile', 'prod'],
      'Error: Unknown command "xyz".\n\nNext step: Run e2ectl --help to see the commands.\n'
    ],
    [
      ['tir', 'image', 'list'],
      'Error: Unknown command "image".\n\nNext step: image is now "e2ectl container image list". Run e2ectl --help to see the commands.\n'
    ],
    [
      ['tir', 'instance', 'list'],
      'Error: Unknown command "instance".\n\nNext step: instance is now "e2ectl container list". Run e2ectl --help to see the commands.\n'
    ],
    [
      ['--json', 'tir', 'instance', 'get', '4821'],
      'Error: Unknown command "instance".\n\nNext step: instance is now "e2ectl container get". Run e2ectl --help to see the commands.\n'
    ],
    [
      ['tir', 'constructor'],
      'Error: Unknown command "constructor".\n\nNext step: Run e2ectl --help to see the commands.\n'
    ],
    [
      ['tir', '__proto__'],
      'Error: Unknown command "__proto__".\n\nNext step: Run e2ectl --help to see the commands.\n'
    ],
    [
      ['--json', 'tir', 'plan', 'list'],
      'Error: Unknown command "plan".\n\nNext step: plan is now "e2ectl container plan list". Run e2ectl --help to see the commands.\n'
    ]
  ])('names an unknown command in %j', async (args, expected) => {
    const { runtime, stderr, stdout } = createRuntimeFixture();

    const exitCode = await runCli(
      ['node', CLI_COMMAND_NAME, ...args],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stdout.buffer).toBe('');
    if (!args.includes('--json')) {
      expect(stderr.buffer).toBe(expected);
      return;
    }

    // With --json the same facts come as a JSON error.
    const { error } = JSON.parse(stderr.buffer) as {
      error: {
        code: string;
        exit_code: number;
        message: string;
        next_step: string;
      };
    };
    expect(`Error: ${error.message}\n\nNext step: ${error.next_step}\n`).toBe(
      expected
    );
    expect(error).toMatchObject({ code: 'UNKNOWN_COMMAND', exit_code: 2 });
  });

  it('does not echo a value typed after a moved tir command', async () => {
    const { runtime, stderr } = createRuntimeFixture();

    const exitCode = await runCli(
      ['node', CLI_COMMAND_NAME, 'tir', 'image', 'list', 's3cret'],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stderr.buffer).not.toContain('s3cret');
    expect(stderr.buffer).toContain(
      'image is now "e2ectl container image list"'
    );
  });

  it.each([
    [
      ['tir', 'reserved-ip', 'reserve', '--instance-id', '5513'],
      'Error: --instance-id is now --container-id.\n\nNext step: Run e2ectl reserved-ip reserve --help to see the flag.\n'
    ],
    [
      ['tir', 'reserved-ip', 'reserve', '--instance-id=5513'],
      'Error: --instance-id is now --container-id.\n\nNext step: Run e2ectl reserved-ip reserve --help to see the flag.\n'
    ],
    [
      ['tir', 'alert', 'create', '--resource-type', 'instance'],
      'Error: --resource-type instance is now --resource-type container.\n\nNext step: Run e2ectl alert create --help to see the resource types.\n'
    ],
    [
      ['tir', 'alert', 'list', '--resource-type', 'instance'],
      'Error: --resource-type instance is now --resource-type container.\n\nNext step: Run e2ectl alert list --help to see the resource types.\n'
    ],
    [
      ['tir', 'alert', 'list', 'help', '--resource-type', 'instance'],
      'Error: --resource-type instance is now --resource-type container.\n\nNext step: Run e2ectl alert list --help to see the resource types.\n'
    ]
  ])('hints the container spelling for %j', async (args, expected) => {
    const { runtime, stderr, stdout } = createRuntimeFixture();

    const exitCode = await runCli(
      ['node', CLI_COMMAND_NAME, ...args],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stdout.buffer).toBe('');
    expect(stderr.buffer).toBe(expected);
  });

  it('gives the retired flag hint as a USAGE error under --json', async () => {
    const { runtime, stderr, stdout } = createRuntimeFixture();

    const exitCode = await runCli(
      [
        'node',
        CLI_COMMAND_NAME,
        '--json',
        'tir',
        'reserved-ip',
        'reserve',
        '--instance-id',
        '5513'
      ],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stdout.buffer).toBe('');
    expect(JSON.parse(stderr.buffer)).toMatchObject({
      error: {
        code: 'USAGE',
        exit_code: 2,
        message: '--instance-id is now --container-id.'
      }
    });
  });

  it('does not rewrite an unknown option on another command', async () => {
    const { runtime, stderr } = createRuntimeFixture();

    const exitCode = await runCli(
      [
        'node',
        CLI_COMMAND_NAME,
        'tir',
        'reserved-ip',
        'create',
        '--instance-id',
        '5513'
      ],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stderr.buffer).toContain("unknown option '--instance-id'");
    expect(stderr.buffer).not.toContain('is now --container-id');
  });

  it.each([
    [['help', 'myaccount']],
    [['myaccount', 'help', 'node']],
    [['myaccount', 'node', 'help', 'list']],
    [['help', 'myaccount', 'node', 'snapshot']],
    [['myaccount', 'help', 'node', 'snapshot']],
    [['--json', 'help', 'myaccount', 'node']]
  ])('exits 0 after showing help through %j', async (args) => {
    const { runtime, stderr } = createRuntimeFixture();
    const writeSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);

    try {
      const exitCode = await runCli(
        ['node', CLI_COMMAND_NAME, ...args],
        runtime,
        stderr
      );

      expect(exitCode).toBe(0);
      expect(stderr.buffer).toBe('');
      expect(writeSpy).toHaveBeenCalledWith(expect.stringContaining('Usage:'));
      // help follows every word, down to the last command named.
      expect(writeSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          `Usage: e2ectl ${args
            .filter((arg) => arg !== 'help' && arg !== '--json')
            .join(' ')}`
        )
      );
    } finally {
      writeSpy.mockRestore();
    }
  });

  // Past the last command group, "help" is a value such as a node id, not a
  // request for help.
  it('treats help after a leaf command as a value', async () => {
    const { runtime, stderr } = createRuntimeFixture();
    const writeSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);

    try {
      const exitCode = await runCli(
        [
          'node',
          CLI_COMMAND_NAME,
          'myaccount',
          'node',
          'snapshot',
          'delete',
          'help',
          '5'
        ],
        runtime,
        stderr
      );

      expect(exitCode).not.toBe(0);
      expect(writeSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('Usage:')
      );
    } finally {
      writeSpy.mockRestore();
    }
  });

  // Under --json a group on its own would print help text and exit 0, which
  // a script cannot tell from success.
  it.each([
    [['--json', 'myaccount', 'node']],
    [['myaccount', 'node', '--json']]
  ])('answers %j with a JSON usage error, not help', async (args) => {
    const { runtime, stderr, stdout } = createRuntimeFixture();

    const exitCode = await runCli(
      ['node', CLI_COMMAND_NAME, ...args],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stdout.buffer).toBe('');
    expect(JSON.parse(stderr.buffer)).toMatchObject({
      error: { code: 'COMMAND_REQUIRED', exit_code: 2 }
    });
  });

  it('still shows help for a command group typed on its own', async () => {
    const { runtime, stderr } = createRuntimeFixture();
    const writeSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);

    try {
      const exitCode = await runCli(
        ['node', CLI_COMMAND_NAME, 'myaccount'],
        runtime,
        stderr
      );

      expect(exitCode).toBe(0);
      expect(stderr.buffer).toBe('');
      expect(writeSpy).toHaveBeenCalledWith(
        expect.stringContaining('Usage: e2ectl myaccount')
      );
    } finally {
      writeSpy.mockRestore();
    }
  });

  it.each([
    [['tir', 'container', 'plan'], 'Usage: e2ectl container plan'],
    [['tir', 'vm', 'image'], 'Usage: e2ectl vm image'],
    [['tir', 'kubernetes', 'plan'], 'Usage: e2ectl kubernetes plan']
  ])(
    'shows help for the nested group %j typed on its own',
    async (args, usage) => {
      const { runtime, stderr } = createRuntimeFixture();
      const writeSpy = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation(() => true);

      try {
        const exitCode = await runCli(
          ['node', CLI_COMMAND_NAME, ...args],
          runtime,
          stderr
        );

        expect(exitCode).toBe(0);
        expect(stderr.buffer).toBe('');
        expect(writeSpy).toHaveBeenCalledWith(expect.stringContaining(usage));
      } finally {
        writeSpy.mockRestore();
      }
    }
  );

  describe('TIR as the default platform', () => {
    // Help goes to process.stdout; the config path differs per fixture.
    async function output(args: string[]) {
      const { runtime, stderr, stdout } = createRuntimeFixture();
      let help = '';
      const writeSpy = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation((chunk) => {
          help += String(chunk);
          return true;
        });
      try {
        const exitCode = await runCli(
          ['node', CLI_COMMAND_NAME, ...args],
          runtime,
          stderr
        );
        const clean = (text: string) =>
          text.replace(/Config path: [^"\n]*/g, 'Config path: <path>');
        return {
          exitCode,
          stderr: clean(stderr.buffer),
          stdout: clean(stdout.buffer + help)
        };
      } finally {
        writeSpy.mockRestore();
      }
    }

    it.each([
      [
        ['vm', '--help'],
        ['tir', 'vm', '--help']
      ],
      [
        ['help', 'vm', 'list'],
        ['tir', 'vm', 'list', '--help']
      ],
      [
        ['--json', 'vm', 'list'],
        ['--json', 'tir', 'vm', 'list']
      ],
      [
        ['vm', 'lst'],
        ['tir', 'vm', 'lst']
      ]
    ])('runs %j as %j', async (short, long) => {
      expect(await output(short)).toEqual(await output(long));
    });

    it('keeps the top-level configure, not tir configure', async () => {
      const { stdout } = await output(['configure', '--help']);
      expect(stdout).toContain('Usage: e2ectl configure ');
    });

    it('lists the TIR commands as its own in the top-level help', async () => {
      const { stdout } = await output(['--help']);
      const list = stdout.slice(stdout.indexOf('Commands:'));
      expect(list).toMatch(/^ {2}vm {2,}Manage TIR virtual machines/m);
      expect(list).not.toMatch(/^ {2}tir\b/m);
      expect(list).toMatch(/^ {2}myaccount {2,}/m);
    });
  });

  it('lists container and not instance in tir --help', async () => {
    const { runtime, stderr } = createRuntimeFixture();
    const writeSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);

    try {
      const exitCode = await runCli(
        ['node', CLI_COMMAND_NAME, 'tir', '--help'],
        runtime,
        stderr
      );

      const output = writeSpy.mock.calls.map((call) => call[0]).join('');
      expect(exitCode).toBe(0);
      expect(stderr.buffer).toBe('');
      expect(output).toContain('container');
      expect(output).not.toContain('instance');
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('prints the moved hint for tir instance --help', async () => {
    const { runtime, stderr, stdout } = createRuntimeFixture();

    const exitCode = await runCli(
      ['node', CLI_COMMAND_NAME, 'tir', 'instance', '--help'],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stdout.buffer).toBe('');
    expect(stderr.buffer).toContain('instance is now "e2ectl container');
  });

  it('runs container help for a child command', async () => {
    const { runtime, stderr } = createRuntimeFixture();
    const writeSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);

    try {
      const exitCode = await runCli(
        ['node', CLI_COMMAND_NAME, 'tir', 'container', 'help', 'get'],
        runtime,
        stderr
      );

      expect(exitCode).toBe(0);
      expect(stderr.buffer).toBe('');
      expect(writeSpy).toHaveBeenCalledWith(
        expect.stringContaining('Usage: e2ectl container get')
      );
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('formats invalid node ids through the same CLI contract', async () => {
    const { runtime, stderr, stdout } = createRuntimeFixture();

    const exitCode = await runCli(
      ['node', CLI_COMMAND_NAME, 'myaccount', 'node', 'get', 'node-abc'],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stdout.buffer).toBe('');
    expect(stderr.buffer).toBe(
      'Error: Node ID must be numeric.\n\nNext step: Pass the numeric node id as the first argument.\n'
    );
  });

  it('formats non-interactive delete confirmation failures through the same CLI contract', async () => {
    const { runtime, stderr, stdout } = createRuntimeFixture({
      isInteractive: false
    });

    const exitCode = await runCli(
      ['node', CLI_COMMAND_NAME, 'myaccount', 'node', 'delete', '101'],
      runtime,
      stderr
    );

    expect(exitCode).toBe(2);
    expect(stdout.buffer).toBe('');
    expect(stderr.buffer).toBe(
      'Error: Deleting a node requires confirmation in an interactive terminal.\n\nNext step: Re-run the command with --force to skip the prompt.\n'
    );
  });

  it('treats symlinked entrypoints as the same file for npm-linked installs', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'e2ectl-app-link-'));
    const actualPath = fileURLToPath(import.meta.url);
    const symlinkPath = path.join(root, 'linked-index-test.ts');

    await symlink(actualPath, symlinkPath);

    expect(pathsReferToSameFile(symlinkPath, actualPath)).toBe(true);
  });

  it('compares unresolved paths when realpath lookup fails', () => {
    const missingPath = path.join(
      os.tmpdir(),
      'e2ectl-missing-entrypoint-for-test.js'
    );

    expect(pathsReferToSameFile(missingPath, missingPath)).toBe(true);
  });
});
