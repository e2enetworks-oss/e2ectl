// Checks and cleans up the values passed to volume commands.
import { CliError, EXIT_CODES } from '../../core/errors.js';

export function normalizePositiveInteger(
  value: string,
  label: string,
  flag: string
): number {
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new CliError(`${label} cannot be empty.`, {
      code: 'EMPTY_REQUIRED_VALUE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass a positive integer with ${flag}.`
    });
  }

  if (!/^\d+$/.test(normalized)) {
    throw new CliError(`${label} must be a positive integer.`, {
      code: 'INVALID_NUMERIC_VALUE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass a whole-number GB value with ${flag}, for example 250.`
    });
  }

  const parsed = Number(normalized);
  if (parsed <= 0) {
    throw new CliError(`${label} must be greater than zero.`, {
      code: 'INVALID_NUMERIC_VALUE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass a positive GB value with ${flag}, for example 250.`
    });
  }

  return parsed;
}

export function normalizeOptionalInteger(
  value: string | undefined,
  label: string,
  flag: string
): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new CliError(`${label} cannot be empty.`, {
      code: 'EMPTY_REQUIRED_VALUE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass a numeric value with ${flag}.`
    });
  }

  if (!/^\d+$/.test(normalized)) {
    throw new CliError(`${label} must be numeric.`, {
      code: 'INVALID_NUMERIC_VALUE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass the numeric identifier with ${flag}.`
    });
  }

  return Number(normalized);
}

export function normalizeOptionalString(
  value: string | undefined
): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const normalized = value.trim();
  return normalized.length === 0 ? undefined : normalized;
}
