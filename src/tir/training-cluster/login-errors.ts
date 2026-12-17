// Login User Management failures, in the words the commands use. The API's
// own text is replaced, never shown.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { isOutcomeUnknown, rebuildError, tirApiText } from '../api.js';
import {
  rewriteTrainingError,
  tcCommand,
  withoutApiText,
  type TrainingErrorContext
} from './errors.js';

export interface LoginRule {
  code: string;
  message: string;
  pattern: RegExp;
  suggestion(id: string): string;
}

const LISTS = (id: string): string =>
  `Check ${tcCommand(`login user list ${id}`)} and ${tcCommand(`login group list ${id}`)}.`;

// Also what a 404 with no other text means: there are no login users here.
const NOT_READY: LoginRule = {
  code: 'TIR_TRAINING_CLUSTER_LOGIN_NOT_READY',
  message:
    'Login User Management is not on for this cluster, or is still being set up.',
  pattern: /not enabled on this cluster|not configured for this project/i,
  suggestion: (id) => `Check ${tcCommand(`login get ${id}`)}.`
};

// First match wins.
const RULES: LoginRule[] = [
  {
    code: 'TIR_TRAINING_CLUSTER_LOGIN_NAME_TAKEN',
    message:
      'That login name was already used in this project and location. A login name cannot be used again, even after its user is deleted.',
    pattern: /cannot be reused/i,
    suggestion: () => 'Choose another name.'
  },
  {
    code: 'TIR_TRAINING_CLUSTER_LOGIN_NAME_TAKEN',
    message: 'A login group with that name already exists.',
    pattern: /A group named .* already exists/i,
    suggestion: (id) =>
      `Choose another name, or use that group (${tcCommand(`login group list ${id}`)}).`
  },
  {
    code: 'TIR_TRAINING_CLUSTER_LOGIN_USER_LIMIT',
    message: 'This project has the most login users it can have here.',
    pattern: /No available UID/i,
    suggestion: (id) =>
      `Delete a user you do not need with ${tcCommand(`login user delete ${id} --user-id <id>`)}.`
  },
  NOT_READY,
  {
    code: 'TIR_NOT_FOUND',
    message:
      'That login user, group or SSH key is not there any more, or its access already changed.',
    pattern:
      /(?:Identity|Group|Identity groups|SSH keys?)(?: \d+)? not found|No active access grant|already (?:has access|a member)|not a member/i,
    suggestion: LISTS
  },
  {
    code: 'TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE',
    message:
      'E2E could not set up Login User Management in this location right now.',
    pattern:
      /server creation failed|did not become ready|is not available in|Failed to configure/i,
    suggestion: () => 'Try again later, or contact support.'
  }
];

// A refused change (412) with any other text.
const FAILED: LoginRule = {
  code: 'TIR_TRAINING_CLUSTER_LOGIN_FAILED',
  message: 'E2E could not make this change to login users or groups.',
  pattern: /^/,
  suggestion: (id) =>
    `${LISTS(id)} Then try again, or contact support if it keeps failing.`
};

// The same for a new user: it fails after the name was taken, and E2E never
// gives a name back.
export const CREATE_USER_FAILED: LoginRule = {
  ...FAILED,
  message:
    'E2E could not create the login user. Its name may be used up by the failed attempt.',
  suggestion: () =>
    'Try again with another name. If it keeps failing, contact support.'
};

// The same for the first key of a user that was created without one.
export const FIRST_KEY_FAILED: LoginRule = {
  ...FAILED,
  message:
    'E2E could not add the SSH key. A login user created without an SSH key cannot get one later.',
  suggestion: (id) =>
    `Create another user with its key: ${tcCommand(`login user create ${id} --name <name> --ssh-key-id <id>`)}.`
};

