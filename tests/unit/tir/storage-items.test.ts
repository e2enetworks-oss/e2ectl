import { toPfsItem } from '../../../src/tir/pfs/service.js';
import { toSfsItem } from '../../../src/tir/sfs/service.js';
import { toDatasetItem } from '../../../src/tir/dataset/service.js';

describe('storage item mapping', () => {
  it('maps a full and a bare PFS row', () => {
    expect(
      toPfsItem({
        created_at: '2026-12-01T10:00:00Z',
        disk_size: 500,
        id: 1,
        location: 'Delhi',
        name: 'data',
        set_up_progress: 40,
        status: 'Creating'
      })
    ).toEqual({
      created_at: '2026-12-01T10:00:00Z',
      id: 1,
      location: 'Delhi',
      name: 'data',
      progress: 40,
      size_gb: 500,
      status: 'creating'
    });

    expect(toPfsItem({ id: 2, name: 'bare' })).toEqual({
      created_at: null,
      id: 2,
      location: null,
      name: 'bare',
      progress: null,
      size_gb: null,
      status: null
    });
  });

  it('maps SFS size strings and bare rows', () => {
    expect(
      toSfsItem({
        created_at: '2026-12-01T10:00:00Z',
        id: 3,
        location: 'Delhi',
        name: 'shared',
        size_in_gb: '1500 GB'
      })
    ).toEqual({
      created_at: '2026-12-01T10:00:00Z',
      id: 3,
      location: 'Delhi',
      name: 'shared',
      size_gb: 1500
    });

    expect(
      toSfsItem({ id: 4, name: 'bare', size_in_gb: 'not a size' })
    ).toEqual({
      created_at: null,
      id: 4,
      location: null,
      name: 'bare',
      size_gb: null
    });
  });

  it('maps a managed object-storage dataset', () => {
    expect(
      toDatasetItem({
        bucket: {
          bucket_name: 'training-data',
          endpoint: 'https://example.com'
        },
        created_at: '2026-12-01T10:00:00Z',
        encryption_enable: true,
        encryption_type: 'sse-c',
        id: 5,
        is_mounted_on_another_node: false,
        name: 'training-data',
        pvc: null,
        status: 'In Use',
        storage_type: 'managed'
      })
    ).toEqual({
      bucket: 'training-data',
      created_at: '2026-12-01T10:00:00Z',
      encryption: 'sse-c',
      endpoint: 'https://example.com',
      id: 5,
      mounted: false,
      mount_path: '/datasets/training-data',
      name: 'training-data',
      size_gb: null,
      status: 'in_use',
      type: 'eos',
      volume_mode: null
    });
  });

  it('defaults encryption, reads a block disk and normalises an absent status', () => {
    expect(
      toDatasetItem({
        encryption_enable: true,
        id: 6,
        name: 'scratch',
        pvc: { disk_size: 200, volume_mode: 'Block' },
        storage_type: 'pvc'
      })
    ).toMatchObject({
      bucket: null,
      encryption: 'sse-kms',
      endpoint: null,
      mounted: null,
      mount_path: null,
      size_gb: 200,
      status: null,
      type: 'disk',
      volume_mode: 'block'
    });

    expect(
      toDatasetItem({
        id: 7,
        name: 'plain',
        pvc: { disk_size: 100, volume_mode: 'Filesystem' },
        storage_type: 'pvc'
      })
    ).toMatchObject({
      encryption: 'none',
      mount_path: '/datasets/plain',
      volume_mode: 'filesystem'
    });
  });
});
