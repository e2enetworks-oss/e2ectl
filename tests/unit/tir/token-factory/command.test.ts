import { runCli } from '../../../../src/app/index.js';
import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { AppError, EXIT_CODES } from '../../../../src/core/errors.js';
import type {
  TirTokenFactoryClient,
  TirTokenFactoryCreateInput
} from '../../../../src/tir/token-factory/index.js';
import type {
  TirTokenFactoryApiKey,
  TirTokenFactoryApiModel
} from '../../../../src/tir/token-factory/types.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

const DIGEST = 'd'.repeat(64);

const MODEL: TirTokenFactoryApiModel = {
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
      display_name: 'Cached Input Tokens',
      id: 4,
      parameter: 'cached_input_tokens',
      pricing: { cost_per_n_params: 0.86, currency: 'INR', n_params: 1_000_000 }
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
  id: 12,
  is_active: true,
  is_internal: false,
  name: 'google/gemma-4-31b-it'
};

const KEY: TirTokenFactoryApiKey = {
  block_reason: '',
  blocked_by: null,
  created_at: '2026-12-01T09:12:00Z',
  created_by: 'someone@example.test',
  display: 'blz_...4e1a',
  expires_at: '2027-03-01T09:12:00Z',
  id: DIGEST,
  name: 'production',
  status: 'active'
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

function clientFake(
  overrides: Partial<TirTokenFactoryClient> = {}
): TirTokenFactoryClient {
  return {
    blockApiKey: vi.fn(() => Promise.reject(new Error('unexpected'))),
    createApiKey: vi.fn(() => Promise.reject(new Error('unexpected'))),
    deleteApiKey: vi.fn(() => Promise.reject(new Error('unexpected'))),
    getAccount: vi.fn(() =>
      Promise.resolve({ blocked: false, blocked_at: null, blocked_by: null })
    ),
    getAnalytics: vi.fn(() => Promise.resolve(ANALYTICS)),
    getMetrics: vi.fn(() => Promise.resolve(METRICS)),
    listApiKeys: vi.fn(() => Promise.resolve([KEY])),
    listModels: vi.fn(() => Promise.resolve([MODEL])),
    unblockApiKey: vi.fn(() => Promise.reject(new Error('unexpected'))),
    ...overrides
  };
}

interface RunResult {
  stderr: string;
  stdout: string;
}

async function runtimeFor(
  client: TirTokenFactoryClient,
  overrides: Partial<CliRuntime> = {}
): Promise<{
  runtime: CliRuntime;
  stderr: MemoryWriter;
  stdout: MemoryWriter;
}> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-token-factory-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  const runtime = createTestRuntime({
    createTirTokenFactoryClient: () => client,
    stderr,
    stdout,
    store,
    ...overrides
  });
  return { runtime, stderr, stdout };
}

