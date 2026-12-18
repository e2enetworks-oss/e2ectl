import {
  buildEndpointUrl,
  filterInferencePlans,
  findFrameworkVersion,
  isCpuOrGpuSeries,
  isRunningStatus,
  toRawStatus,
  toVisibleFrameworks
} from '../../../../src/tir/endpoint/checks.js';
import type { TirPlanItem } from '../../../../src/tir/plan/index.js';

function plan(series: string): TirPlanItem {
  return {
    available: true,
    available_nodes: null,
    committed: [],
    currency: null,
    gpu: null,
    hourly: null,
    memory: null,
    name: series,
    series,
    sku_id: null,
    variant: null,
    vcpu: null
  };
}

describe('endpoint checks', () => {
  it('builds URLs and warns on an unknown location', () => {
    expect(buildEndpointUrl('Delhi', '2', 5).url).toContain(
      'infer.e2enetworks.net'
    );
    expect(buildEndpointUrl('Chennai', '2', 5).url).toContain(
      'in-south1-infer'
    );
    expect(buildEndpointUrl('Chennai3', '2', 5).url).toContain('in-chn3-infer');
    expect(buildEndpointUrl(undefined, '2', 5).url).toBeNull();
    expect(buildEndpointUrl('Delhi', undefined, 5).url).toBeNull();
    expect(buildEndpointUrl('Mumbai', '2', 5).warning).toContain(
      'No model endpoint URL'
    );
  });

  it('filters series, statuses and visibility', () => {
    expect(['CPU', 'GPU', 'SPOT_INSTANCE'].filter(isCpuOrGpuSeries)).toEqual([
      'CPU',
      'GPU'
    ]);
    expect(
      filterInferencePlans([plan('CPU'), plan('SPOT_INSTANCE')]).map(
        (p) => p.name
      )
    ).toEqual(['CPU']);
    expect(toRawStatus('done')).toBe('Done');
    expect(toRawStatus('ready')).toBe('ready');
    expect(isRunningStatus('ready')).toBe(true);
    expect(isRunningStatus(null)).toBe(false);

    expect(
      toVisibleFrameworks([
        {
          is_internal: false,
          name: 'vllm',
          versions: [
            { id: 1, is_active: true, is_internal: false, version: 'v0.11.0' },
            { id: 2, is_active: false },
            { id: 3, is_internal: true }
          ]
        },
        { is_internal: true, name: 'internal', versions: [] }
      ]).map((framework) => ({
        creatable: framework.creatable,
        name: framework.name,
        versions: framework.versions.map((version) => [
          version.id,
          version.version
        ])
      }))
    ).toEqual([{ creatable: true, name: 'vllm', versions: [[1, 'v0.11.0']] }]);
  });

  it('refuses a framework TIR does not offer', () => {
    expect(() => findFrameworkVersion([], 'riva', 1)).toThrow(
      expect.objectContaining({
        code: 'USAGE',
        message: 'TIR does not offer the riva framework.'
      })
    );
  });
});
