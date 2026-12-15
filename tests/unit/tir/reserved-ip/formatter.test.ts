import { renderTirReservedIpResult } from '../../../../src/tir/reserved-ip/formatter.js';
import type {
  TirReservedIpCommandResult,
  TirReservedIpItem
} from '../../../../src/tir/reserved-ip/types.js';

const FREE: TirReservedIpItem = {
  attached_to: null,
  created_at: '2026-12-01T10:00:00Z',
  id: 77,
  ip_address: '203.0.113.77',
  location: 'Delhi',
  status: 'available'
};

function render(result: TirReservedIpCommandResult): string {
  return renderTirReservedIpResult(result, false);
}

describe('renderTirReservedIpResult', () => {
  it('prints JSON when asked', () => {
    const result = {
      action: 'list',
      available: 1,
      items: [FREE],
      limit: 5,
      location: 'Delhi'
    } as TirReservedIpCommandResult;

    const json = renderTirReservedIpResult(result, true);
    expect(JSON.parse(json)).toEqual(result);
    expect(json.endsWith('\n')).toBe(true);
  });

  it('lists reserved IPs, empty and filled', () => {
    expect(
      render({
        action: 'list',
        available: 0,
        items: [],
        limit: 5,
        location: 'Delhi'
      })
    ).toContain('No reserved IPs.');

    const held = {
      ...FREE,
      attached_to: { id: 5512, name: 'trainer', type: 'compute' },
      status: 'unavailable'
    };
    const output = render({
      action: 'list',
      available: 4,
      items: [FREE, held],
      limit: 5,
      location: 'Delhi'
    });
    expect(output).toContain('203.0.113.77');
    expect(output).toContain('compute 5512 (trainer)');
    expect(output).toContain('4 of 5 reserved IPs left in Delhi.');
  });

  it('says how a create ended', () => {
    expect(
      render({ action: 'create', cancelled: true, items: [], waited: false })
    ).toBe('Reservation cancelled.\n');
    expect(
      render({
        action: 'create',
        cancelled: false,
        items: [FREE],
        waited: false
      })
    ).toBe(
      'Reserved IP 77: 203.0.113.77. It is billed monthly until you delete it.\n'
    );
  });

  it('says how a delete ended', () => {
    expect(
      render({
        action: 'delete',
        cancelled: true,
        reserved_ip_id: 77,
        waited: false
      })
    ).toBe('Deletion cancelled.\n');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        reserved_ip_id: 77,
        waited: false
      })
    ).toBe('Released reserved IP 77.\n');
  });

  it('names the target of a reserve for a container, VM and cluster', () => {
    expect(
      render({
        action: 'reserve',
        cancelled: true,
        container_id: 5513,
        item: null
      })
    ).toBe('Reservation cancelled.\n');
    expect(
      render({
        action: 'reserve',
        cancelled: false,
        container_id: 5513,
        item: FREE
      })
    ).toContain('stays with container 5513.');
    expect(
      render({ action: 'reserve', cancelled: false, item: FREE, vm_id: 5513 })
    ).toContain('stays with VM 5513.');
    expect(
      render({
        action: 'reserve',
        cancelled: false,
        item: FREE,
        training_cluster_id: 501
      })
    ).toContain('stays with training cluster 501.');
  });
});
