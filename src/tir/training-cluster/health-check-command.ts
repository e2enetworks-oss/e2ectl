import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import {
  healthCheckNoChangeNote,
  renderHealthCheckResult
} from './health-check-formatter.js';
import { WEEKDAYS } from './health-check-items.js';
import { PRESET_NAMES } from './health-check-selection.js';
import {
  HEALTH_CHECK_DEFAULT_WAIT_TIMEOUT,
  TirHealthCheckService
} from './health-check-service.js';
import type { TirHealthCheckCommandResult } from './health-check-types.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';

const FORCE_HELP = 'Skip the confirmation prompt.';
const CHECK_HELP =
  'Check to run, as <check> or <check>:<duration>, with a name and duration from health-check list. Repeat for more.';
const LOAD_HELP =
  'The checks drive every GPU to its power limit and run as low-priority jobs: a job you submit to a node stops the checks on it.';

type Service = TirHealthCheckService;
type Handler<TOptions> = (
  clusterId: string,
  options: TOptions
) => Promise<TirHealthCheckCommandResult>;
type On = <TOptions>(target: Command, handler: Handler<TOptions>) => void;

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function buildHealthCheckCommand(
  runtime: CliRuntime,
  dependencies: TirTrainingClusterServiceDependencies
): Command {
  const service = new TirHealthCheckService(dependencies);
  const command = new Command('health-check').description(
    "Test the GPUs, memory and links of a training cluster's nodes, now or on a schedule, and see each node's last result. GPU clusters only."
  );
  const write = (
    result: TirHealthCheckCommandResult,
    commandInstance: Command
  ): void => {
    const json =
      commandInstance.optsWithGlobals<{ json?: boolean }>().json ?? false;
    const note = healthCheckNoChangeNote(result);
    if (note !== undefined) {
      runtime.stderr.write(`${note}\n`);
    }
    // --json carries warnings in the document; people read them here.
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderHealthCheckResult(result, json));
  };
  // Adds the context flags and runs the handler, for every command here.
  const on: On = (target, handler) => {
    // health-check list has no clusters, so say which list does.
    target.registeredArguments[0]!.description = `From \`${formatTirCommand('training-cluster list')}\`.`;
    addTirContextOptions(target).action(
      async (
        clusterId: string,
        options: Parameters<typeof handler>[1],
        commandInstance: Command
      ) => {
        write(await handler(clusterId, options), commandInstance);
      }
    );
  };

  addTirContextOptions(
    command
      .command('list')
      .description(
        'List the checks you can run, the nodes and durations each takes, and the presets that group them.'
      )
  ).action(
    async (
      options: Parameters<Service['list']>[0],
      commandInstance: Command
    ) => {
      write(await service.list(options), commandInstance);
    }
  );
  command.addCommand(buildRunCommand(service, on));
  command.addCommand(buildNodeCommand(service, on));
  command.addCommand(buildScheduleCommand(service, on));
  return command;
}

function buildRunCommand(service: Service, on: On): Command {
  const run = new Command('run').description(
    'Health check runs. Several can be in progress at once, on different nodes.'
  );
  on(
    run
      .command('list <clusterId>')
      .description('List the runs in progress and how far each is.'),
    (id, options: Parameters<Service['runList']>[1]) =>
      service.runList(id, options)
  );
  on(
    run
      .command('get <clusterId>')
      .description("Show a run and each node's results.")
      .requiredOption(
        '--run-id <id>',
        'Run id (health-check run list, or health-check node list for a finished run).'
      ),
    (id, options: Parameters<Service['runGet']>[1]) =>
      service.runGet(id, options)
  );
  on(
    addChoiceOptions(
      run
        .command('start <clusterId>')
        .description(
          `Run health checks on idle nodes of a running cluster. Asks first. ${LOAD_HELP}`
        )
        .requiredOption(
          '--node-name <node>',
          'Node to check, like slinky-0 or slinky-[0-3]; ALL for every node not being checked already. Repeat for more.',
          collect
        )
    )
      .option(
        '--wait',
        'Wait until the run finishes, then show its results. A failed check is a result, not an error: read the status.'
      )
      .option(
        '--wait-timeout <duration>',
        'How long --wait waits, like 30s, 10m or 1h30m.',
        HEALTH_CHECK_DEFAULT_WAIT_TIMEOUT
      )
      .option('--force', FORCE_HELP)
      .addHelpText(
        'after',
        `\nExamples:\n  ${formatTirCommand('training-cluster health-check run start 501 --node-name ALL --wait')}\n  ${formatTirCommand('training-cluster health-check run start 501 --node-name slinky-0 --check nvlink_p2p --check gpu_burn')}\n`
      ),
    (id, options: Parameters<Service['runStart']>[1]) =>
      service.runStart(id, options)
  );
  on(
    run
      .command('stop <clusterId>')
      .description(
        'Cancel a run in progress. Asks first. Results already in are kept. Cancelling the checks of a new cluster makes it Running right away.'
      )
      .requiredOption('--run-id <id>', 'Run id (health-check run list).')
      .option('--force', FORCE_HELP),
    (id, options: Parameters<Service['runStop']>[1]) =>
      service.runStop(id, options)
  );
  return run;
}

