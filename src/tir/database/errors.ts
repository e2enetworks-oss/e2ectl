// The database errors the CLI raises, and the functions that turn an API
// failure into a CliError with a code and a next step.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand, isOutcomeUnknown, tirApiText } from '../api.js';

export function notRunningError(id: number, status: string): CliError {
  // A race after the pre-read answers 412 without naming the state; the
  // call sites that read a state pass it through.
  const known = status !== 'not running';
  return new CliError(
    known
      ? `Database ${id} must be running for this; it is ${status}.`
      : `Database ${id} must be running for this.`,
    {
      code: 'TIR_NOT_RUNNING',
      exitCode: EXIT_CODES.general,
      suggestion:
        status === 'stopped'
          ? `Start it with \`${formatTirCommand(`database start ${id} --wait`)}\`.`
          : `Check it with \`${formatTirCommand(`database get ${id}`)}\`; if it is stopped, start it with \`${formatTirCommand(`database start ${id} --wait`)}\`.`
    }
  );
}

export function wrongStateError(
  id: number,
  action: string,
  status: string
): CliError {
  return new CliError(
    `Database ${id} must be in the right state to ${action} (it is ${status}).`,
    {
      code: 'TIR_DATABASE_WRONG_STATE',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` and wait for it to settle.`
    }
  );
}

export function snapshotNotFoundError(
  id: number,
  snapshotId: number
): CliError {
  return new CliError(`Snapshot ${snapshotId} was not found.`, {
    code: 'TIR_DATABASE_SNAPSHOT_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirCommand(`database snapshot list ${id}`)}\`.`
  });
}

export function explainParameterGroupError(
  error: unknown,
  id: number
): unknown {
  if (error instanceof AppError && error.httpStatus === 404) {
    return new CliError(`Parameter group ${id} was not found.`, {
      cause: error,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion:
        `Run \`${formatTirCommand('parameter-group list')}\`. ` +
        'Groups are visible only to the user who created them.'
    });
  }
  return error;
}

export function explainAlertError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  if (error.httpStatus === 404) {
    return new CliError(`The alert was not found on database ${id}.`, {
      cause: error,
      code: 'TIR_DATABASE_ALERT_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database alert list ${id}`)}\`.`
    });
  }
  if (text.includes('already attached')) {
    return new CliError('That alert is already attached to this database.', {
      cause: error,
      code: 'TIR_DATABASE_ALERT_ALREADY_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database alert list ${id}`)}\`.`
    });
  }
  if (
    text.includes('invalid for this database') ||
    text.includes('alert is invalid')
  ) {
    return new CliError(
      'That alert is not a database alert for this project.',
      {
        cause: error,
        code: 'TIR_DATABASE_ALERT_INVALID',
        exitCode: EXIT_CODES.general,
        suggestion: `Create it with \`tir alert\` using --resource-type database, then attach it.`
      }
    );
  }
  if (text.includes('once the database is running')) {
    return new CliError(
      'Alerts can be attached once the database is running.',
      {
        cause: error,
        code: 'TIR_NOT_RUNNING',
        exitCode: EXIT_CODES.general,
        suggestion: `Start the database and wait for it to run.`
      }
    );
  }
  return new CliError(error.message, {
    apiErrors: error.apiErrors,
    cause: error,
    code: 'TIR_DATABASE_ALERT_FAILED',
    exitCode: EXIT_CODES.general,
    suggestion: 'Retry; if it persists, contact support.'
  });
}

export function explainExtensionError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  if (text.includes('already installed')) {
    return new CliError(
      'Those extensions are already installed on this database.',
      {
        cause: error,
        code: 'TIR_DATABASE_EXTENSION_ALREADY_INSTALLED',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` to see the installed set.`
      }
    );
  }
  if (text.includes('not available for')) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_EXTENSION_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('database extension list')}\`.`
    });
  }
  return error;
}

