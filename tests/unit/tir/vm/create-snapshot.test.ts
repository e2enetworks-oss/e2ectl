import type { AppError } from '../../../../src/core/errors.js';
import { createHarness, failureOf } from './harness.js';

// A made-up ready snapshot of VM 4102 on image version 98, 50 GB.
function snapshot(overrides: Record<string, unknown> = {}): unknown {
  return {
    id: 9001,
    image_details: {
      image_id: 9,
      name: 'Ubuntu',
      version: '22.04',
      version_id: 98
    },
    name: 'pre-upgrade',
    ready: true,
    size_gb: 49.5,
    status: 'ready',
    vm_deleted: false,
    vm_id: 4102,
    volume_snapshot_ref: 'n-4102-snap-1765185164',
    ...overrides
  };
}

const BASE = [
  'create',
  '--name',
  'web-2',
  '--snapshot-id',
  '9001',
  '--plan-id',
  '1565',
  '--ssh-key-id',
  '701'
];

describe('tir vm create --snapshot-id', () => {
  it('takes the image version and the disk floor from the snapshot', async () => {
    const harness = await createHarness({ snapshots: [snapshot()] });

    await harness.run(BASE);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        cluster_type: 'tir-cluster',
        disk_size_in_gb: 50,
        image_type: 'pre-built',
        image_version_id: 98,
        kind: 'vm',
        snapshot_id: 9001
      })
    );
    expect(harness.plans.listPlans).toHaveBeenCalledWith({
      imageVersionId: 98,
      service: 'vm'
    });
  });

  it('keeps the plan disk when it is larger than the snapshot', async () => {
    const harness = await createHarness({
      snapshots: [snapshot({ size_gb: 20 })]
    });

    await harness.run([...BASE, '--count', '2']);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({
        disk_size_in_gb: 30,
        quantity: 2,
        snapshot_id: 9001
      })
    );
  });

  it('launches from a snapshot whose VM was deleted, with a matching version', async () => {
    const harness = await createHarness({
      snapshots: [snapshot({ vm_deleted: true, vm_id: null })]
    });

    await harness.run([...BASE, '--image-version-id', '98', '--disk', '60']);

    expect(harness.notebooks.createNotebook).toHaveBeenCalledWith(
      expect.objectContaining({ disk_size_in_gb: 60, snapshot_id: 9001 })
    );
  });

  it('needs an image version or a snapshot', async () => {
    const harness = await createHarness();

    const error = (await failureOf(
      harness.run(['create', '--name', 'web-2', '--plan-id', '1565'])
    )) as AppError;

    expect(error.code).toBe('USAGE');
    expect(error.exitCode).toBe(2);
    expect(error.message).toBe('Give `--image-version-id` or `--snapshot-id`.');
  });

  it('refuses a mismatched version or a disk below the snapshot before any write', async () => {
    const harness = await createHarness({ snapshots: [snapshot()] });

    const version = (await failureOf(
      harness.run([...BASE, '--image-version-id', '12'])
    )) as AppError;
    expect(version.exitCode).toBe(2);
    expect(version.suggestion).toBe(
      "Use the snapshot's source image version 98, or omit --image-version-id."
    );

    const disk = (await failureOf(
      harness.run([...BASE, '--disk', '40'])
    )) as AppError;
    expect(disk.exitCode).toBe(2);
    expect(disk.suggestion).toBe('Use --disk 50 or more.');
    expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
  });

  it('refuses a snapshot that is missing, not ready, empty or has no image', async () => {
    const cases: [unknown[], string, string][] = [
      [[], 'TIR_NOT_FOUND', 'Run `e2ectl tir vm snapshot list`.'],
      [
        [snapshot({ ready: false, status: 'pending' })],
        'TIR_VM_SNAPSHOT_NOT_READY',
        'Wait, or choose a ready snapshot.'
      ],
      [
        [snapshot({ volume_snapshot_ref: '' })],
        'TIR_VM_SNAPSHOT_UNAVAILABLE',
        'Take a new snapshot.'
      ],
      [
        [snapshot({ image_details: null })],
        'TIR_VM_SNAPSHOT_NO_IMAGE',
        'Choose another snapshot from `e2ectl tir vm snapshot list`.'
      ]
    ];
    for (const [snapshots, code, suggestion] of cases) {
      const harness = await createHarness({ snapshots });
      const error = (await failureOf(harness.run(BASE))) as AppError;
      expect(error.code).toBe(code);
      expect(error.exitCode).toBe(1);
      expect(error.suggestion).toBe(suggestion);
      expect(harness.notebooks.createNotebook).not.toHaveBeenCalled();
    }
  });

  it('refuses a snapshot whose image version was retired', async () => {
    const harness = await createHarness({
      snapshots: [
        snapshot({
          image_details: { name: 'Ubuntu', version: '20.04', version_id: 61 }
        })
      ]
    });

    const error = (await failureOf(harness.run(BASE))) as AppError;

    expect(error.code).toBe('TIR_VM_SNAPSHOT_NO_IMAGE');
    expect(error.message).toBe(
      "This snapshot's image version is no longer available, so it can't be launched."
    );
  });

  it('keeps the image error of a create without a snapshot', async () => {
    const harness = await createHarness();

    const error = (await failureOf(
      harness.run([
        'create',
        '--name',
        'web-2',
        '--image-version-id',
        '61',
        '--plan-id',
        '1565',
        '--ssh-key-id',
        '701'
      ])
    )) as AppError;

    expect(error.code).toBe('TIR_IMAGE_VERSION_NOT_FOUND');
    expect(error.message).toBe('Image version 61 is not a VM image.');
  });

  it('says on delete that the snapshots are kept and billed', async () => {
    const harness = await createHarness({ interactive: true });

    await harness.run(['delete', '4102'], { json: false });

    expect(harness.prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Its snapshots are kept and still billed; delete them with `e2ectl tir vm snapshot delete`.'
      )
    );
  });
});
