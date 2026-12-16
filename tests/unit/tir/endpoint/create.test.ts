import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CliRuntime } from '../../../../src/app/runtime.js';
import type { ResolvedTirCredentials } from '../../../../src/config/index.js';
import { prepareCreate } from '../../../../src/tir/endpoint/create.js';
import type { TirEndpointCreateOptions } from '../../../../src/tir/endpoint/types.js';

const credentials: ResolvedTirCredentials = {
  api_key: 'key',
  auth_token: 'token',
  location: 'Delhi',
  project_id: '2'
};

const FRAMEWORKS = [
  {
    is_internal: false,
    name: 'vllm',
    versions: [
      {
        cpu_image_url: {
          model_not_selected: 'cpu-img',
          model_selected: 'cpu-sel'
        },
        // The framework list's shape: sections of fields keyed by fieldName.
        engine_args: {
          'LLM Settings': [
            { default: 4096, fieldName: 'max_model_len', type: 'number' },
            { default: true, fieldName: 'trust_remote_code', type: 'boolean' }
          ],
          'System Settings': [
            {
              choice: ['auto', 'half'],
              default: 'auto',
              fieldName: 'dtype',
              type: 'list'
            }
          ]
        },
        auto_scale_metrics: [{ metric_key: 'queue_depth' }],
        gpu_image_url: {
          model_not_selected: 'gpu-img',
          model_selected: 'gpu-sel'
        },
        id: 88,
        is_active: true,
        is_internal: false
      }
    ]
  },
  {
    is_internal: false,
    name: 'custom',
    versions: [{ id: 90, is_active: true, is_internal: false }]
  },
  {
    is_internal: false,
    name: 'sglang',
    versions: [
      {
        gpu_image_url: {
          model_not_selected: 'sglang-img',
          model_selected: 'sglang-img'
        },
        id: 92,
        is_active: true,
        is_internal: false
      }
    ]
  },
  {
    is_internal: false,
    name: 'triton',
    versions: [
      {
        default_commands: { default: '["python","server.py"]' },
        gpu_image_url: { model_selected: 'triton-img' },
        id: 91,
        is_active: true,
        is_internal: false
      }
    ]
  }
];

const PLANS = {
  GPU: [
    {
      gpu: '1',
      gpu_card_type: 'H100',
      name: '1xH100',
      plans: [
        {
          currency: 'USD',
          sku_item_price_id: 9001,
          sku_type: 'hourly',
          unit_price: 2.4
        },
        {
          committed_days: 30,
          currency: 'USD',
          sku_item_price_id: 9100,
          sku_type: 'committed',
          unit_price: 1500
        }
      ],
      sku_id: 120
    }
  ],
  SPOT_INSTANCE: [
    {
      name: 'spot',
      plans: [{ sku_item_price_id: 3, sku_type: 'hourly', unit_price: 1 }],
      sku_id: 9
    }
  ]
};

function runtime(
  frameworks: unknown = FRAMEWORKS,
  plans: unknown = PLANS
): CliRuntime {
  return {
    createTirEndpointClient: () => ({
      listFrameworks: () => Promise.resolve(frameworks as never)
    }),
    createTirPlanClient: () => ({
      listPlans: () => Promise.resolve(plans as never)
    })
  } as unknown as CliRuntime;
}

// An override set to undefined drops that default, as an omitted flag.
type Overrides = {
  [K in keyof TirEndpointCreateOptions]?:
    TirEndpointCreateOptions[K] | undefined;
};

function options(overrides: Overrides = {}): TirEndpointCreateOptions {
  const merged: Overrides = {
    billingType: 'hourly',
    framework: 'vllm',
    frameworkVersionId: '88',
    hfIntegrationId: '5',
    huggingFaceId: 'meta-llama/Llama-3.1-8B-Instruct',
    maxWorkers: '1',
    minWorkers: '1',
    name: 'llama-chat',
    planId: '9001',
    waitTimeout: '30m',
    ...overrides
  };
  return Object.fromEntries(
    Object.entries(merged).filter(([, value]) => value !== undefined)
  ) as unknown as TirEndpointCreateOptions;
}

async function build(overrides: Overrides = {}, rt: CliRuntime = runtime()) {
  return await prepareCreate(
    rt,
    () => Promise.resolve(credentials),
    options(overrides)
  );
}

