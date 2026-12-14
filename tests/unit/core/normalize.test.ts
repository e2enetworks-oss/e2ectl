import { EXIT_CODES } from '../../../src/core/errors.js';
import {
  normalizeIdList,
  normalizeListFilter,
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

describe('normalizeListFilter', () => {
  it.each([
    [['a,b'], ['a', 'b']],
    [
      ['a', 'b'],
      ['a', 'b']
    ],
    [[' a , b '], ['a', 'b']],
    [['a,,b'], ['a', 'b']],
    [['a,a'], ['a']]
  ])('reads %j as %j', (values, expected) => {
    expect(normalizeListFilter(values)).toEqual(expected);
  });

  it.each([[''], [','], [' , '], ['', ' , ']])(
    'refuses an all-empty filter %j with exit 2 USAGE',
    (...values) => {
      expect(() => normalizeListFilter(values)).toThrow(
        expect.objectContaining({ code: 'USAGE', exitCode: EXIT_CODES.usage })
      );
    }
  );
});

describe('normalizeIdList', () => {
  it.each([
    [['4,9'], [4, 9]],
    [
      ['4', '9'],
      [4, 9]
    ],
    [[' 4 , 9 '], [4, 9]],
    [['4,,9'], [4, 9]]
  ])('reads %j as %j', (values, expected) => {
    expect(normalizeIdList(values, 'Node ID', '--node-id')).toEqual(expected);
  });

  it('refuses a repeated id with DUPLICATE_ID exit 2', () => {
    expect(() => normalizeIdList(['4,4'], 'Node ID', '--node-id')).toThrow(
      expect.objectContaining({
        code: 'DUPLICATE_ID',
        exitCode: EXIT_CODES.usage
      })
    );
  });

  it('refuses a non-numeric id with INVALID_NUMERIC_ID exit 2', () => {
    expect(() => normalizeIdList(['4,abc'], 'Node ID', '--node-id')).toThrow(
      expect.objectContaining({
        code: 'INVALID_NUMERIC_ID',
        exitCode: EXIT_CODES.usage
      })
    );
  });

  it.each([[''], [','], [' , ']])(
    'refuses an all-empty id list %j with exit 2 USAGE',
    (...values) => {
      expect(() => normalizeIdList(values, 'Node ID', '--node-id')).toThrow(
        expect.objectContaining({ code: 'USAGE', exitCode: EXIT_CODES.usage })
      );
    }
  );
});
