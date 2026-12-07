import { AppError, EXIT_CODES } from '../../../src/core/errors.js';
import {
  parseWaitTimeout,
  pollOptionsFor,
  pollUntilFound,
  sleep,
  waitForStatus
} from '../../../src/core/waiter.js';

describe('pollUntilFound', () => {
  it('returns the first value without waiting', async () => {
    const check = vi.fn(() => Promise.resolve('ready'));

    await expect(
      pollUntilFound(check, { attempts: 3, intervalMs: 1 })
    ).resolves.toBe('ready');
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('keeps checking until a value turns up', async () => {
    const check = vi
      .fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('ready');

    await expect(
      pollUntilFound(check, { attempts: 5, intervalMs: 1 })
    ).resolves.toBe('ready');
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('gives up after the last attempt', async () => {
    const check = vi.fn(() => Promise.resolve(undefined));

    await expect(
      pollUntilFound(check, { attempts: 3, intervalMs: 1 })
    ).resolves.toBeUndefined();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('passes errors from the check straight through', async () => {
    const check = vi.fn(() => Promise.reject(new Error('boom')));

    await expect(
      pollUntilFound(check, { attempts: 3, intervalMs: 1 })
    ).rejects.toThrow('boom');
    expect(check).toHaveBeenCalledTimes(1);
  });
});

describe('sleep', () => {
  it('resolves after the given time', async () => {
    vi.useFakeTimers();
    try {
      const done = vi.fn();
      const pending = sleep(250).then(done);

      await vi.advanceTimersByTimeAsync(249);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(done).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('waitForStatus', () => {
  const poll = { attempts: 10, intervalMs: 1 };
  const retryable = new AppError('TIR API request timed out.', {
    code: 'API_TIMEOUT',
    exitCode: EXIT_CODES.network
  });

  function reads(
    ...steps: Array<string | Error>
  ): () => Promise<{ status: string }> {
    const queue = [...steps];
    return () => {
      const next = queue.shift() ?? 'waiting';
      return next instanceof Error
        ? Promise.reject(next)
        : Promise.resolve({ status: next });
    };
  }

  function waitOn(
    read: () => Promise<{ status: string }>,
    progress: (line: string) => void = () => undefined,
    pollOptions = poll
  ) {
    return waitForStatus({
      describe: (value) => value.status,
      isDone: (value) => value.status === 'ready',
      isFailed: (value) => value.status === 'error',
      label: 'Instance 4821',
      poll: pollOptions,
      progress,
      read
    });
  }

  it('reports each status once and returns the done value', async () => {
    const lines: string[] = [];

    await expect(
      waitOn(reads('waiting', 'waiting', 'ready'), (line) => lines.push(line))
    ).resolves.toEqual({ failed: false, value: { status: 'ready' } });
    expect(lines).toEqual([
      'Instance 4821: waiting\n',
      'Instance 4821: ready\n'
    ]);
  });

  it('rides out three failed reads in a row, then finishes', async () => {
    const lines: string[] = [];

    await expect(
      waitOn(
        reads('waiting', retryable, retryable, retryable, 'ready'),
        (line) => lines.push(line)
      )
    ).resolves.toMatchObject({ failed: false });
    expect(lines.filter((line) => line.includes('trying again'))).toHaveLength(
      3
    );
  });

  it('counts only failed reads in a row', async () => {
    await expect(
      waitOn(
        reads(
          retryable,
          retryable,
          retryable,
          'waiting',
          retryable,
          retryable,
          'ready'
        )
      )
    ).resolves.toMatchObject({ failed: false });
  });

  it('stops on the fourth failed read in a row', async () => {
    await expect(
      waitOn(reads(retryable, retryable, retryable, retryable, 'ready'))
    ).rejects.toBe(retryable);
  });

  it('stops at once on a read that is not worth retrying', async () => {
    const refused = new AppError('Not found', { code: 'API_REQUEST_FAILED' });

    await expect(waitOn(reads(refused, 'ready'))).rejects.toBe(refused);
  });

  it('fails fast on a failed status', async () => {
    const read = vi.fn(reads('waiting', 'error', 'ready'));

    await expect(waitOn(read)).resolves.toEqual({
      failed: true,
      value: { status: 'error' }
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('returns undefined when the attempts run out', async () => {
    await expect(
      waitOn(reads(), undefined, { attempts: 3, intervalMs: 1 })
    ).resolves.toBeUndefined();
  });
});

describe('parseWaitTimeout', () => {
  it.each([
    ['30s', 30_000],
    ['10m', 600_000],
    ['1h30m', 5_400_000],
    ['2h', 7_200_000],
    ['1m30s', 90_000],
    [' 5M ', 300_000]
  ])('reads %s', (value, expected) => {
    expect(parseWaitTimeout(value)).toBe(expected);
  });

  it.each(['', '10', '0s', 'm', '1.5m', '30m1h', '-5m', 'ten minutes'])(
    'refuses %j with exit 2',
    (value) => {
      expect(() => parseWaitTimeout(value)).toThrow(
        expect.objectContaining({
          code: 'INVALID_WAIT_TIMEOUT',
          exitCode: EXIT_CODES.usage
        })
      );
    }
  );
});

describe('pollOptionsFor', () => {
  it('reads once at the start and once per interval', () => {
    expect(pollOptionsFor(20 * 60_000, 10_000)).toEqual({
      attempts: 121,
      intervalMs: 10_000
    });
    expect(pollOptionsFor(5_000, 10_000)).toEqual({
      attempts: 1,
      intervalMs: 10_000
    });
  });
});
