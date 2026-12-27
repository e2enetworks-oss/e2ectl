import { existsSync } from 'node:fs';
import path from 'node:path';

import { codexMcp, mcpByCommand, mcpInJsonFile, opencodeMcp } from './mcp.js';
import type { Agent, AgentId, SetupSystem } from './types.js';

// The folder most agents share. Claude Code only reads its own.
export function sharedSkillsFolder(system: SetupSystem): string {
  return path.join(system.home, '.agents', 'skills');
}

// An agent's own folder, which some people move with an environment variable.
function folderFrom(envVar: string, ...defaultPath: string[]) {
  return (system: SetupSystem): string =>
    system.env[envVar]?.trim() || path.join(system.home, ...defaultPath);
}

const claudeFolder = folderFrom('CLAUDE_CONFIG_DIR', '.claude');
const codexFolder = folderFrom('CODEX_HOME', '.codex');
const copilotFolder = folderFrom('COPILOT_HOME', '.copilot');

function cursorFolder(system: SetupSystem): string {
  return path.join(system.home, '.cursor');
}

function opencodeFolder(system: SetupSystem): string {
  return path.join(
    folderFrom('XDG_CONFIG_HOME', '.config')(system),
    'opencode'
  );
}

export const AGENTS: readonly Agent[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    programs: ['claude'],
    configFolder: claudeFolder,
    skillsFolder: (system) => path.join(claudeFolder(system), 'skills'),
    mcp: mcpByCommand(
      'claude',
      // Beside ~/.claude by default, but inside the folder when it is moved.
      (system) =>
        path.join(
          system.env.CLAUDE_CONFIG_DIR?.trim() || system.home,
          '.claude.json'
        ),
      ({ name, url }) => [
        'mcp',
        'add',
        '--transport',
        'http',
        '--scope',
        'user',
        name,
        url
      ],
      ({ name }) => ['mcp', 'remove', '--scope', 'user', name]
    )
  },
  {
    id: 'codex',
    name: 'Codex',
    programs: ['codex'],
    configFolder: codexFolder,
    skillsFolder: sharedSkillsFolder,
    mcp: codexMcp
  },
  {
    id: 'cursor',
    name: 'Cursor',
    programs: ['cursor', 'cursor-agent'],
    configFolder: cursorFolder,
    skillsFolder: sharedSkillsFolder,
    mcp: mcpInJsonFile(
      (system) => path.join(cursorFolder(system), 'mcp.json'),
      'url'
    )
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    programs: ['opencode'],
    configFolder: opencodeFolder,
    skillsFolder: sharedSkillsFolder,
    mcp: opencodeMcp((system) =>
      ['opencode.json', 'opencode.jsonc'].map((name) =>
        path.join(opencodeFolder(system), name)
      )
    )
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot CLI',
    programs: ['copilot'],
    configFolder: copilotFolder,
    skillsFolder: sharedSkillsFolder,
    mcp: mcpByCommand(
      'copilot',
      (system) => path.join(copilotFolder(system), 'mcp-config.json'),
      ({ name, url }) => ['mcp', 'add', '--transport', 'http', name, url],
      ({ name }) => ['mcp', 'remove', name]
    )
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    programs: ['agy', 'antigravity'],
    configFolder: (system) => path.join(system.home, '.gemini', 'antigravity'),
    skillsFolder: sharedSkillsFolder,
    mcp: mcpInJsonFile(
      (system) =>
        path.join(system.home, '.gemini', 'config', 'mcp_config.json'),
      'serverUrl'
    )
  }
];

export const AGENT_IDS: readonly AgentId[] = AGENTS.map((agent) => agent.id);

export function findInstalledAgents(system: SetupSystem): Agent[] {
  return AGENTS.filter(
    (agent) =>
      agent.programs.some((program) => system.hasProgram(program)) ||
      existsSync(agent.configFolder(system))
  );
}

// Skills folders that earlier installers wrote to. Agents still read them,
// so an old copy there would be used beside, or instead of, the new one.
export function olderSkillsFolders(system: SetupSystem): string[] {
  return [
    path.join(codexFolder(system), 'skills'),
    path.join(cursorFolder(system), 'skills'),
    path.join(opencodeFolder(system), 'skills')
  ];
}
