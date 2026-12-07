// SSH-key safeguards shared by the instance and VM attach/detach commands.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand } from '../api.js';
import type { TirNotebookApiItem } from './types.js';

export function sshKeyIds(raw: TirNotebookApiItem): number[] {
  return (raw.ssh_keys ?? []).map((key) => key.pk);
}

// Keys that were on the compute before the change, were not asked to be
// removed, and are gone now. Ids only; key text is never kept or printed.
export function droppedSshKeys(
  before: number[],
  after: Set<number>,
  removed: number[]
): number[] {
  const asked = new Set(removed);
  return before.filter((id) => !asked.has(id) && !after.has(id));
}

// A key that disappears unasked belongs to someone else: the API's rollback
// re-adds the caller's own keys, and the CLI can attach only those.
export function sshKeysDroppedError(
  computeId: number,
  noun: string,
  dropped: number[]
): CliError {
  const one = dropped.length === 1;
  return new CliError(
    `SSH key${one ? '' : 's'} ${dropped.join(', ')} ${one ? 'was' : 'were'} on ${noun} ${computeId} before the change and ${one ? 'is' : 'are'} gone now.`,
    {
      code: 'TIR_SSH_KEY_DROPPED',
      exitCode: EXIT_CODES.general,
      suggestion: `Ask the owner of SSH key${one ? '' : 's'} ${dropped.join(', ')} to attach ${one ? 'it' : 'them'} again.`
    }
  );
}

export function sshKeysNotAppliedError(
  computeId: number,
  noun: string,
  missing: number[]
): CliError {
  const one = missing.length === 1;
  return new CliError(
    `SSH key${one ? '' : 's'} ${missing.join(', ')} did not land on ${noun} ${computeId}.`,
    {
      code: 'TIR_SSH_KEY_NOT_APPLIED',
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand('ssh-key list')}\`, then run the command again.`
    }
  );
}
