import type {
  TirSecurityGroupDetailItem,
  TirSecurityGroupItem,
  TirSecurityGroupRule
} from '../../../../src/tir/security-group/types.js';
import { renderTirSecurityGroupResult } from '../../../../src/tir/security-group/formatter.js';

const ITEM: TirSecurityGroupItem = {
  attached: [],
  created_at: '2026-12-01T10:00:00Z',
  default: false,
  description: 'web tier',
  id: 21,
  inbound_rule_count: 1,
  name: 'web',
  outbound_rule_count: 1
};

const RULE: TirSecurityGroupRule = {
  cidr_ip: null,
  cidr_subnet: null,
  description: null,
  id: 1,
  network_type: 'any',
  ports: [],
  protocol: null,
  protocol_type: 'TCP',
  rule_type: 'inbound'
};

const DETAIL: TirSecurityGroupDetailItem = {
  ...ITEM,
  rules: []
};

function render(
  result: Parameters<typeof renderTirSecurityGroupResult>[0]
): string {
  return renderTirSecurityGroupResult(result, false);
}

describe('renderTirSecurityGroupResult', () => {
  it('prints JSON when asked', () => {
    expect(
      renderTirSecurityGroupResult({ action: 'get', item: DETAIL }, true)
    ).toContain('"action": "get"');
  });

  it('renders an empty and a populated list, including the default flag', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No security groups in this project and location'
    );

    const table = render({
      action: 'list',
      items: [ITEM, { ...ITEM, default: true, id: 22, name: 'ssh' }]
    });
    expect(table).toContain('web');
    expect(table).toContain('ssh');
    expect(table).toContain('yes');
  });

  it('renders a detail with nothing attached and no rules', () => {
    const output = render({ action: 'get', item: DETAIL });
    expect(output).toContain('Default SSH group: no');
    expect(output).toContain('Attached to: nothing');
    expect(output).toContain('Rules: none');
  });

  it('renders attachments, the default flag and every rule network type', () => {
    const rules: TirSecurityGroupRule[] = [
      { ...RULE, id: 1, network_type: 'any' },
      {
        ...RULE,
        cidr_ip: '10.0.0.0',
        cidr_subnet: 24,
        id: 2,
        network_type: 'manual',
        ports: [22, 80]
      },
      {
        ...RULE,
        cidr_ip: '10.1.0.0',
        cidr_subnet: 16,
        description: 'vpc',
        id: 3,
        network_type: 'vpc'
      }
    ];
    const detail: TirSecurityGroupDetailItem = {
      ...ITEM,
      attached: [
        { id: 7, name: 'trainer', type: 'container' },
        { id: 8, name: 'web', type: 'vm' }
      ],
      default: true,
      rules
    };

    const output = render({ action: 'get', item: detail });
    expect(output).toContain('Default SSH group: yes');
    expect(output).toContain('Attached to:');
    expect(output).toContain('container 7 (trainer)');
    expect(output).toContain('any');
    expect(output).toContain('10.0.0.0/24');
    expect(output).toContain('vpc 10.1.0.0/16');
    expect(output).toContain('all');
    expect(output).toContain('22, 80');
  });

  it('renders create, both update outcomes and both delete outcomes', () => {
    expect(
      render({ action: 'create', items: [DETAIL], waited: false })
    ).toContain('Created security group 21 (web)');
    expect(
      render({
        action: 'update',
        changed: true,
        item: DETAIL,
        security_group_id: 21,
        waited: false
      })
    ).toContain('Updated security group 21');
    expect(
      render({
        action: 'update',
        changed: false,
        item: DETAIL,
        security_group_id: 21,
        waited: false
      })
    ).toContain('nothing changed');
    expect(
      render({
        action: 'delete',
        cancelled: true,
        security_group_id: 21,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        security_group_id: 21,
        waited: false
      })
    ).toContain('Deleted security group 21');
  });
});
