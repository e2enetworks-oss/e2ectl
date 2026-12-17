// Checks the cluster commands and the login user commands share.
import { AppError } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { resolveSshKeys, type TirSshKeyClient } from '../ssh-key/index.js';
import { usageError } from './errors.js';

export function assertClusterId(value: string): number {
  return normalizePositiveId(value, 'Training cluster ID', '<clusterId>');
}

// Only the caller's own keys are sent.
export async function assertOwnKeys(
  client: TirSshKeyClient,
  ids: number[]
): Promise<void> {
  try {
    await resolveSshKeys(client, ids);
  } catch (error: unknown) {
    if (error instanceof AppError && error.code === 'TIR_NOT_FOUND') {
      throw usageError(
        error.message.replace(/ was not found\.$/, ' is not one of your keys.'),
        'Run `e2ectl tir ssh-key list`.'
      );
    }
    throw error;
  }
}
