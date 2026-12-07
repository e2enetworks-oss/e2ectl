// Shared waiting helpers: pauses between retries, and loops that wait for the
// platform to catch up after a change.
import { AppError, CliError, EXIT_CODES } from './errors.js';

export interface PollOptions {
  attempts: number;
  intervalMs: number;
}

export async function sleep(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

// Calls `check` until it returns a value or the attempts run out, sleeping
// between tries. Returns undefined when nothing turned up.
export async function pollUntilFound<TResult>(
  check: () => Promise<TResult | undefined>,
  options: PollOptions
): Promise<TResult | undefined> {
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    const result = await check();

    if (result !== undefined) {
      return result;
    }

    if (attempt < options.attempts) {
      await sleep(options.intervalMs);
    }
  }

  return undefined;
}

export interface WaitForStatusOptions<TValue> {
  // The status text to report, such as "waiting" or "Initializing Worker
  // Nodes (1/2 workers ready)". A line is printed each time it changes.
  describe(value: TValue): string;
  isDone(value: TValue): boolean;
  isFailed(value: TValue): boolean;
  // Names the resource in progress lines, for example "Instance 4821".
  label: string;
  poll: PollOptions;
  progress?: (line: string) => void;
  // One read of the resource: a get by id, or a list where there is none.
  read(): Promise<TValue>;
}

export interface WaitForStatusResult<TValue> {
  failed: boolean;
  value: TValue;
}

// A read that fails for a reason worth retrying (exit 5: a timeout, a
// server error) is tried again on the next round; this many in a row end
// the wait with that error.
const MAX_FAILED_READS = 3;

// Reads until isDone or isFailed is true. Returns the last value with
// failed set accordingly, or undefined when the attempts run out: the
// caller says the resource still exists.
export async function waitForStatus<TValue>(
  options: WaitForStatusOptions<TValue>
): Promise<WaitForStatusResult<TValue> | undefined> {
  let lastStatus: string | undefined;
  let failedReads = 0;

  return await pollUntilFound(async () => {
    let value: TValue;
    try {
      value = await options.read();
    } catch (error: unknown) {
      failedReads += 1;
      if (
        error instanceof AppError &&
        error.exitCode === EXIT_CODES.network &&
        failedReads <= MAX_FAILED_READS
      ) {
        options.progress?.(
          `${options.label}: check failed (${error.message}), trying again\n`
        );
        return undefined;
      }

      throw error;
    }

    failedReads = 0;
    const status = options.describe(value);
    if (status !== lastStatus) {
      lastStatus = status;
      options.progress?.(`${options.label}: ${status}\n`);
    }

    if (options.isFailed(value)) {
      return { failed: true, value };
    }

    return options.isDone(value) ? { failed: false, value } : undefined;
  }, options.poll);
}

const DURATION_PATTERN = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/;

// Reads a --wait-timeout value such as 30s, 10m or 1h30m into milliseconds.
export function parseWaitTimeout(value: string): number {
  const text = value.trim().toLowerCase();
  const match = DURATION_PATTERN.exec(text);
  const [hours, minutes, seconds] = (match?.slice(1) ?? []).map((part) =>
    part === undefined ? 0 : Number(part)
  );
  const milliseconds =
    (((hours ?? 0) * 60 + (minutes ?? 0)) * 60 + (seconds ?? 0)) * 1000;

  if (match === null || text === '' || milliseconds <= 0) {
    throw new CliError(`Wait timeout "${value}" is not a duration.`, {
      code: 'INVALID_WAIT_TIMEOUT',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass --wait-timeout like 30s, 10m or 1h30m.'
    });
  }

  return milliseconds;
}

// Poll options that read every intervalMs for timeoutMs: one read at the
// start and one per interval after it.
export function pollOptionsFor(
  timeoutMs: number,
  intervalMs: number
): PollOptions {
  return {
    attempts: Math.floor(timeoutMs / intervalMs) + 1,
    intervalMs
  };
}
