// Looks up saved SSH keys by ID and shapes them for each request.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatMyAccountCommand } from '../api.js';
import type { SshKeySummary } from '../ssh-key/index.js';
import type { NodeActionSshKey, NodeResolvedSshKeySummary } from './types.js';

export interface ResolvedSshKey {
  id: number;
  label: string;
  ssh_key: string;
}

export function resolveSavedSshKeys(
  availableKeys: SshKeySummary[],
  requestedIds: number[]
): ResolvedSshKey[] {
  const keyMap = new Map<number, SshKeySummary>();

  for (const key of availableKeys) {
    keyMap.set(key.pk, key);
  }

  const missingIds = requestedIds.filter((id) => !keyMap.has(id));
  if (missingIds.length > 0) {
    throw new CliError(
      missingIds.length === 1
        ? `Unknown SSH key ID: ${missingIds[0]}.`
        : `Unknown SSH key IDs: ${missingIds.join(', ')}.`,
      {
        code: 'SSH_KEY_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run ${formatMyAccountCommand('ssh-key list')} to inspect saved SSH key ids, then retry with one or more listed ids.`
      }
    );
  }

  return requestedIds.map((id) => {
    const key = keyMap.get(id);

    if (key === undefined) {
      throw new Error(`Expected SSH key ${id} to exist after validation.`);
    }

    return {
      id: key.pk,
      label: key.label,
      ssh_key: key.ssh_key
    };
  });
}

export function mapResolvedSshKeysToActionPayload(
  resolvedKeys: ResolvedSshKey[]
): NodeActionSshKey[] {
  return resolvedKeys.map((key) => ({
    label: key.label,
    ssh_key: key.ssh_key
  }));
}

export function mapResolvedSshKeysToCreatePayload(
  resolvedKeys: ResolvedSshKey[]
): string[] {
  return resolvedKeys.map((key) => key.ssh_key);
}

export function summarizeResolvedSshKeys(
  resolvedKeys: ResolvedSshKey[]
): NodeResolvedSshKeySummary[] {
  return resolvedKeys.map(({ id, label }) => ({
    id,
    label
  }));
}
