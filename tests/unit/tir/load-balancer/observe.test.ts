import {
  filterLogItems,
  toLogItems,
  toSeriesPoints
} from '../../../../src/tir/load-balancer/observe.js';
import { apiError, createHarness, failureOf, lb } from './harness.js';

describe('load balancer metric series', () => {
  // 2026-12-09 00:01 IST.
  const requestedAt = new Date('2026-12-08T18:31:00Z');

  it('rebuilds each time from its IST label and rolls back over midnight', () => {
    expect(
      toSeriesPoints(
        {
          time_series: ['11:59:45PM', '12:00:00AM', 'soon', '12:00:15AM'],
          value_series: ['1.50', '2.00', 'NaN', null]
        },
        requestedAt
      )
    ).toEqual([
      { label: '11:59:45PM', time: '2026-12-08T18:29:45Z', value: 1.5 },
      { label: '12:00:00AM', time: '2026-12-08T18:30:00Z', value: 2 },
      { label: 'soon', time: null, value: null },
      { label: '12:00:15AM', time: '2026-12-08T18:30:15Z', value: null }
    ]);
  });

  it('puts a last label ahead of now on the day before', () => {
    expect(
      toSeriesPoints(
        { time_series: ['11:00PM'], value_series: [3] },
        requestedAt
      )
    ).toEqual([{ label: '11:00PM', time: '2026-12-08T17:30:00Z', value: 3 }]);
    expect(
      toSeriesPoints(
        { time_series: ['13:00PM'], value_series: [] },
        requestedAt
      )
    ).toEqual([{ label: '13:00PM', time: null, value: null }]);
    expect(toSeriesPoints({}, requestedAt)).toEqual([]);
  });
});

describe('load balancer log shapes', () => {
  const expected = [{ lines: ['a', 'b'], pod: 'load-balancer' }];

  it('reads every shape the cluster answers', () => {
    expect(toLogItems('a\nb\n')).toEqual(expected);
    expect(toLogItems(['a', 'b'])).toEqual(expected);
    expect(toLogItems({ logs: 'a\nb' })).toEqual(expected);
    expect(toLogItems({ logs: ['a', 'b'] })).toEqual(expected);
    expect(
      toLogItems({
        logs: [
          { container_name: 'proxy', logs: ['a', 'b'], pod_name: 'lb-0' },
          { log: 'c' },
          'stray'
        ]
      })
    ).toEqual([
      { container: 'proxy', lines: ['a', 'b'], pod: 'lb-0' },
      { lines: ['c'], pod: 'pod-2' },
      { lines: [], pod: 'pod-3' }
    ]);
    expect(toLogItems({ 'lb-0': 'a\nb', skipped: 1 })).toEqual([
      { lines: ['a', 'b'], pod: 'lb-0' }
    ]);
    expect(toLogItems(null)).toEqual([]);
    expect(toLogItems([])).toEqual([]);
    expect(toLogItems({ logs: [] })).toEqual([]);
    expect(toLogItems('')).toEqual([]);
    expect(toLogItems({ logs: '\n' })).toEqual([]);
    expect(toLogItems(5)).toEqual([]);
  });

  it('filters lines ignoring case and drops empty pods', () => {
    expect(
      filterLogItems(
        [
          { lines: ['GET 200', 'GET 503'], pod: 'a' },
          { lines: ['GET 200'], pod: 'b' }
        ],
        '503'
      )
    ).toEqual([{ lines: ['GET 503'], pod: 'a' }]);
    expect(filterLogItems([{ lines: ['x'], pod: 'a' }], ' ')).toEqual([
      { lines: ['x'], pod: 'a' }
    ]);
  });
});

