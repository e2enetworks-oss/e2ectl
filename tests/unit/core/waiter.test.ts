import { AppError, EXIT_CODES } from '../../../src/core/errors.js';
import {
  parseWaitTimeout,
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
  const poll = { intervalMs: 1, timeoutMs: 1000 };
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

  it('stops on the fourth failed read in a row with exit 1', async () => {
    await expect(
      waitOn(reads(retryable, retryable, retryable, retryable, 'ready'))
    ).rejects.toMatchObject({
      cause: retryable,
      code: 'WAIT_CHECK_FAILED',
      exitCode: EXIT_CODES.general
    });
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

  it('returns undefined when the timeout passes', async () => {
    await expect(
      waitOn(reads(), undefined, { intervalMs: 1, timeoutMs: 3 })
    ).resolves.toBeUndefined();
  });

  describe('against the clock', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('stops at the deadline when each read is slow, not after a count of reads', async () => {
      const read = vi.fn(async () => {
        await sleep(2000);
        return { status: 'waiting' };
      });
      const done = vi.fn();
      void waitOn(read, undefined, {
        intervalMs: 1000,
        timeoutMs: 10_000
      }).then(done);

      // Reads end at 2s, 5s, 8s and 11s; the deadline passed during the last.
      await vi.advanceTimersByTimeAsync(11_000);
      expect(done).toHaveBeenCalledWith(undefined);
      expect(read).toHaveBeenCalledTimes(4);
    });

    it('waits the whole timeout when it is shorter than the interval', async () => {
      const read = vi.fn(reads());
      const done = vi.fn();
      void waitOn(read, undefined, {
        intervalMs: 10_000,
        timeoutMs: 3000
      }).then(done);

      await vi.advanceTimersByTimeAsync(2999);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toHaveBeenCalledWith(undefined);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it('wraps the last read error as exit 1 when the deadline passes while reads fail', async () => {
      const failures = [1, 2].map(
        (round) =>
          new AppError(`Read ${round} timed out.`, {
            code: 'API_TIMEOUT',
            exitCode: EXIT_CODES.network
          })
      );
      const pending = waitOn(reads(...failures), undefined, {
        intervalMs: 1000,
        timeoutMs: 1000
      }).catch((caught: unknown) => caught);

      await vi.advanceTimersByTimeAsync(1000);
      const caught = await pending;
      expect(caught).toMatchObject({
        cause: failures[1],
        code: 'WAIT_CHECK_FAILED',
        exitCode: EXIT_CODES.general
      });
      expect((caught as AppError).message).toContain('Read 2 timed out.');
    });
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

  it.each([
    '',
    '10',
    '0s',
    'm',
    '1.5m',
    '30m1h',
    '-5m',
    'ten minutes',
    '9'.repeat(400) + 'h'
  ])('refuses %j with exit 2', (value) => {
    expect(() => parseWaitTimeout(value)).toThrow(
      expect.objectContaining({
        code: 'INVALID_WAIT_TIMEOUT',
        exitCode: EXIT_CODES.usage
      })
    );
  });
});
