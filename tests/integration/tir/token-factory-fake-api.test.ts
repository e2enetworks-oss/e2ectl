import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import { startTestHttpServer } from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

const DIGEST = 'f'.repeat(64);
const OTHER_DIGEST = '1'.repeat(64);
const SUPPORT_DIGEST = '2'.repeat(64);

async function seedProfile(tempHome: TempHome): Promise<void> {
  await tempHome.writeConfig({
    default: 'work',
    profiles: {
      work: {
        api_key: 'work-key',
        auth_token: 'work-token',
        tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
      }
    }
  });
}

function ok(data: unknown, code = 200) {
  return { body: { code, data, errors: {}, message: 'OK' }, status: code };
}

const MODELS = [
  {
    additional_info: {
      capabilities: { streaming: true, vision: true },
      context_window: 100_000,
      max_output_tokens: 16_384,
      quantization: 'bf16'
    },
    author: 'Google',
    base_url: 'https://models.example.test/v1',
    billable_model_parameters: [
      {
        display_name: 'Input Tokens',
        id: 3,
        parameter: 'input_tokens',
        pricing: {
          cost_per_n_params: 28.55,
          currency: 'INR',
          n_params: 1_000_000
        }
      },
      {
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
    url_info: {}
  },
  {
    billable_model_parameters: [
      {
        display_name: 'Input Tokens',
        id: 6,
        parameter: 'input_tokens',
        pricing: {},
        description: null
      }
    ],
    category: 'text',
    description: null,
    display_name: 'Plain 7B',
    id: 13,
    is_active: true,
    is_internal: false,
    name: 'example/plain-7b'
  },
  {
    billable_model_parameters: [],
    display_name: 'Private 1B',
    id: 14,
    is_active: true,
    is_internal: true,
    name: 'example/private-1b'
  }
];

const KEYS = [
  {
    block_reason: '',
    blocked_by: null,
    created_at: '2026-12-01T09:12:00Z',
    created_by: 'someone@example.test',
    display: 'blz_...4e1a',
    expires_at: '2027-03-01T09:12:00Z',
    id: DIGEST,
    name: 'production',
    status: 'active'
  },
  {
    block_reason: 'leaked',
    blocked_by: 'project',
    created_at: '2026-11-01T09:12:00Z',
    created_by: 'someone@example.test',
    display: 'blz_...9a8b',
    expires_at: null,
    id: OTHER_DIGEST,
    name: 'old',
    status: 'blocked'
  },
  {
    block_reason: '',
    blocked_by: 'support',
    created_at: '2026-10-01T09:12:00Z',
    created_by: 'someone@example.test',
    display: 'blz_...7c6d',
    expires_at: null,
    id: SUPPORT_DIGEST,
    name: 'restricted',
    status: 'blocked'
  }
];

const CREATED = {
  base_url: 'https://models.example.test/v1',
  block_reason: '',
  blocked_by: null,
  created_at: '2026-12-08T10:00:00Z',
  display: 'blz_...4e1a',
  expires_at: '2027-03-08T10:00:00Z',
  id: DIGEST,
  key: 'blz_full-secret-value',
  name: 'production',
  status: 'active'
};

const ANALYTICS = {
  bucket_seconds: 3600,
  from: 1_796_256_000,
  models: [
    {
      display_name: 'Gemma 4 31B',
      model_id: 'google/gemma-4-31b-it',
      requests: 800,
      tokens: 60_000
    }
  ],
  points: [],
  previous: {
    cached_tokens: 3000,
    completion_tokens: 30_000,
    errors: 8,
    prompt_tokens: 50_000,
    requests: 1000,
    tokens: 80_000
  },
  to: 1_796_342_400,
  totals: {
    cached_tokens: 4000,
    completion_tokens: 30_000,
    errors: 12,
    prompt_tokens: 60_000,
    requests: 1200,
    tokens: 90_000
  }
};

const METRICS = {
  bucket_seconds: 60,
  cost: { amount: 1.42, currency: 'INR' },
  from: 1_796_338_800,
  model: 'google/gemma-4-31b-it',
  points: [
    {
      completion_tokens: 1500,
      latency_n: 39,
      mean_latency_ms: 410,
      p50_ms: 300,
      p95_ms: 880,
      prompt_tokens: 3500,
      rejected: 0,
      routed: 39,
      t: 1_796_338_800,
      tokens: 5000,
      total: 40,
      unauthorized: 0,
      upstream_errors: 1
    }
  ],
  summary: {
    completion_tokens: 15_000,
    error_rate: 0.015,
    mean_latency_ms: 420.5,
    p50_ms: 300,
    p95_ms: 900,
    prompt_tokens: 35_000,
    rejected: 3,
    routed: 400,
    tokens: 50_000,
    unauthorized: 1,
    unmetered_requests: 0,
    upstream_errors: 2
  },
  to: 1_796_342_400
};

describe('tir token-factory against a fake TIR API', () => {
  it('lists models, reads usage, and manages keys end to end', async () => {
    let keyState = {
      block_reason: '',
      blocked_by: null as 'project' | null,
      status: 'active'
    };
    const keysResponse = () => [{ ...KEYS[0], ...keyState }, KEYS[1], KEYS[2]];
    const server = await startTestHttpServer({
      [`DELETE /gpu/token_factory/api-keys/${DIGEST}/`]: (request) =>
        ok({ id: request.pathname.split('/')[4] }),
      'GET /gpu/token_factory/account/': () =>
        ok({ blocked: false, blocked_at: null, blocked_by: null }),
      'GET /gpu/token_factory/analytics/': () => ok(ANALYTICS),
      'GET /gpu/token_factory/analytics/model/': () => ok(METRICS),
      'GET /gpu/token_factory/api-keys/': () => ok(keysResponse()),
      'GET /gpu/token_factory/models/': () => ok(MODELS),
      'POST /gpu/token_factory/api-keys/': () => ok(CREATED, 201),
      [`POST /gpu/token_factory/api-keys/${DIGEST}/block/`]: () => {
        keyState = {
          block_reason: 'leaked',
          blocked_by: 'project',
          status: 'blocked'
        };
        return ok({ ...CREATED, ...keyState });
      },
      [`POST /gpu/token_factory/api-keys/${DIGEST}/unblock/`]: () => {
        keyState = { block_reason: '', blocked_by: null, status: 'active' };
        return ok({ ...CREATED, ...keyState });
      }
    });
    const tempHome = await createTempHome();
    const env = {
      HOME: tempHome.path,
      [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
    };
    const run = (args: string[]) => runBuiltCli(args, { env });

    try {
      await seedProfile(tempHome);

      const models = await run([
        '--json',
        'tir',
        'token-factory',
        'model',
        'list'
      ]);
      expect(models.exitCode).toBe(0);
      const modelBody = JSON.parse(models.stdout) as {
        action: string;
        items: Array<{ name: string }>;
      };
      expect(modelBody.action).toBe('model-list');
      expect(modelBody.items).toHaveLength(2);
      expect(
        modelBody.items.map((item: { name: string }) => item.name)
      ).toEqual(['example/plain-7b', 'google/gemma-4-31b-it']);

      const metrics = await run([
        '--json',
        'tir',
        'token-factory',
        'model',
        'metric',
        'list',
        'google/gemma-4-31b-it',
        '--interval',
        '1d'
      ]);
      expect(metrics.exitCode).toBe(0);
      expect(JSON.parse(metrics.stdout)).toMatchObject({
        action: 'model-metric-list',
        item: { cost: { amount: 1.42, currency: 'INR' } }
      });

      const keys = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'list'
      ]);
      expect(keys.exitCode).toBe(0);
      const keyBody = JSON.parse(keys.stdout) as {
        action: string;
        items: Array<Record<string, unknown>>;
      };
      expect(keyBody.action).toBe('api-key-list');
      expect(keys.stdout).not.toContain('someone@example.test');
      expect(keyBody.items).toHaveLength(3);
      expect(keyBody.items[1]).toMatchObject({
        blocked_by: 'project',
        block_reason: 'leaked',
        status: 'blocked'
      });

      const created = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'create',
        '--name',
        'production',
        '--expires-in',
        '30d'
      ]);
      expect(created.exitCode).toBe(0);
      expect(JSON.parse(created.stdout)).toMatchObject({
        action: 'api-key-create',
        items: [
          {
            base_url: 'https://models.example.test/v1',
            key: 'blz_full-secret-value'
          }
        ],
        waited: false
      });
      const createRequest = server.requests.find(
        (request) =>
          request.method === 'POST' && request.pathname.endsWith('/api-keys/')
      );
      const createBody = JSON.parse(createRequest?.body ?? '{}') as {
        expires_at?: string;
        name?: string;
      };
      expect(createBody.name).toBe('production');
      expect(Date.parse(createBody.expires_at ?? '')).toBeGreaterThan(
        Date.now()
      );

      const blocked = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'block',
        DIGEST,
        '--reason',
        'leaked'
      ]);
      expect(blocked.exitCode).toBe(0);
      expect(JSON.parse(blocked.stdout)).toMatchObject({
        action: 'api-key-block',
        api_key_id: DIGEST,
        changed: true
      });

      const unblocked = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'unblock',
        DIGEST
      ]);
      expect(unblocked.exitCode).toBe(0);
      expect(JSON.parse(unblocked.stdout)).toMatchObject({
        action: 'api-key-unblock',
        changed: true
      });

      const deleted = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'delete',
        DIGEST,
        '--force'
      ]);
      expect(deleted.exitCode).toBe(0);
      expect(JSON.parse(deleted.stdout)).toEqual({
        action: 'api-key-delete',
        api_key_id: DIGEST,
        cancelled: false,
        waited: false
      });

      const analytics = await run([
        '--json',
        'tir',
        'token-factory',
        'analytics',
        'get',
        '--interval',
        '1d'
      ]);
      expect(analytics.exitCode).toBe(0);
      expect(JSON.parse(analytics.stdout)).toMatchObject({
        action: 'analytics-get',
        item: { totals: { requests: 1200, tokens: 90_000 } }
      });

      const account = await run([
        '--json',
        'tir',
        'token-factory',
        'account',
        'get'
      ]);
      expect(account.exitCode).toBe(0);
      expect(JSON.parse(account.stdout)).toEqual({
        action: 'account-get',
        item: { blocked: false, blocked_at: null, blocked_by: null }
      });

      for (const request of server.requests) {
        expect(request.query).toMatchObject({
          active_iam: '1234',
          location: 'Delhi',
          project_id: '91011'
        });
      }
      const metricsRequest = server.requests.find((request) =>
        request.pathname.endsWith('/analytics/model/')
      );
      expect(metricsRequest?.query).toMatchObject({
        model: 'google/gemma-4-31b-it',
        range: '24h'
      });
      const analyticsRequest = server.requests.find(
        (request) =>
          request.pathname === '/gpu/token_factory/analytics/' &&
          request.method === 'GET'
      );
      expect(analyticsRequest?.query).toMatchObject({ range: '24h' });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });

  it('keeps the secret out of errors and maps uncertain writes', async () => {
    const server = await startTestHttpServer({
      'GET /gpu/token_factory/analytics/': () => ({
        body: {
          code: 412,
          data: null,
          errors: {
            detail:
              'Token Factory is unavailable right now. Please try again in a few minutes.'
          },
          message:
            'Token Factory is unavailable right now. Please try again in a few minutes.'
        },
        status: 412
      }),
      'GET /gpu/token_factory/api-keys/': () => ({
        body: {
          code: 412,
          data: null,
          errors: {
            detail:
              'Token Factory is busy right now. Please try again in a minute.'
          },
          message:
            'Token Factory is busy right now. Please try again in a minute.'
        },
        status: 412
      }),
      'GET /gpu/token_factory/models/': () => ({
        body: {
          code: 412,
          data: null,
          errors: {
            detail:
              'Token Factory is unavailable right now. Please try again in a few minutes.'
          },
          message:
            'Token Factory is unavailable right now. Please try again in a few minutes.'
        },
        status: 412
      }),
      'POST /gpu/token_factory/api-keys/': (request) => {
        const body = JSON.parse(request.body) as { name: string };
        if (body.name === 'lost') {
          return {
            body: {
              code: 412,
              data: null,
              errors: {
                detail:
                  'Token Factory is unavailable right now. Please try again in a few minutes.'
              },
              message:
                'Token Factory is unavailable right now. Please try again in a few minutes.'
            },
            status: 412
          };
        }
        if (body.name === 'busy') {
          return {
            body: {
              code: 412,
              data: null,
              errors: {
                detail:
                  'Token Factory is busy right now. Please try again in a minute.'
              },
              message:
                'Token Factory is busy right now. Please try again in a minute.'
            },
            status: 412
          };
        }
        if (body.name === 'blocked') {
          return {
            body: {
              code: 403,
              data: null,
              errors: {
                detail:
                  'Token Factory is blocked for this project. Contact support.'
              },
              message:
                'Token Factory is blocked for this project. Contact support.'
            },
            status: 403
          };
        }
        if (body.name === 'partial') {
          return {
            body: {
              code: 201,
              data: {
                base_url: 'https://models.example.test/v1',
                key: 'blz_partial'
              },
              errors: {},
              message: 'Created'
            },
            status: 201
          };
        }
        if (body.name === 'missing') {
          return {
            body: {
              code: 201,
              data: { name: 'missing' },
              errors: {},
              message: 'Created'
            },
            status: 201
          };
        }
        return ok(CREATED, 201);
      }
    });
    const tempHome = await createTempHome();
    const env = {
      HOME: tempHome.path,
      [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
    };
    const run = (args: string[]) => runBuiltCli(args, { env });

    try {
      await seedProfile(tempHome);

      for (const args of [
        ['model', 'list'],
        ['api-key', 'list'],
        ['analytics', 'get']
      ]) {
        const result = await run(['--json', 'tir', 'token-factory', ...args]);
        expect(result.exitCode).toBe(5);
        expect(result.stdout).toBe('');
        expect(JSON.parse(result.stderr)).toMatchObject({
          error: { code: 'API_REQUEST_FAILED', exit_code: 5 }
        });
      }

      const lost = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'create',
        '--name',
        'lost'
      ]);
      expect(lost.exitCode).toBe(1);
      expect(JSON.parse(lost.stderr)).toMatchObject({
        error: {
          code: 'TIR_WRITE_UNCERTAIN',
          exit_code: 1,
          message:
            'The API key may have been created, but its secret cannot be shown again.'
        }
      });

      const busy = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'create',
        '--name',
        'busy'
      ]);
      expect(busy.exitCode).toBe(1);
      expect(JSON.parse(busy.stderr)).toMatchObject({
        error: { code: 'TIR_TOKEN_FACTORY_BUSY', exit_code: 1 }
      });

      const blocked = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'create',
        '--name',
        'blocked'
      ]);
      expect(blocked.exitCode).toBe(1);
      expect(JSON.parse(blocked.stderr)).toMatchObject({
        error: { code: 'TIR_TOKEN_FACTORY_BLOCKED', exit_code: 1 }
      });

      // A partial create answer that still carries the secret prints it.
      const partial = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'create',
        '--name',
        'partial'
      ]);
      expect(partial.exitCode).toBe(0);
      expect(JSON.parse(partial.stdout)).toMatchObject({
        action: 'api-key-create',
        items: [{ key: 'blz_partial' }]
      });

      // Without a secret the answer cannot be used, and no secret leaks.
      const missing = await run([
        '--json',
        'tir',
        'token-factory',
        'api-key',
        'create',
        '--name',
        'missing'
      ]);
      expect(missing.exitCode).toBe(1);
      expect(JSON.parse(missing.stderr)).toMatchObject({
        error: { code: 'TIR_WRITE_UNCERTAIN', exit_code: 1 }
      });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });
});
