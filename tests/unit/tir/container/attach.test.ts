import {
  AppError,
  EXIT_CODES,
  formatError
} from '../../../../src/core/errors.js';
import {
  createHarness,
  failureOf,
  NOTEBOOK,
  type Harness,
  type HarnessOptions
} from './harness.js';

const FREE_IP = {
  available_reserved_ip: 1,
  reserved_ip_limit: 5,
  reserved_ips: [
    {
      created_at: '2026-12-01T10:00:00Z',
      id: 77,
      ip_address: '203.0.113.77',
      location: 'Delhi',
      service_id: null,
      service_name: '',
      service_type: '',
      status: 'Available'
    }
  ]
};

describe('tir container ssh-key attach and detach', () => {
  it('sends the key text and checks that it landed', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['ssh-key', 'attach', '4821', '--ssh-key-id', '77'])
    ).toMatchObject({
      action: 'ssh-key-attach',
      done_ids: [77],
      container_id: 4821,
      ssh_key_ids: [77]
    });
    expect(harness.notebooks.updateSshKeys).toHaveBeenCalledWith(4821, {
      ssh_keys_to_add: ['ssh-ed25519 AAAA laptop']
    });
    expect(harness.notebooks.getNotebook).toHaveBeenCalledTimes(2);
  });

  it('fails when the key did not land', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() => Promise.resolve({ ...NOTEBOOK, ssh_keys: [] }))
      }
    });

    await expect(
      harness.run(['ssh-key', 'attach', '4821', '--ssh-key-id', '77'])
    ).rejects.toMatchObject({ code: 'TIR_SSH_KEY_NOT_APPLIED' });
  });

  it('explains a 412 SSH update failure with a clear next step', async () => {
    const harness = await createHarness({
      notebooks: {
        updateSshKeys: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed: SSH updation failed', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run(['ssh-key', 'attach', '4821', '--ssh-key-id', '77'])
    );

    expect(error).toMatchObject({
      code: 'TIR_CONTAINER_SSH_UPDATE_FAILED',
      message: 'Could not update the SSH keys on container 4821.'
    });
  });

  it('exits 1 with the key ids when the check read fails', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(NOTEBOOK)
          .mockRejectedValueOnce(
            new AppError('TIR API request failed: unavailable', {
              code: 'API_REQUEST_FAILED',
              exitCode: EXIT_CODES.network,
              httpStatus: 503
            })
          )
      }
    });

    const error = await failureOf(
      harness.run(['ssh-key', 'attach', '4821', '--ssh-key-id', '77'])
    );

    expect(error).toMatchObject({
      doneIds: [77],
      exitCode: EXIT_CODES.general
    });
  });

  it('names the keys that landed when some did not', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(NOTEBOOK)
          .mockResolvedValueOnce({
            ...NOTEBOOK,
            ssh_keys: [
              {
                label: 'laptop',
                pk: 77,
                ssh_key: 'ssh-ed25519 AAAA laptop'
              }
            ]
          })
      }
    });
    harness.sshKeys.listSshKeys.mockResolvedValue([
      { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
      { label: 'desk', pk: 78, ssh_key: 'ssh-ed25519 AAAA desk' }
    ]);

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'attach',
        '4821',
        '--ssh-key-id',
        '77',
        '--ssh-key-id',
        '78'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_NOT_APPLIED',
      doneIds: [77]
    });
  });

  it('detaches the given keys, asking first', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['ssh-key', 'detach', '4821', '--ssh-key-id', '77'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(harness.notebooks.updateSshKeys).not.toHaveBeenCalled();

    expect(
      await harness.run([
        'ssh-key',
        'detach',
        '4821',
        '--ssh-key-id',
        '77',
        '--force'
      ])
    ).toMatchObject({
      action: 'ssh-key-detach',
      cancelled: false,
      done_ids: [77]
    });
    expect(harness.notebooks.updateSshKeys).toHaveBeenCalledWith(4821, {
      ssh_keys_to_remove: ['ssh-ed25519 AAAA laptop']
    });
  });

  it('asks for --ssh-key-id or --all when neither is given', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['ssh-key', 'detach', '4821', '--force'])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Pass --ssh-key-id or --all.'
    });
  });

  it('removes every key with --all', async () => {
    const harness = await createHarness();

    await harness.run(['ssh-key', 'detach', '4821', '--all', '--force']);

    expect(harness.notebooks.updateSshKeys).toHaveBeenCalledWith(4821, {
      ssh_keys_to_remove: 'all'
    });
  });

  it('fails and names a teammate key an attach dropped', async () => {
    const before = {
      ...NOTEBOOK,
      ssh_keys: [
        { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
        { label: 'teammate', pk: 702, ssh_key: 'ssh-ed25519 AAAA teammate' }
      ]
    };
    const after = {
      ...before,
      ssh_keys: [
        ...before.ssh_keys,
        { label: 'new', pk: 78, ssh_key: 'ssh-ed25519 AAAA new' }
      ]
    };
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce({
            ...after,
            ssh_keys: after.ssh_keys.filter((key) => key.pk !== 702)
          })
      }
    });
    harness.sshKeys.listSshKeys.mockResolvedValue([
      { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
      { label: 'new', pk: 78, ssh_key: 'ssh-ed25519 AAAA new' }
    ]);

    const error = await failureOf(
      harness.run(['ssh-key', 'attach', '4821', '--ssh-key-id', '78'])
    );

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_DROPPED',
      doneIds: [78],
      exitCode: EXIT_CODES.general
    });
    const text = formatError(error);
    expect(text).toContain('702');
    expect(text).toContain('Ask the owner of SSH key 702');
    expect(text).not.toContain('ssh-key attach');
    expect(text).not.toContain('ssh-ed25519');
    expect(text).not.toContain('AAAA');
  });

  it('fails and names a teammate key a detach dropped', async () => {
    const before = {
      ...NOTEBOOK,
      ssh_keys: [
        { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
        { label: 'teammate', pk: 702, ssh_key: 'ssh-ed25519 AAAA teammate' }
      ]
    };
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce({ ...before, ssh_keys: [] })
      }
    });

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'detach',
        '4821',
        '--ssh-key-id',
        '77',
        '--force'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_DROPPED',
      doneIds: [77],
      exitCode: EXIT_CODES.general
    });
    expect(formatError(error)).toContain('702');
    expect(formatError(error)).toContain('Ask the owner of SSH key 702');
    expect(formatError(error)).not.toContain('ssh-key attach');
    expect(formatError(error)).not.toContain('ssh-ed25519');
  });

  it('fails when a refused detach drops a teammate key in the rollback', async () => {
    const before = {
      ...NOTEBOOK,
      ssh_keys: [
        { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
        { label: 'teammate', pk: 702, ssh_key: 'ssh-ed25519 AAAA teammate' }
      ]
    };
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce({
            ...before,
            ssh_keys: before.ssh_keys.filter((key) => key.pk !== 702)
          }),
        updateSshKeys: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed: SSH is required', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'detach',
        '4821',
        '--ssh-key-id',
        '77',
        '--force'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_DROPPED',
      doneIds: [],
      exitCode: EXIT_CODES.general
    });
    expect(formatError(error)).toContain('702');
    expect(formatError(error)).toContain('Ask the owner of SSH key 702');
  });

  it('names a teammate key a refused --all detach dropped', async () => {
    const before = {
      ...NOTEBOOK,
      ssh_keys: [
        { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
        { label: 'teammate', pk: 702, ssh_key: 'ssh-ed25519 AAAA teammate' }
      ]
    };
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce({
            ...before,
            ssh_keys: before.ssh_keys.filter((key) => key.pk !== 702)
          }),
        updateSshKeys: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed: SSH is required', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run(['ssh-key', 'detach', '4821', '--all', '--force'])
    );

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_DROPPED',
      doneIds: [],
      exitCode: EXIT_CODES.general
    });
    const text = formatError(error);
    expect(text).toContain('702');
    expect(text).toContain('Ask the owner of SSH key 702');
    expect(text).not.toContain('ssh-ed25519');
  });

  it('reports an unknown key before the write and does not re-read', async () => {
    const harness = await createHarness();

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'detach',
        '4821',
        '--ssh-key-id',
        '702',
        '--force'
      ])
    );

    expect(error).toMatchObject({ code: 'TIR_NOT_FOUND' });
    expect(harness.notebooks.updateSshKeys).not.toHaveBeenCalled();
    expect(harness.notebooks.getNotebook).toHaveBeenCalledTimes(1);
  });

  it('reports an unknown key without asking to confirm', async () => {
    const harness = await createHarness({ interactive: true });

    const error = await failureOf(
      harness.run(['ssh-key', 'detach', '4821', '--ssh-key-id', '702'])
    );

    expect(error).toMatchObject({ code: 'TIR_NOT_FOUND' });
    expect(harness.confirm).not.toHaveBeenCalled();
    expect(harness.notebooks.updateSshKeys).not.toHaveBeenCalled();
    expect(harness.notebooks.getNotebook).toHaveBeenCalledTimes(1);
  });

  it('does not report an asked-for key as dropped when a failed write applied', async () => {
    const before = {
      ...NOTEBOOK,
      ssh_keys: [
        { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
        { label: 'teammate', pk: 702, ssh_key: 'ssh-ed25519 AAAA teammate' }
      ]
    };
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce({
            ...before,
            ssh_keys: before.ssh_keys.filter((key) => key.pk !== 77)
          }),
        updateSshKeys: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed: gateway timeout', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 504
            })
          )
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'ssh-key',
        'detach',
        '4821',
        '--ssh-key-id',
        '77',
        '--force'
      ])
    );

    expect(error).toMatchObject({
      code: 'API_REQUEST_FAILED',
      doneIds: [],
      exitCode: EXIT_CODES.general
    });
    expect(formatError(error)).not.toContain('TIR_SSH_KEY_DROPPED');
  });

  it('reads the before list again after the prompt', async () => {
    const before = {
      ...NOTEBOOK,
      ssh_keys: [
        { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
        { label: 'teammate', pk: 702, ssh_key: 'ssh-ed25519 AAAA teammate' }
      ]
    };
    const shipped = {
      ...before,
      ssh_keys: before.ssh_keys.filter((key) => key.pk !== 702)
    };
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValueOnce(shipped)
          .mockResolvedValueOnce({ ...before, ssh_keys: [] })
      }
    });

    const result = await harness.run([
      'ssh-key',
      'detach',
      '4821',
      '--ssh-key-id',
      '77',
      '--force'
    ]);

    expect(result).toMatchObject({
      action: 'ssh-key-detach',
      cancelled: false,
      done_ids: [77]
    });
  });
});

