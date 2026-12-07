import { formatCliCommand } from '../app/metadata.js';
import { AppError, EXIT_CODES } from '../core/errors.js';
import {
  HttpTransport,
  type ApiClientCredentials,
  type ApiClientOptions,
  type ApiTransport,
  type HttpMethod,
  type TransportProjectContext
} from '../http/index.js';

const TIR_COMMAND = 'tir';

// TIR uses the same key and token as MyAccount, on its own path.
const TIR_API_BASE_URL = 'https://api.e2enetworks.com/myaccount/api/v1/gpu';

// Project calls carry the account (active_iam), project and location.
const TIR_PROJECT_CONTEXT: TransportProjectContext = {
  accountParameter: 'active_iam',
  missingContextSuggestion: `Run \`${formatTirCommand('project list')}\`, then \`${formatTirCommand('configure --account-id <id> --project-id <id> --location <Delhi|Chennai>')}\`.`
};

// TIR answers 403 for an account or project the key cannot use, not only
// for a bad key.
const TIR_FORBIDDEN_SUGGESTION = `Check the TIR account and project: run \`${formatTirCommand('account list')}\` and \`${formatTirCommand('project list')}\`, then \`${formatTirCommand('configure')}\` with ones you can use.`;

export function createTirTransport(
  credentials: ApiClientCredentials,
  options: ApiClientOptions = {}
): ApiTransport {
  return new HttpTransport(credentials, {
    ...options,
    apiName: 'TIR',
    baseUrl: options.baseUrl ?? TIR_API_BASE_URL,
    forbiddenSuggestion: TIR_FORBIDDEN_SUGGESTION,
    mapError: (error, method, sentProjectContext) =>
      mapTirError(error, method, sentProjectContext, credentials),
    projectContext: TIR_PROJECT_CONTEXT
  });
}

interface TirForbiddenRule {
  code: string;
  // Replaces the API text; omitted keeps it.
  message?: (
    credentials: ApiClientCredentials,
    sentProjectContext: boolean
  ) => string;
  pattern: RegExp;
  // Omitted means no next step: nothing the user can do will change it.
  suggestion?: string;
}

const TIR_ROLE_SUGGESTION = `Ask a project Owner or Admin to grant access, or check the project and location with ${formatTirCommand('project list')}.`;

// Every TIR 403, told apart by the API's text. The first match wins; any
// other 403 keeps the account and project next step.
const TIR_FORBIDDEN_RULES: TirForbiddenRule[] = [
  {
    code: 'TIR_FORBIDDEN',
    // Names the project only when the call was sent with it.
    message: (credentials, sentProjectContext) =>
      !sentProjectContext || credentials.project_id === undefined
        ? 'Your TIR role or policy does not allow this.'
        : `Your TIR role or policy does not allow this in project ${credentials.project_id} (${credentials.location ?? 'no location'}).`,
    pattern: /don.t have permission to access this service/i,
    suggestion: TIR_ROLE_SUGGESTION
  },
  {
    code: 'TIR_FREE_LIMIT',
    pattern: /exceeded free resource limit/i,
    suggestion:
      'Stop or delete a running resource, or add a payment method in the console.'
  },
  {
    code: 'TIR_BLOCKED',
    pattern: /due to an abuse flag/i,
    suggestion: 'Only stop works on this resource. Contact E2E support.'
  },
  {
    code: 'TIR_LOCKED',
    message: () => 'Actions on this resource are locked by E2E Networks.',
    pattern: /actions are currently disabled .* by the administrator/i,
    suggestion: 'Contact E2E support.'
  },
  {
    code: 'TIR_ACCOUNT_STATE',
    pattern: /unverified email address/i,
    suggestion: 'Verify your email address in the console, then retry.'
  },
  {
    code: 'TIR_ACCOUNT_STATE',
    pattern: /restricted D5 countries/i
  },
  {
    code: 'TIR_ACCOUNT_STATE',
    pattern: /incomplete KYC/i,
    suggestion: 'Finish KYC in the console, then retry.'
  },
  {
    code: 'TIR_ACCOUNT_STATE',
    pattern: /customer is suspended/i,
    suggestion: 'This account is suspended. Contact E2E support.'
  },
  {
    code: 'TIR_ACCOUNT_STATE',
    pattern: /in lockdown state/i,
    suggestion: 'This account is locked. Contact E2E support.'
  }
];

const WRITE_UNCERTAIN_SUGGESTION =
  'The change may have gone through. Check with the matching get or list command before running it again.';

