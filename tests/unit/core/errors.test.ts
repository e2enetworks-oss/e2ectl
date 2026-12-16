import {
  AppError,
  CliError,
  EXIT_CODES,
  UNEXPECTED_ERROR_NEXT_STEP,
  formatError,
  formatErrorJson
} from '../../../src/core/errors.js';

describe('formatError', () => {
  it('renders actionable shared errors', () => {
    const message = formatError(
      new AppError('Unable to resolve credentials.', {
        code: 'AUTH',
        details: ['Missing api_key', 'Missing auth_token'],
        exitCode: EXIT_CODES.auth,
        suggestion: 'Set E2E_API_KEY and E2E_AUTH_TOKEN.'
      })
    );

    expect(message).toContain('Error: Unable to resolve credentials.');
    expect(message).toContain('Details:');
    expect(message).toContain('Next step: Set E2E_API_KEY and E2E_AUTH_TOKEN.');
  });

  it('preserves CliError formatting compatibility', () => {
    const message = formatError(
      new CliError('Unable to resolve credentials.', {
        code: 'AUTH',
        details: ['Missing api_key', 'Missing auth_token'],
        exitCode: EXIT_CODES.auth,
        suggestion: 'Set E2E_API_KEY and E2E_AUTH_TOKEN.'
      })
    );

    expect(message).toContain('Error: Unable to resolve credentials.');
    expect(message).toContain('Details:');
    expect(message).toContain('Next step: Set E2E_API_KEY and E2E_AUTH_TOKEN.');
  });

  it('formats AppError without details or suggestion', () => {
    const message = formatError(
      new AppError('Something went wrong.', {
        code: 'GENERAL'
      })
    );

    expect(message).toBe('Error: Something went wrong.\n');
  });

  it('lists the ids a multi-id command already changed', () => {
    const failure = {
      code: 'API_REQUEST_FAILED',
      details: ['HTTP status: 412']
    };

    expect(
      formatError(new AppError('Failed.', { ...failure, doneIds: [7, 9] }))
    ).toContain('- HTTP status: 412\n- Done: 7, 9\n');
    expect(formatError(new AppError('Failed.', failure))).not.toContain(
      'Done:'
    );
    expect(
      formatError(new AppError('Failed.', { ...failure, doneIds: [] }))
    ).not.toContain('Done:');
  });

  it('formats a plain Error as an unexpected error', () => {
    const message = formatError(new Error('connection refused'));

    expect(message).toBe(
      `Unexpected error: connection refused\n\nNext step: ${UNEXPECTED_ERROR_NEXT_STEP}\n`
    );
  });

  it('formats an unknown non-Error value as a generic unexpected error', () => {
    const message = formatError('not an error object');

    expect(message).toBe(
      `Unexpected error: an unknown failure occurred\n\nNext step: ${UNEXPECTED_ERROR_NEXT_STEP}\n`
    );
  });
});

describe('formatErrorJson', () => {
  it('gives agents the code, message, details, next step and exit code', () => {
    const error = new CliError('Volume 5 is not attached to a node.', {
      code: 'VOLUME_NOT_ATTACHED',
      details: ['Volume: 5'],
      exitCode: EXIT_CODES.usage,
      suggestion: 'Attach it first.'
    });

    expect(JSON.parse(formatErrorJson(error))).toEqual({
      error: {
        code: 'VOLUME_NOT_ATTACHED',
        details: ['Volume: 5'],
        exit_code: 2,
        message: 'Volume 5 is not attached to a node.',
        next_step: 'Attach it first.'
      }
    });
  });

  it('adds done_ids for a multi-id command that failed part way', () => {
    const error = new CliError('Detaching SFS 9 failed.', {
      code: 'API_REQUEST_FAILED',
      doneIds: [7, 8]
    });

    // A top-level key beside details, never inside it.
    expect(JSON.parse(formatErrorJson(error))).toMatchObject({
      error: { details: [], done_ids: [7, 8] }
    });
  });

  it('keeps an empty done_ids list in JSON', () => {
    const error = new CliError('Detaching SFS 7 failed.', {
      code: 'API_REQUEST_FAILED',
      doneIds: []
    });

    expect(JSON.parse(formatErrorJson(error))).toMatchObject({
      error: { done_ids: [] }
    });
  });

  it('leaves done_ids out when the command made no partial change', () => {
    const error = new CliError('Bad id.', { code: 'USAGE' });

    expect(formatErrorJson(error)).not.toContain('done_ids');
  });

  it('wraps an unexpected error the same way', () => {
    expect(JSON.parse(formatErrorJson(new Error('boom')))).toEqual({
      error: {
        code: 'UNEXPECTED_ERROR',
        details: [],
        exit_code: 1,
        message: 'boom',
        next_step: expect.stringContaining('before running it again')
      }
    });
  });
});
