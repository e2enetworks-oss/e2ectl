import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Command } from 'commander';

import type { CliRuntime } from '../../../src/app/runtime.js';
import { buildSetupCommand } from '../../../src/setup/index.js';
import { createTestRuntime, MemoryWriter } from '../../helpers/runtime.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

let tempHome: TempHome;
let stdout: MemoryWriter;
let stderr: MemoryWriter;

beforeEach(async () => {
  tempHome = await createTempHome();
  stdout = new MemoryWriter();
  stderr = new MemoryWriter();
  await mkdir(path.join(tempHome.path, '.cursor'));
  await mkdir(path.join(tempHome.path, '.gemini/antigravity'), {
    recursive: true
  });
});

afterEach(async () => {
  await tempHome.cleanup();
});

async function run(
  args: string[],
  overrides: Partial<CliRuntime> = {}
): Promise<void> {
  const runtime = createTestRuntime({
    isInteractive: true,
    stderr,
    stdout,
    ...overrides
  });
  const program = new Command().option('--json').exitOverride();
  program.addCommand(
    buildSetupCommand(runtime, {
      env: {},
      hasProgram: () => false,
      home: tempHome.path,
      now: () => new Date('2026-12-28T10:30:00Z'),
      run: () => Promise.reject(new Error('no program should run'))
    })
  );
  await program.parseAsync(['node', 'e2ectl', ...args]);
}

const isInstalled = async (relativePath: string): Promise<boolean> =>
  await access(path.join(tempHome.path, relativePath)).then(
    () => true,
    () => false
  );

describe('setup agent', () => {
  it('asks which agents, shows the plan, and asks before the change', async () => {
    const prompt = vi
      .fn<CliRuntime['prompt']>()
      .mockResolvedValueOnce('7')
      .mockResolvedValueOnce('1');
    const confirm = vi.fn<CliRuntime['confirm']>(() => Promise.resolve(true));

    await run(['setup', 'agent'], { confirm, prompt });

    expect(stderr.buffer).toContain('1) Cursor\n  2) Antigravity');
    expect(stderr.buffer).toContain('Type the numbers from the list');
    expect(stderr.buffer).toContain('Add MCP servers in Cursor');
    expect(confirm).toHaveBeenCalledWith('Make these changes?');
    expect(stdout.buffer).toContain('Finished.');
    expect(await isInstalled('.cursor/mcp.json')).toBe(true);
    expect(await isInstalled('.gemini/config')).toBe(false);
  });

  it('changes nothing when the answer is no', async () => {
    await expect(
      run(['setup', 'agent'], { confirm: () => Promise.resolve(false) })
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(await isInstalled('.agents')).toBe(false);
  });

  it('needs --yes when nobody can answer', async () => {
    await expect(
      run(['setup', 'agent'], { isInteractive: false })
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(await isInstalled('.agents')).toBe(false);
  });

  it('only looks with --dry-run', async () => {
    await run(['setup', 'agent', '--dry-run'], { isInteractive: false });

    expect(stdout.buffer).toContain('Nothing was changed');
    expect(await isInstalled('.agents')).toBe(false);
  });

  it('leaves the MCP servers alone with --no-mcp', async () => {
    await run(['setup', 'agent', '--yes', '--no-mcp']);

    expect(await isInstalled('.agents/skills/use-e2e-cloud/SKILL.md')).toBe(
      true
    );
    expect(await isInstalled('.cursor/mcp.json')).toBe(false);
  });

  it('does not ask when there is nothing to change', async () => {
    await run(['setup', 'agent', '--yes']);
    const confirm = vi.fn<CliRuntime['confirm']>();

    await run(['setup', 'agent'], { confirm });

    expect(confirm).not.toHaveBeenCalled();
    expect(stdout.buffer).toContain('Nothing needed changing.');
  });

  it('fails when a change could not be made, and says what was done', async () => {
    await writeFile(path.join(tempHome.path, '.cursor/mcp.json'), 'not json');

    await expect(
      run(['setup', 'agent', '--agent', 'cursor', '--yes'])
    ).rejects.toMatchObject({
      code: 'AGENT_SETUP_INCOMPLETE',
      details: [
        expect.stringContaining('Failed: MCP servers in Cursor'),
        expect.stringContaining('Added skill')
      ],
      exitCode: 1
    });
  });

  it('shows the status, and removes everything again', async () => {
    await run(['setup', 'agent', '--yes']);
    await run(['setup', 'agent', '--status']);
    expect(stdout.buffer).toMatch(
      /Cursor: skill \d+\.\d+\.\d+; e2e-docs added; e2e-pricing added/
    );

    await run(['setup', 'agent', '--remove', '--yes']);
    expect(await isInstalled('.agents/skills/use-e2e-cloud')).toBe(false);

    await run(['setup', 'agent', '--remove', '--yes']);
    expect(stdout.buffer).toContain('Nothing to remove.');
  });

  it('prints JSON', async () => {
    await run(['--json', 'setup', 'agent', '--agent', 'cursor', '--yes']);

    expect(JSON.parse(stdout.buffer)).toMatchObject({
      action: 'setup',
      dry_run: false,
      steps: [
        { agents: ['cursor'], item: 'use-e2e-cloud', status: 'done' },
        { item: 'e2e-docs', status: 'done' },
        { item: 'e2e-pricing', status: 'done' }
      ]
    });
  });
});
