import { CliError, EXIT_CODES } from './errors.js';

// Checks for values typed on the command line, shared by every product.
// label names the value ("Node ID"), flag says where it goes ("--node-id").

export function normalizeOptionalNumericId(
  value: string | undefined,
  label: string,
  flag: string
): number | null {
  return value === undefined
    ? null
    : normalizeRequiredNumericId(value, label, flag);
}

export function normalizeRequiredNumericId(
  value: string,
  label: string,
  flag: string
): number {
  const normalized = normalizeRequiredString(value, label, flag);

  if (/^\d+$/.test(normalized)) {
    const parsed = Number(normalized);
    if (parsed > Number.MAX_SAFE_INTEGER) {
      throw new CliError(`${label} is too large to represent safely.`, {
        code: 'INVALID_NUMERIC_ID',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass a valid numeric ${label.toLowerCase()} with ${flag}.`
      });
    }
    return parsed;
  }

  throw new CliError(`${label} must be numeric.`, {
    code: 'INVALID_NUMERIC_ID',
    exitCode: EXIT_CODES.usage,
    suggestion: `Pass the numeric ${label.toLowerCase()} with ${flag}.`
  });
}

// An id that must be a whole number above 0, such as every TIR id.
export function normalizePositiveId(
  value: string,
  label: string,
  flag: string
): number {
  const id = normalizeRequiredNumericId(value, label, flag);
  if (id > 0) {
    return id;
  }

  throw new CliError(`${label} must be greater than 0.`, {
    code: 'INVALID_NUMERIC_ID',
    exitCode: EXIT_CODES.usage,
    suggestion: `Pass a ${label.toLowerCase()} from 1 up with ${flag}.`
  });
}

// The values of a repeatable id flag. Giving the same id twice is a usage
// error, not something to quietly drop.
export function normalizePositiveIds(
  values: string[],
  label: string,
  flag: string
): number[] {
  const ids = values.map((value) => normalizePositiveId(value, label, flag));
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) {
    throw new CliError(`${label} ${repeated} is given more than once.`, {
      code: 'DUPLICATE_ID',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass each ${label.toLowerCase()} once with ${flag}.`
    });
  }

  return ids;
}

// One filter value from a comma list or a repeated flag: "a,b" and
// --status a --status b mean the same. Trimmed, empty parts dropped, order kept,
// duplicates dropped. Nothing left is a usage error, never "list everything".
export function normalizeListFilter(values: readonly string[]): string[] {
  const result: string[] = [];
  for (const value of values) {
    for (const part of value.split(',')) {
      const trimmed = part.trim();
      if (trimmed !== '' && !result.includes(trimmed)) {
        result.push(trimmed);
      }
    }
  }

  if (result.length === 0) {
    throw emptyListFilterError();
  }

  return result;
}

// The id version: split like normalizeListFilter, then every part through
// normalizePositiveId; a repeated id is a usage error, as it is for
// normalizePositiveIds.
export function normalizeIdList(
  values: readonly string[],
  label: string,
  flag: string
): number[] {
  const parts = values
    .flatMap((value) => value.split(','))
    .map((part) => part.trim());
  const present = parts.filter((part) => part !== '');
  if (present.length === 0) {
    throw emptyListFilterError();
  }

  return normalizePositiveIds(present, label, flag);
}

function emptyListFilterError(): CliError {
  return new CliError('The filter has no values.', {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion: 'Pass at least one value, or leave the flag out.'
  });
}

export function normalizeRequiredString(
  value: string,
  label: string,
  flag: string
): string {
  const normalized = value.trim();
  if (normalized.length > 0) {
    return normalized;
  }

  throw new CliError(`${label} cannot be empty.`, {
    code: 'EMPTY_REQUIRED_VALUE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Pass a non-empty value with ${flag}.`
  });
}

// A whole number at or above min, such as a size in GB.
export function normalizeMinimumInteger(
  value: string,
  label: string,
  flag: string,
  min: number
): number {
  const normalized = value.trim();
  const parsed = /^\d+$/.test(normalized) ? Number(normalized) : Number.NaN;
  if (parsed >= min && parsed <= Number.MAX_SAFE_INTEGER) {
    return parsed;
  }

  throw new CliError(`${label} must be a whole number of at least ${min}.`, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Pass ${flag} ${min} or more.`
  });
}
