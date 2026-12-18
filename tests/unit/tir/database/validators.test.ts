/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/require-await, @typescript-eslint/unbound-method */
import {
  normalizeActivityLimit,
  normalizeAdminPassword,
  normalizeAdminUsername,
  normalizeAllowlist,
  normalizeCron,
  normalizeDatabaseId,
  normalizeDatabaseName,
  normalizeDiskSize,
  normalizeInterval,
  normalizeMetricKey,
  normalizeParameterGroupId,
  normalizePurpose,
  normalizeReplicaName,
  normalizeRetention,
  normalizeSnapshotId,
  normalizeSnapshotName,
  normalizeSource,
  normalizeSubnetId,
  normalizeVpcId
} from '../../../../src/tir/database/validators.js';

const PASSWORD = 'Str0ng-Pass!x';

describe('tir database validators', () => {
  it('normalises ids and flags bad ones', () => {
    expect(normalizeDatabaseId('9101')).toBe(9101);
    expect(normalizeSnapshotId('5501')).toBe(5501);
    expect(normalizeParameterGroupId('88')).toBe(88);
    expect(normalizeVpcId('12')).toBe(12);
    expect(normalizeSubnetId('121')).toBe(121);
    expect(() => normalizeDatabaseId('0')).toThrow();
    expect(() => normalizeSnapshotId('x')).toThrow();
  });

  it('checks database and snapshot names', () => {
    expect(normalizeDatabaseName('orders')).toBe('orders');
    expect(() => normalizeDatabaseName('ab')).toThrow();
    expect(() => normalizeDatabaseName('Orders')).toThrow();
    expect(normalizeSnapshotName('before-upgrade')).toBe('before-upgrade');
    expect(() => normalizeSnapshotName('-bad')).toThrow();
  });

  it('checks the disk range', () => {
    expect(normalizeDiskSize('100')).toBe(100);
    expect(() => normalizeDiskSize('29')).toThrow();
    expect(() => normalizeDiskSize('2001')).toThrow();
    expect(() => normalizeDiskSize('x')).toThrow();
  });

  it('checks admin usernames and passwords', () => {
    expect(normalizeAdminUsername(undefined)).toBe('admin');
    expect(normalizeAdminUsername('app_user')).toBe('app_user');
    expect(() => normalizeAdminUsername('Postgres')).toThrow();
    expect(() => normalizeAdminUsername('postgres')).toThrow();
    expect(() => normalizeAdminUsername('pg_admin')).toThrow();
    expect(normalizeAdminPassword(PASSWORD)).toBe(PASSWORD);
    expect(() => normalizeAdminPassword('short')).toThrow();
    expect(() => normalizeAdminPassword('alllowercase1!')).toThrow();
  });

  it('normalises CIDRs, labels and duplicates', () => {
    expect(normalizeAllowlist(['203.0.113.42'])).toEqual([
      { cidr: '203.0.113.42/32', label: '' }
    ]);
    expect(normalizeAllowlist(['198.51.100.5/24:office'])).toEqual([
      { cidr: '198.51.100.0/24', label: 'office' }
    ]);
    expect(normalizeAllowlist(['203.0.113.42', '203.0.113.42'])).toHaveLength(
      1
    );
    expect(() => normalizeAllowlist([])).toThrow();
    expect(() => normalizeAllowlist(['10.0.0.0/8:bad:label'])).toThrow();
    expect(() =>
      normalizeAllowlist([`203.0.113.42:${'x'.repeat(64)}`])
    ).toThrow();
    expect(() => normalizeAllowlist(['not-an-ip'])).toThrow();
    expect(() => normalizeAllowlist(['203.0.113.42/'])).toThrow();
    expect(() => normalizeAllowlist(['203.0.113.42/:office'])).toThrow();
    expect(() => normalizeAllowlist(['203.0.113.42/0x10'])).toThrow();
    const many = Array.from({ length: 51 }, (_, index) => `203.0.${index}.1`);
    expect(() => normalizeAllowlist(many)).toThrow();
  });

  it('checks cron expressions', () => {
    expect(normalizeCron('0 2 * * *')).toBe('0 2 * * *');
    expect(normalizeCron('5 0-23 1,15 * 0-7')).toBe('5 0-23 1,15 * 0-7');
    // The console refuses a cron that runs more than once an hour.
    for (const cron of ['*/5 * * * *', '* 2 * * *', '0,30 * * * *']) {
      expect(() => normalizeCron(cron)).toThrow(/once an hour/);
    }
    expect(() => normalizeCron('bad')).toThrow();
    expect(() => normalizeCron('60 * * * *')).toThrow();
    expect(() => normalizeCron('* * * * * *')).toThrow();
    expect(() => normalizeCron('*/0 * * * *')).toThrow();
    expect(() => normalizeCron('5-1 * * * *')).toThrow();
    // An empty list item, a double step and a day name are refused.
    expect(() => normalizeCron('0 1,,2 * * *')).toThrow(/Cron field "1,,2"/);
    expect(() => normalizeCron('0 */2/3 * * *')).toThrow(/Cron field/);
    expect(() => normalizeCron('0 2 * * MON')).toThrow(/Cron field "MON"/);
  });

  it('takes only 0.0.0.0/0 as the whole IPv4 range', () => {
    expect(normalizeAllowlist(['0.0.0.0/0:test'])).toEqual([
      { cidr: '0.0.0.0/0', label: 'test' }
    ]);
    expect(() => normalizeAllowlist(['203.0.113.4/0:office'])).toThrow(
      expect.objectContaining({
        code: 'USAGE',
        message: '203.0.113.4/0 would allow anyone.',
        suggestion:
          'Use 0.0.0.0/0 to allow anyone, or 203.0.113.4 for that one address.'
      }) as Error
    );
  });

  it('checks retention, replica names and metrics', () => {
    expect(normalizeRetention('7')).toBe(7);
    expect(() => normalizeRetention('0')).toThrow();
    expect(() => normalizeRetention('61')).toThrow();
    expect(normalizeReplicaName('pg-9101-r1')).toBe('pg-9101-r1');
    expect(() => normalizeReplicaName('pg-9101')).toThrow();
    expect(normalizeMetricKey('cpu_utilization')).toBe('cpu_utilization');
  });

  it('maps sources, limits and intervals', () => {
    expect(normalizeSource(undefined)).toBeUndefined();
    expect(normalizeSource('manual')).toBe('customer_action');
    expect(normalizeSource('AUTOMATIC')).toBe('system_event');
    expect(() => normalizeSource('other')).toThrow();
    expect(normalizeActivityLimit(undefined)).toBe(50);
    expect(normalizeActivityLimit('0')).toBe(0);
    expect(() => normalizeActivityLimit('-1')).toThrow();
    expect(() => normalizeActivityLimit('x')).toThrow();
    expect(normalizeInterval('1d')).toEqual({ api: '24h', cli: '1d' });
    expect(normalizeInterval(undefined)).toEqual({ api: '1h', cli: '1h' });
    expect(() => normalizeInterval('2h')).toThrow();
    expect(normalizePurpose(undefined)).toBe('application');
    expect(normalizePurpose('reporting')).toBe('reporting');
    expect(() => normalizePurpose('other')).toThrow();
  });
});
