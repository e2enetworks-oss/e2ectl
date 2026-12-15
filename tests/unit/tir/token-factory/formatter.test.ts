import { renderTirTokenFactoryResult } from '../../../../src/tir/token-factory/formatter.js';
import type {
  TirTokenFactoryAnalytics,
  TirTokenFactoryCommandResult,
  TirTokenFactoryKey,
  TirTokenFactoryMetrics,
  TirTokenFactoryModel
} from '../../../../src/tir/token-factory/types.js';

const MODEL: TirTokenFactoryModel = {
  additional_info: {
    capabilities: { streaming: true, vision: true },
    context_window: 100_000,
    max_output_tokens: 16_384,
    quantization: 'bf16',
    tpm_limit: 2000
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
        n_params: 1_000_000
      }
    },
    {
      description: null,
      display_name: 'Cached Input Tokens',
      id: 4,
      parameter: 'cached_input_tokens',
      pricing: { cost_per_n_params: 0.86, currency: 'INR', n_params: 1_000_000 }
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
  url_info: {}
};

const KEY: TirTokenFactoryKey = {
  block_reason: '',
  blocked_by: null,
  created_at: '2026-12-01T09:12:00Z',
  display: 'blz_...4e1a',
  expires_at: '2027-03-01T09:12:00Z',
  id: 'a'.repeat(64),
  name: 'production',
  status: 'active'
};

function render(result: TirTokenFactoryCommandResult): string {
  return renderTirTokenFactoryResult(result, false);
}

function analytics(
  overrides: Partial<TirTokenFactoryAnalytics> = {}
): TirTokenFactoryAnalytics {
  const totals = {
    cached_tokens: 4000,
    completion_tokens: 30_000,
    errors: 12,
    prompt_tokens: 60_000,
    requests: 1200,
    tokens: 90_000
  };
  return {
    bucket_seconds: 3600,
    from: 1,
    models: [
      {
        display_name: 'Gemma 4 31B',
        model_id: 'google/gemma-4-31b-it',
        requests: 800,
        tokens: 60_000
      }
    ],
    points: [],
    previous: { ...totals, requests: 1000, tokens: 80_000 },
    to: 2,
    totals,
    ...overrides
  };
}

function metrics(
  overrides: Partial<TirTokenFactoryMetrics> = {}
): TirTokenFactoryMetrics {
  return {
    bucket_seconds: 60,
    cost: { amount: 1.42, currency: 'INR' },
    from: 1,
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
        t: 1,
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
    to: 2,
    ...overrides
  };
}