async function run(
  client: TirTokenFactoryClient,
  args: string[],
  overrides: Partial<CliRuntime> = {}
): Promise<RunResult> {
  const { runtime, stderr, stdout } = await runtimeFor(client, overrides);
  await createProgram(runtime).parseAsync(['node', 'e2ectl', ...args]);
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

async function exitCode(
  client: TirTokenFactoryClient,
  args: string[]
): Promise<{ code: number; stderr: string }> {
  const { runtime, stderr } = await runtimeFor(client);
  const code = await runCli(['node', 'e2ectl', ...args], runtime, stderr);
  return { code, stderr: stderr.buffer };
}

describe('tir token-factory', () => {
  it('lists models in the JSON envelope, without internal models', async () => {
    const client = clientFake({
      listModels: vi.fn(() =>
        Promise.resolve([
          MODEL,
          { ...MODEL, id: 13, is_internal: true, name: 'private/model' }
        ])
      )
    });
    const { stdout } = await run(client, [
      '--json',
      'tir',
      'token-factory',
      'model',
      'list'
    ]);

    const body = JSON.parse(stdout) as {
      items: Array<{
        billable_model_parameters: Array<{ pricing: unknown }>;
        [key: string]: unknown;
      }>;
    };
    expect(body).toMatchObject({
      action: 'model-list',
      items: [
        {
          author: 'Google',
          base_url: 'https://models.example.test/v1',
          category: 'multimodal',
          display_name: 'Gemma 4 31B',
          id: 12,
          name: 'google/gemma-4-31b-it'
        }
      ]
    });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.billable_model_parameters[0]?.pricing).toEqual({
      cost_per_n_params: 28.55,
      currency: 'INR',
      n_params: 1_000_000
    });
  });

  it('shows one model and refuses an unknown or internal one', async () => {
    const client = clientFake({
      listModels: vi.fn(() =>
        Promise.resolve([
          MODEL,
          { ...MODEL, id: 13, is_internal: true, name: 'private/model' }
        ])
      )
    });
    const { stdout } = await run(client, [
      '--json',
      'tir',
      'token-factory',
      'model',
      'get',
      'google/gemma-4-31b-it'
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'model-get',
      item: { id: 12, name: 'google/gemma-4-31b-it' }
    });

    await expect(
      run(client, ['tir', 'token-factory', 'model', 'get', 'private/model'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND', exitCode: 1 });
  });

  it('maps the metrics interval and renders the summary', async () => {
    const getMetrics = vi.fn(() => Promise.resolve(METRICS));
    const client = clientFake({ getMetrics });
    const json = await run(client, [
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
    expect(getMetrics).toHaveBeenCalledWith('google/gemma-4-31b-it', '24h');
    expect(JSON.parse(json.stdout)).toMatchObject({
      action: 'model-metric-list',
      item: { cost: { amount: 1.42, currency: 'INR' }, model: MODEL.name }
    });

    const human = await run(client, [
      'tir',
      'token-factory',
      'model',
      'metric',
      'list',
      'google/gemma-4-31b-it'
    ]);
    expect(human.stdout).toContain('Routed: 400');
    expect(human.stdout).toContain('Failed or refused: 6 (1.5% of recorded)');
    expect(human.stdout).toContain('Cost: 1.42 INR');
    expect(human.stdout).toContain('TIME');
  });

  it('says when a model had no requests in the interval', async () => {
    const client = clientFake({
      getMetrics: vi.fn(() =>
        Promise.resolve({
          ...METRICS,
          points: [],
          summary: { ...METRICS.summary, mean_latency_ms: null }
        })
      )
    });
    const { stdout } = await run(client, [
      'tir',
      'token-factory',
      'model',
      'metric',
      'list',
      'google/gemma-4-31b-it'
    ]);
    expect(stdout).toBe('No requests to this model in this interval.\n');
  });

  it('lists keys without the creator and shows who blocked a blocked key', async () => {
    const client = clientFake({
      listApiKeys: vi.fn(() =>
        Promise.resolve([
          KEY,
          {
            ...KEY,
            block_reason: 'leaked',
            blocked_by: 'project',
            id: 'e'.repeat(64),
            name: 'old',
            status: 'blocked'
          }
        ])
      )
    });
    const json = await run(client, [
      '--json',
      'tir',
      'token-factory',
      'api-key',
      'list'
    ]);
    const body = JSON.parse(json.stdout) as {
      action: string;
      items: Array<Record<string, unknown>>;
    };
    expect(body.action).toBe('api-key-list');
    expect(body.items[0]).not.toHaveProperty('created_by');
    expect(body.items[1]).toMatchObject({
      block_reason: 'leaked',
      blocked_by: 'project',
      status: 'blocked'
    });

    const human = await run(client, [
      'tir',
      'token-factory',
      'api-key',
      'list'
    ]);
    expect(human.stdout).toContain('ID');
    expect(human.stdout).toContain('Blocked (this project)');
    expect(human.stdout).not.toContain('someone@example.test');
  });

  it('creates a key and prints the secret once', async () => {
    const createApiKey = vi.fn((_input: TirTokenFactoryCreateInput) =>
      Promise.resolve({
        ...KEY,
        base_url: 'https://models.example.test/v1',
        key: 'blz_secret-value'
      })
    );
    const client = clientFake({ createApiKey });
    const json = await run(client, [
      '--json',
      'tir',
      'token-factory',
      'api-key',
      'create',
      '--name',
      'production',
      '--expires-in',
      '90d'
    ]);
    expect(createApiKey.mock.calls[0]?.[0]).toMatchObject({
      name: 'production'
    });
    expect(JSON.parse(json.stdout)).toMatchObject({
      action: 'api-key-create',
      items: [
        {
          base_url: 'https://models.example.test/v1',
          key: 'blz_secret-value'
        }
      ],
      waited: false
    });

    const human = await run(client, [
      'tir',
      'token-factory',
      'api-key',
      'create',
      '--name',
      'production'
    ]);
    expect(human.stdout).toContain('API key (shown once): blz_secret-value');
    expect(human.stdout).toContain('Token Factory does not keep a copy.');
  });

  it('blocks, notes an already blocked key and refuses a support unblock', async () => {
    const blockApiKey = vi.fn(() =>
      Promise.resolve({
        ...KEY,
        block_reason: 'leaked',
        blocked_by: 'project',
        status: 'blocked'
      })
    );
    const client = clientFake({ blockApiKey });
    const blocked = await run(client, [
      'tir',
      'token-factory',
      'api-key',
      'block',
      DIGEST,
      '--reason',
      'leaked'
    ]);
    expect(blockApiKey).toHaveBeenCalledWith(DIGEST, 'leaked');
    expect(blocked.stdout).toContain('Blocked API key production');
    expect(blocked.stdout).toContain('Reason: leaked.');

    const already = clientFake({
      blockApiKey,
      listApiKeys: vi.fn(() =>
        Promise.resolve([{ ...KEY, blocked_by: 'project', status: 'blocked' }])
      )
    });
    const note = await run(already, [
      'tir',
      'token-factory',
      'api-key',
      'block',
      DIGEST
    ]);
    expect(note.stderr).toContain('Already blocked');
    expect(blockApiKey).toHaveBeenCalledTimes(1);

    const support = clientFake({
      listApiKeys: vi.fn(() =>
        Promise.resolve([{ ...KEY, blocked_by: 'support', status: 'blocked' }])
      )
    });
    await expect(
      run(support, ['tir', 'token-factory', 'api-key', 'unblock', DIGEST])
    ).rejects.toMatchObject({
      code: 'TIR_TOKEN_FACTORY_KEY_SUPPORT_BLOCKED'
    });
  });

  it('revokes with --force and reports a declined prompt', async () => {
    const deleteApiKey = vi.fn(() => Promise.resolve());
    const client = clientFake({ deleteApiKey });
    const human = await run(client, [
      'tir',
      'token-factory',
      'api-key',
      'delete',
      DIGEST,
      '--force'
    ]);
    expect(deleteApiKey).toHaveBeenCalledWith(DIGEST);
    expect(human.stdout).toBe(`Revoked API key ${DIGEST}.\n`);

    const declined = clientFake({ deleteApiKey });
    const result = await run(
      declined,
      ['tir', 'token-factory', 'api-key', 'delete', DIGEST],
      { confirm: () => Promise.resolve(false), isInteractive: true }
    );
    expect(result.stdout).toBe('Revoke cancelled.\n');
    expect(deleteApiKey).toHaveBeenCalledTimes(1);
  });

  it('shows analytics and the account block', async () => {
    const getAccount = vi.fn(() =>
      Promise.resolve({
        blocked: true,
        blocked_at: '2026-12-06T18:20:00Z',
        blocked_by: 'negative_balance'
      })
    );
    const getAnalytics = vi.fn(() => Promise.resolve(ANALYTICS));
    const client = clientFake({ getAccount, getAnalytics });
    const analytics = await run(client, [
      '--json',
      'tir',
      'token-factory',
      'analytics',
      'get',
      '--interval',
      '7d'
    ]);
    expect(getAnalytics).toHaveBeenCalledWith('7d');
    expect(JSON.parse(analytics.stdout)).toMatchObject({
      action: 'analytics-get',
      item: { totals: { requests: 1200, tokens: 90_000 } }
    });

    const human = await run(client, [
      'tir',
      'token-factory',
      'analytics',
      'get'
    ]);
    expect(human.stdout).toContain('Requests: 1,200');
    expect(human.stdout).toContain('MODEL');

    const account = await run(client, [
      'tir',
      'token-factory',
      'account',
      'get'
    ]);
    expect(account.stdout).toContain('the account balance is negative');
    expect(account.stdout).toContain('Block started 2026-12-06T18:20:00Z.');
  });

  it('reports not blocked and a support block in account get', async () => {
    const notBlocked = await run(clientFake(), [
      'tir',
      'token-factory',
      'account',
      'get'
    ]);
    expect(notBlocked.stdout).toBe(
      'Token Factory is not blocked for this project.\n'
    );

    const support = await run(
      clientFake({
        getAccount: vi.fn(() =>
          Promise.resolve({
            blocked: true,
            blocked_at: null,
            blocked_by: 'support'
          })
        )
      }),
      ['tir', 'token-factory', 'account', 'get']
    );
    expect(support.stdout).toContain(
      'blocked for this project by Token Factory support'
    );
  });

  it('renders the model table and a missing price', async () => {
    const client = clientFake({
      listModels: vi.fn(() =>
        Promise.resolve([
          MODEL,
          {
            ...MODEL,
            billable_model_parameters: [],
            display_name: 'Unpriced',
            id: 20,
            name: 'other/model'
          }
        ])
      )
    });
    const { stdout } = await run(client, [
      'tir',
      'token-factory',
      'model',
      'list'
    ]);
    expect(stdout).toContain('MODEL ID');
    expect(stdout).toContain('28.55 INR / 47.58 INR');
    expect(stdout).toContain('Cached Input: 0.86 INR');
    expect(stdout).toContain(' - ');
  });

  it('rejects invalid choices with a usage exit', async () => {
    const client = clientFake();
    const sort = await exitCode(client, [
      'tir',
      'token-factory',
      'model',
      'list',
      '--sort',
      'price'
    ]);
    expect(sort.code).toBe(EXIT_CODES.usage);

    const expiry = await exitCode(client, [
      'tir',
      'token-factory',
      'api-key',
      'create',
      '--name',
      'x',
      '--expires-in',
      '10d'
    ]);
    expect(expiry.code).toBe(EXIT_CODES.usage);

    const interval = await exitCode(client, [
      'tir',
      'token-factory',
      'analytics',
      'get',
      '--interval',
      '1h'
    ]);
    expect(interval.code).toBe(EXIT_CODES.usage);
  });

  it('keeps the create refusal message from echoing a secret', async () => {
    const client = clientFake({
      createApiKey: vi.fn(() =>
        Promise.reject(
          new AppError('The API key may have been created.', {
            code: 'TIR_WRITE_UNCERTAIN',
            exitCode: EXIT_CODES.general
          })
        )
      )
    });
    await expect(
      run(client, [
        'tir',
        'token-factory',
        'api-key',
        'create',
        '--name',
        'production'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      message:
        'The API key may have been created, but its secret cannot be shown again.'
    });
  });
});

describe('tir token-factory help', () => {
  it('prints help when a group is run without a command', async () => {
    const chunks: string[] = [];
    const stdoutSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        chunks.push(String(chunk));
        return true;
      });

    try {
      for (const args of [
        [],
        ['model'],
        ['model', 'metric'],
        ['api-key'],
        ['analytics'],
        ['account']
      ]) {
        const { runtime } = await runtimeFor(clientFake());
        await createProgram(runtime).parseAsync([
          'node',
          'e2ectl',
          'tir',
          'token-factory',
          ...args
        ]);
      }
    } finally {
      stdoutSpy.mockRestore();
    }

    const output = chunks.join('');
    expect(output).toContain('Manage Token Factory');
    expect(output).toContain('Personal Access Tokens');
    expect(output).toContain('Inspect one model');
  });
});
