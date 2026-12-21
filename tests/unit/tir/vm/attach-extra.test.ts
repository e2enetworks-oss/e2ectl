import { AppError } from '../../../../src/core/errors.js';
import { sshKeyAttach, sfsAttach } from '../../../../src/tir/vm/attach.js';
import type { TirVmTask } from '../../../../src/tir/vm/types.js';
import { VM, createHarness, failureOf, readsOf } from './harness.js';

describe('tir vm attachments cancelled', () => {
  it('cancels an SSH key detach', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['ssh-key', 'detach', '4102', '--ssh-key-id', '701'],
      { json: false }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.updateSshKeys).not.toHaveBeenCalled();
  });

  it('cancels a security group detach', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['security-group', 'detach', '4102', '--security-group-id', '11442'],
      { json: false }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.detachSecurityGroup).not.toHaveBeenCalled();
  });

  it('cancels a reserved IP detach', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: {
        getNotebook: readsOf({
          reserve_ip: [{ id: 77, ip_address: '203.0.113.77' }]
        })
      }
    });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['reserved-ip', 'detach', '4102', '--reserved-ip-id', '77'],
      { json: false }
    );
    expect(harness.confirm).toHaveBeenCalledWith(
      'Detach reserved IP 77 from VM 4102? The IP stays reserved and billed.'
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('cancels a public IP detach', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(['public-ip', 'detach', '4102'], {
      json: false
    });
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('cancels an EOS dataset attach on a running VM', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['dataset', 'attach', '4102', '--dataset-id', '31'],
      { json: false }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.attachDatasets).not.toHaveBeenCalled();
  });

  it('cancels a dataset detach on a stopped VM without the restart note', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['dataset', 'detach', '4102', '--dataset-id', '31'],
      { json: false }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.confirm).toHaveBeenCalledWith(
      expect.not.stringContaining('This restarts the VM.')
    );
  });

  it('refuses an unknown dataset id', async () => {
    const harness = await createHarness();
    await expect(
      harness.run(['dataset', 'attach', '4102', '--dataset-id', '999'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('tir vm sfs and pfs', () => {
  it('mounts SFS on a stopped VM without asking', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    const result = await harness.run([
      'sfs',
      'attach',
      '4102',
      '--sfs-id',
      '9:/shared'
    ]);
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(harness.notebooks.mountSfs).toHaveBeenCalledWith(4102, 9, '/shared');
    expect(result).toMatchObject({ sfs_ids: [9], cancelled: false });
    expect(result).not.toHaveProperty('warnings');
  });

  it('cancels an SFS mount on a running VM', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['sfs', 'attach', '4102', '--sfs-id', '9'],
      {
        json: false
      }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.mountSfs).not.toHaveBeenCalled();
  });

  it('cancels an SFS unmount on a stopped VM', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['sfs', 'detach', '4102', '--sfs-id', '9'],
      { json: false }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.confirm).toHaveBeenCalledWith(
      expect.not.stringContaining('This restarts the VM.')
    );
    expect(harness.notebooks.unmountSfs).not.toHaveBeenCalled();
  });

  it('mounts PFS with read_only left false and cancels its detach', async () => {
    const attach = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    await attach.run(['pfs', 'attach', '4102', '--pfs-id', '5']);
    expect(attach.notebooks.mountPfs).toHaveBeenCalledWith(
      4102,
      5,
      '/mnt/pfs',
      false
    );

    const detach = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
    });
    detach.confirm.mockResolvedValue(false);
    const output = await detach.run(
      ['pfs', 'detach', '4102', '--pfs-id', '5'],
      {
        json: false
      }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(detach.notebooks.unmountPfs).not.toHaveBeenCalled();
  });
});

