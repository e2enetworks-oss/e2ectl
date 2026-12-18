import {
  findLocation,
  joinWords,
  normalizeLocation
} from '../../../src/config/checks.js';

describe('locations per platform', () => {
  it.each(['Chennai3', 'chennai3', ' CHENNAI3 ', 'Chennai-3'])(
    'takes %s for TIR and not for MyAccount',
    (typed) => {
      expect(findLocation(typed, 'tir')).toBe('Chennai3');
      expect(findLocation(typed, 'myaccount')).toBeUndefined();
    }
  );

  it.each(['tir', 'myaccount'] as const)(
    'takes Delhi and Chennai for %s in any case',
    (platform) => {
      expect(normalizeLocation('DELHI', platform)).toBe('Delhi');
      expect(normalizeLocation('chennai', platform)).toBe('Chennai');
    }
  );

  it.each([
    ['myaccount', 'Chennai3', 'Use Delhi or Chennai.'],
    ['tir', 'Mumbai', 'Use Delhi, Chennai or Chennai3.']
  ] as const)(
    'for %s refuses %s and names its own',
    (platform, typed, next) => {
      expect(() => normalizeLocation(typed, platform)).toThrow(
        expect.objectContaining({
          code: 'INVALID_LOCATION',
          exitCode: 2,
          suggestion: next
        })
      );
    }
  );

  it('joins words for a sentence', () => {
    expect(joinWords([])).toBe('');
    expect(joinWords(['a'])).toBe('a');
    expect(joinWords(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
