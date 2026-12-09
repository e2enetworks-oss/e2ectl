// Input checks for the snapshot commands, and the API's known snapshot
// failures as public codes and next steps.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand, rebuildError, tirApiText } from '../api.js';

// The console's name rules: create takes up to 128, rename up to 255.
const CREATE_NAME_PATTERN = /^[0-9A-Za-z_-]{1,128}$/;
const RENAME_NAME_PATTERN = /^[0-9A-Za-z_-]{1,255}$/;

export const MIN_RETENTION = 1;
export const MAX_RETENTION = 60;

// minute, hour, day of month, month, day of week (0 and 7 are Sunday).
const CRON_RANGES: readonly (readonly [number, number])[] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7]
];

export function cmd(text: string): string {
  return `\`${formatTirCommand(text)}\``;
}

export function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

export function snapshotError(
  code: string,
  message: string,
  suggestion: string
): CliError {
  return new CliError(message, {
    code,
    exitCode: EXIT_CODES.general,
    suggestion
  });
}

export function snapshotNotFoundError(id: number): CliError {
  return snapshotError(
    'TIR_NOT_FOUND',
    `Snapshot ${id} was not found in this project.`,
    `Run ${cmd('vm snapshot list')}.`
  );
}

export function normalizeSnapshotName(value: string, rename: boolean): string {
  const name = value.trim();
  const pattern = rename ? RENAME_NAME_PATTERN : CREATE_NAME_PATTERN;
  if (!pattern.test(name)) {
    throw usageError(
      `Snapshot names use letters, digits, - and _ (up to ${rename ? 255 : 128}).`,
      'Pass a --name such as pre-upgrade.'
    );
  }
  return name;
}

// A five-field cron, read the way the API reads it: each field a star, a
// number, a range, a star or range with a step, or a comma list of those.
export function normalizeCron(value: string): string {
  const cron = value.trim().split(/\s+/).join(' ');
  const fields = cron.split(' ');
  const valid =
    fields.length === CRON_RANGES.length &&
    fields.every((field, index) => {
      const [low, high] = CRON_RANGES[index] ?? [0, 0];
      return field.split(',').every((term) => isCronTermValid(term, low, high));
    });
  if (!valid) {
    throw usageError(
      `"${value}" is not a 5-field cron.`,
      'Give a 5-field cron in IST, like `0 2 * * *`.'
    );
  }
  return cron;
}

function isCronTermValid(term: string, low: number, high: number): boolean {
  const [base = '', step, extra] = term.split('/');
  if (extra !== undefined) {
    return false;
  }
  if (step !== undefined) {
    if (!/^\d+$/.test(step) || Number(step) < 1 || Number(step) > high) {
      return false;
    }
  }
  if (base === '*') {
    return true;
  }
  const range = /^(\d+)-(\d+)$/.exec(base);
  if (range !== null) {
    const from = Number(range[1]);
    const to = Number(range[2]);
    return from >= low && to <= high && from <= to;
  }
  // A plain number cannot take a step: `5/10` is not a cron term.
  return (
    /^\d+$/.test(base) &&
    Number(base) >= low &&
    Number(base) <= high &&
    step === undefined
  );
}

export function normalizeRetention(value: string): number {
  const text = value.trim();
  const count = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!(count >= MIN_RETENTION && count <= MAX_RETENTION)) {
    throw usageError(
      `Retention must be between ${MIN_RETENTION} and ${MAX_RETENTION}.`,
      'Pass --retention 7 to keep the seven newest scheduled snapshots.'
    );
  }
  return count;
}

// Generic words for the platform's own machinery, and code identifiers
// (snake_case fields, CamelCase or acronym-led class names). A failure reason
// carrying one is replaced whole.
const INTERNAL_NAME =
  /\b(?:clusters?|pods?|pvcs?|workflows?|namespaces?|offsite|notebooks?|storage ?class(?:es)?)\b|\b[a-z0-9]+(?:_[a-z0-9]+)+\b/i;
