import { EXIT_CODES } from '../../../src/core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../../src/core/normalize.js';

describe('normalizePositiveId', () => {
  it('reads a whole number above 0', () => {
    expect(normalizePositiveId(' 4821 ', 'Instance ID', '<id>')).toBe(4821);
  });

  it.each(['0', '-1', '1.5', 'abc', '', '00'])(
    'refuses %j with exit 2',
    (value) => {
      expect(() => normalizePositiveId(value, 'Instance ID', '<id>')).toThrow(
        expect.objectContaining({ exitCode: EXIT_CODES.usage })
      );
    }
  );
});

describe('normalizePositiveIds', () => {
  it('reads every value in order', () => {
    expect(
      normalizePositiveIds(['4', '9'], 'Reserved IP ID', '--reserved-ip-id')
    ).toEqual([4, 9]);
  });

  it('refuses an id given twice', () => {
    expect(() =>
      normalizePositiveIds(['4', '4'], 'Reserved IP ID', '--reserved-ip-id')
    ).toThrow(
      expect.objectContaining({
        code: 'DUPLICATE_ID',
        exitCode: EXIT_CODES.usage,
        message: 'Reserved IP ID 4 is given more than once.'
      })
    );
  });
});
