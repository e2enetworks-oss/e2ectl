import type { TirEndpointApiItem } from '../../../../src/tir/endpoint/types.js';
import {
  buildContainerConfigBody,
  buildFullReplaceBody,
  buildPolicyBody,
  buildUpgradeBody,
  mergedEnv
} from '../../../../src/tir/endpoint/update.js';

const RAW: TirEndpointApiItem = {
  affinity_in: [1],
  affinity_not_in: [2],
  auto_scale_policy: {
    max_replicas: 2,
    min_replicas: 1,
    rules: [{ metric: 'concurrency' }]
  },
  committed_info: {
    next_sku_item_price: { plan: { sku_item_price_id: 9100 } },
    updation_policy: 'auto_renew'
  },
  custom_endpoint_details: {
    container: {
      advance_config: { is_liveness_probe_enabled: false },
      container_name: 'img:1',
      container_type: 'private',
      private_image_details: { registry_namespace_id: 5 }
    },
    grpc_enabled: true,
    http_ports: [8080],
    metric_port: 9090,
    resource_details: {
      disk_size: 100,
      env_variables: [
        { key: 'HF_HOME', value: '/mnt/models/.cache' },
        { key: 'API_TOKEN', value: 'old' }
      ]
    },
    service_port: true,
    service_type: 'external'
  },
  dataset: { bucket: { bucket_name: 'support-data' }, id: 11 },
  dataset_storage_url: 's3://support-data/eval/v2/',
  detailed_info: { args: ['--port', '8080'], commands: [] },
  disk_path: '/mnt/models',
  framework: 'custom',
  framework_version_id: 90,
  id: 5512,
  is_auto_scale_enabled: true,
  model: { bucket: { bucket_name: 'support-bot-models' }, id: 77 },
  model_load_integration_id: 4,
  name: 'endpoint',
  private_cloud_id: 9,
  replica: 2,
  sfs_id: null,
  sfs_path: null,
  sku_details: {
    plan: { currency: 'USD', sku_item_price_id: 9001, sku_type: 'hourly' },
    specs: {
      cpu: 12,
      gpu: 1,
      gpu_card_type: 'H100',
      memory: 96,
      series: 'GPU',
      sku_id: 120
    }
  },
  storage_type: 'disk',
  storage_url: 's3://support-bot-models/weights/llama/',
  version: '1'
};

const ARGS = Buffer.from('["--port","8080"]').toString('base64');
const NO_LIST = Buffer.from('[]').toString('base64');

