import { formatCliCommand } from '../app/metadata.js';
import {
  AppError,
  CliError,
  EXIT_CODES,
  UNEXPECTED_ERROR_NEXT_STEP,
  unexpectedMessage,
  type ExitCode
} from '../core/errors.js';
import { waitForStatus } from '../core/waiter.js';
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
  missingContextSuggestion: `Run \`${formatTirCommand('project list')}\`, then \`${formatTirSetupCommand('--tir-account-id <id> --tir-project-id <id> --tir-location <Delhi|Chennai|Chennai3>')}\`.`
};

// A 403 can mean an account or project the key cannot use, not only a bad
// key, so the suggestion names both.
const TIR_FORBIDDEN_SUGGESTION = `Check the TIR account and project: run \`${formatTirCommand('account list')}\` and \`${formatTirCommand('project list')}\`, then \`${formatTirSetupCommand()}\` with ones you can use.`;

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
  apiError: AppError,
  method: HttpMethod,
  sentProjectContext: boolean,
  credentials: ApiClientCredentials
): AppError {
  const error = withPublicNames(apiError);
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

// A 4xx that means a temporary failure, not a refusal. On a read it must exit 5
// so waitForStatus retries it; on a write it is an uncertain write (the
// after-write rule). Any other error passes through.
export function asUpstreamFailure(
  error: unknown,
  method: HttpMethod,
  patterns: readonly RegExp[]
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const status = error.httpStatus;
  if (status === undefined || status < 400 || status > 499) {
    return error;
  }
  // Never remap auth/permission/not-found: TIR 403 -> 1, and a retry loop on a
  // permission error is wrong. The product patterns are text, so this
  // guard is what keeps a broad pattern from swallowing those codes.
  if (status === 401 || status === 403 || status === 404) {
    return error;
  }
  // A 429 was refused before anything ran, so a write did not go through.
  if (method !== 'GET' && status === 429) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`;
  // Patterns are reused across polls; reset lastIndex so a /g pattern matches
  // from the start on every read instead of carrying state between calls.
  const matches = patterns.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  });
  if (!matches) {
    return error;
  }

  return rebuildError(error, {
    code: method === 'GET' ? 'API_REQUEST_FAILED' : 'TIR_WRITE_UNCERTAIN',
    exitCode: method === 'GET' ? EXIT_CODES.network : EXIT_CODES.general,
    suggestion:
      method === 'GET'
        ? 'Try again. If it keeps failing, check the console.'
        : WRITE_UNCERTAIN_SUGGESTION
  });
}

// Use the product names users know.
function toPublicNames(text: string): string {
  return text.replace(/slinky[\s_-]?cluster(s?)/gi, 'training cluster$1');
}

// Terms a CLI user cannot act on. A sentence carrying one is replaced whole by
// a plain one. "cluster" is not here: some products use it. A hyphenated word
// is a resource name a customer chose, like pod-train.
const INTERNAL_NAME =
  /(?<![\w-])(?:offsite|workflows?|namespaces?|pods?|pvcs?|data plane|returned non-\d{3})(?![\w-])/i;

// More terms for products whose commands have no cluster or field names:
// snake_case fields, and CamelCase or acronym-led identifiers.
export const TIR_MACHINE_NAMES: readonly RegExp[] = [
  /\b(?:clusters?|notebooks?|storage ?class(?:es)?)\b|\b[a-z0-9]+(?:_[a-z0-9]+)+\b/i,
  /\b(?:[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+|[A-Z]{2,}[a-z]{2,}\w*)\b/
];

export function hasInternalName(
  text: string,
  alsoHidden: readonly RegExp[] = []
): boolean {
  return (
    INTERNAL_NAME.test(text) || alsoHidden.some((pattern) => pattern.test(text))
  );
}

// The API's sentence when it is safe to show, else the fallback.
export function publicText(
  text: string | null | undefined,
  fallback: string | null,
  alsoHidden: readonly RegExp[] = []
): string | null {
  if (text === null || text === undefined || text.trim() === '') {
    return null;
  }
  return hasInternalName(text, alsoHidden) ? fallback : text;
}

// The transport's own detail lines name the public API path; keep them.
export const TRANSPORT_LINE = /^(?:HTTP status|Path|Request URL):/;

function withPublicNames(error: AppError): AppError {
  const renamed = toPublicNames(error.message);
  const message = hasInternalName(renamed)
    ? (error.httpStatus ?? 500) >= 500
      ? 'TIR could not finish the request.'
      : 'TIR refused the request.'
    : renamed;
  const details = error.details
    .map(toPublicNames)
    .filter((line) => TRANSPORT_LINE.test(line) || !hasInternalName(line));
  return message === error.message &&
    details.length === error.details.length &&
    details.every((line, index) => line === error.details[index])
    ? error
    : rebuildError(error, {
        code: error.code,
        details,
        message,
        suggestion: error.suggestion
      });
}

function mapTirForbidden(
  error: AppError,
  sentProjectContext: boolean,
  credentials: ApiClientCredentials
): AppError {
  // Account-state replies carry a short label as the message and the real
  // text in errors, so both are read. The raw errors are kept on the
  // failure, so the public names are applied again here.
  const apiText =
    typeof error.apiErrors === 'string'
      ? toPublicNames(error.apiErrors.trim())
      : '';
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

// A write that timed out, hit a server error or got no readable reply. Its text
// proves nothing about what was saved, so no product may turn it into a definite
// refusal such as "name taken".
export function isOutcomeUnknown(error: AppError): boolean {
  const status = error.httpStatus;
  return (
    error.code === 'TIR_WRITE_UNCERTAIN' &&
    (status === undefined || status < 400 || status === 408 || status >= 500)
  );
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

// A TIR failure with a new code, and optionally a new message, details,
// next step, exit code and done ids. Keeps the HTTP status, and the API's raw
// errors unless new ones are given.
export function rebuildError(
  error: AppError,
  changes: {
    apiErrors?: unknown;
    code: string;
    details?: string[];
    doneIds?: number[];
    exitCode?: ExitCode;
    message?: string;
    suggestion: string | undefined;
  }
): AppError {
  const doneIds = changes.doneIds ?? error.doneIds;
  return new AppError(changes.message ?? error.message, {
    apiErrors: changes.apiErrors ?? error.apiErrors,
    cause: error,
    code: changes.code,
    details: changes.details ?? error.details,
    exitCode: changes.exitCode ?? error.exitCode,
    ...(doneIds === undefined ? {} : { doneIds }),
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
// A row without a status is unknown, not a crash.
export function toTirStatus(value: string | null | undefined): string {
  return (value ?? 'unknown')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

// A plan the API returned without a price cannot be picked in the console, so
// refuse it rather than ask about a charge of 0. A price of 0 is a real one.
export function requirePlanPrice(
  price: { unit_price?: number | null },
  planId: number,
  planListCommand: string
): number {
  if (price.unit_price === undefined || price.unit_price === null) {
    throw new CliError(`The price of plan ${planId} is unavailable.`, {
      code: 'TIR_PLAN_PRICE_UNAVAILABLE',
      exitCode: EXIT_CODES.general,
      suggestion: `Pick a plan with a price in \`${formatTirCommand(planListCommand)}\`, or try again later.`
    });
  }
  return price.unit_price;
}