describe('endpoint create payload', () => {
  // The console's Create Endpoint body for vLLM with a Hugging Face model,
  // less the keys E2E ignores for vLLM: E2E starts vLLM with --model set to
  // the Hugging Face id only when model_load_integration_id is sent (else to
  // the empty model disk), and adds the readiness probe only when
  // advance_config is present.
  it('sends the console body for a vLLM Hugging Face deploy', async () => {
    const prepared = await build({
      huggingFaceId: 'Qwen/Qwen2.5-0.5B-Instruct',
      name: 'qwen-chat'
    });
    expect(prepared.body).toEqual({
      auto_scale_policy: {
        initial_cooldown_period: 300,
        is_hold_queue: false,
        max_replicas: 1,
        min_replicas: 1,
        rules: [],
        stability_period: 60
      },
      cluster_type: 'tir-cluster',
      custom_endpoint_details: {
        container: {
          advance_config: {
            image_pull_policy: 'Always',
            is_liveness_probe_enabled: false,
            is_readiness_probe_enabled: false
          },
          container_name: 'gpu-img',
          container_type: 'public'
        },
        grpc_enabled: false,
        http_ports: [8080],
        resource_details: {
          disk_size: 100,
          env_variables: [{ key: 'HF_HOME', value: '/mnt/models/.cache' }],
          mount_path: '/mnt/models'
        },
        service_type: 'external'
      },
      detailed_info: {
        args: '',
        commands: '',
        hugging_face_id: 'Qwen/Qwen2.5-0.5B-Instruct',
        model_serve_type: 'full-model'
      },
      disk_path: '/mnt/models',
      framework: 'vllm',
      framework_version_id: 88,
      is_auto_scale_enabled: false,
      model_load_integration_id: 5,
      name: 'qwen-chat',
      replica: 1,
      service_type: 'external',
      sku_item_price_id: 9001,
      storage_type: 'disk'
    });
  });

  it('builds a framework-mode body with the model image and HF_HOME', async () => {
    const prepared = await build({ engineArg: ['max_model_len=8192'] });
    expect(prepared.body).toMatchObject({
      cluster_type: 'tir-cluster',
      disk_path: '/mnt/models',
      framework: 'vllm',
      framework_version_id: 88,
      is_auto_scale_enabled: false,
      name: 'llama-chat',
      replica: 1,
      service_type: 'external',
      sku_item_price_id: 9001,
      storage_type: 'disk'
    });
    // E2E refuses a create whose args or commands key is missing.
    expect(prepared.body.detailed_info).toEqual({
      args: '',
      commands: '',
      engine_args: { max_model_len: 8192 },
      hugging_face_id: 'meta-llama/Llama-3.1-8B-Instruct',
      model_serve_type: 'full-model'
    });
    const ced = prepared.body.custom_endpoint_details as {
      container: { container_name: string };
      resource_details: { env_variables: unknown[] };
    };
    expect(ced.container.container_name).toBe('gpu-img');
    expect(ced.resource_details.env_variables).toEqual([
      { key: 'HF_HOME', value: '/mnt/models/.cache' }
    ]);
    expect(prepared.warnings[0]).toContain('2.4');
    expect(prepared.billing).toBeUndefined();
  });

  it('uses the selected and CPU images and default commands', async () => {
    const withRepo = await build({
      huggingFaceId: '',
      modelId: '77',
      modelServeType: 'full'
    });
    expect(
      (
        withRepo.body.custom_endpoint_details as {
          container: { container_name: string };
        }
      ).container.container_name
    ).toBe('gpu-sel');

    const cpuPlan = {
      CPU: [
        {
          cpu: '8',
          name: '8 vCPU',
          plans: [
            {
              currency: 'USD',
              sku_item_price_id: 9001,
              sku_type: 'hourly',
              unit_price: 0.2
            }
          ],
          sku_id: 1
        }
      ]
    };
    const cpu = await build({}, runtime(FRAMEWORKS, cpuPlan));
    expect(
      (
        cpu.body.custom_endpoint_details as {
          container: { container_name: string };
        }
      ).container.container_name
    ).toBe('cpu-img');

    const triton = await build(
      {
        framework: 'triton',
        frameworkVersionId: '91',
        huggingFaceId: '',
        modelId: '77'
      },
      runtime()
    );
    expect(triton.body.detailed_info).toEqual({
      args: Buffer.from('["python","server.py"]').toString('base64'),
      commands: ''
    });

    const sglang = await build({
      framework: 'sglang',
      frameworkVersionId: '92',
      huggingFaceId: 'Qwen/Qwen3-8B'
    });
    expect(sglang.body.detailed_info).toEqual({
      args: '',
      commands: '',
      hugging_face_id: 'Qwen/Qwen3-8B',
      model_serve_type: 'full-model'
    });
  });

  it('adds autoscale rules and requestRate', async () => {
    const prepared = await build({
      maxWorkers: '4',
      minWorkers: '0',
      metric: 'request-rate',
      threshold: '5'
    });
    expect(prepared.body.is_auto_scale_enabled).toBe(true);
    expect(prepared.body.auto_scale_policy).toMatchObject({
      is_hold_queue: true,
      max_replicas: 4,
      min_replicas: 0,
      rules: [{ condition_type: 'limit', metric: 'requestRate', value: 5 }]
    });
  });

  it('maps a committed create and asks with the amount', async () => {
    const prepared = await build({
      billingType: 'committed',
      committedPlanId: '9100',
      postCommitBehavior: 'delete'
    });
    expect(prepared.body).toMatchObject({
      committed_instance_policy: 'auto_terminate',
      committed_replicas: 1,
      next_sku_item_price_id: null,
      sku_item_price_id: 9100
    });
    expect(prepared.billing).toMatchObject({
      committed_plan_id: 9100,
      upfront_amount: 1500
    });
    expect(prepared.question).toContain(
      'At the end of the term the endpoint is deleted. Continue?'
    );
  });

  it('sends typed engine args by field name and drops defaults', async () => {
    const prepared = await build({
      engineArg: ['trust_remote_code=false', 'dtype=half', 'max_model_len=4096']
    });
    expect(
      (prepared.body.detailed_info as { engine_args: unknown }).engine_args
    ).toEqual({ dtype: 'half', trust_remote_code: false });
    const unchanged = await build({ engineArg: ['trust_remote_code=true'] });
    expect(
      (unchanged.body.detailed_info as Record<string, unknown>).engine_args
    ).toBeUndefined();
  });

  it('names fields, not sections, for an unknown engine arg', async () => {
    await expect(
      build({ engineArg: ['LLM Settings=x'] })
    ).rejects.toMatchObject({
      message: 'Unknown engine arg "LLM Settings" for this version.',
      suggestion: 'Allowed: max_model_len, trust_remote_code, dtype.'
    });
  });

  it.each([
    [{ engineArg: ['trust_remote_code=yes'] }, 'true or false'],
    [{ engineArg: ['max_model_len=big'] }, 'must be a number'],
    [{ engineArg: ['dtype=float8'] }, 'one of: auto, half'],
    [
      {
        framework: 'sglang',
        frameworkVersionId: '92',
        huggingFaceId: 'meta-llama/Llama-3.1-8B-Instruct',
        hfIntegrationId: '5',
        modelId: '77',
        modelServeType: 'peft'
      },
      'PEFT is only for vllm'
    ]
  ])('refuses engine arg or serve type %j', async (overrides, message) => {
    await expect(
      build(overrides as Partial<TirEndpointCreateOptions>)
    ).rejects.toThrow(message);
  });

  it.each([
    [{ framework: 'riva' }, 'cannot deploy'],
    [{ framework: 'nemo' }, 'cannot deploy'],
    [{ name: 'Bad_Name' }, 'not allowed'],
    [{ minWorkers: '3', maxWorkers: '2' }, 'greater than'],
    [{ maxWorkers: '65' }, 'at most'],
    [{ huggingFaceId: '' }, 'exactly one'],
    [{ modelId: '77' }, 'exactly one'],
    [{ huggingFaceId: '', modelId: '77' }, 'model-serve-type'],
    [{ modelServeType: 'peft' }, 'PEFT'],
    [
      { framework: 'custom', huggingFaceId: 'x', publicImage: 'i' },
      'does not take'
    ],
    [
      {
        framework: 'triton',
        frameworkVersionId: '91',
        huggingFaceId: 'x',
        modelId: '77'
      },
      'takes a repository'
    ],
    [{ engineArg: ['nope=1'] }, 'Unknown engine arg'],
    [{ disk: '5' }, 'at least'],
    [{ maxWorkers: '3', metric: 'concurrency' }, 'needs --threshold'],
    [{ maxWorkers: '3', threshold: '2' }, 'needs --metric'],
    [
      { maxWorkers: '3', metric: 'custom', threshold: '2' },
      'needs --custom-metric'
    ],
    [{ maxWorkers: '3', metric: 'bogus', threshold: '2' }, 'concurrency'],
    [
      {
        customMetric: 'gpu_temp',
        maxWorkers: '3',
        metric: 'custom',
        threshold: '2'
      },
      'does not publish the custom metric "gpu_temp"'
    ],
    [{ billingType: 'committed' }, 'Committed plan ID'],
    [
      { billingType: 'committed', committedPlanId: '9100', minWorkers: '0' },
      'at least one worker'
    ],
    [{ planId: '3' }, 'not a CPU or GPU'],
    [{ frameworkVersionId: '999' }, 'no visible version']
  ])('refuses %j', async (overrides, message) => {
    await expect(
      build(overrides as Partial<TirEndpointCreateOptions>)
    ).rejects.toThrow(message);
  });
});

