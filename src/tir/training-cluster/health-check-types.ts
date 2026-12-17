import type {
  TirTrainingClusterContextOptions,
  TirTrainingClusterForceOptions
} from './types.js';

// ---- API shapes: only the fields the CLI reads ----

// Tuning by check, then by parameter name, in seconds for a duration.
export type TirHealthCheckParameters = Record<string, Record<string, number>>;

// One check of the catalogue, in the order checks run.
export interface TirHealthCheckApiCheck {
  description: string;
  display_name: string;
  // Staff only; such a check is never shown or accepted.
  is_internal: boolean;
  parameter_schema?: {
    properties?: Record<
      string,
      {
        default?: unknown;
        maximum?: unknown;
        minimum?: unknown;
        type?: unknown;
      }
    > | null;
  } | null;
  // "single_node", or "multi_node": one test across all the chosen nodes.
  scope: string;
  test_key: string;
}

export interface TirHealthCheckApiResult {
  display_name: string;
  finished_at: string | null;
  // Empty until the check has reported.
  output: { error_code?: string | null; message?: string | null } | null;
  started_at: string | null;
  status: string;
  // Only on one node's results.
  summary?: string | null;
  test_key: string;
}

export interface TirHealthCheckApiRunSummary {
  created_at: string;
  id: number;
  node_count: number;
  status: string;
  test_keys: string[];
  // "creation", "manual" or "scheduled".
  trigger: string;
}

export interface TirHealthCheckApiActiveRun extends TirHealthCheckApiRunSummary {
  checks_finished: number;
  checks_total: number;
}

export interface TirHealthCheckApiRunNode {
  alias: string;
  // Null when the node's checks were never submitted.
  job_id: number | null;
  results: TirHealthCheckApiResult[];
  // Null while Slurm does not know the node.
  slurm_node_name: string | null;
  // Null for a node never checked.
  status: string | null;
}

export interface TirHealthCheckApiRun extends TirHealthCheckApiRunSummary {
  nodes: TirHealthCheckApiRunNode[];
}

// A cluster node with its latest run, without the results in a list.
export interface TirHealthCheckApiNode extends Omit<
  TirHealthCheckApiRunNode,
  'results'
> {
  last_run: TirHealthCheckApiRunSummary | null;
}

export interface TirHealthCheckApiNodeDetail extends TirHealthCheckApiNode {
  results: TirHealthCheckApiResult[];
}

export interface TirHealthCheckApiNodes {
  activeRuns: TirHealthCheckApiActiveRun[];
  nodes: TirHealthCheckApiNode[];
}

export interface TirHealthCheckApiSchedule {
  all_nodes: boolean;
  // 1 to 28, monthly only.
  day_of_month: number | null;
  // 0 is Monday, weekly only.
  day_of_week: number | null;
  frequency: string;
  // 0 to 23, IST.
  hour: number;
  id: number;
  is_enabled: boolean;
  // Null while the schedule is paused.
  next_run_at: string | null;
  node_names: string[];
  parameters: TirHealthCheckParameters;
  // "Every Monday at 02:00 IST".
  summary: string;
  test_keys: string[];
}

export interface TirHealthChecksBody {
  parameters?: TirHealthCheckParameters;
  test_keys: string[];
}

export interface TirHealthCheckRunBody extends TirHealthChecksBody {
  node_names: string[];
}

export interface TirHealthCheckScheduleBody {
  all_nodes: boolean;
  day_of_month: number | null;
  day_of_week: number | null;
  frequency: string;
  hour: number;
  node_names: string[];
  parameters: TirHealthCheckParameters;
  test_keys: string[];
}

// ---- command options ----

export interface TirHealthCheckChoiceOptions {
  check?: string[];
  preset?: string;
}

export interface TirHealthCheckRunStartOptions
  extends TirTrainingClusterForceOptions, TirHealthCheckChoiceOptions {
  nodeName: string[];
  wait?: boolean;
  waitTimeout: string;
}

export interface TirHealthCheckRunOptions extends TirTrainingClusterContextOptions {
  runId: string;
}

export interface TirHealthCheckRunStopOptions extends TirTrainingClusterForceOptions {
  runId: string;
}

export interface TirHealthCheckNodeGetOptions extends TirTrainingClusterContextOptions {
  nodeName: string;
}

export interface TirHealthCheckTimingOptions {
  dayOfMonth?: string;
  dayOfWeek?: string;
  frequency?: string;
  hour?: string;
}

export interface TirHealthCheckScheduleOptions
  extends
    TirTrainingClusterForceOptions,
    TirHealthCheckChoiceOptions,
    TirHealthCheckTimingOptions {
  nodeName?: string[];
}

export interface TirHealthCheckScheduleCreateOptions extends TirHealthCheckScheduleOptions {
  nodeName: string[];
}

// ---- output ----

