import { describe, expect, it } from 'vitest';

import {
  normalizeAllowlist,
  toAlertItem,
  toConnectItem,
  toDatabaseItem,
  toMetricSeries,
  toMetricSummaries,
  toProvisioning,
  toUserItem
} from '../../../../src/tir/database/normalizers.js';

const ROW = {
  engine: 'postgresql',
  engine_version: '16',
  id: 9101,
  name: 'orders',
  status: 'Running'
};

describe('toUserItem', () => {
  it('hides platform roles and roles that cannot log in, as the console does', () => {
    expect(toUserItem({ username: 'e2eadmin' })).toEqual({
      username: 'e2eadmin'
    });
    for (const username of [
      'postgres',
      'replicator',
      'e2emanaged',
      'pg_read'
    ]) {
      expect(toUserItem({ username })).toBeNull();
    }
    expect(toUserItem({ rolcanlogin: false, rolname: 'reports' })).toBeNull();
    expect(toUserItem({ rolcanlogin: true, rolname: 'app' })).toEqual({
      username: 'app'
    });
  });

  it('falls back to name and drops a row with no login at all', () => {
    expect(toUserItem({ name: 'reporter' })).toEqual({ username: 'reporter' });
    expect(toUserItem({})).toBeNull();
  });
});

describe('tir database normalizers on sparse replies', () => {
  it('reads cpu and memory only when they are plain numbers', () => {
    const bad = toDatabaseItem({
      ...ROW,
      cpu: Number.POSITIVE_INFINITY,
      memory: 'lots'
    });
    expect(bad.cpu).toBeNull();
    expect(bad.memory_gb).toBeNull();

    const missing = toDatabaseItem(ROW);
    expect(missing.cpu).toBeNull();
    expect(missing.memory_gb).toBeNull();

    const fractional = toDatabaseItem({
      ...ROW,
      cpu: '2.5',
      memory: '9'.repeat(400)
    });
    expect(fractional.cpu).toBeNull();
    expect(fractional.memory_gb).toBeNull();
  });

  it('keeps an allowlist given as bare strings', () => {
    expect(normalizeAllowlist(['203.0.113.42/32'])).toEqual([
      { cidr: '203.0.113.42/32', label: '' }
    ]);
  });

  it('defaults provisioning steps, alert fields and metrics', () => {
    expect(toProvisioning({}).steps).toEqual([]);
    expect(toAlertItem({ id: 77 }).alert).toEqual({
      evaluate_for: null,
      id: 0,
      metric_type: null,
      name: '',
      operator: null,
      severity: null,
      threshold_value: null
    });
    expect(toMetricSummaries({})).toEqual([]);
    expect(toMetricSeries(undefined)).toEqual({ points: [], unit: null });
  });

  it('builds a placeholder connection when the target is missing', () => {
    const item = toDatabaseItem(ROW);
    expect(toConnectItem(undefined, 'application', item)).toEqual({
      item: {
        database: '',
        host: '',
        port: 5432,
        purpose: 'application',
        ssl_required: true,
        url: 'postgresql://<user>:<password>@:5432/?sslmode=require',
        user: null,
        vpc_private_ip: null
      }
    });
    const plain = toConnectItem(
      {
        database: 'defaultdb',
        host: 'pg.example.test',
        port: 'not-a-port',
        ssl_required: false,
        user: 'app'
      },
      'application',
      item
    ).item;
    expect(plain.port).toBe(5432);
    expect(plain.url).toBe(
      'postgresql://app:<password>@pg.example.test:5432/defaultdb'
    );
  });
});
