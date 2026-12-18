import { hasInternalName, TIR_MACHINE_NAMES } from '../../../../src/tir/api.js';
import {
  apiError,
  createHarness,
  failureOf,
  pending,
  snapshot,
  vm
} from './harness.js';

describe('tir vm snapshot list', () => {
  it('lists every local snapshot of the project with a stable shape', async () => {
    const harness = await createHarness();

    const document = await harness.run(['list']);

    expect(harness.client.listProjectSnapshots).toHaveBeenCalledTimes(1);
    expect(document).toEqual({
      action: 'snapshot-list',
      items: [
        {
          consistency: 'filesystem',
          consistency_reason: 'quiesced',
          created_at: '2026-12-08T09:12:44Z',
          disk_size_gb: 30,
          expires_at: null,
          failed_at: null,
          has_gpu: false,
          id: 9001,
          image: {
            image_id: 11,
            name: 'Ubuntu',
            version: '22.04',
            version_id: 98
          },
          launched_vms: [
            { deleted: false, id: 4200, name: 'web-2', status: 'running' }
          ],
          name: 'pre-upgrade',
          progress: {
            elapsed_seconds: 18,
            eta_seconds: null,
            failure_kind: null,
            is_delayed: false,
            message: null,
            percent: 100,
            percent_is_measured: true,
            progress_steps: [
              { key: 'cutting', label: 'Taking the snapshot', status: 'done' }
            ],
            reason: null,
            stage: 'ready',
            status: 'ready'
          },
          ready: true,
          region: 'Delhi',
          size_bytes: 32212254720,
          snapshot_scope: 'vm',
          snapshot_type: 'manual',
          status: 'ready',
          stored_bytes: 7625000000,
          taken_at: '2026-12-08T09:13:02Z',
          vm_deleted: false,
          vm_id: 4102,
          vm_name: 'web-1'
        }
      ]
    });
    const text = JSON.stringify(document);
    expect(text).not.toContain('owner@example.com');
    expect(text).not.toContain('repo-77');
    expect(text).not.toContain('snap-1765185164');
  });

  it('filters by VM, name, status and type on the client side', async () => {
    const harness = await createHarness({
      client: {
        listProjectSnapshots: () =>
          Promise.resolve([
            snapshot(),
            snapshot({
              id: 9002,
              name: 'Nightly-1',
              snapshot_type: 'scheduled'
            }),
            pending({
              id: 9003,
              name: 'nightly-2',
              snapshot_type: 'scheduled'
            }),
            snapshot({ id: 9004, name: 'other', vm_id: 4103, vm_name: 'web-3' })
          ])
      }
    });

    const ids = async (args: string[]): Promise<unknown> =>
      (
        (await harness.run(['list', ...args])) as { items: { id: number }[] }
      ).items.map((item) => item.id);

    await expect(ids(['--vm-id', '4102'])).resolves.toEqual([9001, 9002, 9003]);
    await expect(ids(['--name', 'NIGHTLY'])).resolves.toEqual([9002, 9003]);
    await expect(ids(['--status', 'pending,failed'])).resolves.toEqual([9003]);
    await expect(
      ids(['--status', 'ready', '--status', 'Pending'])
    ).resolves.toEqual([9001, 9002, 9003, 9004]);
    await expect(
      ids(['--type', 'scheduled', '--status', 'ready'])
    ).resolves.toEqual([9002]);
    expect(await harness.run(['list', '--vm-id', '4103'])).toMatchObject({
      vm_id: 4103
    });
    expect(await harness.run(['list'])).not.toHaveProperty('vm_id');
  });

  it('refuses an unknown status or type and an empty filter', async () => {
    const harness = await createHarness();

    for (const args of [
      ['--status', 'deleted'],
      ['--type', 'auto'],
      ['--status', ','],
      ['--vm-id', '0']
    ]) {
      const error = await failureOf(harness.run(['list', ...args]));
      expect(error.exitCode).toBe(2);
    }
    expect(harness.client.listProjectSnapshots).not.toHaveBeenCalled();
  });

  it('shows a deleted VM, an orphan and unmeasured sizes in the table', async () => {
    const harness = await createHarness({
      client: {
        listProjectSnapshots: () =>
          Promise.resolve([
            snapshot({ vm_deleted: true }),
            pending({
              id: 9002,
              image_details: null,
              size_gb: null,
              snapshot_type: 'scheduled',
              vm_deleted: true,
              vm_id: null,
              vm_name: null
            }),
            snapshot({
              id: 9003,
              status: 'failed',
              vm_id: null,
              vm_name: 'old'
            })
          ])
      }
    });

    const output = (await harness.run(['list'], { json: false })) as string;

    expect(output).toContain('web-1 (4102) (deleted)');
    expect(output).toContain('Ubuntu 22.04 (v98)');
    expect(output).toContain('7.6 GB');
    expect(output).toContain('In progress');
    expect(output).toContain('Scheduled');
    expect(output).toContain('Failed');
    expect(output).toContain('old');
    expect(output).toContain('—');

    const filtered = (await harness.run(['list', '--vm-id', '4102'], {
      json: false
    })) as string;
    expect(filtered).not.toContain('VM ');
  });

  it('points a 404 at the project and location', async () => {
    const harness = await createHarness({
      client: {
        listProjectSnapshots: () =>
          Promise.reject(apiError(404, 'Project not found'))
      }
    });

    const error = await failureOf(harness.run(['list']));

    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.exitCode).toBe(1);
    expect(error.suggestion).toBe(
      'Run `e2ectl tir project list`, then `e2ectl tir configure`.'
    );
  });

  it('says how to take one when there are none', async () => {
    const harness = await createHarness({
      client: { listProjectSnapshots: () => Promise.resolve([]) }
    });

    expect(await harness.run(['list'], { json: false })).toContain(
      'No snapshots found. Take one with `e2ectl tir vm snapshot create <vmId>`.'
    );
  });
});