describe('tir vm alerts and failure reporting', () => {
  it('does nothing when none of the alert ids are attached', async () => {
    const harness = await createHarness();
    const result = await harness.run([
      'alert',
      'detach',
      '4102',
      '--alert-id',
      '999'
    ]);
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(result).toMatchObject({ alert_ids: [999], done_ids: [] });
  });

  it('cancels an alert detach', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['alert', 'detach', '4102', '--alert-id', '14'],
      { json: false }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.detachAlert).not.toHaveBeenCalled();
  });

  it('passes a non-API failure through unchanged', async () => {
    const harness = await createHarness({
      notebooks: {
        attachSecurityGroups: vi.fn(() => Promise.reject(new Error('boom')))
      }
    });
    const error = await failureOf(
      harness.run([
        'security-group',
        'attach',
        '4102',
        '--security-group-id',
        '1'
      ])
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('boom');
  });
});

describe('tir vm mount guards', () => {
  // Reached only after the flags are checked.
  const load = (): Promise<TirVmTask> =>
    Promise.reject(new Error('the VM was read first'));

  it('refuses a missing mount id and an empty id list', async () => {
    await expect(sfsAttach(load, {})).rejects.toMatchObject({ code: 'USAGE' });
    await expect(sshKeyAttach(load, { sshKeyId: [] })).rejects.toMatchObject({
      code: 'USAGE'
    });
  });

  it('restarts a running VM for SFS and PFS detach when forced', async () => {
    const sfs = await createHarness();
    const sfsResult = await sfs.run([
      'sfs',
      'detach',
      '4102',
      '--sfs-id',
      '9',
      '--force'
    ]);
    expect(sfs.notebooks.unmountSfs).toHaveBeenCalledWith(4102, 9);
    expect(sfsResult).toMatchObject({
      warnings: ['This restarts the VM.']
    });

    const pfs = await createHarness();
    const pfsResult = await pfs.run([
      'pfs',
      'detach',
      '4102',
      '--pfs-id',
      '5',
      '--force'
    ]);
    expect(pfs.notebooks.unmountPfs).toHaveBeenCalledWith(4102, 5);
    expect(pfsResult).toMatchObject({
      pfs_ids: [5],
      warnings: ['This restarts the VM.']
    });
  });

  it('cancels a PFS mount on a running VM', async () => {
    const harness = await createHarness({ interactive: true });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['pfs', 'attach', '4102', '--pfs-id', '5'],
      {
        json: false
      }
    );
    expect(output).toContain('Cancelled; nothing changed.');
    expect(harness.notebooks.mountPfs).not.toHaveBeenCalled();
  });
});

describe('tir vm startup scripts when the check read fails', () => {
  it.each(['attach', 'detach'])(
    '%s reports the change as made',
    async (verb) => {
      const down = new AppError('network down', {
        code: 'NETWORK',
        exitCode: 5
      });
      const raw = { ...VM, init_scripts: [{ id: 9, name: 'boot' }] };
      const getNotebook = vi.fn();
      // Reads before the write succeed; every later one fails.
      let written = false;
      getNotebook.mockImplementation(() =>
        written ? Promise.reject(down) : Promise.resolve(raw)
      );
      const write = vi.fn(() => {
        written = true;
        return Promise.resolve();
      });
      const harness = await createHarness({
        notebooks: {
          attachStartupScripts: write,
          detachStartupScripts: write,
          getNotebook
        }
      });
      await expect(
        harness.run([
          'startup-script',
          verb,
          '4102',
          '--startup-script-id',
          '9',
          ...(verb === 'detach' ? ['--force'] : [])
        ])
      ).rejects.toMatchObject({ doneIds: [9], exitCode: 1 });
      expect(write).toHaveBeenCalledTimes(1);
    }
  );
});

describe('tir vm attach flags', () => {
  it.each([
    ['security-group', 'attach', '--security-group-id'],
    ['security-group', 'detach', '--security-group-id'],
    ['alert', 'attach', '--alert-id'],
    ['startup-script', 'detach', '--startup-script-id'],
    ['ssh-key', 'detach', '--ssh-key-id'],
    ['pfs', 'detach', '--pfs-id']
  ])('%s %s checks %s before any read', async (group, verb, flag) => {
    const getNotebook = vi.fn();
    const harness = await createHarness({ notebooks: { getNotebook } });
    await expect(
      harness.run([group, verb, '4102', flag, 'abc'])
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(getNotebook).not.toHaveBeenCalled();
  });
});
