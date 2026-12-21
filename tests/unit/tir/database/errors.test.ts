/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/require-await, @typescript-eslint/unbound-method */
import { AppError, CliError } from '../../../../src/core/errors.js';
import {
  explainAlertError,
  explainCreateError,
  explainDatabaseError,
  explainExtensionError,
  explainParameterGroupError,
  explainScheduleError,
  explainSnapshotError,
  explainUserError
} from '../../../../src/tir/database/errors.js';
import { liveExtensions } from '../../../../src/tir/database/context.js';

function failed(
  message: string,
  httpStatus = 400,
  apiErrors?: unknown
): AppError {
  return new AppError(message, {
    apiErrors,
    code: 'API',
    httpStatus
  });
}

function codeOf(value: unknown): string | undefined {
  return value instanceof AppError ? value.code : undefined;
}

describe('tir database error explanations', () => {
  it('explains parameter group errors', () => {
    expect(codeOf(explainParameterGroupError(failed('x', 404), 88))).toBe(
      'TIR_NOT_FOUND'
    );
    const other = failed('other', 500);
    expect(explainParameterGroupError(other, 88)).toBe(other);
    expect(explainParameterGroupError('not an error', 88)).toBe('not an error');
  });

  it('explains alert errors', () => {
    expect(codeOf(explainAlertError(failed('x', 404), 9101))).toBe(
      'TIR_DATABASE_ALERT_NOT_FOUND'
    );
    expect(
      codeOf(explainAlertError(failed('Alert is already attached'), 400))
    ).toBe('TIR_DATABASE_ALERT_ALREADY_ATTACHED');
    expect(
      codeOf(
        explainAlertError(failed('Alert is invalid for this database'), 400)
      )
    ).toBe('TIR_DATABASE_ALERT_INVALID');
    expect(
      codeOf(
        explainAlertError(
          failed('Alerts can be attached once the database is running.', 412),
          9101
        )
      )
    ).toBe('TIR_NOT_RUNNING');
    expect(
      codeOf(
        explainAlertError(
          failed('Failed to attach the alert to the database.', 412),
          9101
        )
      )
    ).toBe('TIR_DATABASE_ALERT_FAILED');
    expect(
      codeOf(
        explainAlertError(
          failed('Failed to detach the alert from the database.', 412),
          9101
        )
      )
    ).toBe('TIR_DATABASE_ALERT_FAILED');
    expect(codeOf(explainAlertError(failed('nope', 400), 9101))).toBe(
      'TIR_DATABASE_ALERT_FAILED'
    );
    expect(explainAlertError('plain', 9101)).toBe('plain');
  });

  it('explains extension errors', () => {
    expect(
      codeOf(explainExtensionError(failed('Already installed: pg_trgm'), 9101))
    ).toBe('TIR_DATABASE_EXTENSION_ALREADY_INSTALLED');
    expect(
      codeOf(
        explainExtensionError(
          failed("Extension 'x' is not available for postgresql."),
          9101
        )
      )
    ).toBe('TIR_DATABASE_EXTENSION_INVALID');
    const other = failed('other', 500);
    expect(explainExtensionError(other, 9101)).toBe(other);
  });

  it('explains snapshot errors', () => {
    expect(codeOf(explainSnapshotError(failed('x', 404), 9101))).toBe(
      'TIR_DATABASE_SNAPSHOT_NOT_FOUND'
    );
    expect(
      codeOf(
        explainSnapshotError(
          failed('A snapshot with this name already exists.'),
          9101
        )
      )
    ).toBe('TIR_DATABASE_SNAPSHOT_NAME_TAKEN');
    expect(
      codeOf(
        explainSnapshotError(
          failed('Name must contain only lowercase letters'),
          9101
        )
      )
    ).toBe('TIR_DATABASE_SNAPSHOT_NAME_INVALID');
    expect(
      codeOf(
        explainSnapshotError(failed('Snapshot creation failed', 412), 9101)
      )
    ).toBe('TIR_DATABASE_SNAPSHOT_FAILED');
    const other = failed('other', 500);
    expect(explainSnapshotError(other, 9101)).toBe(other);
  });

  it('explains schedule errors', () => {
    expect(codeOf(explainScheduleError(failed('bad cron', 400), 9101))).toBe(
      'TIR_DATABASE_SCHEDULE_INVALID'
    );
    expect(codeOf(explainScheduleError(failed('failed', 412), 9101))).toBe(
      'TIR_DATABASE_SCHEDULE_APPLY_FAILED'
    );
    const other = failed('other', 500);
    expect(explainScheduleError(other, 9101)).toBe(other);
  });

  it('explains user errors', () => {
    expect(
      codeOf(
        explainUserError(failed("'postgres' is a protected system role."), 9101)
      )
    ).toBe('TIR_DATABASE_USER_PROTECTED');
    expect(
      codeOf(explainUserError(failed('Password must be 12-64'), 9101))
    ).toBe('TIR_DATABASE_PASSWORD_INVALID');
    const other = failed('other', 500);
    expect(explainUserError(other, 9101)).toBe(other);
  });

  it('explains create errors', () => {
    const cases: [string, number, string][] = [
      [
        'A database with the same name already exists in the Project.',
        400,
        'TIR_DATABASE_NAME_TAKEN'
      ],
      [
        'Database name should contain lowercase letters',
        400,
        'TIR_DATABASE_NAME_INVALID'
      ],
      [
        "'postgresql 9' is not an available version. Call GET versions/",
        400,
        'TIR_DATABASE_VERSION_NOT_AVAILABLE'
      ],
      [
        'SKU_ITEM_PRICE is either invalid or not provided',
        400,
        'TIR_DATABASE_PLAN_INVALID'
      ],
      [
        'Disk size not allowed less than 20.',
        400,
        'TIR_DATABASE_DISK_NOT_ALLOWED'
      ],
      ['VPC not found in this project.', 400, 'TIR_DATABASE_VPC_INVALID'],
      [
        'Parameter group not found in this project.',
        400,
        'TIR_DATABASE_PARAMETER_GROUP_INVALID'
      ],
      [
        "'x' is not a valid IPv4 address or CIDR range.",
        400,
        'TIR_DATABASE_ALLOWLIST_INVALID'
      ],
      [
        "Extension 'x' is not available for postgresql.",
        400,
        'TIR_DATABASE_EXTENSION_INVALID'
      ],
      [
        'Password must be 12-64 characters',
        400,
        'TIR_DATABASE_PASSWORD_INVALID'
      ],
      [
        'Username must start with a lowercase letter',
        400,
        'TIR_DATABASE_USERNAME_INVALID'
      ],
      ['Inventory temporarily unavailable.', 412, 'TIR_NO_CAPACITY'],
      [
        'Insufficient Credits! Please buy more.',
        412,
        'TIR_INSUFFICIENT_CREDIT'
      ],
      ['Managed Database creation failed', 412, 'TIR_DATABASE_CREATE_FAILED'],
      ['CONFIG_SAVE_FAILED: boom', 412, 'TIR_DATABASE_CREATE_FAILED'],
      ['SERVICE_CREATE_FAILED [500]: boom', 412, 'TIR_DATABASE_CREATE_FAILED']
    ];
    for (const [message, status, code] of cases) {
      expect(codeOf(explainCreateError(failed(message, status)))).toBe(code);
    }
    const forbidden = failed('forbidden', 403);
    expect(explainCreateError(forbidden)).toBe(forbidden);
    const other = failed('other', 400);
    expect(explainCreateError(other)).toBe(other);
    expect(explainCreateError('plain')).toBe('plain');
  });

  it('never rewords a create whose outcome is unknown', () => {
    for (const text of [
      'Managed Database creation failed',
      'CONFIG_SAVE_FAILED: boom',
      'vpc attach timed out',
      'Inventory temporarily unavailable.'
    ]) {
      const uncertain = new AppError(text, {
        code: 'TIR_WRITE_UNCERTAIN',
        httpStatus: 500
      });
      expect(explainCreateError(uncertain)).toBe(uncertain);
    }
  });

  it('never turns any write with an unknown outcome into a refusal', () => {
    const uncertain = new AppError(
      'already exists, already attached, already installed, deletion failed, password',
      { code: 'TIR_WRITE_UNCERTAIN', httpStatus: 500 }
    );
    for (const explained of [
      explainAlertError(uncertain, 1),
      explainDatabaseError(uncertain, 1, 'delete'),
      explainExtensionError(uncertain, 1),
      explainScheduleError(uncertain, 1),
      explainSnapshotError(uncertain, 1),
      explainUserError(uncertain, 1)
    ]) {
      expect(explained).toBe(uncertain);
    }
  });

  it('keeps a schedule write with an unknown outcome uncertain at any status', () => {
    for (const httpStatus of [400, 412]) {
      const uncertain = new AppError('Error occurred at backend!', {
        code: 'TIR_WRITE_UNCERTAIN',
        httpStatus
      });
      expect(explainScheduleError(uncertain, 1)).toBe(uncertain);
    }
  });

  it('tells a taken database name from a taken snapshot name on restore', () => {
    const refused = (text: string): unknown =>
      explainSnapshotError(
        new AppError('Bad Request', {
          apiErrors: { name: text },
          code: 'API_REQUEST_FAILED',
          httpStatus: 400
        }),
        1
      );
    expect(
      refused('A database with the same name already exists in the Project.')
    ).toMatchObject({ code: 'TIR_DATABASE_NAME_TAKEN' });
    expect(refused('A snapshot with this name already exists.')).toMatchObject({
      code: 'TIR_DATABASE_SNAPSHOT_NAME_TAKEN'
    });
  });

  it('explains database errors', () => {
    const cases: [string, number, string][] = [
      ['Invalid request! Database Not Found', 404, 'TIR_NOT_FOUND'],
      [
        'Database NOT in RUNNING state. Please try again later.',
        412,
        'TIR_NOT_RUNNING'
      ],
      [
        'Database must be in STOPPED state to start.',
        412,
        'TIR_DATABASE_WRONG_STATE'
      ],
      [
        'Database is already being deleted.',
        400,
        'TIR_DATABASE_DELETE_IN_PROGRESS'
      ],
      [
        'Deletion protection is enabled.',
        400,
        'TIR_DATABASE_DELETION_PROTECTED'
      ],
      ['Managed Database deletion failed', 412, 'TIR_DATABASE_DELETE_FAILED'],
      [
        'Replicas replicate over the database VPC, and none is attached. Please attach a VPC first.',
        412,
        'TIR_DATABASE_VPC_REQUIRED'
      ],
      [
        'Cannot remove the last replica (primary).',
        400,
        'TIR_DATABASE_REPLICA_INVALID'
      ],
      [
        "'x' is not a read replica of this database.",
        400,
        'TIR_DATABASE_REPLICA_INVALID'
      ],
      ["Disk size can't be reduced", 400, 'TIR_DATABASE_DISK_NOT_ALLOWED'],
      [
        "Parameter group 'x' is already attached.",
        400,
        'TIR_DATABASE_PARAMETER_GROUP_ATTACHED'
      ],
      ['VPC not found in this project.', 400, 'TIR_DATABASE_VPC_INVALID'],
      [
        'VPC must be Active (current: Creating).',
        400,
        'TIR_DATABASE_VPC_INVALID'
      ],
      ['No VPC attached.', 400, 'TIR_DATABASE_VPC_INVALID'],
      [
        'Retry is only available for databases in Failed state.',
        412,
        'TIR_DATABASE_NOT_FAILED'
      ],
      [
        'Already installed: pg_trgm',
        400,
        'TIR_DATABASE_EXTENSION_ALREADY_INSTALLED'
      ]
    ];
    for (const [message, status, code] of cases) {
      expect(
        codeOf(explainDatabaseError(failed(message, status), 9101, 'read'))
      ).toBe(code);
    }
    // The 412 names no state, so the message must not say "not running" twice,
    // and the next step must both read the state and offer the start.
    const notRunning = explainDatabaseError(
      failed('Database NOT in RUNNING state. Please try again later.', 412),
      9101,
      'read'
    ) as CliError;
    expect(notRunning.message).toBe('Database 9101 must be running for this.');
    expect(notRunning.suggestion).toContain('database get 9101');
    expect(notRunning.suggestion).toContain('database start 9101 --wait');
    const other = failed('other', 500);
    expect(explainDatabaseError(other, 9101, 'read')).toBe(other);
    expect(explainDatabaseError('plain', 9101, 'read')).toBe('plain');
  });

  it('keeps a VPC write 404 about the VPC or subnet apart from a missing database', () => {
    for (const message of ['VPC not found.', 'Subnet not found in this VPC.']) {
      expect(
        codeOf(explainDatabaseError(failed(message, 404), 9101, 'vpc'))
      ).toBe('TIR_DATABASE_VPC_INVALID');
    }
    expect(
      codeOf(explainDatabaseError(failed('Not found.', 404), 9101, 'vpc'))
    ).toBe('TIR_NOT_FOUND');
    expect(
      codeOf(explainDatabaseError(failed('VPC not found.', 404), 9101, 'read'))
    ).toBe('TIR_NOT_FOUND');
  });

  it('passes a value that is not an API failure through unchanged', () => {
    const plain = new Error('socket hang up');
    for (const explain of [
      explainAlertError,
      explainExtensionError,
      explainScheduleError,
      explainSnapshotError,
      explainUserError
    ]) {
      expect(explain(plain, 9101)).toBe(plain);
    }
  });

  it('unwraps the three configuration shapes', () => {
    expect(liveExtensions({ extensions: ['a'] })).toEqual(['a']);
    expect(
      liveExtensions({ extensions: { data: { extensions: ['b'] } } })
    ).toEqual(['b']);
    expect(
      liveExtensions({ extensions: { data: { extensions: null } } })
    ).toBeUndefined();
    expect(liveExtensions({ extensions: null })).toBeUndefined();
    expect(liveExtensions({})).toBeUndefined();
  });
});