export interface TirHealthCheckItem {
  check: string;
  default_duration_seconds: number | null;
  description: string;
  // The durations that can be chosen; empty when the check has a fixed length.
  duration_choices_seconds: number[];
  group: string;
  min_nodes: number;
  name: string;
  presets: string[];
  // About how long it takes with its default duration; null when not known.
  typical_seconds: number | null;
}

export interface TirHealthCheckPresetItem {
  checks: TirHealthCheckChoice[];
  default: boolean;
  description: string;
  name: string;
}

// duration_seconds is null when the check runs for its default length.
export interface TirHealthCheckChoice {
  check: string;
  duration_seconds: number | null;
}

export interface TirHealthCheckRunItem {
  checks: string[];
  checks_finished: number;
  checks_total: number;
  created_at: string;
  id: number;
  // How it started: creation, manual or scheduled.
  kind: string;
  node_count: number;
  node_names: string[];
  status: string;
}

export interface TirHealthCheckResultItem {
  check: string;
  details: string | null;
  finished_at: string | null;
  name: string;
  started_at: string | null;
  status: string;
}

export interface TirHealthCheckNodeResultItem {
  node_name: string;
  results: TirHealthCheckResultItem[];
  slurm_node_name: string | null;
  // Null for a node never checked.
  status: string | null;
}

export interface TirHealthCheckRunDetailItem extends TirHealthCheckRunItem {
  nodes: TirHealthCheckNodeResultItem[];
}

export interface TirHealthCheckNodeItem {
  last_run: { created_at: string; id: number; kind: string } | null;
  node_name: string;
  slurm_node_name: string | null;
  status: string | null;
}

export interface TirHealthCheckNodeDetailItem extends TirHealthCheckNodeItem {
  results: TirHealthCheckResultItem[];
}

export interface TirHealthCheckScheduleItem {
  all_nodes: boolean;
  checks: TirHealthCheckChoice[];
  day_of_month: number | null;
  day_of_week: string | null;
  enabled: boolean;
  frequency: string;
  hour: number;
  id: number;
  next_run_at: string | null;
  node_names: string[];
  summary: string;
}

export interface TirHealthCheckListResult {
  action: 'health-check-list';
  items: TirHealthCheckItem[];
  presets: TirHealthCheckPresetItem[];
}

export interface TirHealthCheckRunListResult {
  action: 'health-check-run-list';
  items: TirHealthCheckRunItem[];
  // The checks chosen at create have not started yet.
  queued: boolean;
  training_cluster_id: number;
}

export interface TirHealthCheckRunGetResult {
  action: 'health-check-run-get';
  item: TirHealthCheckRunDetailItem;
  training_cluster_id: number;
}

export interface TirHealthCheckRunStartResult {
  action: 'health-check-run-start';
  cancelled: boolean;
  changed: boolean;
  item: TirHealthCheckRunDetailItem | null;
  training_cluster_id: number;
  waited: boolean;
  warnings?: string[];
}

export interface TirHealthCheckRunStopResult {
  action: 'health-check-run-stop';
  cancelled: boolean;
  changed: boolean;
  item: TirHealthCheckRunDetailItem;
  training_cluster_id: number;
}

export interface TirHealthCheckNodeListResult {
  action: 'health-check-node-list';
  items: TirHealthCheckNodeItem[];
  training_cluster_id: number;
}

export interface TirHealthCheckNodeGetResult {
  action: 'health-check-node-get';
  item: TirHealthCheckNodeDetailItem;
  training_cluster_id: number;
}

export interface TirHealthCheckScheduleGetResult {
  action: 'health-check-schedule-get';
  item: TirHealthCheckScheduleItem | null;
  training_cluster_id: number;
  warnings?: string[];
}

export interface TirHealthCheckScheduleCreateResult {
  action: 'health-check-schedule-create';
  cancelled: boolean;
  items: TirHealthCheckScheduleItem[];
  training_cluster_id: number;
  warnings?: string[];
}

export interface TirHealthCheckScheduleChangeResult {
  action:
    | 'health-check-schedule-disable'
    | 'health-check-schedule-enable'
    | 'health-check-schedule-update';
  cancelled: boolean;
  changed: boolean;
  item: TirHealthCheckScheduleItem;
  training_cluster_id: number;
  warnings?: string[];
}

export interface TirHealthCheckScheduleDeleteResult {
  action: 'health-check-schedule-delete';
  cancelled: boolean;
  id: number;
  training_cluster_id: number;
  waited: boolean;
}

export type TirHealthCheckCommandResult =
  | TirHealthCheckListResult
  | TirHealthCheckNodeGetResult
  | TirHealthCheckNodeListResult
  | TirHealthCheckRunGetResult
  | TirHealthCheckRunListResult
  | TirHealthCheckRunStartResult
  | TirHealthCheckRunStopResult
  | TirHealthCheckScheduleChangeResult
  | TirHealthCheckScheduleCreateResult
  | TirHealthCheckScheduleDeleteResult
  | TirHealthCheckScheduleGetResult;
