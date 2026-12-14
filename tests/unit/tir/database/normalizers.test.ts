import { describe, expect, it } from 'vitest';

import { toUserItem } from '../../../../src/tir/database/normalizers.js';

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
});
