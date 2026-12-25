import { AppError } from '../../../../src/core/errors.js';
import { sshKeyAttach } from '../../../../src/tir/container/attach.js';
import {
  reservedIpAttach,
  reservedIpDetach
} from '../../../../src/tir/container/ip.js';
import { pfsAttach, sfsAttach } from '../../../../src/tir/container/storage.js';
import type { AttachContext } from '../../../../src/tir/container/attach.js';
import { NOTEBOOK, createHarness, failureOf, readsOf } from './harness.js';

const ID = String(NOTEBOOK.id);

function apiError(text: string, httpStatus: number): AppError {
  return new AppError('Bad Request', {
    apiErrors: text,
    code: 'API_REQUEST_FAILED',
    httpStatus
  });
}

describe('tir container attach cancellations', () => {
  it('cancels each promptable detach', async () => {
    const cases: {
      args: string[];
      notebooks?: Record<string, unknown>;
    }[] = [
      { args: ['ssh-key', 'detach', ID, '--ssh-key-id', '77'] },
      {
        args: ['security-group', 'detach', ID, '--security-group-id', '11442']
      },
      {
        args: ['reserved-ip', 'detach', ID, '--reserved-ip-id', '77'],
        notebooks: {
          getNotebook: readsOf({
            reserve_ip: [{ id: 77, ip_address: '203.0.113.77' }]
          })
        }
      },
      { args: ['public-ip', 'detach', ID] },
      {
        args: ['dataset', 'attach', ID, '--dataset-id', '88'],
        notebooks: {}
      },
      { args: ['dataset', 'detach', ID, '--dataset-id', '88'] },
      { args: ['sfs', 'attach', ID, '--sfs-id', '62:/mnt/data'] },
      { args: ['sfs', 'detach', ID, '--sfs-id', '62'] },
      { args: ['pfs', 'attach', ID, '--pfs-id', '5:/mnt/pfs'] },
      { args: ['pfs', 'detach', ID, '--pfs-id', '5'] },
      { args: ['startup-script', 'detach', ID, '--startup-script-id', '9'] },
      {
        args: ['alert', 'detach', ID, '--alert-id', '14'],
        notebooks: {
          listAttachedAlerts: vi.fn(() =>
            Promise.resolve([{ alert: { id: 14, name: 'gpu-hot' }, id: 900 }])
          )
        }
      }
    ];

    for (const testCase of cases) {
      const harness = await createHarness({
        interactive: true,
        notebooks: testCase.notebooks as never
      });
      harness.datasets.listDatasets.mockResolvedValue([
        { id: 88, name: 'imagenet', status: 'Ready', storage_type: 'eos_s3' }
      ]);
      harness.confirm.mockResolvedValue(false);
      const output = await harness.run(testCase.args, { json: false });
      expect(output).toContain('Cancelled; nothing changed.');
    }
  });
});

