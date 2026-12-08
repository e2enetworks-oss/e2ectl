import type { TirSfsItem } from '../../../../src/tir/sfs/types.js';
import { renderTirSfsResult } from '../../../../src/tir/sfs/formatter.js';

const SFS: TirSfsItem = {
  created_at: '2026-12-01T10:00:00Z',
  id: 51,
  location: 'Delhi',
  name: 'shared',
  size_gb: 1500
};

const BARE: TirSfsItem = {
  created_at: null,
  id: 52,
  location: null,
  name: 'shared2',
  size_gb: null
};

function render(result: Parameters<typeof renderTirSfsResult>[0]): string {
  return renderTirSfsResult(result, false);
}

describe('renderTirSfsResult', () => {
  it('prints JSON when asked', () => {
    expect(renderTirSfsResult({ action: 'get', item: SFS }, true)).toContain(
      '"action": "get"'
    );
  });

  it('renders every action and both optional-field shapes', () => {
    expect(render({ action: 'list', items: [] })).toContain('No SFS found');
    expect(render({ action: 'list', items: [SFS, BARE] })).toContain('shared2');
    expect(render({ action: 'get', item: SFS })).toContain('1500');
    expect(render({ action: 'create', items: [SFS], waited: false })).toContain(
      'Created SFS.'
    );
    expect(
      render({
        action: 'update',
        changed: true,
        item: SFS,
        sfs_id: 51,
        waited: false
      })
    ).toContain('Resized SFS 51');
    expect(
      render({
        action: 'update',
        changed: false,
        item: SFS,
        sfs_id: 51,
        waited: false
      })
    ).toContain('shared');
    expect(
      render({
        action: 'delete',
        cancelled: true,
        sfs_id: 51,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        sfs_id: 51,
        waited: false
      })
    ).toContain('Deleted SFS 51');
  });
});