export function explainSnapshotError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  if (error.httpStatus === 404) {
    return new CliError('The snapshot was not found.', {
      cause: error,
      code: 'TIR_DATABASE_SNAPSHOT_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database snapshot list ${id}`)}\`.`
    });
  }
  if (text.includes('database with the same name')) {
    return new CliError('A database with that name already exists.', {
      cause: error,
      code: 'TIR_DATABASE_NAME_TAKEN',
      exitCode: EXIT_CODES.general,
      suggestion: 'Pick another --name.'
    });
  }
  if (text.includes('already exists')) {
    return new CliError('A snapshot with that name already exists.', {
      cause: error,
      code: 'TIR_DATABASE_SNAPSHOT_NAME_TAKEN',
      exitCode: EXIT_CODES.general,
      suggestion: 'Pick another --name.'
    });
  }
  if (
    text.includes('name must contain') ||
    text.includes('lowercase letters')
  ) {
    return new CliError('The snapshot name is not valid.', {
      cause: error,
      code: 'TIR_DATABASE_SNAPSHOT_NAME_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: 'Use lowercase letters, digits and hyphens.'
    });
  }
  if (error.httpStatus === 412 && text.includes('snapshot creation failed')) {
    return new CliError('The snapshot could not be created.', {
      cause: error,
      code: 'TIR_DATABASE_SNAPSHOT_FAILED',
      exitCode: EXIT_CODES.general,
      suggestion: `Retry, or run \`${formatTirCommand(`database activity list ${id}`)}\`.`
    });
  }
  return error;
}

export function explainScheduleError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || error.code === 'TIR_WRITE_UNCERTAIN') {
    return error;
  }
  if (error.httpStatus === 400) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_SCHEDULE_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: 'Fix the flag value and retry.'
    });
  }
  if (error.httpStatus === 412) {
    return new CliError(
      'Could not update the snapshot schedule right now; nothing was changed.',
      {
        cause: error,
        code: 'TIR_DATABASE_SCHEDULE_APPLY_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: 'Retry; nothing changed.'
      }
    );
  }
  void id;
  return error;
}

export function explainUserError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  if (text.includes('protected system role')) {
    return new CliError('That login is a protected system role.', {
      cause: error,
      code: 'TIR_DATABASE_USER_PROTECTED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database user list ${id}`)}\` and choose a customer login.`
    });
  }
  if (text.includes('password')) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_PASSWORD_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion:
        'Use a password of 12-64 characters with upper, lower, digit and symbol.'
    });
  }
  return error;
}