describe('endpoint update mapping', () => {
  it('rebuilds a full body from the raw record', () => {
    const body = buildFullReplaceBody(RAW, 'patch', { name: 'renamed' }, false);
    expect(body).toMatchObject({
      action: 'patch',
      cluster_type: 'private-cluster',
      committed_instance_policy: 'auto_renew',
      dataset_id: 11,
      dataset_path: 'eval/v2/',
      framework: 'custom',
      is_auto_scale_enabled: true,
      model_id: 77,
      model_load_integration_id: 4,
      name: 'renamed',
      next_sku_item_price_id: 9100,
      path: 'weights/llama/',
      replica: 2,
      sku_id: 120,
      sku_item_price_id: 9001
    });
    expect(body.auto_scale_policy).toMatchObject({
      rules: [{ metric: 'concurrency' }]
    });
    expect(body.detailed_info).toMatchObject({
      args: ARGS,
      commands: NO_LIST
    });
  });

  it('re-encodes the current args and commands for update_container_config', () => {
    expect(buildContainerConfigBody(RAW, {})).toMatchObject({
      args: ARGS,
      commands: NO_LIST
    });
  });

  it('sends no path without a model or dataset, and refuses one it cannot read', () => {
    const bare = buildFullReplaceBody(
      { ...RAW, dataset: null, model: null, storage_url: null },
      'patch',
      {},
      false
    );
    expect(bare).toMatchObject({ dataset_path: '', path: '' });
    expect(() =>
      buildFullReplaceBody(
        { ...RAW, storage_url: 's3://other/x/' },
        'patch',
        {},
        false
      )
    ).toThrow('the model path');
  });

  it('zeroes the replica for a stopped endpoint and keeps private config', () => {
    const body = buildFullReplaceBody(RAW, 'update', {}, true);
    expect(body.replica).toBe(0);
    const ced = body.custom_endpoint_details as Record<string, unknown>;
    expect(ced.container).toMatchObject({
      private_image_details: { registry_namespace_id: 5 }
    });
    expect(ced.metrics_port).toBe(9090);
    expect(ced.service_port).toBe(true);
  });

  it('changes only the variables named and removes only on request', () => {
    expect(
      mergedEnv(
        [
          { key: 'HF_HOME', value: '/mnt/models/.cache' },
          { key: 'E2E_TIR_API_KEY', value: 'platform' },
          { key: 'OLD', value: 'x' }
        ],
        { remove: [], set: [{ key: 'NEW', value: 'y' }] }
      )
    ).toEqual([
      { key: 'HF_HOME', value: '/mnt/models/.cache' },
      { key: 'E2E_TIR_API_KEY', value: 'platform' },
      { key: 'OLD', value: 'x' },
      { key: 'NEW', value: 'y' }
    ]);
    expect(
      mergedEnv(
        [
          { key: 'OLD', value: 'x' },
          { key: 'GONE', value: 'z' }
        ],
        { remove: ['GONE'], set: [{ key: 'OLD', value: 'new' }] }
      )
    ).toEqual([{ key: 'OLD', value: 'new' }]);
    expect(mergedEnv([], undefined)).toBeUndefined();
  });

  it('re-encodes exec probe commands the record holds as a list', () => {
    const encoded = Buffer.from('["cat","/tmp/ready"]').toString('base64');
    const raw: TirEndpointApiItem = {
      ...RAW,
      custom_endpoint_details: {
        ...RAW.custom_endpoint_details,
        container: {
          advance_config: {
            is_liveness_probe_enabled: false,
            is_readiness_probe_enabled: true,
            liveness_probe: {},
            readiness_probe: {
              commands: ['cat', '/tmp/ready'],
              protocol: 'exec'
            }
          },
          container_name: 'img:1'
        }
      }
    };
    const full = buildFullReplaceBody(raw, 'patch', {}, false);
    const fullCed = full.custom_endpoint_details as {
      container: { advance_config: Record<string, unknown> };
    };
    expect(fullCed.container.advance_config).toMatchObject({
      liveness_probe: {},
      readiness_probe: { commands: encoded, protocol: 'exec' }
    });
    const container = buildContainerConfigBody(raw, {}).container as {
      advance_config: Record<string, unknown>;
    };
    expect(container.advance_config).toMatchObject({
      readiness_probe: { commands: encoded, protocol: 'exec' }
    });
  });

  it('builds the full update_container_config block from the raw record', () => {
    const body = buildContainerConfigBody(RAW, {
      env: { remove: [], set: [{ key: 'API_TOKEN', value: 'new' }] }
    });
    expect(body).toMatchObject({
      grpc_enabled: true,
      http_ports: [8080],
      metrics_port: 9090,
      service_type: 'external'
    });
    const resource = body.resource_details as { env_variables: unknown[] };
    expect(resource.env_variables).toEqual([
      { key: 'HF_HOME', value: '/mnt/models/.cache' },
      { key: 'API_TOKEN', value: 'new' }
    ]);
  });

  it('refuses --args or --command that is not a JSON list', () => {
    expect(() =>
      buildContainerConfigBody(RAW, { args: '--port 8080' })
    ).toThrow('--args must be a JSON list');
    expect(() =>
      buildFullReplaceBody(RAW, 'patch', { command: 'serve' }, false)
    ).toThrow('--command must be a JSON list');
  });

  it('refuses a body without the required plan or container data', () => {
    expect(() =>
      buildFullReplaceBody({ ...RAW, sku_details: null }, 'patch', {}, false)
    ).toThrow('cannot be updated safely');
    expect(() =>
      buildContainerConfigBody({ ...RAW, custom_endpoint_details: {} }, {})
    ).toThrow('cannot be updated safely');
  });

  it('builds the policy and upgrade bodies', () => {
    expect(buildPolicyBody(RAW, 'hourly', 9001)).toMatchObject({
      action: 'update_reserve_instance_updation_policy',
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 9001
    });
    expect(
      buildPolicyBody(RAW, 'auto-renew', null).next_sku_item_price_id
    ).toBe(9001);
    expect(() =>
      buildPolicyBody({ ...RAW, sku_details: null }, 'auto-renew', null)
    ).toThrow('cannot be updated safely');
    const upgrade = buildUpgradeBody(RAW, 'patch', 9002, 130, false, {
      committed_replicas: 2,
      next_sku_item_price_id: 9100,
      policy: 'auto_renew',
      sku_item_price_id: 9100
    });
    expect(upgrade).toMatchObject({
      committed_instance_policy: 'auto_renew',
      committed_replicas: 2,
      next_sku_item_price_id: 9100,
      sku_id: 130,
      sku_item_price_id: 9100
    });
    expect(
      buildUpgradeBody(RAW, 'patch', 9002, 130, false, undefined)
        .sku_item_price_id
    ).toBe(9002);
  });
});

