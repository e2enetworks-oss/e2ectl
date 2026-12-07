import { AppError, formatErrorJson } from '../../../src/core/errors.js';
import type { FetchLike } from '../../../src/http/index.js';
import {
  createTirTransport,
  formatUpfrontChargeQuestion,
  tirWaitTimeoutError,
  toTirStatus
} from '../../../src/tir/api.js';

const credentials = {
  account_id: '1234',
  api_key: 'api-key',
  auth_token: 'auth-token',
  location: 'Delhi',
  project_id: '91011'
};

function replyWith(
  status: number,
  statusText: string,
  body: unknown
): FetchLike {
  return () =>
    Promise.resolve({
      json: () => Promise.resolve(body),
      ok: status < 400,
      status,
      statusText
    });
}

async function tirFailure(
  fetchFn: FetchLike,
  method: 'DELETE' | 'GET' | 'POST' | 'PUT' = 'GET'
): Promise<AppError> {
  vi.useFakeTimers();
  try {
    const transport = createTirTransport(credentials, {
      baseUrl: 'https://tir.example.test/gpu',
      fetchFn
    });
    const pending = transport
      .request({ method, path: '/notebooks/4821/' })
      .catch((caught: unknown) => caught);
    await vi.runAllTimersAsync();
    const error = await pending;
    expect(error).toBeInstanceOf(AppError);
    return error as AppError;
  } finally {
    vi.useRealTimers();
  }
}

function forbidden(errors: string, message = 'Forbidden'): FetchLike {
  return replyWith(403, 'Forbidden', { code: 403, data: {}, errors, message });
}

describe('TIR error mapping', () => {
  it.each([
    [
      "You don't have permission to access this service. Please verify your policy or project.",
      'Forbidden',
      'TIR_FORBIDDEN',
      'Your TIR role or policy does not allow this in project 91011 (Delhi).',
      'Ask a project Owner or Admin to grant access, or check the project and location with e2ectl tir project list.'
    ],
    [
      'Exceeded free resource limit of 2',
      'Forbidden',
      'TIR_FREE_LIMIT',
      'TIR API request failed: Exceeded free resource limit of 2',
      'Stop or delete a running resource, or add a payment method in the console.'
    ],
    [
      'This action cannot be performed on the instance due to an abuse flag. Contact support if you think this is an error.',
      'Forbidden',
      'TIR_BLOCKED',
      'TIR API request failed: This action cannot be performed on the instance due to an abuse flag. Contact support if you think this is an error.',
      'Only stop works on this resource. Contact E2E support.'
    ],
    [
      'VM actions are currently disabled for this instance by the administrator.',
      'Forbidden',
      'TIR_LOCKED',
      'Actions on this resource are locked by E2E Networks.',
      'Contact E2E support.'
    ],
    [
      'Action not allowed due to unverified email address',
      'Email not verified',
      'TIR_ACCOUNT_STATE',
      'TIR API request failed: Action not allowed due to unverified email address',
      'Verify your email address in the console, then retry.'
    ],
    [
      'We are not serving in the restricted D5 countries. If you have any queries, please contact our Compliance Team.',
      'D5 restricted account',
      'TIR_ACCOUNT_STATE',
      'TIR API request failed: We are not serving in the restricted D5 countries. If you have any queries, please contact our Compliance Team.',
      undefined
    ],
    [
      'Action not allowed due to incomplete KYC',
      'KYC incomplete',
      'TIR_ACCOUNT_STATE',
      'TIR API request failed: Action not allowed due to incomplete KYC',
      'Finish KYC in the console, then retry.'
    ],
    [
      'Customer is suspended!',
      'Suspended',
      'TIR_ACCOUNT_STATE',
      'TIR API request failed: Customer is suspended!',
      'This account is suspended. Contact E2E support.'
    ],
    [
      'Your Account is Currently in lockdown state.',
      'Forbidden',
      'TIR_ACCOUNT_STATE',
      'TIR API request failed: Your Account is Currently in lockdown state.',
      'This account is locked. Contact E2E support.'
    ]
  ])(
    'maps the 403 "%s" to its code and next step',
    async (errors, message, code, expectedMessage, suggestion) => {
      const error = await tirFailure(forbidden(errors, message));

      expect(error).toMatchObject({
        apiErrors: errors,
        code,
        exitCode: 1,
        httpStatus: 403,
        message: expectedMessage
      });
      expect(error.suggestion).toBe(suggestion);
    }
  );

  it('keeps the account and project next step for any other 403', async () => {
    const error = await tirFailure(forbidden('User not found'));

    expect(error).toMatchObject({
      code: 'TIR_FORBIDDEN',
      exitCode: 1,
      message: 'TIR API request failed: User not found'
    });
    expect(error.suggestion).toContain('Check the TIR account and project');
  });

  it('hides the key in the API text it repeats', async () => {
    const error = await tirFailure(
      forbidden('Exceeded free resource limit of 1 for key api-key')
    );

    expect(error.code).toBe('TIR_FREE_LIMIT');
    expect(error.message).toContain('****-key');
    expect(error.message).not.toContain('api-key');
    expect(error.apiErrors).toBe(
      'Exceeded free resource limit of 1 for key ****-key'
    );
  });

  it('names no project in the role message when the call had none', async () => {
    const transport = createTirTransport(
      { api_key: 'api-key', auth_token: 'auth-token' },
      {
        baseUrl: 'https://tir.example.test/gpu',
        fetchFn: forbidden(
          "You don't have permission to access this service. Please verify your policy or project."
        )
      }
    );

    await expect(
      transport.get('/ssh_keys/', { includeProjectContext: false })
    ).rejects.toMatchObject({
      code: 'TIR_FORBIDDEN',
      message: 'Your TIR role or policy does not allow this.'
    });
  });

  it('names no project for a call sent without one, even when one is configured', async () => {
    const transport = createTirTransport(credentials, {
      baseUrl: 'https://tir.example.test/gpu',
      fetchFn: forbidden(
        "You don't have permission to access this service. Please verify your policy or project."
      )
    });

    await expect(
      transport.get('/teams/', { includeProjectContext: false })
    ).rejects.toMatchObject({
      code: 'TIR_FORBIDDEN',
      message: 'Your TIR role or policy does not allow this.'
    });
  });

  it.each(['POST', 'PUT', 'DELETE'] as const)(
    'calls an HTML 500 on a %s a write that may have gone through',
    async (method) => {
      const fetchFn: FetchLike = () =>
        Promise.resolve({
          json: () => Promise.reject(new SyntaxError('Unexpected token <')),
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          text: () =>
            Promise.resolve('<html><body>Server Error (500)</body></html>')
        });

      const error = await tirFailure(fetchFn, method);

      expect(error).toMatchObject({
        code: 'TIR_WRITE_UNCERTAIN',
        exitCode: 1,
        httpStatus: 500
      });
      expect(error.suggestion).toContain('may have gone through');
    }
  );

  function htmlOk(): FetchLike {
    return () =>
      Promise.resolve({
        json: () => Promise.reject(new SyntaxError('Unexpected token <')),
        ok: true,
        status: 200,
        statusText: 'OK',
        text: () => Promise.resolve('<html><body>Proxy page</body></html>')
      });
  }

  it.each(['POST', 'PUT', 'DELETE'] as const)(
    'calls a 200 HTML reply to a %s a write that may have gone through',
    async (method) => {
      const error = await tirFailure(htmlOk(), method);

      expect(error).toMatchObject({
        code: 'TIR_WRITE_UNCERTAIN',
        exitCode: 1
      });
      expect(error.suggestion).toContain('may have gone through');
    }
  );

  it('keeps a 200 HTML reply to a GET retryable', async () => {
    const error = await tirFailure(htmlOk());

    expect(error).toMatchObject({ code: 'INVALID_API_RESPONSE', exitCode: 5 });
  });

  it('calls a write that timed out uncertain', async () => {
    const fetchFn: FetchLike = () =>
      Promise.reject(
        Object.assign(new Error('aborted'), { name: 'AbortError' })
      );

    const error = await tirFailure(fetchFn, 'POST');

    expect(error).toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
  });

  it('leaves a refused write alone', async () => {
    const error = await tirFailure(
      replyWith(412, 'Precondition Failed', {
        code: 412,
        data: {},
        errors: 'Container is already started',
        message: 'Precondition Failed'
      }),
      'PUT'
    );

    expect(error).toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 1,
      message: 'TIR API request failed: Container is already started'
    });
  });

  it('keeps a failed read retryable (exit 5) and its code', async () => {
    const error = await tirFailure(
      replyWith(503, 'Service Unavailable', { message: 'Upstream down' })
    );

    expect(error).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });
  });

  it('prints done_ids beside details for a partial multi-id change', () => {
    const error = new AppError('TIR API request failed: SFS is busy', {
      code: 'API_REQUEST_FAILED',
      details: ['HTTP status: 412 Precondition Failed'],
      doneIds: [7]
    });

    expect(JSON.parse(formatErrorJson(error))).toMatchObject({
      error: {
        details: ['HTTP status: 412 Precondition Failed'],
        done_ids: [7]
      }
    });
  });
});

