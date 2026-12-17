import { CliError, EXIT_CODES } from '../core/errors.js';
import { LOCATIONS } from './types.js';

type Platform = keyof typeof LOCATIONS;

// A location of the platform, typed in any case. The console writes Chennai3
// as "Chennai-3", so that works too.
export function findLocation(
  value: string,
  platform: Platform
): string | undefined {
  const typed = value.trim().toLowerCase().replace(/-3$/, '3');
  return LOCATIONS[platform].find(
    (location) => location.toLowerCase() === typed
  );
}

export function normalizeLocation(value: string, platform: Platform): string {
  const location = findLocation(value, platform);
  if (location !== undefined) {
    return location;
  }

  const locations = LOCATIONS[platform];
  throw new CliError(`Unsupported location "${value}".`, {
    code: 'INVALID_LOCATION',
    details: [`Expected one of: ${locations.join(', ')}`],
    exitCode: EXIT_CODES.usage,
    suggestion: `Use ${joinWords(locations, 'or')}.`
  });
}

// ['a', 'b', 'c'] -> "a, b and c".
export function joinWords(
  words: readonly string[],
  last: 'and' | 'or' = 'and'
): string {
  return words.join(', ').replace(/, ([^,]*)$/, ` ${last} $1`);
}
