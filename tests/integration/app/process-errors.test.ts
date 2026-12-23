import { runBuiltCli } from '../../helpers/process.js';

describe('built CLI errors', () => {
  it('formats missing required options through the CLI contract', async () => {
    const result = await runBuiltCli([
      'myaccount',
      'node',
      'create',
      '--plan',
      'plan-123'
    ]);

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      "Error: required option '--name <name>' not specified\n\nNext step: Run the command again with --help for usage.\n"
    );
  });

  it('tells people who type an old command where it moved', async () => {
    const result = await runBuiltCli(['node', 'list']);

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      'Error: Unknown command "node".\n\nNext step: MyAccount commands start with "myaccount". Did you mean "e2ectl myaccount node list"?\n'
    );
  });

  it('formats invalid node ids through the CLI contract', async () => {
    const result = await runBuiltCli(['myaccount', 'node', 'get', 'node-abc']);

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      'Error: Node ID must be numeric.\n\nNext step: Pass the numeric node id as the first argument.\n'
    );
  });

  it('formats non-interactive delete confirmation failures through the CLI contract', async () => {
    const result = await runBuiltCli(['myaccount', 'node', 'delete', '101']);

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      'Error: Deleting a node requires confirmation in an interactive terminal.\n\nNext step: Re-run the command with --force to skip the prompt.\n'
    );
  });

  it('under --json, a command group without a command is a usage error, not help', async () => {
    const result = await runBuiltCli(['--json', 'myaccount', 'node']);

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    const { error } = JSON.parse(result.stderr) as {
      error: { code: string; details: string[]; next_step: string };
    };
    expect(error.code).toBe('COMMAND_REQUIRED');
    expect(error.details[0]).toMatch(/^Commands: os, plan, list, create, /);
    expect(error.details[0]).not.toContain('help');
    expect(error.next_step).toBe(
      'Run e2ectl myaccount node --help to see the commands.'
    );
  });

  it('suggests the nearest product inside a platform for a typo', async () => {
    const result = await runBuiltCli(['myaccount', 'nod', 'list']);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: Unknown command "nod".\n\nNext step: Did you mean "e2ectl myaccount node"? Run e2ectl myaccount --help to see the commands.\n'
    );
  });

  it('suggests the moved product for a typo of an old top-level command', async () => {
    const result = await runBuiltCli(['nod', 'list']);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: Unknown command "nod".\n\nNext step: MyAccount commands start with "myaccount". Did you mean "e2ectl myaccount node list"?\n'
    );
  });

  it('prefers a near top-level command over a moved product', async () => {
    const result = await runBuiltCli(['profle']);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      'Error: Unknown command "profle".\n\nNext step: Did you mean "e2ectl profile"? Run e2ectl --help to see the commands.\n'
    );
  });
});
