// SSH-key safeguards and the add/remove steps shared by the container and VM
// attach/detach commands.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { afterWrite, formatTirCommand, rebuildError } from '../api.js';
import {
  resolveSshKeys,
  type TirSshKeyClient,
  type TirSshKeyText
} from '../ssh-key/index.js';
import type { TirNotebookClient } from './client.js';
import type { TirNotebookApiItem } from './types.js';

export function sshKeyIds(raw: TirNotebookApiItem): number[] {
  return (raw.ssh_keys ?? []).map((key) => key.pk);
}

// What an SSH-key step needs: the notebook, the runtime's SSH-key client,
// the confirmation prompt and the pre-read notebook.
export interface SshKeyContext {
  client: TirNotebookClient;
  confirm(force: boolean | undefined, question: string): Promise<boolean>;
  credentials: ResolvedTirCredentials;
  raw: TirNotebookApiItem;
  runtime: {
    createTirSshKeyClient(credentials: ResolvedTirCredentials): TirSshKeyClient;
  };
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

export interface AddSshKeysOptions {
  noun: string;
  explain?: (error: unknown) => unknown;
}

// Add keys and check that each landed. The API ignores keys it cannot match,
// and the update replaces the whole set, so a key that was there before and
// was not removed must still be there.
export async function addSshKeys(
  context: SshKeyContext,
  ids: number[],
  options: AddSshKeysOptions
): Promise<void> {
  const { id } = context.raw;
  const { noun, explain } = options;
  const before = sshKeyIds(context.raw);
  const keys = await resolveSshKeys(
    context.runtime.createTirSshKeyClient(context.credentials),
    ids
  );
  let writeFailure: unknown;
  let written = false;
  try {
    await context.client.updateSshKeys(id, {
      ssh_keys_to_add: keys.map((key) => key.text)
    });
    written = true;
  } catch (error: unknown) {
    writeFailure = error;
  }

  // A failed re-read is still after the write: exit 1 and say what was sent.
  const after = await afterWrite(ids[0]!, () =>
    context.client.getNotebook(id)
  ).catch((error: unknown) => {
    throw withDoneIds(error, written ? ids : []);
  });
  const landed = new Set(sshKeyIds(after));
  const done = ids.filter((keyId) => landed.has(keyId));
  const dropped = droppedSshKeys(before, landed, []);
  if (dropped.length > 0) {
    throw withDoneIds(sshKeysDroppedError(id, noun, dropped), done);
  }
  if (writeFailure !== undefined) {
    throw withDoneIds(explainError(writeFailure, explain), done);
  }
  const missing = ids.filter((keyId) => !landed.has(keyId));
  if (missing.length > 0) {
    throw withDoneIds(sshKeysNotAppliedError(id, noun, missing), done);
  }
}

export interface RemoveSshKeysOptions {
  all: boolean;
  detachNote: string;
  explain?: (error: unknown) => unknown;
  force: boolean | undefined;
  noun: string;
}

// Remove the given keys (or every key) after asking. Resolving the caller's
// keys and asking come first: an unknown id is reported without a prompt,
// and the before list is read fresh after the prompt.
export async function removeSshKeys(
  context: SshKeyContext,
  ids: number[],
  options: RemoveSshKeysOptions
): Promise<{ cancelled: boolean }> {
  const { id } = context.raw;
  const { all, detachNote, explain, force, noun } = options;
  const keys: TirSshKeyText[] | undefined = all
    ? undefined
    : await resolveSshKeys(
        context.runtime.createTirSshKeyClient(context.credentials),
        ids
      );
  const question = all
    ? `Detach all SSH keys from ${noun} ${id}? SSH access turns off unless another key is added.`
    : `Detach SSH keys ${ids.join(', ')} from ${noun} ${id}?${detachNote}`;
  if (!(await context.confirm(force, question))) {
    return { cancelled: true };
  }
  if (ids.length === 0) {
    return { cancelled: false };
  }

  await removeKeys(context, ids, all, keys, noun, explain);
  return { cancelled: false };
}

async function removeKeys(
  context: SshKeyContext,
  ids: number[],
  all: boolean,
  keys: TirSshKeyText[] | undefined,
  noun: string,
  explain?: (error: unknown) => unknown
): Promise<void> {
  const { id } = context.raw;
  const before = sshKeyIds(await context.client.getNotebook(id));
  let writeFailure: unknown;
  let written = false;
  try {
    if (all) {
      await context.client.updateSshKeys(id, { ssh_keys_to_remove: 'all' });
    } else {
      await context.client.updateSshKeys(id, {
        ssh_keys_to_remove: (keys ?? []).map((key) => key.text)
      });
    }
    written = true;
  } catch (error: unknown) {
    writeFailure = error;
  }

  // The update replaces the whole set, so a key that was there before and
  // was not asked to go must still be there. An asked-for id is always the
  // caller's own key, so if it is gone the removal applied even when the
  // write reported an error. With --all only a landed write asked for the
  // whole set to go; on a failed write anything gone was dropped by the
  // rollback.
  const done = written ? ids : [];
  const after = await afterWrite(ids[0]!, () =>
    context.client.getNotebook(id)
  ).catch((error: unknown) => {
    throw withDoneIds(error, done);
  });
  const dropped = droppedSshKeys(
    before,
    new Set(sshKeyIds(after)),
    all ? (written ? before : []) : ids
  );
  if (dropped.length > 0) {
    throw withDoneIds(sshKeysDroppedError(id, noun, dropped), done);
  }
  if (writeFailure !== undefined) {
    throw withDoneIds(explainError(writeFailure, explain), done);
  }
}

function explainError(
  error: unknown,
  explain: ((error: unknown) => unknown) | undefined
): unknown {
  return explain === undefined ? error : explain(error);
}

function withDoneIds(error: unknown, doneIds: number[]): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  return rebuildError(error, {
    code: error.code,
    doneIds,
    suggestion: error.suggestion
  });
}