describe('tir load-balancer metric and log commands', () => {
  it('lists every metric value as a number', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'metric',
      'list',
      '9001',
      '--interval',
      '5m'
    ]);

    expect(harness.client.getMetricSummary).toHaveBeenCalledWith(9001, '5m');
    expect(result).toEqual({
      action: 'metric-list',
      interval: '5m',
      items: [
        {
          description: 'Total requests per second',
          key: 'request_count',
          name: 'Requests / sec',
          unit: 'req/s',
          value: 12.5
        },
        {
          description: 'Percentage of failing requests',
          key: 'error_rate',
          name: 'Error Rate',
          unit: '%',
          value: 0
        }
      ],
      load_balancer_id: 9001
    });
    expect(
      await harness.run(['metric', 'list', '9001'], { json: false })
    ).toContain('Requests / sec');
  });

  it('gets one series with the shared shape', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      'metric',
      'get',
      '9001',
      '--metric',
      'request_count',
      '--interval',
      '3h'
    ])) as Record<string, unknown>;

    expect(harness.client.getMetric).toHaveBeenCalledWith(
      9001,
      'request_count',
      '3h'
    );
    expect(result).toMatchObject({
      action: 'metric-get',
      interval: '3h',
      items: [
        {
          node: null,
          points: [
            { label: '11:58PM', value: 1.5 },
            { label: '12:00AM', value: 2 }
          ]
        }
      ],
      load_balancer_id: 9001,
      metric: 'request_count',
      unit: 'req/s'
    });
    const human = await harness.run(
      ['metric', 'get', '9001', '--metric', 'request_count'],
      { json: false }
    );
    expect(human).toBe(
      'request_count: 2 req/s at 12:00AM\nUse --json for the series.\n'
    );
  });

  it('refuses an HTTP metric on an L4 load balancer with usage', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ lb_type: 'L4', sku_item_price_id: 4102 }))
        )
      }
    });
    const error = await failureOf(
      harness.run(['metric', 'get', '9001', '--metric', 'request_count'])
    );
    expect(error.code).toBe('USAGE');
    expect(error.exitCode).toBe(2);
    expect(harness.client.getMetric).not.toHaveBeenCalled();
  });

  it('reads connection_rate on an L4 load balancer', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ lb_type: 'L4', sku_item_price_id: 4102 }))
        )
      }
    });
    const result = (await harness.run([
      'metric',
      'get',
      '9001',
      '--metric',
      'connection_rate'
    ])) as Record<string, unknown>;
    expect(harness.client.getMetric).toHaveBeenCalledWith(
      9001,
      'connection_rate',
      '1h'
    );
    expect(result).toMatchObject({ metric: 'connection_rate' });
  });

  it('makes a monitoring 412 a retryable read failure', async () => {
    const harness = await createHarness({
      client: {
        getMetric: vi.fn(() =>
          Promise.reject(
            apiError(412, 'Monitoring data not available at this moment!', {
              exitCode: 5
            })
          )
        )
      }
    });
    const error = await failureOf(
      harness.run(['metric', 'get', '9001', '--metric', 'error_rate'])
    );
    expect(error.exitCode).toBe(5);
  });

  it('needs a balancer that has been ready', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ became_ready_at: null, status: 'Initializing' }))
        )
      }
    });
    expect(
      (await failureOf(harness.run(['metric', 'list', '9001']))).code
    ).toBe('TIR_NOT_RUNNING');
  });

  it('reads the last lines by default, or seconds, and filters them', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['log', 'list', '9001', '--filter', '503'])
    ).toEqual({
      action: 'log-list',
      items: [{ container: 'proxy', lines: ['GET /api 503'], pod: 'lb-0' }],
      load_balancer_id: 9001
    });
    expect(harness.client.getLogs).toHaveBeenCalledWith(9001, {
      last_n_lines: '1000'
    });

    await harness.run(['log', 'list', '9001', '--seconds', '60']);
    expect(harness.client.getLogs).toHaveBeenLastCalledWith(9001, {
      last_n_seconds: '60'
    });
    expect(
      await harness.run(['log', 'list', '9001', '--lines', '5'], {
        json: false
      })
    ).toBe('GET /api 200\nGET /api 503\n');

    expect(
      (
        await failureOf(
          harness.run(['log', 'list', '9001', '--lines', '5', '--seconds', '5'])
        )
      ).exitCode
    ).toBe(2);
    expect(
      (await failureOf(harness.run(['log', 'list', '9001', '--lines', '0'])))
        .exitCode
    ).toBe(2);
  });

  it('prints a header per pod when there are several, and says when empty', async () => {
    const harness = await createHarness({
      client: {
        getLogs: vi.fn(() =>
          Promise.resolve([
            { logs: 'one', pod: 'lb-0' },
            { container: 'proxy', logs: 'two', pod: 'lb-1' }
          ])
        )
      }
    });
    expect(await harness.run(['log', 'list', '9001'], { json: false })).toBe(
      '== lb-0 ==\none\n== lb-1 / proxy ==\ntwo\n'
    );
    expect(
      await harness.run(['log', 'list', '9001', '--filter', 'none'], {
        json: false
      })
    ).toBe('No log lines.\n');
  });
});
