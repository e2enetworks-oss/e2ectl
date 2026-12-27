import os from 'node:os';
import path from 'node:path';

import { formatCliCommand } from '../app/metadata.js';
import { stableStringify, type JsonValue } from '../core/json.js';
import type {
  AgentStatus,
  McpState,
  SetupChangeResult,
  SetupResult,
  SetupStatusResult,
  SetupStep
} from './types.js';

const ACTION_WORDS: Record<
  SetupStep['action'],
  { done: string; planned: string }
> = {
  add: { done: 'Added', planned: 'Add' },
  'by-hand': { done: 'To do', planned: 'To do' },
  keep: { done: 'No change to', planned: 'No change to' },
  'move-to-backup': { done: 'Moved away old', planned: 'Move away old' },
  remove: { done: 'Removed', planned: 'Remove' },
  update: { done: 'Updated', planned: 'Update' }
};

const MCP_WORDS: Record<McpState, string> = {
  different: 'another address',
  missing: 'not added',
  same: 'added'
};

export function renderSetupResult(result: SetupResult, json: boolean): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }
  return result.action === 'status'
    ? renderStatus(result)
    : renderChanges(result);
}

export function describeSteps(steps: SetupStep[]): string[] {
  return joinServers(steps).map((step) =>
    describeStep(step).replaceAll(`${os.homedir()}${path.sep}`, '~/')
  );
}

// One line for each agent: its servers nearly always share one outcome.
function joinServers(steps: SetupStep[]): SetupStep[] {
  const joined: SetupStep[] = [];
  for (const step of steps) {
    const last = joined.at(-1);
    if (
      last?.kind === 'mcp' &&
      step.kind === 'mcp' &&
      last.target === step.target &&
      last.action === step.action &&
      last.status === step.status &&
      last.note === step.note
    ) {
      joined[joined.length - 1] = {
        ...last,
        item: `${last.item}, ${step.item}`
      };
    } else {
      joined.push(step);
    }
  }
  return joined;
}

export function listLines(lines: string[]): string {
  return lines.map((line) => `  ${line}\n`).join('');
}

function describeStep(step: SetupStep): string {
  const words = ACTION_WORDS[step.action];
  const word =
    step.status === 'failed'
      ? 'Failed:'
      : step.status === 'planned'
        ? words.planned
        : words.done;
  const what =
    step.kind === 'skill'
      ? `skill ${step.target}`
      : `MCP servers in ${step.target}: ${step.item}`;
  return `${word} ${what}${step.note === undefined ? '' : ` (${step.note})`}`;
}

function renderChanges(result: SetupChangeResult): string {
  if (result.steps.length === 0) {
    return 'Nothing to remove.\n';
  }
  const list = listLines(describeSteps(result.steps));
  if (result.dry_run) {
    return `This would happen. Nothing was changed.\n${list}`;
  }
  if (result.steps.every((step) => step.status === 'unchanged')) {
    return `Nothing needed changing.\n${list}`;
  }
  return `Finished.\n${list}Start a new session in your agents to use the change.\n`;
}

function renderStatus(result: SetupStatusResult): string {
  if (result.agents.length === 0) {
    return 'No coding agent was found on this computer.\n';
  }
  const lines = result.agents.map((agent) =>
    describeAgent(agent, result.latest_skill_version)
  );
  return `${lines.join('\n')}\n\nSet up or update: ${formatCliCommand('setup agent')}\n`;
}

function describeAgent(agent: AgentStatus, latestVersion: string): string {
  const skill =
    agent.skill_version === null
      ? 'not installed'
      : agent.skill_version === latestVersion
        ? agent.skill_version
        : `${agent.skill_version} (${latestVersion} is available)`;
  const servers = Object.entries(agent.mcp).map(
    ([name, state]) => `${name} ${MCP_WORDS[state]}`
  );
  return `${agent.name}: skill ${skill}; ${servers.join('; ')}`;
}
