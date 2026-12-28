// Vector database failures in the CLI's words: the state checks, the errors
// they raise, and the rewriting of API failures into public codes and next
// steps.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError, EXIT_CODES, type ExitCode } from '../../core/errors.js';
import {
  formatTirCommand,
  isOutcomeUnknown,
  rebuildError,
  tirApiText
} from '../api.js';
import type {
  TirVectorDbDetailItem,
  TirVectorDbSnapshotItem
} from './types.js';

export type VectorDbOperation =
  | 'create'
  | 'credential-get'
  | 'delete'
  | 'get'
  | 'list'
  | 'metric-get'
  | 'metric-list'
  | 'plan-list'
  | 'resize'
  | 'scale'
  | 'snapshot-create'
  | 'snapshot-delete'
  | 'snapshot-list'
  | 'snapshot-restore'
  | 'start'
  | 'stop';

export interface ErrorContext {
  credentials?: ResolvedTirCredentials;
  id?: number;
  name?: string;
  operation: VectorDbOperation;
  snapshotId?: number;
}

export function assertNotRestoreFailed(
  item: TirVectorDbDetailItem,
  id: number
): void {
  if (item.status === 'restore_failed') {
    throw restoreFailedError(id);
  }
}

export function assertRunning(item: TirVectorDbDetailItem, id: number): void {
  assertNotRestoreFailed(item, id);
  if (item.status !== 'running') {
    throw notRunningError(id, item.status);
  }
}