describe('tir container security groups', () => {
  it('attaches up to five ids in one call', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'security-group',
        'attach',
        '4821',
        '--security-group-id',
        '11443',
        '--security-group-id',
        '11444'
      ])
    ).toMatchObject({
      action: 'security-group-attach',
      done_ids: [11443, 11444],
      security_group_ids: [11443, 11444]
    });
    expect(harness.notebooks.attachSecurityGroups).toHaveBeenCalledWith(
      4821,
      [11443, 11444]
    );
  });

  it('is a no-op when every group is already attached', async () => {
    const harness = await createHarness();

    // 11442 is already on the container (see the harness default), so attaching
    // it again must not call the API and must not fail -- an idempotent no-op.
    expect(
      await harness.run([
        'security-group',
        'attach',
        '4821',
        '--security-group-id',
        '11442'
      ])
    ).toMatchObject({
      action: 'security-group-attach',
      done_ids: [],
      security_group_ids: [11442]
    });
    expect(harness.notebooks.attachSecurityGroups).not.toHaveBeenCalled();
  });

  it('refuses more than five before any call', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'security-group',
        'attach',
        '4821',
        '--security-group-id',
        '1',
        '--security-group-id',
        '2',
        '--security-group-id',
        '3',
        '--security-group-id',
        '4',
        '--security-group-id',
        '5',
        '--security-group-id',
        '6'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(harness.notebooks.attachSecurityGroups).not.toHaveBeenCalled();
  });

  it('re-reads the list after a partial add and reports what landed', async () => {
    const harness = await createHarness({
      notebooks: {
        attachSecurityGroups: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed: addition failed', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            })
          )
        ),
        // Empty on the pre-attach read, then 1 and 2 after the failed add.
        listSecurityGroups: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValue([
            { id: 1, name: 'one' },
            { id: 2, name: 'two' }
          ])
      }
    });

    const error = await failureOf(
      harness.run([
        'security-group',
        'attach',
        '4821',
        '--security-group-id',
        '1',
        '--security-group-id',
        '2',
        '--security-group-id',
        '3'
      ])
    );

    expect(error).toMatchObject({ doneIds: [1, 2] });
  });

  it('detaches one call per group and reports done ids', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'security-group',
        'detach',
        '4821',
        '--security-group-id',
        '11442',
        '--security-group-id',
        '11443',
        '--force'
      ])
    ).toMatchObject({
      action: 'security-group-detach',
      cancelled: false,
      done_ids: [11442, 11443]
    });

    expect(harness.notebooks.detachSecurityGroup).toHaveBeenNthCalledWith(
      1,
      4821,
      11442
    );
    expect(harness.notebooks.detachSecurityGroup).toHaveBeenNthCalledWith(
      2,
      4821,
      11443
    );
  });

  it('prints the side noun when a group detach succeeds', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(
        [
          'security-group',
          'detach',
          '4821',
          '--security-group-id',
          '11442',
          '--force'
        ],
        { json: false }
      )
    ).toBe('Detached security group 11442 from container 4821.\n');
  });

  it('explains the last security group refusal', async () => {
    const harness = await createHarness({
      notebooks: {
        detachSecurityGroup: vi.fn(() =>
          Promise.reject(
            new AppError(
              'TIR API request failed: At least one security group must remain attached while SSH is enabled.',
              { code: 'API_REQUEST_FAILED', httpStatus: 400 }
            )
          )
        )
      }
    });

    await expect(
      harness.run([
        'security-group',
        'detach',
        '4821',
        '--security-group-id',
        '11442',
        '--force'
      ])
    ).rejects.toMatchObject({
      suggestion: 'Attach another security group first, or remove the SSH keys.'
    });
  });
});

