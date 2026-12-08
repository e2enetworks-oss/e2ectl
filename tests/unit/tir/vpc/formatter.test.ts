import type { TirVpcItem } from '../../../../src/tir/vpc/types.js';
import { renderTirVpcResult } from '../../../../src/tir/vpc/formatter.js';

const VPC: TirVpcItem = {
  assignable_ips: 250,
  attached_resources: 0,
  available_ips: 249,
  cidr: '172.16.0.0/24',
  created_at: '2026-12-01T10:00:00Z',
  id: 12,
  location: 'Delhi',
  name: 'backend',
  network_mask: '255.255.255.0',
  status: 'active'
};

function render(result: Parameters<typeof renderTirVpcResult>[0]): string {
  return renderTirVpcResult(result, false);
}

describe('renderTirVpcResult', () => {
  it('prints the JSON document when --json is on', () => {
    const output = renderTirVpcResult({ action: 'get', item: VPC }, true);
    expect(output).toContain('"action": "get"');
    expect(output.endsWith('\n')).toBe(true);
  });

  it('renders the empty and populated list', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No VPCs in this project and location'
    );

    const table = render({
      action: 'list',
      items: [
        VPC,
        {
          ...VPC,
          attached_resources: 2,
          available_ips: null,
          created_at: null,
          id: 13,
          name: 'frontend',
          status: 'Creating'
        }
      ]
    });
    expect(table).toContain('backend');
    expect(table).toContain('frontend');
    expect(table).toContain('Creating');
    expect(table).toContain('Next: e2ectl tir vpc get <vpcId>');
  });

  it('renders one VPC, with every optional field and without them', () => {
    const full = render({ action: 'get', item: VPC });
    expect(full).toContain('VPC 12 (backend)');
    expect(full).toContain('Network mask: 255.255.255.0');
    expect(full).toContain('Assignable IPs: 250');

    const bare = render({
      action: 'get',
      item: {
        ...VPC,
        assignable_ips: null,
        available_ips: null,
        created_at: null,
        location: null,
        network_mask: null
      }
    });
    expect(bare).toContain('Network mask: \n');
    expect(bare).toContain('Location: \n');
    expect(bare).toContain('Free IPs: \n');
    expect(bare).toContain('Assignable IPs: \n');
    expect(bare).toContain('Created: \n');
  });

  it('renders create both before and after a wait', () => {
    expect(
      render({
        action: 'create',
        items: [] as unknown as [TirVpcItem],
        waited: false
      })
    ).toBe('Creation cancelled; nothing was created.\n');

    expect(render({ action: 'create', items: [VPC], waited: false })).toContain(
      'is being created'
    );

    const waited = render({ action: 'create', items: [VPC], waited: true });
    expect(waited).toContain('VPC 12 (backend)');
    expect(waited).not.toContain('is being created');
  });

  it('renders update both changed and unchanged', () => {
    expect(
      render({
        action: 'update',
        changed: true,
        item: { ...VPC, name: 'renamed' },
        vpc_id: 12,
        waited: false
      })
    ).toBe('Renamed VPC 12 to renamed.\n');

    expect(
      render({
        action: 'update',
        changed: false,
        item: VPC,
        vpc_id: 12,
        waited: false
      })
    ).toBe('VPC 12 is already named backend; nothing changed.\n');
  });

  it('renders delete both cancelled and done', () => {
    expect(
      render({
        action: 'delete',
        cancelled: true,
        vpc_id: 12,
        waited: false
      })
    ).toBe('Deletion cancelled.\n');

    expect(
      render({
        action: 'delete',
        cancelled: false,
        vpc_id: 12,
        waited: false
      })
    ).toBe('Deleted VPC 12.\n');
  });
});
