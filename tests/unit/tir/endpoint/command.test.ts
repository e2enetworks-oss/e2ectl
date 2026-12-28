import { AppError } from '../../../../src/core/errors.js';
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type {
  TirEndpointApiItem,
  TirEndpointClient
} from '../../../../src/tir/endpoint/index.js';
import type { TirDatasetClient } from '../../../../src/tir/dataset/index.js';
import type { TirModelClient } from '../../../../src/tir/model/index.js';
import type { TirPlanClient } from '../../../../src/tir/plan/index.js';
import type { TirReservedIpClient } from '../../../../src/tir/reserved-ip/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

const SECRET = 'private-registry-secret';

const RAW: TirEndpointApiItem = {
  auto_scale_policy: { max_replicas: 2, min_replicas: 1, rules: [] },
  created_at: '2026-12-01T10:00:00Z',
  custom_endpoint_details: {
    container: {
      advance_config: { is_liveness_probe_enabled: false },
      container_name: 'ghcr.io/acme/llm:1',
      container_type: 'public',
      private_image_details: {
        docker_config: { code: SECRET },
        password_auth_details: { password: SECRET }
      }
    },
    resource_details: {
      disk_size: 100,
      env_variables: [
        { key: 'API_TOKEN', value: 'customer-secret' },
        { key: 'E2E_TIR_API_KEY', value: 'platform-secret' }
      ]
    }
  },
  detailed_info: { commands: '', args: '' },
  framework: 'vllm',
  framework_version_id: 88,
  id: 5512,
  is_auto_scale_enabled: false,
  name: 'llama-chat',
  replica: 1,
  sku_details: {
    plan: {
      currency: 'USD',
      sku_item_price_id: 9001,
      sku_type: 'hourly',
      unit_price: 2.4
    },
    specs: {
      cpu: 12,
      gpu: 1,
      gpu_card_type: 'H100',
      memory: 96,
      series: 'GPU',
      sku_id: 120
    }
  },
  status: 'ready',
  storage_type: 'disk',
  updated_at: '2026-12-02T10:00:00Z'
};

function baseClient(
  overrides: Partial<TirEndpointClient> = {}
): TirEndpointClient {
  return {
    attachAlert: () => Promise.resolve({}),
    attachSecurityGroup: () => Promise.resolve({}),
    attachVpcIp: () => Promise.resolve({}),
    createEndpoint: () => Promise.resolve(RAW),
    deleteEndpoint: () => Promise.resolve(),
    deleteReplica: () => Promise.resolve(),
    detachAlert: () => Promise.resolve(),
    detachSecurityGroup: () => Promise.resolve(),
    detachVpcIp: () => Promise.resolve(),
    endpointAction: () => Promise.resolve({}),
    getAccessLog: () => Promise.resolve([]),
    getAsyncConfig: () => Promise.resolve({}),
    getEndpoint: () => Promise.resolve(RAW),
    getLogs: () => Promise.resolve([]),
    getMonitoring: () => Promise.resolve({}),
    getReplica: () => Promise.resolve({}),
    listAccessLogFiles: () => Promise.resolve([]),
    listAlertAttachments: () => Promise.resolve([]),
    listAsyncStatus: () => Promise.resolve({ rows: [], total: 0 }),
    listEndpoints: () => Promise.resolve([RAW]),
    listFrameworks: () => Promise.resolve([]),
    listReplicas: () => Promise.resolve([{ name: 'w', phase: 'Running' }]),
    listSecurityGroups: () => Promise.resolve([]),
    updateEndpoint: () => Promise.resolve({}),
    ...overrides
  };
}

async function run(
  args: string[],
  client: TirEndpointClient = baseClient(),
  planClient?: TirPlanClient,
  modelClient?: TirModelClient,
  runtimeOverrides: Partial<CliRuntime> = {}
): Promise<string> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-endpoint-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const program = createProgram(
    createTestRuntime({
      createTirEndpointClient: () => client,
      createTirReservedIpClient: () =>
        ({
          listVpcIps: () =>
            Promise.resolve([
              {
                connection_status: 'Connecting',
                created_at: '2026-12-01T10:00:00Z',
                id: 4,
                ip_address: '10.20.0.15',
                location: 'Delhi',
                service_id: null,
                service_name: '',
                service_type: '',
                status: 'Available'
              }
            ])
        }) as unknown as TirReservedIpClient,
      ...(planClient === undefined
        ? {}
        : { createTirPlanClient: () => planClient }),
      ...(modelClient === undefined
        ? {}
        : { createTirModelClient: () => modelClient }),
      stdout,
      store,
      ...runtimeOverrides
    })
  );
  await program.parseAsync(['node', 'e2ectl', ...args]);
  return stdout.buffer;
}

