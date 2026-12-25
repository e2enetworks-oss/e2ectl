// Turns an API failure into an error that says what to do next.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatMyAccountCommand } from '../api.js';

// E2E refuses to delete a node with deletion protection on; say how to
// turn it off instead of the generic API hint.
export function explainProtectedDelete(
  error: unknown,
  nodeId: number
): unknown {
  // The wording can arrive in the API's message or in its errors field.
  if (
    !(error instanceof AppError) ||
    ![error.message, ...error.details].some((text) =>
      /accidental protection/i.test(text)
    )
  ) {
    return error;
  }

  return new CliError(`Node ${nodeId} has deletion protection on.`, {
    cause: error,
    code: 'NODE_DELETE_PROTECTED',
    exitCode: EXIT_CODES.usage,
    suggestion: `Run ${formatMyAccountCommand(`node unprotect ${nodeId}`)}, then delete it again.`
  });
}
