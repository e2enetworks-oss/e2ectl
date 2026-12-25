import { STATUS_CODES } from 'node:http';

import { formatCliCommand } from '../app/metadata.js';
import { AppError, EXIT_CODES, type ExitCode } from '../core/errors.js';
import { isNonEmptyString, isRecord } from '../core/guards.js';
import { maskSecret } from '../core/mask.js';
import { sanitizeUrl } from '../core/url.js';
import { sleep } from '../core/waiter.js';

import type {
  ApiClientCredentials,
  ApiClientOptions,
  ApiEnvelope,
  ApiRequestOptions,
  ApiResponseParser,
  FetchLikeResponse,
  FetchLike
} from './types.js';

// Some E2E calls (TIR image lists, volume lists) take several seconds.
const DEFAULT_TIMEOUT_MS = 30_000;
const GET_RETRY_BACKOFF_MS = 250;
const RETRYABLE_GET_STATUS_CODES = new Set([500, 502, 503, 504]);

export type HttpMethod = NonNullable<ApiRequestOptions['method']>;

// Bare HTTP reason phrases ("Bad Request", "Forbidden", ...). A message that
// is only one of these says nothing; the reply's errors field says what went
// wrong.
const REASON_PHRASES = new Set(
  [...Object.values(STATUS_CODES), 'Unauthorized Request'].flatMap((phrase) =>
    phrase === undefined ? [] : [phrase.toLowerCase()]
  )
);

export interface TransportProjectContext {
  // When set, requests also carry the credentials' account_id under this
  // query name (TIR calls it active_iam).
  accountParameter?: string;
  // Next step shown when a request needs a project and location but the
  // credentials have none.
  missingContextSuggestion: string;
}

export interface HttpTransportOptions extends ApiClientOptions {
  // Names the API in error messages, for example "MyAccount".
  apiName: string;
  // Each platform passes its own address; there is no shared default, so a
  // platform can never send requests to another platform's API by mistake.
  baseUrl: string;
  // Next step shown when the API answers 403. Defaults to checking the
  // key and token. When set, a 403 means the key cannot use that account or
  // project (exit 1), not that the key or token was refused (exit 3).
  forbiddenSuggestion?: string;
  // Called once with every failure before it reaches the caller, so a
  // platform can give its own codes and next steps (TIR splits its 403s).
  mapError?: TransportErrorMapper;
  // When set, every request sends the credentials' project_id and location
  // unless the call passes includeProjectContext: false.
  projectContext?: TransportProjectContext;
}

// sentProjectContext: whether the failed request carried the project and
// location, so a message names the project only when the call used it.
export type TransportErrorMapper = (
  error: AppError,
  method: HttpMethod,
  sentProjectContext: boolean
) => AppError;

export interface ApiTransport {
  delete<TResponse = ApiEnvelope<unknown>>(
    path: string,
    options?: Omit<ApiRequestOptions<TResponse>, 'method' | 'path'>
  ): Promise<TResponse>;
  get<TResponse = ApiEnvelope<unknown>>(
    path: string,
    options?: Omit<ApiRequestOptions<TResponse>, 'method' | 'path'>
  ): Promise<TResponse>;
  post<TResponse = ApiEnvelope<unknown>>(
    path: string,
    options?: Omit<ApiRequestOptions<TResponse>, 'method' | 'path'>
  ): Promise<TResponse>;
  request<TResponse = ApiEnvelope<unknown>>(
    options: ApiRequestOptions<TResponse>
  ): Promise<TResponse>;
}

export class HttpTransport implements ApiTransport {
  private readonly apiName: string;
  private readonly baseUrl: string;
  private readonly credentials: ApiClientCredentials;
  private readonly fetchFn: FetchLike;
  private readonly forbiddenSuggestion: string | undefined;
  private readonly mapError: TransportErrorMapper | undefined;
  private readonly projectContext: TransportProjectContext | undefined;
  private readonly timeoutMs: number;

