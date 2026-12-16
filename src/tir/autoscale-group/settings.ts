// Flag checks and the request bodies for create, update and the schedule
// writes. Everything here runs before any call, so a mistake never reaches
// the API.
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { formatAddedCost, formatTirCommand } from '../api.js';
import { usageError } from './errors.js';
import type {
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupApiSchedule,
  TirAutoscaleGroupPolicyFlags
} from './types.js';

export const MAX_REPLICAS = 60;
export const MAX_DISK_GB = 500;
export const DEFAULT_HOLD_SECONDS = 8 * 3600;
const MIN_HOLD_SECONDS = 60;
const MAX_HOLD_SECONDS = 30 * 24 * 3600;
const MIN_SCALE_IN_SECONDS = 120;
const MIN_HEALTH_INTERVAL_SECONDS = 15;
const MIN_THRESHOLD = 10;
const MAX_THRESHOLD = 99;
const BYTES_PER_MB = 1_000_000;
const NAME_PATTERN = /^[0-9a-zA-Z_-]{1,128}$/;

export const METRICS = ['cpu', 'memory', 'cpu-memory', 'network'] as const;
export type Metric = (typeof METRICS)[number];
export const SCALING_MODES = ['usage-based', 'scheduled'] as const;
export const HEALTH_PROTOCOLS = ['vm', 'http', 'https', 'tcp'] as const;
export const STATUS_FILTERS = [
  'running',
  'creating',
  'stopped',
  'failed',
  'deleting'
] as const;
export const INTERVALS = ['1h', '6h', '1d', '7d', '30d'] as const;

const POLICY_TYPES: Record<Metric, string> = {
  cpu: 'elastic_cpu',
  'cpu-memory': 'elastic_combined',
  memory: 'elastic_memory',
  network: 'elastic_network'
};

export function normalizeGroupId(value: string): number {
  return normalizePositiveId(value, 'Auto Scaling Group ID', '<groupId>');
}

export function normalizeName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (!NAME_PATTERN.test(name)) {
    throw usageError(
      'A group name uses letters, digits, - and _ only, up to 128.',
      'Pass a --name such as web-pool.'
    );
  }
  return name;
}

// A whole number from min to max (max optional).
export function parseInteger(
  value: string,
  label: string,
  flag: string,
  min: number,
  max?: number
): number {
  const parsed = normalizeMinimumInteger(value, label, flag, min);
  if (max !== undefined && parsed > max) {
    throw usageError(
      `${label} must be from ${min} to ${max}.`,
      `Pass ${flag} from ${min} to ${max}.`
    );
  }
  return parsed;
}

// The window the metrics commands send: the API spells a day 24h.
export function toApiRange(interval: string): string {
  return interval === '1d' ? '24h' : interval;
}

// --status values as the API's Title Case statuses.
export function toApiStatuses(values: string[]): string[] {
  return values.map((value) => {
    const status = value.toLowerCase();
    if (!(STATUS_FILTERS as readonly string[]).includes(status)) {
      throw usageError(
        `Status "${value}" is not one of ${STATUS_FILTERS.join(', ')}.`,
        `Pass --status with ${STATUS_FILTERS.join(', ')}.`
      );
    }
    return status.charAt(0).toUpperCase() + status.slice(1);
  });
}

// Lowest and highest value of each cron field, and the names it takes
// (0 and 7 are both Sunday).
const CRON_FIELDS: readonly { low: number; high: number; names?: string[] }[] =
  [
    { low: 0, high: 59 },
    { low: 0, high: 23 },
    { low: 1, high: 31 },
    {
      low: 1,
      high: 12,
      names: 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
    },
    { low: 0, high: 7, names: 'sun mon tue wed thu fri sat'.split(' ') }
  ];
const MAX_CRON_LENGTH = 64;