// One running price, worded the same in every question and warning.
export function formatHourlyRate(
  price: number | null | undefined,
  currency: string | null | undefined,
  unit: string
): string {
  return price === null || price === undefined
    ? "the plan's hourly rate"
    : `${formatMoney(price, currency)} per ${unit} per hour`;
}

// What a change adds to the hourly bill. Every TIR command that raises the
// count something always runs at asks first and says this; --force skips it.
export function formatAddedCost(charge: {
  added: number;
  currency: string | null | undefined;
  price: number | null | undefined;
  unit: string;
  // The count may already be above the old minimum, so fewer may be added.
  upTo?: boolean;
}): string {
  const { added, currency, price, unit } = charge;
  const count = `${charge.upTo === true ? 'up to ' : ''}${added} ${unit}${added === 1 ? '' : 's'}`;
  const rate = formatHourlyRate(price, currency, unit);
  return price === null || price === undefined
    ? `This adds ${count} at ${rate}.`
    : `This adds ${count} at ${rate}, ${charge.upTo === true ? 'up to ' : ''}${formatMoney(price * added, currency)} per hour more.`;
}

// Four decimals keep a small hourly price readable and drop float noise.
function formatMoney(
  amount: number,
  currency: string | null | undefined
): string {
  return `${Math.round(amount * 10_000) / 10_000} ${currency ?? ''}`.trim();
}

