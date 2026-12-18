// Which checks to run: the console's presets, or checks named one by one.
// The same choice is made for a run, a schedule and a new cluster.
import { parseWaitTimeout } from '../../core/waiter.js';
import type { TirHealthCheckClient } from './health-check-client.js';
import type {
  TirHealthCheckApiCheck,
  TirHealthCheckApiSchedule,
  TirHealthCheckChoice,
  TirHealthCheckItem,
  TirHealthCheckParameters,
  TirHealthCheckPresetItem,
  TirHealthChecksBody
} from './health-check-types.js';
import { tcCommand, usageError } from './errors.js';

const DURATION = 'duration_seconds';
const MULTI_NODE_MIN_NODES = 2;
export const DEFAULT_PRESET = 'standard';

// The console's presets, word for word. A check this cluster does not offer
// is skipped, as in the console.
const PRESETS: {
  checks: Record<string, number | null>;
  description: string;
  name: string;
}[] = [
  {
    checks: { dcgm_diag_r1: null, nccl_allreduce_single: null },
    description:
      'Driver, NVIDIA diagnostics and NVLink bandwidth. Catches a dead or missing GPU.',
    name: 'quick'
  },
  {
    checks: { dcgm_diag_r1: null, gpu_burn: 600, nccl_allreduce_single: null },
    description:
      'Quick, plus 10 minutes of full load. Catches GPUs that throttle or error under training load.',
    name: 'standard'
  },
  {
    checks: {
      dcgm_diag_r3: null,
      gpu_burn: 900,
      gpu_fryer: 300,
      nccl_allreduce_single: null
    },
    description:
      'Full DCGM, a 15 minute burn and a fryer pass. For long, expensive runs.',
    name: 'thorough'
  }
];
export const PRESET_NAMES = PRESETS.map((preset) => preset.name);

const GROUPS: Record<string, string> = {
  clock_stability: 'Load and stability',
  cuda_memtest: 'Memory',
  dcgm_diag_r1: 'Diagnostics',
  dcgm_diag_r3: 'Diagnostics',
  gpu_burn: 'Load and stability',
  gpu_fryer: 'Load and stability',
  nccl_allreduce_multi: 'Interconnect',
  nccl_allreduce_single: 'Interconnect',
  nvlink_p2p: 'Interconnect'
};

// Typical durations in seconds, as the console shows them.
const TYPICAL_SECONDS: Record<string, number> = {
  cuda_memtest: 420,
  dcgm_diag_r1: 300,
  dcgm_diag_r3: 1800,
  gpu_burn: 600,
  gpu_fryer: 300,
  nccl_allreduce_multi: 600,
  nccl_allreduce_single: 600,
  nvlink_p2p: 10
};

export interface HealthCheck {
  description: string;
  key: string;
  multiNode: boolean;
  name: string;
  // Parameters and their defaults; only durations can be chosen.
  parameters: Record<
    string,
    { default: number; maximum: number; minimum: number }
  >;
}

// What --preset or --check asked for, before the catalogue is read.
export type ChecksInput =
  { checks: { key: string; seconds?: number }[] } | { preset: string };

export interface ChecksPlan {
  body: TirHealthChecksBody;
  // Like "about 25 min".
  estimate: string;
  warnings: string[];
}

export interface ChoiceFlags {
  check: string;
  preset: string;
}

const CHOICE_FLAGS: ChoiceFlags = { check: '--check', preset: '--preset' };

// ---- the catalogue ----

export async function readChecks(
  client: TirHealthCheckClient
): Promise<HealthCheck[]> {
  return (await client.listChecks())
    .filter((check) => !check.is_internal)
    .map(toHealthCheck);
}

function toHealthCheck(row: TirHealthCheckApiCheck): HealthCheck {
  const parameters: HealthCheck['parameters'] = {};
  for (const [name, schema] of Object.entries(
    row.parameter_schema?.properties ?? {}
  )) {
    if (schema.type === 'integer' && typeof schema.default === 'number') {
      const bound = (value: unknown) =>
        typeof value === 'number' ? value : (schema.default as number);
      parameters[name] = {
        default: schema.default,
        maximum: bound(schema.maximum),
        minimum: bound(schema.minimum)
      };
    }
  }
  return {
    description: row.description,
    key: row.test_key,
    multiNode: row.scope === 'multi_node',
    name: row.display_name,
    parameters
  };
}

// The console offers a check's shortest, default and longest duration only.
function durationChoices(check: HealthCheck): number[] {
  const duration = check.parameters[DURATION];
  return duration === undefined
    ? []
    : [...new Set([duration.minimum, duration.default, duration.maximum])].sort(
        (a, b) => a - b
      );
}