// Checked in full here: the API saves and bills a new group first, and only
// then reports a schedule it cannot read.
export function normalizeCron(value: string, flag: string): string {
  const fields = value.trim().split(/\s+/);
  const cron = fields.join(' ');
  const valid =
    cron.length <= MAX_CRON_LENGTH &&
    fields.length === CRON_FIELDS.length &&
    fields.every((field, index) =>
      field.split(',').every((term) => isCronTerm(term, CRON_FIELDS[index]!))
    );
  if (!valid) {
    throw usageError(
      `"${value}" is not a five-field cron (minute hour day month weekday) of up to ${MAX_CRON_LENGTH} characters.`,
      `Pass ${flag} such as "0 9 * * 1-5". Times are UTC.`
    );
  }
  return cron;
}

// A star, a value or a range, each with an optional step.
function isCronTerm(
  term: string,
  { high, low, names = [] }: (typeof CRON_FIELDS)[number]
): boolean {
  const match = /^(?:\*|(\w+)(?:-(\w+))?)(?:\/(\d+))?$/.exec(term);
  if (match === null || Number(match[3] ?? 1) < 1) {
    return false;
  }
  const read = (text: string): number => {
    const name = names.indexOf(text.toLowerCase());
    return name === -1 ? (/^\d+$/.test(text) ? Number(text) : NaN) : name + low;
  };
  const from = match[1] === undefined ? low : read(match[1]);
  const to = match[2] === undefined ? from : read(match[2]);
  return from >= low && from <= to && to <= high;
}

const HOLD_PATTERN = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/;

// A schedule's hold in seconds, or null for permanent.
export function parseHold(value: string, flag: string): number | null {
  const text = value.trim().toLowerCase();
  if (text === 'permanent') {
    return null;
  }
  const match = HOLD_PATTERN.exec(text);
  const [days, hours, minutes, seconds] = (match?.slice(1) ?? []).map((part) =>
    part === undefined ? 0 : Number(part)
  );
  const total =
    (((days ?? 0) * 24 + (hours ?? 0)) * 60 + (minutes ?? 0)) * 60 +
    (seconds ?? 0);
  if (
    match === null ||
    text === '' ||
    total < MIN_HOLD_SECONDS ||
    total > MAX_HOLD_SECONDS
  ) {
    throw usageError(
      `Hold "${value}" is not a duration from 1m to 30d, or permanent.`,
      `Pass ${flag} such as 1h, 8h or 1d, or permanent.`
    );
  }
  return total;
}

export function parseCount(value: string, flag: string, max: number): number {
  if (max < 2) {
    throw usageError(
      `A schedule count must be below the group maximum of ${max}.`,
      'Raise --max-replicas first.'
    );
  }
  return parseInteger(value, 'Schedule count', flag, 1, max - 1);
}

export interface ScheduleInput {
  count: number;
  cron: string;
  hold: number | null;
}

// --schedule "<cron>|<count>[|<hold>]"; the hold defaults to 8h.
export function parseScheduleFlag(value: string, max: number): ScheduleInput {
  const parts = value.split('|');
  if (parts.length < 2 || parts.length > 3) {
    throw usageError(
      `--schedule "${value}" is not "<cron>|<count>[|<hold>]".`,
      'Pass --schedule such as "0 9 * * 1-5|3|8h". Times are UTC.'
    );
  }
  const [cron = '', count = '', hold] = parts;
  return {
    count: parseCount(count, '--schedule', max),
    cron: normalizeCron(cron, '--schedule'),
    hold:
      hold === undefined ? DEFAULT_HOLD_SECONDS : parseHold(hold, '--schedule')
  };
}

export function scheduleBody(
  schedule: ScheduleInput,
  name: string,
  max: number
): Record<string, unknown> {
  return {
    cron_expression: schedule.cron,
    duration_seconds: schedule.hold,
    name,
    target_max_replicas: max,
    target_min_replicas: schedule.count
  };
}