  constructor(
    credentials: ApiClientCredentials,
    options: HttpTransportOptions
  ) {
    this.apiName = options.apiName;
    this.credentials = credentials;
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.fetchFn = options.fetchFn ?? fetch;
    this.forbiddenSuggestion = options.forbiddenSuggestion;
    this.mapError = options.mapError;
    this.projectContext = options.projectContext;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async get<TResponse = ApiEnvelope<unknown>>(
    path: string,
    options: Omit<ApiRequestOptions<TResponse>, 'method' | 'path'> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>({
      ...options,
      method: 'GET',
      path
    });
  }

  async post<TResponse = ApiEnvelope<unknown>>(
    path: string,
    options: Omit<ApiRequestOptions<TResponse>, 'method' | 'path'> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>({
      ...options,
      method: 'POST',
      path
    });
  }

  async delete<TResponse = ApiEnvelope<unknown>>(
    path: string,
    options: Omit<ApiRequestOptions<TResponse>, 'method' | 'path'> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>({
      ...options,
      method: 'DELETE',
      path
    });
  }

  async request<TResponse = ApiEnvelope<unknown>>(
    options: ApiRequestOptions<TResponse>
  ): Promise<TResponse> {
    const method = options.method ?? 'GET';
    const maxAttempts = method === 'GET' ? 2 : 1;
    let attempt = 0;

    while (attempt < maxAttempts) {
      try {
        return await this.requestOnce<TResponse>({
          ...options,
          method
        });
      } catch (error: unknown) {
        if (
          error instanceof RetryableRequestError &&
          attempt < maxAttempts - 1
        ) {
          attempt += 1;
          await sleep(GET_RETRY_BACKOFF_MS);
          continue;
        }

        const failure =
          error instanceof RetryableRequestError ? error.original : error;
        throw failure instanceof AppError && this.mapError !== undefined
          ? this.mapError(
              failure,
              method,
              this.sendsProjectContext(options.includeProjectContext)
            )
          : failure;
      }
    }

    throw new Error('Unreachable transport retry state.');
  }

  private async requestOnce<TResponse = ApiEnvelope<unknown>>(
    options: ApiRequestOptions<TResponse> & { method: HttpMethod }
  ): Promise<TResponse> {
    const controller = new AbortController();
    let requestUrl: string | undefined;
    const timeout = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    try {
      requestUrl = this.buildUrl(options);
      const response = await this.fetchFn(requestUrl, {
        method: options.method,
        headers: this.buildHeaders(options.body),
        ...(options.body === undefined
          ? {}
          : {
              body: JSON.stringify(options.body)
            }),
        signal: controller.signal
      });

      return await this.readResponse(response, options, requestUrl);
    } catch (error: unknown) {
      throw this.toRequestError(error, options.method, requestUrl);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async readResponse<TResponse>(
    response: FetchLikeResponse,
    options: ApiRequestOptions<TResponse> & { method: HttpMethod },
    requestUrl: string
  ): Promise<TResponse> {
    const { bodyDetail, payload } = await parseResponseBody(response);
    const parsedResponse: FallbackApiErrorInput = {
      apiName: this.apiName,
      forbiddenSuggestion: this.forbiddenSuggestion,
      method: options.method,
      path: options.path,
      payload,
      request_url: sanitizeUrl(requestUrl),
      response,
      secrets: [this.credentials.api_key, this.credentials.auth_token],
      ...(bodyDetail === undefined ? {} : { bodyDetail })
    };
    const fallbackApiError = buildFallbackApiError(parsedResponse);
    if (fallbackApiError !== undefined) {
      if (
        options.method === 'GET' &&
        RETRYABLE_GET_STATUS_CODES.has(response.status)
      ) {
        throw new RetryableRequestError(fallbackApiError);
      }

      throw fallbackApiError;
    }

    if (options.parseResponse !== undefined) {
      return parseCustomSuccessResponse(parsedResponse, options.parseResponse);
    }

    if (!isApiEnvelope(payload)) {
      throw new AppError(
        `The ${this.apiName} API returned an unexpected response shape.`,
        {
          code: 'INVALID_API_RESPONSE',
          details: buildInvalidResponseDetails(parsedResponse),
          exitCode: shapeExitCode(parsedResponse),
          suggestion: retrySuggestion(
            options.method,
            shapeSuggestion(parsedResponse)
          )
        }
      );
    }

    return payload as TResponse;
  }

  // Turns a failure into the error the caller sees. Network failures and
  // timeouts on GET requests are marked so request() retries them once.
  private toRequestError(
    error: unknown,
    method: HttpMethod,
    requestUrl: string | undefined
  ): unknown {
    if (error instanceof RetryableRequestError || error instanceof AppError) {
      return error;
    }

    const location =
      requestUrl === undefined
        ? `Base URL: ${this.baseUrl}`
        : `Request URL: ${sanitizeUrl(requestUrl)}`;

    if (isAbortError(error)) {
      return markRetryableForGet(
        method,
        new AppError(`The ${this.apiName} API request timed out.`, {
          code: 'API_TIMEOUT',
          details: [`Timed out after ${this.timeoutMs}ms`, location],
          exitCode: retryExitCode(method),
          suggestion: retrySuggestion(
            method,
            'E2E did not answer in time. Retry the command; if it keeps timing out, check your network or try again later.'
          )
        })
      );
    }

    if (error instanceof Error) {
      return markRetryableForGet(
        method,
        new AppError(
          `The ${this.apiName} API request could not be completed.`,
          {
            code: 'API_NETWORK_ERROR',
            cause: error,
            details: [`Reason: ${error.message}`, location],
            exitCode: retryExitCode(method),
            suggestion: retrySuggestion(
              method,
              'Check network access and API availability, then retry the command.'
            )
          }
        )
      );
    }

    return error;
  }

  private buildHeaders(body: unknown): Record<string, string> {
    return {
      Accept: 'application/json',
      Authorization: `Bearer ${this.credentials.auth_token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    };
  }

  private buildUrl<TResponse>(options: ApiRequestOptions<TResponse>): string {
    const url = new URL(normalizePath(options.path), this.baseUrl);
    url.searchParams.set('apikey', this.credentials.api_key);

    if (
      this.projectContext !== undefined &&
      this.sendsProjectContext(options.includeProjectContext)
    ) {
      this.addProjectContext(url, options.path, this.projectContext);
    }

    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(key, value);
      }
    }

    return url.toString();
  }

  private sendsProjectContext(
    includeProjectContext: boolean | undefined
  ): boolean {
    return this.projectContext !== undefined && (includeProjectContext ?? true);
  }

  private addProjectContext(
    url: URL,
    path: string,
    projectContext: TransportProjectContext
  ): void {
    const {
      account_id: accountId,
      location,
      project_id: projectId
    } = this.credentials;
    const needsAccount = projectContext.accountParameter !== undefined;

    if (
      projectId === undefined ||
      location === undefined ||
      (needsAccount && accountId === undefined)
    ) {
      throw new AppError(
        `${this.apiName} project context is required for this request.`,
        {
          code: 'MISSING_REQUEST_CONTEXT',
          details: [`Path: ${path}`],
          exitCode: EXIT_CODES.config,
          suggestion: projectContext.missingContextSuggestion
        }
      );
    }

    if (
      projectContext.accountParameter !== undefined &&
      accountId !== undefined
    ) {
      url.searchParams.set(projectContext.accountParameter, accountId);
    }
    url.searchParams.set('project_id', projectId);
    url.searchParams.set('location', location);
  }
}

function markRetryableForGet(
  method: HttpMethod,
  error: AppError
): AppError | RetryableRequestError {
  return method === 'GET' ? new RetryableRequestError(error) : error;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

function normalizePath(path: string): string {
  return path.startsWith('/') ? path.slice(1) : path;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

class RetryableRequestError extends Error {
  readonly original: AppError;

  constructor(original: AppError) {
    super(original.message);
    this.original = original;
  }
}

interface ParsedResponseBody {
  // A short, redacted preview of a JSON reply, or a neutral line when the
  // body is not JSON at all. Never the raw HTML of an error page.
  bodyDetail?: string;
  payload?: unknown;
}

// A body that is not JSON is often an HTML error page from a gateway. Its text
// is never echoed.
const NON_JSON_RESPONSE_LINE = 'The API returned a non-JSON error page.';

interface FallbackApiErrorInput extends ParsedResponseBody {
  apiName: string;
  forbiddenSuggestion: string | undefined;
  method: HttpMethod;
  path: string;
  request_url: string;
  response: FetchLikeResponse;
  // The key and token: never repeated in an error.
  secrets: string[];
}

function isApiEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  return (
    isRecord(value) &&
    typeof value.code === 'number' &&
    'data' in value &&
    isRecord(value.errors) &&
    typeof value.message === 'string'
  );
}

async function parseResponseBody(
  response: FetchLikeResponse
): Promise<ParsedResponseBody> {
  if (typeof response.text === 'function') {
    const rawBody = await response.text();
    if (rawBody.trim() === '') {
      return {};
    }

    const bodyDetail = describeResponseBody(rawBody);
    try {
      return {
        ...(bodyDetail === undefined ? {} : { bodyDetail }),
        payload: JSON.parse(rawBody) as unknown
      };
    } catch {
      return {
        ...(bodyDetail === undefined ? {} : { bodyDetail })
      };
    }
  }

  try {
    return {
      payload: await response.json()
    };
  } catch {
    return {};
  }
}

function parseCustomSuccessResponse<TResponse>(
  input: FallbackApiErrorInput,
  parseResponse: ApiResponseParser<TResponse>
): TResponse {
  try {
    return parseResponse(input.payload);
  } catch (error: unknown) {
    const details = buildInvalidResponseDetails(input);
    if (error instanceof Error) {
      details.push(hideSecrets(`Reason: ${error.message}`, input.secrets));
    }

    throw new AppError(
      `The ${input.apiName} API returned an unexpected response shape.`,
      {
        code: 'INVALID_API_RESPONSE',
        details,
        exitCode: shapeExitCode(input),
        suggestion: retrySuggestion(input.method, shapeSuggestion(input))
      }
    );
  }
}

function buildFallbackApiError(
  input: FallbackApiErrorInput
): AppError | undefined {
  const { bodyDetail, path, response } = input;
  const payload = failedEditResult(input.payload) ?? input.payload;
  const shouldTreatAsApiFailure =
    !response.ok ||
    (isRecord(payload) &&
      (hasStatusCodeFailure(payload) ||
        hasCodeFailure(payload) ||
        hasDetailMessage(payload) ||
        payload.errors === true));

  if (!shouldTreatAsApiFailure) {
    return undefined;
  }

  const hide = (text: string): string => hideSecrets(text, input.secrets);
  const message = hide(
    chooseFallbackApiMessage(payload, response.statusText) ??
      'Unexpected API error'
  );
  const details = [
    `HTTP status: ${response.status} ${response.statusText}`,
    `Path: ${path}`,
    `Request URL: ${input.request_url}`,
    ...extractFallbackApiDetails(payload),
    ...(bodyDetail === undefined || isRecord(payload) ? [] : [bodyDetail])
  ].map(hide);

  const apiErrors = hideSecretsIn(extractApiErrors(payload), input.secrets);
  const exitCode = chooseFailureExitCode(input, message);

  return new AppError(`${input.apiName} API request failed: ${message}`, {
    ...(apiErrors === undefined ? {} : { apiErrors }),
    code: 'API_REQUEST_FAILED',
    details,
    exitCode,
    httpStatus: response.status,
    suggestion: retrySuggestionFor(
      input,
      chooseFailureSuggestion(
        exitCode,
        response.status,
        input.forbiddenSuggestion,
        input.apiName
      )
    )
  });
}

// 3 for a key or token E2E refuses,
// 5 for failures worth retrying (timeouts, rate limits, server errors), and
// 1 for anything else E2E refused, such as a bad id: retrying will not help.
// On a platform that sets forbiddenSuggestion, a 403 means an account or
// project the key cannot use, so it exits 1, not 3.
function chooseFailureExitCode(
  input: FallbackApiErrorInput,
  message: string
): ExitCode {
  const { status } = input.response;
  const forbiddenMeansAuth =
    status === 403 && input.forbiddenSuggestion === undefined;
  if (
    status === 401 ||
    forbiddenMeansAuth ||
    /no client found/i.test(message)
  ) {
    return EXIT_CODES.auth;
  }

  if (isRetryableStatus(status)) {
    return retryExitCode(input.method);
  }

  return EXIT_CODES.general;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

// Only a failed GET is safe to run again (exit 5). A create, update or
// delete that timed out or hit a server error may still have gone through,
// so it exits 1 and the next step says to check first.
function retryExitCode(method: HttpMethod): ExitCode {
  return method === 'GET' ? EXIT_CODES.network : EXIT_CODES.general;
}

function retrySuggestionFor(
  input: FallbackApiErrorInput,
  suggestion: string
): string {
  // A 429 was refused before anything ran, so it never needs checking.
  const status = input.response.status;
  return isRetryableStatus(status) && status !== 429
    ? retrySuggestion(input.method, suggestion)
    : suggestion;
}

// A body that is not JSON (an HTML error page, an empty reply) can be a
// passing fault; JSON in a shape the client does not read comes back the
// same every time.
function shapeSuggestion(input: FallbackApiErrorInput): string {
  return input.payload === undefined
    ? 'Retry the command and inspect the API response if the issue persists.'
    : 'Retrying will not help: the API answered in a form this version of e2ectl does not read. Update e2ectl; if it still fails, report the details above.';
}

function shapeExitCode(input: FallbackApiErrorInput): ExitCode {
  return input.payload === undefined
    ? retryExitCode(input.method)
    : EXIT_CODES.general;
}

function retrySuggestion(method: HttpMethod, getSuggestion: string): string {
  return method === 'GET'
    ? getSuggestion
    : 'The change may have gone through. Check with the matching list or get command before running it again.';
}

// The API's message, unless it is missing or only a reason phrase such as
// "Bad Request"; then the errors field, flattened, says what went wrong.
function chooseFallbackApiMessage(
  payload: unknown,
  statusText: string
): string | undefined {
  const message = extractFallbackApiMessage(payload);
  const isOnlyReasonPhrase =
    message !== undefined &&
    (REASON_PHRASES.has(message.toLowerCase()) ||
      message.toLowerCase() === statusText.trim().toLowerCase());

  if (message !== undefined && !isOnlyReasonPhrase) {
    return message;
  }

  return flattenApiErrors(extractApiErrors(payload)) ?? message;
}

// A bundled edit reply, { code, updated, results }, carries each field's own
// reply under results; a failure's message and errors are in the failed one.
function failedEditResult(payload: unknown): unknown {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.updated) ||
    !isRecord(payload.results)
  ) {
    return undefined;
  }
  return Object.values(payload.results).find(
    (result) =>
      isRecord(result) &&
      typeof result.code === 'number' &&
      (result.code < 200 || result.code >= 300)
  );
}

// The reply's errors field, or the whole body when it is a bare field-error
// body with no envelope.
function extractApiErrors(payload: unknown): unknown {
  if (!isRecord(payload)) {
    return undefined;
  }

  if ('errors' in payload) {
    return payload.errors;
  }

  return isFieldErrorBody(payload) ? payload : undefined;
}

// A bare field-error body such as {"name": ["This field is required."]}:
// every value a non-empty list of strings, or a nested body of the same.
// Any other body (an echoed resource, a gateway error) is not read, so its
// fields never reach the message.
function isFieldErrorBody(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every(
      (inner) =>
        (Array.isArray(inner) &&
          inner.length > 0 &&
          inner.every((item) => typeof item === 'string')) ||
        isFieldErrorBody(inner)
    )
  );
}

// One line from an errors value: a string as it is, {field: [msg]} as
// "field: msg; field2: msg", and a list of rows (security group rules) as
// "Rule 2: port: msg". Returns undefined when there is no text.
function flattenApiErrors(value: unknown): string | undefined {
  const texts = collectErrorTexts(value, '', 'Item');
  return texts.length === 0 ? undefined : texts.join('; ');
}

function collectErrorTexts(
  value: unknown,
  prefix: string,
  rowName: string
): string[] {
  if (isNonEmptyString(value)) {
    return [`${prefix}${value.trim()}`];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item: unknown, index) =>
      isRecord(item)
        ? collectErrorTexts(item, `${prefix}${rowName} ${index + 1}: `, 'Item')
        : collectErrorTexts(item, prefix, rowName)
    );
  }

  if (!isRecord(value)) {
    return [];
  }

  return Object.entries(value).flatMap(([field, inner]) =>
    Array.isArray(inner) && inner.some(isRecord)
      ? collectErrorTexts(inner, prefix, toRowName(field))
      : collectErrorTexts(
          inner,
          field === 'non_field_errors' ? prefix : `${prefix}${field}: `,
          'Item'
        )
  );
}

// "rules" (security group rules) -> "Rule"; any other list -> "Item".
function toRowName(field: string): string {
  return field === 'rules' ? 'Rule' : 'Item';
}

function hideSecrets(text: string, secrets: string[]): string {
  return secrets
    .filter((secret) => secret.length > 0)
    .reduce(
      (masked, secret) => masked.split(secret).join(maskSecret(secret)),
      text
    );
}

// hideSecrets on every string inside an errors value, so services that read
// AppError.apiErrors never see the key or token either.
export function hideSecretsIn(value: unknown, secrets: string[]): unknown {
  if (typeof value === 'string') {
    return hideSecrets(value, secrets);
  }

  if (Array.isArray(value)) {
    return value.map((item: unknown) => hideSecretsIn(item, secrets));
  }

  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        hideSecretsIn(inner, secrets)
      ])
    );
  }

  return value;
}

function chooseFailureSuggestion(
  exitCode: ExitCode,
  status: number,
  forbiddenSuggestion: string | undefined,
  apiName: string
): string {
  if (status === 403 && forbiddenSuggestion !== undefined) {
    return forbiddenSuggestion;
  }

  return exitCode === EXIT_CODES.auth
    ? `Check the API key and token this command used, then run it again. E2E_API_KEY and E2E_AUTH_TOKEN, when set, are used instead of a saved profile unless --profile is passed. To save a new key and token, run \`${formatCliCommand(apiName === 'MyAccount' ? 'configure --platform myaccount' : 'configure')}\`.`
    : 'Check the request inputs and try again.';
}

function buildInvalidResponseDetails(input: FallbackApiErrorInput): string[] {
  const details = [
    `HTTP status: ${input.response.status} ${input.response.statusText}`,
    `Path: ${input.path}`,
    `Request URL: ${input.request_url}`
  ];

  if (input.bodyDetail !== undefined) {
    details.push(input.bodyDetail);
  }

  return details.map((line) => hideSecrets(line, input.secrets));
}

function extractFallbackApiMessage(payload: unknown): string | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  if (isNonEmptyString(payload.message)) {
    return payload.message.trim();
  }

  if (isNonEmptyString(payload.detail)) {
    return payload.detail.trim();
  }

  if (isNonEmptyString(payload.errors)) {
    return payload.errors.trim();
  }

  return undefined;
}

function extractFallbackApiDetails(payload: unknown): string[] {
  if (!isRecord(payload)) {
    return [];
  }

  const details: string[] = [];

  if (typeof payload.status_code === 'number') {
    details.push(`API status_code: ${payload.status_code}`);
  }

  if (typeof payload.code === 'number') {
    details.push(`API code: ${payload.code}`);
  }

  if (isNonEmptyString(payload.detail)) {
    details.push(`Detail: ${payload.detail.trim()}`);
  }

  if ('errors' in payload && payload.errors !== undefined) {
    details.push(
      `Errors: ${redactSecretJsonKeys(JSON.stringify(payload.errors))}`
    );
  }

  return details;
}

function hasCodeFailure(payload: Record<string, unknown>): boolean {
  return typeof payload.code === 'number' && payload.code >= 400;
}

function hasDetailMessage(payload: Record<string, unknown>): boolean {
  return isNonEmptyString(payload.detail);
}

function hasStatusCodeFailure(payload: Record<string, unknown>): boolean {
  return typeof payload.status_code === 'number' && payload.status_code >= 400;
}

// Exact JSON keys whose string value must never reach an error preview.
// `key`, `endpoint`, `bucket_url`, `code`, `secret` and env values are NOT
// here: `key` is a real API-key value the token-factory create prints, and the
// rest are not secrets. Matched as a whole key (the quote before the
// alternative binds it, so "api_key" never matches inside "read_only_api_key").
export const SECRET_JSON_KEYS = [
  'api_key',
  'read_only_api_key',
  'access_key',
  'auth_token',
  'password',
  'admin_password',
  'secret_key',
  'private_key',
  'init_script',
  'webhook_url',
  // A TIR alert group's Slack bot token.
  'token',
  // TIR integration tokens.
  'hugging_face_token',
  'github_token',
  'wandB_key'
] as const;

const SECRET_JSON_KEY_PATTERN = new RegExp(
  `("(?:${SECRET_JSON_KEYS.join('|')})"\\s*:\\s*")(?:[^"\\\\]|\\\\.)*"?`,
  'g'
);

// The value of every secret key in a JSON text, as [REDACTED].
function redactSecretJsonKeys(json: string): string {
  return json.replace(SECRET_JSON_KEY_PATTERN, '$1[REDACTED]"');
}

// A malformed JSON reply can be previewed, redacted; anything else (an HTML
// error page, a gateway banner, plain text) is replaced by one neutral line.
function describeResponseBody(value: string): string | undefined {
  const normalized = redactSecretJsonKeys(value).replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) {
    return undefined;
  }
  if (!/^[{[]/.test(normalized)) {
    return NON_JSON_RESPONSE_LINE;
  }
  return normalized.length <= 160
    ? `Response preview: ${normalized}`
    : `Response preview: ${normalized.slice(0, 157)}...`;
}