describe('tir container reserved and floating IPs', () => {
  it('checks the IP is available, then attaches it', async () => {
    const harness = await createHarness();
    harness.reservedIps.listReservedIps.mockResolvedValue(FREE_IP);

    expect(
      await harness.run([
        'reserved-ip',
        'attach',
        '4821',
        '--reserved-ip-id',
        '77'
      ])
    ).toMatchObject({
      action: 'reserved-ip-attach',
      done_ids: [77],
      reserved_ip_ids: [77]
    });
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(
      4821,
      'attach_reserve_ip',
      { reserved_ip_id: 77 }
    );
  });

  it('refuses to detach an IP the container does not have', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'reserved-ip',
        'detach',
        '4821',
        '--reserved-ip-id',
        '77',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'TIR_RESERVED_IP_NOT_ATTACHED' });
    expect(harness.notebooks.runAction).not.toHaveBeenCalled();
  });

  it('detaches an attached IP with ip_type reserved', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.resolve({
            ...NOTEBOOK,
            reserve_ip: [{ id: 77, ip_address: '203.0.113.77' }]
          })
        )
      }
    });

    await harness.run([
      'reserved-ip',
      'detach',
      '4821',
      '--reserved-ip-id',
      '77',
      '--force'
    ]);

    expect(harness.notebooks.runAction).toHaveBeenCalledWith(
      4821,
      'detach_reserve_ip',
      { ip_type: 'reserved', reserved_ip_id: 77 }
    );
  });

  it('gives back the floating IP only after the question', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['public-ip', 'detach', '4821'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });

    expect(
      await harness.run(['public-ip', 'detach', '4821', '--force'])
    ).toMatchObject({ action: 'public-ip-detach', cancelled: false });
    expect(harness.notebooks.runAction).toHaveBeenCalledWith(
      4821,
      'detach_floating_ip',
      { ip_type: 'floating' }
    );
  });

  it('points a missing floating IP at the container itself', async () => {
    const harness = await createHarness({
      notebooks: {
        runAction: vi.fn(() =>
          Promise.reject(
            new AppError('TIR API request failed: Public IP not found', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 404
            })
          )
        )
      }
    });

    await expect(
      harness.run(['public-ip', 'detach', '4821', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_CONTAINER_NO_PUBLIC_IP',
      suggestion: 'Check `e2ectl tir container get 4821`.'
    });
  });
});

