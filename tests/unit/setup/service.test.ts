import { access, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { AgentSetupService } from '../../../src/setup/service.js';
import {
  BUNDLED_SKILL_FOLDER,
  isLatestSkill
} from '../../../src/setup/skill.js';
import type {
  AgentId,
  PlannedStep,
  SetupStep,
  SetupSystem
} from '../../../src/setup/types.js';
import { createTempHome, readFileMode } from '../../helpers/temp-home.js';

const DOCS_URL = 'https://docs.e2enetworks.com/mcp/docs';
const PRICING_URL = 'https://docs.e2enetworks.com/mcp/pricing';

let home: string;
let cleanUp: () => Promise<void>;
let programs: string[];
let run: ReturnType<typeof vi.fn<SetupSystem['run']>>;
let env: NodeJS.ProcessEnv;

beforeEach(async () => {
  const tempHome = await createTempHome();
  home = tempHome.path;
  cleanUp = () => tempHome.cleanup();
  programs = [];
  env = {};
  run = vi.fn<SetupSystem['run']>(() => Promise.resolve(''));
});

afterEach(async () => {
  await cleanUp();
});

function service(): AgentSetupService {
  return new AgentSetupService({
    env,
    hasProgram: (name) => programs.includes(name),
    home,
    now: () => new Date('2026-12-28T10:30:00Z'),
    run
  });
}

async function setUp(...agents: AgentId[]): Promise<SetupStep[]> {
  const setup = service();
  return await setup.apply(await setup.planSetup({ agents, mcp: true }));
}

async function takeOut(...agents: AgentId[]): Promise<SetupStep[]> {
  const setup = service();
  return await setup.apply(await setup.planRemove({ agents, mcp: true }));
}

async function write(relativePath: string, text: string): Promise<void> {
  const filePath = path.join(home, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, text);
}

const read = (relativePath: string): Promise<string> =>
  readFile(path.join(home, relativePath), 'utf8');
const readJson = async (relativePath: string): Promise<unknown> =>
  JSON.parse(await read(relativePath));
const isGone = async (relativePath: string): Promise<boolean> =>
  await access(path.join(home, relativePath)).then(
    () => false,
    () => true
  );
const summary = (steps: SetupStep[]): string[] =>
  steps.map((step) => `${step.kind} ${step.action} ${step.status}`);

const SHARED = '.agents/skills/use-e2e-cloud';
const BACKUPS = '.e2e/backups/2026-12-28T10-30-00';

describe('finding agents', () => {
  it('finds an agent by its program or by its folder', async () => {
    programs = ['claude'];
    await mkdir(path.join(home, '.cursor'));

    const found = service().installedAgents();

    expect(found.map((agent) => agent.id)).toEqual(['claude-code', 'cursor']);
  });

  it('refuses to go on with no agent', async () => {
    await expect(setUp()).rejects.toMatchObject({
      code: 'NO_AGENTS_FOUND',
      exitCode: 2
    });
  });
});

describe('the skill', () => {
  it('is copied once for the agents that share a folder', async () => {
    programs = ['codex'];

    const steps = await setUp('codex', 'cursor');

    expect(steps[0]).toMatchObject({
      action: 'add',
      agents: ['codex', 'cursor'],
      status: 'done'
    });
    expect(await isLatestSkill(path.join(home, SHARED))).toBe(true);
    expect(await isGone('.claude/skills/use-e2e-cloud')).toBe(true);
  });

  it('is replaced when it differs, and the old copy is kept', async () => {
    await write(`${SHARED}/SKILL.md`, 'my own e2ectl notes');

    const steps = await setUp('cursor');

    expect(steps[0]).toMatchObject({ action: 'update', status: 'done' });
    expect(await isLatestSkill(path.join(home, SHARED))).toBe(true);
    expect(await read(`${BACKUPS}/${SHARED}/SKILL.md`)).toBe(
      'my own e2ectl notes'
    );
    expect(await readFileMode(path.join(home, '.e2e/backups'))).toBe(0o700);
  });

  it('moves away copies from earlier installers, under both names', async () => {
    await write('.codex/skills/use-e2e-cloud/SKILL.md', 'old e2ectl');
    await write('.cursor/skills/use-e2e/SKILL.md', 'older e2ectl');
    await write('.config/opencode/skills/use-e2e-cloud/SKILL.md', 'old e2ectl');

    await setUp('cursor');

    expect(await isGone('.codex/skills/use-e2e-cloud')).toBe(true);
    expect(await isGone('.cursor/skills/use-e2e')).toBe(true);
    expect(await isGone('.config/opencode/skills/use-e2e-cloud')).toBe(true);
    expect(await read(`${BACKUPS}/.cursor/skills/use-e2e/SKILL.md`)).toBe(
      'older e2ectl'
    );
  });

  it("leaves other agents' old copies when only Claude Code is set up", async () => {
    programs = ['claude'];
    await write('.codex/skills/use-e2e-cloud/SKILL.md', 'old e2ectl');

    await setUp('claude-code');

    expect(await isGone('.codex/skills/use-e2e-cloud')).toBe(false);
  });

  it('keeps the new copy when skills folders are linked together', async () => {
    await write(`${SHARED}/SKILL.md`, 'old e2ectl');
    await mkdir(path.join(home, '.codex'));
    await symlink(
      path.join(home, '.agents/skills'),
      path.join(home, '.codex/skills')
    );

    await setUp('cursor');

    expect(await isLatestSkill(path.join(home, SHARED))).toBe(true);
  });

  it("leaves someone else's skill with the same name", async () => {
    await write('.cursor/skills/use-e2e/SKILL.md', 'browser test helper');

    await setUp('cursor');

    expect(await read('.cursor/skills/use-e2e/SKILL.md')).toBe(
      'browser test helper'
    );
  });

  it('replaces a link without touching the folder it points to', async () => {
    await write('work/skill/SKILL.md', 'e2ectl skill being written');
    await mkdir(path.join(home, '.agents/skills'), { recursive: true });
    await symlink(path.join(home, 'work/skill'), path.join(home, SHARED));

    await setUp('cursor');

    expect(await read('work/skill/SKILL.md')).toBe(
      'e2ectl skill being written'
    );
    expect(await isLatestSkill(path.join(home, SHARED))).toBe(true);
  });

  it('follows CLAUDE_CONFIG_DIR', async () => {
    env = { CLAUDE_CONFIG_DIR: path.join(home, 'work-claude') };
    programs = ['claude'];

    await setUp('claude-code');

    expect(
      await isLatestSkill(path.join(home, 'work-claude/skills/use-e2e-cloud'))
    ).toBe(true);
    expect(await isGone('.claude')).toBe(true);
  });
});

describe('MCP servers', () => {
  it("are added with the agent's own command", async () => {
    programs = ['claude', 'copilot', 'opencode'];

    await setUp('claude-code', 'copilot', 'opencode');

    const commands = run.mock.calls.map(
      ([program, args]) => `${program} ${args.join(' ')}`
    );
    expect(commands).toEqual([
      `claude mcp add --transport http --scope user e2e-docs ${DOCS_URL}`,
      `claude mcp add --transport http --scope user e2e-pricing ${PRICING_URL}`,
      `opencode mcp add e2e-docs --global --url ${DOCS_URL}`,
      `opencode mcp add e2e-pricing --global --url ${PRICING_URL}`,
      `copilot mcp add --transport http e2e-docs ${DOCS_URL}`,
      `copilot mcp add --transport http e2e-pricing ${PRICING_URL}`
    ]);
  });

  it('are added to a JSON file beside what is there, with a copy kept', async () => {
    const before = '{"theme":"dark","mcpServers":{"mine":{"command":"x"}}}';
    await write('.cursor/mcp.json', before);

    await setUp('cursor');

    expect(await readJson('.cursor/mcp.json')).toEqual({
      mcpServers: {
        'e2e-docs': { url: DOCS_URL },
        'e2e-pricing': { url: PRICING_URL },
        mine: { command: 'x' }
      },
      theme: 'dark'
    });
    expect(await read(`${BACKUPS}/.cursor/mcp.json`)).toBe(before);
    expect(
      await readFileMode(path.join(home, BACKUPS, '.cursor/mcp.json'))
    ).toBe(0o600);
  });

  it('use the key Antigravity expects', async () => {
    await setUp('antigravity');

    expect(await readJson('.gemini/config/mcp_config.json')).toEqual({
      mcpServers: {
        'e2e-docs': { serverUrl: DOCS_URL },
        'e2e-pricing': { serverUrl: PRICING_URL }
      }
    });
  });

  it('never replace a server of the user with the same name', async () => {
    const mine = '{"mcpServers":{"e2e-docs":{"url":"https://mine.example"}}}';
    await write('.cursor/mcp.json', mine);

    const [, docs] = await setUp('cursor');
    await takeOut('cursor');

    expect(docs).toMatchObject({ action: 'keep', status: 'unchanged' });
    expect(await readJson('.cursor/mcp.json')).toEqual(JSON.parse(mine));
  });

  it('are left out of a file that is not plain JSON, without showing it', async () => {
    await write('.cursor/mcp.json', '{ "token": "made-up-secret", ');

    const steps = await setUp('cursor');

    expect(summary(steps)).toEqual([
      'skill add done',
      'mcp by-hand failed',
      'mcp by-hand failed'
    ]);
    expect(JSON.stringify(steps)).not.toContain('made-up-secret');
    expect(await read('.cursor/mcp.json')).toContain('made-up-secret');
  });

  it('are explained when the program is not installed', async () => {
    const steps = await setUp('codex');

    expect(steps[1]).toMatchObject({
      action: 'by-hand',
      note: `"codex" was not found. Add ${DOCS_URL} in Codex`,
      status: 'unchanged'
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('ask Codex what it has, and add only what is missing', async () => {
    programs = ['codex'];
    run.mockImplementation((_program, args) => {
      if (args[1] !== 'get') {
        return Promise.resolve('');
      }
      return args[2] === 'e2e-docs'
        ? Promise.resolve(JSON.stringify({ transport: { url: DOCS_URL } }))
        : Promise.reject(new Error('Error: No MCP server named x found.'));
    });

    const steps = await setUp('codex');

    expect(summary(steps)).toEqual([
      'skill add done',
      'mcp keep unchanged',
      'mcp add done'
    ]);
  });

  it('carry on with the next agent after one fails', async () => {
    programs = ['claude'];
    run.mockRejectedValue(new Error('claude mcp add: not allowed'));

    const steps = await setUp('claude-code', 'cursor');

    expect(steps.filter((step) => step.status === 'failed')).toHaveLength(2);
    expect(await readJson('.cursor/mcp.json')).toHaveProperty(
      'mcpServers.e2e-docs'
    );
  });

  it('are found and removed in OpenCode, in both places it has used', async () => {
    programs = ['opencode'];
    await write(
      '.config/opencode/opencode.json',
      JSON.stringify({
        mcp: {
          'e2e-pricing': { url: PRICING_URL },
          servers: { 'e2e-docs': { url: DOCS_URL }, mine: { url: 'x' } }
        }
      })
    );

    const added = await setUp('opencode');
    expect(summary(added).slice(1)).toEqual([
      'mcp keep unchanged',
      'mcp keep unchanged'
    ]);

    await takeOut('opencode');
    expect(await readJson('.config/opencode/opencode.json')).toEqual({
      mcp: { servers: { mine: { url: 'x' } } }
    });
  });
});

describe('running it again', () => {
  it('plans no change the second time', async () => {
    await setUp('cursor', 'antigravity');

    const plan: PlannedStep[] = await service().planSetup({
      agents: ['cursor', 'antigravity'],
      mcp: true
    });

    expect(plan.every((planned) => planned.apply === undefined)).toBe(true);
  });

  it('only reads while it plans', async () => {
    await write('.codex/skills/use-e2e-cloud/SKILL.md', 'old e2ectl');

    await service().planSetup({ agents: ['cursor'], mcp: true });

    expect(await isGone('.agents')).toBe(true);
    expect(await isGone('.cursor')).toBe(true);
    expect(await isGone('.codex/skills/use-e2e-cloud')).toBe(false);
  });
});

describe('taking it out', () => {
  it('moves the skill to the backups and removes the servers', async () => {
    await setUp('cursor');

    await takeOut('cursor');

    expect(await isGone(SHARED)).toBe(true);
    expect(await readJson('.cursor/mcp.json')).toEqual({ mcpServers: {} });
  });

  it('keeps the skill while another installed agent uses it', async () => {
    await mkdir(path.join(home, '.codex'));
    await setUp('cursor');

    const [skill] = await takeOut('cursor');

    expect(skill).toMatchObject({
      action: 'keep',
      note: 'also used by Codex'
    });
    expect(await isGone(SHARED)).toBe(false);
  });

  it("uses the agent's own command where there is one", async () => {
    programs = ['claude', 'codex', 'copilot'];
    const servers = JSON.stringify({
      mcpServers: { 'e2e-docs': { url: DOCS_URL } }
    });
    await write('.claude.json', servers);
    await write('.copilot/mcp-config.json', servers);
    run.mockImplementation((program, args) =>
      program === 'codex' && args[2] === 'e2e-pricing'
        ? Promise.reject(new Error('No MCP server named that.'))
        : Promise.resolve(JSON.stringify({ transport: { url: DOCS_URL } }))
    );

    await takeOut('claude-code', 'codex', 'copilot');

    const removals = run.mock.calls
      .map(([program, args]) => `${program} ${args.join(' ')}`)
      .filter((command) => command.includes('remove'));
    expect(removals).toEqual([
      'claude mcp remove --scope user e2e-docs',
      'codex mcp remove e2e-docs',
      'copilot mcp remove e2e-docs'
    ]);
  });

  it('says so when the settings of an agent cannot be read', async () => {
    programs = ['codex'];
    run.mockRejectedValue(new Error('codex: broken config'));

    expect(await takeOut('codex')).toEqual([
      expect.objectContaining({
        note: 'codex: broken config',
        status: 'failed'
      }),
      expect.objectContaining({
        note: 'codex: broken config',
        status: 'failed'
      })
    ]);
  });

  it('leaves the servers of an agent whose program is gone', async () => {
    expect(await takeOut('codex')).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it('has nothing to do when nothing is installed', async () => {
    expect(await takeOut('cursor')).toEqual([]);
  });
});

describe('status', () => {
  it('still answers when nothing is set up or settings are broken', async () => {
    await write('.cursor/mcp.json', 'not json');

    const { agents } = await service().status();

    expect(agents).toEqual([
      expect.objectContaining({
        agent: 'cursor',
        mcp: { 'e2e-docs': 'missing', 'e2e-pricing': 'missing' },
        skill_version: null
      })
    ]);
  });

  it('shows the version and servers of each agent', async () => {
    await write(`${SHARED}/SKILL.md`, 'metadata:\n  version: "0.2.3"\n');
    await write(
      '.cursor/mcp.json',
      `{"mcpServers":{"e2e-docs":{"url":"${DOCS_URL}"},"e2e-pricing":{"url":"x"}}}`
    );
    await mkdir(path.join(home, '.codex'));

    const status = await service().status();

    expect(status.agents).toEqual([
      expect.objectContaining({
        agent: 'codex',
        mcp: { 'e2e-docs': 'missing', 'e2e-pricing': 'missing' }
      }),
      expect.objectContaining({
        agent: 'cursor',
        mcp: { 'e2e-docs': 'same', 'e2e-pricing': 'different' },
        skill_version: '0.2.3'
      })
    ]);
    const bundled = await readFile(
      path.join(BUNDLED_SKILL_FOLDER, 'VERSION'),
      'utf8'
    );
    expect(status.latest_skill_version).toBe(bundled.trim());
  });
});