describe('endpoint create extras', () => {
  it('builds a custom container body with command, args, HTTP 8080 and env', async () => {
    const prepared = await build({
      args: '["--port","8080"]',
      command: '["serve"]',
      env: ['API_KEY=abc', 'HF_HOME=/custom'],
      framework: 'custom',
      frameworkVersionId: '90',
      hfIntegrationId: undefined,
      huggingFaceId: '',
      publicImage: 'ghcr.io/acme/x:1'
    });
    const ced = prepared.body.custom_endpoint_details as {
      container: { container_name: string; container_type: string };
      http_ports: number[];
      resource_details: { env_variables: unknown[] };
    };
    expect(ced.container).toEqual({
      advance_config: {
        image_pull_policy: 'Always',
        is_liveness_probe_enabled: false,
        is_readiness_probe_enabled: false
      },
      container_name: 'ghcr.io/acme/x:1',
      container_type: 'public'
    });
    expect(ced.http_ports).toEqual([8080]);
    expect(ced.resource_details.env_variables).toEqual([
      { key: 'API_KEY', value: 'abc' },
      { key: 'HF_HOME', value: '/custom' }
    ]);
    expect((prepared.body.detailed_info as { commands: string }).commands).toBe(
      Buffer.from('["serve"]').toString('base64')
    );
  });

  it('reads --env-file and adds a custom metric rule', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-env-'));
    const file = join(dir, 'env');
    await writeFile(file, '# comment\nTOKEN=xyz\n', 'utf8');

    const prepared = await build({
      customMetric: 'queue_depth',
      envFile: file,
      maxWorkers: '3',
      metric: 'custom',
      threshold: '4'
    });
    expect(prepared.body.auto_scale_policy).toMatchObject({
      is_hold_queue: false,
      rules: [
        {
          condition_type: 'limit',
          custom_metric_name: 'queue_depth',
          metric: 'custom',
          value: 4
        }
      ]
    });
    expect(
      (
        prepared.body.custom_endpoint_details as {
          resource_details: { env_variables: unknown[] };
        }
      ).resource_details.env_variables
    ).toEqual([
      { key: 'HF_HOME', value: '/mnt/models/.cache' },
      { key: 'TOKEN', value: 'xyz' }
    ]);
  });

  it('never echoes an env value in a parse error', async () => {
    const secret = 'sk-live-4f9a1c';
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-env-'));
    const file = join(dir, 'env');
    await writeFile(file, `# comment\nA=b\n${secret}\n`, 'utf8');

    const flag = (await build({ env: ['A=b', secret] }).catch(
      (error: unknown) => error
    )) as Error;
    expect(flag.message).toBe('--env number 2 is not KEY=VALUE.');
    const line = (await build({ envFile: file }).catch(
      (error: unknown) => error
    )) as Error;
    expect(line.message).toBe('--env-file line 3 is not KEY=VALUE.');
    for (const error of [flag, line]) {
      expect(
        `${error.message} ${String((error as { suggestion?: string }).suggestion)}`
      ).not.toContain(secret);
    }
  });

  it('maps hourly and delete committed fallbacks', async () => {
    const hourly = await build({
      billingType: 'committed',
      committedPlanId: '9100',
      postCommitBehavior: 'hourly'
    });
    expect(hourly.body).toMatchObject({
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 9001
    });
    const renew = await build({
      billingType: 'committed',
      committedPlanId: '9100',
      postCommitBehavior: 'auto-renew'
    });
    expect(renew.body.next_sku_item_price_id).toBe(9100);
  });

  it('warns when the plan has no inventory', async () => {
    const nonAvailable = {
      GPU: [
        {
          gpu: '1',
          gpu_card_type: 'H100',
          is_inventory_available: false,
          name: '1xH100',
          plans: [
            {
              currency: 'USD',
              sku_item_price_id: 9001,
              sku_type: 'hourly',
              unit_price: 2.4
            }
          ],
          sku_id: 120
        }
      ]
    };
    const prepared = await build({}, runtime(FRAMEWORKS, nonAvailable));
    expect(prepared.warnings.join(' ')).toContain('no free inventory');
  });

  it.each([
    [{ env: ['nope'] }, 'KEY=VALUE'],
    [{ envFile: '/does/not/exist' }, 'Could not read'],
    [{ command: '["x"]' }, 'only for the custom'],
    [
      { hfIntegrationId: undefined, modelId: '77', modelServeType: 'peft' },
      'PEFT'
    ],
    [{ hfIntegrationId: undefined }, 'needs --hf-integration-id'],
    [
      {
        framework: 'sglang',
        frameworkVersionId: '92',
        hfIntegrationId: undefined
      },
      'needs --hf-integration-id'
    ],
    [
      {
        args: '-m server --port 8080',
        framework: 'custom',
        frameworkVersionId: '90',
        hfIntegrationId: undefined,
        huggingFaceId: '',
        publicImage: 'i'
      },
      '--args must be a JSON list'
    ],
    [
      {
        command: '"python3"',
        framework: 'custom',
        frameworkVersionId: '90',
        hfIntegrationId: undefined,
        huggingFaceId: '',
        publicImage: 'i'
      },
      '--command must be a JSON list'
    ],
    [
      {
        engineArg: ['nope=1'],
        maxWorkers: '3',
        metric: 'concurrency',
        threshold: '2'
      },
      'Unknown engine arg'
    ]
  ])('refuses %j', async (overrides, message) => {
    await expect(
      build(overrides as Partial<TirEndpointCreateOptions>)
    ).rejects.toThrow(message);
  });
});