export function restoreFailedError(id: number): AppError {
  return new AppError(
    `Vector database ${id} is in Restore Failed and keeps billing its nodes.`,
    {
      code: 'TIR_VECTOR_DB_RESTORE_FAILED',
      details: [`Vector database ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Contact E2E support, or delete it with \`${formatTirCommand(`vector-db delete ${id}`)}\`.`
    }
  );
}

export function notRunningError(id: number, status: string): AppError {
  return new AppError(
    `Vector database ${id} is ${status}; this needs it running.`,
    {
      code: 'TIR_NOT_RUNNING',
      details: [`Vector database ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`vector-db get ${id}`)}\`, and start it if it is stopped.`
    }
  );
}

export function notStoppedError(id: number, status: string): AppError {
  return new AppError(
    `Vector database ${id} is ${status}; it can be started only when stopped.`,
    {
      code: 'TIR_VECTOR_DB_NOT_STOPPED',
      details: [`Vector database ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`vector-db get ${id}`)}\`.`
    }
  );
}

export function snapshotNotReadyError(
  snapshotId: number,
  status: string
): AppError {
  return new AppError(
    `Snapshot ${snapshotId} is ${status}; only a created snapshot can be restored.`,
    {
      code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY',
      details: [`Snapshot ID: ${snapshotId}`],
      exitCode: EXIT_CODES.general,
      suggestion: 'Wait for it to finish, then try again.'
    }
  );
}

export function snapshotNotReadyToDeleteError(
  snapshotId: number,
  snapshot: TirVectorDbSnapshotItem
): AppError {
  const state = snapshot.restoring ? 'restoring' : snapshot.status;
  return new AppError(
    `Snapshot ${snapshotId} cannot be deleted while it is ${state} or restoring; if it is listed, the delete did not go through.`,
    {
      code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY',
      details: [`Snapshot ID: ${snapshotId}`],
      exitCode: EXIT_CODES.general,
      suggestion: 'Wait for it to finish, then try again.'
    }
  );
}

export function snapshotNotFoundError(
  id: number,
  snapshotId: number
): AppError {
  return new AppError(
    `Snapshot ${snapshotId} was not found on vector database ${id}.`,
    {
      code: 'TIR_NOT_FOUND',
      details: [`Snapshot ID: ${snapshotId}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`vector-db snapshot list ${id}`)}\` to see the snapshots.`
    }
  );
}

function vectorDbNotFoundError(
  id: number,
  credentials: ResolvedTirCredentials | undefined
): AppError {
  const project = credentials?.project_id ?? 'this project';
  const location = credentials?.location ?? 'this location';
  return new AppError(
    `Vector database ${id} was not found in project ${project} (${location}).`,
    {
      code: 'TIR_NOT_FOUND',
      details: [`Vector database ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('vector-db list')}\` to see the databases in this project and location.`
    }
  );
}

interface RewriteRule {
  make: (error: AppError, context: ErrorContext) => AppError;
  pattern: RegExp;
}

function rebuild(
  error: AppError,
  changes: {
    code?: string;
    doneIds?: number[];
    exitCode?: ExitCode;
    message?: string;
    suggestion?: string;
  }
): AppError {
  return rebuildError(error, {
    code: changes.code ?? error.code,
    ...(changes.doneIds === undefined ? {} : { doneIds: changes.doneIds }),
    ...(changes.exitCode === undefined ? {} : { exitCode: changes.exitCode }),
    ...(changes.message === undefined ? {} : { message: changes.message }),
    suggestion: changes.suggestion
  });
}

const DETERMINISTIC_ERRORS: readonly RewriteRule[] = [
  {
    // On this refusal E2E has not saved or billed the new size.
    make: (error) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_RESIZE_FAILED',
        message:
          'E2E could not change the disk size. The database keeps its old size and price.',
        suggestion:
          'If you just added nodes, wait a few minutes and try again. Contact E2E support if it keeps failing.'
      }),
    pattern: /Qdrant Disk Size updation failed/i
  },
  {
    // On this refusal E2E has not saved or billed the new node count.
    make: (error) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_SCALE_FAILED',
        message:
          'E2E could not add the nodes. The node count and price stay the same.',
        suggestion:
          'Wait a few minutes and try again. Contact E2E support if it keeps failing.'
      }),
    pattern: /VectorDB updation failed/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_NAME_TAKEN',
        message: `A vector database named ${context.name ?? ''} already exists in this project.`,
        suggestion: 'Choose another --name.'
      }),
    pattern: /same name already exists/i
  },
  {
    make: (error) =>
      rebuild(error, {
        code: 'TIR_INSUFFICIENT_CREDIT',
        suggestion: 'Add credit in the console, then run the command again.'
      }),
    pattern: /Insufficient Credits/i
  },
  {
    make: (error) =>
      rebuild(error, {
        code: 'TIR_NO_CAPACITY',
        suggestion: `Try again later, or pick a plan with available: true in \`${formatTirCommand('vector-db plan list')}\`.`
      }),
    pattern: /Inventory temporarily unavailable/i
  },
  {
    make: (error) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_NO_COLLECTIONS',
        message: 'This database has no collections to snapshot.',
        suggestion:
          'Create one with the Qdrant client first, then take the snapshot.'
      }),
    pattern: /No Collection is present in cluster/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_SNAPSHOT_IN_PROGRESS',
        message: 'A snapshot is being created.',
        suggestion:
          context.id === undefined
            ? 'Wait for it, then try again.'
            : `Wait for it, or check \`${formatTirCommand(`vector-db snapshot list ${context.id}`)}\`.`
      }),
    pattern: /Snapshot creation in progress/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY',
        message:
          context.snapshotId === undefined
            ? 'The snapshot is not ready.'
            : `Snapshot ${context.snapshotId} is not ready; only a created snapshot can be used.`,
        suggestion: 'Wait for it to finish, then try again.'
      }),
    pattern:
      /Snapshot Not Created|Snapshot Deletion Failed|Snapshot cannot be restored/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_NOT_RUNNING',
        message:
          context.id === undefined
            ? 'The vector database is not running; this needs it running.'
            : `Vector database ${context.id} is not running; this needs it running.`,
        suggestion:
          context.id === undefined
            ? 'Start it first.'
            : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`, and start it if it is stopped.`
      }),
    pattern: /NOT in RUNNING state/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_NOT_STOPPED',
        message:
          context.id === undefined
            ? 'The vector database is not stopped; it can be started only when stopped.'
            : `Vector database ${context.id} is not stopped; it can be started only when stopped.`,
        suggestion:
          context.id === undefined
            ? 'Stop it first.'
            : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`.`
      }),
    pattern: /NOT in STOPPED state/i
  },
  {
    make: (error) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_DISK_PRICING',
        message: 'Disk pricing is not available right now.',
        suggestion: 'Contact E2E support.'
      }),
    pattern: /Storage SkuItemPrice not found/i
  }
];

export function rewriteVectorDbError(
  error: unknown,
  context: ErrorContext
): unknown {
  const rewritten = rewriteVectorDbMessage(error, context);
  return rewritten instanceof AppError ? scrubDetails(rewritten) : rewritten;
}

const INTERNAL_DETAIL_NAMES: [RegExp, string][] = [
  [/Qdrant Disk Size updation failed/gi, 'The disk change failed'],
  [/VectorDB/gi, 'vector database']
];

// Every branch keeps the API text in details, so clean them last.
function scrubDetails(error: AppError): AppError {
  const details = error.details.map((line) =>
    INTERNAL_DETAIL_NAMES.reduce(
      (text, [pattern, name]) => text.replace(pattern, name),
      line
    )
  );
  if (details.every((line, index) => line === error.details[index])) {
    return error;
  }
  return rebuildError(error, {
    code: error.code,
    details,
    suggestion: error.suggestion
  });
}

