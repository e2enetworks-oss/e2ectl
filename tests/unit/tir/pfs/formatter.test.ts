import type { TirPfsItem } from '../../../../src/tir/pfs/types.js';
import { renderTirPfsResult } from '../../../../src/tir/pfs/formatter.js';

const PFS: TirPfsItem = {
  created_at: '2026-12-01T10:00:00Z',
  id: 31,
  location: 'Delhi',
  name: 'data',
  progress: 40,
  size_gb: 500,
  status: 'Creating'
};

const BARE: TirPfsItem = {
  created_at: null,
  id: 32,
  location: null,
  name: 'data2',
  progress: null,
  size_gb: null,
  status: null
};

function render(result: Parameters<typeof renderTirPfsResult>[0]): string {
  return renderTirPfsResult(result, false);
}

describe('renderTirPfsResult', () => {
  it('prints JSON when asked', () => {
    expect(renderTirPfsResult({ action: 'get', item: PFS }, true)).toContain(
      '"action": "get"'
    );
  });

  it('renders every action and both optional-field shapes', () => {
    expect(render({ action: 'list', items: [] })).toContain('No PFS found');
    expect(render({ action: 'list', items: [PFS, BARE] })).toContain('data2');
    expect(render({ action: 'get', item: PFS })).toContain('500');
    expect(render({ action: 'create', items: [PFS], waited: false })).toContain(
      'Created PFS.'
    );
    expect(
      render({
        action: 'update',
        changed: true,
        item: PFS,
        pfs_id: 31,
        waited: false
      })
    ).toContain('Resized PFS 31');
    expect(
      render({
        action: 'update',
        changed: false,
        item: PFS,
        pfs_id: 31,
        waited: false
      })
    ).toContain('data');
    expect(
      render({
        action: 'delete',
        cancelled: true,
        pfs_id: 31,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        pfs_id: 31,
        waited: false
      })
    ).toContain('Deleted PFS 31');
  });
});