// An existing rule as the save sends it back: its id keeps it the same rule,
// and the hold is explicit so a null (permanent) is not read as "unchanged".
export function keptScheduleBody(
  schedule: TirAutoscaleGroupApiSchedule,
  max = schedule.target_max_replicas
): Record<string, unknown> {
  return {
    cron_expression: schedule.cron_expression,
    duration_seconds: schedule.duration_seconds ?? null,
    id: schedule.id,
    name: schedule.name ?? '',
    target_max_replicas: max,
    target_min_replicas: schedule.target_min_replicas
  };
}

// The first "Schedule <n>" no rule on the group already uses: a new rule
// with a taken name would edit that rule instead.
export function nextScheduleName(
  schedules: TirAutoscaleGroupApiSchedule[]
): string {
  const taken = new Set(schedules.map((schedule) => schedule.name ?? ''));
  for (let index = 1; ; index += 1) {
    const name = `Schedule ${index}`;
    if (!taken.has(name)) {
      return name;
    }
  }
}

// --threshold for a metric: a percent from 10 to 99, or MB/s for network,
// sent as bytes per second.
function thresholdValue(value: string, metric: Metric, flag: string): number {
  if (metric !== 'network') {
    return parseInteger(value, 'Threshold', flag, MIN_THRESHOLD, MAX_THRESHOLD);
  }
  const text = value.trim();
  const mbps = /^\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
  const bytes = Math.round(mbps * BYTES_PER_MB);
  if (!Number.isFinite(bytes) || bytes < 1) {
    throw usageError(
      'A network threshold is a number of MB/s above 0.',
      `Pass ${flag} such as 50.`
    );
  }
  return bytes;
}

function thresholdField(metric: Metric): string {
  if (metric === 'memory') {
    return 'memory_threshold_percent';
  }
  if (metric === 'network') {
    return 'network_threshold_bytes_per_sec';
  }
  return 'cpu_threshold_percent';
}

function metricOf(policyType: string | null | undefined): Metric | undefined {
  return METRICS.find((metric) => POLICY_TYPES[metric] === policyType);
}

const USAGE_FLAGS: [keyof TirAutoscaleGroupPolicyFlags, string][] = [
  ['metric', '--metric'],
  ['threshold', '--threshold'],
  ['memoryThreshold', '--memory-threshold'],
  ['scaleOutStabilization', '--scale-out-stabilization'],
  ['scaleInStabilization', '--scale-in-stabilization']
];

function assertNoUsageFlags(flags: TirAutoscaleGroupPolicyFlags): void {
  const given = USAGE_FLAGS.filter(([key]) => flags[key] !== undefined).map(
    ([, flag]) => flag
  );
  if (given.length > 0) {
    throw usageError(
      `${given.join(', ')} apply only to usage-based scaling.`,
      'Leave them out for a scheduled group.'
    );
  }
}

function stabilizationFields(
  flags: TirAutoscaleGroupPolicyFlags,
  defaults: { in?: number; out?: number }
): Record<string, number> {
  const out =
    flags.scaleOutStabilization === undefined
      ? defaults.out
      : parseInteger(
          flags.scaleOutStabilization,
          'Scale-out stabilization',
          '--scale-out-stabilization',
          1
        );
  const scaleIn =
    flags.scaleInStabilization === undefined
      ? defaults.in
      : parseInteger(
          flags.scaleInStabilization,
          'Scale-in stabilization',
          '--scale-in-stabilization',
          MIN_SCALE_IN_SECONDS
        );
  return {
    ...(out === undefined ? {} : { scale_out_stabilization_seconds: out }),
    ...(scaleIn === undefined
      ? {}
      : { scale_in_stabilization_seconds: scaleIn })
  };
}

interface HealthCurrent {
  path: string | null;
  port: number | null;
  type: string;
}

const HEALTH_TYPES: Record<string, string> = {
  http: 'http',
  https: 'http',
  tcp: 'tcp',
  vm: 'vm_status'
};