describe('tir endpoint commands', () => {
  it('states the allowed disk range in create help', () => {
    const program = createProgram(createTestRuntime());
    const create = program.commands
      .find((command) => command.name() === 'tir')
      ?.commands.find((command) => command.name() === 'endpoint')
      ?.commands.find((command) => command.name() === 'create');

    expect(create?.helpInformation().replaceAll(/\s+/g, ' ')).toContain(
      'Disk per worker in GB, from 10 to 2000 (default 100).'
    );
  });

  it('lists only visible frameworks and versions, marking creatable ones', async () => {
    const output = await run(
      ['--json', 'tir', 'endpoint', 'framework', 'list'],
      baseClient({
        listFrameworks: () =>
          Promise.resolve([
            {
              framework: undefined,
              is_internal: false,
              name: 'vllm',
              versions: [
                { id: 88, is_active: true, is_internal: false },
                { id: 89, is_active: true, is_internal: true }
              ]
            } as never,
            { is_internal: true, name: 'tir_optimised_framework', versions: [] }
          ])
      })
    );
    const parsed = JSON.parse(output) as {
      items: Array<
        Record<string, unknown> & { versions: Array<{ id: number }> }
      >;
    };
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]!).toMatchObject({ creatable: true, name: 'vllm' });
    expect(
      parsed.items[0]!.versions.map((version: { id: number }) => version.id)
    ).toEqual([88]);
  });

  it('lists only CPU and GPU plans and passes the framework', async () => {
    let query: unknown;
    const output = await run(
      ['--json', 'tir', 'endpoint', 'plan', 'list', '--framework', 'vllm'],
      baseClient(),
      {
        listPlans: (sent) => {
          query = sent;
          return Promise.resolve({
            CPU: [
              {
                name: 'c1',
                plans: [{ sku_item_price_id: 1, sku_type: 'hourly' }]
              }
            ],
            GPU: [
              {
                name: 'g1',
                plans: [{ sku_item_price_id: 2, sku_type: 'hourly' }]
              }
            ],
            SPOT_INSTANCE: [
              {
                name: 's1',
                plans: [{ sku_item_price_id: 3, sku_type: 'hourly' }]
              }
            ]
          } as never);
        }
      }
    );
    expect(query).toMatchObject({
      framework: 'vllm',
      service: 'inference_service'
    });
    const planOutput = JSON.parse(output) as { items: Array<{ name: string }> };
    expect(planOutput.items.map((plan) => plan.name)).toEqual(['c1', 'g1']);
  });

  it('never prints private-image secrets or env values without --show-env', async () => {
    const plain = await run(['--json', 'tir', 'endpoint', 'get', '5512']);
    expect(plain).not.toContain(SECRET);
    expect(plain).not.toContain('customer-secret');
    expect(plain).not.toContain('platform-secret');
    const env = (JSON.parse(plain) as { item: { env: unknown[] } }).item.env;
    expect(env).toEqual([{ key: 'API_TOKEN', value: null }]);

    const shown = await run([
      '--json',
      'tir',
      'endpoint',
      'get',
      '5512',
      '--show-env'
    ]);
    expect(shown).toContain('customer-secret');
    expect(shown).not.toContain('platform-secret');
    expect(shown).not.toContain(SECRET);
  });

  it('builds the URL for Delhi and null for a private endpoint', async () => {
    const publicItem = (
      JSON.parse(await run(['--json', 'tir', 'endpoint', 'get', '5512'])) as {
        item: { url: string | null };
      }
    ).item;
    expect(publicItem.url).toBe(
      'https://infer.e2enetworks.net/project/p-2/endpoint/is-5512'
    );

    const privateItem = (
      JSON.parse(
        await run(
          ['--json', 'tir', 'endpoint', 'get', '5512'],
          baseClient({
            getEndpoint: () => Promise.resolve({ ...RAW, private_cloud_id: 9 })
          })
        )
      ) as { item: { url: string | null } }
    ).item;
    expect(privateItem.url).toBeNull();

    const internalOutput = await run(
      ['tir', 'endpoint', 'get', '5512'],
      baseClient({
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            custom_endpoint_details: {
              ...RAW.custom_endpoint_details,
              http_ports: [7000],
              service_type: 'internal'
            }
          })
      })
    );
    expect(internalOutput).toContain('(none: private endpoint)');
    expect(internalOutput).not.toContain('infer.e2enetworks.net');
  });

  it('refuses to stop a committed endpoint', async () => {
    const client = baseClient({
      getEndpoint: () =>
        Promise.resolve({
          ...RAW,
          committed_info: { end_date: '2027-01-01' },
          sku_details: {
            ...RAW.sku_details,
            plan: { ...RAW.sku_details?.plan, sku_type: 'committed' }
          }
        })
    });
    await expect(
      run(['tir', 'endpoint', 'stop', '5512'], client)
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_COMMITTED' });
  });

  it('refuses to start an erroring endpoint as not stopped', async () => {
    const client = baseClient({
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'error' })
    });
    await expect(
      run(['tir', 'endpoint', 'start', '5512'], client)
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_NOT_STOPPED' });
  });

  it('makes stop on an already-stopped endpoint a no-op', async () => {
    let writes = 0;
    const client = baseClient({
      endpointAction: () => {
        writes += 1;
        return Promise.resolve({});
      },
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'stopped' })
    });
    const output = await run(
      ['--json', 'tir', 'endpoint', 'stop', '5512'],
      client
    );
    expect(writes).toBe(0);
    expect(JSON.parse(output)).toMatchObject({
      changed: false,
      action: 'stop'
    });
  });

  it('requires the project-scoped pre-read before a worker restart', async () => {
    let preRead = 0;
    let deleted = 0;
    const client = baseClient({
      deleteReplica: () => {
        deleted += 1;
        return Promise.resolve();
      },
      getEndpoint: () => {
        preRead += 1;
        return Promise.reject(
          new AppError('inference not found', {
            apiErrors: 'inference not found',
            code: 'UNAUTHORIZED',
            httpStatus: 401
          })
        );
      }
    });
    await expect(
      run(
        [
          'tir',
          'endpoint',
          'worker',
          'restart',
          '5512',
          'is-5512-a',
          '--force'
        ],
        client
      )
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    expect(preRead).toBe(1);
    expect(deleted).toBe(0);
  });

  it('sends the policy-only update action and refuses mixing flags', async () => {
    let body: Record<string, unknown> | undefined;
    const client = baseClient({
      endpointAction: (_id, sent) => {
        body = sent;
        return Promise.resolve({});
      },
      getEndpoint: () =>
        Promise.resolve({
          ...RAW,
          committed_info: { end_date: '2027-01-01' },
          sku_details: {
            ...RAW.sku_details,
            plan: { ...RAW.sku_details?.plan, sku_type: 'committed' }
          }
        })
    });
    const output = await run(
      [
        '--json',
        'tir',
        'endpoint',
        'update',
        '5512',
        '--post-commit-behavior',
        'delete',
        '--force'
      ],
      client
    );
    expect(body).toMatchObject({
      action: 'update_reserve_instance_updation_policy',
      committed_instance_policy: 'auto_terminate',
      next_sku_item_price_id: null
    });
    expect((JSON.parse(output) as { action: string }).action).toBe('update');

    await expect(
      run(
        [
          'tir',
          'endpoint',
          'update',
          '5512',
          '--post-commit-behavior',
          'delete',
          '--name',
          'new-name'
        ],
        client
      )
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('endpoint command wiring', () => {
  it('runs the read commands', async () => {
    for (const args of [
      ['tir', 'endpoint', 'framework', 'list'],
      ['tir', 'endpoint', 'list'],
      ['tir', 'endpoint', 'get', '5512'],
      ['tir', 'endpoint', 'worker', 'list', '5512'],
      ['tir', 'endpoint', 'worker', 'get', '5512', 'w'],
      ['tir', 'endpoint', 'alert', 'list', '5512'],
      ['tir', 'endpoint', 'security-group', 'list', '5512'],
      ['tir', 'endpoint', 'access-log', 'list', '5512'],
      ['tir', 'endpoint', 'access-log', 'get', '5512', '--file', 'f'],
      ['tir', 'endpoint', 'log', 'list', '5512', '--worker-name', 'w'],
      ['tir', 'endpoint', 'metric', 'list', '5512'],
      ['tir', 'endpoint', 'async', 'get', '5512'],
      ['tir', 'endpoint', 'async', 'request', 'list', '5512']
    ]) {
      const output = await run(args);
      expect(output.length).toBeGreaterThan(0);
    }
  });

  it('wires VPC attach and detach', async () => {
    const attachable = baseClient({
      listSecurityGroups: () => Promise.resolve([{ id: 3, name: 'g' }])
    });
    expect(
      await run(
        ['tir', 'endpoint', 'vpc-ip', 'attach', '5512', '--vpc-ip-id', '4'],
        attachable
      )
    ).toContain('VPC IP 4 attach scheduled');
    const withVpc = baseClient({
      getEndpoint: () => Promise.resolve({ ...RAW, vpc_ips: [{ id: 4 }] })
    });
    expect(
      await run(
        [
          'tir',
          'endpoint',
          'vpc-ip',
          'detach',
          '5512',
          '--vpc-ip-id',
          '4',
          '--force'
        ],
        withVpc
      )
    ).toContain('Detached VPC IP 4');
  });

  it('runs the write commands', async () => {
    const withAlert = baseClient({
      listAlertAttachments: () => Promise.resolve([{ alert_id: 42, id: 7 }])
    });
    for (const args of [
      ['tir', 'endpoint', 'start', '5512'],
      ['tir', 'endpoint', 'restart', '5512', '--force'],
      ['tir', 'endpoint', 'delete', '5512', '--force'],
      [
        'tir',
        'endpoint',
        'autoscale',
        'disable',
        '5512',
        '--workers',
        '1',
        '--force'
      ],
      [
        'tir',
        'endpoint',
        'autoscale',
        'update',
        '5512',
        '--min-workers',
        '1',
        '--max-workers',
        '2',
        '--metric',
        'concurrency',
        '--threshold',
        '2'
      ],
      ['tir', 'endpoint', 'alert', 'attach', '5512', '--alert-id', '1'],
      [
        'tir',
        'endpoint',
        'alert',
        'detach',
        '5512',
        '--alert-id',
        '42',
        '--force'
      ],
      [
        'tir',
        'endpoint',
        'security-group',
        'attach',
        '5512',
        '--security-group-id',
        '3'
      ],
      [
        'tir',
        'endpoint',
        'security-group',
        'detach',
        '5512',
        '--security-group-id',
        '3',
        '--force'
      ],
      ['tir', 'endpoint', 'async', 'update', '5512', '--enabled', 'false']
    ]) {
      const output = await run(args, withAlert);
      expect(output.length).toBeGreaterThan(0);
    }
  });

  it('forces a committed create under --json and waits for it', async () => {
    let body: Record<string, unknown> | undefined;
    const client = baseClient({
      createEndpoint: (request) => {
        body = request;
        return Promise.resolve(RAW);
      },
      listFrameworks: () =>
        Promise.resolve([
          {
            is_internal: false,
            name: 'vllm',
            versions: [{ gpu_image_url: { model_not_selected: 'img' }, id: 88 }]
          }
        ] as never)
    });
    const plans: TirPlanClient = {
      listPlans: () =>
        Promise.resolve({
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
          ]
        } as never)
    };
    const output = await run(
      [
        '--json',
        'tir',
        'endpoint',
        'create',
        '--name',
        'llama-chat',
        '--framework',
        'vllm',
        '--framework-version-id',
        '88',
        '--hugging-face-id',
        'meta/llama',
        '--hf-integration-id',
        '5',
        '--plan-id',
        '9001',
        '--billing-type',
        'committed',
        '--committed-plan-id',
        '9100',
        '--force',
        '--wait',
        '--wait-timeout',
        '1m'
      ],
      client,
      plans
    );
    expect(body?.sku_item_price_id).toBe(9100);
    expect(JSON.parse(output)).toMatchObject({
      action: 'create',
      waited: true
    });
  });

  it('refuses a --model-id outside the project before creating', async () => {
    let created: Record<string, unknown> | undefined;
    const client = baseClient({
      createEndpoint: (body) => {
        created = body;
        return Promise.resolve(RAW);
      },
      listFrameworks: () =>
        Promise.resolve([
          {
            is_internal: false,
            name: 'vllm',
            versions: [{ gpu_image_url: { model_selected: 'img' }, id: 88 }]
          }
        ] as never)
    });
    const plans: TirPlanClient = {
      listPlans: () =>
        Promise.resolve({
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
                }
              ],
              sku_id: 120
            }
          ]
        } as never)
    };
    const models = {
      listModels: () => Promise.resolve([{ id: 77, name: 'support-bot' }])
    } as unknown as TirModelClient;
    const args = (modelId: string): string[] => [
      '--json',
      'tir',
      'endpoint',
      'create',
      '--name',
      'llama-chat',
      '--framework',
      'vllm',
      '--framework-version-id',
      '88',
      '--model-id',
      modelId,
      '--model-serve-type',
      'full',
      '--plan-id',
      '9001'
    ];
    await expect(run(args('999'), client, plans, models)).rejects.toMatchObject(
      {
        code: 'USAGE',
        message: 'Model repository 999 is not in this project and location.'
      }
    );
    expect(created).toBeUndefined();

    await run(args('77'), client, plans, models);
    expect(created).toMatchObject({ model_id: 77 });
  });

  it('runs create, update and upgrade', async () => {
    const frameworksAndPlans = baseClient({
      listFrameworks: () =>
        Promise.resolve([
          {
            is_internal: false,
            name: 'vllm',
            versions: [{ gpu_image_url: { model_not_selected: 'img' }, id: 88 }]
          }
        ] as never),
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
    });
    const plans: TirPlanClient = {
      listPlans: () =>
        Promise.resolve({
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
                }
              ],
              sku_id: 120
            }
          ]
        } as never)
    };
    const created = await run(
      [
        'tir',
        'endpoint',
        'create',
        '--name',
        'llama-chat',
        '--framework',
        'vllm',
        '--framework-version-id',
        '88',
        '--hugging-face-id',
        'meta/llama',
        '--hf-integration-id',
        '5',
        '--plan-id',
        '9001'
      ],
      frameworksAndPlans,
      plans
    );
    expect(created.length).toBeGreaterThan(0);

    expect(
      (
        await run(
          ['tir', 'endpoint', 'update', '5512', '--name', 'x', '--force'],
          frameworksAndPlans
        )
      ).length
    ).toBeGreaterThan(0);
    expect(
      (
        await run(
          [
            'tir',
            'endpoint',
            'upgrade',
            '5512',
            '--plan-id',
            '9001',
            '--force'
          ],
          frameworksAndPlans,
          plans
        )
      ).length
    ).toBeGreaterThan(0);
  });
});

