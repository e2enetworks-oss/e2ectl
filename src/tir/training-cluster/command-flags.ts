// Flag helpers every training cluster command file builds with.
export const FORCE_HELP = 'Skip the confirmation prompt.';

export function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}
