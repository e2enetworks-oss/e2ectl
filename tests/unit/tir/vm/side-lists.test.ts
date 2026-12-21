import { createHarness, readsOf } from './harness.js';

const NOTEBOOKS = {
  listAttachedAlerts: vi.fn(() =>
    Promise.resolve([{ alert: { id: 12, name: 'gpu-high' }, id: 900 }])
  ),
  listMountedDatasets: vi.fn(() =>
    Promise.resolve([
      { id: 88, name: 'images', volume_mode: null },
      { id: 89, name: 'scratch', volume_mode: 'Block' }
    ])
  ),
  listMountedPfs: vi.fn(() =>
    Promise.resolve([
      { id: 5, name: 'fast', pfs_path: '/mnt/pfs', read_only: true }
    ])
  ),
  listMountedSfs: vi.fn(() =>
    Promise.resolve([{ id: 62, name: 'shared', sfs_path: '/mnt/sfs' }])
  )
};

const ROWS: Record<string, unknown[]> = {
  alert: [{ alert_id: 12, attachment_id: 900, name: 'gpu-high' }],
  // A Block dataset is a raw disk, so it has a serial and no folder.
  dataset: [
    {
      disk_serial: null,
      id: 88,
      mount_path: '/datasets/images',
      name: 'images'
    },
    { disk_serial: 'tirds-89', id: 89, mount_path: null, name: 'scratch' }
  ],
  pfs: [{ id: 5, mount_path: '/mnt/pfs', name: 'fast', read_only: true }],
  sfs: [{ id: 62, mount_path: '/mnt/sfs', name: 'shared' }]
};

describe('tir vm attachment lists', () => {
  it.each(['alert', 'dataset', 'pfs', 'sfs'])('lists each %s', async (side) => {
    const harness = await createHarness({ notebooks: NOTEBOOKS });
    expect(await harness.run([side, 'list', '4102'])).toEqual({
      action: `${side}-list`,
      items: ROWS[side],
      vm_id: 4102
    });
    const table = await harness.run([side, 'list', '4102'], { json: false });
    for (const row of ROWS[side] as { name: string }[]) {
      expect(table).toContain(row.name);
    }
  });

  it('shows the serial of a Block disk in the table', async () => {
    const harness = await createHarness({ notebooks: NOTEBOOKS });
    expect(
      await harness.run(['dataset', 'list', '4102'], { json: false })
    ).toContain('tirds-89');
  });

  it('says when nothing is attached, and reads a stopped VM', async () => {
    const harness = await createHarness({
      notebooks: {
        getNotebook: readsOf({ status: 'stopped' }),
        listMountedSfs: vi.fn(() => Promise.resolve([]))
      }
    });
    expect(await harness.run(['sfs', 'list', '4102'], { json: false })).toBe(
      'No SFS attached.\n'
    );
  });

  it('refuses the PFS list outside Delhi', async () => {
    const harness = await createHarness({
      location: 'Chennai',
      notebooks: NOTEBOOKS
    });
    NOTEBOOKS.listMountedPfs.mockClear();
    await expect(harness.run(['pfs', 'list', '4102'])).rejects.toMatchObject({
      code: 'USAGE'
    });
    expect(NOTEBOOKS.listMountedPfs).not.toHaveBeenCalled();
  });
});
