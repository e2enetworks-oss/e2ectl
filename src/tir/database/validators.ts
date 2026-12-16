import { isIP } from 'node:net';

import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import type { TirDatabaseAllowlistEntry } from './types.js';

const DATABASE_NAME_PATTERN = /^[a-z][a-z0-9-]{1,48}[a-z0-9]$/;
const ADMIN_USERNAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;
const SNAPSHOT_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const RESERVED_ADMIN_USERNAMES = new Set([
  'postgres',
  'replicator',
  'e2emanaged',
  'pg_monitor',
  'pg_read_all_data',
  'pg_write_all_data',
  'pg_signal_backend'
]);
const MIN_DISK_GB = 30;
const MAX_DISK_GB = 2000;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 64;
const MAX_ALLOWLIST_ENTRIES = 50;
const MAX_LABEL_LENGTH = 63;
const MIN_RETENTION = 1;
const MAX_RETENTION = 60;
const MIN_SNAPSHOT_NAME_LENGTH = 1;
const MAX_SNAPSHOT_NAME_LENGTH = 63;

export const DATABASE_INTERVALS = ['1h', '6h', '1d', '7d', '30d'] as const;

export function normalizeDatabaseId(value: string): number {
  return normalizePositiveId(value, 'Database ID', '<databaseId>');
}

export function normalizeSnapshotId(value: string): number {
  return normalizePositiveId(value, 'Snapshot ID', '<snapshotId>');
}

export function normalizeParameterGroupId(value: string): number {
  return normalizePositiveId(
    value,
    'Parameter group ID',
    '--parameter-group-id'
  );
}

export function normalizeVpcId(value: string): number {
  return normalizePositiveId(value, 'VPC ID', '--vpc-id');
}

export function normalizeSubnetId(value: string): number {
  return normalizePositiveId(value, 'Subnet ID', '--subnet-id');
}

export function normalizeDatabaseName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (
    name.length < 3 ||
    name.length > 50 ||
    !DATABASE_NAME_PATTERN.test(name)
  ) {
    throw usageError(
      'Database names are 3-50 characters: start with a lowercase letter, end with a lowercase letter or digit, and use lowercase letters, digits and hyphens.',
      'Pass a --name such as orders.'
    );
  }
  return name;
}

export function normalizeSnapshotName(value: string): string {
  const name = normalizeRequiredString(value, 'Snapshot name', '--name');
  if (
    name.length < MIN_SNAPSHOT_NAME_LENGTH ||
    name.length > MAX_SNAPSHOT_NAME_LENGTH ||
    !SNAPSHOT_NAME_PATTERN.test(name)
  ) {
    throw usageError(
      `Snapshot names are 1-${MAX_SNAPSHOT_NAME_LENGTH} lowercase letters, digits and hyphens, starting and ending with a letter or digit.`,
      'Pass a --name such as before-upgrade.'
    );
  }
  return name;
}

export function normalizeDiskSize(value: string): number {
  const disk = parseInteger(value);
  if (disk === null || disk < MIN_DISK_GB || disk > MAX_DISK_GB) {
    throw usageError(
      `Disk size must be a whole number of GB between ${MIN_DISK_GB} and ${MAX_DISK_GB}.`,
      'Pass --disk between 30 and 2000.'
    );
  }
  return disk;
}

export function normalizeAdminUsername(value: string | undefined): string {
  const username = (value ?? 'admin').trim();
  if (!ADMIN_USERNAME_PATTERN.test(username)) {
    throw usageError(
      'The admin username starts with a lowercase letter and uses lowercase letters, digits and underscores (1-63).',
      'Pass --admin-username such as admin.'
    );
  }
  if (RESERVED_ADMIN_USERNAMES.has(username) || username.startsWith('pg_')) {
    throw usageError(
      `"${username}" is a reserved system username.`,
      'Choose another --admin-username.'
    );
  }
  return username;
}