describe('tir container dataset attach and detach', () => {
  it('asks on a running container and warns that it restarts', async () => {
    const harness = await createHarness();
    harness.datasets.listDatasets.mockResolvedValue([
      { id: 88, name: 'imagenet', status: 'Ready', storage_type: 'eos_s3' }
    ]);

    await expect(
      harness.run(['dataset', 'attach', '4821', '--dataset-id', '88'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(harness.notebooks.attachDatasets).not.toHaveBeenCalled();

    expect(
      await harness.run([
        'dataset',
        'attach',
        '4821',
        '--dataset-id',
        '88',
        '--force'
      ])
    ).toMatchObject({
      action: 'dataset-attach',
      done_ids: [88],
      warnings: ['This restarts the container.']
    });
    expect(harness.notebooks.attachDatasets).toHaveBeenCalledWith(4821, [88]);
  });

  it('does not ask on a stopped container', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.resolve({ ...NOTEBOOK, status: 'stopped' })
        )
      }
    });
    harness.datasets.listDatasets.mockResolvedValue([
      { id: 88, name: 'imagenet', status: 'Ready', storage_type: 'eos_s3' }
    ]);

    expect(
      await harness.run(['dataset', 'attach', '4821', '--dataset-id', '88'])
    ).toMatchObject({
      action: 'dataset-attach',
      cancelled: false,
      done_ids: [88]
    });
  });

  it('refuses a Block dataset before any call', async () => {
    const harness = await createHarness();
    harness.datasets.listDatasets.mockResolvedValue([
      {
        id: 88,
        name: 'scratch',
        pvc: { volume_mode: 'Block' },
        status: 'Ready',
        storage_type: 'pvc'
      }
    ]);

    await expect(
      harness.run([
        'dataset',
        'attach',
        '4821',
        '--dataset-id',
        '88',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(harness.notebooks.attachDatasets).not.toHaveBeenCalled();
  });

  it('asks before every detach, even on a stopped container', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.resolve({ ...NOTEBOOK, status: 'stopped' })
        )
      }
    });

    await expect(
      harness.run(['dataset', 'detach', '4821', '--dataset-id', '88'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(harness.notebooks.detachDatasets).not.toHaveBeenCalled();
  });
});

