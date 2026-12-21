// What the API returns, as the CLI shows it. Statuses use the console's
// words: a failure that judged nothing is not called failed.
import { toChoices } from './health-check-selection.js';
import type {
  TirHealthCheckApiActiveRun,
  TirHealthCheckApiNode,
  TirHealthCheckApiNodeDetail,
  TirHealthCheckApiResult,
  TirHealthCheckApiRun,
  TirHealthCheckApiRunNode,
  TirHealthCheckApiSchedule,
  TirHealthCheckNodeDetailItem,
  TirHealthCheckNodeItem,
  TirHealthCheckNodeResultItem,
  TirHealthCheckResultItem,
  TirHealthCheckRunDetailItem,
  TirHealthCheckRunItem,
  TirHealthCheckScheduleItem
} from './health-check-types.js';

export const WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday'
];

// Codes that say the check gave no answer, not that the hardware is bad.
const NO_VERDICT_CODES = new Set([
  'job_not_created',
  'job_not_submitted',
  'load_not_applied',
  'no_callback',
  'runner_crashed',
  'tool_missing',
  'tool_timeout',
  'unknown_test',
  'unparseable_output'
]);

export function isFinished(status: string): boolean {
  return ['cancelled', 'completed', 'failed'].includes(status);
}

export function isUnderCheck(node: { status: string | null }): boolean {
  return node.status !== null && !isFinished(node.status);
}

function hasNoVerdict(result: TirHealthCheckApiResult): boolean {
  return (
    result.status === 'failed' &&
    NO_VERDICT_CODES.has(result.output?.error_code ?? '')
  );
}

function resultStatus(result: TirHealthCheckApiResult): string {
  if (hasNoVerdict(result)) {
    return 'no_verdict';
  }
  return result.status === 'completed' ? 'passed' : result.status;
}

// A list has no results, so there only a check that never started is told
// apart from a failure, as in the console.
function nodeStatus(
  node: Pick<TirHealthCheckApiRunNode, 'job_id' | 'status'>,
  results: TirHealthCheckApiResult[]
): string | null {
  switch (node.status) {
    case 'completed':
      return 'passed';
    case 'pending':
      return 'running';
    case 'failed': {
      const failed = results.filter((result) => result.status === 'failed');
      const untested =
        node.job_id === null ||
        (failed.length > 0 && failed.every(hasNoVerdict));
      return untested ? 'could_not_test' : 'failed';
    }
    default:
      return node.status;
  }
}

function toResultItem(
  result: TirHealthCheckApiResult
): TirHealthCheckResultItem {
  return {
    check: result.test_key,
    details: resultDetails(result),
    finished_at: result.finished_at,
    name: result.display_name,
    started_at: result.started_at,
    status: resultStatus(result)
  };
}

function resultDetails(result: TirHealthCheckApiResult): string | null {
  if (!isFinished(result.status)) {
    return result.status === 'running'
      ? 'Still running.'
      : 'Waiting for the checks before it.';
  }
  const text = [result.summary, result.output?.message]
    .map((value) => value?.trim() ?? '')
    .find((value) => value !== '');
  return text ?? null;
}

function toNodeResultItem(
  node: TirHealthCheckApiRunNode
): TirHealthCheckNodeResultItem {
  return {
    node_name: node.alias,
    results: node.results.map(toResultItem),
    slurm_node_name: node.slurm_node_name,
    status: nodeStatus(node, node.results)
  };
}

export function toRunItem(
  run: TirHealthCheckApiActiveRun,
  nodeNames: string[]
): TirHealthCheckRunItem {
  return {
    checks: run.test_keys,
    checks_finished: run.checks_finished,
    checks_total: run.checks_total,
    created_at: run.created_at,
    id: run.id,
    kind: run.trigger,
    node_count: run.node_count,
    node_names: nodeNames,
    status: run.status === 'completed' ? 'passed' : run.status
  };
}

export function toRunDetailItem(
  run: TirHealthCheckApiRun
): TirHealthCheckRunDetailItem {
  const { nodes } = run;
  const results = nodes.flatMap((node) => node.results);
  const items = nodes.map(toNodeResultItem);
  return {
    ...toRunItem(
      {
        ...run,
        checks_finished: results.filter((result) => isFinished(result.status))
          .length,
        checks_total: results.length
      },
      nodes.map((node) => node.alias)
    ),
    nodes: items,
    ...(run.status === 'failed' &&
    !items.some((node) => node.status === 'failed')
      ? { status: 'could_not_test' }
      : {})
  };
}

export function toNodeItem(
  node: TirHealthCheckApiNode,
  results: TirHealthCheckApiResult[] = []
): TirHealthCheckNodeItem {
  const run = node.last_run;
  return {
    last_run:
      run === null
        ? null
        : {
            created_at: run.created_at,
            id: run.id,
            kind: run.trigger
          },
    node_name: node.alias,
    slurm_node_name: node.slurm_node_name,
    status: nodeStatus(node, results)
  };
}

export function toNodeDetailItem(
  node: TirHealthCheckApiNodeDetail
): TirHealthCheckNodeDetailItem {
  return {
    ...toNodeItem(node, node.results),
    results: node.results.map(toResultItem)
  };
}

export function toScheduleItem(
  schedule: TirHealthCheckApiSchedule
): TirHealthCheckScheduleItem {
  return {
    all_nodes: schedule.all_nodes,
    checks: toChoices(schedule.test_keys, schedule.parameters),
    day_of_month: schedule.day_of_month,
    day_of_week:
      schedule.day_of_week === null ? null : WEEKDAYS[schedule.day_of_week]!,
    enabled: schedule.is_enabled,
    frequency: schedule.frequency,
    hour: schedule.hour,
    id: schedule.id,
    next_run_at: schedule.next_run_at,
    node_names: schedule.node_names,
    summary: schedule.summary
  };
}

// E2E's wording for a saved schedule, for one that is not saved yet.
export function describeSchedule(schedule: {
  day_of_month: number | null;
  day_of_week: number | null;
  frequency: string;
  hour: number;
}): string {
  const at = `at ${String(schedule.hour).padStart(2, '0')}:00 IST`;
  if (schedule.frequency === 'weekly') {
    const day = WEEKDAYS[schedule.day_of_week!]!;
    return `Every ${day.charAt(0).toUpperCase()}${day.slice(1)} ${at}`;
  }
  return schedule.frequency === 'monthly'
    ? `On the ${ordinal(schedule.day_of_month!)} of every month ${at}`
    : `Every day ${at}`;
}

const ORDINAL_RULES = new Intl.PluralRules('en', { type: 'ordinal' });
const ORDINAL_SUFFIXES: Partial<Record<Intl.LDMLPluralRule, string>> = {
  few: 'rd',
  one: 'st',
  two: 'nd'
};

function ordinal(day: number): string {
  return `${day}${ORDINAL_SUFFIXES[ORDINAL_RULES.select(day)] ?? 'th'}`;
}