describe('endpoint create on a private cluster', () => {
  function clusterRuntime(listPlans: ReturnType<typeof vi.fn>): CliRuntime {
    return {
      createTirEndpointClient: () => ({
        listFrameworks: () => Promise.resolve(FRAMEWORKS as never)
      }),
      createTirPlanClient: () => ({ listPlans }),
      createTirPrivateClusterClient: () => ({
        listProjectAllocations: () =>
          Promise.resolve([
            {
              id: 77,
              nodes_count: 2,
              parent_private_cluster_id: 31,
              private_cluster_name: 'gpu-pool'
            }
          ])
      })
    } as unknown as CliRuntime;
  }
  const capacity = {
    private_cloud_details: {
      max_available_cpu: 52,
      max_available_gpu: 2,
      max_available_memory: 500
    }
  };

  it('sends the slice and resources in place of a plan', async () => {
    const listPlans = vi.fn(() => Promise.resolve(capacity));

    const prepared = await build(
      {
        cpu: '26',
        gpu: '1',
        memory: '250',
        planId: undefined,
        privateClusterId: '31'
      },
      clusterRuntime(listPlans)
    );

    expect(listPlans).toHaveBeenCalledWith({
      framework: 'vllm',
      privateCloudId: 77,
      service: 'inference_service'
    });
    expect(prepared.body).toMatchObject({
      cluster_type: 'private-cluster',
      custom_endpoint_details: { container: { container_name: 'gpu-img' } },
      custom_sku: { cpu: 26, gpu: 1, memory: 250, type: 'custom' },
      private_cloud_id: 77
    });
    expect(prepared.body).not.toHaveProperty('sku_item_price_id');
    expect(prepared).toMatchObject({
      billing: undefined,
      question: undefined,
      warnings: [
        'The endpoint runs on private cluster 31 (gpu-pool), whose plan covers the compute: it is not billed per hour.'
      ]
    });
  });

  it('allows 512 workers on a private cluster, not 513', async () => {
    const prepared = await build(
      {
        cpu: '26',
        gpu: '1',
        maxWorkers: '512',
        memory: '250',
        metric: 'concurrency',
        minWorkers: '1',
        planId: undefined,
        privateClusterId: '31',
        threshold: '2'
      },
      clusterRuntime(vi.fn(() => Promise.resolve(capacity)))
    );
    expect(prepared.body).toMatchObject({
      auto_scale_policy: { max_replicas: 512 }
    });

    await expect(
      build(
        {
          cpu: '26',
          gpu: '1',
          maxWorkers: '513',
          memory: '250',
          planId: undefined,
          privateClusterId: '31'
        },
        clusterRuntime(vi.fn(() => Promise.resolve(capacity)))
      )
    ).rejects.toMatchObject({ message: '--max-workers can be at most 512.' });
  });

  it('runs the CPU image without GPUs', async () => {
    const prepared = await build(
      {
        cpu: '8',
        memory: '32',
        planId: undefined,
        privateClusterId: '31'
      },
      clusterRuntime(vi.fn(() => Promise.resolve(capacity)))
    );

    expect(prepared.body).toMatchObject({
      custom_endpoint_details: { container: { container_name: 'cpu-img' } }
    });
  });

  it('needs --plan-id or a private cluster', async () => {
    await expect(build({ planId: undefined })).rejects.toMatchObject({
      exitCode: 2,
      message: 'Pick a plan with --plan-id.'
    });
    await expect(
      build({ cpu: '8', memory: '32', privateClusterId: '31' })
    ).rejects.toMatchObject({
      exitCode: 2,
      message:
        "--plan-id does not go with --private-cluster-id: the cluster's plan covers the compute."
    });
  });
});