describe('tir container SFS and PFS attach and detach', () => {
  it('mounts SFS at its path, warning that a running container restarts', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['sfs', 'attach', '4821', '--sfs-id', '62:/mnt/data'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });

    expect(
      await harness.run([
        'sfs',
        'attach',
        '4821',
        '--sfs-id',
        '62:/mnt/data',
        '--force'
      ])
    ).toMatchObject({
      action: 'sfs-attach',
      done_ids: [62],
      mounts: [{ id: 62, path: '/mnt/data' }],
      warnings: ['This restarts the container.']
    });
    expect(harness.notebooks.mountSfs).toHaveBeenCalledWith(
      4821,
      62,
      '/mnt/data'
    );
  });

  it('uses /mnt/sfs when no path is given', async () => {
    const harness = await createHarness();

    await harness.run(['sfs', 'attach', '4821', '--sfs-id', '62', '--force']);

    expect(harness.notebooks.mountSfs).toHaveBeenCalledWith(
      4821,
      62,
      '/mnt/sfs'
    );
  });

  it('refuses a path already used by another mount', async () => {
    const harness = await createHarness({
      notebooks: {
        listMountedPfs: vi.fn(() =>
          Promise.resolve([{ id: 5, name: 'scratch', pfs_path: '/mnt/data' }])
        )
      }
    });

    await expect(
      harness.run([
        'sfs',
        'attach',
        '4821',
        '--sfs-id',
        '62:/mnt/data',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(harness.notebooks.mountSfs).not.toHaveBeenCalled();
  });

  it('refuses PFS outside Delhi', async () => {
    const harness = await createHarness({ location: 'Chennai' });

    await expect(
      harness.run(['pfs', 'attach', '4821', '--pfs-id', '5:/mnt/pfs'])
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('mounts PFS read-only when asked', async () => {
    const harness = await createHarness();

    await harness.run([
      'pfs',
      'attach',
      '4821',
      '--pfs-id',
      '5:/data',
      '--pfs-read-only',
      '--force'
    ]);

    expect(harness.notebooks.mountPfs).toHaveBeenCalledWith(
      4821,
      5,
      '/data',
      true
    );
  });

  it('prints read_only on a writable PFS attach too', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'pfs',
        'attach',
        '4821',
        '--pfs-id',
        '5:/data',
        '--force'
      ])
    ).toMatchObject({
      action: 'pfs-attach',
      mounts: [{ id: 5, path: '/data' }],
      read_only: false
    });
  });

  it('lists every mount when more than one is attached', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'sfs',
        'attach',
        '4821',
        '--sfs-id',
        '62:/a',
        '--sfs-id',
        '63:/b',
        '--force'
      ])
    ).toMatchObject({
      action: 'sfs-attach',
      mounts: [
        { id: 62, path: '/a' },
        { id: 63, path: '/b' }
      ]
    });
  });
});