describe('endpoint update edges', () => {
  it('applies an image override', () => {
    const body = buildContainerConfigBody(RAW, { image: 'img:2' });
    expect((body.container as { container_name: string }).container_name).toBe(
      'img:2'
    );
  });

  it('lets a user value replace a kept key', () => {
    expect(
      mergedEnv([{ key: 'HF_HOME', value: 'old' }], {
        remove: [],
        set: [{ key: 'HF_HOME', value: 'new' }]
      })
    ).toEqual([{ key: 'HF_HOME', value: 'new' }]);
  });
});

describe('endpoint update with a sparse record', () => {
  const sparse: TirEndpointApiItem = {
    ...RAW,
    auto_scale_policy: null,
    custom_endpoint_details: null,
    dataset: null,
    detailed_info: null,
    model: null,
    replica: null
  };

  it('fills the blocks E2E left out with empty ones', () => {
    const body = buildFullReplaceBody(sparse, 'patch', {}, false);
    expect(body).toMatchObject({
      auto_scale_policy: { rules: [] },
      custom_endpoint_details: { grpc_enabled: false, resource_details: {} },
      detailed_info: { args: '', commands: '' },
      // No replica on the record: one worker, as the console assumes.
      replica: 1
    });
  });

  it('merges a new env into a record with no env list', () => {
    const body = buildFullReplaceBody(
      {
        ...sparse,
        custom_endpoint_details: { resource_details: { env_variables: 'x' } }
      },
      'patch',
      { env: { remove: [], set: [{ key: 'NEW', value: 'y' }] } },
      false
    );
    expect(
      (
        body.custom_endpoint_details as {
          resource_details: { env_variables: unknown };
        }
      ).resource_details.env_variables
    ).toEqual([{ key: 'NEW', value: 'y' }]);
  });

  it('re-encodes empty args for a container change without detailed info', () => {
    expect(
      buildContainerConfigBody({ ...RAW, detailed_info: null }, {})
    ).toMatchObject({ args: '', commands: '' });
  });

  it('refuses a model it cannot place in a bucket', () => {
    for (const raw of [
      { ...RAW, model: { id: 77 } },
      { ...RAW, storage_url: null }
    ]) {
      expect(() =>
        buildFullReplaceBody(
          raw as unknown as TirEndpointApiItem,
          'patch',
          {},
          false
        )
      ).toThrow(
        'E2E did not return the model path for this endpoint, so it cannot be updated safely.'
      );
    }
  });
});