describe('tir container attach guards', () => {
  it('refuses SSH keys with no security group', async () => {
    const harness = await createHarness();
    harness.notebooks.listSecurityGroups.mockResolvedValue([]);
    await expect(
      harness.run(['ssh-key', 'attach', ID, '--ssh-key-id', '77'])
    ).rejects.toMatchObject({ code: 'TIR_CONTAINER_NO_SECURITY_GROUP' });
  });

  it('refuses passing both --all and --ssh-key-id', async () => {
    const harness = await createHarness();
    await expect(
      harness.run(['ssh-key', 'detach', ID, '--ssh-key-id', '77', '--all'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('removes all keys when the raw list is null', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ ssh_keys: null }) }
    });
    expect(
      await harness.run(['ssh-key', 'detach', ID, '--all', '--force'])
    ).toMatchObject({ done_ids: [] });
    expect(harness.notebooks.updateSshKeys).not.toHaveBeenCalled();
  });

  it('refuses a missing public IP', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ public_ip: null }) }
    });
    await expect(
      harness.run(['public-ip', 'detach', ID, '--force'])
    ).rejects.toMatchObject({ code: 'TIR_CONTAINER_NO_PUBLIC_IP' });
  });

  it('refuses unknown datasets and missing PFS', async () => {
    const dataset = await createHarness();
    await expect(
      dataset.run(['dataset', 'attach', ID, '--dataset-id', '999'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    const pfs = await createHarness();
    await expect(
      pfs.run(['pfs', 'attach', ID, '--pfs-id', '999'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('lists an attached alert with a missing alert object', async () => {
    const harness = await createHarness({
      notebooks: {
        listAttachedAlerts: vi.fn(() =>
          Promise.resolve([
            { alert: null, alert_name: 'legacy', id: 900 }
          ] as never)
        )
      }
    });
    expect(await harness.run(['alert', 'list', ID])).toMatchObject({
      items: [{ alert_id: 0, attachment_id: 900, name: 'legacy' }]
    });
  });

  it('lists SFS and PFS mounts without a path', async () => {
    const harness = await createHarness({
      notebooks: {
        listMountedPfs: vi.fn(() =>
          Promise.resolve([{ id: 5, name: 'pfs', pfs_path: null }])
        ),
        listMountedSfs: vi.fn(() =>
          Promise.resolve([{ id: 62, name: 'sfs', sfs_path: null }])
        )
      }
    });
    expect(await harness.run(['sfs', 'list', ID])).toMatchObject({
      items: [{ id: 62, mount_path: null }]
    });
    expect(await harness.run(['pfs', 'list', ID])).toMatchObject({
      items: [{ id: 5, mount_path: null }]
    });
  });

  it('refuses a VM alert on a container', async () => {
    const vm = await createHarness();
    vm.alerts.getAlert.mockResolvedValue({
      id: 14,
      name: 'vm-hot',
      resource_type_key: 'vm'
    });
    await expect(
      vm.run(['alert', 'attach', ID, '--alert-id', '14'])
    ).rejects.toMatchObject({ code: 'USAGE' });

    const cluster = await createHarness();
    cluster.alerts.getAlert.mockResolvedValue({
      id: 14,
      name: 'cluster-hot',
      resource_type_key: 'distributed_job_v2'
    });
    await expect(
      cluster.run(['alert', 'attach', ID, '--alert-id', '14'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses an alert that is not attached', async () => {
    const harness = await createHarness();
    await expect(
      harness.run(['alert', 'detach', ID, '--alert-id', '14', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });
});

describe('tir container attach failure wording', () => {
  it('maps a last-security-group refusal', async () => {
    const harness = await createHarness({
      notebooks: {
        detachSecurityGroup: vi.fn(() =>
          Promise.reject(apiError('Security group must remain attached', 400))
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'security-group',
        'detach',
        ID,
        '--security-group-id',
        '11442',
        '--force'
      ])
    );
    expect(error).toMatchObject({
      suggestion: 'Attach another security group first, or remove the SSH keys.'
    });
  });

  it('maps a last-reserved-IP refusal', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({
          reserve_ip: [{ id: 77, ip_address: '203.0.113.77' }]
        }),
        runAction: vi.fn(() =>
          Promise.reject(
            new AppError('detach at least one ip first', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'reserved-ip',
        'detach',
        ID,
        '--reserved-ip-id',
        '77',
        '--force'
      ])
    );
    expect(error).toMatchObject({
      suggestion: 'Attach another reserved IP first.'
    });
  });

  it('maps a missing floating IP and a last-IP refusal', async () => {
    const missing = await createHarness({
      notebooks: {
        runAction: vi.fn(() => Promise.reject(apiError('not found', 404)))
      }
    });
    await expect(
      missing.run(['public-ip', 'detach', ID, '--force'])
    ).rejects.toMatchObject({ code: 'TIR_CONTAINER_NO_PUBLIC_IP' });

    const last = await createHarness({
      notebooks: {
        runAction: vi.fn(() =>
          Promise.reject(
            new AppError('detach at least one ip first', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });
    await expect(
      last.run(['public-ip', 'detach', ID, '--force'])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('maps a 412 alert attach to not-running', async () => {
    const harness = await createHarness({
      notebooks: {
        attachAlert: vi.fn(() =>
          Promise.reject(apiError('container is not in running state', 412))
        )
      }
    });
    await expect(
      harness.run(['alert', 'attach', ID, '--alert-id', '14'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('passes a non-API mount failure through', async () => {
    const harness = await createHarness({
      notebooks: {
        mountSfs: vi.fn(() => Promise.reject(new Error('boom')))
      }
    });
    await expect(
      harness.run(['sfs', 'attach', ID, '--sfs-id', '62', '--force'])
    ).rejects.toThrow('boom');
  });
});

describe('tir container attach direct guards', () => {
  // Reached only after the flags are checked.
  const load = (): Promise<AttachContext> =>
    Promise.reject(new Error('the container was read first'));

  it('refuses a missing id list and a missing mount id', async () => {
    await expect(sshKeyAttach(load, {})).rejects.toMatchObject({
      code: 'USAGE'
    });
    await expect(sfsAttach(load, {})).rejects.toMatchObject({
      code: 'USAGE'
    });
    await expect(pfsAttach(load, {})).rejects.toMatchObject({
      code: 'USAGE'
    });
  });

  it('refuses a missing reserved IP id on attach and detach', async () => {
    await expect(reservedIpAttach(load, {})).rejects.toMatchObject({
      code: 'EMPTY_REQUIRED_VALUE'
    });
    await expect(reservedIpDetach(load, {})).rejects.toMatchObject({
      code: 'EMPTY_REQUIRED_VALUE'
    });
  });
});

describe('tir container attach on a stopped container', () => {
  it('attaches storage without the restart warning', async () => {
    const stopped = () =>
      createHarness({
        notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
      });

    const dataset = await stopped();
    dataset.datasets.listDatasets.mockResolvedValue([
      { id: 88, name: 'imagenet', status: 'Ready', storage_type: 'eos_s3' }
    ]);
    expect(
      await dataset.run(['dataset', 'attach', ID, '--dataset-id', '88'])
    ).not.toHaveProperty('warnings');

    const sfs = await stopped();
    expect(
      await sfs.run(['sfs', 'attach', ID, '--sfs-id', '62'])
    ).not.toHaveProperty('warnings');

    const pfs = await stopped();
    expect(
      await pfs.run(['pfs', 'attach', ID, '--pfs-id', '5'])
    ).not.toHaveProperty('warnings');
  });

  it('detaches storage without the restart warning', async () => {
    const stopped = () =>
      createHarness({
        notebooks: { getNotebook: readsOf({ status: 'stopped' }) }
      });

    const sfs = await stopped();
    expect(
      await sfs.run(['sfs', 'detach', ID, '--sfs-id', '62', '--force'])
    ).not.toHaveProperty('warnings');

    const pfs = await stopped();
    expect(
      await pfs.run(['pfs', 'detach', ID, '--pfs-id', '5', '--force'])
    ).not.toHaveProperty('warnings');
  });
});

describe('tir container attach status and wording', () => {
  it('refuses SSH keys while the container is starting', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf({ status: 'waiting' }) }
    });
    await expect(
      harness.run(['ssh-key', 'attach', ID, '--ssh-key-id', '77'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('lists an alert with an empty name fallback', async () => {
    const harness = await createHarness({
      notebooks: {
        listAttachedAlerts: vi.fn(() =>
          Promise.resolve([{ alert: { id: 14 }, id: 900 }] as never)
        )
      }
    });
    expect(await harness.run(['alert', 'list', ID])).toMatchObject({
      items: [{ alert_id: 14, attachment_id: 900, name: '' }]
    });
  });

  it('passes unrelated detach and alert errors through', async () => {
    const server = await createHarness({
      notebooks: {
        detachSecurityGroup: vi.fn(() =>
          Promise.reject(
            new AppError('Server Error', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 500
            })
          )
        )
      }
    });
    await expect(
      server.run([
        'security-group',
        'detach',
        ID,
        '--security-group-id',
        '11442',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });

    const genericAlert = await createHarness({
      notebooks: {
        attachAlert: vi.fn(() => Promise.reject(new Error('boom')))
      }
    });
    await expect(
      genericAlert.run(['alert', 'attach', ID, '--alert-id', '14'])
    ).rejects.toThrow('boom');
  });
});

describe('tir container startup scripts when the check read fails', () => {
  it.each(['attach', 'detach'])(
    '%s reports the change as made',
    async (verb) => {
      const down = new AppError('network down', {
        code: 'NETWORK',
        exitCode: 5
      });
      const raw = { ...NOTEBOOK, init_scripts: [{ id: 9, name: 'boot' }] };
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
          ID,
          '--startup-script-id',
          '9',
          ...(verb === 'detach' ? ['--force'] : [])
        ])
      ).rejects.toMatchObject({ doneIds: [9], exitCode: 1 });
      expect(write).toHaveBeenCalledTimes(1);
    }
  );
});

describe('tir container attach flags', () => {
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
      harness.run([group, verb, ID, flag, 'abc'])
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(getNotebook).not.toHaveBeenCalled();
  });
});
