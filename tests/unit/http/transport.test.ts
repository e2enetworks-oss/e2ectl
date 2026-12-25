import { AppError } from '../../../src/core/errors.js';
import {
  HttpTransport,
  SECRET_JSON_KEYS
} from '../../../src/http/transport.js';
import type { ApiEnvelope, FetchLike } from '../../../src/http/types.js';

const MYACCOUNT_BASE_URL = 'https://api.e2enetworks.com/myaccount/api/v1';

const projectContext = {
  missingContextSuggestion: 'Pass --project-id and --location.'
};

describe('HttpTransport', () => {
  const credentials = {
    api_key: 'api-key',
    auth_token: 'auth-token',
    project_id: '123',
    location: 'Delhi'
  };

  it('injects bearer auth and required query params', async () => {
    let seenInput = '';
    let seenInit: RequestInit | undefined;

    const fetchFn = vi.fn((input: string, init?: RequestInit) => {
      seenInput = input;
      seenInit = init;

      return Promise.resolve(
        createFetchResponse(
          envelope({
            ok: true
          })
        )
      );
    });

    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      projectContext,
      baseUrl: 'https://example.test/root',
      fetchFn
    });

    await transport.get<ApiEnvelope<{ ok: boolean }>>('/nodes/', {
      query: {
        page_no: '2'
      }
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(seenInput).toBe(
      'https://example.test/root/nodes/?apikey=api-key&project_id=123&location=Delhi&page_no=2'
    );
    expect(seenInit?.headers).toMatchObject({
      Authorization: 'Bearer auth-token'
    });
  });

  it('never adds project context when the API does not use it', async () => {
    let seenInput = '';
    const fetchFn = vi.fn((input: string) => {
      seenInput = input;
      return Promise.resolve(createFetchResponse(envelope({ ok: true })));
    });
    const transport = new HttpTransport(credentials, {
      apiName: 'TIR',
      baseUrl: 'https://example.test/root',
      fetchFn
    });

    await transport.get('/teams/');

    expect(seenInput).toBe('https://example.test/root/teams/?apikey=api-key');
  });

  it('omits project context when explicitly requested', async () => {
    let seenInput = '';

    const fetchFn = vi.fn((input: string) => {
      seenInput = input;

      return Promise.resolve(
        createFetchResponse(
          envelope({
            valid: true
          })
        )
      );
    });

    const transport = new HttpTransport(
      {
        api_key: 'api-key',
        auth_token: 'auth-token'
      },
      {
        apiName: 'MyAccount',
        projectContext,
        baseUrl: 'https://example.test/',
        fetchFn
      }
    );

    await transport.get<ApiEnvelope<{ valid: boolean }>>('/iam/multi-crn/', {
      includeProjectContext: false
    });

    expect(seenInput).toBe(
      'https://example.test/iam/multi-crn/?apikey=api-key'
    );
  });

  it('fails early when a project-scoped request has no resolved context', async () => {
    const transport = new HttpTransport(
      {
        api_key: 'api-key',
        auth_token: 'auth-token'
      },
      {
        apiName: 'MyAccount',
        baseUrl: MYACCOUNT_BASE_URL,
        projectContext,
        fetchFn: vi.fn()
      }
    );

    await expect(
      transport.get<ApiEnvelope<{ ok: boolean }>>('/nodes/')
    ).rejects.toThrow(/project context is required/i);
  });

  it('sends the account under its own query name when the platform asks for it', async () => {
    let seenInput = '';
    const transport = new HttpTransport(
      { ...credentials, account_id: '77' },
      {
        apiName: 'TIR',
        baseUrl: 'https://example.test/gpu',
        projectContext: { ...projectContext, accountParameter: 'active_iam' },
        fetchFn: (input: string) => {
          seenInput = input;
          return Promise.resolve(createFetchResponse(envelope({ ok: true })));
        }
      }
    );

    await transport.get<ApiEnvelope<{ ok: boolean }>>('/plans/');

    expect(seenInput).toBe(
      'https://example.test/gpu/plans/?apikey=api-key&active_iam=77&project_id=123&location=Delhi'
    );
  });

  it('fails early when the platform needs an account and the credentials have none', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'TIR',
      baseUrl: 'https://example.test/gpu',
      projectContext: { ...projectContext, accountParameter: 'active_iam' },
      fetchFn: vi.fn()
    });

    await expect(
      transport.get<ApiEnvelope<{ ok: boolean }>>('/plans/')
    ).rejects.toThrow(/project context is required/i);
  });

  it('gives the platform next step for a 403 and the key check for a 401', async () => {
    const failWith = (status: number): HttpTransport =>
      new HttpTransport(credentials, {
        apiName: 'TIR',
        baseUrl: 'https://example.test/gpu',
        forbiddenSuggestion: 'Check the TIR account and project.',
        fetchFn: () =>
          Promise.resolve(
            createFetchResponse(undefined, {
              ok: false,
              status,
              statusText: 'Refused',
              json: () => Promise.resolve({ message: 'Forbidden' })
            })
          )
      });

    await expect(failWith(403).get('/plans/')).rejects.toMatchObject({
      suggestion: 'Check the TIR account and project.'
    });
    await expect(failWith(401).get('/plans/')).rejects.toMatchObject({
      suggestion:
        'Check the API key and token this command used, then run it again. E2E_API_KEY and E2E_AUTH_TOKEN, when set, are used instead of a saved profile unless --profile is passed. To save a new key and token, run `e2ectl configure`.'
    });
  });

  it('serializes JSON bodies for POST requests', async () => {
    let seenInput = '';
    let seenInit: RequestInit | undefined;

    const fetchFn = vi.fn((input: string, init?: RequestInit) => {
      seenInput = input;
      seenInit = init;

      return Promise.resolve(createFetchResponse(envelope({ ok: true })));
    });

    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      projectContext,
      baseUrl: 'https://example.test/',
      fetchFn
    });

    await transport.post<ApiEnvelope<{ ok: boolean }>>('/nodes/', {
      body: {
        image: 'Ubuntu-24.04-Distro',
        name: 'node-a',
        plan: 'plan-123'
      }
    });

    expect(seenInput).toBe(
      'https://example.test/nodes/?apikey=api-key&project_id=123&location=Delhi'
    );
    expect(seenInit?.method).toBe('POST');
    expect(seenInit?.headers).toMatchObject({
      Authorization: 'Bearer auth-token',
      'Content-Type': 'application/json'
    });
    expect(seenInit?.body).toBe(
      JSON.stringify({
        image: 'Ubuntu-24.04-Distro',
        name: 'node-a',
        plan: 'plan-123'
      })
    );
  });

  it('raises a CLI error when the API envelope indicates failure', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(
            envelope(
              {},
              {
                code: 401,
                errors: {
                  auth: ['invalid']
                },
                message: 'Unauthorized'
              }
            )
          )
        )
    });

    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/iam/multi-crn/', {
        includeProjectContext: false
      })
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/iam/multi-crn/', {
        includeProjectContext: false
      })
    ).rejects.toThrow('MyAccount API request failed: auth: invalid');
  });

  it('raises a CLI error when the response is malformed', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse({
            message: 'missing fields'
          })
        )
    });

    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/iam/multi-crn/', {
        includeProjectContext: false
      })
    ).rejects.toThrow(/unexpected response shape/i);
  });

  // The same JSON comes back on every retry, so the next step is not retry.
  it('does not suggest a retry for JSON in an unexpected shape', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () => Promise.resolve(createFetchResponse({ logs: [] }))
    });
    const retryText = /^Retry the command/;

    const plain = await transport
      .get('/nodes/')
      .catch((error: unknown) => error);
    expect(plain).toMatchObject({
      code: 'INVALID_API_RESPONSE',
      exitCode: 1,
      suggestion: expect.stringContaining('Retrying will not help')
    });
    expect((plain as { suggestion: string }).suggestion).not.toMatch(retryText);

    const parsed = await transport
      .get('/nodes/', {
        parseResponse: () => {
          throw new Error('Expected a logs list.');
        }
      })
      .catch((error: unknown) => error);
    expect(parsed).toMatchObject({
      code: 'INVALID_API_RESPONSE',
      exitCode: 1,
      suggestion: expect.stringContaining('Retrying will not help')
    });
  });

  it('retries GET once on retryable 5xx responses and succeeds', async () => {
    vi.useFakeTimers();

    const fetchFn = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        createFetchResponse(undefined, {
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          json: () =>
            Promise.resolve({
              message: 'Temporary upstream issue'
            })
        })
      )
      .mockResolvedValueOnce(
        createFetchResponse(
          envelope({
            ok: true
          })
        )
      );

    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn
    });

    const request = transport.get<ApiEnvelope<{ ok: boolean }>>(
      '/iam/multi-crn/',
      {
        includeProjectContext: false
      }
    );

    await vi.advanceTimersByTimeAsync(250);

    await expect(request).resolves.toEqual(
      envelope({
        ok: true
      })
    );
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('retries GET once on network failures and succeeds', async () => {
    vi.useFakeTimers();

    const fetchFn = vi
      .fn<FetchLike>()
      .mockRejectedValueOnce(new Error('network failure'))
      .mockResolvedValueOnce(
        createFetchResponse(
          envelope({
            ok: true
          })
        )
      );

    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn
    });

    const request = transport.get<ApiEnvelope<{ ok: boolean }>>(
      '/iam/multi-crn/',
      {
        includeProjectContext: false
      }
    );

    await vi.advanceTimersByTimeAsync(250);

    await expect(request).resolves.toEqual(
      envelope({
        ok: true
      })
    );
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('extracts a DRF-style detail message from failed API responses', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            ok: false,
            status: 401,
            statusText: 'Unauthorized',
            json: () =>
              Promise.resolve({
                detail: 'Authentication credentials were not provided.'
              })
          })
        )
    });

    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/iam/multi-crn/', {
        includeProjectContext: false
      })
    ).rejects.toThrow(/Authentication credentials were not provided/i);
  });

  it.each([401, 403])(
    'does not retry GET requests on %s auth failures',
    async (status) => {
      const fetchFn = vi.fn<FetchLike>(() =>
        Promise.resolve(
          createFetchResponse(undefined, {
            ok: false,
            status,
            statusText: status === 401 ? 'Unauthorized' : 'Forbidden',
            json: () =>
              Promise.resolve({
                detail: 'Authentication credentials were not provided.'
              })
          })
        )
      );

      const transport = new HttpTransport(credentials, {
        apiName: 'MyAccount',
        baseUrl: MYACCOUNT_BASE_URL,
        projectContext,
        fetchFn
      });

      await expect(
        transport.get<ApiEnvelope<Record<string, never>>>('/iam/multi-crn/', {
          includeProjectContext: false
        })
      ).rejects.toThrow(/Authentication credentials were not provided/i);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    }
  );

  it('extracts message and status_code from non-envelope API failures', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            ok: false,
            status: 400,
            statusText: 'Bad Request',
            json: () =>
              Promise.resolve({
                status_code: 400,
                message: 'Project not found'
              })
          })
        )
    });

    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/iam/multi-crn/', {
        includeProjectContext: false
      })
    ).rejects.toThrow(/Project not found/i);
  });

  it('treats a 200 response with errors=true as an API failure', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () =>
              Promise.resolve({
                errors: true,
                message: 'Validation failed'
              })
          })
        )
    });

    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/iam/multi-crn/', {
        includeProjectContext: false
      })
    ).rejects.toThrow(/Validation failed/i);
  });

  it('does not retry POST requests on retryable 5xx responses', async () => {
    const fetchFn = vi.fn<FetchLike>(() =>
      Promise.resolve(
        createFetchResponse(undefined, {
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          json: () =>
            Promise.resolve({
              message: 'Temporary upstream issue'
            })
        })
      )
    );

    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn
    });

    await expect(
      transport.post<ApiEnvelope<Record<string, never>>>('/nodes/', {
        body: {
          name: 'node-a'
        }
      })
    ).rejects.toThrow(/Temporary upstream issue/i);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('redacts apikey values from request-url error details', async () => {
    vi.useFakeTimers();

    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () => Promise.reject(new Error('socket hang up'))
    });

    const request =
      transport.get<ApiEnvelope<Record<string, never>>>('/nodes/');
    const errorPromise = request.catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(250);

    const error = await errorPromise;

    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;

    expect(appError.details.join('\n')).toContain('Request URL: ');
    expect(appError.details.join('\n')).toContain('apikey=%5BREDACTED%5D');
    expect(appError.details.join('\n')).not.toContain('apikey=api-key');
  });

  it('describes a non-json failed response without echoing its body', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            ok: false,
            status: 502,
            statusText: 'Bad Gateway',
            json: () => Promise.reject(new SyntaxError('Unexpected token <')),
            text: () =>
              Promise.resolve('<html><body>502 Bad Gateway</body></html>')
          })
        )
    });

    let details: string[] = [];
    try {
      await transport.get<ApiEnvelope<Record<string, never>>>(
        '/iam/multi-crn/',
        { includeProjectContext: false }
      );
    } catch (error: unknown) {
      details = (error as AppError).details;
    }

    expect(details).toEqual(
      expect.arrayContaining([
        expect.stringContaining('HTTP status: 502 Bad Gateway'),
        'The API returned a non-JSON error page.'
      ])
    );
    expect(details.join('\n')).not.toContain('<html>');
  });

  // A DELETE that hits a rate limit or server error may still have gone
  // through, so it exits 1, not the "safe to retry" 5 a GET gets.
  it.each([
    [
      412,
      'Precondition Failed',
      { message: 'Precondition Failed', errors: 'Node not found.' },
      1,
      'Node not found.'
    ],
    [
      400,
      'Bad Request',
      { message: 'Bad Request', errors: {} },
      1,
      'Bad Request'
    ],
    [
      404,
      'Not Found',
      { message: 'No client found for API Key api-key' },
      3,
      'No client found for API Key ****-key'
    ],
    [429, 'Too Many Requests', { message: 'Slow down' }, 1, 'Slow down'],
    [502, 'Bad Gateway', { message: 'Upstream down' }, 1, 'Upstream down']
  ])(
    'turns a %s reply to a DELETE into exit %s with a useful message',
    async (status, statusText, payload, exitCode, message) => {
      const transport = new HttpTransport(credentials, {
        apiName: 'MyAccount',
        baseUrl: MYACCOUNT_BASE_URL,
        projectContext,
        fetchFn: () =>
          Promise.resolve(
            createFetchResponse(payload, { ok: false, status, statusText })
          )
      });

      const error = await transport
        .request({ method: 'DELETE', path: '/nodes/1/' })
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({
        exitCode,
        message: `MyAccount API request failed: ${message}`
      });
      expect(JSON.stringify(error)).not.toContain('api-key"');
    }
  );

  it('names the key variables and e2ectl configure whenever the key is refused', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(
            { message: 'No client found for API Key api-key' },
            { ok: false, status: 404, statusText: 'Not Found' }
          )
        )
    });

    const error = await transport
      .request({ method: 'GET', path: '/nodes/' })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ exitCode: 3 });
    expect((error as AppError).suggestion).toContain('E2E_API_KEY');
    expect((error as AppError).suggestion).toContain(
      'run `e2ectl configure --platform myaccount`'
    );
  });

  it.each([
    ['GET', 5],
    ['POST', 1]
  ] as const)(
    'gives a %s that hits a server error exit %s',
    async (method, exitCode) => {
      const transport = new HttpTransport(credentials, {
        apiName: 'MyAccount',
        baseUrl: MYACCOUNT_BASE_URL,
        projectContext,
        fetchFn: () =>
          Promise.resolve(
            createFetchResponse(
              { message: 'Upstream down' },
              { ok: false, status: 503, statusText: 'Service Unavailable' }
            )
          )
      });

      const error = await transport
        .request({ method, path: '/nodes/' })
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ exitCode });
    }
  );

  it('does not ask to check first when a POST was rate limited', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(
            { message: 'Slow down' },
            { ok: false, status: 429, statusText: 'Too Many Requests' }
          )
        )
    });

    const error = await transport
      .request({ method: 'POST', path: '/nodes/', body: {} })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ exitCode: 1 });
    expect((error as { suggestion: string }).suggestion).not.toContain(
      'may have gone through'
    );
  });

  it('gives a POST that times out exit 1 and says to check before retrying', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.reject(
          Object.assign(new Error('aborted'), { name: 'AbortError' })
        )
    });

    const error = await transport
      .request({ method: 'POST', path: '/nodes/', body: {} })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'API_TIMEOUT',
      exitCode: 1,
      suggestion: expect.stringContaining('may have gone through')
    });
  });

  it('aborts a GET that runs past the timeout, tries it once more, then exits 5', async () => {
    const fetchFn = vi.fn(
      (_input: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        })
    );
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn,
      timeoutMs: 5
    });

    const error = await transport
      .get('/nodes/')
      .catch((caught: unknown) => caught);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: 'API_TIMEOUT',
      details: [
        'Timed out after 5ms',
        `Request URL: ${MYACCOUNT_BASE_URL}/nodes/?apikey=%5BREDACTED%5D&project_id=123&location=Delhi`
      ],
      exitCode: 5,
      suggestion: expect.stringContaining('E2E did not answer in time.')
    });
  });

  it('treats a 403 as a refused account or project, not a refused key, when the platform says so', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'TIR',
      baseUrl: MYACCOUNT_BASE_URL,
      forbiddenSuggestion: 'Check the TIR account and project.',
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(
            { message: 'Forbidden' },
            { ok: false, status: 403, statusText: 'Forbidden' }
          )
        )
    });

    const error = await transport
      .get('/teams/')
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      exitCode: 1,
      suggestion: 'Check the TIR account and project.'
    });
  });

  it('hides the key and token in an unexpected 200 reply', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            ok: true,
            status: 200,
            statusText: 'OK',
            json: () => Promise.reject(new SyntaxError('Unexpected token <')),
            text: () =>
              Promise.resolve(
                `<html>key ${credentials.api_key} token ${credentials.auth_token}</html>`
              )
          })
        )
    });

    const error = await transport
      .get('/nodes/')
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'INVALID_API_RESPONSE' });
    const text = JSON.stringify(error);
    expect(text).not.toContain(credentials.api_key);
    expect(text).not.toContain(credentials.auth_token);
  });

  it('hides secret keys in a response preview and keeps the HTTP status', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            ok: false,
            status: 500,
            statusText: 'Server Error',
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () =>
              Promise.resolve('[{"access_key":"AK1","secret_key":"TOPSECRET"')
          })
        )
    });

    const error = await transport
      .get('/storage/core/list/users/')
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ httpStatus: 500 });
    expect(JSON.stringify(error)).not.toContain('TOPSECRET');
    expect((error as { details: string[] }).details.join('\n')).toContain(
      '"secret_key":"[REDACTED]"'
    );
  });

  it('hides API keys and tokens in the preview of an unreadable 200 reply', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () =>
              Promise.resolve(
                '{"data":[{"api_key":"live-key-value","auth_token":"live-token-value"'
              )
          })
        )
    });

    const error = await transport
      .get('/api/tokens/')
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'INVALID_API_RESPONSE' });
    const { details, message } = error as {
      details: string[];
      message: string;
    };
    const text = [message, ...details].join('\n');
    expect(text).toContain('"api_key":"[REDACTED]"');
    expect(text).not.toContain('live-key-value');
    expect(text).not.toContain('live-token-value');
  });

  it('redacts a password, even when the body is cut off inside it', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () =>
              Promise.resolve('{"data":{"username":"u1","password":"live-pass')
          })
        )
    });

    const error = await transport
      .get('/api/registry/')
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'INVALID_API_RESPONSE' });
    const { details, message } = error as {
      details: string[];
      message: string;
    };
    const text = [message, ...details].join('\n');
    expect(text).toContain('"password":"[REDACTED]"');
    expect(text).not.toContain('live-pass');
  });

  it.each(SECRET_JSON_KEYS)(
    'redacts the %s key in an unreadable reply',
    async (key) => {
      const transport = new HttpTransport(credentials, {
        apiName: 'MyAccount',
        baseUrl: MYACCOUNT_BASE_URL,
        projectContext,
        fetchFn: () =>
          Promise.resolve(
            createFetchResponse(undefined, {
              json: () => Promise.reject(new SyntaxError('Unexpected end')),
              text: () => Promise.resolve(`{"data":{"${key}":"secret-value"}}`)
            })
          )
      });

      const error = await transport
        .get('/api/tokens/')
        .catch((caught: unknown) => caught);

      const text = previewText(error);
      expect(text).toContain(`"${key}":"[REDACTED]"`);
      expect(text).not.toContain('secret-value');
    }
  );

  it('lists the TIR integration token keys as secrets', () => {
    expect(SECRET_JSON_KEYS).toEqual(
      expect.arrayContaining([
        'hugging_face_token',
        'github_token',
        'wandB_key'
      ])
    );
  });

  it('lists the Slack bot token key of an alert group as a secret', () => {
    expect(SECRET_JSON_KEYS).toContain('token');
  });

  it('redacts an alert-group webhook URL in an unreadable reply', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () =>
              Promise.resolve(
                '{"data":{"config":{"mode":"webhook","webhook_url":"https://hooks.example.test/T000/B000/secret"}}}'
              )
          })
        )
    });

    const error = await transport
      .get('/alert-groups/')
      .catch((caught: unknown) => caught);

    const text = previewText(error);
    expect(text).toContain('"webhook_url":"[REDACTED]"');
    expect(text).not.toContain('hooks.example.test');
  });

  it('redacts a nested secret and an init_script with escapes', async () => {
    const body = JSON.stringify({
      data: {
        credentials: { access_key: 'AK1', secret_key: 'TOPSECRET' },
        init_script: 'echo "hi"\nnext'
      }
    });
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () => Promise.resolve(body)
          })
        )
    });

    const error = await transport
      .get('/api/tokens/')
      .catch((caught: unknown) => caught);

    const text = previewText(error);
    expect(text).not.toContain('AK1');
    expect(text).not.toContain('TOPSECRET');
    expect(text).not.toContain('echo');
    expect(text).toContain('"access_key":"[REDACTED]"');
    expect(text).toContain('"secret_key":"[REDACTED]"');
    expect(text).toContain('"init_script":"[REDACTED]"');
  });

  it('redacts an init_script whose value has an escaped quote and a newline', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () =>
              Promise.resolve('{"data":{"init_script":"echo \\"hi\\"\\nnext"}}')
          })
        )
    });

    const error = await transport
      .get('/api/tokens/')
      .catch((caught: unknown) => caught);

    const text = previewText(error);
    expect(text).toContain('"init_script":"[REDACTED]"');
    expect(text).not.toContain('echo');
  });

  it('redacts read_only_api_key as itself, not as part of api_key', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () =>
              Promise.resolve('{"data":{"read_only_api_key":"ro-value"}}')
          })
        )
    });

    const error = await transport
      .get('/api/tokens/')
      .catch((caught: unknown) => caught);

    expect(previewText(error)).toContain('"read_only_api_key":"[REDACTED]"');
  });

  it('leaves keys that are not secrets readable', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () =>
              Promise.resolve(
                '{"data":{"key":"K1","endpoint":"https://x.test","bucket_url":"s3://b","code":"C1","secret":"S1","env_variables":{"TOKEN":"visible"}}}'
              )
          })
        )
    });

    const error = await transport
      .get('/api/tokens/')
      .catch((caught: unknown) => caught);

    const text = previewText(error);
    expect(text).toContain('"key":"K1"');
    expect(text).toContain('"endpoint":"https://x.test"');
    expect(text).toContain('"bucket_url":"s3://b"');
    expect(text).toContain('"code":"C1"');
    expect(text).toContain('"secret":"S1"');
    expect(text).toContain('"TOKEN":"visible"');
  });

  it('keeps redacting a MyAccount EOS failure body as before', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            ok: false,
            status: 500,
            statusText: 'Server Error',
            json: () => Promise.reject(new SyntaxError('Unexpected end')),
            text: () =>
              Promise.resolve(
                '[{"api_key":"live-key","display":"shown","access_key":"AK1"'
              )
          })
        )
    });

    const error = await transport
      .get('/storage/core/list/users/')
      .catch((caught: unknown) => caught);

    const text = previewText(error);
    expect(text).toContain('"api_key":"[REDACTED]"');
    expect(text).toContain('"display":"shown"');
    expect(text).toContain('"access_key":"[REDACTED]"');
    expect(text).not.toContain('live-key');
    expect(text).not.toContain('AK1');
  });

  it('wraps network failures in an actionable CLI error', async () => {
    vi.useFakeTimers();

    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () => Promise.reject(new Error('network failure'))
    });

    const request = transport.get<ApiEnvelope<Record<string, never>>>(
      '/iam/multi-crn/',
      {
        includeProjectContext: false
      }
    );
    const assertion = expect(request).rejects.toThrow(
      /could not be completed/i
    );

    await vi.advanceTimersByTimeAsync(250);

    await assertion;
  });

  it('supports endpoint-specific success parsing for future non-envelope domains', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse({
            items: [
              {
                id: 'vol-1',
                name: 'primary-volume'
              }
            ]
          })
        )
    });

    const result = await transport.get<Array<{ id: string; name: string }>>(
      '/volumes/',
      {
        parseResponse: (payload) => {
          if (!isRecord(payload) || !isNamedItemArray(payload.items)) {
            throw new Error('Expected an items array with id/name entries.');
          }

          return payload.items;
        }
      }
    );

    expect(result).toEqual([
      {
        id: 'vol-1',
        name: 'primary-volume'
      }
    ]);
  });

  it('supports the DELETE convenience helper and explicit request methods', async () => {
    const fetchFn = vi.fn<FetchLike>(() =>
      Promise.resolve(
        createFetchResponse(
          envelope({
            deleted: true
          })
        )
      )
    );
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn
    });

    const deleteResult =
      await transport.delete<ApiEnvelope<{ deleted: boolean }>>('/volumes/22/');
    const putResult = await transport.request<
      ApiEnvelope<{ deleted: boolean }>
    >({
      method: 'PUT',
      path: '/volumes/22/'
    });

    expect(deleteResult.data).toEqual({ deleted: true });
    expect(putResult.data).toEqual({ deleted: true });
    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      'https://api.e2enetworks.com/myaccount/api/v1/volumes/22/?apikey=api-key&project_id=123&location=Delhi',
      expect.objectContaining({
        method: 'DELETE'
      })
    );
    expect(fetchFn).toHaveBeenNthCalledWith(
      2,
      'https://api.e2enetworks.com/myaccount/api/v1/volumes/22/?apikey=api-key&project_id=123&location=Delhi',
      expect.objectContaining({
        method: 'PUT'
      })
    );
  });

  it('does not retry POST requests when they fail with an abort timeout', async () => {
    const abortError = Object.assign(new Error('aborted'), {
      name: 'AbortError'
    });
    const fetchFn = vi.fn<FetchLike>(() => Promise.reject(abortError));
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn
    });

    await expect(
      transport.post<ApiEnvelope<Record<string, never>>>('/nodes/', {
        body: {
          name: 'node-a'
        }
      })
    ).rejects.toMatchObject({
      code: 'API_TIMEOUT',
      details: expect.arrayContaining([
        expect.stringContaining(
          'Request URL: https://api.e2enetworks.com/myaccount/api/v1/nodes/'
        )
      ])
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('does not retry POST requests when they fail with a network error', async () => {
    const fetchFn = vi.fn<FetchLike>(() =>
      Promise.reject(new Error('socket hang up'))
    );
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn
    });

    await expect(
      transport.post<ApiEnvelope<Record<string, never>>>('/nodes/', {
        body: {
          name: 'node-a'
        }
      })
    ).rejects.toMatchObject({
      code: 'API_NETWORK_ERROR',
      details: expect.arrayContaining([
        expect.stringContaining('Reason: socket hang up')
      ])
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('turns empty text bodies into invalid-response errors', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            text: () => Promise.resolve('   ')
          })
        )
    });

    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/iam/multi-crn/', {
        includeProjectContext: false
      })
    ).rejects.toMatchObject({
      code: 'INVALID_API_RESPONSE'
    });
  });

  it('never echoes a long non-json response body in fallback API errors', async () => {
    const body = `${'X'.repeat(170)} end`;
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            ok: false,
            status: 502,
            statusText: 'Bad Gateway',
            json: () => Promise.reject(new SyntaxError('Unexpected token <')),
            text: () => Promise.resolve(body)
          })
        )
    });

    let details: string[] = [];
    try {
      await transport.get<ApiEnvelope<Record<string, never>>>(
        '/iam/multi-crn/',
        { includeProjectContext: false }
      );
    } catch (error: unknown) {
      details = (error as AppError).details;
    }

    expect(details).toContain('The API returned a non-JSON error page.');
    expect(details.join('\n')).not.toContain('XXXX');
  });

  it('uses parser errors to explain invalid custom success parsing', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse({
            items: []
          })
        )
    });

    await expect(
      transport.get('/volumes/', {
        parseResponse: () => {
          throw new Error('Expected at least one item.');
        }
      })
    ).rejects.toMatchObject({
      code: 'INVALID_API_RESPONSE',
      details: expect.arrayContaining(['Reason: Expected at least one item.'])
    });

    await expect(
      transport.get('/volumes/', {
        parseResponse: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'broken-parser';
        }
      })
    ).rejects.toMatchObject({
      code: 'INVALID_API_RESPONSE'
    });
  });

  it('treats status_code failures with string errors as actionable API failures', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () =>
              Promise.resolve({
                errors: 'Node quota reached',
                status_code: 429
              }),
            status: 429,
            statusText: 'Too Many Requests'
          })
        )
    });

    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/nodes/')
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      details: expect.arrayContaining([
        'API status_code: 429',
        'Errors: "Node quota reached"'
      ]),
      message: 'MyAccount API request failed: Node quota reached'
    });
  });

  it('reports an unreadable reply without echoing the parser when text() is unavailable', async () => {
    const transport = new HttpTransport(credentials, {
      apiName: 'MyAccount',
      baseUrl: MYACCOUNT_BASE_URL,
      projectContext,
      fetchFn: () =>
        Promise.resolve(
          createFetchResponse(undefined, {
            json: () =>
              Promise.reject(new SyntaxError('Unexpected end of JSON'))
          })
        )
    });

    await expect(
      transport.get<ApiEnvelope<Record<string, never>>>('/nodes/')
    ).rejects.toMatchObject({
      code: 'INVALID_API_RESPONSE',
      details: expect.arrayContaining(['HTTP status: 200 OK'])
    });
  });

  describe('API error text', () => {
    function failingTransport(
      payload: unknown,
      status: number,
      statusText: string,
      apiName = 'MyAccount'
    ): HttpTransport {
      return new HttpTransport(credentials, {
        apiName,
        baseUrl: MYACCOUNT_BASE_URL,
        projectContext,
        fetchFn: () =>
          Promise.resolve(
            createFetchResponse(payload, { ok: false, status, statusText })
          )
      });
    }

    async function failure(transport: HttpTransport): Promise<AppError> {
      const error: unknown = await transport
        .request({ method: 'DELETE', path: '/things/7/' })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AppError);
      return error as AppError;
    }

    it('uses a string errors when a 404 only says "Bad Request"', async () => {
      const error = await failure(
        failingTransport(
          {
            code: 404,
            data: {},
            errors: 'Notebook not found',
            message: 'Bad Request'
          },
          404,
          'Not Found',
          'TIR'
        )
      );

      expect(error.message).toBe('TIR API request failed: Notebook not found');
      expect(error.apiErrors).toBe('Notebook not found');
      expect(error.httpStatus).toBe(404);
    });

    it('flattens a field-error dict when the message is a reason phrase', async () => {
      const errors = {
        cidr: ['Enter a valid CIDR.'],
        name: ['This field is required.', 'Too short.']
      };
      const error = await failure(
        failingTransport(
          { code: 400, data: {}, errors, message: 'Bad Request' },
          400,
          'Bad Request'
        )
      );

      expect(error.message).toBe(
        'MyAccount API request failed: cidr: Enter a valid CIDR.; name: This field is required.; name: Too short.'
      );
      expect(error.apiErrors).toEqual(errors);
    });

    it('reads the failed field of a bundled edit reply', async () => {
      const error = await failure(
        failingTransport(
          {
            code: 400,
            results: {
              disk_size: {
                code: 400,
                data: {},
                errors: 'Disk size can only be increased.',
                message: 'Bad Request'
              }
            },
            updated: ['disk_size']
          },
          400,
          'Bad Request'
        )
      );

      expect(error.message).toBe(
        'MyAccount API request failed: Disk size can only be increased.'
      );
    });

    it('flattens a bare field-error body instead of "Unexpected API error"', async () => {
      const body = {
        non_field_errors: ['Subnet is busy.'],
        vpc_id: ['Invalid pk "9" - object does not exist.']
      };
      const error = await failure(failingTransport(body, 400, 'Bad Request'));

      expect(error.message).toBe(
        'MyAccount API request failed: Subnet is busy.; vpc_id: Invalid pk "9" - object does not exist.'
      );
      expect(error.apiErrors).toEqual(body);
    });

    it.each([
      [
        'an echoed resource',
        {
          id: 42,
          note: 'Already owned.',
          owner: { email: 'someone@example.com', phone: '+919999900000' }
        },
        409,
        'Conflict'
      ],
      [
        'a gateway error',
        {
          error: 'Internal Server Error',
          path: '/api/v1/things',
          timestamp: '2026-12-07T10:00:00Z'
        },
        500,
        'Internal Server Error'
      ]
    ])(
      'keeps "Unexpected API error" for %s with no envelope',
      async (_name, body, status, statusText) => {
        const error = await failure(failingTransport(body, status, statusText));

        expect(error.message).toBe(
          'MyAccount API request failed: Unexpected API error'
        );
        expect(error.apiErrors).toBeUndefined();
        expect(JSON.stringify(error)).not.toMatch(
          /someone@example\.com|\+919999900000/
        );
      }
    );

    it('keeps a MyAccount 403 with a dict errors an auth failure (exit 3)', async () => {
      const error = await failure(
        failingTransport(
          {
            code: 403,
            data: {},
            errors: { detail: ['Forbidden.'] },
            message: 'Forbidden'
          },
          403,
          'Forbidden'
        )
      );

      expect(error.exitCode).toBe(3);
      expect(error.suggestion).toBe(
        'Check the API key and token this command used, then run it again. E2E_API_KEY and E2E_AUTH_TOKEN, when set, are used instead of a saved profile unless --profile is passed. To save a new key and token, run `e2ectl configure --platform myaccount`.'
      );
    });

    it('numbers the rows of a list of row errors', async () => {
      const error = await failure(
        failingTransport(
          {
            code: 400,
            data: {},
            errors: { rules: [{}, { port_range: ['Invalid port.'] }] },
            message: 'Bad Request'
          },
          400,
          'Bad Request'
        )
      );

      expect(error.message).toBe(
        'MyAccount API request failed: Rule 2: port_range: Invalid port.'
      );
    });

    it('calls the rows of any other list "Item"', async () => {
      const error = await failure(
        failingTransport(
          {
            code: 400,
            data: {},
            errors: { addresses: [{}, { ip: ['Invalid.'] }] },
            message: 'Bad Request'
          },
          400,
          'Bad Request'
        )
      );

      expect(error.message).toBe(
        'MyAccount API request failed: Item 2: ip: Invalid.'
      );
    });

    it('keeps a message that says more than a reason phrase', async () => {
      const error = await failure(
        failingTransport(
          {
            code: 400,
            data: {},
            errors: { name: ['taken'] },
            message: 'Node name already exists'
          },
          400,
          'Bad Request'
        )
      );

      // MyAccount replies with a real message read exactly as before.
      expect(error.message).toBe(
        'MyAccount API request failed: Node name already exists'
      );
      expect(error.details).toContain('Errors: {"name":["taken"]}');
      expect(error.code).toBe('API_REQUEST_FAILED');
    });

    it('hides the key and token inside the errors it hands on', async () => {
      const error = await failure(
        failingTransport(
          {
            code: 400,
            data: {},
            errors: {
              token: ['auth-token is invalid'],
              rows: [{ key: 'api-key' }]
            },
            message: 'Bad Request'
          },
          400,
          'Bad Request'
        )
      );

      expect(error.apiErrors).toEqual({
        rows: [{ key: '****-key' }],
        token: ['****oken is invalid']
      });
      expect(JSON.stringify(error)).not.toMatch(/auth-token|api-key/);
      expect(error.message).not.toMatch(/auth-token|api-key/);
    });

    it('redacts secret keys in the errors detail', async () => {
      const error = await failure(
        failingTransport(
          {
            code: 400,
            data: {},
            errors: {
              integration_details: { hugging_face_token: 'hf_FAKEtoken0123' },
              name: ['taken']
            },
            message: 'Bad Request'
          },
          400,
          'Bad Request'
        )
      );

      expect(error.details).toContain(
        'Errors: {"integration_details":{"hugging_face_token":"[REDACTED]"},"name":["taken"]}'
      );
      expect(error.details.join('\n')).not.toContain('hf_FAKEtoken0123');
    });

    it('keeps a reason phrase when errors has no text', async () => {
      const error = await failure(
        failingTransport(
          { code: 400, data: {}, errors: {}, message: 'Bad Request' },
          400,
          'Bad Request'
        )
      );

      expect(error.message).toBe('MyAccount API request failed: Bad Request');
      expect(error.apiErrors).toEqual({});
    });
  });

  describe('mapError', () => {
    it('is called once with the final failure and the method', async () => {
      vi.useFakeTimers();
      const mapError = vi.fn(
        (error: AppError, _method: string, _sent: boolean) =>
          new AppError('mapped', { cause: error, code: 'MAPPED' })
      );
      const fetchFn = vi.fn<FetchLike>(() =>
        Promise.resolve(
          createFetchResponse(
            { message: 'Upstream down' },
            { ok: false, status: 503, statusText: 'Service Unavailable' }
          )
        )
      );
      const transport = new HttpTransport(credentials, {
        apiName: 'TIR',
        baseUrl: MYACCOUNT_BASE_URL,
        fetchFn,
        mapError
      });

      const pending = transport
        .get('/things/')
        .catch((caught: unknown) => caught);
      await vi.runAllTimersAsync();

      await expect(pending).resolves.toMatchObject({ code: 'MAPPED' });
      expect(fetchFn).toHaveBeenCalledTimes(2);
      expect(mapError).toHaveBeenCalledTimes(1);
      expect(mapError.mock.calls[0]?.[1]).toBe('GET');
      expect(mapError.mock.calls[0]?.[2]).toBe(false);
    });

    it.each([
      [undefined, true],
      [false, false]
    ])(
      'tells it whether project context was sent (includeProjectContext: %s)',
      async (includeProjectContext, sent) => {
        const mapError = vi.fn(
          (error: AppError, _method: string, _sent: boolean) => error
        );
        const transport = new HttpTransport(credentials, {
          apiName: 'TIR',
          baseUrl: MYACCOUNT_BASE_URL,
          fetchFn: () =>
            Promise.resolve(
              createFetchResponse(
                { message: 'No' },
                { ok: false, status: 400, statusText: 'Bad Request' }
              )
            ),
          mapError,
          projectContext
        });

        await transport
          .post('/things/', {
            ...(includeProjectContext === undefined
              ? {}
              : { includeProjectContext })
          })
          .catch(() => undefined);

        expect(mapError.mock.calls[0]?.[2]).toBe(sent);
      }
    );

    it('is not called for a success', async () => {
      const mapError = vi.fn((error: AppError) => error);
      const transport = new HttpTransport(credentials, {
        apiName: 'TIR',
        baseUrl: MYACCOUNT_BASE_URL,
        fetchFn: () =>
          Promise.resolve(createFetchResponse(envelope({ ok: true }))),
        mapError
      });

      await transport.get('/things/');
      expect(mapError).not.toHaveBeenCalled();
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });
});

function envelope<TData>(
  data: TData,
  overrides: Partial<ApiEnvelope<TData>> = {}
): ApiEnvelope<TData> {
  return {
    code: overrides.code ?? 200,
    data,
    errors: overrides.errors ?? {},
    message: overrides.message ?? 'Success'
  };
}

function createFetchResponse(
  payload: unknown,
  overrides: Partial<Awaited<ReturnType<FetchLike>>> = {}
): Awaited<ReturnType<FetchLike>> {
  return {
    ok: overrides.ok ?? true,
    status: overrides.status ?? 200,
    statusText: overrides.statusText ?? 'OK',
    json: overrides.json ?? (() => Promise.resolve(payload)),
    ...(overrides.text === undefined ? {} : { text: overrides.text })
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function previewText(error: unknown): string {
  const { details, message } = error as {
    details?: string[];
    message?: string;
  };
  return [message ?? '', ...(details ?? [])].join('\n');
}

function isNamedItemArray(
  value: unknown
): value is Array<{ id: string; name: string }> {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string'
    )
  );
}
