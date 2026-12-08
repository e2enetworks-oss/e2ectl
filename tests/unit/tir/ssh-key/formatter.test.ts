import type {
  TirSshKeyDetailItem,
  TirSshKeyItem
} from '../../../../src/tir/ssh-key/types.js';
import { renderTirSshKeyResult } from '../../../../src/tir/ssh-key/formatter.js';

const KEY: TirSshKeyItem = {
  created_on: '2026-12-04',
  id: 71,
  name: 'laptop',
  public_key: 'ssh-ed25519 AAAA',
  type: 'ed25519',
  used_by_count: 0
};

const DETAIL: TirSshKeyDetailItem = { ...KEY, used_by: [] };

function render(result: Parameters<typeof renderTirSshKeyResult>[0]): string {
  return renderTirSshKeyResult(result, false);
}

describe('renderTirSshKeyResult', () => {
  it('prints JSON when asked', () => {
    expect(
      renderTirSshKeyResult({ action: 'get', item: DETAIL }, true)
    ).toContain('"action": "get"');
  });

  it('renders an empty and a populated list', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No TIR SSH keys found'
    );
    expect(render({ action: 'list', items: [KEY] })).toContain('laptop');
  });

  it('renders a key used by nothing and by resources with and without project names', () => {
    expect(render({ action: 'get', item: DETAIL })).toContain(
      'Used by: nothing'
    );

    const used: TirSshKeyDetailItem = {
      ...KEY,
      used_by: [
        {
          id: 1,
          name: 'trainer',
          project_id: 42,
          project_name: 'ml',
          type: 'container'
        },
        {
          id: 2,
          name: 'other',
          project_id: null,
          project_name: null,
          type: 'vm'
        }
      ],
      used_by_count: 2
    };
    const output = render({ action: 'get', item: used });
    expect(output).toContain('Used by:');
    expect(output).toContain('container 1 (trainer) in project ml (42)');
    expect(output).toContain('vm 2 (other) in project  ()');
  });

  it('renders create both when new and when already saved, and both delete outcomes', () => {
    expect(
      render({ action: 'create', created: true, items: [KEY], waited: false })
    ).toContain('Added SSH key 71 (laptop)');
    expect(
      render({ action: 'create', created: false, items: [KEY], waited: false })
    ).toContain('already saved as 71 (laptop)');
    expect(
      render({
        action: 'delete',
        cancelled: true,
        ssh_key_id: 71,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        ssh_key_id: 71,
        waited: false
      })
    ).toContain('Deleted SSH key 71');
  });
});
