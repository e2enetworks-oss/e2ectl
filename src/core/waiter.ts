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
  // Read every intervalMs until timeoutMs has passed since the start.
  poll: { intervalMs: number; timeoutMs: number };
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
// failed set accordingly, or undefined when the timeout passes: the caller
// says the resource still exists. The timeout is a deadline, however long
// each read takes. If it passes while reads are failing, the last read
// error is thrown instead, since the CLI could not see the resource.
export async function waitForStatus<TValue>(
  options: WaitForStatusOptions<TValue>
): Promise<WaitForStatusResult<TValue> | undefined> {
  const { intervalMs, timeoutMs } = options.poll;
  const deadline = Date.now() + timeoutMs;
  let lastStatus: string | undefined;
  let failedReads = 0;
  let lastReadError: AppError | undefined;

  for (;;) {
    let read: { value: TValue } | undefined;
    try {
      read = { value: await options.read() };
      failedReads = 0;
    } catch (error: unknown) {
      failedReads += 1;
      if (
        !(error instanceof AppError) ||
        error.exitCode !== EXIT_CODES.network ||
        failedReads > MAX_FAILED_READS
      ) {
        throw error;
      }

      lastReadError = error;
      options.progress?.(
        `${options.label}: check failed (${error.message}), trying again\n`
      );
    }

    if (read !== undefined) {
      const status = options.describe(read.value);
      if (status !== lastStatus) {
        lastStatus = status;
        options.progress?.(`${options.label}: ${status}\n`);
      }

      if (options.isFailed(read.value)) {
        return { failed: true, value: read.value };
      }

      if (options.isDone(read.value)) {
        return { failed: false, value: read.value };
      }
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      if (failedReads > 0 && lastReadError !== undefined) {
        throw lastReadError;
      }

      return undefined;
    }

    await sleep(Math.min(intervalMs, remainingMs));
  }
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
