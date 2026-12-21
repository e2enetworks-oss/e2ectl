// Flag and argument checks. Everything here runs before any call, so a
// mistake never reaches the API.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import {
  TIR_VECTOR_DB_INTERVALS,
  TIR_VECTOR_DB_METRIC_NAMES,
  TIR_VECTOR_DB_METRICS
} from './metrics.js';
import type {
  TirVectorDbInterval,
  TirVectorDbMetricName,
  TirVectorDbWaitOptions
} from './types.js';

const MAX_NODES = 10;
export const MIN_NODES = 3;
const NAME_MAX_LENGTH = 50;
const COLLECTION_NAME_MAX_LENGTH = 255;
const VECTOR_DB_NAME_PATTERN = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/;

const DISTANCE_CHOICES: Readonly<Record<string, string>> = {
  cosine: 'Cosine',
  dot: 'Dot',
  euclid: 'Euclid',
  manhattan: 'Manhattan'
};

export function assertVectorDbId(value: string): number {
  return normalizePositiveId(value, 'Vector database ID', '<vectorDbId>');
}

export function assertSnapshotId(value: string): number {
  return normalizePositiveId(value, 'Snapshot ID', '<snapshotId>');
}

export function assertVectorDbName(value: string): string {
  const name = normalizeRequiredString(value, 'Vector database name', '--name');
  if (name.length > NAME_MAX_LENGTH || !VECTOR_DB_NAME_PATTERN.test(name)) {
    throw new CliError(`Vector database name "${name}" is not allowed.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Use lowercase letters, digits and hyphens; start and end with a letter or digit; at most 50 characters.'
    });
  }
  return name;
}

export function assertCollectionName(value: string): string {
  const name = normalizeRequiredString(
    value,
    'Collection name',
    '--collection-name'
  );
  if (name.length > COLLECTION_NAME_MAX_LENGTH) {
    throw new CliError(
      `Collection name must be at most ${COLLECTION_NAME_MAX_LENGTH} characters.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass a shorter --collection-name.'
      }
    );
  }
  return name;
}

export function parseNodeCount(value: string): number {
  const text = value.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < MIN_NODES || parsed > MAX_NODES) {
    throw new CliError(
      `Node count must be a whole number from ${MIN_NODES} to ${MAX_NODES}.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass --nodes ${MIN_NODES} to ${MAX_NODES}.`
      }
    );
  }
  return parsed;
}

export function parseDiskSize(value: string): number {
  const text = value.trim();
  if (!/^\d+$/.test(text)) {
    throw new CliError('--disk must be a whole number of GB.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass a size in whole GB, such as --disk 100.'
    });
  }
  return Number(text);
}

export function parseMinimumInteger(
  value: string,
  label: string,
  flag: string,
  min: number
): number {
  const text = value.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new CliError(`${label} must be a whole number of at least ${min}.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass ${flag} ${min} or more.`
    });
  }
  return parsed;
}

export function parseDistance(value: string): string {
  const normalized = value.trim().toLowerCase();
  const canonical = DISTANCE_CHOICES[normalized];
  if (canonical === undefined) {
    throw new CliError(`Distance "${value}" is not allowed.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Use one of: cosine, euclid, dot, manhattan.'
    });
  }
  return canonical;
}

export function parseMetricName(value: string): TirVectorDbMetricName {
  if (value in TIR_VECTOR_DB_METRICS) {
    return value as TirVectorDbMetricName;
  }
  throw new CliError(`Metric "${value}" is not known.`, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Use one of: ${TIR_VECTOR_DB_METRIC_NAMES.join(', ')}.`
  });
}

export function parseInterval(value: string): TirVectorDbInterval {
  if ((TIR_VECTOR_DB_INTERVALS as readonly string[]).includes(value)) {
    return value as TirVectorDbInterval;
  }
  throw new CliError(`Interval "${value}" is not allowed.`, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Use one of: ${TIR_VECTOR_DB_INTERVALS.join(', ')}.`
  });
}

export function readWaitTimeout(
  options: TirVectorDbWaitOptions
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout)
    : undefined;
}