export function explainCreateError(error: unknown): unknown {
  // After a timeout or a server error the database may exist and be billed, so
  // its text must never turn it into "nothing was kept".
  if (!(error instanceof AppError) || error.code === 'TIR_WRITE_UNCERTAIN') {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  const fieldCodes: [RegExp, string, string][] = [
    [
      /same name already exists|already exists in the project/u,
      'TIR_DATABASE_NAME_TAKEN',
      'Pick another --name.'
    ],
    [
      /name should contain|database name/u,
      'TIR_DATABASE_NAME_INVALID',
      'Fix the name to 3-50 lowercase letters, digits and hyphens.'
    ],
    [
      /not an available version|versions\//u,
      'TIR_DATABASE_VERSION_NOT_AVAILABLE',
      `Run \`${formatTirCommand('database engine list')}\` and pass a listed --db-version.`
    ],
    [
      /sku_item_price/u,
      'TIR_DATABASE_PLAN_INVALID',
      `Run \`${formatTirCommand('database plan list')}\` and pass an hourly --plan-id.`
    ],
    [/disk size/u, 'TIR_DATABASE_DISK_NOT_ALLOWED', 'Use 30-2000 GB.'],
    [
      /vpc/u,
      'TIR_DATABASE_VPC_INVALID',
      `Run \`${formatTirCommand('vpc list')}\` and pass an Active VPC from this project.`
    ],
    [
      /parameter group/u,
      'TIR_DATABASE_PARAMETER_GROUP_INVALID',
      `Run \`${formatTirCommand('parameter-group list')}\` and pick a group for this engine and version.`
    ],
    [
      /allowlist|ipv4|cidr/u,
      'TIR_DATABASE_ALLOWLIST_INVALID',
      'Fix the --cidr values.'
    ],
    [
      /extension/u,
      'TIR_DATABASE_EXTENSION_INVALID',
      `Run \`${formatTirCommand('database extension list')}\`.`
    ],
    [
      /password/u,
      'TIR_DATABASE_PASSWORD_INVALID',
      'Use a password of 12-64 characters with upper, lower, digit and symbol.'
    ],
    [
      /username/u,
      'TIR_DATABASE_USERNAME_INVALID',
      'Use a lowercase username with letters, digits and underscores.'
    ]
  ];
  for (const [pattern, code, suggestion] of fieldCodes) {
    if (pattern.test(text)) {
      return new CliError(error.message, {
        apiErrors: error.apiErrors,
        cause: error,
        code,
        exitCode: EXIT_CODES.general,
        suggestion
      });
    }
  }
  if (text.includes('inventory temporarily unavailable')) {
    return new CliError('The plan is temporarily out of capacity.', {
      cause: error,
      code: 'TIR_NO_CAPACITY',
      exitCode: EXIT_CODES.general,
      suggestion: 'Try another plan or location later.'
    });
  }
  if (text.includes('insufficient credit')) {
    return new CliError(error.message, {
      cause: error,
      code: 'TIR_INSUFFICIENT_CREDIT',
      exitCode: EXIT_CODES.general,
      suggestion: 'Add credit in the console.'
    });
  }
  // Besides the sentence, the API sends an upper-case code such as
  // "CONFIG_SAVE_FAILED: ..." for a step of the create that failed.
  if (
    text.includes('creation failed') ||
    /\b[a-z]+(?:_[a-z]+)*_(?:create|save)_failed\b/u.test(text)
  ) {
    return new CliError(
      'The database could not be created; nothing was kept.',
      {
        cause: error,
        code: 'TIR_DATABASE_CREATE_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: 'Retry the create.'
      }
    );
  }
  return error;
}

// eslint-disable-next-line complexity
export function explainDatabaseError(
  error: unknown,
  id: number,
  kind:
    | 'activity'
    | 'allowlist'
    | 'connect'
    | 'delete'
    | 'metric'
    | 'node'
    | 'parameter-group'
    | 'read'
    | 'relaunch'
    | 'replica'
    | 'resize'
    | 'restart'
    | 'start'
    | 'stop'
    | 'vpc'
): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`.toLowerCase();
  // A VPC write answers 404 for a VPC or subnet it cannot find; the database
  // itself was already read.
  const vpcOrSubnetMissing =
    text.includes('vpc not found') || text.includes('subnet not found');
  if (error.httpStatus === 404 && !(kind === 'vpc' && vpcOrSubnetMissing)) {
    return new CliError(
      `Database ${id} was not found in this project and location.`,
      {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand('database list')}\`; check --project-id and --location.`
      }
    );
  }
  if (text.includes('not in running state')) {
    return notRunningError(id, 'not running');
  }
  if (text.includes('must be in') && text.includes('state to')) {
    return wrongStateError(id, kind, 'not running');
  }
  if (text.includes('already being deleted')) {
    return new CliError(`Database ${id} is already being deleted.`, {
      cause: error,
      code: 'TIR_DATABASE_DELETE_IN_PROGRESS',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\`; wait for it to disappear.`
    });
  }
  if (text.includes('deletion protection')) {
    return new CliError('Deletion protection is enabled for this database.', {
      cause: error,
      code: 'TIR_DATABASE_DELETION_PROTECTED',
      exitCode: EXIT_CODES.general,
      suggestion:
        'Deletion protection is not a console setting; contact support.'
    });
  }
  if (text.includes('deletion failed')) {
    return new CliError(`Database ${id} could not be deleted.`, {
      cause: error,
      code: 'TIR_DATABASE_DELETE_FAILED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` and retry the delete.`
    });
  }
  if (
    text.includes('replicas replicate over') ||
    text.includes('attach a vpc first')
  ) {
    return new CliError(
      'This database needs a VPC before it can have replicas.',
      {
        cause: error,
        code: 'TIR_DATABASE_VPC_REQUIRED',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database vpc attach ${id} --vpc-id <vpcId> --wait`)}\`, then retry.`
      }
    );
  }
  if (
    text.includes('cannot remove the last replica') ||
    text.includes('is not a read replica')
  ) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_REPLICA_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database node list ${id}`)}\` and pass a replica name.`
    });
  }
  if (text.includes("can't be reduced")) {
    return new CliError('Disk size and replicas can only grow.', {
      cause: error,
      code: 'TIR_DATABASE_DISK_NOT_ALLOWED',
      exitCode: EXIT_CODES.general,
      suggestion: 'Choose a larger --disk.'
    });
  }
  if (text.includes('already attached')) {
    return new CliError('That parameter group is already attached.', {
      cause: error,
      code: 'TIR_DATABASE_PARAMETER_GROUP_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\`.`
    });
  }
  if (
    vpcOrSubnetMissing ||
    text.includes('vpc must be active') ||
    text.includes('no vpc attached')
  ) {
    return new CliError(error.message, {
      apiErrors: error.apiErrors,
      cause: error,
      code: 'TIR_DATABASE_VPC_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion: text.includes('subnet not found')
        ? `Pass a --subnet-id from that VPC, or leave it out to use the VPC's default subnet.`
        : `Run \`tir vpc list\` and pass an Active VPC from this project.`
    });
  }
  if (text.includes('retry is only available')) {
    return new CliError('Relaunch is only available after a failed launch.', {
      cause: error,
      code: 'TIR_DATABASE_NOT_FAILED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\`.`
    });
  }
  if (text.includes('already installed')) {
    return explainExtensionError(error, id);
  }
  return error;
}
