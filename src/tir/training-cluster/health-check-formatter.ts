import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { tcCommand } from './errors.js';
import { formatDuration, formatEstimate } from './health-check-selection.js';
import type {
  TirHealthCheckChoice,
  TirHealthCheckCommandResult,
  TirHealthCheckListResult,
  TirHealthCheckNodeDetailItem,
  TirHealthCheckNodeItem,
  TirHealthCheckResultItem,
  TirHealthCheckRunDetailItem,
  TirHealthCheckRunListResult,
  TirHealthCheckRunStartResult,
  TirHealthCheckRunStopResult,
  TirHealthCheckScheduleChangeResult,
  TirHealthCheckScheduleItem
} from './health-check-types.js';
import { statusLabel } from './normalizers.js';

export function renderHealthCheckResult(
  result: TirHealthCheckCommandResult,
  json: boolean
): string {
  return json
    ? `${stableStringify(result as unknown as JsonValue)}\n`
    : renderHuman(result);
}

// The stderr note for a change that was already so.
export function healthCheckNoChangeNote(
  result: TirHealthCheckCommandResult
): string | undefined {
  if (!('changed' in result) || result.changed || result.cancelled) {
    return undefined;
  }
  switch (result.action) {
    case 'health-check-run-stop':
      return `Health check run ${result.item.id} had already finished; nothing changed.`;
    case 'health-check-schedule-enable':
      return 'The schedule is already on; nothing changed.';
    case 'health-check-schedule-disable':
      return 'The schedule is already paused; nothing changed.';
    default:
      return 'The schedule is already so; nothing changed.';
  }
}

function renderHuman(result: TirHealthCheckCommandResult): string {
  if ('cancelled' in result && result.cancelled) {
    return 'Cancelled; nothing changed.\n';
  }

  switch (result.action) {
    case 'health-check-list':
      return renderChecks(result);
    case 'health-check-run-list':
      return renderRuns(result);
    case 'health-check-run-get':
      return renderRun(result.item);
    case 'health-check-run-start':
      return renderStarted(result);
    case 'health-check-run-stop':
      return renderStopped(result);
    case 'health-check-node-list':
      return renderNodes(result.items, result.training_cluster_id);
    case 'health-check-node-get':
      return renderNode(result.item);
    case 'health-check-schedule-get':
      return result.item === null
        ? `Not scheduled: health checks run only when you start them. Create a schedule with ${tcCommand(`health-check schedule create ${result.training_cluster_id} --node-name ALL`)}.\n`
        : renderSchedule(result.item);
    case 'health-check-schedule-create':
      return `Created the health check schedule.\n${renderSchedule(result.items[0]!)}`;
    case 'health-check-schedule-delete':
      return `Deleted the health check schedule of training cluster ${result.training_cluster_id}.\n`;
    default:
      return renderScheduleChange(result);
  }
}

// ---- checks ----

function renderChecks(result: TirHealthCheckListResult): string {
  if (result.items.length === 0) {
    return 'No health checks are offered right now.\n';
  }
  const checks = buildTable({
    colWidths: [null, null, 44, null, null, null],
    head: ['Check', 'Name', 'What It Does', 'Nodes', 'Durations', 'Takes'],
    wordWrap: true
  });
  for (const item of result.items) {
    checks.push([
      item.check,
      `${item.name}\n${item.group}`,
      item.description,
      item.min_nodes > 1 ? `${item.min_nodes}+` : '1',
      item.duration_choices_seconds
        .map((seconds) =>
          seconds === item.default_duration_seconds
            ? `${formatDuration(seconds)} (default)`
            : formatDuration(seconds)
        )
        .join('\n'),
      item.typical_seconds === null ? '' : formatEstimate(item.typical_seconds)
    ]);
  }
  const presets = buildTable({
    colWidths: [null, 44, null],
    head: ['Preset', 'What It Is For', 'Checks'],
    wordWrap: true
  });
  for (const preset of result.presets) {
    presets.push([
      preset.default ? `${preset.name} (default)` : preset.name,
      preset.description,
      checkLines(preset.checks)
    ]);
  }
  return `${checks.toString()}\n\n${presets.toString()}\n`;
}

function checkLines(checks: TirHealthCheckChoice[]): string {
  return checks
    .map((check) =>
      check.duration_seconds === null
        ? check.check
        : `${check.check}:${formatDuration(check.duration_seconds)}`
    )
    .join('\n');
}

// ---- runs ----

