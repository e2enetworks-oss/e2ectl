import { ConfigStore } from '../../../../src/config/store.js';
import { AppError, EXIT_CODES } from '../../../../src/core/errors.js';
import type {
  TirTokenFactoryClient,
  TirTokenFactoryCreateInput
} from '../../../../src/tir/token-factory/client.js';
import { TirTokenFactoryService } from '../../../../src/tir/token-factory/service.js';
import type {
  TirTokenFactoryApiKey,
  TirTokenFactoryApiModel
} from '../../../../src/tir/token-factory/types.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';

const DIGEST = 'a'.repeat(64);

function apiModel(
  overrides: Record<string, unknown> = {}
): TirTokenFactoryApiModel {
  return {
    additional_info: {
      capabilities: { streaming: true, vision: true },
      context_window: 100_000,
      max_output_tokens: 16_384,
      quantization: 'bf16',
      tpm_limit: 2_000
    },
    author: 'Google',
    base_url: 'https://models.example.test/v1',
    billable_model_parameters: [
      {
        description: null,
        display_name: 'Input Tokens',
        id: 3,
        parameter: 'input_tokens',
        pricing: {
          cost_per_n_params: 28.55,
          currency: 'INR',
          n_params: 1_000_000,
          param_count_per_unit_currency: 15
        }
      },
      {
        description: null,
        display_name: 'Cached Input Tokens',
        id: 4,
        parameter: 'cached_input_tokens',
        pricing: {
          cost_per_n_params: 0.86,
          currency: 'INR',
          n_params: 1_000_000
        }
      },
      {
        description: null,
        display_name: 'Output Tokens',
        id: 5,
        parameter: 'output_tokens',
        pricing: {
          cost_per_n_params: 47.58,
          currency: 'INR',
          n_params: 1_000_000
        }
      }
    ],
    category: 'multimodal',
    description: 'An open multimodal model.',
    display_name: 'Gemma 4 31B',
    icon: null,
    id: 12,
    is_active: true,
    is_internal: false,
    name: 'google/gemma-4-31b-it',
    url_info: {},
    ...overrides
  };
}

function apiKey(
  overrides: Record<string, unknown> = {}
): TirTokenFactoryApiKey {
  return {
    block_reason: '',
    blocked_by: null,
    created_at: '2026-12-01T09:12:00Z',
    created_by: 'someone@example.test',
    display: 'blz_...4e1a',
    expires_at: '2027-03-01T09:12:00Z',
    id: DIGEST,
    name: 'production',
    status: 'active',
    ...overrides
  };
}

function clientFake(
  overrides: Partial<TirTokenFactoryClient> = {}
): TirTokenFactoryClient {
  return {
    blockApiKey: vi.fn(() => Promise.reject(new Error('unexpected'))),
    createApiKey: vi.fn(() => Promise.reject(new Error('unexpected'))),
    deleteApiKey: vi.fn(() => Promise.reject(new Error('unexpected'))),
    getAccount: vi.fn(() => Promise.reject(new Error('unexpected'))),
    getAnalytics: vi.fn(() => Promise.reject(new Error('unexpected'))),
    getMetrics: vi.fn(() => Promise.reject(new Error('unexpected'))),
    listApiKeys: vi.fn(() => Promise.resolve([])),
    listModels: vi.fn(() => Promise.resolve([])),
    unblockApiKey: vi.fn(() => Promise.reject(new Error('unexpected'))),
    ...overrides
  };
}

interface Harness {
  client: TirTokenFactoryClient;
  notes: string[];
  service: TirTokenFactoryService;
}

async function makeService(
  client: TirTokenFactoryClient,
  // typed: what is typed at a type-the-name question.
  options: { confirm?: boolean; isInteractive?: boolean; typed?: string } = {}
): Promise<Harness> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-token-factory-service-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const notes: string[] = [];
  const service = new TirTokenFactoryService({
    confirm: () => Promise.resolve(options.confirm ?? true),
    createTirTokenFactoryClient: () => client,
    isInteractive: options.isInteractive ?? true,
    note: (message) => notes.push(message),
    prompt: () => Promise.resolve(options.typed ?? ''),
    store
  });
  return { client, notes, service };
}