const CAMEL_CASE =
  /\b(?:[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+|[A-Z]{2,}[a-z]{2,}\w*)\b/;

export function hasInternalName(text: string): boolean {
  return INTERNAL_NAME.test(text) || CAMEL_CASE.test(text);
}

// The API's sentence when it is safe to show, else the fallback.
export function publicText(
  text: string | null | undefined,
  fallback: string
): string | null {
  if (text === null || text === undefined || text.trim() === '') {
    return null;
  }
  return hasInternalName(text) ? fallback : text;
}

export interface ErrorContext {
  name?: string | undefined;
  snapshotId?: number | undefined;
  vmId?: number | undefined;
}

interface Rule {
  code: string;
  message: (context: ErrorContext) => string;
  pattern: RegExp;
  status: (status: number) => boolean;
  suggestion: (context: ErrorContext) => string;
}

const is =
  (...statuses: number[]) =>
  (status: number) =>
    statuses.includes(status);
const vmOf = (context: ErrorContext): string =>
  context.vmId === undefined ? '<vmId>' : String(context.vmId);
const snapshotOf = (context: ErrorContext): string =>
  context.snapshotId === undefined
    ? 'The snapshot'
    : `Snapshot ${context.snapshotId}`;

const RULES: Rule[] = [
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      `${snapshotOf(context)} was not found in this project.`,
    pattern: /Snapshot not found/i,
    status: is(404),
    suggestion: () => `Run ${cmd('vm snapshot list')}.`
  },
  {
    code: 'TIR_NOT_FOUND',
    message: (context) => `VM ${vmOf(context)} was not found in this project.`,
    pattern: /Compute not found/i,
    status: is(404),
    suggestion: () => `Run ${cmd('vm list')}.`
  },
  {
    code: 'TIR_VM_SNAPSHOT_PLAN_UNSUPPORTED',
    message: () => "This VM's plan does not support snapshots.",
    pattern: /not supported for this plan/i,
    status: is(400),
    suggestion: () => 'Snapshots work on VMs with a CPU or GPU plan.'
  },
  {
    code: 'TIR_VM_SNAPSHOT_UNAVAILABLE',
    message: () =>
      "Snapshots are not available for this VM's storage right now.",
    pattern: /is configured for storage class|can.t be enabled for this VM/i,
    status: is(412),
    suggestion: () => 'Contact E2E support.'
  },
  {
    code: 'TIR_VM_RECOVERY_MODE',
    message: (context) => `VM ${vmOf(context)} is in recovery mode.`,
    pattern: /rescue mode/i,
    status: is(412),
    suggestion: () => 'Contact support to turn it off.'
  },
  {
    code: 'TIR_VM_SNAPSHOT_NAME_TAKEN',
    message: (context) =>
      `A snapshot named '${context.name ?? ''}' already exists.`,
    pattern: /already exists for this VM/i,
    status: is(400),
    suggestion: () => 'Choose another name, or delete the old one.'
  },
  {
    code: 'TIR_VM_SNAPSHOT_SCHEDULE_UNAVAILABLE',
    message: () => 'The schedule could not be saved; nothing was changed.',
    pattern: /Could not apply the snapshot schedule/i,
    status: is(503),
    suggestion: () => 'Try again in a moment.'
  },
  {
    code: 'TIR_VM_SNAPSHOT_NOT_READY',
    message: (context) => `${snapshotOf(context)} is not ready to restore.`,
    pattern: /not ready to restore/i,
    status: is(400),
    suggestion: () => 'Wait for it to finish, or choose a ready snapshot.'
  },
  {
    code: 'TIR_VM_SNAPSHOT_GONE',
    message: () =>
      'This snapshot no longer exists on the platform and has no object-storage copy, so there is nothing left to restore from.',
    pattern: /nothing left to restore from/i,
    status: is(412),
    suggestion: (context) =>
      `Take a new snapshot with ${cmd(`vm snapshot create ${vmOf(context)}`)}.`
  },
  {
    code: 'TIR_VM_SNAPSHOT_VM_NOT_STOPPED',
    message: () =>
      'Restoring from the object-storage copy needs the VM stopped.',
    pattern: /must be stopped before restoring/i,
    status: is(400),
    suggestion: (context) =>
      `Stop it with ${cmd(`vm stop ${vmOf(context)} --wait`)}, then try again.`
  },
  {
    code: 'TIR_VM_SNAPSHOT_RESTORE_IN_PROGRESS',
    message: () => 'A restore is already running for this VM.',
    pattern: /restore is already in progress/i,
    status: is(400),
    suggestion: () => 'Wait for it to finish.'
  },
  {
    code: 'TIR_VM_SNAPSHOT_NOT_READY',
    message: () => 'The object-storage copy is not ready yet.',
    pattern: /not in a restorable/i,
    status: is(400),
    suggestion: () => 'Wait for the copy to finish, then try again.'
  },
  {
    code: 'TIR_VM_SNAPSHOT_BUSY',
    message: () =>
      'A copy of this snapshot is still being written to object storage.',
    pattern: /backup is already in progress/i,
    status: is(400),
    suggestion: () => 'Wait for it to finish, then try again.'
  }
];

