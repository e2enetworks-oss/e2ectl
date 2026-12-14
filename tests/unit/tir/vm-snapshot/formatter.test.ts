import { renderTirVmSnapshotResult } from '../../../../src/tir/vm-snapshot/formatter.js';
import type {
  TirVmSnapshotCommandResult,
  TirVmSnapshotItem
} from '../../../../src/tir/vm-snapshot/index.js';

function item(overrides: Partial<TirVmSnapshotItem> = {}): TirVmSnapshotItem {
  return {
    consistency: null,
    consistency_reason: null,
    created_at: null,
    disk_size_gb: null,
    expires_at: null,
    failed_at: null,
    has_gpu: null,
    id: 61,
    image: null,
    name: 'snap-1',
    progress: null,
    ready: true,
    region: null,
    size_bytes: null,
    snapshot_scope: null,
    snapshot_type: null,
    status: 'ready',
    stored_bytes: null,
    taken_at: null,
    vm_deleted: false,
    vm_id: null,
    vm_name: null,
    ...overrides
  };
}

function render(result: TirVmSnapshotCommandResult): string {
  return renderTirVmSnapshotResult(result, false);
}

function restore(
  restoreItem: { finished_at?: string; started_at?: string } | null
): TirVmSnapshotCommandResult {
  return {
    action: 'snapshot-restore',
    cancelled: false,
    item: restoreItem as never,
    restore_id: 5,
    snapshot_id: 61,
    vm_id: 7,
    waited: true
  };
}

describe('tir vm snapshot human output edges', () => {
  it('prints a delete with no API message as a plain delete', () => {
    expect(
      render({
        action: 'snapshot-delete',
        cancelled: false,
        message: null,
        snapshot_id: 61,
        waited: false
      })
    ).toBe('Deleted snapshot 61.\n');
  });

  it('prints creates with nothing returned, no disk size, or no VM', () => {
    expect(
      render({ action: 'snapshot-create', items: [], waited: false })
    ).toBe('');
    expect(
      render({ action: 'snapshot-create', items: [item()], waited: true })
    ).toBe('Snapshot 61 (snap-1) is ready (—, — stored).\n');
    expect(
      render({ action: 'snapshot-create', items: [item()], waited: false })
    ).toBe(
      'Snapshot 61 (snap-1) is being taken. Check it with `e2ectl tir vm snapshot list`.\n'
    );
  });

  it('says how long a restore took only when both times read', () => {
    expect(
      render(
        restore({
          finished_at: '2026-12-08T10:00:42Z',
          started_at: '2026-12-08T10:00:00Z'
        })
      )
    ).toContain('restored from snapshot 61, in 42s;');
    expect(render(restore(null))).toContain('restored from snapshot 61;');
    expect(
      render(
        restore({
          finished_at: '2026-12-08T09:00:00Z',
          started_at: '2026-12-08T10:00:00Z'
        })
      )
    ).toContain('restored from snapshot 61;');
  });
});
