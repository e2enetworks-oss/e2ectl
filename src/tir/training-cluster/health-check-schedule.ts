// The schedule's flags, and what a save sends: always every field.
import { stableStringify } from '../../core/json.js';
import { usageError } from './errors.js';
import { WEEKDAYS } from './health-check-items.js';
import type { ChecksPlan } from './health-check-selection.js';
import type {
  TirHealthCheckApiNode,
  TirHealthCheckApiSchedule,
  TirHealthCheckScheduleBody,
  TirHealthCheckTimingOptions
} from './health-check-types.js';

export type Timing = Pick<
  TirHealthCheckScheduleBody,
  'day_of_month' | 'day_of_week' | 'frequency' | 'hour'
>;

export interface Targets {
  all: boolean;
  nodes: TirHealthCheckApiNode[];
}

export function assertScheduleChange(
  options: TirHealthCheckTimingOptions,
  other: boolean
): void {
  const { dayOfMonth, dayOfWeek, frequency, hour } = options;
  if (
    !other &&
    [dayOfMonth, dayOfWeek, frequency, hour].every(
      (value) => value === undefined
    )
  ) {
    throw usageError(
      'Nothing to change.',
      'Pass --frequency, --hour, --day-of-week, --day-of-month, --node-name, --preset or --check.'
    );
  }
}

// The flags over the current timing. A day counts only for its own
// frequency; the console starts from Monday and from the 1st.
export function parseTiming(
  options: TirHealthCheckTimingOptions,
  current: Timing
): Timing {
  const frequency = options.frequency ?? current.frequency;
  const { dayOfMonth, dayOfWeek } = options;
  if (dayOfWeek !== undefined && frequency !== 'weekly') {
    throw usageError(
      '--day-of-week is for a weekly schedule.',
      'Add --frequency weekly, or leave it out.'
    );
  }
  if (dayOfMonth !== undefined && frequency !== 'monthly') {
    throw usageError(
      '--day-of-month is for a monthly schedule.',
      'Add --frequency monthly, or leave it out.'
    );
  }
  return {
    day_of_month:
      frequency !== 'monthly'
        ? null
        : dayOfMonth === undefined
          ? (current.day_of_month ?? 1)
          : parseInRange(dayOfMonth, '--day-of-month', 1, 28),
    day_of_week:
      frequency !== 'weekly'
        ? null
        : dayOfWeek === undefined
          ? (current.day_of_week ?? 0)
          : WEEKDAYS.indexOf(dayOfWeek),
    frequency,
    hour:
      options.hour === undefined
        ? current.hour
        : parseInRange(options.hour, '--hour', 0, 23)
  };
}

function parseInRange(
  value: string,
  flag: string,
  min: number,
  max: number
): number {
  const text = value.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (parsed >= min && parsed <= max) {
    return parsed;
  }
  throw usageError(
    `${flag} must be a whole number from ${min} to ${max}.`,
    `Pass ${flag} ${min} to ${max}.`
  );
}

export function savedTiming(schedule: TirHealthCheckApiSchedule): Timing {
  return {
    day_of_month: schedule.day_of_month,
    day_of_week: schedule.day_of_week,
    frequency: schedule.frequency,
    hour: schedule.hour
  };
}

export function scheduleBody(
  timing: Timing,
  targets: Targets,
  plan: ChecksPlan
): TirHealthCheckScheduleBody {
  return {
    ...timing,
    all_nodes: targets.all,
    node_names: targets.all ? [] : targets.nodes.map((node) => node.alias),
    parameters: plan.body.parameters ?? {},
    test_keys: plan.body.test_keys
  };
}

// Compared with lists sorted: E2E may keep nodes and checks in another order.
export function sameSchedule(
  body: TirHealthCheckScheduleBody,
  schedule: TirHealthCheckApiSchedule
): boolean {
  const text = (value: TirHealthCheckScheduleBody) =>
    stableStringify({
      ...value,
      node_names: [...value.node_names].sort(),
      test_keys: [...value.test_keys].sort()
    });
  return (
    text(body) ===
    text({
      ...savedTiming(schedule),
      all_nodes: schedule.all_nodes,
      node_names: schedule.node_names,
      parameters: schedule.parameters,
      test_keys: schedule.test_keys
    })
  );
}