const USAGE_PATTERN =
  /must be at most|unsupported character|is required|must be a 5-field cron|must be between/i;

// Maps a failed snapshot call to this product's code and next step. Leaves
// alone what is sorted elsewhere: a 403, and a retryable read.
export function explainError(
  error: unknown,
  context: ErrorContext = {}
): unknown {
  if (!(error instanceof AppError) || !remappable(error)) {
    return error;
  }
  const status = error.httpStatus ?? 0;
  const text = `${tirApiText(error)} ${error.message}`;
  const rule = RULES.find(
    (candidate) => candidate.status(status) && candidate.pattern.test(text)
  );
  if (rule !== undefined) {
    return rebuildError(error, {
      code: rule.code,
      exitCode: EXIT_CODES.general,
      message: rule.message(context),
      suggestion: rule.suggestion(context)
    });
  }
  // Any other 404 is a project or location this key cannot see.
  if (status === 404) {
    return rebuildError(error, {
      code: 'TIR_NOT_FOUND',
      details: [],
      exitCode: EXIT_CODES.general,
      message: hasInternalName(error.message)
        ? 'TIR could not find that resource.'
        : error.message,
      suggestion: `Run ${cmd('project list')}, then ${cmd('configure')}.`
    });
  }
  if (status === 400 && USAGE_PATTERN.test(text)) {
    return rebuildError(error, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      message: hasInternalName(error.message)
        ? 'The API refused a value.'
        : error.message,
      suggestion: 'Check the values against the command help.'
    });
  }
  if (error.code === 'TIR_WRITE_UNCERTAIN') {
    return rebuildError(error, {
      code: error.code,
      details: [],
      message: 'The change may have gone through.',
      suggestion: `Check ${cmd('vm snapshot list')} before running it again.`
    });
  }
  return hasInternalName(error.message)
    ? rebuildError(error, {
        code: error.code,
        details: [],
        message:
          status >= 500
            ? 'TIR could not finish the request.'
            : 'TIR refused the request.',
        suggestion: error.suggestion
      })
    : error;
}

// A 403 is sorted by the shared mapping and a retryable read must stay
// retryable; everything else with an HTTP status is this product's to name.
function remappable(error: AppError): boolean {
  const status = error.httpStatus;
  return (
    status !== undefined &&
    status !== 401 &&
    status !== 403 &&
    error.exitCode !== EXIT_CODES.network
  );
}

// A create or delete the platform failed to carry out answers 412 with its
// own text: the cut or delete may be half done. Run after explainError, so a
// 412 it already named (storage, recovery mode) keeps its code.
export function uncertainSnapshotWrite(
  error: unknown,
  message: string,
  suggestion: string
): unknown {
  if (
    error instanceof AppError &&
    (error.code === 'TIR_WRITE_UNCERTAIN' ||
      (error.httpStatus === 412 && !error.code.startsWith('TIR_VM_')))
  ) {
    return rebuildError(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      details: [],
      exitCode: EXIT_CODES.general,
      message,
      suggestion
    });
  }
  return error;
}