function rewriteVectorDbMessage(
  error: unknown,
  context: ErrorContext
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return rewriteNotFound(error, context);
  }

  const text = tirApiText(error);
  for (const rule of DETERMINISTIC_ERRORS) {
    if (
      !isOutcomeUnknown(error) &&
      (rule.pattern.test(text) || rule.pattern.test(error.message))
    ) {
      return rule.make(error, context);
    }
  }

  if (error.code === 'TIR_WRITE_UNCERTAIN') {
    const rewritten = rewriteUncertainWrite(error, context);
    return rewritten === error ? rewriteInternalNames(error) : rewritten;
  }
  if (error.code === 'API_REQUEST_FAILED') {
    const rewritten = rewriteUpstreamRead(error, text, context);
    return rewritten === error ? rewriteInternalNames(error) : rewritten;
  }
  return rewriteInternalNames(error);
}

// Unknown API texts can be unclear. Replace the whole message, and clean the
// details.
function rewriteInternalNames(error: AppError): AppError {
  const token = /VectorDB|Qdrant Disk Size updation/i;
  const text = `${error.message}\n${tirApiText(error)}\n${error.details.join('\n')}`;
  if (!token.test(text)) {
    return error;
  }
  return rebuildError(error, {
    code: error.code,
    message: 'The vector database request failed.',
    suggestion: error.suggestion
  });
}

function rewriteNotFound(error: AppError, context: ErrorContext): AppError {
  if (
    context.snapshotId !== undefined &&
    /snapshot/i.test(`${error.message}\n${tirApiText(error)}`)
  ) {
    return context.id === undefined
      ? error
      : snapshotNotFoundError(context.id, context.snapshotId);
  }
  if (context.id === undefined) {
    return error;
  }
  return vectorDbNotFoundError(context.id, context.credentials);
}

const UNCERTAIN_WRITE: Readonly<
  Partial<
    Record<
      VectorDbOperation,
      (
        context: ErrorContext,
        text: string
      ) => { message: string; suggestion: string }
    >
  >
> = {
  create: (_context, text) => ({
    message: /couldn't complete your request right now/i.test(text)
      ? 'The vector database may have been created.'
      : 'The vector database may or may not have been created.',
    suggestion: `Check \`${formatTirCommand('vector-db list')}\` before running create again.`
  }),
  delete: () => ({
    message: 'The delete may have gone through.',
    suggestion: `Check \`${formatTirCommand('vector-db list')}\`; if the database is still listed, retry, and contact support if it repeats.`
  }),
  resize: (context) => ({
    message: 'The disk change may have gone through.',
    suggestion:
      context.id === undefined
        ? 'Check the database before running it again.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`; if you just added nodes, wait a few minutes and try again.`
  }),
  scale: (context) => ({
    message: 'The node change may have gone through.',
    suggestion:
      context.id === undefined
        ? 'Check the database before running it again.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\` before retrying.`
  }),
  'snapshot-create': (context) => ({
    message: 'The snapshot may have been started.',
    suggestion:
      context.id === undefined
        ? 'Check the snapshot list before retrying.'
        : `Check \`${formatTirCommand(`vector-db snapshot list ${context.id}`)}\` before retrying.`
  }),
  'snapshot-restore': (context) => ({
    message:
      'The restore may have started and failed. If the database is in Restore Failed, contact support or delete it.',
    suggestion:
      context.id === undefined
        ? 'Check the database before retrying.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`.`
  }),
  start: (context) => ({
    message: 'The database may have started.',
    suggestion:
      context.id === undefined
        ? 'Check the database before retrying.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`.`
  }),
  stop: (context) => ({
    message: 'The database may have stopped.',
    suggestion:
      context.id === undefined
        ? 'Check the database before retrying.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`.`
  })
};

function rewriteUncertainWrite(
  error: AppError,
  context: ErrorContext
): AppError {
  const build = UNCERTAIN_WRITE[context.operation];
  if (build === undefined) {
    return error;
  }
  const { message, suggestion } = build(context, tirApiText(error));
  return rebuild(error, { message, suggestion });
}

function rewriteUpstreamRead(
  error: AppError,
  text: string,
  context: ErrorContext
): AppError {
  if (/server connection error/i.test(text)) {
    return rebuild(error, {
      message: 'Metrics are not available right now. Try again.',
      suggestion: 'Try again.'
    });
  }
  if (/couldn't complete your request right now/i.test(text)) {
    return rebuild(error, {
      message: 'The API keys could not be read right now. Try again.',
      suggestion: 'Try again.'
    });
  }
  if (/Error while fetching VectorDB details/i.test(text)) {
    return rebuild(error, {
      message:
        context.operation === 'list'
          ? 'Could not read vector databases from the platform right now. Try again.'
          : context.id === undefined
            ? 'Could not read the vector database from the platform right now. Try again.'
            : `Could not read vector database ${context.id} from the platform right now. It may be in error; check \`${formatTirCommand('vector-db list')}\`. Try again.`,
      suggestion: 'Try again.'
    });
  }
  return error;
}