// [flag key, body field, flag, minimum, create default]
const HEALTH_TIMING: [
  keyof TirAutoscaleGroupPolicyFlags,
  string,
  string,
  number,
  number
][] = [
  [
    'healthCheckInterval',
    'health_check_interval_seconds',
    '--health-check-interval',
    MIN_HEALTH_INTERVAL_SECONDS,
    30
  ],
  [
    'healthCheckTimeout',
    'health_check_timeout_seconds',
    '--health-check-timeout',
    1,
    5
  ],
  [
    'unhealthyThreshold',
    'health_check_unhealthy_threshold',
    '--unhealthy-threshold',
    1,
    3
  ],
  [
    'healthyThreshold',
    'health_check_healthy_threshold',
    '--healthy-threshold',
    1,
    2
  ],
  ['startupGrace', 'startup_grace_period_seconds', '--startup-grace', 1, 300]
];

// The health-check fields. On create every value is sent (the console's
// defaults); on update only the flags given, keeping the current port and
// path when only the protocol moves.
function healthFields(
  flags: TirAutoscaleGroupPolicyFlags,
  current: HealthCurrent | undefined
): Record<string, unknown> {
  const protocol = flags.healthCheckProtocol;
  const type =
    protocol === undefined
      ? (current?.type ?? 'vm_status')
      : (HEALTH_TYPES[protocol] ?? 'vm_status');
  return {
    ...probeFields(flags, type, current),
    ...timingFields(flags, current === undefined)
  };
}

function assertProbeFlags(
  flags: TirAutoscaleGroupPolicyFlags,
  type: string
): void {
  if (type === 'vm_status' && flags.healthCheckPort !== undefined) {
    throw usageError(
      '--health-check-port needs --health-check-protocol http, https or tcp.',
      'Leave out --health-check-port for a vm health check.'
    );
  }
  if (type !== 'http' && flags.healthCheckPath !== undefined) {
    throw usageError(
      '--health-check-path needs --health-check-protocol http or https.',
      'Leave out --health-check-path for a vm or tcp health check.'
    );
  }
}

function probeFields(
  flags: TirAutoscaleGroupPolicyFlags,
  type: string,
  current: HealthCurrent | undefined
): Record<string, unknown> {
  assertProbeFlags(flags, type);
  const port = optional(flags.healthCheckPort, (value) =>
    parseInteger(value, 'Health check port', '--health-check-port', 1, 65535)
  );
  const path = optional(flags.healthCheckPath, normalizeHealthPath);
  // A new type (or a create) sends its whole probe; otherwise only the
  // port or path given.
  if (flags.healthCheckProtocol === undefined && current !== undefined) {
    return {
      ...(port === undefined ? {} : { health_check_port: port }),
      ...(path === undefined ? {} : { health_check_path: path })
    };
  }
  return {
    health_check_type: type,
    ...(type === 'vm_status'
      ? {}
      : { health_check_port: port ?? current?.port ?? 80 }),
    ...(type === 'http'
      ? {
          health_check_path: path ?? current?.path ?? '/',
          health_check_protocol:
            flags.healthCheckProtocol === 'https' ? 'HTTPS' : 'HTTP'
        }
      : {})
  };
}

function optional<T>(
  value: string | undefined,
  parse: (value: string) => T
): T | undefined {
  return value === undefined ? undefined : parse(value);
}

function timingFields(
  flags: TirAutoscaleGroupPolicyFlags,
  create: boolean
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [key, field, flag, min, fallback] of HEALTH_TIMING) {
    const value = flags[key];
    if (typeof value === 'string') {
      fields[field] = parseInteger(value, flag.slice(2), flag, min);
    } else if (create) {
      fields[field] = fallback;
    }
  }
  return fields;
}

function normalizeHealthPath(value: string): string {
  const path = value.trim();
  if (!path.startsWith('/')) {
    throw usageError(
      '--health-check-path must start with /.',
      'Pass --health-check-path such as /healthz.'
    );
  }
  return path;
}

