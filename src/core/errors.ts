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

  if (error instanceof Error) {
    return `Unexpected error: ${error.message}\n`;
  }

  return 'Unexpected error: an unknown failure occurred.\n';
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
        message:
          error instanceof Error
            ? error.message
            : 'an unknown failure occurred',
        next_step: null
      };

  return `${JSON.stringify({ error: body }, null, 2)}\n`;
}
