import { Command, Option } from 'commander';

import { formatCliCommand } from '../app/metadata.js';
import type { CliRuntime } from '../app/runtime.js';
import { CliError, EXIT_CODES, formatError } from '../core/errors.js';
import { AGENT_IDS } from './agents.js';
import { describeSteps, listLines, renderSetupResult } from './formatter.js';
import { AgentSetupService } from './service.js';
import type {
  Agent,
  AgentId,
  PlannedStep,
  SetupChangeResult,
  SetupResult,
  SetupStep
} from './types.js';

interface SetupAgentOptions {
  agent?: AgentId[];
  dryRun?: boolean;
  mcp: boolean;
  remove?: boolean;
  status?: boolean;
  yes?: boolean;
}

export function buildSetupCommand(runtime: CliRuntime): Command {
  const command = new Command('setup').description(
    'Set up other tools to work with E2E.'
  );
  command.addCommand(buildSetupAgentCommand(runtime));
  command.action(() => {
    command.outputHelp();
  });
  return command;
}

function buildSetupAgentCommand(runtime: CliRuntime): Command {
  return new Command('agent')
    .description(
      'Teach your coding agents to use E2E: adds the E2E skill, and the MCP servers that search the E2E docs and look up prices. Run it again to update.'
    )
    .addOption(
      new Option(
        '--agent <agent...>',
        'Agents to set up (default: those found on this computer).'
      ).choices(AGENT_IDS)
    )
    .option('--no-mcp', 'Leave the MCP servers alone.')
    .option('--yes', 'Do not ask before making the changes.')
    .addOption(
      new Option('--dry-run', 'Show what would change, and stop.').conflicts(
        'yes'
      )
    )
    .addOption(
      new Option('--status', 'Show what is installed.').conflicts([
        'dryRun',
        'remove'
      ])
    )
    .option('--remove', 'Take the skill and the MCP servers out again.')
    .addHelpText(
      'after',
      `\nExamples:\n  ${formatCliCommand('setup agent')}\n  ${formatCliCommand('setup agent --agent claude-code codex --yes')}\n  ${formatCliCommand('setup agent --remove')}\n\nCopies that are replaced or removed are kept in ~/.e2e/backups.\n`
    )
    .action(async (options: SetupAgentOptions, command: Command) => {
      const json = command.optsWithGlobals<{ json?: boolean }>().json ?? false;
      const result = await runSetupAgent(
        runtime,
        new AgentSetupService(runtime.setupSystem),
        options
      );
      runtime.stdout.write(renderSetupResult(result, json));
    });
}

// Asked at the end of `e2ectl configure`, unless an agent is set up already.
// The sign-in is saved by then, so nothing here may make configure fail.
export async function offerAgentSetup(runtime: CliRuntime): Promise<void> {
  const later = `To do it later, run: ${formatCliCommand('setup agent')}\n`;
  try {
    const service = new AgentSetupService(runtime.setupSystem);
    if (!(await service.isFirstSetup())) {
      return;
    }
    const names = service.installedAgents().map((agent) => agent.name);
    const question = `\nTeach your coding agents to use E2E too (${names.join(', ')})?`;
    if (!(await runtime.confirm(question))) {
      runtime.stderr.write(later);
      return;
    }
    const result = await runSetupAgent(runtime, service, { mcp: true });
    runtime.stderr.write(renderSetupResult(result, false));
  } catch (error: unknown) {
    runtime.stderr.write(
      `${formatError(error)}Your sign-in is saved. ${later}`
    );
  }
}

async function runSetupAgent(
  runtime: CliRuntime,
  service: AgentSetupService,
  options: SetupAgentOptions
): Promise<SetupResult> {
  if (options.status === true) {
    return await service.status();
  }

  const asks = options.yes !== true && options.dryRun !== true;
  if (asks && !runtime.isInteractive) {
    throw new CliError('This command asks before it changes your agents.', {
      code: 'CONFIRMATION_REQUIRED',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Add --yes to accept, or --dry-run to only look.'
    });
  }

  const action = options.remove === true ? 'remove' : 'setup';
  const agents =
    options.agent ??
    (await chooseAgents(runtime, service.installedAgents(), asks));
  const request = { agents, mcp: options.mcp };
  const plan =
    action === 'remove'
      ? await service.planRemove(request)
      : await service.planSetup(request);

  if (options.dryRun === true) {
    return { action, dry_run: true, steps: stepsOf(plan) };
  }
  if (asks) {
    await confirmPlan(runtime, plan);
  }
  return finishedResult(action, await service.apply(plan));
}

async function confirmPlan(
  runtime: CliRuntime,
  plan: PlannedStep[]
): Promise<void> {
  if (plan.every((planned) => planned.apply === undefined)) {
    return;
  }
  runtime.stderr.write(`\n${listLines(describeSteps(stepsOf(plan)))}`);
  if (!(await runtime.confirm('Make these changes?'))) {
    throw new CliError('Cancelled. Nothing was changed.', {
      code: 'CANCELLED',
      exitCode: EXIT_CODES.general
    });
  }
}

function finishedResult(
  action: SetupChangeResult['action'],
  steps: SetupStep[]
): SetupChangeResult {
  const failed = steps.filter((step) => step.status === 'failed');
  if (failed.length === 0) {
    return { action, dry_run: false, steps };
  }
  const done = steps.filter((step) => step.status === 'done');
  throw new CliError('Some of the changes could not be made.', {
    code: 'AGENT_SETUP_INCOMPLETE',
    details: describeSteps([...failed, ...done]),
    exitCode: EXIT_CODES.general,
    suggestion:
      'Fix what is named above, then run the same command again. What is already done is not repeated.'
  });
}

function stepsOf(plan: PlannedStep[]): SetupStep[] {
  return plan.map((planned) => planned.step);
}

// A numbered choice, with every agent that was found picked by default.
async function chooseAgents(
  runtime: CliRuntime,
  found: Agent[],
  canAsk: boolean
): Promise<AgentId[]> {
  if (!canAsk || found.length < 2) {
    return found.map((agent) => agent.id);
  }

  for (;;) {
    const menu = found.map((agent, index) => `  ${index + 1}) ${agent.name}\n`);
    runtime.stderr.write(`Coding agents found:\n${menu.join('')}`);
    const answer = await runtime.prompt(
      'Which agents? Numbers separated by commas [all]: '
    );
    const numbers = answer.split(/[\s,]+/).filter((part) => part !== '');
    if (numbers.length === 0 || answer.trim().toLowerCase() === 'all') {
      return found.map((agent) => agent.id);
    }
    const chosen = numbers.map((number) => found[Number(number) - 1]?.id);
    if (chosen.every((id) => id !== undefined)) {
      return chosen;
    }
    runtime.stderr.write('Type the numbers from the list, such as 1,2.\n');
  }
}