function parseBand(
  flags: TirAutoscaleGroupPolicyFlags,
  defaults: { max: number; min: number }
): { max: number; min: number } {
  const min =
    flags.minReplicas === undefined
      ? defaults.min
      : parseInteger(
          flags.minReplicas,
          'Minimum',
          '--min-replicas',
          1,
          MAX_REPLICAS
        );
  const max =
    flags.maxReplicas === undefined
      ? defaults.max
      : parseInteger(
          flags.maxReplicas,
          'Maximum',
          '--max-replicas',
          1,
          MAX_REPLICAS
        );
  if (max <= min) {
    throw usageError(
      `The maximum (${max}) must be greater than the minimum (${min}).`,
      'Raise --max-replicas or lower --min-replicas.'
    );
  }
  return { max, min };
}

function parseSchedules(
  values: string[],
  max: number
): Record<string, unknown>[] {
  return values.map((value, index) =>
    scheduleBody(parseScheduleFlag(value, max), `Schedule ${index + 1}`, max)
  );
}

export interface CreateSettings {
  body: Record<string, unknown>;
  max: number;
  min: number;
}

// Everything in a create body but the source, plan, disk and network.
export function createSettings(
  flags: TirAutoscaleGroupPolicyFlags
): CreateSettings {
  const name = normalizeName(flags.name ?? '');
  const { max, min } = parseBand(flags, { max: 5, min: 2 });
  return {
    body: {
      auto_replace_unhealthy: true,
      desired_replicas: min,
      max_replicas: max,
      min_replicas: min,
      name,
      public_ip_enabled: true,
      ...createPolicy(flags, max),
      ...healthFields(flags, undefined)
    },
    max,
    min
  };
}

function createPolicy(
  flags: TirAutoscaleGroupPolicyFlags,
  max: number
): Record<string, unknown> {
  const schedules = flags.schedule ?? [];
  if (flags.scaling === 'scheduled') {
    assertNoUsageFlags(flags);
    if (schedules.length === 0) {
      throw usageError(
        '--scaling scheduled needs at least one --schedule.',
        'Pass --schedule "<cron>|<count>[|<hold>]", such as "0 9 * * 1-5|3|8h".'
      );
    }
    return {
      policy_type: 'scheduled',
      scale_mode: 'scheduled',
      scheduled_policies: parseSchedules(schedules, max)
    };
  }
  if (schedules.length > 0) {
    throw usageError(
      '--schedule needs --scaling scheduled.',
      'Pass --scaling scheduled, or leave out --schedule.'
    );
  }
  return {
    ...metricFields(flags, (flags.metric ?? 'cpu') as Metric, undefined),
    scale_mode: 'elastic',
    ...stabilizationFields(flags, { in: 600, out: 150 })
  };
}

// policy_type and the thresholds for a metric. current is the group being
// edited; a threshold left out keeps its current value, else the default.
function metricFields(
  flags: TirAutoscaleGroupPolicyFlags,
  metric: Metric,
  current: TirAutoscaleGroupApiItem | undefined
): Record<string, unknown> {
  if (flags.memoryThreshold !== undefined && metric !== 'cpu-memory') {
    throw usageError(
      '--memory-threshold goes with --metric cpu-memory.',
      'Pass --metric cpu-memory, or use --threshold.'
    );
  }
  const field = thresholdField(metric);
  const currentValue = current?.[field as keyof TirAutoscaleGroupApiItem];
  const fallback =
    typeof currentValue === 'number'
      ? currentValue
      : thresholdValue('60', metric, '--threshold');
  const fields: Record<string, unknown> = {
    policy_type: POLICY_TYPES[metric],
    [field]:
      flags.threshold === undefined
        ? fallback
        : thresholdValue(flags.threshold, metric, '--threshold')
  };
  if (metric === 'cpu-memory') {
    fields.memory_threshold_percent =
      flags.memoryThreshold === undefined
        ? (current?.memory_threshold_percent ?? 70)
        : parseInteger(
            flags.memoryThreshold,
            'Memory threshold',
            '--memory-threshold',
            MIN_THRESHOLD,
            MAX_THRESHOLD
          );
  }
  return fields;
}