describe('endpoint command groups and prompts', () => {
  it('prints help for every group run without a command', async () => {
    for (const path of [
      ['tir', 'endpoint'],
      ['tir', 'endpoint', 'framework'],
      ['tir', 'endpoint', 'plan'],
      ['tir', 'endpoint', 'autoscale'],
      ['tir', 'endpoint', 'log'],
      ['tir', 'endpoint', 'access-log'],
      ['tir', 'endpoint', 'worker'],
      ['tir', 'endpoint', 'metric'],
      ['tir', 'endpoint', 'alert'],
      ['tir', 'endpoint', 'security-group'],
      ['tir', 'endpoint', 'vpc-ip'],
      ['tir', 'endpoint', 'async'],
      ['tir', 'endpoint', 'async', 'request']
    ]) {
      const program = createProgram(createTestRuntime());
      let group = program;
      for (const name of path) {
        group = group.commands.find((child) => child.name() === name)!;
      }
      let text = '';
      group.configureOutput({
        writeOut: (chunk) => {
          text += chunk;
        }
      });
      await program.parseAsync(['node', 'e2ectl', ...path]);
      expect(text).toContain(`Usage: e2ectl ${path.slice(1).join(' ')}`);
    }
  });

  it('prints one metric series', async () => {
    const client = baseClient({
      getMonitoring: () =>
        Promise.resolve({
          charts: {
            cpu: {
              time_series: ['2026-12-01T05:00:00+00:00'],
              value_series: [12]
            }
          }
        })
    });
    const output = await run(
      ['tir', 'endpoint', 'metric', 'get', '5512', '--metric', 'cpu'],
      client
    );
    expect(output).toBe('all:\n  05:00 12\n');
  });

  it('asks before a worker restart on a terminal', async () => {
    const confirm = vi.fn(() => Promise.resolve(false));
    let deleted = 0;
    const client = baseClient({
      deleteReplica: () => {
        deleted += 1;
        return Promise.resolve();
      }
    });
    const output = await run(
      ['tir', 'endpoint', 'worker', 'restart', '5512', 'is-5512-a'],
      client,
      undefined,
      undefined,
      { confirm, isInteractive: true }
    );
    expect(confirm).toHaveBeenCalledWith(
      'Restart worker is-5512-a? A new worker takes its place.'
    );
    expect(deleted).toBe(0);
    expect(output).toContain('Cancelled');
  });

  it('asks for the endpoint name before a delete on a terminal', async () => {
    const prompt = vi.fn(() => Promise.resolve('llama-chat'));
    let deleted = 0;
    const client = baseClient({
      deleteEndpoint: () => {
        deleted += 1;
        return Promise.resolve();
      }
    });
    await run(
      ['tir', 'endpoint', 'delete', '5512'],
      client,
      undefined,
      undefined,
      { isInteractive: true, prompt }
    );
    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining('(llama-chat): ')
    );
    expect(deleted).toBe(1);
  });

  it('checks the async dataset with the dataset client', async () => {
    let body: Record<string, unknown> | undefined;
    const client = baseClient({
      endpointAction: (_id, sent) => {
        body = sent;
        return Promise.resolve({});
      }
    });
    const stderr = new MemoryWriter();
    await run(
      [
        'tir',
        'endpoint',
        'async',
        'update',
        '5512',
        '--enabled',
        'true',
        '--dataset-id',
        '11'
      ],
      client,
      undefined,
      undefined,
      {
        createTirDatasetClient: () =>
          ({
            listDatasets: () => Promise.resolve([{ id: 11 }])
          }) as unknown as TirDatasetClient,
        stderr
      }
    );
    expect(body).toMatchObject({ async_dataset_id: 11, async_enabled: true });
    expect(stderr.buffer).toContain('Request status history is cleared.');
  });
});