describe('toTirStatus', () => {
  it.each([
    ['Initializing Worker Nodes', 'initializing_worker_nodes'],
    ['Saving Image', 'saving_image'],
    ['Not Ready', 'not_ready'],
    ['OK', 'ok'],
    ['Done', 'done'],
    ['Attached', 'attached'],
    ['cluster_provisioning', 'cluster_provisioning'],
    ['back-up', 'back_up'],
    // Never remapped to other words.
    ['ready', 'ready'],
    ['waiting', 'waiting'],
    ['error', 'error'],
    ['terminating', 'terminating'],
    ['some new value', 'some_new_value']
  ])('turns %s into %s', (value, expected) => {
    expect(toTirStatus(value)).toBe(expected);
  });
});

describe('formatUpfrontChargeQuestion', () => {
  it('names the amount and the term', () => {
    expect(
      formatUpfrontChargeQuestion({ currency: 'INR', days: 30, price: 3422 })
    ).toBe(
      'This charges 3422 INR for 30 days now and is not refunded. Continue?'
    );
  });
});

describe('tirWaitTimeoutError', () => {
  it('says the resource exists and is billed, and how to check or delete it', () => {
    const error = tirWaitTimeoutError({
      id: 4821,
      noun: 'Instance',
      product: 'instance'
    });

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: 1,
      message: 'Instance 4821 still exists and is billed.',
      suggestion:
        'Check `e2ectl tir instance get 4821`; delete it with `e2ectl tir instance delete 4821` if you do not need it.'
    });
  });

  it('adds a product note', () => {
    expect(
      tirWaitTimeoutError({
        id: 12,
        note: 'A VM waiting for capacity can take hours to start.',
        noun: 'VM',
        product: 'vm'
      }).suggestion
    ).toMatch(/if you do not need it\. A VM waiting for capacity/);
  });
});