function apiError(httpStatus: number, text: string): AppError {
  return new AppError(`TIR API request failed: ${text}`, {
    apiErrors: text,
    code: 'API_REQUEST_FAILED',
    exitCode: EXIT_CODES.general,
    httpStatus
  });
}

describe('TirTokenFactoryService', () => {
  it('removes internal and inactive models from list and get', async () => {
    const client = clientFake({
      listModels: vi.fn(() =>
        Promise.resolve([
          apiModel(),
          apiModel({ id: 13, is_internal: true, name: 'private/model' }),
          apiModel({ id: 14, is_active: false, name: 'retired/model' })
        ])
      )
    });
    const { service } = await makeService(client);

    const list = await service.listModels({});
    expect(list.items.map((item) => item.name)).toEqual([
      'google/gemma-4-31b-it'
    ]);
    await expect(service.getModel('private/model', {})).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
    // The numeric catalogue id is not a model identity.
    await expect(service.getModel('12', {})).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });

    const got = await service.getModel('google/gemma-4-31b-it', {});
    expect(got.item).toMatchObject({
      base_url: 'https://models.example.test/v1',
      display_name: 'Gemma 4 31B',
      id: 12
    });
  });

  it('searches name, display name and creator, then filters the author', async () => {
    const client = clientFake({
      listModels: vi.fn(() =>
        Promise.resolve([
          apiModel(),
          apiModel({
            author: 'Qwen',
            display_name: 'Qwen 3',
            id: 2,
            name: 'qwen/qwen3'
          }),
          apiModel({
            author: null,
            display_name: null,
            id: 3,
            name: 'meta/llama'
          })
        ])
      )
    });
    const { service } = await makeService(client);

    expect(
      (await service.listModels({ search: 'QWEN' })).items.map((m) => m.name)
    ).toEqual(['qwen/qwen3']);
    expect(
      (await service.listModels({ search: 'IMULTIMODAL' })).items.map(
        (m) => m.name
      )
    ).toEqual([]);
    expect(
      (await service.listModels({ search: 'google' })).items.map((m) => m.name)
    ).toEqual(['google/gemma-4-31b-it']);
    expect(
      (await service.listModels({ author: 'Qwen' })).items.map((m) => m.name)
    ).toEqual(['qwen/qwen3']);
  });

  it('sorts by context window and by input price with unpriced models last', async () => {
    const priced = (cost: number) => [
      {
        parameter: 'input_tokens',
        pricing: { cost_per_n_params: cost, n_params: 1_000_000 }
      }
    ];
    const client = clientFake({
      listModels: vi.fn(() =>
        Promise.resolve([
          apiModel({
            additional_info: { context_window: 8_000 },
            billable_model_parameters: priced(5),
            id: 1,
            name: 'small'
          }),
          apiModel({
            additional_info: { context_window: 128_000 },
            billable_model_parameters: priced(30),
            id: 2,
            name: 'large'
          }),
          apiModel({
            additional_info: {},
            billable_model_parameters: [],
            id: 3,
            name: 'unpriced'
          })
        ])
      )
    });
    const { service } = await makeService(client);

    expect(
      (
        await service.listModels({ order: 'desc', sort: 'context-window' })
      ).items.map((m) => m.name)
    ).toEqual(['large', 'small', 'unpriced']);
    expect(
      (
        await service.listModels({ order: 'asc', sort: 'context-window' })
      ).items.map((m) => m.name)
    ).toEqual(['unpriced', 'small', 'large']);
    expect(
      (
        await service.listModels({ order: 'asc', sort: 'input-price' })
      ).items.map((m) => m.name)
    ).toEqual(['small', 'large', 'unpriced']);
    expect(
      (
        await service.listModels({ order: 'desc', sort: 'input-price' })
      ).items.map((m) => m.name)
    ).toEqual(['large', 'small', 'unpriced']);
  });

  it('rejects a bad sort or order', async () => {
    const { service } = await makeService(clientFake());
    await expect(service.listModels({ sort: 'price' })).rejects.toMatchObject({
      code: 'USAGE'
    });
    await expect(service.listModels({ order: 'up' })).rejects.toMatchObject({
      code: 'USAGE'
    });
  });

  it('sends a model name straight to metrics and maps the interval', async () => {
    const getMetrics = vi.fn(() =>
      Promise.resolve({
        bucket_seconds: 60,
        cost: { amount: 1.42, currency: 'INR' },
        from: 1,
        model: 'google/gemma-4-31b-it',
        points: [],
        summary: { routed: 0 },
        to: 2
      })
    );
    const listModels = vi.fn(() => Promise.resolve([apiModel()]));
    const { service } = await makeService(
      clientFake({ getMetrics, listModels })
    );

    const result = await service.listModelMetrics('google/gemma-4-31b-it', {
      interval: '1d'
    });
    expect(getMetrics).toHaveBeenCalledWith('google/gemma-4-31b-it', '24h');
    expect(listModels).not.toHaveBeenCalled();
    expect(result.item.cost).toEqual({ amount: 1.42, currency: 'INR' });
    expect(result.item.summary).toMatchObject({
      error_rate: 0,
      mean_latency_ms: null,
      routed: 0
    });
  });

  it('validates the model name and interval before any call', async () => {
    const getMetrics = vi.fn(() => Promise.reject(new Error('unexpected')));
    const { service } = await makeService(clientFake({ getMetrics }));

    await expect(service.listModelMetrics('', {})).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: EXIT_CODES.usage
    });
    await expect(
      service.listModelMetrics('x'.repeat(129), {})
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.listModelMetrics('google/gemma-4-31b-it', { interval: '2d' })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.getAnalytics({ interval: '1h' })
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(getMetrics).not.toHaveBeenCalled();
  });

  it('drops the creator from listed keys', async () => {
    const { service } = await makeService(
      clientFake({ listApiKeys: vi.fn(() => Promise.resolve([apiKey()])) })
    );
    const result = await service.listApiKeys({});
    expect(result.items[0]).toEqual({
      block_reason: '',
      blocked_by: null,
      created_at: '2026-12-01T09:12:00Z',
      display: 'blz_...4e1a',
      expires_at: '2027-03-01T09:12:00Z',
      id: DIGEST,
      name: 'production',
      status: 'active'
    });
    expect(result.items[0]).not.toHaveProperty('created_by');
  });

  it('creates a key with a future UTC expiry and prints the secret once', async () => {
    const createApiKey = vi.fn((_input: TirTokenFactoryCreateInput) =>
      Promise.resolve({
        ...apiKey(),
        base_url: 'https://models.example.test/v1',
        key: 'blz_secret-value'
      })
    );
    const { service } = await makeService(clientFake({ createApiKey }));

    const before = Date.now();
    const result = await service.createApiKey({
      expiresIn: '90d',
      name: '  production  '
    });
    const call = createApiKey.mock.calls[0]?.[0];
    expect(call?.name).toBe('production');
    expect(call?.expires_at).not.toBeNull();
    expect(Date.parse(call?.expires_at ?? '')).toBeGreaterThan(
      before + 89 * 86_400_000
    );
    expect(result.items[0]).toMatchObject({
      base_url: 'https://models.example.test/v1',
      id: DIGEST,
      key: 'blz_secret-value'
    });
    expect(result.waited).toBe(false);
  });

  it('sends no expiry when --expires-in is left out', async () => {
    const createApiKey = vi.fn((_input: TirTokenFactoryCreateInput) =>
      Promise.resolve({ ...apiKey(), key: 'blz_secret' })
    );
    const { service } = await makeService(clientFake({ createApiKey }));
    await service.createApiKey({ name: 'never' });
    expect(createApiKey.mock.calls[0]?.[0]).toEqual({
      expires_at: null,
      name: 'never'
    });
  });

  it('validates name and expiry before any call', async () => {
    const createApiKey = vi.fn(() => Promise.reject(new Error('unexpected')));
    const { service } = await makeService(clientFake({ createApiKey }));

    await expect(service.createApiKey({ name: '   ' })).rejects.toMatchObject({
      code: 'USAGE'
    });
    await expect(
      service.createApiKey({ name: 'x'.repeat(101) })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.createApiKey({ expiresIn: '10d', name: 'ok' })
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(createApiKey).not.toHaveBeenCalled();
  });

  it('validates every bad key-id shape before any call', async () => {
    const listApiKeys = vi.fn(() => Promise.resolve([]));
    const { service } = await makeService(clientFake({ listApiKeys }));

    for (const bad of [
      '',
      DIGEST.slice(1),
      `${DIGEST}a`,
      DIGEST.toUpperCase(),
      'g'.repeat(64)
    ]) {
      await expect(service.blockApiKey(bad, {})).rejects.toMatchObject({
        code: 'USAGE',
        exitCode: EXIT_CODES.usage
      });
    }
    expect(listApiKeys).not.toHaveBeenCalled();
  });

  it('blocks a key after exactly one pre-read', async () => {
    const listApiKeys = vi.fn(() => Promise.resolve([apiKey()]));
    const blockApiKey = vi.fn(() =>
      Promise.resolve(
        apiKey({
          block_reason: 'leaked',
          blocked_by: 'project',
          status: 'blocked'
        })
      )
    );
    const { service } = await makeService(
      clientFake({ blockApiKey, listApiKeys })
    );

    const result = await service.blockApiKey(DIGEST, { reason: ' leaked ' });
    expect(listApiKeys).toHaveBeenCalledTimes(1);
    expect(blockApiKey).toHaveBeenCalledWith(DIGEST, 'leaked');
    expect(result).toMatchObject({
      action: 'api-key-block',
      api_key_id: DIGEST,
      changed: true
    });
    expect(result.item.block_reason).toBe('leaked');
  });

  it('reports an already blocked key without writing', async () => {
    const blockApiKey = vi.fn(() => Promise.reject(new Error('unexpected')));
    const { notes, service } = await makeService(
      clientFake({
        blockApiKey,
        listApiKeys: vi.fn(() =>
          Promise.resolve([
            apiKey({
              block_reason: 'leaked',
              blocked_by: 'project',
              status: 'blocked'
            })
          ])
        )
      })
    );

    const result = await service.blockApiKey(DIGEST, { reason: 'again' });
    expect(result).toMatchObject({ changed: false });
    expect(blockApiKey).not.toHaveBeenCalled();
    expect(notes).toEqual([
      'Already blocked (by this project, or by Token Factory support); reason not changed'
    ]);

    const support = await makeService(
      clientFake({
        listApiKeys: vi.fn(() =>
          Promise.resolve([
            apiKey({
              block_reason: '',
              blocked_by: 'support',
              status: 'blocked'
            })
          ])
        )
      })
    );
    await support.service.blockApiKey(DIGEST, {});
    expect(support.notes).toEqual([
      'Already blocked (by this project, or by Token Factory support)'
    ]);
  });

  it('refuses to unblock a support-blocked key without writing', async () => {
    const unblockApiKey = vi.fn(() => Promise.reject(new Error('unexpected')));
    const { service } = await makeService(
      clientFake({
        listApiKeys: vi.fn(() =>
          Promise.resolve([
            apiKey({
              block_reason: '',
              blocked_by: 'support',
              status: 'blocked'
            })
          ])
        ),
        unblockApiKey
      })
    );

    await expect(service.unblockApiKey(DIGEST, {})).rejects.toMatchObject({
      code: 'TIR_TOKEN_FACTORY_KEY_SUPPORT_BLOCKED'
    });
    expect(unblockApiKey).not.toHaveBeenCalled();
  });

  it('unblocks an active or expired key with a note and no write', async () => {
    const unblockApiKey = vi.fn(() => Promise.reject(new Error('unexpected')));
    const active = await makeService(
      clientFake({
        listApiKeys: vi.fn(() => Promise.resolve([apiKey()])),
        unblockApiKey
      })
    );
    const activeResult = await active.service.unblockApiKey(DIGEST, {});
    expect(activeResult).toMatchObject({ changed: false });
    expect(active.notes).toEqual(['This key is not blocked.']);

    const expired = await makeService(
      clientFake({
        listApiKeys: vi.fn(() =>
          Promise.resolve([apiKey({ status: 'expired' })])
        ),
        unblockApiKey
      })
    );
    await expired.service.unblockApiKey(DIGEST, {});
    expect(expired.notes).toEqual([
      'This key is not blocked. It has expired; create a new key.'
    ]);
    expect(unblockApiKey).not.toHaveBeenCalled();
  });

  it('unblocks a project-blocked key', async () => {
    const unblockApiKey = vi.fn(() => Promise.resolve(apiKey()));
    const { service } = await makeService(
      clientFake({
        listApiKeys: vi.fn(() =>
          Promise.resolve([
            apiKey({
              block_reason: 'leaked',
              blocked_by: 'project',
              status: 'blocked'
            })
          ])
        ),
        unblockApiKey
      })
    );

    const result = await service.unblockApiKey(DIGEST, {});
    expect(unblockApiKey).toHaveBeenCalledWith(DIGEST);
    expect(result).toMatchObject({ action: 'api-key-unblock', changed: true });
  });

  it('marks a failed unblock write as uncertain with a list next step', async () => {
    const { service } = await makeService(
      clientFake({
        listApiKeys: vi.fn(() =>
          Promise.resolve([
            apiKey({ blocked_by: 'project', status: 'blocked' })
          ])
        ),
        unblockApiKey: vi.fn(() =>
          Promise.reject(
            new AppError('The request may have reached TIR.', {
              code: 'TIR_WRITE_UNCERTAIN',
              exitCode: EXIT_CODES.network
            })
          )
        )
      })
    );

    await expect(service.unblockApiKey(DIGEST, {})).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general,
      suggestion:
        'Run `e2ectl tir token-factory api-key list` to check the key before retrying.'
    });
  });

  it('sends no reason when --reason is only spaces', async () => {
    const blockApiKey = vi.fn(() =>
      Promise.resolve(apiKey({ blocked_by: 'project', status: 'blocked' }))
    );
    const { service } = await makeService(
      clientFake({
        blockApiKey,
        listApiKeys: vi.fn(() => Promise.resolve([apiKey()]))
      })
    );

    await service.blockApiKey(DIGEST, { reason: '   ' });
    expect(blockApiKey).toHaveBeenCalledWith(DIGEST, undefined);
  });

  it('leaves a 404 that names neither a model nor a key alone', async () => {
    const gone = apiError(404, 'Gone.');
    const { service } = await makeService(
      clientFake({ listApiKeys: vi.fn(() => Promise.reject(gone)) })
    );
    await expect(service.listApiKeys({})).rejects.toBe(gone);
  });

  it('reports a key that is not in the list as not found', async () => {
    const { service } = await makeService(
      clientFake({ listApiKeys: vi.fn(() => Promise.resolve([])) })
    );
    for (const call of [
      () => service.blockApiKey(DIGEST, {}),
      () => service.unblockApiKey(DIGEST, {}),
      () => service.deleteApiKey(DIGEST, {})
    ]) {
      await expect(call()).rejects.toMatchObject({
        code: 'TIR_NOT_FOUND',
        details: [`API key ID: ${DIGEST}`]
      });
    }
  });

  it('deletes without a pre-read when --force is set', async () => {
    const listApiKeys = vi.fn(() => Promise.resolve([apiKey()]));
    const deleteApiKey = vi.fn(() => Promise.resolve());
    const { service } = await makeService(
      clientFake({ deleteApiKey, listApiKeys })
    );

    const result = await service.deleteApiKey(DIGEST, { force: true });
    expect(deleteApiKey).toHaveBeenCalledWith(DIGEST);
    expect(listApiKeys).not.toHaveBeenCalled();
    expect(result).toEqual({
      action: 'api-key-delete',
      api_key_id: DIGEST,
      cancelled: false,
      waited: false
    });
  });

  it('revokes once the key name is typed', async () => {
    const deleteApiKey = vi.fn(() => Promise.resolve());
    const { service } = await makeService(
      clientFake({
        deleteApiKey,
        listApiKeys: vi.fn(() => Promise.resolve([apiKey()]))
      }),
      { typed: 'production' }
    );

    const result = await service.deleteApiKey(DIGEST, {});
    expect(result).toMatchObject({ cancelled: false });
    expect(deleteApiKey).toHaveBeenCalledWith(DIGEST);
  });

  it('returns cancelled when the typed key name is wrong', async () => {
    const deleteApiKey = vi.fn(() => Promise.reject(new Error('unexpected')));
    const { service } = await makeService(
      clientFake({
        deleteApiKey,
        listApiKeys: vi.fn(() => Promise.resolve([apiKey()]))
      }),
      { typed: 'prod' }
    );

    const result = await service.deleteApiKey(DIGEST, {});
    expect(result).toMatchObject({ cancelled: true });
    expect(deleteApiKey).not.toHaveBeenCalled();
  });

  it('requires --force without a terminal and makes no call', async () => {
    const listApiKeys = vi.fn(() => Promise.resolve([apiKey()]));
    const deleteApiKey = vi.fn(() => Promise.resolve());
    const { service } = await makeService(
      clientFake({ deleteApiKey, listApiKeys }),
      { isInteractive: false }
    );

    await expect(service.deleteApiKey(DIGEST, {})).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      exitCode: EXIT_CODES.usage
    });
    expect(listApiKeys).not.toHaveBeenCalled();
    expect(deleteApiKey).not.toHaveBeenCalled();
  });

  it('maps every product refusal by status and text', async () => {
    const cases: {
      error: AppError;
      code: string;
      run: (service: TirTokenFactoryService) => Promise<unknown>;
    }[] = [
      {
        code: 'TIR_TOKEN_FACTORY_BLOCKED',
        error: apiError(
          403,
          'Token Factory is blocked for this project. Contact support.'
        ),
        run: (service) => service.getAccount({})
      },
      {
        code: 'TIR_TOKEN_FACTORY_KEY_LIMIT',
        error: apiError(
          409,
          'This project already has 25 active API keys. Revoke one to create another.'
        ),
        run: (service) => service.createApiKey({ name: 'x' })
      },
      {
        code: 'TIR_TOKEN_FACTORY_KEY_REVOKED',
        error: apiError(409, 'This API key is revoked.'),
        run: (service) => service.blockApiKey(DIGEST, {})
      },
      {
        code: 'TIR_TOKEN_FACTORY_KEY_SUPPORT_BLOCKED',
        error: apiError(
          409,
          'This API key was blocked by Token Factory support. Contact support to unblock it.'
        ),
        run: (service) => service.blockApiKey(DIGEST, {})
      },
      {
        code: 'TIR_INSUFFICIENT_CREDIT',
        error: apiError(
          412,
          'Add credit to your account to create an API key.'
        ),
        run: (service) => service.createApiKey({ name: 'x' })
      },
      {
        code: 'TIR_TOKEN_FACTORY_CREDIT_CHECK',
        error: apiError(
          412,
          "Could not check your account's credit. Please try again."
        ),
        run: (service) => service.createApiKey({ name: 'x' })
      },
      {
        code: 'TIR_TOKEN_FACTORY_PRICING_UNAVAILABLE',
        error: apiError(
          412,
          'Token Factory pricing is not available right now. Please try again later.'
        ),
        run: (service) => service.listModels({})
      },
      {
        code: 'TIR_TOKEN_FACTORY_BUSY',
        error: apiError(
          412,
          'Token Factory is busy right now. Please try again in a minute.'
        ),
        run: (service) => service.createApiKey({ name: 'x' })
      },
      {
        code: 'TIR_NOT_FOUND',
        error: apiError(404, 'This model is not in Token Factory.'),
        run: (service) => service.listModelMetrics('google/missing', {})
      },
      {
        code: 'TIR_NOT_FOUND',
        error: apiError(404, 'API key not found.'),
        run: (service) => service.deleteApiKey(DIGEST, { force: true })
      }
    ];

    for (const testCase of cases) {
      const failing = clientFake({
        blockApiKey: vi.fn(() => Promise.reject(testCase.error)),
        createApiKey: vi.fn(() => Promise.reject(testCase.error)),
        deleteApiKey: vi.fn(() => Promise.reject(testCase.error)),
        getAccount: vi.fn(() => Promise.reject(testCase.error)),
        getMetrics: vi.fn(() => Promise.reject(testCase.error)),
        listApiKeys: vi.fn(() => Promise.resolve([apiKey()])),
        listModels: vi.fn(() => Promise.reject(testCase.error))
      });
      const { service } = await makeService(failing);
      await expect(testCase.run(service)).rejects.toMatchObject({
        code: testCase.code
      });
    }
  });

  it('marks a create as uncertain with the lost-secret next step', async () => {
    const uncertain = new AppError('failed', {
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general,
      httpStatus: 412
    });
    const { service } = await makeService(
      clientFake({ createApiKey: vi.fn(() => Promise.reject(uncertain)) })
    );

    await expect(
      service.createApiKey({ name: 'production' })
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general,
      message:
        'The API key may have been created, but its secret cannot be shown again.'
    });
  });

  it('reads analytics and the account as printed shapes', async () => {
    const getAccount = vi.fn(() =>
      Promise.resolve({
        blocked: true,
        blocked_at: '2026-12-06T18:20:00Z',
        blocked_by: 'negative_balance'
      })
    );
    const getAnalytics = vi.fn(() =>
      Promise.resolve({
        bucket_seconds: 3600,
        from: 10,
        models: [
          {
            display_name: 'Gemma 4 31B',
            model_id: 'google/gemma-4-31b-it',
            requests: 800,
            tokens: 60_000
          }
        ],
        points: [
          {
            completion_tokens: 1500,
            prompt_tokens: 2500,
            requests: 50,
            t: 10,
            tokens: 4000
          }
        ],
        previous: {
          cached_tokens: 3000,
          completion_tokens: 30_000,
          errors: 8,
          prompt_tokens: 50_000,
          requests: 1000,
          tokens: 80_000
        },
        to: 20,
        totals: {
          cached_tokens: 4000,
          completion_tokens: 30_000,
          errors: 12,
          prompt_tokens: 60_000,
          requests: 1200,
          tokens: 90_000
        }
      })
    );
    const client = clientFake({ getAccount, getAnalytics });
    const { service } = await makeService(client);

    const analytics = await service.getAnalytics({ interval: '1d' });
    expect(getAnalytics).toHaveBeenCalledWith('24h');
    expect(analytics.item).toMatchObject({
      bucket_seconds: 3600,
      from: 10,
      to: 20,
      totals: { requests: 1200, tokens: 90_000 },
      previous: { requests: 1000, tokens: 80_000 }
    });
    expect(analytics.item.points[0]).toEqual({
      completion_tokens: 1500,
      prompt_tokens: 2500,
      requests: 50,
      t: 10,
      tokens: 4000
    });

    const account = await service.getAccount({});
    expect(account.item).toEqual({
      blocked: true,
      blocked_at: '2026-12-06T18:20:00Z',
      blocked_by: 'negative_balance'
    });
  });
});