describe('endpoint create on a private cluster', () => {
  it('reads the slice with the private cluster client', async () => {
    let body: Record<string, unknown> | undefined;
    const client = baseClient({
      createEndpoint: (request) => {
        body = request;
        return Promise.resolve(RAW);
      },
      listFrameworks: () =>
        Promise.resolve([
          {
            is_internal: false,
            name: 'vllm',
            versions: [
              {
                cpu_image_url: { model_not_selected: 'cpu-img' },
                id: 88
              }
            ]
          }
        ] as never)
    });
    const listProjectAllocations = vi.fn(() =>
      Promise.resolve([
        {
          id: 77,
          nodes_count: 2,
          parent_private_cluster_id: 31,
          private_cluster_name: 'gpu-pool'
        }
      ])
    );
    const plans = {
      listPlans: () =>
        Promise.resolve({
          private_cloud_details: {
            max_available_cpu: 52,
            max_available_gpu: 2,
            max_available_memory: 500
          }
        })
    } as unknown as TirPlanClient;
    await run(
      [
        '--json',
        'tir',
        'endpoint',
        'create',
        '--name',
        'llama-chat',
        '--framework',
        'vllm',
        '--framework-version-id',
        '88',
        '--hugging-face-id',
        'meta/llama',
        '--hf-integration-id',
        '5',
        '--private-cluster-id',
        '31',
        '--cpu',
        '8',
        '--memory',
        '32'
      ],
      client,
      plans,
      undefined,
      {
        createTirPrivateClusterClient: () =>
          ({ listProjectAllocations }) as never
      }
    );
    expect(listProjectAllocations).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({
      cluster_type: 'private-cluster',
      private_cloud_id: 77
    });
  });
});