describe('tir container startup scripts and alerts', () => {
  it('attaches startup scripts without asking', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'startup-script',
        'attach',
        '4821',
        '--startup-script-id',
        '9'
      ])
    ).toMatchObject({ action: 'startup-script-attach', done_ids: [9] });
    expect(harness.notebooks.attachStartupScripts).toHaveBeenCalledWith(
      4821,
      [9]
    );
  });

  it('fails when an attach id is not a script of this project', async () => {
    // The reply leaves the id out.
    const harness = await createHarness({
      notebooks: {
        attachStartupScripts: vi.fn(() => Promise.resolve()),
        getNotebook: vi.fn(() =>
          Promise.resolve({ ...NOTEBOOK, init_scripts: [] })
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'startup-script',
        'attach',
        '4821',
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

  it('needs a running container for an alert', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.resolve({ ...NOTEBOOK, status: 'stopped' })
        )
      }
    });

    await expect(
      harness.run(['alert', 'attach', '4821', '--alert-id', '14'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
    expect(harness.notebooks.attachAlert).not.toHaveBeenCalled();
  });

  it('refuses a VM alert before the running check', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.resolve({ ...NOTEBOOK, status: 'stopped' })
        )
      }
    });
    harness.alerts.getAlert.mockResolvedValue({
      id: 14,
      metric_type_key: 'cpu',
      name: 'vm-hot',
      operator_key: 'gt',
      resource_type_key: 'vm',
      severity_key: 'critical',
      threshold_value: 90
    });

    await expect(
      harness.run(['alert', 'attach', '4821', '--alert-id', '14'])
    ).rejects.toMatchObject({
      code: 'USAGE',
      message:
        'Alert 14 watches VMs; pick a container alert from `e2ectl tir alert list --resource-type container`.'
    });
    expect(harness.notebooks.attachAlert).not.toHaveBeenCalled();
  });

  it('attaches a container alert', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['alert', 'attach', '4821', '--alert-id', '14'])
    ).toMatchObject({
      action: 'alert-attach',
      done_ids: [14],
      alert_ids: [14]
    });
    expect(harness.notebooks.attachAlert).toHaveBeenCalledWith(4821, 14);
  });

  it('maps an alert id to its attachment id before detaching', async () => {
    const harness = await createHarness({
      notebooks: {
        listAttachedAlerts: vi.fn(() =>
          Promise.resolve([{ alert: { id: 14, name: 'gpu-hot' }, id: 900 }])
        )
      }
    });

    expect(
      await harness.run([
        'alert',
        'detach',
        '4821',
        '--alert-id',
        '14',
        '--force'
      ])
    ).toMatchObject({
      action: 'alert-detach',
      alert_ids: [14],
      done_ids: [14]
    });
    expect(harness.notebooks.detachAlert).toHaveBeenCalledWith(4821, 900);
  });
});

