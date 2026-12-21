// Explanations for a failed VM create or delete.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand, publicText, tirApiText } from '../api.js';
import type { TirNotebookApiItem } from '../notebook/index.js';
import { explainWriteError } from './checks.js';

// The VMs a batch create could not make, from errors.failed.
function batchFailures(
  error: unknown
): { error: unknown; name: string }[] | undefined {
  if (!(error instanceof AppError) || error.httpStatus !== 400) {
    return undefined;
  }
  const apiErrors = error.apiErrors;
  if (
    apiErrors === null ||
    typeof apiErrors !== 'object' ||
    !('failed' in apiErrors) ||
    !Array.isArray(apiErrors.failed)
  ) {
    return undefined;
  }
  return apiErrors.failed.flatMap((row) => {
    if (row === null || typeof row !== 'object') {
      return [];
    }
    const failedName = (row as { name?: unknown }).name;
    const failedError = (row as { error?: unknown }).error;
    return [{ error: failedError, name: apiText(failedName) }];
  });
}

// A failed row's error can be an object of field errors; stringify it rather
// than print "[object Object]".
function apiText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return value === undefined || value === null ? '' : JSON.stringify(value);
}

export function partialCreateError(
  created: TirNotebookApiItem[],
  failed: { error: unknown; name: string }[]
): CliError {
  return new CliError(
    created.length === 0
      ? 'No VMs were launched.'
      : `Launched ${created.length} of ${created.length + failed.length} VMs.`,
    {
      code: 'TIR_VM_PARTIAL_CREATE',
      details: failed.map(
        (row) =>
          `${row.name}: ${publicText(apiText(row.error), 'TIR could not create this VM.') ?? ''}`
      ),
      doneIds: created.map((row) => row.id),
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('vm list')}\` to see what was created.`
    }
  );
}

export function explainCreateError(error: unknown, name: string): unknown {
  const failures = batchFailures(error);
  if (failures !== undefined) {
    return partialCreateError([], failures);
  }
  if (error instanceof AppError && error.httpStatus === 400) {
    const text = `${tirApiText(error)} ${error.message}`;
    if (/same name already exists/i.test(text)) {
      return new CliError(
        `A VM or container named ${name} already exists in this project.`,
        {
          cause: error,
          code: 'TIR_VM_NAME_TAKEN',
          exitCode: EXIT_CODES.general,
          suggestion: 'Pick another --name.'
        }
      );
    }
    if (
      /block dataset.*cannot be attached while this vm is created|block_dataset_needs_new_flow/i.test(
        text
      )
    ) {
      return new CliError(
        'This location cannot attach disks while the VM is created.',
        {
          cause: error,
          code: 'TIR_VM_DATASET_AT_CREATE',
          exitCode: EXIT_CODES.general,
          suggestion:
            'Create the VM, then run `e2ectl tir vm dataset attach <vmId> --dataset-id <id>`.'
        }
      );
    }
  }
  return explainWriteError(error, undefined);
}

export function isAlreadyDeleting(error: unknown): boolean {
  return (
    error instanceof AppError &&
    error.httpStatus === 400 &&
    /already being deleted/i.test(`${tirApiText(error)} ${error.message}`)
  );
}
