export const EXIT_CODES = {
  success: 0,
  general: 1,
  usage: 2,
  auth: 3,
  config: 4,
  network: 5
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

export interface AppErrorOptions {
  // The raw `errors` value of a failed API reply, so services can read it
  // without parsing the message or details.
  apiErrors?: unknown;
  cause?: unknown;
  code: string;
  details?: string[];
  // Ids a multi-id command already changed before it failed; --json prints
  // them as done_ids.
  doneIds?: number[];
  exitCode?: ExitCode;
  // The HTTP status of a failed API call, so callers can tell replies apart
  // without reading the message.
  httpStatus?: number;
  suggestion?: string;
}

export class AppError extends Error {
  override readonly name: string = 'AppError';
  override readonly cause: unknown;
  readonly apiErrors: unknown;
  readonly code: string;
  readonly details: string[];
  readonly doneIds: number[] | undefined;
  readonly exitCode: ExitCode;
  readonly httpStatus: number | undefined;
  readonly suggestion: string | undefined;

  constructor(message: string, options: AppErrorOptions) {
    super(message);
    this.apiErrors = options.apiErrors;
    this.code = options.code;
    this.doneIds = options.doneIds;
    this.exitCode = options.exitCode ?? EXIT_CODES.general;
    this.httpStatus = options.httpStatus;
    this.details = options.details ?? [];
    this.suggestion = options.suggestion;
    this.cause = options.cause;
  }
}

export type CliErrorOptions = AppErrorOptions;

export class CliError extends AppError {
  override readonly name: string = 'CliError';
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function isCliError(error: unknown): error is AppError {
  return isAppError(error);
}

// For a failure nobody planned for: it can come after a write that went
// through, so it warns before a second run.
export const UNEXPECTED_ERROR_NEXT_STEP =
  'This is a fault in e2ectl or an API reply it could not read. If the command creates, changes or deletes something, check with the matching get or list command before running it again. Report it at https://github.com/e2enetworks-oss/e2ectl/issues with the command and the output of `e2ectl --version`.';

export function formatError(error: unknown): string {
  if (isAppError(error)) {
    const lines = [`Error: ${error.message}`];
    const details = [
      ...error.details,
      ...(error.doneIds === undefined || error.doneIds.length === 0
        ? []
        : [`Done: ${error.doneIds.join(', ')}`])
    ];

    if (details.length > 0) {
      lines.push('');
      lines.push('Details:');
      lines.push(...details.map((detail) => `- ${detail}`));
    }

    if (error.suggestion !== undefined) {
      lines.push('');
      lines.push(`Next step: ${error.suggestion}`);
    }

    return `${lines.join('\n')}\n`;
  }

  return `Unexpected error: ${unexpectedMessage(error)}\n\nNext step: ${UNEXPECTED_ERROR_NEXT_STEP}\n`;
}

export function unexpectedMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'an unknown failure occurred';
}

// The --json form of an error, for scripts and agents: the same facts as
// formatError, with the code and exit code an agent can branch on.
export function formatErrorJson(error: unknown): string {
  const body = isAppError(error)
    ? {
        code: error.code,
        details: error.details,
        ...(error.doneIds === undefined ? {} : { done_ids: error.doneIds }),
        exit_code: error.exitCode,
        message: error.message,
        next_step: error.suggestion ?? null
      }
    : {
        code: 'UNEXPECTED_ERROR',
        details: [],
        exit_code: EXIT_CODES.general,
        message: unexpectedMessage(error),
        next_step: UNEXPECTED_ERROR_NEXT_STEP
      };

  return `${JSON.stringify({ error: body }, null, 2)}\n`;
}