describe('endpoint create input checks', () => {
  const triton = {
    framework: 'triton',
    frameworkVersionId: '91',
    hfIntegrationId: undefined,
    huggingFaceId: ''
  };
  const custom = {
    framework: 'custom',
    frameworkVersionId: '90',
    hfIntegrationId: undefined,
    huggingFaceId: ''
  };

  it.each([
    [{ modelPath: 'weights/' }, '--model-path needs --model-id.'],
    [
      { ...custom, hfIntegrationId: '5', publicImage: 'i' },
      'custom does not take --hf-integration-id.'
    ],
    [
      { ...triton, publicImage: 'i', modelId: '77' },
      '--public-image is only for the custom framework.'
    ],
    [triton, 'triton needs a model repository.'],
    [{ modelServeType: 'half' }, '--model-serve-type is full or peft.'],
    [
      { committedPlanId: '9100' },
      '--committed-plan-id is for --billing-type committed.'
    ],
    [
      { postCommitBehavior: 'delete' },
      '--post-commit-behavior is for --billing-type committed.'
    ],
    [
      { billingType: 'committed', committedPlanId: '9999' },
      "Committed plan 9999 is not one of plan 1xH100's committed options."
    ],
    [
      { metric: 'concurrency' },
      '--metric, --custom-metric and --threshold are for autoscaling.'
    ],
    [
      {
        customMetric: 'queue_depth',
        maxWorkers: '3',
        metric: 'concurrency',
        threshold: '2'
      },
      '--custom-metric is only for --metric custom.'
    ],
    [
      {
        customMetric: 'queue_depth',
        maxWorkers: '3',
        metric: 'custom',
        minWorkers: '0',
        threshold: '2'
      },
      'A custom metric cannot scale to zero workers.'
    ],
    [
      { maxWorkers: '3', metric: 'concurrency', threshold: '100001' },
      '--threshold can be at most 100000.'
    ],
    [{ disk: '2001' }, '--disk can be at most 2000 GB.'],
    [custom, 'custom needs --public-image.'],
    [
      { publicImage: 'ghcr.io/acme/x:1' },
      '--public-image is only for the custom framework.'
    ],
    [
      { ...triton, engineArg: ['a=1'], modelId: '77' },
      '--engine-arg is only for vllm and sglang.'
    ],
    [{ engineArg: ['=1'] }, '--engine-arg =1 is not KEY=VALUE.'],
    [
      { engineArg: ['max_model_len'] },
      '--engine-arg max_model_len is not KEY=VALUE.'
    ]
  ])('refuses %j', async (overrides, message) => {
    await expect(
      build(overrides as Partial<TirEndpointCreateOptions>)
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2, message });
  });

  it('sends a vLLM PEFT adapter with its base model', async () => {
    const prepared = await build({ modelId: '77', modelServeType: 'peft' });
    expect(prepared.body.detailed_info).toMatchObject({
      hugging_face_id: 'meta-llama/Llama-3.1-8B-Instruct',
      model_serve_type: 'peft-model'
    });
    expect(prepared.body.model_load_integration_id).toBe(5);
    // A repository picks the model-selected image.
    expect(
      (
        prepared.body.custom_endpoint_details as {
          container: { container_name: string };
        }
      ).container.container_name
    ).toBe('gpu-sel');
  });

  it('takes a disk size and autoscale timings inside their limits', async () => {
    const prepared = await build({
      disk: '200',
      initialCooldown: '600',
      maxWorkers: '3',
      metric: 'concurrency',
      stabilityPeriod: '120',
      threshold: '2'
    });
    expect(prepared.body.auto_scale_policy).toMatchObject({
      initial_cooldown_period: 600,
      stability_period: 120
    });
    expect(
      (
        prepared.body.custom_endpoint_details as {
          resource_details: { disk_size: number };
        }
      ).resource_details.disk_size
    ).toBe(200);
  });

  it('refuses a version that has no image for the model source', async () => {
    const frameworks = [
      {
        ...FRAMEWORKS[0],
        versions: [
          {
            ...FRAMEWORKS[0]!.versions[0],
            gpu_image_url: { model_selected: 'x' }
          }
        ]
      }
    ];
    await expect(build({}, runtime(frameworks))).rejects.toMatchObject({
      code: 'USAGE',
      message: 'TIR did not give an image for this framework version.'
    });
  });

  it('skips engine arg sections and fields it cannot read', async () => {
    const frameworks = [
      {
        ...FRAMEWORKS[0],
        versions: [
          {
            ...FRAMEWORKS[0]!.versions[0],
            engine_args: {
              Broken: 'not a list',
              'LLM Settings': [
                null,
                { default: 4096, fieldName: 'max_model_len', type: 'number' }
              ]
            }
          }
        ]
      }
    ];
    const prepared = await build(
      { engineArg: ['max_model_len=8192'] },
      runtime(frameworks)
    );
    expect(prepared.body.detailed_info).toMatchObject({
      engine_args: { max_model_len: 8192 }
    });
    await expect(
      build({ engineArg: ['dtype=auto'] }, runtime(frameworks))
    ).rejects.toMatchObject({ suggestion: 'Allowed: max_model_len.' });
  });

  it('words the rate for several workers and leaves out an unknown price', async () => {
    const plans = (hourly: Record<string, unknown>, extra = {}) => ({
      GPU: [
        {
          gpu: '1',
          gpu_card_type: 'H100',
          name: '1xH100',
          plans: [
            { sku_item_price_id: 9001, sku_type: 'hourly', ...hourly },
            {
              committed_days: 30,
              sku_item_price_id: 9100,
              sku_type: 'committed'
            }
          ],
          sku_id: 120,
          ...extra
        }
      ]
    });
    const two = await build(
      { maxWorkers: '2', minWorkers: '2' },
      runtime(
        FRAMEWORKS,
        plans({ unit_price: 2.4 }, { is_inventory_available: true })
      )
    );
    // No currency on the plan: the sentence ends without a gap, and an
    // available plan adds no inventory warning.
    expect(two.warnings).toEqual([
      'This starts 2 workers at 2.4 /hour per worker; billing begins at deploy and includes model load.'
    ]);

    const unpriced = await build({}, runtime(FRAMEWORKS, plans({})));
    expect(unpriced.warnings.join(' ')).not.toContain('/hour');

    const committed = await build(
      { billingType: 'committed', committedPlanId: '9100' },
      runtime(FRAMEWORKS, plans({}))
    );
    expect(committed.question).toContain(
      'This charges the committed plan for 1 worker for 30 days'
    );
    expect(committed.billing).toMatchObject({ upfront_amount: null });
  });
});