export function toCheckItem(check: HealthCheck): TirHealthCheckItem {
  const duration = check.parameters[DURATION]?.default ?? null;
  return {
    check: check.key,
    default_duration_seconds: duration,
    description: check.description,
    duration_choices_seconds: durationChoices(check),
    group: GROUPS[check.key] ?? 'Other checks',
    min_nodes: check.multiNode ? MULTI_NODE_MIN_NODES : 1,
    name: check.name,
    presets: PRESETS.filter((preset) => check.key in preset.checks).map(
      (preset) => preset.name
    ),
    typical_seconds: duration ?? TYPICAL_SECONDS[check.key] ?? null
  };
}

export function toPresetItems(
  checks: HealthCheck[]
): TirHealthCheckPresetItem[] {
  return PRESETS.map((preset) => {
    const choice = presetChoice(preset.name, checks);
    return {
      checks: checks
        .filter((check) => choice.has(check.key))
        .map((check) => ({
          check: check.key,
          duration_seconds:
            choice.get(check.key)?.[DURATION] ??
            check.parameters[DURATION]?.default ??
            null
        })),
      default: preset.name === DEFAULT_PRESET,
      description: preset.description,
      name: preset.name
    };
  });
}

// ---- the choice ----

// Checks by key, each with its tuning.
type Choice = Map<string, Record<string, number>>;

// Reads the flags before anything is sent. Undefined when neither is given.
export function parseChecksInput(
  options: { check?: string[]; preset?: string },
  flags: ChoiceFlags = CHOICE_FLAGS
): ChecksInput | undefined {
  const { check, preset } = options;
  if (check === undefined) {
    return preset === undefined ? undefined : { preset };
  }
  if (preset !== undefined) {
    throw usageError(
      `Pass ${flags.preset} or ${flags.check}, not both.`,
      `${flags.check} picks the checks one by one.`
    );
  }
  const checks = check.map((value) => parseCheck(value, flags.check));
  const keys = checks.map(({ key }) => key);
  const repeated = keys.find((key, index) => keys.indexOf(key) !== index);
  if (repeated !== undefined) {
    throw usageError(
      `Check ${repeated} is given more than once.`,
      `Pass each check once with ${flags.check}.`
    );
  }
  if (keys.filter(isDcgm).length > 1) {
    throw usageError(
      `${keys.filter(isDcgm).join(' and ')} are two levels of the same check.`,
      'Pass one of them: the full run includes everything the quick one checks.'
    );
  }
  return { checks };
}

function isDcgm(key: string): boolean {
  return /^dcgm_diag_/.test(key);
}

function parseCheck(
  value: string,
  flag: string
): { key: string; seconds?: number } {
  const [key = '', duration, ...rest] = value.trim().split(':');
  if (key === '' || rest.length > 0) {
    throw usageError(
      `"${value}" is not a check.`,
      `Pass ${flag} <check> or ${flag} <check>:<duration>. See ${tcCommand('health-check list')}.`
    );
  }
  if (duration === undefined) {
    return { key };
  }
  try {
    return { key, seconds: parseWaitTimeout(duration) / 1000 };
  } catch {
    throw usageError(
      `"${duration}" is not a duration.`,
      `Pass it like 30s, 10m or 1h, after the check and a colon.`
    );
  }
}

// What to send for a choice on this many nodes.
export function planChecks(
  input: ChecksInput,
  checks: HealthCheck[],
  nodeCount: number
): ChecksPlan {
  return buildPlan(
    'preset' in input
      ? presetChoice(input.preset, checks)
      : namedChoice(input.checks, checks, nodeCount),
    checks,
    nodeCount
  );
}

// A saved schedule's own checks, for an update that does not name new ones.
export function planSavedChecks(
  schedule: TirHealthCheckApiSchedule,
  checks: HealthCheck[],
  nodeCount: number
): ChecksPlan {
  const choice: Choice = new Map(
    schedule.test_keys.map((key) => [key, schedule.parameters[key] ?? {}])
  );
  return buildPlan(choice, checks, nodeCount);
}

function presetChoice(name: string, checks: HealthCheck[]): Choice {
  const preset = PRESETS.find((candidate) => candidate.name === name)!;
  const choice: Choice = new Map();
  for (const check of checks) {
    const wanted = preset.checks[check.key];
    if (wanted === undefined) {
      continue;
    }
    const duration = check.parameters[DURATION];
    choice.set(
      check.key,
      wanted === null || duration === undefined
        ? {}
        : {
            [DURATION]: Math.min(
              Math.max(wanted, duration.minimum),
              duration.maximum
            )
          }
    );
  }
  return choice;
}

