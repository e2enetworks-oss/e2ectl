import { parseRulesFile } from '../../../../src/tir/security-group/service.js';

const VALID = [
  { protocol_type: 'SSH', rule_type: 'inbound' },
  { protocol_type: 'AllTraffic', rule_type: 'outbound' }
];

function rule(overrides: Record<string, unknown>): Record<string, unknown> {
  return { ...VALID[0], ...overrides };
}

function file(rules: unknown[]): string {
  return JSON.stringify(rules);
}

function withOutbound(value: Record<string, unknown>): string {
  return file([value, VALID[1]]);
}

describe('parseRulesFile', () => {
  it('reads a valid file', () => {
    expect(parseRulesFile(file(VALID))).toMatchObject(VALID);
  });

  it('refuses a file that is not JSON, not an array, or empty', () => {
    expect(() => parseRulesFile('{')).toThrow(/not valid JSON/);
    expect(() => parseRulesFile('{}')).toThrow(/JSON array of rules/);
    expect(() => parseRulesFile('[]')).toThrow(/JSON array of rules/);
  });

  it('refuses a rule that is not an object', () => {
    expect(() => parseRulesFile(withOutbound(null as never))).toThrow(
      /each rule must be a JSON object/
    );
    expect(() => parseRulesFile(withOutbound(['x'] as never))).toThrow(
      /each rule must be a JSON object/
    );
  });

  it('refuses an unknown field and a missing direction', () => {
    expect(() => parseRulesFile(withOutbound(rule({ nope: 1 })))).toThrow(
      /unknown field "nope"/
    );
    expect(() =>
      parseRulesFile(file([{ protocol_type: 'SSH', rule_type: 'inbound' }]))
    ).toThrow(/at least one inbound and one outbound/);
  });

  it('refuses bad rule and protocol choices', () => {
    expect(() =>
      parseRulesFile(withOutbound(rule({ rule_type: 'sideways' })))
    ).toThrow(/rule_type must be inbound or outbound/);
    expect(() =>
      parseRulesFile(withOutbound(rule({ protocol_type: 'TCP' })))
    ).toThrow(/protocol_type must be one of/);
    expect(() =>
      parseRulesFile(withOutbound(rule({ protocol_type: 'AllTraffic' })))
    ).toThrow(/inbound rule cannot allow AllTraffic/);
  });

  it('refuses a malformed ports list for a custom protocol', () => {
    expect(() =>
      parseRulesFile(
        withOutbound(rule({ ports: '22', protocol_type: 'CustomTCP' }))
      )
    ).toThrow(/ports must be a list/);
    expect(() =>
      parseRulesFile(
        withOutbound(rule({ ports: [1], protocol_type: 'CustomTCP' }))
      )
    ).toThrow(/ports must be a list/);
    expect(() =>
      parseRulesFile(
        withOutbound(rule({ ports: [], protocol_type: 'CustomUDP' }))
      )
    ).toThrow(/ports needs at least one port/);
  });

  it('accepts an outbound AllTraffic rule and a custom port range', () => {
    const text = withOutbound(
      rule({ ports: [22, 80, 443, 1024, 65535], protocol_type: 'CustomTCP' })
    );
    expect(parseRulesFile(text)[0]).toMatchObject({
      ports: [22, 80, 443, 1024, 65535]
    });
  });

  it('refuses vpc and manual network shapes', () => {
    expect(() =>
      parseRulesFile(withOutbound(rule({ network_type: 'vpc' })))
    ).toThrow(/can only be written in the console/);
    expect(() =>
      parseRulesFile(withOutbound(rule({ network_type: 'elsewhere' })))
    ).toThrow(/network_type must be any or manual/);
    expect(() =>
      parseRulesFile(withOutbound(rule({ network_type: 'manual' })))
    ).toThrow(/cidr_ip is required/);
    expect(() =>
      parseRulesFile(withOutbound(rule({ cidr_ip: 'nope' })))
    ).toThrow(/cidr_ip must be an IPv4 address/);
    expect(() =>
      parseRulesFile(withOutbound(rule({ cidr_subnet: 24 })))
    ).toThrow(/cidr_subnet must be 32/);
  });

  it('accepts a manual address and a subnet of 32', () => {
    expect(
      parseRulesFile(
        withOutbound(
          rule({
            cidr_ip: '203.0.113.7',
            cidr_subnet: 32,
            network_type: 'manual'
          })
        )
      )[0]
    ).toMatchObject({ cidr_ip: '203.0.113.7', cidr_subnet: 32 });
  });

  it('refuses a description that is not text', () => {
    expect(() =>
      parseRulesFile(withOutbound(rule({ description: 3 })))
    ).toThrow(/description must be text/);
  });
});