// The same for turning login users on or off.
export const SWITCH_FAILED: LoginRule = {
  ...FAILED,
  message: 'E2E could not turn Login User Management on or off.',
  suggestion: (id) =>
    `Check ${tcCommand(`login get ${id}`)}, then try again, or contact support if it keeps failing.`
};

export function rewriteLoginError(
  error: unknown,
  context: TrainingErrorContext,
  refused: LoginRule = FAILED
): unknown {
  // A refused role, or a reply that never came, reads the same on every
  // training cluster command.
  if (
    !(error instanceof AppError) ||
    error.httpStatus === undefined ||
    error.httpStatus === 403 ||
    isOutcomeUnknown(error)
  ) {
    return rewriteTrainingError(error, context);
  }

  const text = `${tirApiText(error)}\n${error.message}`;
  const rule =
    RULES.find((candidate) => candidate.pattern.test(text)) ??
    (error.httpStatus === 412
      ? refused
      : error.httpStatus === 404
        ? NOT_READY
        : undefined);
  return rule === undefined
    ? rewriteTrainingError(error, context)
    : withoutApiText(
        rebuildError(error, {
          code: rule.code,
          message: rule.message,
          suggestion: rule.suggestion(String(context.id ?? '<id>'))
        })
      );
}

export function loginOffError(id: number): CliError {
  return new CliError(
    `Login User Management is off on training cluster ${id}.`,
    {
      code: 'TIR_TRAINING_CLUSTER_LOGIN_NOT_READY',
      exitCode: EXIT_CODES.general,
      suggestion: `Turn it on with ${tcCommand(`login enable ${id} --sfs-id <sfs-id>`)}.`
    }
  );
}

// E2E undoes a setup that failed: the cluster reads as off again.
export function loginSetupFailedError(id: number): AppError {
  return new AppError(
    `E2E could not set up Login User Management on training cluster ${id}.`,
    {
      code: 'TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE',
      exitCode: EXIT_CODES.general,
      suggestion: `Check ${tcCommand(`login get ${id}`)}. If it is off, turn it on again. If it says Failed, or fails again, contact support.`
    }
  );
}

export function loginNotReadyError(
  id: number,
  status: string | null
): CliError {
  return status === 'failed'
    ? new CliError(
        `Login User Management failed to start on training cluster ${id}.`,
        {
          code: 'TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE',
          exitCode: EXIT_CODES.general,
          suggestion: 'Contact support.'
        }
      )
    : new CliError(
        `Login User Management is still being set up on training cluster ${id}.`,
        {
          code: 'TIR_TRAINING_CLUSTER_LOGIN_NOT_READY',
          exitCode: EXIT_CODES.general,
          suggestion: `It takes a few minutes. Check ${tcCommand(`login get ${id}`)}.`
        }
      );
}

// The group exists, so the way on is to attach it, not to create it again.
export function groupAccessError(
  error: AppError,
  group: { id: number; name: string },
  clusterId: number
): AppError {
  return rebuildError(error, {
    code: error.code,
    message: `Created login group ${group.name} (${group.id}), but giving it access to training cluster ${clusterId} failed. ${error.message}`,
    suggestion: `Check ${tcCommand(`login group list ${clusterId}`)}. If the group has no access, run ${tcCommand(`login group attach ${clusterId} --group-id ${group.id}`)}.`
  });
}

// A login user, group or link the command names but the project lacks.
export function loginNotFoundError(
  message: string,
  suggestion: string
): CliError {
  return new CliError(message, {
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion
  });
}

// E2E answered 200 but left some ids out, or all. doneIds went through.
export function loginPartialError(
  message: string,
  doneIds: number[],
  suggestion: string
): AppError {
  return new AppError(message, {
    code:
      doneIds.length === 0
        ? 'TIR_TRAINING_CLUSTER_LOGIN_FAILED'
        : 'TIR_TRAINING_CLUSTER_LOGIN_PARTIAL',
    doneIds,
    exitCode: EXIT_CODES.general,
    suggestion
  });
}