function renderRuns(result: TirHealthCheckRunListResult): string {
  const { items, training_cluster_id: id } = result;
  if (result.queued) {
    return 'Health checks are queued. They start once the worker nodes are ready.\n';
  }
  if (items.length === 0) {
    return `No health checks are in progress. See each node's last result with ${tcCommand(`health-check node list ${id}`)}.\n`;
  }
  const table = buildTable({
    head: ['Run ID', 'Started By', 'Started At', 'Nodes', 'Checks Reported']
  });
  for (const item of items) {
    table.push([
      String(item.id),
      statusLabel(item.kind),
      item.created_at,
      item.node_names.join('\n'),
      `${item.checks_finished} of ${item.checks_total}`
    ]);
  }
  return `${table.toString()}\n`;
}

function renderRun(item: TirHealthCheckRunDetailItem): string {
  const heading = `Health check run ${item.id}: ${label(item.status)}. ${item.checks_finished} of ${item.checks_total} checks reported.\n`;
  return item.nodes.length === 0
    ? heading
    : `${heading}${item.nodes
        .map(
          (node) =>
            `\n${nodeLabel(node)}: ${label(node.status)}\n${renderResults(node.results)}`
        )
        .join('')}`;
}

function renderStarted(result: TirHealthCheckRunStartResult): string {
  const item = result.item!;
  const id = result.training_cluster_id;
  return result.waited
    ? renderRun(item)
    : `Started health checks on ${item.node_count} ${item.node_count === 1 ? 'node' : 'nodes'} (run ${item.id}). See the results with ${tcCommand(`health-check run get ${id} --run-id ${item.id}`)}.\n`;
}

function renderStopped(result: TirHealthCheckRunStopResult): string {
  return result.changed
    ? `Cancelled health check run ${result.item.id}.${result.item.kind === 'creation' ? ` Training cluster ${result.training_cluster_id} is ready.` : ''}\n`
    : renderRun(result.item);
}

// ---- nodes ----

function renderNodes(items: TirHealthCheckNodeItem[], id: number): string {
  if (items.length === 0) {
    return `Training cluster ${id} has no nodes to check yet.\n`;
  }
  const table = buildTable({
    head: ['Node', 'Slurm Name', 'Last Run At', 'Latest Run', 'Run ID']
  });
  for (const item of items) {
    table.push([
      item.node_name,
      item.slurm_node_name ?? '',
      item.last_run?.created_at ?? '',
      item.last_run === null
        ? 'Not checked before'
        : `${label(item.status)} (${runKind(item.last_run.kind)})`,
      String(item.last_run?.id ?? '')
    ]);
  }
  return `${table.toString()}\n`;
}

function renderNode(item: TirHealthCheckNodeDetailItem): string {
  if (item.last_run === null) {
    return `No health checks have run on ${nodeLabel(item)} yet.\n`;
  }
  const { created_at: createdAt, id, kind } = item.last_run;
  return `${nodeLabel(item)}: ${label(item.status)}. ${runKind(kind)} ${id}, ${createdAt}.\n${renderResults(item.results)}`;
}

function renderResults(results: TirHealthCheckResultItem[]): string {
  const table = buildTable({
    colWidths: [null, null, 60],
    head: ['Check', 'Result', 'Details'],
    wordWrap: true
  });
  for (const result of results) {
    table.push([result.name, label(result.status), result.details ?? '--']);
  }
  return `${table.toString()}\n`;
}

function nodeLabel(node: {
  node_name: string;
  slurm_node_name: string | null;
}): string {
  return node.slurm_node_name === null
    ? node.node_name
    : `${node.node_name} (${node.slurm_node_name})`;
}

function runKind(kind: string): string {
  return `${statusLabel(kind)} run`;
}

// The console's words for a status.
function label(status: string | null): string {
  switch (status) {
    case 'could_not_test':
      return "Couldn't test";
    case 'no_verdict':
      return 'No verdict';
    case null:
      return 'Not checked before';
    default:
      return statusLabel(status);
  }
}

// ---- the schedule ----

function renderSchedule(item: TirHealthCheckScheduleItem): string {
  const table = buildTable();
  for (const row of [
    ['Schedule', item.summary],
    ['Status', item.enabled ? 'Scheduled' : 'Paused'],
    [
      'Next run',
      item.enabled ? (item.next_run_at ?? '') : 'No runs while paused'
    ],
    ['Nodes', item.all_nodes ? 'All nodes' : item.node_names.join('\n')],
    ['Checks', checkLines(item.checks)]
  ]) {
    table.push(row);
  }
  return `${table.toString()}\nBusy nodes at that time are skipped; only idle nodes are checked.\n`;
}

function renderScheduleChange(
  result: TirHealthCheckScheduleChangeResult
): string {
  if (!result.changed || result.action === 'health-check-schedule-update') {
    return renderSchedule(result.item);
  }
  return result.action === 'health-check-schedule-enable'
    ? `The schedule is on again. ${result.item.summary}${result.item.next_run_at === null ? '' : `, next on ${result.item.next_run_at}`}.\n`
    : `The schedule is paused. No checks run on it until you turn it back on.\n`;
}
