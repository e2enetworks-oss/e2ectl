// Endpoint API failures, rebuilt with the message and next step a person needs.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand, isOutcomeUnknown, tirApiText } from '../api.js';

export function explainVpcAttachError(
  error: unknown,
  id: number,
  vpcIpId: number
): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message} ${tirApiText(error)}`;
  if (error.httpStatus === 404) {
    return new CliError(
      `VPC IP ${vpcIpId} was not found in this project and location.`,
      {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: 'Pick a reserved VPC IP from this project and location.'
      }
    );
  }
  if (/security group/i.test(text)) {
    return new CliError(
      `Attach a security group before adding a VPC IP to endpoint ${id}.`,
      {
        cause: error,
        code: 'TIR_ENDPOINT_VPC_SECURITY_GROUP',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`endpoint security-group attach ${id} --security-group-id <id>`)}\`, then retry.`
      }
    );
  }
  if (/already attached/i.test(text)) {
    return new CliError(`Model endpoint ${id} already has a VPC IP attached.`, {
      cause: error,
      code: 'TIR_ENDPOINT_VPC_ALREADY_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`endpoint get ${id}`)}\` to see it.`
    });
  }
  return error;
}

export function explainVpcDetachError(
  error: unknown,
  id: number,
  vpcIpId: number
): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message} ${tirApiText(error)}`;
  if (error.httpStatus === 404) {
    return new CliError(
      `VPC IP ${vpcIpId} is not attached to endpoint ${id}.`,
      {
        cause: error,
        code: 'TIR_ENDPOINT_VPC_IP_NOT_ATTACHED',
        exitCode: EXIT_CODES.general,
        suggestion: `Check \`${formatTirCommand(`endpoint get ${id}`)}\`.`
      }
    );
  }
  if (/connecting state/i.test(text)) {
    return new CliError(
      `VPC IP ${vpcIpId} is still connecting to endpoint ${id}.`,
      {
        cause: error,
        code: 'TIR_ENDPOINT_VPC_CONNECTING',
        exitCode: EXIT_CODES.general,
        suggestion: 'Wait for it to connect, then detach it.'
      }
    );
  }
  return error;
}

export function explainReadError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const text = tirApiText(error);
  if (
    error.httpStatus === 404 ||
    (error.httpStatus === 401 && /inference not found/i.test(text))
  ) {
    return new CliError(`Model endpoint ${id} was not found.`, {
      cause: error,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('endpoint list')}\` to see the endpoints in this project and location.`
    });
  }
  return error;
}

export function explainCreateError(error: unknown): unknown {
  // After a timeout or a server error the endpoint may exist and be billed.
  if (!(error instanceof AppError) || error.code === 'TIR_WRITE_UNCERTAIN') {
    return error;
  }
  const text = tirApiText(error);
  if (/same name already exists/i.test(text)) {
    return new CliError(
      'A model endpoint with that name already exists in this region.',
      {
        cause: error,
        code: 'TIR_ENDPOINT_NAME_TAKEN',
        exitCode: EXIT_CODES.general,
        suggestion:
          'Pick another --name. Names are unique per region, across all TIR accounts.'
      }
    );
  }
  if (/format of args and commands/i.test(text)) {
    return new CliError('E2E could not read --command or --args.', {
      cause: error,
      code: 'TIR_ENDPOINT_ARGS_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion:
        'On a custom endpoint pass --command and --args as JSON lists, for example --args \'["--port","8080"]\'. Other frameworks take neither: if you passed neither, update e2ectl and retry.'
    });
  }
  if (/inventory|capacity/i.test(text) && error.httpStatus === 412) {
    return new CliError('There is no capacity for this plan right now.', {
      cause: error,
      code: 'TIR_NO_CAPACITY',
      exitCode: EXIT_CODES.general,
      suggestion: 'Try another plan, or retry later.'
    });
  }
  if (/Insufficient Credits/i.test(text) && error.httpStatus === 412) {
    return new CliError('The account has insufficient credits.', {
      cause: error,
      code: 'TIR_INSUFFICIENT_CREDIT',
      exitCode: EXIT_CODES.general,
      suggestion: 'Add credit in the console, then retry.'
    });
  }
  return error;
}

export function explainDeleteError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return explainReadError(error, id);
  }
  if (/dynamo/i.test(tirApiText(error)) && error.httpStatus === 412) {
    return new CliError('The endpoint may still exist.', {
      cause: error,
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`endpoint get ${id}`)}\` and retry the delete.`
    });
  }
  return error;
}

export function attachFailure(
  action:
    | 'alert-attach'
    | 'alert-detach'
    | 'security-group-attach'
    | 'security-group-detach',
  id: number,
  ids: number[],
  done: number[],
  error: unknown
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const noun = action.startsWith('alert') ? 'Alert' : 'Security group';
  const verb = action.endsWith('detach') ? 'detached from' : 'attached to';
  return new CliError(
    `${noun} ${ids[done.length] ?? ''} could not be ${verb} model endpoint ${id}.`,
    {
      cause: error,
      code: error.code,
      doneIds: done,
      exitCode: error.exitCode,
      ...(error.suggestion === undefined
        ? {}
        : { suggestion: error.suggestion })
    }
  );
}