export function normalizeAdminPassword(value: string): string {
  if (
    value.length < MIN_PASSWORD_LENGTH ||
    value.length > MAX_PASSWORD_LENGTH ||
    !/[A-Z]/u.test(value) ||
    !/[a-z]/u.test(value) ||
    !/\d/u.test(value) ||
    !/[^A-Za-z0-9]/u.test(value)
  ) {
    throw usageError(
      `Passwords are ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} characters and include an uppercase letter, a lowercase letter, a digit and a symbol.`,
      'Use a password that meets the rule and pass it with --admin-password-file or on the hidden prompt.'
    );
  }
  return value;
}

export function normalizeAllowlist(
  values: readonly string[]
): TirDatabaseAllowlistEntry[] {
  if (values.length === 0) {
    throw usageError(
      'Give at least one --cidr. The public endpoint has no access without one.',
      'Pass --cidr 203.0.113.42 (or a CIDR) once or more.'
    );
  }

  const entries: TirDatabaseAllowlistEntry[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const colon = value.indexOf(':');
    const rawCidr = (colon === -1 ? value : value.slice(0, colon)).trim();
    const label = (colon === -1 ? '' : value.slice(colon + 1)).trim();
    if (label.includes(':')) {
      throw usageError(
        `The allowlist label in "${value}" contains a colon.`,
        'Use --cidr <cidr>:<label> with no colon in the label.'
      );
    }
    if (label.length > MAX_LABEL_LENGTH) {
      throw usageError(
        `Allowlist labels are at most ${MAX_LABEL_LENGTH} characters.`,
        'Shorten the label after the colon.'
      );
    }
    const cidr = normalizeCidr(rawCidr);
    if (cidr === undefined) {
      throw usageError(
        `"${rawCidr}" is not an IPv4 address or CIDR range.`,
        'Pass an IPv4 address such as 203.0.113.42 or a range such as 198.51.100.0/24.'
      );
    }
    // Any address with /0 is the whole internet, so a slip for /32 or /30 must
    // not open the database to it; only the plain spelling does.
    const address = rawCidr.split('/')[0];
    if (cidr === '0.0.0.0/0' && address !== '0.0.0.0') {
      throw usageError(
        `${rawCidr} would allow anyone.`,
        `Use 0.0.0.0/0 to allow anyone, or ${address} for that one address.`
      );
    }
    if (seen.has(cidr)) {
      continue;
    }
    seen.add(cidr);
    entries.push({ cidr, label });
  }

  if (entries.length > MAX_ALLOWLIST_ENTRIES) {
    throw usageError(
      `The allowlist allows at most ${MAX_ALLOWLIST_ENTRIES} entries.`,
      'Remove some --cidr values.'
    );
  }

  return entries;
}

export function normalizeCron(value: string): string {
  const parts = value.trim().split(/\s+/u);
  if (parts.length !== 5) {
    throw usageError(
      'A cron expression has exactly five fields: minute hour day month weekday.',
      'Pass --cron like "0 2 * * *" or "0 */6 * * *".'
    );
  }
  const ranges: [number, number][] = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 7]
  ];
  for (const [index, part] of parts.entries()) {
    const [low, high] = ranges[index]!;
    for (const item of part.split(',')) {
      if (!isCronItemValid(item, low, high)) {
        throw usageError(
          `Cron field "${part}" is not valid (allowed ${low}-${high}).`,
          'Pass --cron like "0 2 * * *".'
        );
      }
    }
  }
  // A snapshot runs at most once an hour: the minute must be one number.
  if (!/^\d+$/u.test(parts[0]!)) {
    throw usageError(
      'Snapshots run at most once an hour.',
      'Set the minute to one number, like "30 * * * *" for hourly at :30.'
    );
  }
  return parts.join(' ');
}

export function normalizeRetention(value: string): number {
  const retention = parseInteger(value);
  if (
    retention === null ||
    retention < MIN_RETENTION ||
    retention > MAX_RETENTION
  ) {
    throw usageError(
      `Retention must be between ${MIN_RETENTION} and ${MAX_RETENTION} snapshots.`,
      'Pass --retention 1-60.'
    );
  }
  return retention;
}

