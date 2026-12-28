// Schedule checks: the flags of a schedule edit, the rule being edited, its
// name, and the per-rule results a save returns.
import { AppError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand } from '../api.js';
import { NOUN, PRODUCT } from './constants.js';
import { groupError, usageError } from './errors.js';
import { publicText } from './mappers.js';
import { normalizeCron, optional, parseCount, parseHold } from './settings.js';
import type {
  TirAutoscaleGroupApiSchedule,
  TirAutoscaleGroupApiScheduleResult,
  TirAutoscaleGroupScheduleOptions
} from './types.js';

// Any schedule that was not saved is a failure: the group exists and bills but
// will not scale as asked.
export function assertSchedulesSaved(
  id: number,
  results: TirAutoscaleGroupApiScheduleResult[] | undefined,
  notes: string[] = []
): void {
  const failed = (results ?? []).filter((result) => !result.success);
  if (failed.length === 0) {
    return;
  }
  const lines = failed.map((result) => {
    const name = result.input?.name ?? 'a schedule';
    return `${name}: ${scheduleErrorText(result.errors)}`;
  });
  throw new AppError(
    `${NOUN} ${id} was saved, but ${failed.length} schedule(s) failed. The group is billed and will not scale as asked.`,
    {
      code: 'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED',
      details: [...lines, ...notes],
      doneIds: [id],
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`${PRODUCT} schedule list ${id}`)}\` and add what is missing with \`${formatTirCommand(`${PRODUCT} schedule create ${id}`)}\`.`
    }
  );
}

interface ScheduleEdit {
  cron: string | undefined;
  // undefined: unchanged; null: permanent.
  hold: number | null | undefined;
}

export function parseScheduleEdit(
  options: TirAutoscaleGroupScheduleOptions
): ScheduleEdit {
  if (
    options.cron === undefined &&
    options.vms === undefined &&
    options.hold === undefined &&
    options.name === undefined
  ) {
    throw usageError(
      'Nothing to change.',
      'Pass at least one of --cron, --vms, --hold and --name.'
    );
  }
  return {
    cron: optional(options.cron, (value) => normalizeCron(value, '--cron')),
    hold: optional(options.hold, (value) => parseHold(value, '--hold'))
  };
}

export function applyScheduleEdit(
  target: TirAutoscaleGroupApiSchedule,
  schedules: TirAutoscaleGroupApiSchedule[],
  options: TirAutoscaleGroupScheduleOptions,
  edit: ScheduleEdit
): TirAutoscaleGroupApiSchedule {
  return {
    ...target,
    cron_expression: edit.cron ?? target.cron_expression,
    duration_seconds:
      edit.hold === undefined ? (target.duration_seconds ?? null) : edit.hold,
    name:
      options.name === undefined
        ? (target.name ?? '')
        : normalizeScheduleName(options.name, schedules, target.id),
    target_min_replicas:
      options.vms === undefined
        ? target.target_min_replicas
        : parseCount(options.vms, '--vms', target.target_max_replicas)
  };
}

export function sameSchedule(
  a: TirAutoscaleGroupApiSchedule,
  b: TirAutoscaleGroupApiSchedule
): boolean {
  return (
    a.cron_expression === b.cron_expression &&
    (a.duration_seconds ?? null) === (b.duration_seconds ?? null) &&
    (a.name ?? '') === (b.name ?? '') &&
    a.target_min_replicas === b.target_min_replicas
  );
}

// A per-rule refusal in the CLI's words; the API names its fields.
const SCHEDULE_ERRORS: [RegExp, (match: RegExpExecArray) => string][] = [
  [
    /could not parse cron_expression '([^']*)'/i,
    (match) => `the cron "${match[1] ?? ''}" is not valid`
  ],
  [
    /target_max_replicas must be greater|target_min_replicas/i,
    () => 'the count must be below the group maximum'
  ],
  [
    /target_max_replicas cannot exceed/i,
    () => 'the maximum is above the limit of 60'
  ],
  [/duration_seconds/i, () => 'the hold must be from 1m to 30d, or permanent'],
  [/cron_expression is required/i, () => 'a cron is required'],
  [/timezone_name/i, () => 'the time zone is not valid']
];

function scheduleErrorText(errors: unknown): string {
  if (typeof errors !== 'string') {
    return 'refused';
  }
  for (const [pattern, text] of SCHEDULE_ERRORS) {
    const match = pattern.exec(errors);
    if (match !== null) {
      return text(match);
    }
  }
  return publicText(errors, 'refused') ?? 'refused';
}

export function findSchedule(
  id: number,
  schedules: TirAutoscaleGroupApiSchedule[],
  policyId: number
): TirAutoscaleGroupApiSchedule {
  const schedule = schedules.find((candidate) => candidate.id === policyId);
  if (schedule === undefined) {
    throw groupError(
      'TIR_NOT_FOUND',
      `Schedule ${policyId} is not on ${NOUN} ${id}.`,
      `Run \`${formatTirCommand(`${PRODUCT} schedule list ${id}`)}\`.`
    );
  }
  return schedule;
}

const MAX_SCHEDULE_NAME_LENGTH = 128;

// A rule name no other rule uses: a save matches an unnamed new rule to an
// existing one by name.
export function normalizeScheduleName(
  value: string,
  schedules: TirAutoscaleGroupApiSchedule[],
  ownId: number | undefined
): string {
  const name = value.trim();
  if (name === '') {
    throw usageError('A schedule name cannot be empty.', 'Pass a --name.');
  }
  if (name.length > MAX_SCHEDULE_NAME_LENGTH) {
    throw usageError(
      `A schedule name can have up to ${MAX_SCHEDULE_NAME_LENGTH} characters.`,
      'Pass a shorter --name.'
    );
  }
  if (
    schedules.some(
      (schedule) => schedule.name === name && schedule.id !== ownId
    )
  ) {
    throw usageError(
      `Another schedule on this group is already named "${name}".`,
      'Pass a different --name.'
    );
  }
  return name;
}