// The question every TIR command asks before an upfront, non-refundable
// committed charge.
export function formatUpfrontChargeQuestion(
  charge: {
    currency: string | null;
    days: number;
    // The total covers this many nodes; say so, since prices are per node.
    nodes?: number;
    price: number;
  },
  options: { question?: boolean } = {}
): string {
  const rounded = Math.round(charge.price * 100) / 100;
  const amount = `${rounded} ${charge.currency ?? ''}`.trim();
  const nodes =
    charge.nodes === undefined
      ? ''
      : ` for ${charge.nodes} node${charge.nodes === 1 ? '' : 's'}`;
  const body = `This charges ${amount} for ${charge.days} days now${nodes} and is not refunded.`;
  return options.question === false ? body : `${body} Continue?`;
}

// A committed charge question, saying what happens when the term ends.
export function endOfTermSentence(
  noun: string,
  behavior: string,
  count = 1
): string | undefined {
  const one = count === 1;
  const after: Record<string, string> = {
    'auto-renew': `${one ? 'it renews and charges' : 'they renew and charge'} again`,
    delete: `the ${noun} ${one ? 'is' : 'are'} deleted`,
    hourly: `${one ? 'it moves' : 'they move'} to hourly billing`
  };
  const text = after[behavior];
  return text === undefined ? undefined : `At the end of the term ${text}.`;
}

// The end-of-term line a create prints for a committed plan; empty otherwise.
export function afterTermLine(
  billing: { post_commit_behavior?: string | undefined },
  noun: string
): string {
  const sentence =
    billing.post_commit_behavior === undefined
      ? undefined
      : endOfTermSentence(noun, billing.post_commit_behavior);
  return sentence === undefined ? '' : `${sentence}\n`;
}

export function withAfterTerm(
  question: string,
  noun: string,
  behavior: string,
  count = 1
): string {
  const sentence = endOfTermSentence(noun, behavior, count);
  return sentence === undefined
    ? question
    : question.replace(/ Continue\?$/, ` ${sentence} Continue?`);
}

// What to ask before a committed resource is set to delete itself.
export function formatDeleteAtTermQuestion(
  subject: string,
  endsAt: string | null | undefined
): string {
  const when =
    endsAt === null || endsAt === undefined || endsAt === ''
      ? 'when its committed term ends'
      : `when its committed term ends at ${endsAt}`;
  return `${subject} will be deleted ${when}. Continue?`;
}

export interface TirWaitTimeoutInput {
  // false on a private cluster, whose plan covers it.
  billed?: boolean;
  id: number;
  // A sentence added to the next step, such as why a VM can take hours.
  note?: string;
  // "Container", "VM", "Kubernetes cluster".
  noun: string;
  // The command group: "container", "vm", "kubernetes".
  product: string;
}

// --wait ran out. The resource is still there and still billed, so say how
// to check it and how to delete it.
export function tirWaitTimeoutError(input: TirWaitTimeoutInput): AppError {
  const { id, noun, product } = input;
  return new AppError(
    `${noun} ${id} still exists${input.billed === false ? '' : ' and is billed'}.`,
    {
      code: 'TIR_WAIT_TIMEOUT',
      details: [`${noun} ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: [
        `Check \`${formatTirCommand(`${product} get ${id}`)}\`; delete it with \`${formatTirCommand(`${product} delete ${id}`)}\` if you do not need it.`,
        ...(input.note === undefined ? [] : [input.note])
      ].join(' ')
    }
  );
}

interface TirWaitForDeletedOptions<TValue> {
  // Names the resource in progress lines, for example "Load balancer 9001".
  label: string;
  poll: { intervalMs: number; timeoutMs: number };
  progress?: (line: string) => void;
  // One read of the resource; a 404 means it is gone, unless it is the
  // API's answer for a key or token it does not know.
  read(): Promise<TValue>;
  // The status line while the resource is still there. Defaults to "deleting".
  describe?: (value: TValue) => string;
  // What to say when the deadline passes. The delete was accepted; whether
  // billing has stopped is the product's to say.
  timeout: { message: string; suggestion: string };
}

type TirWaitForDeletedFailure<TValue> =
  | { failure?: undefined; isFailed?: undefined }
  | {
      // A status that means the delete failed before the resource disappears.
      isFailed(value: TValue): boolean;
      // The error to throw when isFailed matches.
      failure: { code: string; message: string; suggestion: string };
    };

export type TirWaitForDeletedInput<TValue = unknown> =
  TirWaitForDeletedOptions<TValue> & TirWaitForDeletedFailure<TValue>;

type DeletedRead<TValue> = { gone: true } | { gone: false; value: TValue };

