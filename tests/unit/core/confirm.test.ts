import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../../src/core/confirm.js';

describe('confirmUnlessForced', () => {
  it('skips the question with --force', async () => {
    const confirm = vi.fn(() => Promise.resolve(false));

    expect(
      await confirmUnlessForced({ confirm, isInteractive: false }, true, 'Go?')
    ).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks in a terminal and returns the answer', async () => {
    const confirm = vi.fn(() => Promise.resolve(false));

    expect(
      await confirmUnlessForced({ confirm, isInteractive: true }, false, 'Go?')
    ).toBe(false);
    expect(confirm).toHaveBeenCalledWith('Go?');
  });

  it('fails without a terminal, naming the question and --force', async () => {
    await expect(
      confirmUnlessForced(
        { confirm: vi.fn(), isInteractive: false },
        undefined,
        'Delete it?'
      )
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      details: ['Delete it?'],
      suggestion: expect.stringContaining('--force') as string
    });
  });
});

describe('confirmByTypingUnlessForced', () => {
  it('goes ahead only when the name is typed', async () => {
    const prompt = vi.fn(() => Promise.resolve(' gpu-pool '));
    const io = { isInteractive: true, prompt };

    expect(
      await confirmByTypingUnlessForced(io, false, 'Go?', 'name', 'gpu-pool')
    ).toBe(true);
    expect(prompt).toHaveBeenCalledWith(
      'Go?\nType the name to confirm (gpu-pool): '
    );
    expect(
      await confirmByTypingUnlessForced(io, false, 'Go?', 'name', 'gpu')
    ).toBe(false);
  });

  it('never matches an empty name, and --force skips the question', async () => {
    const prompt = vi.fn(() => Promise.resolve(''));
    const io = { isInteractive: true, prompt };

    expect(
      await confirmByTypingUnlessForced(io, false, 'Go?', 'name', '')
    ).toBe(false);
    expect(await confirmByTypingUnlessForced(io, true, 'Go?', 'name', '')).toBe(
      true
    );
    expect(prompt).not.toHaveBeenCalled();
  });
});