// TIR's own codes on top of the shared failure handling: every 403 by its
// text, and a write whose outcome is unknown (a server error, a reply that
// is not JSON, a timeout) as TIR_WRITE_UNCERTAIN.
export function mapTirError(
  error: AppError,
  method: HttpMethod,
  sentProjectContext: boolean,
  credentials: ApiClientCredentials
): AppError {
  if (error.httpStatus === 403) {
    return mapTirForbidden(error, sentProjectContext, credentials);
  }

  if (method !== 'GET' && isUncertainWrite(error)) {
    return rebuildError(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      suggestion: WRITE_UNCERTAIN_SUGGESTION
    });
  }

  return error;
}

function mapTirForbidden(
  error: AppError,
  sentProjectContext: boolean,
  credentials: ApiClientCredentials
): AppError {
  // Account-state replies carry a short label as the message and the real
  // text in errors, so both are read.
  const apiText =
    typeof error.apiErrors === 'string' ? error.apiErrors.trim() : '';
  const rule = TIR_FORBIDDEN_RULES.find(
    (candidate) =>
      candidate.pattern.test(apiText) || candidate.pattern.test(error.message)
  );

  if (rule === undefined) {
    return rebuildError(error, {
      code: 'TIR_FORBIDDEN',
      suggestion: error.suggestion
    });
  }

  return rebuildError(error, {
    code: rule.code,
    message:
      rule.message?.(credentials, sentProjectContext) ??
      (apiText === '' ? error.message : `TIR API request failed: ${apiText}`),
    suggestion: rule.suggestion
  });
}

function isUncertainWrite(error: AppError): boolean {
  // An unreadable reply carries no status, even when it was a 2xx.
  if (error.code === 'INVALID_API_RESPONSE') {
    return true;
  }

  const status = error.httpStatus;
  if (status === undefined) {
    return error.code === 'API_TIMEOUT' || error.code === 'API_NETWORK_ERROR';
  }

  return status >= 500 || status === 408;
}

function rebuildError(
  error: AppError,
  changes: { code: string; message?: string; suggestion: string | undefined }
): AppError {
  return new AppError(changes.message ?? error.message, {
    apiErrors: error.apiErrors,
    cause: error,
    code: changes.code,
    details: error.details,
    exitCode: error.exitCode,
    ...(error.doneIds === undefined ? {} : { doneIds: error.doneIds }),
    ...(error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus }),
    ...(changes.suggestion === undefined
      ? {}
      : { suggestion: changes.suggestion })
  });
}

// The one status rule for every TIR product: the API value lower-cased,
// spaces and dashes as "_" ("Initializing Worker Nodes" ->
// "initializing_worker_nodes", "OK" -> "ok"). Never remapped to other
// words. For status fields only; Slurm job and node states pass through.
export function toTirStatus(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

// The question every TIR command asks before an upfront, non-refundable
// committed charge.
export function formatUpfrontChargeQuestion(charge: {
  currency: string | null;
  days: number;
  price: number;
}): string {
  const amount = `${charge.price} ${charge.currency ?? ''}`.trim();
  return `This charges ${amount} for ${charge.days} days now and is not refunded. Continue?`;
}

export interface TirWaitTimeoutInput {
  id: number;
  // A sentence added to the next step, such as why a VM can take hours.
  note?: string;
  // "Instance", "VM", "Kubernetes cluster".
  noun: string;
  // The command group: "instance", "vm", "kubernetes".
  product: string;
}

// --wait ran out. The resource is still there and still billed, so say how
// to check it and how to delete it.
export function tirWaitTimeoutError(input: TirWaitTimeoutInput): AppError {
  const { id, noun, product } = input;
  return new AppError(`${noun} ${id} still exists and is billed.`, {
    code: 'TIR_WAIT_TIMEOUT',
    details: [`${noun} ID: ${id}`],
    exitCode: EXIT_CODES.general,
    suggestion: [
      `Check \`${formatTirCommand(`${product} get ${id}`)}\`; delete it with \`${formatTirCommand(`${product} delete ${id}`)}\` if you do not need it.`,
      ...(input.note === undefined ? [] : [input.note])
    ].join(' ')
  });
}

// Builds a tir command for hints and errors, for example
// formatTirCommand('project list') gives "e2ectl tir project list".
export function formatTirCommand(argumentsText: string): string {
  return formatCliCommand(`${TIR_COMMAND} ${argumentsText}`);
}