// A delete --wait: poll get until it is a 404. A read that fails for a reason
// worth retrying (exit 5) is retried with waitForStatus's budget and then
// becomes WAIT_CHECK_FAILED; any other error is rethrown. A deadline that
// passes is TIR_WAIT_TIMEOUT with the caller's text: the delete request was
// accepted, and some products bill until it finishes. A status the caller
// marks as failed stops at once and throws the caller's failure error.
export async function waitForDeleted<TValue = unknown>(
  input: TirWaitForDeletedInput<TValue>
): Promise<void> {
  const result = await waitForStatus<DeletedRead<TValue>>({
    describe: (value) =>
      value.gone ? 'deleted' : (input.describe?.(value.value) ?? 'deleting'),
    isDone: (value) => value.gone,
    isFailed: (value) => !value.gone && input.isFailed?.(value.value) === true,
    label: input.label,
    poll: input.poll,
    ...(input.progress === undefined ? {} : { progress: input.progress }),
    read: async () => {
      try {
        return { gone: false, value: await input.read() };
      } catch (error: unknown) {
        if (
          error instanceof AppError &&
          error.httpStatus === 404 &&
          error.exitCode !== EXIT_CODES.auth
        ) {
          return { gone: true };
        }
        throw error;
      }
    }
  });

  if (result === undefined) {
    throw new AppError(input.timeout.message, {
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: EXIT_CODES.general,
      suggestion: input.timeout.suggestion
    });
  }

  if (result.failed && input.failure !== undefined) {
    throw new AppError(input.failure.message, {
      code: input.failure.code,
      exitCode: EXIT_CODES.general,
      suggestion: input.failure.suggestion
    });
  }
}

// Runs what follows a create's POST or an update's PUT that went through.
// A failure of a command that writes, with the ids it had already changed.
// Never exit 5: that means "safe to run again", which a half-done change is
// not. Every multi-id command uses this one helper.
export function withDoneIds(error: unknown, doneIds: number[]): unknown {
  return error instanceof AppError
    ? rebuildError(error, {
        code: error.code,
        doneIds,
        exitCode:
          error.exitCode === EXIT_CODES.network
            ? EXIT_CODES.general
            : error.exitCode,
        suggestion: error.suggestion
      })
    : error;
}

// The resource exists, so a failure here must say which id it is and must
// not exit 5, or a script retrying on 5 writes it again. Every failure is
// rethrown as an AppError (anything else as UNEXPECTED_ERROR, with it as
// the cause) whose doneIds hold every written id, keeping ids it already
// had, and whose exit 5 is turned into 1. A batch passes all its ids so a
// single failed wait still reports every resource it created.
export async function afterWrite<T>(
  ids: number | number[],
  run: () => Promise<T>
): Promise<T> {
  const written = Array.isArray(ids) ? ids : [ids];
  try {
    return await run();
  } catch (error: unknown) {
    const failure =
      error instanceof AppError
        ? error
        : new AppError(unexpectedMessage(error), {
            cause: error,
            code: 'UNEXPECTED_ERROR',
            suggestion: UNEXPECTED_ERROR_NEXT_STEP
          });
    const doneIds = [...(failure.doneIds ?? [])];
    for (const id of written) {
      if (!doneIds.includes(id)) {
        doneIds.push(id);
      }
    }

    throw withDoneIds(failure, doneIds);
  }
}

// Builds a tir command for hints and errors, for example
// formatTirCommand('project list') gives "e2ectl project list".
export function formatTirCommand(argumentsText: string): string {
  return formatCliCommand(`${TIR_COMMAND} ${argumentsText}`);
}

// e2ectl configure is the one setup command a hint names; the TIR flags are
// spelled --tir-account-id, --tir-project-id and --tir-location there.
export function formatTirSetupCommand(flagsText = ''): string {
  return formatCliCommand(`configure ${flagsText}`);
}

// The API's own text of a failed TIR call (its errors field as one string),
// for services that tell domain failures apart. Empty when there is none.
export function tirApiText(error: AppError): string {
  const value = error.apiErrors;
  if (typeof value === 'string') {
    return toPublicNames(value);
  }

  return value === undefined || value === null
    ? ''
    : toPublicNames(JSON.stringify(value));
}

// A plan sends "2000GB", a cluster the number 2000 or "2000 GB": one form.
export function formatApiMemory(
  value: number | string | null | undefined
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return typeof value === 'number' ? `${value}GB` : value.replace(/\s+/g, '');
}

// Counts arrive as strings or numbers, and null when 0.
export function parseApiCount(
  value: number | string | null | undefined
): number | null {
  const text = String(value ?? '').trim();
  return /^\d+$/.test(text) ? Number(text) : null;
}
