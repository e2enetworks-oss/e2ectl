import {
  toAnalytics,
  toMetrics,
  toModel
} from '../../../../src/tir/token-factory/normalize.js';

describe('token factory normalizers on loose API rows', () => {
  it('defaults a model row whose fields have the wrong types', () => {
    const model = toModel({
      additional_info: {
        capabilities: { streaming: true, tools: 'yes' }
      },
      billable_model_parameters: [
        5,
        { parameter: 'input_tokens', pricing: { currency: 'INR' } }
      ],
      is_active: 'yes',
      is_internal: 1,
      name: 'llama'
    });

    expect(model).toMatchObject({
      additional_info: { capabilities: { streaming: true } },
      billable_model_parameters: [
        {
          description: null,
          id: null,
          parameter: 'input_tokens',
          pricing: { currency: 'INR' }
        }
      ],
      is_active: true,
      is_internal: false
    });
    expect(
      toModel({ billable_model_parameters: 'none', name: 5 } as never)
    ).toMatchObject({
      billable_model_parameters: [],
      name: ''
    });
  });

  it('zeroes analytics rows that are not objects', () => {
    expect(toAnalytics({ models: [null], points: [7], totals: 'n/a' })).toEqual(
      {
        bucket_seconds: 0,
        from: 0,
        models: [{ display_name: null, model_id: '', requests: 0, tokens: 0 }],
        points: [
          {
            completion_tokens: 0,
            prompt_tokens: 0,
            requests: 0,
            t: 0,
            tokens: 0
          }
        ],
        previous: {
          cached_tokens: 0,
          completion_tokens: 0,
          errors: 0,
          prompt_tokens: 0,
          requests: 0,
          tokens: 0
        },
        to: 0,
        totals: {
          cached_tokens: 0,
          completion_tokens: 0,
          errors: 0,
          prompt_tokens: 0,
          requests: 0,
          tokens: 0
        }
      }
    );
  });

  it('has no cost without both an amount and a currency', () => {
    const metrics = toMetrics({
      cost: { amount: 12 },
      points: [null],
      summary: null
    });

    expect(metrics.cost).toBeNull();
    expect(metrics.points[0]).toMatchObject({ t: 0, total: 0, p50_ms: null });
    expect(metrics.summary).toMatchObject({ tokens: 0, p95_ms: null });
    expect(toMetrics({ cost: { currency: 'INR' } }).cost).toBeNull();
  });
});