function namedChoice(
  named: { key: string; seconds?: number }[],
  checks: HealthCheck[],
  nodeCount: number
): Choice {
  const choice: Choice = new Map();
  for (const { key, seconds } of named) {
    const check = checks.find((candidate) => candidate.key === key);
    if (check === undefined) {
      throw usageError(
        `${key} is not a check you can choose.`,
        `Run ${tcCommand('health-check list')}.`
      );
    }
    if (needsMoreNodes(check, nodeCount)) {
      throw usageError(
        `Check ${key} needs at least ${MULTI_NODE_MIN_NODES} nodes.`,
        'Choose more nodes, or leave this check out.'
      );
    }
    if (seconds === undefined) {
      choice.set(key, {});
      continue;
    }
    const offered = durationChoices(check);
    if (!offered.includes(seconds)) {
      throw usageError(
        offered.length === 0
          ? `Check ${key} has a fixed length.`
          : `Check ${key} cannot run for ${formatDuration(seconds)}.`,
        offered.length === 0
          ? `Pass ${key} without a duration.`
          : `Choose ${offered.map(formatDuration).join(', ')}.`
      );
    }
    choice.set(key, { [DURATION]: seconds });
  }
  return choice;
}

function needsMoreNodes(check: HealthCheck, nodeCount: number): boolean {
  return check.multiNode && nodeCount < MULTI_NODE_MIN_NODES;
}

// Checks go in the order E2E lists them, with only the tuning that differs
// from a check's default.
function buildPlan(
  choice: Choice,
  checks: HealthCheck[],
  nodeCount: number
): ChecksPlan {
  const chosen = checks.filter((check) => choice.has(check.key));
  const sent = chosen.filter((check) => !needsMoreNodes(check, nodeCount));
  if (sent.length === 0) {
    throw usageError(
      'None of these checks can run on these nodes.',
      `Choose other checks from ${tcCommand('health-check list')}.`
    );
  }

  const parameters: TirHealthCheckParameters = {};
  let seconds = 0;
  for (const check of sent) {
    const tuning = choice.get(check.key)!;
    for (const [name, limits] of Object.entries(check.parameters)) {
      const value = tuning[name] ?? limits.default;
      if (value !== limits.default) {
        parameters[check.key] = { ...parameters[check.key], [name]: value };
      }
    }
    seconds +=
      check.parameters[DURATION] === undefined
        ? (TYPICAL_SECONDS[check.key] ?? 0)
        : (tuning[DURATION] ?? check.parameters[DURATION].default);
  }
  return {
    body: {
      test_keys: sent.map((check) => check.key),
      ...(Object.keys(parameters).length === 0 ? {} : { parameters })
    },
    estimate: formatEstimate(seconds),
    warnings: chosen
      .filter((check) => needsMoreNodes(check, nodeCount))
      .map(
        (check) =>
          `Check ${check.key} is left out: it needs at least ${MULTI_NODE_MIN_NODES} nodes.`
      )
  };
}

export function toChoices(
  keys: string[],
  parameters: TirHealthCheckParameters
): TirHealthCheckChoice[] {
  return keys.map((check) => ({
    check,
    duration_seconds: parameters[check]?.[DURATION] ?? null
  }));
}

// The way --check takes it: 45s, 10m, 1h30m.
export function formatDuration(seconds: number): string {
  const parts = [
    [Math.floor(seconds / 3600), 'h'],
    [Math.floor(seconds / 60) % 60, 'm'],
    [seconds % 60, 's']
  ] as const;
  return parts
    .filter(([amount]) => amount > 0)
    .map(([amount, unit]) => `${amount}${unit}`)
    .join('');
}

// The console's rounding and wording.
export function formatEstimate(seconds: number): string {
  if (seconds < 60) {
    return 'under a minute';
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `about ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const text = `about ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return rest === 0 ? text : `${text} ${rest} min`;
}

// ---- create ----

const CREATE_FLAGS: ChoiceFlags = {
  check: '--health-check',
  preset: '--health-check-preset'
};

export function parseCreateChecks(options: {
  healthCheck?: string[];
  healthCheckPreset?: string;
}): ChecksInput | undefined {
  return parseChecksInput(
    {
      ...(options.healthCheck === undefined
        ? {}
        : { check: options.healthCheck }),
      ...(options.healthCheckPreset === undefined
        ? {}
        : { preset: options.healthCheckPreset })
    },
    CREATE_FLAGS
  );
}

// Adds the checks a new cluster runs on its nodes before it is Running.
export async function addCreateChecks(
  prepared: {
    body: { health_checks?: TirHealthChecksBody };
    warnings: string[];
  },
  client: TirHealthCheckClient,
  input: ChecksInput,
  nodeCount: number
): Promise<void> {
  const plan = planChecks(input, await readChecks(client), nodeCount);
  prepared.body.health_checks = plan.body;
  prepared.warnings.push(
    ...plan.warnings,
    `Health checks run on the nodes before the cluster is Running, which adds ${plan.estimate}. With --wait, allow for it in --wait-timeout. A failed check does not stop the cluster from starting.`
  );
}