describe('tir vm snapshot create', () => {
  it('takes a snapshot with a name and does not wait', async () => {
    const harness = await createHarness({
      client: { listVmSnapshots: () => Promise.resolve([]) }
    });

    const document = await harness.run([
      'create',
      '4102',
      '--name',
      'pre-upgrade'
    ]);

    expect(harness.client.createSnapshot).toHaveBeenCalledWith(4102, {
      snapshot_name: 'pre-upgrade'
    });
    expect(document).toMatchObject({
      action: 'snapshot-create',
      items: [{ id: 9001, status: 'pending', stored_bytes: null }],
      waited: false
    });
    expect(harness.confirm).not.toHaveBeenCalled();
  });

  it('lets the API name it when --name is left out', async () => {
    const harness = await createHarness();

    const output = await harness.run(['create', '4102'], { json: false });

    expect(harness.client.createSnapshot).toHaveBeenCalledWith(4102, {});
    expect(harness.client.listVmSnapshots).not.toHaveBeenCalled();
    expect(output).toBe(
      'Snapshot 9001 (pre-upgrade) is being taken. Check it with `e2ectl tir vm snapshot list --vm-id 4102`.\n'
    );
  });

  it('refuses a bad name or id before any call', async () => {
    const harness = await createHarness();

    for (const args of [
      ['create', '4102', '--name', 'has space'],
      ['create', '4102', '--name', 'x'.repeat(129)],
      ['create', '0'],
      ['create', 'abc'],
      ['create', '4102', '--wait', '--wait-timeout', 'soon']
    ]) {
      const error = await failureOf(harness.run(args));
      expect(error.exitCode).toBe(2);
    }
    expect(harness.getNotebook).not.toHaveBeenCalled();
  });

  it('checks the VM: plan, status, recovery mode, lock and kind', async () => {
    const cases: [Parameters<typeof vm>[0], string][] = [
      [{ is_snapshot_allowed: false }, 'TIR_VM_SNAPSHOT_PLAN_UNSUPPORTED'],
      [{ status: 'waiting' }, 'TIR_VM_SNAPSHOT_VM_STATE'],
      [{ rescue_mode: true }, 'TIR_VM_RECOVERY_MODE'],
      [{ is_actions_disabled: true }, 'TIR_LOCKED'],
      [{ kind: 'container' }, 'TIR_IS_CONTAINER']
    ];
    for (const [overrides, code] of cases) {
      const harness = await createHarness({
        vm: () => Promise.resolve(vm(overrides))
      });
      const error = await failureOf(harness.run(['create', '4102']));
      expect(error.code).toBe(code);
      expect(error.exitCode).toBe(1);
      expect(harness.client.createSnapshot).not.toHaveBeenCalled();
    }
  });

  it('allows a stopped VM and an abuse-flagged VM', async () => {
    for (const overrides of [
      { status: 'stopped' },
      { is_internet_blocked: true }
    ]) {
      const harness = await createHarness({
        vm: () => Promise.resolve(vm(overrides))
      });
      await harness.run(['create', '4102']);
      expect(harness.client.createSnapshot).toHaveBeenCalled();
    }
  });

  it('says the VM status in words', async () => {
    const harness = await createHarness({
      vm: () => Promise.resolve(vm({ status: 'Saving Image' }))
    });

    const error = await failureOf(harness.run(['create', '4102']));

    expect(error.message).toBe(
      'Snapshot can be taken while the VM is running or stopped. VM 4102 is saving image.'
    );
  });

  it('refuses a name a live snapshot of the VM has; a failed one does not hold it', async () => {
    const taken = await createHarness();
    const error = await failureOf(
      taken.run(['create', '4102', '--name', 'pre-upgrade'])
    );
    expect(error.code).toBe('TIR_VM_SNAPSHOT_NAME_TAKEN');
    expect(taken.client.createSnapshot).not.toHaveBeenCalled();

    const free = await createHarness({
      client: {
        listVmSnapshots: () => Promise.resolve([snapshot({ status: 'failed' })])
      }
    });
    await free.run(['create', '4102', '--name', 'pre-upgrade']);
    expect(free.client.createSnapshot).toHaveBeenCalled();
  });

  it('maps the API refusals of a create', async () => {
    const cases: [ReturnType<typeof apiError>, string, number][] = [
      [
        apiError(400, "A snapshot named 'x' already exists for this VM."),
        'TIR_VM_SNAPSHOT_NAME_TAKEN',
        1
      ],
      [
        apiError(400, 'Snapshots are not supported for this plan.'),
        'TIR_VM_SNAPSHOT_PLAN_UNSUPPORTED',
        1
      ],
      [
        apiError(
          412,
          "No VolumeSnapshotClass is configured for storage class 'block-x'. Set StorageClass.snapshot_class."
        ),
        'TIR_VM_SNAPSHOT_UNAVAILABLE',
        1
      ],
      [apiError(412, 'Disable rescue mode first.'), 'TIR_VM_RECOVERY_MODE', 1],
      [
        apiError(400, 'Snapshot name must be at most 128 characters.'),
        'USAGE',
        2
      ]
    ];
    for (const [failure, code, exitCode] of cases) {
      const harness = await createHarness({
        client: { createSnapshot: () => Promise.reject(failure) }
      });
      const error = await failureOf(harness.run(['create', '4102']));
      expect(error.code).toBe(code);
      expect(error.exitCode).toBe(exitCode);
      expect(error.message).not.toMatch(/VolumeSnapshotClass|StorageClass/);
    }
  });

  it('treats a platform refusal of the cut as an uncertain write', async () => {
    const harness = await createHarness({
      client: {
        createSnapshot: () =>
          Promise.reject(apiError(412, 'admission webhook denied the request'))
      }
    });

    const error = await failureOf(harness.run(['create', '4102']));

    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.exitCode).toBe(1);
    expect(error.message).toBe('The snapshot request may not have completed.');
    expect(error.suggestion).toContain('tir vm snapshot list --vm-id 4102');
    expect(error.details).toEqual([]);
  });

  it('waits until the snapshot is ready and prints each stage', async () => {
    const reads = [
      [pending()],
      [pending({ progress: { stage: 'waiting_ready', status: 'pending' } })],
      [snapshot({ launched_vms: null })]
    ];
    const harness = await createHarness({
      client: {
        listVmSnapshots: vi.fn(() => Promise.resolve(reads.shift() ?? []))
      }
    });

    const output = await harness.run(['create', '4102', '--wait'], {
      json: false
    });

    expect(output).toBe(
      'Snapshot 9001 (pre-upgrade) is ready (30 GB, 7.6 GB stored).\n'
    );
    expect(harness.stderr.buffer).toBe(
      'Snapshot 9001: cutting\nSnapshot 9001: waiting_ready\nSnapshot 9001: ready\n'
    );
  });

  it('prints one JSON document after a wait', async () => {
    const harness = await createHarness({
      client: {
        listVmSnapshots: () =>
          Promise.resolve([snapshot({ launched_vms: null })])
      }
    });

    const document = await harness.run(['create', '4102', '--wait']);

    expect(document).toMatchObject({
      action: 'snapshot-create',
      items: [{ id: 9001, status: 'ready' }],
      waited: true
    });
    expect(harness.stderr.buffer).toContain('Snapshot 9001: ready');
  });

  it('stops on a failed snapshot with its reason and the id done', async () => {
    const harness = await createHarness({
      client: {
        listVmSnapshots: () =>
          Promise.resolve([
            snapshot({
              progress: {
                reason: 'The disk could not be copied.',
                stage: 'failed'
              },
              ready: false,
              status: 'failed'
            })
          ])
      }
    });

    const error = await failureOf(harness.run(['create', '4102', '--wait']));

    expect(error.code).toBe('TIR_VM_SNAPSHOT_FAILED');
    expect(error.message).toBe(
      'Snapshot 9001 failed: The disk could not be copied.'
    );
    expect(error.doneIds).toEqual([9001]);
    expect(harness.stdout.buffer).toBe('');
  });

  it('treats identifiers and machinery words as internal, plain sentences as public', () => {
    for (const text of [
      'VMSnapshot readyToUse=false',
      'copy_disk: timed out',
      'The backup workflow failed',
      'No pod could mount the disk'
    ]) {
      expect(hasInternalName(text, TIR_MACHINE_NAMES)).toBe(true);
    }
    for (const text of [
      'The disk could not be copied.',
      'Not enough GPUs or VMs in the region.'
    ]) {
      expect(hasInternalName(text, TIR_MACHINE_NAMES)).toBe(false);
    }
  });

  it('hides an internal failure reason', async () => {
    const harness = await createHarness({
      client: {
        listVmSnapshots: () =>
          Promise.resolve([
            snapshot({
              progress: {
                reason: 'VolumeSnapshot readyToUse=false on cluster'
              },
              ready: false,
              status: 'failed'
            })
          ])
      }
    });

    const error = await failureOf(harness.run(['create', '4102', '--wait']));

    expect(error.message).toBe(
      'Snapshot 9001 failed: The snapshot failed. Delete it and take it again.'
    );
  });

  it('retries three failed reads, then fails the check on the fourth', async () => {
    const outage = apiError(503, 'busy', { exitCode: 5 });
    const recovers = vi
      .fn()
      .mockRejectedValueOnce(outage)
      .mockRejectedValueOnce(outage)
      .mockRejectedValueOnce(outage)
      .mockResolvedValue([snapshot()]);
    const harness = await createHarness({
      client: { listVmSnapshots: recovers }
    });
    await expect(
      harness.run(['create', '4102', '--wait'])
    ).resolves.toMatchObject({
      waited: true
    });

    const broken = await createHarness({
      client: { listVmSnapshots: () => Promise.reject(outage) }
    });
    const error = await failureOf(broken.run(['create', '4102', '--wait']));
    expect(error.code).toBe('WAIT_CHECK_FAILED');
    expect(error.exitCode).toBe(1);
    expect(error.doneIds).toEqual([9001]);
  });

  it('times out with the snapshot text and the id done', async () => {
    const harness = await createHarness({
      client: { listVmSnapshots: () => Promise.resolve([pending()]) }
    });

    const error = await failureOf(
      harness.run(['create', '4102', '--wait', '--wait-timeout', '1s'])
    );

    expect(error.code).toBe('TIR_WAIT_TIMEOUT');
    expect(error.exitCode).toBe(1);
    expect(error.message).toBe(
      'Snapshot 9001 is still being taken and may still finish.'
    );
    expect(error.suggestion).toBe(
      'Check `e2ectl tir vm snapshot list --vm-id 4102`; if it failed, delete it with `e2ectl tir vm snapshot delete 9001` and take it again.'
    );
    expect(error.doneIds).toEqual([9001]);
    expect(harness.stdout.buffer).toBe('');
  });

  it('fails the wait when the snapshot disappears', async () => {
    const harness = await createHarness({
      client: { listVmSnapshots: () => Promise.resolve([]) }
    });

    const error = await failureOf(harness.run(['create', '4102', '--wait']));

    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.doneIds).toEqual([9001]);
  });
});