export function normalizeReplicaName(value: string): string {
  const name = normalizeRequiredString(value, 'Replica name', '--replica');
  if (!/-r\d+$/u.test(name)) {
    throw usageError(
      `"${name}" is not a read replica name.`,
      'Use the node name from `tir database node list` or the `replica add` output, such as pg-9101-r1.'
    );
  }
  return name;
}

export function normalizeMetricKey(value: string): string {
  const key = normalizeRequiredString(value, 'Metric', '--metric');
  return key;
}

export function normalizeSource(
  value: string | undefined
): 'customer_action' | 'system_event' | undefined {
  if (value === undefined) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'manual') {
    return 'customer_action';
  }
  if (normalized === 'automatic') {
    return 'system_event';
  }
  throw usageError(
    `--source must be manual or automatic.`,
    'Pass --source manual or --source automatic.'
  );
}

export function normalizeActivityLimit(value: string | undefined): number {
  if (value === undefined) {
    return 50;
  }
  const limit = parseInteger(value);
  if (limit === null || limit < 0) {
    throw usageError(
      '--limit must be a whole number, 0 for all.',
      'Pass --limit 50, or --limit 0 for everything.'
    );
  }
  return limit;
}

// The CLI spells the 24-hour window 1d; the API takes 24h.
export function normalizeInterval(value: string | undefined): {
  cli: string;
  api: string;
} {
  const interval = value ?? '1h';
  if (!(DATABASE_INTERVALS as readonly string[]).includes(interval)) {
    throw usageError(
      `--interval must be one of ${DATABASE_INTERVALS.join(', ')}.`,
      'Pass a listed --interval.'
    );
  }
  return { api: interval === '1d' ? '24h' : interval, cli: interval };
}

export function normalizePurpose(
  value: string | undefined
): 'application' | 'reporting' {
  const purpose = value ?? 'application';
  if (purpose !== 'application' && purpose !== 'reporting') {
    throw usageError(
      '--purpose must be application or reporting.',
      'Pass --purpose application (reads and writes) or --purpose reporting (read-only).'
    );
  }
  return purpose;
}

export function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

function parseInteger(value: string): number | null {
  const trimmed = value.trim();
  return /^\d+$/u.test(trimmed) ? Number(trimmed) : null;
}

// Returns the canonical CIDR (bare address becomes /32, host bits masked) or
// undefined when the value is not IPv4.
function normalizeCidr(value: string): string | undefined {
  const slash = value.indexOf('/');
  const address = slash === -1 ? value : value.slice(0, slash);
  const prefixText = value.slice(slash + 1);
  if (slash !== -1 && !/^\d{1,2}$/u.test(prefixText)) {
    return undefined;
  }
  const prefix = slash === -1 ? 32 : Number(prefixText);
  if (isIP(address) !== 4 || prefix < 0 || prefix > 32) {
    return undefined;
  }

  const octets = address.split('.').map((part) => Number(part));
  const asNumber =
    ((octets[0]! * 256 + octets[1]!) * 256 + octets[2]!) * 256 + octets[3]!;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (asNumber & mask) >>> 0;
  const canonical = [
    (network >>> 24) & 0xff,
    (network >>> 16) & 0xff,
    (network >>> 8) & 0xff,
    network & 0xff
  ].join('.');
  return `${canonical}/${prefix}`;
}

function isCronItemValid(item: string, low: number, high: number): boolean {
  if (item === '') {
    return false;
  }
  const [base, stepText, extra] = item.split('/');
  if (extra !== undefined) {
    return false;
  }
  if (stepText !== undefined) {
    const step = Number(stepText);
    if (!Number.isInteger(step) || step <= 0) {
      return false;
    }
  }
  if (base === '*') {
    return true;
  }
  const rangeMatch = /^(\d+)-(\d+)$/u.exec(base ?? '');
  if (rangeMatch !== null) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    return start >= low && end <= high && end >= start;
  }
  if (/^\d+$/u.test(base ?? '')) {
    const single = Number(base);
    return single >= low && single <= high;
  }
  return false;
}
