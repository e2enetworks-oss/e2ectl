import { AppError } from '../../../../src/core/errors.js';
import { createHarness, failureOf, VM } from './harness.js';

describe('tir vm startup-script', () => {
  it('attaches every id in one call', async () => {
    const harness = await createHarness();
    const result = await harness.run([
      'startup-script',
      'attach',
      '4102',
      '--startup-script-id',
      '61',
      '--startup-script-id',
      '62'
    ]);

    expect(harness.notebooks.attachStartupScripts).toHaveBeenCalledWith(
      4102,
      [61, 62]
    );
    expect(result).toEqual({
      action: 'startup-script-attach',
      done_ids: [61, 62],
      startup_script_ids: [61, 62],
      vm_id: 4102
    });
  });

  it('says what it attached', async () => {
    const harness = await createHarness();
    const output = await harness.run(
      ['startup-script', 'attach', '4102', '--startup-script-id', '61'],
      { json: false }
    );
    expect(output).toBe('Attached startup scripts 61 to VM 4102.\n');
  });

  it('detaches after asking', async () => {
    const harness = await createHarness({
      attachedScripts: [61],
      interactive: true
    });
    const output = await harness.run(
      ['startup-script', 'detach', '4102', '--startup-script-id', '61'],
      { json: false }
    );

    expect(harness.confirm).toHaveBeenCalledWith(
      'Detach startup scripts 61 from VM 4102? They no longer run when it starts.'
    );
    expect(harness.notebooks.detachStartupScripts).toHaveBeenCalledWith(
      4102,
      [61]
    );
    expect(output).toBe('Detached startup scripts 61 from VM 4102.\n');
  });

  it('detaches with --force under --json', async () => {
    const harness = await createHarness({ attachedScripts: [61] });
    const result = await harness.run([
      'startup-script',
      'detach',
      '4102',
      '--startup-script-id',
      '61',
      '--force'
    ]);
    expect(result).toEqual({
      action: 'startup-script-detach',
      cancelled: false,
      done_ids: [61],
      startup_script_ids: [61],
      vm_id: 4102
    });
  });

  it('counts the scripts detached when the re-read lists none', async () => {
    let detached = false;
    const harness = await createHarness({
      notebooks: {
        detachStartupScripts: vi.fn(() => {
          detached = true;
          return Promise.resolve();
        }),
        getNotebook: vi.fn(() =>
          Promise.resolve(
            detached
              ? { ...VM, init_scripts: undefined }
              : { ...VM, init_scripts: [{ id: 61, name: '61' }] }
          )
        )
      }
    });
    const result = await harness.run([
      'startup-script',
      'detach',
      '4102',
      '--startup-script-id',
      '61',
      '--force'
    ]);
    expect(result).toMatchObject({ done_ids: [61], cancelled: false });
  });

  it('needs --force to detach without a prompt', async () => {
    const harness = await createHarness({ attachedScripts: [61] });
    await expect(
      harness.run([
        'startup-script',
        'detach',
        '4102',
        '--startup-script-id',
        '61'
      ])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(harness.notebooks.detachStartupScripts).not.toHaveBeenCalled();
  });

  it('cancels a detach', async () => {
    const harness = await createHarness({
      attachedScripts: [61],
      interactive: true
    });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['startup-script', 'detach', '4102', '--startup-script-id', '61'],
      { json: false }
    );
    expect(output).toBe('Cancelled; nothing changed.\n');
    expect(harness.notebooks.detachStartupScripts).not.toHaveBeenCalled();
  });

  it('refuses a bad id before any write', async () => {
    const harness = await createHarness();
    await expect(
      harness.run([
        'startup-script',
        'attach',
        '4102',
        '--startup-script-id',
        'x'
      ])
    ).rejects.toMatchObject({ code: 'INVALID_NUMERIC_ID' });
    expect(harness.notebooks.attachStartupScripts).not.toHaveBeenCalled();
  });

  it('fails when an attach id is not a script of this project', async () => {
    // The reply leaves the id out.
    const harness = await createHarness({
      notebooks: {
        attachStartupScripts: vi.fn(() => Promise.resolve()),
        getNotebook: vi.fn(() => Promise.resolve({ ...VM, init_scripts: [] }))
      }
    });
    const error = await failureOf(
      harness.run([
        'startup-script',
        'attach',
        '4102',
        '--startup-script-id',
        '999999'
      ])
    );
    expect(error).toMatchObject({
      code: 'TIR_NOT_FOUND',
      doneIds: [],
      exitCode: 1
    });
    expect((error as { message: string }).message).toContain(
      'not in this project'
    );
  });

  it('fails and names the ids that did not land', async () => {
    const harness = await createHarness({
      notebooks: {
        // Only 61 is the project's; 999999 is left out.
        attachStartupScripts: vi.fn(() => Promise.resolve()),
        getNotebook: vi.fn(() =>
          Promise.resolve({ ...VM, init_scripts: [{ id: 61, name: 'setup' }] })
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'startup-script',
        'attach',
        '4102',
        '--startup-script-id',
        '61',
        '--startup-script-id',
        '999999'
      ])
    );
    expect(error).toMatchObject({
      code: 'TIR_NOT_FOUND',
      doneIds: [61],
      exitCode: 1,
      message: expect.stringContaining('Startup scripts 999999 are not in')
    });
  });

  it('names the scripts still attached after a partial detach', async () => {
    let detached = false;
    const harness = await createHarness({
      notebooks: {
        detachStartupScripts: vi.fn(() => {
          detached = true;
          return Promise.resolve();
        }),
        getNotebook: vi.fn(() =>
          Promise.resolve({
            ...VM,
            init_scripts: detached
              ? [{ id: 62, name: 'warm' }]
              : [
                  { id: 61, name: 'setup' },
                  { id: 62, name: 'warm' }
                ]
          })
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'startup-script',
        'detach',
        '4102',
        '--startup-script-id',
        '61',
        '--startup-script-id',
        '62',
        '--force'
      ])
    );
    expect(error).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      doneIds: [61],
      exitCode: 1,
      message:
        'Startup scripts 62 are still attached to VM 4102. The others were detached.'
    });
  });

  it('fails a detach when the script is still attached', async () => {
    const harness = await createHarness({
      notebooks: {
        detachStartupScripts: vi.fn(() => Promise.resolve()),
        getNotebook: vi.fn(() =>
          Promise.resolve({ ...VM, init_scripts: [{ id: 61, name: 'setup' }] })
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'startup-script',
        'detach',
        '4102',
        '--startup-script-id',
        '61',
        '--force'
      ])
    );
    expect(error).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1
    });
    expect((error as { message: string }).message).toContain('still attached');
  });

  it('refuses to detach a script that is not attached, before any write', async () => {
    const harness = await createHarness({ attachedScripts: [61] });
    const error = await failureOf(
      harness.run([
        'startup-script',
        'detach',
        '4102',
        '--startup-script-id',
        '61',
        '--startup-script-id',
        '999',
        '--force'
      ])
    );
    expect(error).toMatchObject({ code: 'USAGE' });
    expect((error as { message: string }).message).toContain(
      'Startup scripts 999 are not attached'
    );
    expect(harness.notebooks.detachStartupScripts).not.toHaveBeenCalled();
  });

  it('reports a refused change with no ids done', async () => {
    const refusal = new AppError('The VM is in recovery mode.', {
      code: 'API_REQUEST_FAILED',
      httpStatus: 412
    });
    const harness = await createHarness({
      attachedScripts: [61],
      notebooks: {
        attachStartupScripts: vi.fn(() => Promise.reject(refusal)),
        detachStartupScripts: vi.fn(() => Promise.reject(refusal))
      }
    });
    const attach = await failureOf(
      harness.run([
        'startup-script',
        'attach',
        '4102',
        '--startup-script-id',
        '61'
      ])
    );
    expect(attach).toMatchObject({ doneIds: [] });
    const detach = await failureOf(
      harness.run([
        'startup-script',
        'detach',
        '4102',
        '--startup-script-id',
        '61',
        '--force'
      ])
    );
    expect(detach).toMatchObject({ doneIds: [] });
  });
});