export interface UpdatePlan {
  body: Record<string, unknown>;
  // Questions to ask before the save.
  questions: string[];
  // The standing band grew, so more VMs may be billed.
  raisesBand: boolean;
}

type ApiMode = 'both' | 'elastic' | 'scheduled';

// Copies each value that differs from the group's current one.
function addChanges(
  body: Record<string, unknown>,
  raw: TirAutoscaleGroupApiItem,
  fields: Record<string, unknown>
): void {
  for (const [key, value] of Object.entries(fields)) {
    if (raw[key as keyof TirAutoscaleGroupApiItem] !== value) {
      body[key] = value;
    }
  }
}

// The fields an update sends: only what the flags change, every other value
// left to the group's current one.
export function updatePlan(
  raw: TirAutoscaleGroupApiItem,
  flags: TirAutoscaleGroupPolicyFlags
): UpdatePlan {
  const body: Record<string, unknown> = {};
  if (flags.name !== undefined) {
    addChanges(body, raw, { name: normalizeName(flags.name) });
  }
  const band = bandChanges(raw, flags);
  Object.assign(body, band.body);
  const questions = [...band.questions];

  const currentMode = (raw.scale_mode ?? 'elastic') as ApiMode;
  const mode = modeOf(flags, currentMode);
  if (mode !== currentMode) {
    body.scale_mode = mode;
  }
  Object.assign(
    body,
    scheduleChanges(raw, flags, mode, band.max, band.maxChanged)
  );
  if (mode === 'scheduled') {
    assertNoUsageFlags(flags);
    // policy_type and its thresholds are left as they are: scale_mode carries
    // "scheduled", and the backend keeps policy_type as a stored label it never
    // hands to the scaler while scheduled. Overwriting it with "scheduled" would
    // drop the metric a later switch back to usage-based needs to restore.
  } else {
    if (mode === 'elastic' && currentMode !== 'elastic') {
      questions.push(...removalQuestion(raw));
    }
    addUsageChanges(body, raw, flags);
  }
  addChanges(
    body,
    raw,
    healthFields(flags, {
      path: raw.health_check_path ?? null,
      port: raw.health_check_port ?? null,
      type: raw.health_check_type ?? 'vm_status'
    })
  );
  return { body, questions, raisesBand: band.raises };
}

function modeOf(
  flags: TirAutoscaleGroupPolicyFlags,
  currentMode: ApiMode
): ApiMode {
  if (flags.scaling === undefined) {
    return currentMode;
  }
  return flags.scaling === 'scheduled' ? 'scheduled' : 'elastic';
}

// The standing band an update writes, and the questions asked by a maximum
// below the running VM count and by a higher minimum.
function bandChanges(
  raw: TirAutoscaleGroupApiItem,
  flags: TirAutoscaleGroupPolicyFlags
): {
  body: Record<string, unknown>;
  max: number;
  maxChanged: boolean;
  questions: string[];
  raises: boolean;
} {
  const baseMin = raw.base_min_replicas ?? raw.min_replicas;
  const baseMax = raw.base_max_replicas ?? raw.max_replicas;
  const { max, min } = parseBand(flags, { max: baseMax, min: baseMin });
  const running = raw.replicas?.length ?? raw.active_node_count ?? 0;
  return {
    body:
      min === baseMin && max === baseMax
        ? {}
        : { base_max_replicas: max, base_min_replicas: min },
    max,
    maxChanged: max !== baseMax,
    questions: [
      ...(max < running
        ? [
            `"${raw.name}" is running ${running} VMs. Saving a maximum of ${max} terminates ${running - max} of them and deletes their disks. Continue?`
          ]
        : []),
      ...(min > baseMin
        ? [
            `Raise the minimum VMs of "${raw.name}" from ${baseMin} to ${min}? ${formatAddedCost({ added: min - baseMin, currency: raw.pricing?.currency, price: raw.pricing?.hourly_per_vm, unit: 'VM', upTo: true })} Continue?`
          ]
        : [])
    ],
    raises: min > baseMin || max > baseMax
  };
}

