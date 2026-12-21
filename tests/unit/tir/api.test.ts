import {
  AppError,
  EXIT_CODES,
  formatErrorJson
} from '../../../src/core/errors.js';
import type { FetchLike } from '../../../src/http/index.js';
import {
  afterWrite,
  asUpstreamFailure,
  createTirTransport,
  formatUpfrontChargeQuestion,
  hasInternalName,
  isOutcomeUnknown,
  mapTirError,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus,
  waitForDeleted,
  withAfterTerm,
  withDoneIds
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

  it.each([
    [
      "You don't have permission to access this service. Please verify your policy or project.",
      {
        code: 'TIR_FORBIDDEN',
        exitCode: EXIT_CODES.general,
        message:
          'Your TIR role or policy does not allow this in project 91011 (Chennai3).'
      }
    ],
    ['Exceeded free resource limit of 1', { code: 'TIR_FREE_LIMIT' }]
  ])('in Chennai3, reads the 403 "%s"', async (text, expected) => {
    const transport = createTirTransport(
      { ...credentials, location: 'Chennai3' },
      {
        baseUrl: 'https://tir.example.test/gpu',
        fetchFn: forbidden(text)
      }
    );

    await expect(transport.get('/notebooks/')).rejects.toMatchObject(expected);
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

  it('says training clusters where the API names them internally', async () => {
    const errors =
      'Cannot delete dataset as it is being used by [ slinky clusters: (c1)]';
    const error = await tirFailure(
      replyWith(412, 'Precondition Failed', {
        code: 412,
        data: {},
        errors,
        message: 'Precondition Failed'
      }),
      'DELETE'
    );

    expect(error.message).toBe(
      'TIR API request failed: Cannot delete dataset as it is being used by [ training clusters: (c1)]'
    );
    expect(JSON.stringify(error.details)).not.toMatch(/slinky/i);
    expect(tirApiText(error)).toBe(
      'Cannot delete dataset as it is being used by [ training clusters: (c1)]'
    );
    expect(
      tirApiText(
        new AppError('x', {
          apiErrors: { pvc: ['Slinky clusters: c2'] },
          code: 'X'
        })
      )
    ).toBe('{"pvc":["training clusters: c2"]}');
  });

  it('says training clusters in a 403 message built from the API text', async () => {
    const error = await tirFailure(
      forbidden('You are in lockdown state; slinky clusters stopped')
    );

    expect(error).toMatchObject({
      code: 'TIR_ACCOUNT_STATE',
      message:
        'TIR API request failed: You are in lockdown state; training clusters stopped'
    });
  });

  it.each([
    [
      'SlinkyCluster not found for this project',
      'training cluster not found for this project'
    ],
    ['Slinky Cluster 5 renewed', 'training cluster 5 renewed'],
    [
      'slinky_clusters: c1, slinky-cluster c2',
      'training clusters: c1, training cluster c2'
    ]
  ])('rewrites "%s" keeping singular and plural', (text, expected) => {
    expect(tirApiText(new AppError('x', { apiErrors: text, code: 'X' }))).toBe(
      expected
    );
  });

  it('keeps a failed read retryable (exit 5) and its code', async () => {
    const error = await tirFailure(
      replyWith(503, 'Service Unavailable', { message: 'Upstream down' })
    );

    expect(error).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });
  });

  it('names no location in the role message when the credentials have none', () => {
    const error = mapTirError(
      new AppError('Forbidden', {
        apiErrors: "You don't have permission to access this service.",
        code: 'API_REQUEST_FAILED',
        httpStatus: 403
      }),
      'GET',
      true,
      { api_key: 'api-key', auth_token: 'auth-token', project_id: '91011' }
    );

    expect(error).toMatchObject({
      code: 'TIR_FORBIDDEN',
      message:
        'Your TIR role or policy does not allow this in project 91011 (no location).'
    });
  });

  it('reads the rule from the message when errors is not a string', () => {
    const error = mapTirError(
      new AppError(
        'TIR API request failed: Exceeded free resource limit of 2',
        {
          apiErrors: { detail: ['Exceeded free resource limit of 2'] },
          code: 'API_REQUEST_FAILED',
          httpStatus: 403
        }
      ),
      'GET',
      true,
      credentials
    );

    expect(error).toMatchObject({
      code: 'TIR_FREE_LIMIT',
      message: 'TIR API request failed: Exceeded free resource limit of 2'
    });
  });

  it('leaves a failure with an unknown code and no status alone', () => {
    const original = new AppError('something else', {
      code: 'SOMETHING_ELSE'
    });

    expect(mapTirError(original, 'POST', true, credentials)).toBe(original);
  });

  it('returns no API text when there is none', () => {
    expect(tirApiText(new AppError('x', { code: 'X' }))).toBe('');
    expect(tirApiText(new AppError('x', { apiErrors: null, code: 'X' }))).toBe(
      ''
    );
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

describe('terms a user cannot act on', () => {
  const reply = (errors: string, status: number): FetchLike =>
    replyWith(status, 'Failed', { code: status, errors, message: 'Failed' });

  it('never reach the user, whatever the product', async () => {
    for (const [status, message] of [
      [412, 'TIR refused the request.'],
      [500, 'TIR could not finish the request.']
    ] as const) {
      const error = await tirFailure(
        reply('The pod could not start', status),
        'POST'
      );
      expect(error.message).toBe(message);
      expect(error.details.join(' ')).not.toContain('pod');
      expect(error.details.join(' ')).toContain('Path:');
    }
  });

  it('leave public sentences alone', async () => {
    const error = await tirFailure(
      reply('Kubernetes cluster name is taken', 400),
      'POST'
    );
    expect(error.message).toContain('Kubernetes cluster name is taken');
  });
});

describe('hasInternalName', () => {
  it('keeps a sentence that only carries a resource name the customer chose', () => {
    expect(
      hasInternalName(
        "Cannot delete dataset as it is being used by Containers or VMs: 'pod-train', 'my-workflow'"
      )
    ).toBe(false);
    expect(hasInternalName('CIDR overlaps VPC pod-net (10.0.0.0/24).')).toBe(
      false
    );
    expect(hasInternalName('The pod is not ready.')).toBe(true);
    expect(hasInternalName('Namespace not found')).toBe(true);
  });
});

describe('withAfterTerm', () => {
  it('says what happens at the end of the term for each behavior', () => {
    const question = 'This charges 9 INR now. Continue?';
    expect(withAfterTerm(question, 'VM', 'delete')).toBe(
      'This charges 9 INR now. At the end of the term the VM is deleted. Continue?'
    );
    expect(withAfterTerm(question, 'VMs', 'delete', 3)).toContain(
      'the VMs are deleted.'
    );
    expect(withAfterTerm(question, 'VM', 'hourly')).toBe(
      'This charges 9 INR now. At the end of the term it moves to hourly billing. Continue?'
    );
    expect(withAfterTerm(question, 'VMs', 'auto-renew', 3)).toBe(
      'This charges 9 INR now. At the end of the term they renew and charge again. Continue?'
    );
    expect(withAfterTerm(question, 'VM', 'unknown')).toBe(question);
  });
});

describe('isOutcomeUnknown', () => {
  it('is a write with no answer, a timeout or a server error', () => {
    const failure = (code: string, httpStatus?: number): AppError =>
      new AppError('x', {
        code,
        ...(httpStatus === undefined ? {} : { httpStatus })
      });
    for (const status of [undefined, 200, 408, 500, 504]) {
      expect(isOutcomeUnknown(failure('TIR_WRITE_UNCERTAIN', status))).toBe(
        true
      );
    }
    expect(isOutcomeUnknown(failure('TIR_WRITE_UNCERTAIN', 412))).toBe(false);
    expect(isOutcomeUnknown(failure('API_REQUEST_FAILED', 500))).toBe(false);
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

  it('reads a missing status as unknown', () => {
    expect(toTirStatus(undefined)).toBe('unknown');
    expect(toTirStatus(null)).toBe('unknown');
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

  it('leaves no doubled space when a charge has no currency', () => {
    expect(
      formatUpfrontChargeQuestion({ currency: null, days: 7, price: 100 })
    ).toBe('This charges 100 for 7 days now and is not refunded. Continue?');
  });

  it('rounds the total and names the node count', () => {
    expect(
      formatUpfrontChargeQuestion({
        currency: 'INR',
        days: 30,
        nodes: 3,
        price: 123456.78 * 3
      })
    ).toBe(
      'This charges 370370.34 INR for 30 days now for 3 nodes and is not refunded. Continue?'
    );
  });
});

describe('tirWaitTimeoutError', () => {
  it('says the resource exists and is billed, and how to check or delete it', () => {
    const error = tirWaitTimeoutError({
      id: 4821,
      noun: 'Container',
      product: 'container'
    });

    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: 1,
      message: 'Container 4821 still exists and is billed.',
      suggestion:
        'Check `e2ectl tir container get 4821`; delete it with `e2ectl tir container delete 4821` if you do not need it.'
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

describe('asUpstreamFailure', () => {
  const upstream = /upstream is unavailable/i;

  function failure(status: number, text: string): AppError {
    return new AppError(`TIR API request failed: ${text}`, {
      apiErrors: text,
      code: 'API_REQUEST_FAILED',
      exitCode: 1,
      httpStatus: status
    });
  }

  it('passes a value that is not an AppError through', () => {
    const plain = new Error('boom');
    expect(asUpstreamFailure(plain, 'GET', [upstream])).toBe(plain);
  });

  it('makes a matching 4xx on a read retryable (exit 5)', () => {
    expect(
      asUpstreamFailure(failure(412, 'Upstream is unavailable'), 'GET', [
        upstream
      ])
    ).toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 5,
      httpStatus: 412,
      suggestion: 'Try again. If it keeps failing, check the console.'
    });
  });

  it('makes a matching 4xx on a write an uncertain write (exit 1)', () => {
    expect(
      asUpstreamFailure(failure(412, 'Upstream is unavailable'), 'PUT', [
        upstream
      ])
    ).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1,
      httpStatus: 412
    });
  });

  it.each([401, 403, 404])(
    'never remaps a %s even when its text matches',
    (status) => {
      const error = failure(status, 'Upstream is unavailable');
      expect(asUpstreamFailure(error, 'GET', [upstream])).toBe(error);
    }
  );

  it('passes a 4xx whose text matches no pattern through', () => {
    const error = failure(412, 'Container is already started');
    expect(asUpstreamFailure(error, 'GET', [upstream])).toBe(error);
  });

  it('passes a 5xx through: the transport already maps it', () => {
    const error = failure(503, 'Upstream is unavailable');
    expect(asUpstreamFailure(error, 'GET', [upstream])).toBe(error);
  });

  it('passes an error with no status through', () => {
    const error = new AppError('Upstream is unavailable', {
      code: 'API_REQUEST_FAILED'
    });
    expect(asUpstreamFailure(error, 'GET', [upstream])).toBe(error);
  });

  it('passes a matching 429 on a write through: nothing ran', () => {
    const error = failure(429, 'Upstream is unavailable');
    expect(asUpstreamFailure(error, 'POST', [upstream])).toBe(error);
  });

  it('does not carry a /g pattern lastIndex into the next read', () => {
    const global = /upstream is unavailable/gi;
    expect(
      asUpstreamFailure(failure(412, 'Upstream is unavailable'), 'GET', [
        global
      ])
    ).toMatchObject({ exitCode: 5 });
    expect(
      asUpstreamFailure(failure(412, 'Upstream is unavailable'), 'GET', [
        global
      ])
    ).toMatchObject({ exitCode: 5 });
  });
});

describe('waitForDeleted', () => {
  const timeout = {
    message: 'Load balancer 9001 still exists but billing stopped.',
    suggestion: 'Check `e2ectl tir load-balancer get 9001`.'
  };

  it('returns when the read is a 404', async () => {
    const read = vi
      .fn()
      .mockRejectedValue(
        new AppError('gone', { code: 'TIR_NOT_FOUND', httpStatus: 404 })
      );

    await expect(
      waitForDeleted({
        label: 'Load balancer 9001',
        poll: { intervalMs: 1, timeoutMs: 100 },
        read,
        timeout
      })
    ).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('retries a failed read (exit 5) and then sees the 404', async () => {
    const read = vi
      .fn()
      .mockRejectedValueOnce(
        new AppError('down', { code: 'API_REQUEST_FAILED', exitCode: 5 })
      )
      .mockRejectedValueOnce(
        new AppError('down again', { code: 'API_REQUEST_FAILED', exitCode: 5 })
      )
      .mockRejectedValue(
        new AppError('gone', { code: 'TIR_NOT_FOUND', httpStatus: 404 })
      );

    await expect(
      waitForDeleted({
        label: 'Load balancer 9001',
        poll: { intervalMs: 1, timeoutMs: 1000 },
        read,
        timeout
      })
    ).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('stops after 3 failed reads with WAIT_CHECK_FAILED', async () => {
    const read = vi.fn(() =>
      Promise.reject(
        new AppError('down', { code: 'API_REQUEST_FAILED', exitCode: 5 })
      )
    );

    await expect(
      waitForDeleted({
        label: 'Load balancer 9001',
        poll: { intervalMs: 1, timeoutMs: 1000 },
        read,
        timeout
      })
    ).rejects.toMatchObject({ code: 'WAIT_CHECK_FAILED', exitCode: 1 });
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('rethrows any other read error', async () => {
    const failure = new AppError('forbidden', {
      code: 'TIR_FORBIDDEN',
      exitCode: 1
    });
    const read = vi.fn(() => Promise.reject(failure));

    await expect(
      waitForDeleted({
        label: 'Load balancer 9001',
        poll: { intervalMs: 1, timeoutMs: 1000 },
        read,
        timeout
      })
    ).rejects.toBe(failure);
  });

  it('throws TIR_WAIT_TIMEOUT with the caller text at the deadline', async () => {
    const read = vi.fn(() => Promise.resolve({ id: 9001 }));

    await expect(
      waitForDeleted({
        label: 'Load balancer 9001',
        poll: { intervalMs: 1, timeoutMs: 5 },
        read,
        timeout
      })
    ).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: 1,
      message: timeout.message,
      suggestion: timeout.suggestion
    });
  });

  it('does not read a 404 for a refused key as a deleted resource', async () => {
    const authFailure = new AppError('no client found', {
      code: 'API_REQUEST_FAILED',
      exitCode: EXIT_CODES.auth,
      httpStatus: 404
    });
    const read = vi.fn(() => Promise.reject(authFailure));

    await expect(
      waitForDeleted({
        label: 'Load balancer 9001',
        poll: { intervalMs: 1, timeoutMs: 1000 },
        read,
        timeout
      })
    ).rejects.toBe(authFailure);
  });

  it('stops at once on a failed status and throws the caller error', async () => {
    const failure = {
      code: 'TIR_DATABASE_DELETE_FAILED',
      message: 'Database 9001 could not be deleted.',
      suggestion: 'Check `e2ectl tir database get 9001`, then retry.'
    };
    const read = vi.fn(() => Promise.resolve({ status: 'failed' }));

    await expect(
      waitForDeleted({
        label: 'Database 9001',
        poll: { intervalMs: 1, timeoutMs: 1000 },
        read,
        timeout,
        describe: (value) => value.status,
        isFailed: (value) => value.status === 'failed',
        failure
      })
    ).rejects.toMatchObject({
      code: failure.code,
      exitCode: 1,
      message: failure.message,
      suggestion: failure.suggestion
    });
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('withDoneIds', () => {
  it('returns anything that is not an AppError unchanged', () => {
    const plain = new Error('boom');
    expect(withDoneIds(plain, [1])).toBe(plain);
  });

  it('keeps the ids changed before the failure and the error fields', () => {
    const error = new AppError('failed', {
      apiErrors: { detail: 'x' },
      code: 'TIR_WRITE_UNCERTAIN',
      details: ['one'],
      exitCode: 3,
      httpStatus: 500,
      suggestion: 'retry'
    });
    expect(withDoneIds(error, [5, 6])).toMatchObject({
      apiErrors: { detail: 'x' },
      code: 'TIR_WRITE_UNCERTAIN',
      details: ['one'],
      doneIds: [5, 6],
      exitCode: 3,
      httpStatus: 500,
      suggestion: 'retry'
    });
  });

  it('omits status and suggestion when the error has none', () => {
    const rewritten = withDoneIds(
      new AppError('failed', { code: 'API_REQUEST_FAILED' }),
      [1]
    ) as AppError;
    expect(rewritten.doneIds).toEqual([1]);
    expect(rewritten.httpStatus).toBeUndefined();
    expect(rewritten.suggestion).toBeUndefined();
  });

  it('never says a half-done change is safe to run again', () => {
    const error = new AppError('timed out', {
      code: 'API_TIMEOUT',
      exitCode: 5
    });
    expect(withDoneIds(error, [1])).toMatchObject({ exitCode: 1 });
    expect(withDoneIds(error, [])).toMatchObject({ exitCode: 1 });
  });
});

describe('afterWrite', () => {
  it('returns what the step returns', async () => {
    await expect(afterWrite(14, () => Promise.resolve('ok'))).resolves.toBe(
      'ok'
    );
  });

  it('adds the written id and turns exit 5 into 1, keeping the code and text', async () => {
    const error = await afterWrite(14, () =>
      Promise.reject(
        new AppError('network down', {
          code: 'API_NETWORK_ERROR',
          details: ['Path: /pfs/'],
          exitCode: 5,
          suggestion: 'Retry.'
        })
      )
    ).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'API_NETWORK_ERROR',
      details: ['Path: /pfs/'],
      doneIds: [14],
      exitCode: 1,
      message: 'network down',
      suggestion: 'Retry.'
    });
    expect(JSON.parse(formatErrorJson(error))).toMatchObject({
      error: { done_ids: [14], exit_code: 1 }
    });
  });

  it('keeps other exit codes', async () => {
    await expect(
      afterWrite(14, () =>
        Promise.reject(new AppError('bad', { code: 'USAGE', exitCode: 2 }))
      )
    ).rejects.toMatchObject({ doneIds: [14], exitCode: 2 });
  });

  it('keeps done ids an error already has, adds the written id and never exits 5', async () => {
    const partial = await afterWrite(14, () =>
      Promise.reject(
        new AppError('partial', { code: 'X', doneIds: [1], exitCode: 5 })
      )
    ).catch((caught: unknown) => caught);
    expect(partial).toMatchObject({
      code: 'X',
      doneIds: [1, 14],
      exitCode: 1,
      message: 'partial'
    });

    await expect(
      afterWrite(14, () =>
        Promise.reject(new AppError('x', { code: 'X', doneIds: [14, 2] }))
      )
    ).rejects.toMatchObject({ doneIds: [14, 2], exitCode: 1 });
  });

  it('wraps a failure that is not an AppError, with it as the cause', async () => {
    const plain = new TypeError('boom');
    const error = await afterWrite(14, () => Promise.reject(plain)).catch(
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: 'UNEXPECTED_ERROR',
      doneIds: [14],
      exitCode: 1,
      message: 'boom',
      suggestion: expect.stringContaining('before running it again')
    });
    expect((error as AppError).cause).toMatchObject({ cause: plain });
  });

  it('wraps a thrown value that is not an Error', async () => {
    const thrown = { reason: 'boom' } as unknown as Error;
    const error = await afterWrite(14, () => {
      throw thrown;
    }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'UNEXPECTED_ERROR',
      doneIds: [14],
      exitCode: 1,
      message: 'an unknown failure occurred'
    });
  });

  it('reports every written id when a batch step fails', async () => {
    const error = await afterWrite([14, 15, 16], () =>
      Promise.reject(new AppError('batch failed', { code: 'X' }))
    ).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'X',
      doneIds: [14, 15, 16],
      exitCode: 1
    });
  });

  it('keeps existing done ids ahead of the batch ids without repeating them', async () => {
    const error = await afterWrite([15, 16], () =>
      Promise.reject(new AppError('partial', { code: 'X', doneIds: [14, 15] }))
    ).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ doneIds: [14, 15, 16] });
  });
});