function buildNodeCommand(service: Service, on: On): Command {
  const node = new Command('node').description(
    'The last health check result of each node.'
  );
  on(
    node
      .command('list <clusterId>')
      .description("List the nodes with each one's last result."),
    (id, options: Parameters<Service['nodeList']>[1]) =>
      service.nodeList(id, options)
  );
  on(
    node
      .command('get <clusterId>')
      .description("Show every check of a node's last run.")
      .requiredOption(
        '--node-name <node>',
        'Node, like slinky-0 (health-check node list).'
      ),
    (id, options: Parameters<Service['nodeGet']>[1]) =>
      service.nodeGet(id, options)
  );
  return node;
}

function buildScheduleCommand(service: Service, on: On): Command {
  const schedule = new Command('schedule').description(
    "The cluster's health check schedule; a cluster can have one. Times are IST. Nodes that are busy at that time are skipped."
  );
  schedule.helpCommand('help [command]', 'Show help for a schedule command');
  on(
    schedule
      .command('get <clusterId>')
      .description('Show the schedule and its next run.'),
    (id, options: Parameters<Service['scheduleGet']>[1]) =>
      service.scheduleGet(id, options)
  );
  on(
    addScheduleOptions(
      schedule
        .command('create <clusterId>')
        .description(
          `Check nodes of a running cluster every day, week or month. Asks first. ${LOAD_HELP}`
        )
        .requiredOption('--node-name <node>', NODE_HELP, collect),
      true
    ).addHelpText(
      'after',
      `\nExample:\n  ${formatTirCommand('training-cluster health-check schedule create 501 --node-name ALL --frequency weekly --day-of-week sunday --hour 2')}\n`
    ),
    (id, options: Parameters<Service['scheduleCreate']>[1]) =>
      service.scheduleCreate(id, options)
  );
  on(
    addScheduleOptions(
      schedule
        .command('update <clusterId>')
        .description(
          'Change the schedule. A flag left out keeps its current value. Asks first unless the schedule is paused.'
        )
        .option(
          '--node-name <node>',
          `${NODE_HELP} Replaces the list.`,
          collect
        ),
      false
    ),
    (id, options: Parameters<Service['scheduleUpdate']>[1]) =>
      service.scheduleUpdate(id, options)
  );
  on(
    schedule
      .command('enable <clusterId>')
      .description('Turn a paused schedule back on. Asks first.')
      .option('--force', FORCE_HELP),
    (id, options: Parameters<Service['scheduleEnable']>[1]) =>
      service.scheduleEnable(id, options)
  );
  on(
    schedule
      .command('disable <clusterId>')
      .description('Pause the schedule. A run already in progress carries on.'),
    (id, options: Parameters<Service['scheduleDisable']>[1]) =>
      service.scheduleDisable(id, options)
  );
  on(
    schedule
      .command('delete <clusterId>')
      .description(
        'Delete the schedule. Asks first. A run already in progress carries on, and past results stay.'
      )
      .option('--force', FORCE_HELP),
    (id, options: Parameters<Service['scheduleDelete']>[1]) =>
      service.scheduleDelete(id, options)
  );
  return schedule;
}

const NODE_HELP =
  'Node to check, like slinky-0 or slinky-[0-3]; ALL for every node, nodes added later included. Repeat for more.';

function addChoiceOptions(command: Command, defaults = true): Command {
  return command
    .addOption(
      new Option(
        '--preset <preset>',
        `Group of checks to run (health-check list)${defaults ? ' (default: standard)' : ''}.`
      ).choices(PRESET_NAMES)
    )
    .option(
      '--check <check>',
      `${CHECK_HELP} Use it instead of --preset.`,
      collect
    );
}

function addScheduleOptions(command: Command, create: boolean): Command {
  const standard = (value: string): string =>
    create ? ` (default: ${value})` : '';
  return addChoiceOptions(
    command
      .addOption(
        new Option(
          '--frequency <frequency>',
          `How often to check${standard('daily')}.`
        ).choices(['daily', 'weekly', 'monthly'])
      )
      .option(
        '--hour <hour>',
        `Hour to start, 0 to 23, in IST${standard('2')}.`
      )
      .addOption(
        new Option(
          '--day-of-week <day>',
          `Day of a weekly schedule${standard('monday')}.`
        ).choices(WEEKDAYS)
      )
      .option(
        '--day-of-month <day>',
        `Day of a monthly schedule, 1 to 28${standard('1')}.`
      ),
    create
  ).option('--force', FORCE_HELP);
}