// The scheduled_policies an update sends: the new list, every kept rule at a
// new maximum, [] to remove them all, or nothing to leave them alone.
function scheduleChanges(
  raw: TirAutoscaleGroupApiItem,
  flags: TirAutoscaleGroupPolicyFlags,
  mode: ApiMode,
  max: number,
  maxChanged: boolean
): { scheduled_policies?: Record<string, unknown>[] } {
  const current = raw.scheduled_policies ?? [];
  const given = flags.schedule ?? [];
  if (given.length > 0) {
    if (mode === 'elastic') {
      throw usageError(
        '--schedule needs a scheduled group.',
        'Pass --scaling scheduled with the full list of --schedule rules.'
      );
    }
    return { scheduled_policies: parseSchedules(given, max) };
  }
  if (mode === 'elastic') {
    return current.length > 0 && raw.scale_mode !== 'elastic'
      ? { scheduled_policies: [] }
      : {};
  }
  if (mode === 'scheduled' && current.length === 0) {
    throw usageError(
      'A scheduled group needs at least one schedule.',
      'Pass --schedule "<cron>|<count>[|<hold>]" with --scaling scheduled.'
    );
  }
  const tooBig = current.find(
    (schedule) => schedule.target_min_replicas >= max
  );
  if (tooBig !== undefined) {
    throw usageError(
      `Schedule ${tooBig.id} sets ${tooBig.target_min_replicas} VMs, so the maximum must be above ${tooBig.target_min_replicas}.`,
      `Lower the schedule first with ${formatTirCommand(`autoscale-group schedule update ${raw.id} ${tooBig.id} --count <n>`)}.`
    );
  }
  // Every rule's ceiling is the group maximum, so a new maximum is written
  // to every rule too.
  return maxChanged
    ? {
        scheduled_policies: current.map((schedule) =>
          keptScheduleBody(schedule, max)
        )
      }
    : {};
}

function removalQuestion(raw: TirAutoscaleGroupApiItem): string[] {
  const count = (raw.scheduled_policies ?? []).length;
  return count === 0
    ? []
    : [
        `Saving as usage-based removes this group's ${count} schedule(s). The group will then scale on its metric only. Continue?`
      ];
}

// The metric, thresholds and stabilizations of a usage-based group. A switch
// from scheduled sends a metric and threshold even when none is given.
function addUsageChanges(
  body: Record<string, unknown>,
  raw: TirAutoscaleGroupApiItem,
  flags: TirAutoscaleGroupPolicyFlags
): void {
  const currentMetric = metricOf(raw.policy_type);
  const metric = (flags.metric as Metric | undefined) ?? currentMetric ?? 'cpu';
  const touched =
    flags.metric !== undefined ||
    flags.threshold !== undefined ||
    flags.memoryThreshold !== undefined ||
    currentMetric === undefined;
  if (touched) {
    addChanges(
      body,
      raw,
      metricFields(flags, metric, metric === currentMetric ? raw : undefined)
    );
  }
  addChanges(body, raw, stabilizationFields(flags, {}));
}

// True when the update was given at least one change flag.
export function hasUpdateFlags(flags: TirAutoscaleGroupPolicyFlags): boolean {
  const keys: (keyof TirAutoscaleGroupPolicyFlags)[] = [
    'healthCheckInterval',
    'healthCheckPath',
    'healthCheckPort',
    'healthCheckProtocol',
    'healthCheckTimeout',
    'healthyThreshold',
    'maxReplicas',
    'memoryThreshold',
    'metric',
    'minReplicas',
    'name',
    'scaleInStabilization',
    'scaleOutStabilization',
    'scaling',
    'startupGrace',
    'threshold',
    'unhealthyThreshold'
  ];
  return (
    keys.some((key) => flags[key] !== undefined) ||
    (flags.schedule ?? []).length > 0
  );
}