describe('TirTokenFactoryService edge paths', () => {
  it('rewrites a block write refusal and an uncertain block', async () => {
    const revoked = await makeService(
      clientFake({
        blockApiKey: vi.fn(() =>
          Promise.reject(apiError(409, 'This API key is revoked.'))
        ),
        listApiKeys: vi.fn(() => Promise.resolve([apiKey()]))
      })
    );
    await expect(revoked.service.blockApiKey(DIGEST, {})).rejects.toMatchObject(
      {
        code: 'TIR_TOKEN_FACTORY_KEY_REVOKED'
      }
    );

    const uncertain = await makeService(
      clientFake({
        blockApiKey: vi.fn(() =>
          Promise.reject(
            new AppError('failed', { code: 'TIR_WRITE_UNCERTAIN' })
          )
        ),
        listApiKeys: vi.fn(() => Promise.resolve([apiKey()]))
      })
    );
    await expect(
      uncertain.service.blockApiKey(DIGEST, {})
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      suggestion: expect.stringContaining(
        'token-factory api-key list'
      ) as string
    });
  });

  it('passes through unexpected and unknown errors', async () => {
    const plain = new Error('boom');
    const analytics = await makeService(
      clientFake({ getAnalytics: vi.fn(() => Promise.reject(plain)) })
    );
    await expect(analytics.service.getAnalytics({})).rejects.toBe(plain);

    const account = await makeService(
      clientFake({ getAccount: vi.fn(() => Promise.reject(plain)) })
    );
    await expect(account.service.getAccount({})).rejects.toBe(plain);

    const unknown = apiError(400, 'Something else went wrong.');
    const list = await makeService(
      clientFake({ listModels: vi.fn(() => Promise.reject(unknown)) })
    );
    await expect(list.service.listModels({})).rejects.toBe(unknown);
  });

  it('leaves an unknown conflict, precondition and key-list failure alone', async () => {
    const conflict = apiError(409, 'Some other conflict.');
    const keys = await makeService(
      clientFake({ listApiKeys: vi.fn(() => Promise.reject(conflict)) })
    );
    await expect(keys.service.listApiKeys({})).rejects.toBe(conflict);

    const precondition = apiError(412, 'Some other refusal.');
    const metrics = await makeService(
      clientFake({ getMetrics: vi.fn(() => Promise.reject(precondition)) })
    );
    await expect(
      metrics.service.listModelMetrics('google/gemma-4-31b-it', {})
    ).rejects.toBe(precondition);
  });

  it('rejects a reason over 200 characters before any call', async () => {
    const listApiKeys = vi.fn(() => Promise.resolve([apiKey()]));
    const { service } = await makeService(clientFake({ listApiKeys }));
    await expect(
      service.blockApiKey(DIGEST, { reason: 'x'.repeat(201) })
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(listApiKeys).not.toHaveBeenCalled();
  });

  it('tolerates missing optional model and metrics fields', async () => {
    const client = clientFake({
      getMetrics: vi.fn(() =>
        Promise.resolve({ cost: null, points: [], summary: {} })
      ),
      listModels: vi.fn(() =>
        Promise.resolve([
          apiModel({
            additional_info: null,
            billable_model_parameters: [
              { parameter: 'input_tokens', pricing: null }
            ]
          })
        ])
      )
    });
    const { service } = await makeService(client);

    const models = await service.listModels({});
    expect(models.items[0]?.additional_info).toEqual({});
    expect(models.items[0]?.billable_model_parameters[0]?.pricing).toEqual({});

    const metrics = await service.listModelMetrics('google/gemma-4-31b-it', {});
    expect(metrics.item.cost).toBeNull();
  });

  it('sorts several unpriced models after the priced ones', async () => {
    const priced = (cost: number) => [
      {
        parameter: 'input_tokens',
        pricing: { cost_per_n_params: cost, n_params: 1_000_000 }
      }
    ];
    const client = clientFake({
      listModels: vi.fn(() =>
        Promise.resolve([
          apiModel({
            billable_model_parameters: [],
            id: 2,
            name: 'free-a'
          }),
          apiModel({
            billable_model_parameters: priced(10),
            id: 1,
            name: 'priced'
          }),
          apiModel({
            billable_model_parameters: [],
            id: 3,
            name: 'free-b'
          })
        ])
      )
    });
    const { service } = await makeService(client);

    for (const order of ['asc', 'desc']) {
      const items = (await service.listModels({ order, sort: 'input-price' }))
        .items;
      expect(items[0]?.name).toBe('priced');
      expect(
        items
          .slice(1)
          .map((item) => item.name)
          .sort()
      ).toEqual(['free-a', 'free-b']);
    }
  });
});
