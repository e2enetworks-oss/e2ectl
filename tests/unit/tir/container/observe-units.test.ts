import {
  toLogLines,
  toMetricItems
} from '../../../../src/tir/container/observe.js';

describe('toLogLines', () => {
  it('flattens every shape the cluster sends', () => {
    expect(toLogLines('')).toEqual([]);
    expect(toLogLines('one\ntwo')).toEqual(['one', 'two']);
    expect(toLogLines(null)).toEqual([]);
    expect(toLogLines(undefined)).toEqual([]);
    expect(toLogLines({ reason: 'Pulling' })).toEqual(['{"reason":"Pulling"}']);
    expect(toLogLines(['plain one', 'plain two'])).toEqual([
      'plain one',
      'plain two'
    ]);
    expect(toLogLines([{ logs: ['kept', 7, 'also kept'] }])).toEqual([
      'kept',
      'also kept'
    ]);
    expect(toLogLines([{ pod_name: 'p-0' }])).toEqual(['{"pod_name":"p-0"}']);
  });
});

describe('toMetricItems', () => {
  it('turns ratios, numbers and unparseable values into rows', () => {
    expect(
      toMetricItems({
        cpu_metrics: {
          avg_cpu_utilization: 0.42,
          avg_memory_utilization: '38',
          uptime: 'not-a-number'
        }
      })
    ).toEqual([
      { name: 'cpu_utilization', unit: 'percent', value: 0.42 },
      { name: 'memory_utilization', unit: 'percent', value: 38 },
      { name: 'uptime', unit: 'seconds', value: null }
    ]);

    const gpu = toMetricItems({
      gpu_metrics: { avg_gpu_utilization: Infinity }
    });
    expect(gpu[0]).toEqual({
      name: 'gpu_utilization',
      unit: 'percent',
      value: null
    });
  });
});
