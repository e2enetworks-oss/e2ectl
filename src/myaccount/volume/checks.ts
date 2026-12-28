// Checks volume commands run before they change anything.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatMyAccountCommand } from '../api.js';
import type { VolumeDetails, VolumePlanItem } from './types.js';

export function assertCanDelete(
  isInteractive: boolean,
  resourceName: string
): void {
  if (isInteractive) {
    return;
  }

  throw new CliError(
    `Deleting a ${resourceName} requires confirmation in an interactive terminal.`,
    {
      code: 'CONFIRMATION_REQUIRED',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Re-run the command with --force to skip the prompt.'
    }
  );
}

// E2E only grows volumes.
export function assertCanGrowTo(
  sizeGb: number,
  currentSizeGb: number | null,
  volumeId: number
): void {
  if (currentSizeGb === null || sizeGb > currentSizeGb) {
    return;
  }

  throw new CliError(
    `Volume ${volumeId} is already ${currentSizeGb} GB; it can only grow.`,
    {
      code: 'VOLUME_SIZE_NOT_LARGER',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass a size above ${currentSizeGb} GB from ${formatMyAccountCommand('volume plan list')}.`
    }
  );
}

export function assertListedSize(
  sizeGb: number,
  plans: VolumePlanItem[]
): void {
  if (plans.some((plan) => plan.size_gb === sizeGb)) {
    return;
  }

  throw new CliError(`${sizeGb} GB is not a volume size E2E offers.`, {
    code: 'INVALID_VOLUME_SIZE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Pick a size from ${formatMyAccountCommand('volume plan list')}.`
  });
}

// E2E snapshots and resizes a volume through the node it is attached to.
export function requireAttachedVmId(
  volume: VolumeDetails,
  volumeId: number
): number {
  // E2E can send vm_id as null for a detached volume.
  const vmId = volume.vm_detail?.vm_id;
  if (typeof vmId === 'number') {
    return vmId;
  }

  throw new CliError(`Volume ${volumeId} is not attached to a node.`, {
    code: 'VOLUME_NOT_ATTACHED',
    exitCode: EXIT_CODES.usage,
    suggestion: `Attach it first with ${formatMyAccountCommand(`node volume attach <node-id> --volume-id ${volumeId}`)}.`
  });
}

export function assertVolumeId(volumeId: string): number {
  if (!/^\d+$/.test(volumeId)) {
    throw new CliError('Volume ID must be numeric.', {
      code: 'INVALID_VOLUME_ID',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass the numeric volume id as the first argument.'
    });
  }

  return Number(volumeId);
}