describe('renderTirTokenFactoryResult', () => {
  it('renders an empty model list and a full model', () => {
    expect(render({ action: 'model-list', items: [] })).toBe(
      'No models found.\n'
    );

    const table = render({ action: 'model-list', items: [MODEL] });
    expect(table).toContain('MODEL ID');
    expect(table).toContain('28.55 INR / 47.58 INR');
    expect(table).toContain('Cached Input: 0.86 INR');

    const full = render({ action: 'model-get', item: MODEL });
    expect(full).toContain('Display name:      Gemma 4 31B');
    expect(full).toContain('Capabilities:      streaming, vision');
    expect(full).toContain('Serving precision: BF16');
    expect(full).toContain('API base URL:      https://models.example.test/v1');
    expect(full).toContain('Description:       An open multimodal model.');
    expect(full).toContain('Input:             28.55 INR / 1M tokens');
  });

  it('renders dashes for a model that says little and prices per another block', () => {
    const sparse: TirTokenFactoryModel = {
      additional_info: {},
      author: null,
      base_url: null,
      billable_model_parameters: [
        {
          description: null,
          display_name: null,
          id: null,
          parameter: 'input_tokens',
          pricing: {
            cost_per_n_params: 0.3,
            currency: 'USD',
            n_params: 1000
          }
        }
      ],
      category: null,
      description: null,
      display_name: null,
      icon: null,
      id: null,
      is_active: true,
      is_internal: false,
      name: 'sparse/model',
      url_info: {}
    };

    const output = render({ action: 'model-get', item: sparse });
    expect(output).toContain('Display name:      -');
    expect(output).toContain('Capabilities:      -');
    expect(output).toContain('Serving precision: -');
    expect(output).toMatch(/^Input: +0.30 USD \/ 1K tokens$/m);
    expect(output).toContain('Cached input:      -');
    expect(output).toContain('API base URL:      -');

    const table = render({ action: 'model-list', items: [sparse] });
    expect(table).toContain('0.30 USD / 1K tokens');
  });

  it('renders an empty key list hint and every status', () => {
    expect(render({ action: 'api-key-list', items: [] })).toBe(
      'No API keys yet. Create one with `e2ectl tir token-factory api-key create`.\n'
    );

    const table = render({
      action: 'api-key-list',
      items: [
        KEY,
        {
          ...KEY,
          blocked_by: 'project',
          id: 'b'.repeat(64),
          status: 'blocked'
        },
        {
          ...KEY,
          blocked_by: 'support',
          id: 'c'.repeat(64),
          status: 'blocked'
        },
        { ...KEY, expires_at: null, id: 'd'.repeat(64), status: 'expired' },
        { ...KEY, id: 'e'.repeat(64), status: '' }
      ]
    });
    expect(table).toContain('Active');
    expect(table).toContain('Blocked (this project)');
    expect(table).toContain('Blocked (Token Factory support)');
    expect(table).toContain('Expired');
    expect(table).toContain('Never');
    expect(table).toContain('ID');
  });

  it('renders created, blocked, unblocked and revoked keys', () => {
    expect(
      render({
        action: 'api-key-create',
        items: [
          {
            ...KEY,
            base_url: 'https://models.example.test/v1',
            key: 'blz_secret'
          }
        ],
        waited: false
      })
    ).toContain('API key (shown once): blz_secret');

    expect(
      render({
        action: 'api-key-block',
        api_key_id: KEY.id,
        changed: true,
        item: { ...KEY, block_reason: 'leaked', blocked_by: 'project' },
        waited: false
      })
    ).toBe('Blocked API key production (' + KEY.id + '). Reason: leaked.\n');

    expect(
      render({
        action: 'api-key-block',
        api_key_id: KEY.id,
        changed: true,
        item: { ...KEY, name: '' },
        waited: false
      })
    ).toBe(`Blocked API key ${KEY.id} (${KEY.id}).\n`);

    expect(
      render({
        action: 'api-key-block',
        api_key_id: KEY.id,
        changed: false,
        item: KEY,
        waited: false
      })
    ).toContain('is already blocked; nothing changed.');

    expect(
      render({
        action: 'api-key-unblock',
        api_key_id: KEY.id,
        changed: true,
        item: KEY,
        waited: false
      })
    ).toBe('Unblocked API key production (' + KEY.id + ').\n');

    expect(
      render({
        action: 'api-key-unblock',
        api_key_id: KEY.id,
        changed: false,
        item: KEY,
        waited: false
      })
    ).toContain('is not blocked; nothing changed.');

    expect(
      render({
        action: 'api-key-delete',
        api_key_id: KEY.id,
        cancelled: true,
        waited: false
      })
    ).toBe('Revoke cancelled.\n');
    expect(
      render({
        action: 'api-key-delete',
        api_key_id: KEY.id,
        cancelled: false,
        waited: false
      })
    ).toBe(`Revoked API key ${KEY.id}.\n`);
  });

  it('renders analytics with and without models and with each change note', () => {
    const empty = render({
      action: 'analytics-get',
      item: analytics({ models: [] })
    });
    expect(empty).toContain('No model usage in this interval.');
    expect(empty).toContain('+20.0% vs previous window');

    const noneBefore = render({
      action: 'analytics-get',
      item: analytics({
        previous: {
          cached_tokens: 0,
          completion_tokens: 0,
          errors: 0,
          prompt_tokens: 0,
          requests: 0,
          tokens: 0
        }
      })
    });
    expect(noneBefore).toContain('(no usage in the previous window)');

    const zero = {
      cached_tokens: 0,
      completion_tokens: 0,
      errors: 0,
      prompt_tokens: 0,
      requests: 0,
      tokens: 0
    };
    const noChange = render({
      action: 'analytics-get',
      item: analytics({
        models: [],
        previous: zero,
        totals: zero
      })
    });
    expect(noChange).toContain('(no change vs previous window)');

    const down = render({
      action: 'analytics-get',
      item: analytics({
        previous: { ...analytics().totals, requests: 2000, tokens: 200_000 }
      })
    });
    expect(down).toContain('-40.0% vs previous window');
    expect(down).toContain('MODEL');
  });

  it('renders the metrics summary, table and empty interval', () => {
    expect(
      render({ action: 'model-metric-list', item: metrics({ points: [] }) })
    ).toBe('No requests to this model in this interval.\n');

    const output = render({ action: 'model-metric-list', item: metrics() });
    expect(output).toContain('Routed: 400');
    expect(output).toContain('Failed or refused: 6 (1.5% of recorded)');
    expect(output).toContain('Cost: 1.42 INR');
    expect(output).toContain('Latency p50: 300ms');
    expect(output).toContain('TIME');

    const unpriced = render({
      action: 'model-metric-list',
      item: metrics({
        cost: null,
        summary: {
          ...metrics().summary,
          mean_latency_ms: null,
          p50_ms: null,
          p95_ms: null,
          routed: 0
        }
      })
    });
    expect(unpriced).toContain('Cost: no price for this model');
    expect(unpriced).toContain('Latency p50: -');

    const unreached = render({
      action: 'model-metric-list',
      item: metrics({
        cost: { amount: 0.001, currency: 'USD' },
        summary: { ...metrics().summary, p50_ms: null }
      })
    });
    expect(unreached).toContain('Cost: < 0.01 USD');
    expect(unreached).toContain('Latency p50: > 60s');
  });

  it('shows latency in seconds and minutes', () => {
    const output = render({
      action: 'model-metric-list',
      item: metrics({
        summary: { ...metrics().summary, p50_ms: 1500, p95_ms: 90_000 }
      })
    });
    expect(output).toContain('Latency p50: 1.5s');
    expect(output).toContain('Latency p95: 1.5m');
  });

  it('prices per million tokens when the block size is not given', () => {
    const table = render({
      action: 'model-list',
      items: [
        {
          ...MODEL,
          billable_model_parameters: MODEL.billable_model_parameters.map(
            (parameter) => ({
              ...parameter,
              pricing: { cost_per_n_params: 1.5, currency: 'INR' }
            })
          )
        }
      ]
    });
    expect(table).toContain('1.50 INR / 1.50 INR');
    expect(table).not.toContain('tokens');
  });

  it('renders every account block reason', () => {
    expect(
      render({
        action: 'account-get',
        item: { blocked: false, blocked_at: null, blocked_by: null }
      })
    ).toBe('Token Factory is not blocked for this project.\n');

    const negative = render({
      action: 'account-get',
      item: {
        blocked: true,
        blocked_at: '2026-12-06T18:20:00Z',
        blocked_by: 'negative_balance'
      }
    });
    expect(negative).toContain('the account balance is negative');
    expect(negative).toContain('Block started 2026-12-06T18:20:00Z.');

    expect(
      render({
        action: 'account-get',
        item: {
          blocked: true,
          blocked_at: null,
          blocked_by: 'customer_suspended'
        }
      })
    ).toContain('the account is suspended');

    expect(
      render({
        action: 'account-get',
        item: { blocked: true, blocked_at: null, blocked_by: 'support' }
      })
    ).toContain('by Token Factory support');

    expect(
      render({
        action: 'account-get',
        item: { blocked: true, blocked_at: null, blocked_by: null }
      })
    ).toBe('Token Factory is blocked for this project. Contact support.\n');
  });

  it('renders the JSON document unchanged', () => {
    const json = renderTirTokenFactoryResult(
      { action: 'model-list', items: [MODEL] },
      true
    );
    expect(JSON.parse(json)).toMatchObject({
      action: 'model-list',
      items: [{ name: 'google/gemma-4-31b-it' }]
    });
  });
});