describe('tir container promptable attach and detach commands', () => {
  const PROMPTABLE: {
    command: string;
    args: string[];
    notebooks?: HarnessOptions['notebooks'];
    setup?: (harness: Harness) => void;
  }[] = [
    {
      command: 'ssh-key detach',
      args: ['ssh-key', 'detach', '4821', '--ssh-key-id', '77', '--force']
    },
    {
      command: 'security-group detach',
      args: [
        'security-group',
        'detach',
        '4821',
        '--security-group-id',
        '11442',
        '--force'
      ]
    },
    {
      command: 'reserved-ip detach',
      args: [
        'reserved-ip',
        'detach',
        '4821',
        '--reserved-ip-id',
        '77',
        '--force'
      ],
      notebooks: {
        getNotebook: vi.fn(() =>
          Promise.resolve({
            ...NOTEBOOK,
            reserve_ip: [{ id: 77, ip_address: '203.0.113.77' }]
          })
        )
      }
    },
    {
      command: 'public-ip detach',
      args: ['public-ip', 'detach', '4821', '--force']
    },
    {
      command: 'dataset attach',
      args: ['dataset', 'attach', '4821', '--dataset-id', '88', '--force'],
      setup: (harness) => {
        harness.datasets.listDatasets.mockResolvedValue([
          { id: 88, name: 'imagenet', status: 'Ready', storage_type: 'eos_s3' }
        ]);
      }
    },
    {
      command: 'dataset detach',
      args: ['dataset', 'detach', '4821', '--dataset-id', '88', '--force']
    },
    {
      command: 'sfs attach',
      args: ['sfs', 'attach', '4821', '--sfs-id', '62:/mnt/data', '--force']
    },
    {
      command: 'sfs detach',
      args: ['sfs', 'detach', '4821', '--sfs-id', '62', '--force']
    },
    {
      command: 'pfs attach',
      args: ['pfs', 'attach', '4821', '--pfs-id', '5:/mnt/pfs', '--force']
    },
    {
      command: 'pfs detach',
      args: ['pfs', 'detach', '4821', '--pfs-id', '5', '--force']
    },
    {
      command: 'startup-script detach',
      args: [
        'startup-script',
        'detach',
        '4821',
        '--startup-script-id',
        '9',
        '--force'
      ]
    },
    {
      command: 'alert detach',
      args: ['alert', 'detach', '4821', '--alert-id', '14', '--force'],
      notebooks: {
        listAttachedAlerts: vi.fn(() =>
          Promise.resolve([{ alert: { id: 14, name: 'gpu-hot' }, id: 900 }])
        )
      }
    }
  ];

  it.each(PROMPTABLE)(
    'returns cancelled:false for $command',
    async (testCase) => {
      const harness = await createHarness(
        testCase.notebooks === undefined
          ? {}
          : { notebooks: testCase.notebooks }
      );
      testCase.setup?.(harness);

      expect(await harness.run(testCase.args)).toMatchObject({
        cancelled: false
      });
    }
  );
});
