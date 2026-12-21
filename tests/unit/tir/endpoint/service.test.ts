import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type { TirDatasetClient } from '../../../../src/tir/dataset/index.js';
import type { TirEndpointAsyncUpdateOptions } from '../../../../src/tir/endpoint/types.js';
import type {
  TirEndpointApiItem,
  TirEndpointClient
} from '../../../../src/tir/endpoint/index.js';
import type { TirPrivateClusterClient } from '../../../../src/tir/private-cluster/index.js';
import {
  getEndpointRef,
  TirEndpointService,
  type TirEndpointServiceDependencies
} from '../../../../src/tir/endpoint/service.js';
import type {
  TirReservedIpClient,
  TirVpcIpApiItem
} from '../../../../src/tir/reserved-ip/index.js';
import {
  createTestConfigPath,
  MemoryWriter
} from '../../../helpers/runtime.js';

const RAW: TirEndpointApiItem = {
  async_enabled: false,
  auto_scale_policy: { max_replicas: 2, min_replicas: 1, rules: [] },
  created_at: '2026-12-01T10:00:00Z',
  current_replica_state: { running_replicas: 1, total_replicas: 1 },
  custom_endpoint_details: {
    container: {
      advance_config: {},
      container_name: 'img:1',
      container_type: 'public'
    },
    resource_details: {
      disk_size: 100,
      env_variables: [{ key: 'A', value: 'b' }]
    }
  },
  detailed_info: {},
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
  status: 'Ready',
  storage_type: 'disk'
};

function client(overrides: Partial<TirEndpointClient> = {}): TirEndpointClient {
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
    getAccessLog: () => Promise.resolve(['line']),
    getAsyncConfig: () => Promise.resolve({ async_enabled: false }),
    getEndpoint: () => Promise.resolve(RAW),
    getLogs: () =>
      Promise.resolve([{ container_name: 'main-container', lines: ['line'] }]),
    getMonitoring: () => Promise.resolve({}),
    // The detail read returns only the worker's events.
    getReplica: () =>
      Promise.resolve({
        pod_events: [
          {
            age: '2m',
            message: 'Back-off restarting failed container',
            reason: 'BackOff',
            type: 'Warning'
          },
          'not an event'
        ]
      }),
    listAccessLogFiles: () => Promise.resolve(['f']),
    listAlertAttachments: () => Promise.resolve([{ alert_id: 42, id: 7 }]),
    listAsyncStatus: () => Promise.resolve({ rows: [{ id: 1 }], total: 1 }),
    listEndpoints: () => Promise.resolve([RAW]),
    listFrameworks: () =>
      Promise.resolve([
        {
          is_internal: false,
          name: 'vllm',
          versions: [
            {
              gpu_image_url: { model_not_selected: 'gpu-img' },
              id: 88,
              is_active: true,
              is_internal: false
            }
          ]
        }
      ] as never),
    listReplicas: () =>
      Promise.resolve([
        {
          name: 'w',
          phase: 'Running',
          status: { message: '', phase: 'Ready', state: 'running' }
        },
        {
          name: 'x',
          node_name: 'node-a',
          phase: 'Pending',
          status: {
            message: 'back-off restarting failed container',
            phase: 'crashloopbackoff',
            state: 'waiting'
          }
        }
      ]),
    listSecurityGroups: () => Promise.resolve([{ id: 3, name: 'g' }]),
    updateEndpoint: () => Promise.resolve({}),
    ...overrides
  };
}

async function makeService(
  fake: TirEndpointClient,
  options: {
    confirm?: boolean;
    // What is typed at a type-the-name question.
    typed?: string;
    vpcIps?: TirVpcIpApiItem[];
    // Replaces any dependency above, or drops an optional one.
    deps?: Partial<TirEndpointServiceDependencies>;
  } = {}
): Promise<TirEndpointService> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('endpoint-service')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  return new TirEndpointService({
    confirm: () => Promise.resolve(options.confirm ?? true),
    createTirDatasetClient: () =>
      ({
        listDatasets: () => Promise.resolve([])
      }) as unknown as TirDatasetClient,
    createTirEndpointClient: () => fake,
    createTirPrivateClusterClient: () =>
      ({}) as unknown as TirPrivateClusterClient,
    createTirPlanClient: () => ({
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
        })
    }),
    createTirReservedIpClient: () =>
      ({
        listVpcIps: () => Promise.resolve(options.vpcIps ?? [])
      }) as unknown as TirReservedIpClient,
    isInteractive: true,
    pollIntervalMs: 1,
    progress: (line) => {
      new MemoryWriter().write(line);
    },
    prompt: () => Promise.resolve(options.typed ?? 'llama-chat'),
    store,
    ...options.deps
  });
}

const context = {};

describe('endpoint service flows', () => {
  it('lists with filters and gets one endpoint', async () => {
    const service = await makeService(client());
    const list = await service.list({
      ...context,
      name: ['llama'],
      status: ['ready'],
      framework: ['vllm'],
      sort: 'name',
      order: 'desc'
    });
    expect(list.items[0]).toMatchObject({
      id: 5512,
      plan: { cpu: 12, gpu: 'H100', gpu_count: 1, memory_gb: 96 },
      replicas: { committed: 0, desired: 1, running: 1 },
      status: 'ready'
    });
    const committed = await (
      await makeService(
        client({
          listEndpoints: () =>
            Promise.resolve([
              {
                ...RAW,
                committed_replicas: 2,
                current_replica_state: {
                  running_replicas: 1,
                  total_replicas: 3
                }
              }
            ])
        })
      )
    ).list({});
    expect(committed.items[0]?.replicas).toEqual({
      committed: 2,
      desired: 3,
      running: 1
    });
    const get = await service.get('5512', {});
    expect(get.item.security_groups).toEqual([{ id: 3, name: 'g' }]);
    expect(get.item.served_model).toBe('/mnt/models');
  });

  it.each([
    [{ hugging_face_id: 'Qwen/Qwen3-8B' }, 'vllm', 'Qwen/Qwen3-8B'],
    [
      { hugging_face_id: 'Qwen/Qwen3-8B', model_serve_type: 'peft-model' },
      'vllm',
      'peft-model'
    ],
    [{ hugging_face_id: 'Qwen/Qwen3-8B' }, 'sglang', 'Qwen/Qwen3-8B'],
    [{ hugging_face_id: 'Qwen/Qwen3-8B' }, 'triton', null]
  ])(
    'names the served model for %j on %s',
    async (detailed_info, framework, expected) => {
      const service = await makeService(
        client({
          getEndpoint: () =>
            Promise.resolve({ ...RAW, detailed_info, framework })
        })
      );
      const item = (await service.get('5512', {})).item;
      expect(item.served_model).toBe(expected);
      // --json carries the same sample request the human output prints.
      expect(item.sample_request).toBe(
        expected === null
          ? null
          : `curl https://infer.e2enetworks.net/project/p-2/endpoint/is-5512/v1/chat/completions -H "Authorization: Bearer <auth-token>" -H 'Content-Type: application/json' -d '{"model": "${expected}", "messages": [{"role": "user", "content": "Hello"}]}'`
      );
    }
  );

  it('starts, stops and restarts with the status gates', async () => {
    const stopped = client({
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
    });
    const startService = await makeService(stopped);
    expect(
      (await startService.start('5512', { waitTimeout: '1m' })).changed
    ).toBe(true);

    const readyService = await makeService(client());
    expect(
      (await readyService.stop('5512', { waitTimeout: '1m' })).changed
    ).toBe(true);
    expect(
      (await readyService.restart('5512', { waitTimeout: '1m' })).changed
    ).toBe(true);

    const alreadyRunning = await makeService(client());
    expect(
      (await alreadyRunning.start('5512', { waitTimeout: '1m' })).changed
    ).toBe(false);
  });

  it('updates the autoscale policy and disables it', async () => {
    const service = await makeService(client());
    const updated = await service.autoscaleUpdate('5512', {
      maxWorkers: '4',
      metric: 'concurrency',
      minWorkers: '1',
      threshold: '2'
    });
    expect(updated.auto_scale).toEqual({ enabled: true, max: 4, min: 1 });

    const disabled = await service.autoscaleDisable('5512', { workers: '2' });
    expect(disabled.auto_scale).toEqual({ enabled: false, max: 2, min: 2 });

    const cancelled = await makeService(client(), { confirm: false });
    expect(
      (await cancelled.autoscaleDisable('5512', { workers: '2' })).changed
    ).toBe(false);
  });

  it('asks with the price before raising the minimum workers', async () => {
    const asked: string[] = [];
    let sent = 0;
    const serviceFor = async (raw: Partial<TirEndpointApiItem>) =>
      await makeService(
        client({
          endpointAction: () => {
            sent += 1;
            return Promise.resolve({});
          },
          getEndpoint: () => Promise.resolve({ ...RAW, ...raw })
        }),
        {
          deps: {
            confirm: (question) => {
              asked.push(question);
              return Promise.resolve(false);
            }
          }
        }
      );
    const policy = { maxWorkers: '8', metric: 'concurrency', threshold: '2' };

    const hourly = await serviceFor({});
    expect(
      await hourly.autoscaleUpdate('5512', { ...policy, minWorkers: '4' })
    ).toMatchObject({ cancelled: true, changed: false });
    expect(asked.pop()).toBe(
      'Raise the minimum workers of model endpoint llama-chat from 1 to 4? This adds up to 3 workers at 2.4 USD per worker per hour, up to 7.2 USD per hour more. Continue?'
    );
    await hourly.autoscaleDisable('5512', { workers: '2' });
    expect(asked.pop()).toBe(
      'Set model endpoint llama-chat to 2 workers and turn autoscaling off? This adds up to 1 worker at 2.4 USD per worker per hour, up to 2.4 USD per hour more. Continue?'
    );
    await hourly.autoscaleDisable('5512', { workers: '1' });
    expect(asked.pop()).toBe(
      'Set model endpoint llama-chat to 1 worker and turn autoscaling off? Continue?'
    );

    // Workers above the committed count bill by the hour, not at the term price.
    const committed = await serviceFor({
      committed_replicas: 1,
      sku_details: {
        ...RAW.sku_details,
        plan: { currency: 'USD', sku_type: 'committed', unit_price: 1500 }
      }
    });
    await committed.autoscaleUpdate('5512', { ...policy, minWorkers: '2' });
    expect(asked.pop()).toContain(
      'This adds up to 1 worker at 2.4 USD per worker per hour'
    );
    expect(sent).toBe(0);

    await hourly.autoscaleUpdate('5512', { ...policy, minWorkers: '1' });
    await hourly.autoscaleUpdate('5512', {
      ...policy,
      force: true,
      minWorkers: '4'
    });
    expect(asked).toEqual([]);
    expect(sent).toBe(2);
  });

  it('refuses an autoscale timing past its limit instead of clamping it', async () => {
    let sent = 0;
    const service = await makeService(
      client({
        endpointAction: () => {
          sent += 1;
          return Promise.resolve({});
        }
      })
    );
    const base = {
      maxWorkers: '4',
      metric: 'concurrency',
      minWorkers: '1',
      threshold: '2'
    };
    await expect(
      service.autoscaleUpdate('5512', { ...base, initialCooldown: '999999' })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Initial cooldown (seconds) can be at most 86400.'
    });
    await expect(
      service.autoscaleUpdate('5512', { ...base, stabilityPeriod: '1801' })
    ).rejects.toMatchObject({
      suggestion: 'Pass --stability-period 1800 or less.'
    });
    expect(sent).toBe(0);
  });

  it('reads logs, replicas and access logs', async () => {
    const service = await makeService(client());
    expect(
      (await service.logList('5512', { workerName: 'w' })).containers
    ).toEqual([{ container_name: 'main-container', lines: ['line'] }]);
    expect((await service.accessLogList('5512', {})).items).toHaveLength(1);
    expect(
      (await service.accessLogGet('5512', { file: 'f' })).item.lines
    ).toEqual(['line']);
    expect((await service.workerList('5512', {})).items).toEqual([
      { name: 'w', node: null, status: 'ready' },
      { name: 'x', node: 'node-a', status: 'crashloopbackoff' }
    ]);
    // The status and message come from the list row, the events from the
    // detail read.
    expect((await service.workerGet('5512', 'x', {})).item).toEqual({
      events: [
        {
          age: '2m',
          message: 'Back-off restarting failed container',
          reason: 'BackOff',
          type: 'Warning'
        }
      ],
      message: 'back-off restarting failed container',
      name: 'x',
      node: 'node-a',
      status: 'crashloopbackoff'
    });
    expect((await service.workerGet('5512', 'w', {})).item.message).toBeNull();
    await expect(service.workerGet('5512', 'gone', {})).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Model endpoint 5512 has no worker gone.'
    });
  });

  it('lists metrics and one series', async () => {
    const monitoring = client({
      getMonitoring: () =>
        Promise.resolve({
          cards: { avg_gpu_utilization_percent: 41.5, ttft_ms: 120 },
          charts: {
            gpu_utilization_percent: {
              time_series: [
                '2026-12-01T05:00:00+00:00',
                '2026-12-01T05:01:00+00:00'
              ],
              value_series: [3, 4]
            },
            ttft_ms: {
              time_series: ['2026-12-01T05:00:00+00:00'],
              value_series: [null]
            }
          },
          per_gpu_charts: {
            gpu_utilization_percent: {
              'gpu-1': {
                time_series: ['2026-12-01T05:00:00+00:00'],
                value_series: [7]
              }
            }
          }
        })
    });
    const service = await makeService(monitoring);
    const list = await service.metricList('5512', {
      interval: '5m',
      section: 'gpu'
    });
    expect(list.items).toEqual([
      { label: null, metric: 'gpu_utilization_percent', unit: null, value: 4 },
      { label: null, metric: 'ttft_ms', unit: null, value: 120 },
      {
        label: null,
        metric: 'avg_gpu_utilization_percent',
        unit: null,
        value: 41.5
      }
    ]);
    const get = await service.metricGet('5512', {
      interval: '5m',
      metric: 'gpu_utilization_percent',
      section: 'gpu'
    });
    expect(get.items).toEqual([
      {
        node: null,
        points: [
          { label: '05:00', time: '2026-12-01T05:00:00.000Z', value: 3 },
          { label: '05:01', time: '2026-12-01T05:01:00.000Z', value: 4 }
        ]
      },
      {
        node: 'gpu-1',
        points: [{ label: '05:00', time: '2026-12-01T05:00:00.000Z', value: 7 }]
      }
    ]);
  });

  it('attaches and detaches alerts and security groups', async () => {
    const service = await makeService(client());
    expect((await service.alertList('5512', {})).items[0]).toMatchObject({
      alert_id: 42
    });
    expect(
      (await service.alertAttach('5512', { alertId: ['42'] })).done_ids
    ).toEqual([42]);
    expect(
      (await service.alertDetach('5512', { alertId: ['42'] })).done_ids
    ).toEqual([42]);
    expect((await service.securityGroupList('5512', {})).items).toHaveLength(1);
    expect(
      (await service.securityGroupAttach('5512', { securityGroupId: ['3'] }))
        .done_ids
    ).toEqual([3]);
    expect(
      (await service.securityGroupDetach('5512', { securityGroupId: ['3'] }))
        .done_ids
    ).toEqual([3]);
  });

  it('reads and updates async configuration and request statuses', async () => {
    const service = await makeService(client());
    expect((await service.asyncGet('5512', {})).item.enabled).toBe(false);
    const update = await service.asyncUpdate('5512', { enabled: 'false' });
    expect(update.changed).toBe(true);
    const requests = await service.asyncRequestList('5512', {
      interval: '30d',
      limit: '50'
    });
    expect(requests.items).toHaveLength(1);

    await expect(
      service.asyncUpdate('5512', { enabled: 'true' })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('sends async queues as route objects and reads them back', async () => {
    let body: Record<string, unknown> | undefined;
    const routes = [{ route_name: 'QUEUE_1', route_value: 'v1/completions' }];
    const service = await makeService(
      client({
        endpointAction: (_id, request) => {
          body = request;
          return Promise.resolve({});
        },
        getAsyncConfig: () =>
          Promise.resolve({ async_enabled: false, async_target_routes: routes })
      })
    );
    const update = await service.asyncUpdate('5512', {
      enabled: 'false',
      queue: ['v1/completions']
    });
    expect(body?.async_target_routes).toEqual(routes);
    expect(update.item.queues).toEqual(['QUEUE_1:v1/completions']);
    expect(update.warnings).toEqual(['Request status history is cleared.']);
  });

  describe('async update keeps what is not passed', () => {
    const CURRENT = {
      async_concurrent_workers: 8,
      async_dataset_id: 9,
      async_enabled: true,
      async_target_routes: [
        { route_name: 'QUEUE_1', route_value: 'infer' },
        { route_name: 'QUEUE_2', route_value: 'embed' }
      ]
    };

    async function sentBody(
      current: Record<string, unknown>,
      options: Partial<TirEndpointAsyncUpdateOptions>
    ): Promise<Record<string, unknown> | undefined> {
      let body: Record<string, unknown> | undefined;
      const service = await makeService(
        client({
          endpointAction: (_id, request) => {
            body = request;
            return Promise.resolve({});
          },
          getAsyncConfig: () => Promise.resolve(current)
        }),
        {
          deps: {
            createTirDatasetClient: () =>
              ({
                listDatasets: () => Promise.resolve([{ id: 9 }, { id: 10 }])
              }) as unknown as TirDatasetClient
          }
        }
      );
      await service.asyncUpdate('5512', { enabled: 'true', ...options });
      return body;
    }

    it('changes only the workers', async () => {
      expect(await sentBody(CURRENT, { concurrentWorkers: '16' })).toEqual({
        action: 'update_async_configuration',
        async_concurrent_workers: 16,
        async_dataset_id: 9,
        async_destination_type: 'dataset',
        async_enabled: true,
        async_target_routes: CURRENT.async_target_routes,
        framework: RAW.framework
      });
    });

    it('changes only the queues or the dataset', async () => {
      expect(await sentBody(CURRENT, { queue: ['v1/x'] })).toMatchObject({
        async_concurrent_workers: 8,
        async_dataset_id: 9,
        async_target_routes: [{ route_name: 'QUEUE_1', route_value: 'v1/x' }]
      });
      expect(await sentBody(CURRENT, { datasetId: '10' })).toMatchObject({
        async_concurrent_workers: 8,
        async_dataset_id: 10,
        async_target_routes: CURRENT.async_target_routes
      });
    });

    it('starts with 4 workers when async was off', async () => {
      expect(
        await sentBody(
          {
            async_concurrent_workers: 0,
            async_dataset_id: null,
            async_enabled: false,
            async_target_routes: []
          },
          { datasetId: '9' }
        )
      ).toMatchObject({
        async_concurrent_workers: 4,
        async_dataset_id: 9,
        async_target_routes: []
      });
    });

    it('sends no kept settings on a disable', async () => {
      const body = await sentBody(CURRENT, { enabled: 'false' });
      expect(body).toMatchObject({
        async_dataset_id: null,
        async_enabled: false,
        async_target_routes: []
      });
      expect(body?.async_concurrent_workers).toBeUndefined();
    });

    it('asks for --queue when the framework has no default route', async () => {
      const refuse = (apiErrors: unknown): TirEndpointClient =>
        client({
          endpointAction: () =>
            Promise.reject(
              new AppError('Bad request', {
                apiErrors,
                code: 'API_REQUEST_FAILED',
                httpStatus: 400
              })
            ),
          getAsyncConfig: () => Promise.resolve({ async_dataset_id: 9 })
        });
      await expect(
        (
          await makeService(
            refuse({
              async_target_routes:
                'async_target_routes is either invalid or not provided'
            })
          )
        ).asyncUpdate('5512', { enabled: 'true' })
      ).rejects.toMatchObject({
        message: 'This endpoint has no default queue route.',
        suggestion: 'Pass --queue with a route, such as api/v1/completion.'
      });
      await expect(
        (await makeService(refuse('something else'))).asyncUpdate('5512', {
          enabled: 'true'
        })
      ).rejects.toMatchObject({ message: 'Bad request' });
    });
  });

  it('names an attached VPC IP in the delete question', async () => {
    let asked = '';
    const store = new ConfigStore({
      configPath: createTestConfigPath('endpoint-delete-vpc')
    });
    await store.upsertProfile('default', {
      api_key: 'key',
      auth_token: 'token',
      tir: { account_id: '1', location: 'Delhi', project_id: '2' }
    });
    const service = new TirEndpointService({
      confirm: () => Promise.resolve(true),
      createTirDatasetClient: () => ({}) as unknown as TirDatasetClient,
      createTirEndpointClient: () =>
        client({
          getEndpoint: () =>
            Promise.resolve({
              ...RAW,
              vpc_ips: [{ id: 4, ip_address: '10.20.0.15' }]
            })
        }),
      createTirPrivateClusterClient: () =>
        ({}) as unknown as TirPrivateClusterClient,
      createTirPlanClient: () => ({ listPlans: () => Promise.resolve({}) }),
      createTirReservedIpClient: () =>
        ({
          listVpcIps: () => Promise.resolve([])
        }) as unknown as TirReservedIpClient,
      isInteractive: true,
      progress: () => undefined,
      prompt: (message) => {
        asked = message;
        return Promise.resolve('');
      },
      store
    });
    expect((await service.delete('5512', {})).cancelled).toBe(true);
    expect(asked).toBe(
      'Delete model endpoint llama-chat? Its workers stop and its address is released. Its VPC IP 10.20.0.15 is detached.\nType the endpoint name to confirm (llama-chat): '
    );
  });

  it('deletes once the name is typed and skips on a wrong name', async () => {
    let deleted = 0;
    const deletes = client({
      deleteEndpoint: () => {
        deleted += 1;
        return Promise.resolve();
      }
    });
    const service = await makeService(deletes);
    expect((await service.delete('5512', {})).cancelled).toBe(false);
    expect(deleted).toBe(1);

    const cancelled = await makeService(deletes, { typed: 'llama' });
    expect((await cancelled.delete('5512', {})).cancelled).toBe(true);
    expect(deleted).toBe(1);
  });

  it('updates and upgrades with the full-replace mapping', async () => {
    let body: Record<string, unknown> | undefined;
    const writes = client({
      endpointAction: (_id, sent) => {
        body = sent;
        return Promise.resolve({});
      },
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
    });
    const service = await makeService(writes);
    expect(
      (await service.update('5512', { name: 'renamed', waitTimeout: '1m' }))
        .changed
    ).toBe(true);
    expect(body).toMatchObject({ action: 'update', name: 'renamed' });

    expect(
      (
        await service.upgrade('5512', {
          billingType: 'hourly',
          planId: '9001',
          waitTimeout: '1m'
        })
      ).changed
    ).toBe(true);
    expect(body).toMatchObject({ sku_item_price_id: 9001 });
  });

  it('stops an endpoint whose committed term ended on hourly billing', async () => {
    // The term record stays after conversion; the plan is hourly now.
    let action: unknown;
    const converted = client({
      endpointAction: (_id, body) => {
        action = body;
        return Promise.resolve({});
      },
      getEndpoint: () =>
        Promise.resolve({
          ...RAW,
          committed_info: { end_date: '2026-11-01' },
          sku_details: {
            ...RAW.sku_details,
            plan: { ...RAW.sku_details?.plan, sku_type: 'hourly' }
          }
        })
    });
    const service = await makeService(converted);
    const result = await service.stop('5512', { waitTimeout: '1m' });
    expect(result.changed).toBe(true);
    expect(action).toBeDefined();
  });

  it('refuses unsafe operations before any write', async () => {
    const committed = client({
      getEndpoint: () =>
        Promise.resolve({
          ...RAW,
          committed_info: { end_date: 'x' },
          sku_details: {
            ...RAW.sku_details,
            plan: { ...RAW.sku_details?.plan, sku_type: 'committed' }
          }
        })
    });
    const committedService = await makeService(committed);
    await expect(
      committedService.stop('5512', { waitTimeout: '1m' })
    ).rejects.toMatchObject({
      code: 'TIR_ENDPOINT_COMMITTED'
    });
    await expect(
      committedService.upgrade('5512', {
        billingType: 'hourly',
        planId: '9001',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });

    const erroring = client({
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'Error' })
    });
    await expect(
      (await makeService(erroring)).start('5512', { waitTimeout: '1m' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_NOT_STOPPED' });
    await expect(
      (await makeService(erroring)).restart('5512', { waitTimeout: '1m' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_NOT_READY' });
  });
});

describe('endpoint service extras', () => {
  it('creates hourly, waits, and asks for a committed create', async () => {
    const service = await makeService(client());
    const created = await service.create({
      billingType: 'hourly',
      framework: 'vllm',
      frameworkVersionId: '88',
      hfIntegrationId: '5',
      huggingFaceId: 'meta-llama/Llama-3.1-8B-Instruct',
      maxWorkers: '1',
      minWorkers: '1',
      name: 'llama-chat',
      planId: '9001',
      wait: true,
      waitTimeout: '1m'
    });
    expect(created.items[0]?.id).toBe(5512);
    expect(created.waited).toBe(true);
    expect(created.warnings?.[0]).toContain('2.4 USD/hour per worker');

    let sent = 0;
    const cancelled = await makeService(
      client({
        createEndpoint: () => {
          sent += 1;
          return Promise.resolve(RAW);
        }
      }),
      { confirm: false }
    );
    const declined = await cancelled.create({
      billingType: 'committed',
      committedPlanId: '9100',
      framework: 'vllm',
      frameworkVersionId: '88',
      hfIntegrationId: '5',
      huggingFaceId: 'meta-llama/Llama-3.1-8B-Instruct',
      maxWorkers: '1',
      minWorkers: '1',
      name: 'llama-chat',
      planId: '9001',
      waitTimeout: '1m'
    });
    expect(declined).toMatchObject({
      action: 'create',
      cancelled: true,
      items: [],
      waited: false
    });
    expect(sent).toBe(0);
  });

  // E2E turns a restarting worker's endpoint from error back to deploying,
  // so --wait reads through error and only the timeout ends it.
  it('keeps waiting through error until ready or the timeout', async () => {
    const createOptions = {
      billingType: 'hourly' as const,
      framework: 'vllm',
      frameworkVersionId: '88',
      hfIntegrationId: '5',
      huggingFaceId: 'meta-llama/Llama-3.1-8B-Instruct',
      maxWorkers: '1',
      minWorkers: '1',
      name: 'llama-chat',
      planId: '9001',
      wait: true
    };
    const statuses = ['deploying', 'error', 'deploying', 'error', 'Ready'];
    let reads = 0;
    const flapping = await makeService(
      client({
        getEndpoint: () =>
          Promise.resolve({ ...RAW, status: statuses[reads++] ?? 'Ready' })
      })
    );
    const created = await flapping.create({
      ...createOptions,
      waitTimeout: '1m'
    });
    expect(created.items[0]?.status).toBe('ready');
    expect(reads).toBe(5);

    const stuck = await makeService(
      client({
        getEndpoint: () => Promise.resolve({ ...RAW, status: 'error' })
      })
    );
    await expect(
      stuck.create({ ...createOptions, waitTimeout: '1s' })
    ).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      suggestion: expect.stringContaining(
        'endpoint log list 5512 --worker-name <worker>'
      )
    });
  });

  it('reports a declined restart, update or upgrade as cancelled', async () => {
    let sent = 0;
    const service = await makeService(
      client({
        endpointAction: () => {
          sent += 1;
          return Promise.resolve({});
        }
      }),
      { confirm: false }
    );
    const results = [
      await service.restart('5512', { waitTimeout: '1m' }),
      await service.update('5512', { name: 'renamed', waitTimeout: '1m' }),
      await service.upgrade('5512', {
        billingType: 'hourly',
        planId: '9001',
        waitTimeout: '1m'
      })
    ];
    for (const result of results) {
      expect(result).toMatchObject({
        cancelled: true,
        changed: false,
        endpoint_id: 5512,
        waited: false
      });
    }
    expect(results.map((result) => result.action)).toEqual([
      'restart',
      'update',
      'upgrade'
    ]);
    expect(sent).toBe(0);
  });

  it('names the id arguments as the usage lines do', async () => {
    const service = await makeService(client());
    await expect(service.get('abc', {})).rejects.toMatchObject({
      suggestion: expect.stringContaining('<endpointId>')
    });
    await expect(service.workerGet('5512', '', {})).rejects.toMatchObject({
      suggestion: expect.stringContaining('<workerName>')
    });
  });

  it('checks a new name with the create rule', async () => {
    let sent = 0;
    const service = await makeService(
      client({
        endpointAction: () => {
          sent += 1;
          return Promise.resolve({});
        }
      })
    );
    for (const name of ['a'.repeat(51), 'a--b', 'Llama']) {
      await expect(
        service.update('5512', { name, waitTimeout: '1m' })
      ).rejects.toMatchObject({ code: 'USAGE' });
    }
    expect(sent).toBe(0);
  });

  it('never echoes an env value in an update parse error', async () => {
    const secret = 'sk-live-4f9a1c';
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-env-'));
    const file = join(dir, 'env');
    await writeFile(file, `A=b\n${secret}\n`, 'utf8');
    const service = await makeService(client());
    await expect(
      service.update('5512', { env: [secret], waitTimeout: '1m' })
    ).rejects.toMatchObject({ message: '--env number 1 is not KEY=VALUE.' });
    await expect(
      service.update('5512', { envFile: file, waitTimeout: '1m' })
    ).rejects.toMatchObject({ message: '--env-file line 2 is not KEY=VALUE.' });
  });

  it('updates a custom container, the policy, and a same value', async () => {
    let body: Record<string, unknown> | undefined;
    const custom = client({
      endpointAction: (_id, sent) => {
        body = sent;
        return Promise.resolve({});
      },
      getEndpoint: () =>
        Promise.resolve({
          ...RAW,
          detailed_info: { args: ['serve'], commands: [] },
          framework: 'custom',
          status: 'Stopped'
        })
    });
    const service = await makeService(custom);
    const updated = await service.update('5512', {
      env: ['A=c'],
      waitTimeout: '1m'
    });
    expect(updated.changed).toBe(true);
    expect(body).toMatchObject({
      args: Buffer.from('["serve"]').toString('base64'),
      commands: Buffer.from('[]').toString('base64')
    });

    await expect(
      service.update('5512', {
        env: ['A=c'],
        name: 'renamed',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });

    const same = await makeService(
      client({
        getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
      })
    );
    expect(
      (await same.update('5512', { name: 'llama-chat', waitTimeout: '1m' }))
        .changed
    ).toBe(false);
  });

  it('keeps the other variables and removes only the named one', async () => {
    const sent: Record<string, unknown>[] = [];
    const fake = client({
      endpointAction: (_id, body) => {
        sent.push(body);
        return Promise.resolve({});
      }
    });
    const questions: string[] = [];
    const service = await makeService(fake, {
      deps: {
        confirm: (question: string) => {
          questions.push(question);
          return Promise.resolve(true);
        }
      }
    });
    const envOf = (body: Record<string, unknown>): unknown =>
      (
        body.custom_endpoint_details as {
          resource_details: { env_variables: unknown };
        }
      ).resource_details.env_variables;

    await service.update('5512', { env: ['NEW=1'], waitTimeout: '1m' });
    await service.update('5512', { removeEnv: ['A'], waitTimeout: '1m' });
    expect(sent.map(envOf)).toEqual([
      [
        { key: 'A', value: 'b' },
        { key: 'NEW', value: '1' }
      ],
      []
    ]);
    expect(questions).toEqual([
      'This restarts the endpoint.',
      'This removes A and restarts the endpoint.'
    ]);

    for (const options of [
      { removeEnv: ['HF_HOME'] },
      { removeEnv: ['E2E_TIR_API_KEY'] },
      { removeEnv: ['MISSING'] },
      { env: ['A=c'], removeEnv: ['A'] },
      { postCommitBehavior: 'delete' as const, removeEnv: ['A'] }
    ]) {
      await expect(
        service.update('5512', { ...options, waitTimeout: '1m' })
      ).rejects.toMatchObject({ code: 'USAGE' });
    }
    expect(sent).toHaveLength(2);
  });

  it('asks before an endpoint is set to delete itself', async () => {
    let sent = 0;
    const questions: string[] = [];
    const service = await makeService(
      client({
        endpointAction: () => {
          sent += 1;
          return Promise.resolve({});
        },
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            committed_info: {
              end_date: '2027-01-01T00:00:00Z',
              updation_policy: 'auto_renew'
            },
            sku_details: {
              ...RAW.sku_details,
              plan: { ...RAW.sku_details?.plan, sku_type: 'committed' }
            }
          })
      }),
      {
        deps: {
          confirm: (question: string) => {
            questions.push(question);
            return Promise.resolve(false);
          }
        }
      }
    );
    const result = await service.update('5512', {
      postCommitBehavior: 'delete',
      waitTimeout: '1m'
    });
    expect(result).toMatchObject({ cancelled: true, changed: false });
    expect(questions).toEqual([
      'Endpoint 5512 will be deleted when its committed term ends at 2027-01-01T00:00:00Z. Continue?'
    ]);
    expect(sent).toBe(0);
  });

  it('sends the next plan the new post-commit behavior needs', async () => {
    let body: Record<string, unknown> | undefined;
    let sent = 0;
    const committed = (
      policy: string,
      next: number,
      skuId = 120
    ): TirEndpointClient =>
      client({
        endpointAction: (_id, payload) => {
          body = payload;
          sent += 1;
          return Promise.resolve({});
        },
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            committed_info: {
              next_sku_item_price: { plan: { sku_item_price_id: next } },
              updation_policy: policy
            },
            sku_details: {
              plan: {
                currency: 'USD',
                sku_item_price_id: 9100,
                sku_type: 'committed'
              },
              specs: { ...RAW.sku_details?.specs, sku_id: skuId }
            }
          })
      });

    // hourly -> auto-renew renews the committed plan, not the saved hourly one
    await (
      await makeService(committed('convert_to_hourly_billing', 9001))
    ).update('5512', { postCommitBehavior: 'auto-renew', waitTimeout: '1m' });
    expect(body).toEqual({
      action: 'update_reserve_instance_updation_policy',
      committed_instance_policy: 'auto_renew',
      next_sku_item_price_id: 9100
    });

    // auto-renew -> hourly moves to the same SKU's hourly plan
    await (
      await makeService(committed('auto_renew', 9100))
    ).update('5512', { postCommitBehavior: 'hourly', waitTimeout: '1m' });
    expect(body).toMatchObject({
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 9001
    });

    await (
      await makeService(committed('auto_renew', 9100))
    ).update('5512', { postCommitBehavior: 'delete', waitTimeout: '1m' });
    expect(body).toMatchObject({
      committed_instance_policy: 'auto_terminate',
      next_sku_item_price_id: null
    });

    sent = 0;
    await expect(
      (await makeService(committed('auto_renew', 9100, 999))).update('5512', {
        postCommitBehavior: 'hourly',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(sent).toBe(0);
  });

  it('returns the endpoint as it is after a post-commit change', async () => {
    let sent = false;
    const setup = (afterwards: () => Promise<TirEndpointApiItem>) => {
      sent = false;
      return client({
        endpointAction: () => {
          sent = true;
          return Promise.resolve({});
        },
        getEndpoint: () =>
          sent
            ? afterwards()
            : Promise.resolve({
                ...RAW,
                committed_info: { updation_policy: 'auto_renew' },
                sku_details: { plan: { sku_type: 'committed' } }
              })
      });
    };
    const options = {
      force: true,
      postCommitBehavior: 'delete' as const,
      waitTimeout: '1m'
    };

    const result = await (
      await makeService(
        setup(() =>
          Promise.resolve({
            ...RAW,
            committed_info: { updation_policy: 'auto_terminate' },
            sku_details: { plan: { sku_type: 'committed' } }
          })
        )
      )
    ).update('5512', options);
    expect(result.item?.committed?.renewal).toBe('delete');

    await expect(
      (
        await makeService(setup(() => Promise.reject(new Error('lost'))))
      ).update('5512', options)
    ).rejects.toMatchObject({ doneIds: [5512], exitCode: 1 });
  });

  it('refuses a post-commit behavior on an hourly endpoint', async () => {
    let sent = 0;
    const service = await makeService(
      client({
        endpointAction: () => {
          sent += 1;
          return Promise.resolve({});
        }
      })
    );
    await expect(
      service.update('5512', {
        postCommitBehavior: 'auto-renew',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: '--post-commit-behavior is only for a committed endpoint.'
    });
    expect(sent).toBe(0);
  });

  it('maps a hourly to committed upgrade and refuses cross-series when stopped', async () => {
    let body: Record<string, unknown> | undefined;
    const running = client({
      endpointAction: (_id, sent) => {
        body = sent;
        return Promise.resolve({});
      }
    });
    const service = await makeService(running);
    const upgrade = await service.upgrade('5512', {
      billingType: 'committed',
      committedPlanId: '9100',
      planId: '9001',
      waitTimeout: '1m'
    });
    expect(upgrade.billing).toMatchObject({ committed_plan_id: 9100 });
    expect(body).toMatchObject({
      committed_instance_policy: 'auto_renew',
      next_sku_item_price_id: 9100,
      sku_item_price_id: 9100
    });

    const cpuPlanClient = client({
      getEndpoint: () =>
        Promise.resolve({
          ...RAW,
          sku_details: {
            plan: { sku_item_price_id: 9001, sku_type: 'hourly' },
            specs: {
              cpu: 8,
              gpu: 0,
              gpu_card_type: null,
              memory: 32,
              series: 'CPU',
              sku_id: 1
            }
          },
          status: 'Stopped'
        })
    });
    const stopped = await makeService(cpuPlanClient);
    await expect(
      stopped.upgrade('5512', {
        billingType: 'hourly',
        planId: '9001',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('treats running as ready when waiting', async () => {
    let reads = 0;
    const starting = client({
      getEndpoint: () => {
        reads += 1;
        return Promise.resolve({
          ...RAW,
          status: reads === 1 ? 'Stopped' : 'Running'
        });
      }
    });
    const started = await (
      await makeService(starting)
    ).start('5512', { wait: true, waitTimeout: '1m' });
    expect(started.item?.status).toBe('running');
    expect(reads).toBe(2);
  });

  it('waits on stop and restart, and refuses an unknown metric', async () => {
    let reads = 0;
    const stopping = client({
      getEndpoint: () => {
        reads += 1;
        return Promise.resolve({
          ...RAW,
          status: reads === 1 ? 'Ready' : 'Stopped'
        });
      }
    });
    const service = await makeService(stopping);
    expect(
      (await service.stop('5512', { wait: true, waitTimeout: '1m' })).waited
    ).toBe(true);

    const ready = client();
    expect(
      (
        await (
          await makeService(ready)
        ).restart('5512', { wait: true, waitTimeout: '1m' })
      ).waited
    ).toBe(true);

    await expect(
      (await makeService(client())).metricGet('5512', {
        interval: '5m',
        metric: 'nope',
        section: 'overview'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses alert attach before ready and keeps done ids on a group failure', async () => {
    const notReady = client({
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'Deploying' })
    });
    await expect(
      (await makeService(notReady)).alertAttach('5512', { alertId: ['1'] })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_NOT_RUNNING' });

    const failing = client({
      attachSecurityGroup: () => Promise.reject(new Error('boom'))
    });
    await expect(
      (await makeService(failing)).securityGroupAttach('5512', {
        securityGroupId: ['1']
      })
    ).rejects.toThrow('boom');
  });

  it('keeps the done ids when a later detach fails', async () => {
    const failOnSecond = (): (() => Promise<void>) => {
      let calls = 0;
      return () => {
        calls += 1;
        return calls === 1
          ? Promise.resolve()
          : Promise.reject(
              new AppError('Bad request.', {
                code: 'API_REQUEST_FAILED',
                exitCode: 1
              })
            );
      };
    };
    const service = await makeService(
      client({
        detachAlert: failOnSecond(),
        detachSecurityGroup: failOnSecond(),
        listAlertAttachments: () =>
          Promise.resolve([
            { alert_id: 42, id: 7 },
            { alert_id: 43, id: 8 }
          ])
      })
    );
    await expect(
      service.alertDetach('5512', { alertId: ['42', '43'], force: true })
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      doneIds: [42],
      message: 'Alert 43 could not be detached from model endpoint 5512.'
    });
    await expect(
      service.securityGroupDetach('5512', {
        force: true,
        securityGroupId: ['3', '4']
      })
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED', doneIds: [3] });
  });

  it('validates the async dataset and maps a missing endpoint', async () => {
    const missing = client({
      getEndpoint: () =>
        Promise.reject(
          new AppError('inference not found', {
            apiErrors: 'inference not found',
            code: 'UNAUTHORIZED',
            httpStatus: 401
          })
        )
    });
    await expect(
      (await makeService(missing)).get('5512', {})
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    const service = await makeService(client());
    await expect(
      service.asyncUpdate('5512', { datasetId: '9', enabled: 'true' })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses log --lines with --seconds', async () => {
    await expect(
      (await makeService(client())).logList('5512', {
        lines: '10',
        seconds: '30',
        workerName: 'w'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('endpoint service edges', () => {
  it('maps a missing pre-read and a dynamo teardown', async () => {
    const missing = client({
      getEndpoint: () =>
        Promise.reject(
          new AppError('gone', { code: 'NOT_FOUND', httpStatus: 404 })
        )
    });
    await expect(
      (await makeService(missing)).delete('5512', {})
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });

    const dynamo = client({
      deleteEndpoint: () =>
        Promise.reject(
          new AppError('dynamo refuses', {
            apiErrors: 'dynamo teardown refused',
            code: 'API_REQUEST_FAILED',
            httpStatus: 412
          })
        )
    });
    await expect(
      (await makeService(dynamo)).delete('5512', {})
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN'
    });
  });

  it('refuses autoscale errors', async () => {
    const stopped = client({
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
    });
    await expect(
      (await makeService(stopped)).autoscaleUpdate('5512', {
        maxWorkers: '2',
        metric: 'concurrency',
        minWorkers: '1',
        threshold: '2'
      })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_NOT_RUNNING' });

    const pd = client({
      getEndpoint: () => Promise.resolve({ ...RAW, framework: 'vllm_pd' })
    });
    await expect(
      (await makeService(pd)).autoscaleUpdate('5512', {
        maxWorkers: '2',
        metric: 'concurrency',
        minWorkers: '1',
        threshold: '2'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });

    const committed = client({
      getEndpoint: () =>
        Promise.resolve({
          ...RAW,
          committed_replicas: 3
        })
    });
    await expect(
      (await makeService(committed)).autoscaleUpdate('5512', {
        maxWorkers: '4',
        metric: 'concurrency',
        minWorkers: '1',
        threshold: '2'
      })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_COMMITTED' });
  });

  it('reports no done ids when an autoscale or async write fails', async () => {
    const service = await makeService(
      client({
        endpointAction: () =>
          Promise.reject(
            new AppError('Bad request.', {
              code: 'API_REQUEST_FAILED',
              exitCode: 1
            })
          )
      })
    );
    const failures = [
      () =>
        service.autoscaleUpdate('5512', {
          maxWorkers: '2',
          metric: 'concurrency',
          minWorkers: '1',
          threshold: '2'
        }),
      () => service.autoscaleDisable('5512', { force: true, workers: '1' }),
      () => service.asyncUpdate('5512', { enabled: 'false' })
    ];
    for (const failure of failures) {
      await expect(failure()).rejects.toMatchObject({
        code: 'API_REQUEST_FAILED',
        doneIds: undefined
      });
    }
  });

  it('cancels detach operations', async () => {
    const service = await makeService(client(), { confirm: false });
    expect(
      (await service.alertDetach('5512', { alertId: ['42'] })).cancelled
    ).toBe(true);
    expect(
      (await service.securityGroupDetach('5512', { securityGroupId: ['3'] }))
        .cancelled
    ).toBe(true);
  });

  it('lists metric cards and validates the replica and status', async () => {
    const cards = client({
      getMonitoring: () =>
        Promise.resolve({
          cards: { avg_temp_celsius: 8 }
        })
    });
    const list = await (
      await makeService(cards)
    ).metricList('5512', {
      interval: '5m',
      section: 'gpu'
    });
    expect(list.items).toEqual([
      { label: null, metric: 'avg_temp_celsius', unit: null, value: 8 }
    ]);

    await expect(
      (await makeService(client())).metricList('5512', {
        interval: '5m',
        workerName: 'not-mine',
        section: 'overview'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });

    const stopped = client({
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
    });
    await expect(
      (await makeService(stopped)).metricList('5512', {
        interval: '5m',
        section: 'overview'
      })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_NOT_RUNNING' });
  });

  it('returns an async request id filter, log seconds and access log fields', async () => {
    const service = await makeService(
      client({
        listAccessLogFiles: () =>
          Promise.resolve(['2026-12-01-05', '2026-12-01-06'])
      })
    );
    expect(
      (
        await service.asyncRequestList('5512', {
          interval: '1h',
          limit: '0',
          requestId: 'r1'
        })
      ).truncated
    ).toBe(false);
    expect(
      (await service.logList('5512', { workerName: 'w', seconds: '30' }))
        .containers
    ).toEqual([{ container_name: 'main-container', lines: ['line'] }]);
    expect((await service.accessLogList('5512', {})).items).toEqual([
      { name: '2026-12-01-05' },
      { name: '2026-12-01-06' }
    ]);
  });

  it('upgrades hourly with a warning and waits for a stopped endpoint to stay stopped', async () => {
    const service = await makeService(client());
    const result = await service.upgrade('5512', {
      billingType: 'hourly',
      planId: '9001',
      waitTimeout: '1m'
    });
    expect(result.warnings?.[0]).toContain('new rate');

    const stopped = await makeService(
      client({
        getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
      })
    );
    const waited = await stopped.upgrade('5512', {
      billingType: 'hourly',
      planId: '9001',
      wait: true,
      waitTimeout: '2s'
    });
    expect(waited).toMatchObject({ item: { status: 'stopped' }, waited: true });
  });

  it('rejects an alert that is not attached', async () => {
    const service = await makeService(
      client({ listAlertAttachments: () => Promise.resolve([]) })
    );
    await expect(
      service.alertDetach('5512', { alertId: ['42'] })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_ALERT_NOT_ATTACHED' });

    // Checked for every id first, so nothing is detached.
    const detachAlert = vi.fn(() => Promise.resolve());
    const partly = await makeService(
      client({
        detachAlert,
        listAlertAttachments: () =>
          Promise.resolve([{ alert: { id: 1, name: 'cpu' }, id: 900 }])
      })
    );
    await expect(
      partly.alertDetach('5512', { alertId: ['1', '999'] })
    ).rejects.toMatchObject({ doneIds: [], message: /Alert 999 is not/ });
    expect(detachAlert).not.toHaveBeenCalled();
  });

  it('enables async with an existing dataset', async () => {
    const service = await makeService(
      client({
        getAsyncConfig: () =>
          Promise.resolve({
            async_concurrent_workers: 1,
            async_dataset_id: 9,
            async_enabled: true
          })
      })
    );
    // The dependency returns no datasets, so a missing one is a usage error.
    await expect(
      service.asyncUpdate('5512', { datasetId: '9', enabled: 'true' })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('endpoint service remaining edges', () => {
  it('resolves an endpoint ref only when ready', async () => {
    expect(await getEndpointRef(client(), 5512)).toEqual({
      name: 'llama-chat',
      resource_ref: '5512'
    });
    const notReady = client({
      getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
    });
    await expect(getEndpointRef(notReady, 5512)).rejects.toMatchObject({
      code: 'TIR_ENDPOINT_NOT_READY'
    });
  });

  it('validates every autoscale input', async () => {
    const service = await makeService(client());
    const base = { maxWorkers: '3', minWorkers: '1', threshold: '2' };
    await expect(service.autoscaleUpdate('5512', base)).rejects.toMatchObject({
      code: 'USAGE'
    });
    await expect(
      service.autoscaleUpdate('5512', { ...base, metric: 'bogus' })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.autoscaleUpdate('5512', { ...base, metric: 'custom' })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.autoscaleUpdate('5512', {
        ...base,
        metric: 'custom',
        customMetric: 'q',
        minWorkers: '0'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.autoscaleUpdate('5512', {
        ...base,
        customMetric: 'q',
        metric: 'concurrency'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.autoscaleUpdate('5512', {
        maxWorkers: '3',
        metric: 'concurrency',
        minWorkers: '1'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.autoscaleUpdate('5512', {
        maxWorkers: '3',
        metric: 'concurrency',
        minWorkers: '1',
        threshold: '100001'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.autoscaleUpdate('5512', {
        maxWorkers: '2',
        metric: 'concurrency',
        minWorkers: '4',
        threshold: '2'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('checks a custom autoscale metric against the framework list', async () => {
    let sent = false;
    const service = await makeService(
      client({
        endpointAction: () => {
          sent = true;
          return Promise.resolve({});
        },
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            framework_auto_scale_metrics: [{ metric_key: 'queue_depth' }]
          })
      })
    );
    const options = {
      maxWorkers: '3',
      metric: 'custom',
      minWorkers: '1',
      threshold: '2'
    };
    await expect(
      service.autoscaleUpdate('5512', { ...options, customMetric: 'gpu_temp' })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'vllm does not publish the custom metric "gpu_temp".'
    });
    expect(sent).toBe(false);
    await service.autoscaleUpdate('5512', {
      ...options,
      customMetric: 'queue_depth'
    });
    expect(sent).toBe(true);

    const custom = await makeService(
      client({
        getEndpoint: () => Promise.resolve({ ...RAW, framework: 'custom' })
      })
    );
    expect(
      (
        await custom.autoscaleUpdate('5512', {
          ...options,
          customMetric: 'anything'
        })
      ).changed
    ).toBe(true);
  });

  it('rejects a bad queue and a clashing rename', async () => {
    const service = await makeService(client());
    await expect(
      service.asyncUpdate('5512', { enabled: 'false', queue: [' '] })
    ).rejects.toMatchObject({ code: 'USAGE' });
    // The console refuses a leading slash, dots and spaces in a route.
    // A long refused route fails at once rather than backtracking.
    for (const route of [
      '/infer',
      'v1.0/x',
      'api v1',
      `api/v1/${'a'.repeat(40)}.json`
    ]) {
      await expect(
        service.asyncUpdate('5512', { enabled: 'false', queue: [route] })
      ).rejects.toMatchObject({ code: 'USAGE' });
    }
    // Only the console's worker counts are offered.
    await expect(
      service.asyncUpdate('5512', { concurrentWorkers: '3', enabled: 'false' })
    ).rejects.toMatchObject({ code: 'USAGE' });

    const clashing = client({
      listEndpoints: () => Promise.resolve([{ ...RAW, id: 1, name: 'taken' }])
    });
    await expect(
      (await makeService(clashing)).update('5512', {
        name: 'taken',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_NAME_TAKEN' });
  });

  it('maps create failures', async () => {
    const make = (message: string, status: number) =>
      client({
        createEndpoint: () =>
          Promise.reject(
            new AppError(message, {
              apiErrors: message,
              code: 'API_REQUEST_FAILED',
              httpStatus: status
            })
          )
      });
    const opts = {
      billingType: 'hourly' as const,
      framework: 'vllm',
      frameworkVersionId: '88',
      hfIntegrationId: '5',
      huggingFaceId: 'meta/llama',
      maxWorkers: '1',
      minWorkers: '1',
      name: 'llama-chat',
      planId: '9001',
      waitTimeout: '1m'
    };
    await expect(
      (
        await makeService(make('Inference With Same Name Already exists', 400))
      ).create(opts)
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_NAME_TAKEN' });
    await expect(
      (
        await makeService(make('SKU Inventory temporarily unavailable', 412))
      ).create(opts)
    ).rejects.toMatchObject({ code: 'TIR_NO_CAPACITY' });
    await expect(
      (await makeService(make('Insufficient Credits!', 412))).create(opts)
    ).rejects.toMatchObject({ code: 'TIR_INSUFFICIENT_CREDIT' });
    await expect(
      (
        await makeService(
          make(
            '{"detailed_info":"inappropriate format of args and commands"}',
            400
          )
        )
      ).create(opts)
    ).rejects.toMatchObject({
      message: 'E2E could not read --command or --args.',
      suggestion: expect.stringContaining('--command and --args') as string
    });
    await expect(
      (await makeService(make('boom', 500))).create(opts)
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
    // A create that may have gone through keeps saying so, whatever its text.
    const uncertain = new AppError('failed', {
      apiErrors: 'Inference With Same Name Already exists',
      code: 'TIR_WRITE_UNCERTAIN',
      httpStatus: 502
    });
    await expect(
      (
        await makeService(
          client({ createEndpoint: () => Promise.reject(uncertain) })
        )
      ).create(opts)
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('refuses unsafe upgrade inputs', async () => {
    const service = await makeService(client());
    await expect(
      service.upgrade('5512', {
        billingType: 'hourly',
        committedPlanId: '9100',
        planId: '9001',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.upgrade('5512', {
        billingType: 'committed',
        committedPlanId: '9999',
        planId: '9001',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });

    // A committed plan needs a running worker; refuse before asking (a
    // declined question would resolve as cancelled instead).
    const stopped = await makeService(
      client({
        getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
      }),
      { confirm: false }
    );
    await expect(
      stopped.upgrade('5512', {
        billingType: 'committed',
        committedPlanId: '9100',
        planId: '9001',
        waitTimeout: '1m'
      })
    ).rejects.toThrow('A stopped endpoint cannot move to a committed plan.');
  });
});

describe('endpoint VPC IP', () => {
  const vpcIp: TirVpcIpApiItem = {
    connection_status: 'Connecting',
    created_at: '2026-12-01T10:00:00Z',
    id: 4,
    ip_address: '10.20.0.15',
    location: 'Delhi',
    service_id: null,
    service_name: '',
    service_type: '',
    status: 'Available'
  };

  function withVpcIps(rows: Record<string, unknown>[]) {
    return client({
      getEndpoint: () => Promise.resolve({ ...RAW, vpc_ips: rows })
    });
  }

  it('attaches a reserved VPC IP and reads its status', async () => {
    const attachVpcIp = vi.fn(() => Promise.resolve({}));
    const service = await makeService(client({ attachVpcIp }), {
      vpcIps: [vpcIp]
    });

    await expect(service.vpcAttach('5512', { vpcIpId: '4' })).resolves.toEqual({
      action: 'vpc-ip-attach',
      connection_status: 'connecting',
      done_ids: [4],
      endpoint_id: 5512,
      vpc_ip_ids: [4]
    });
    expect(attachVpcIp).toHaveBeenCalledWith(5512, 4);
  });

  it('reports a VPC IP that is already attached without attaching again', async () => {
    const attachVpcIp = vi.fn(() => Promise.resolve({}));
    const service = await makeService(
      client({
        attachVpcIp,
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            vpc_ips: [{ connection_status: 'Connected', id: 4 }]
          })
      }),
      { vpcIps: [vpcIp] }
    );

    const result = await service.vpcAttach('5512', { vpcIpId: '4' });
    expect(result.connection_status).toBe('connected');
    expect(result.done_ids).toEqual([]);
    expect(attachVpcIp).not.toHaveBeenCalled();
  });

  it('refuses a second VPC IP on the same endpoint', async () => {
    const service = await makeService(withVpcIps([{ id: 9 }]));
    await expect(
      service.vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_VPC_ALREADY_ATTACHED' });
  });

  it('needs a security group before attaching a VPC IP', async () => {
    const service = await makeService(
      client({ listSecurityGroups: () => Promise.resolve([]) }),
      { vpcIps: [vpcIp] }
    );
    await expect(
      service.vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_VPC_SECURITY_GROUP' });
  });

  it('says where to find VPC IPs when the id is unknown', async () => {
    const service = await makeService(client(), { vpcIps: [vpcIp] });
    await expect(
      service.vpcAttach('5512', { vpcIpId: '99' })
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      suggestion: expect.stringContaining('tir vpc-ip list') as string
    });

    const empty = await makeService(client(), { vpcIps: [] });
    await expect(
      empty.vpcAttach('5512', { vpcIpId: '99' })
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      suggestion: expect.stringContaining('e2ectl tir vpc-ip create') as string
    });
  });

  it('never rewords a VPC attach or detach whose outcome is unknown', async () => {
    const uncertain = new AppError(
      'A VPC is already attached to the instance. VPC IP not found. Failed to detach VPC IP.',
      { code: 'TIR_WRITE_UNCERTAIN', httpStatus: 500 }
    );
    const service = await makeService(
      client({
        attachVpcIp: () => Promise.reject(uncertain),
        detachVpcIp: () => Promise.reject(uncertain)
      }),
      { vpcIps: [vpcIp] }
    );
    await expect(service.vpcAttach('5512', { vpcIpId: '4' })).rejects.toBe(
      uncertain
    );

    const attached = await makeService(
      client({
        detachVpcIp: () =>
          Promise.reject(
            new AppError('VPC IP is in connecting state', {
              code: 'TIR_WRITE_UNCERTAIN',
              httpStatus: 500
            })
          ),
        getEndpoint: () => Promise.resolve({ ...RAW, vpc_ips: [{ id: 4 }] })
      })
    );
    await expect(
      attached.vpcDetach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('explains a VPC attach that the API refuses', async () => {
    const fail = (message: string, httpStatus: number) =>
      client({
        attachVpcIp: () =>
          Promise.reject(
            new AppError(message, {
              code: 'API_REQUEST_FAILED',
              httpStatus
            })
          )
      });

    await expect(
      (
        await makeService(fail('VPC IP not found', 404), { vpcIps: [vpcIp] })
      ).vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    await expect(
      (
        await makeService(
          fail(
            'At least one security group must be attached to the inference while attaching VPC.',
            400
          ),
          { vpcIps: [vpcIp] }
        )
      ).vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_VPC_SECURITY_GROUP' });
    await expect(
      (
        await makeService(
          fail('A VPC is already attached to the instance.', 400),
          { vpcIps: [vpcIp] }
        )
      ).vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_VPC_ALREADY_ATTACHED' });
    await expect(
      (
        await makeService(fail('Failed to attach VPC IP.', 412), {
          vpcIps: [vpcIp]
        })
      ).vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('detaches after confirmation', async () => {
    const detachVpcIp = vi.fn(() => Promise.resolve());
    const service = await makeService(
      client({
        detachVpcIp,
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            vpc_ips: [
              {
                connection_status: 'Connected',
                id: 4,
                ip_address: '10.20.0.15'
              }
            ]
          })
      })
    );

    await expect(
      service.vpcDetach('5512', { vpcIpId: '4' })
    ).resolves.toMatchObject({
      action: 'vpc-ip-detach',
      cancelled: false,
      changed: true,
      done_ids: [4]
    });
    expect(detachVpcIp).toHaveBeenCalledWith(5512, 4);
  });

  it('cancels a VPC detach when the question is declined', async () => {
    const detachVpcIp = vi.fn(() => Promise.resolve());
    const service = await makeService(
      client({
        detachVpcIp,
        getEndpoint: () => Promise.resolve({ ...RAW, vpc_ips: [{ id: 4 }] })
      }),
      { confirm: false }
    );
    await expect(
      service.vpcDetach('5512', { vpcIpId: '4' })
    ).resolves.toMatchObject({
      action: 'vpc-ip-detach',
      cancelled: true,
      changed: false,
      done_ids: []
    });
    expect(detachVpcIp).not.toHaveBeenCalled();
  });

  it('refuses to detach a VPC IP that is not attached', async () => {
    const service = await makeService(client());
    await expect(
      service.vpcDetach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_VPC_IP_NOT_ATTACHED' });
  });

  it('explains a VPC detach that the API refuses', async () => {
    await expect(
      (
        await makeService(
          client({
            detachVpcIp: () =>
              Promise.reject(
                new AppError('not found', {
                  code: 'API_REQUEST_FAILED',
                  httpStatus: 404
                })
              ),
            getEndpoint: () => Promise.resolve({ ...RAW, vpc_ips: [{ id: 4 }] })
          })
        )
      ).vpcDetach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_VPC_IP_NOT_ATTACHED' });
    await expect(
      (
        await makeService(
          client({
            detachVpcIp: () =>
              Promise.reject(
                new AppError('VPC IP cannot be detached in Connecting state.', {
                  code: 'API_REQUEST_FAILED',
                  httpStatus: 400
                })
              ),
            getEndpoint: () => Promise.resolve({ ...RAW, vpc_ips: [{ id: 4 }] })
          })
        )
      ).vpcDetach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_ENDPOINT_VPC_CONNECTING' });
    await expect(
      (
        await makeService(
          client({
            detachVpcIp: () =>
              Promise.reject(
                new AppError('Failed to detach VPC IP.', {
                  code: 'API_REQUEST_FAILED',
                  httpStatus: 412
                })
              ),
            getEndpoint: () => Promise.resolve({ ...RAW, vpc_ips: [{ id: 4 }] })
          })
        )
      ).vpcDetach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('shows the attached VPC IPs on get', async () => {
    const service = await makeService(
      withVpcIps([
        {
          connection_status: 'Connected',
          egress_ip: '10.20.0.99',
          id: 4,
          ip_address: '10.20.0.15',
          vpc_details: { name: 'prod-vpc' }
        },
        {}
      ])
    );
    const result = await service.get('5512', {});
    expect(result.item.vpc_ips).toEqual([
      {
        connection_status: 'connected',
        egress_ip: '10.20.0.99',
        id: 4,
        ip_address: '10.20.0.15',
        name: 'prod-vpc'
      },
      {
        connection_status: null,
        egress_ip: null,
        id: 0,
        ip_address: null,
        name: null
      }
    ]);
  });
});

describe('endpoint service reads and mapping', () => {
  it('sorts ascending when --order is not desc', async () => {
    const listEndpoints = vi.fn(() => Promise.resolve([RAW]));
    await (await makeService(client({ listEndpoints }))).list({ sort: 'name' });
    expect(listEndpoints).toHaveBeenCalledWith({ orderBy: 'name' });
  });

  it('shows a committed term that ends in deletion, and a record with no resources', async () => {
    const service = await makeService(
      client({
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            committed_info: {
              end_date: '2027-01-01',
              updation_policy: 'auto_terminate'
            },
            custom_endpoint_details: { container: {} },
            disk_size: 50,
            sku_details: {
              ...RAW.sku_details,
              plan: { ...RAW.sku_details!.plan, sku_type: 'committed' }
            }
          } as never)
      })
    );
    const item = (await service.get('5512', {})).item;
    expect(item.committed).toEqual({
      end_up_to: '2027-01-01',
      renewal: 'delete'
    });
    // Without resource_details the disk comes from the top-level field.
    expect(item.storage).toEqual({ disk_size_gb: 50, type: 'disk' });
    expect(item.env).toEqual([]);
  });

  it('reads a worker status string and leaves a missing one null', async () => {
    const service = await makeService(
      client({
        listReplicas: () =>
          Promise.resolve([
            { name: 'is-5512-a', status: 'Running' },
            { name: 'is-5512-b' }
          ])
      })
    );
    expect((await service.workerList('5512', {})).items).toEqual([
      { name: 'is-5512-a', node: null, status: 'running' },
      { name: 'is-5512-b', node: null, status: null }
    ]);
  });

  it('reads metric cards and series in every shape E2E sends', async () => {
    const getMonitoring = vi.fn(() =>
      Promise.resolve({
        cards: { errors: 'n/a', rps: '5' },
        charts: {
          bad: 5,
          empty: {},
          latency: {
            time_series: [1796101200, 1796101260000, 'not a date', true],
            value_series: ['7', 'bad', 1, 2]
          }
        }
      })
    );
    const service = await makeService(client({ getMonitoring }));
    const list = await service.metricList('5512', {
      interval: '5m',
      workerName: 'is-5512-a',
      section: 'overview'
    });
    expect(getMonitoring).toHaveBeenCalledWith(5512, 'overview', {
      interval: '5m',
      replica: 'is-5512-a'
    });
    // Charts without points are dropped; a card that is not a number is null.
    expect(list.items).toEqual([
      { label: null, metric: 'latency', unit: null, value: 2 },
      { label: null, metric: 'errors', unit: null, value: null },
      { label: null, metric: 'rps', unit: null, value: 5 }
    ]);
    const get = await service.metricGet('5512', {
      interval: '5m',
      metric: 'latency',
      section: 'overview'
    });
    expect(get.items[0]?.points).toEqual([
      { label: '05:00', time: '2026-12-01T05:00:00.000Z', value: 7 },
      { label: '05:01', time: '2026-12-01T05:01:00.000Z', value: null },
      { label: 'not a date', time: null, value: 1 },
      { label: 'true', time: null, value: 2 }
    ]);
    await expect(
      service.metricGet('5512', {
        interval: '5m',
        metric: 'bad',
        section: 'overview'
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Unknown metric "bad".',
      suggestion: expect.stringContaining('Metrics with a series: ') as unknown
    });
  });

  it('refuses an interval the dashboard does not offer', async () => {
    const getMonitoring = vi.fn(() => Promise.resolve({}));
    await expect(
      (await makeService(client({ getMonitoring }))).metricList('5512', {
        interval: '2h',
        section: 'overview'
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: '--interval 2h is not supported.'
    });
    expect(getMonitoring).not.toHaveBeenCalled();
  });

  it('maps a missing endpoint in getEndpointRef', async () => {
    await expect(
      getEndpointRef(
        client({
          getEndpoint: () =>
            Promise.reject(
              new AppError('missing', { code: 'NOT_FOUND', httpStatus: 404 })
            )
        }),
        5512
      )
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Model endpoint 5512 was not found.'
    });
  });
});

describe('endpoint service writes', () => {
  it('restarts a worker after the question, or not at all', async () => {
    const deleteReplica = vi.fn(() => Promise.resolve());
    const forced = await (
      await makeService(client({ deleteReplica }))
    ).workerRestart('5512', 'is-5512-a', { force: true });
    expect(deleteReplica).toHaveBeenCalledWith(5512, 'is-5512-a');
    expect(forced).toEqual({
      action: 'worker-restart',
      cancelled: false,
      changed: true,
      endpoint_id: 5512,
      item: { pod_name: 'is-5512-a' }
    });

    const declined = await (
      await makeService(client({ deleteReplica }), { confirm: false })
    ).workerRestart('5512', 'is-5512-a', {});
    expect(declined).toMatchObject({ cancelled: true, changed: false });
    expect(deleteReplica).toHaveBeenCalledTimes(1);
  });

  it('waits after an update of a stopped endpoint until it is stopped again', async () => {
    const service = await makeService(
      client({
        getEndpoint: () => Promise.resolve({ ...RAW, status: 'Stopped' })
      })
    );
    const result = await service.update('5512', {
      name: 'renamed',
      wait: true,
      waitTimeout: '1m'
    });
    expect(result).toMatchObject({ changed: true, waited: true });
    expect(result.item?.status).toBe('stopped');
  });

  it('refuses an upgrade to a plan the endpoint cannot use', async () => {
    const endpointAction = vi.fn(() => Promise.resolve({}));
    await expect(
      (await makeService(client({ endpointAction }))).upgrade('5512', {
        billingType: 'hourly',
        planId: '1234',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Plan 1234 is not a CPU or GPU hourly plan for this endpoint.'
    });
    expect(endpointAction).not.toHaveBeenCalled();
  });

  it('sends the committed policy each post-commit behavior needs on upgrade', async () => {
    const sent: Record<string, unknown>[] = [];
    const service = await makeService(
      client({
        endpointAction: (_id, body) => {
          sent.push(body);
          return Promise.resolve({});
        }
      })
    );
    for (const postCommitBehavior of ['hourly', 'delete'] as const) {
      await service.upgrade('5512', {
        billingType: 'committed',
        committedPlanId: '9100',
        planId: '9001',
        postCommitBehavior,
        waitTimeout: '1m'
      });
    }
    expect(sent[0]).toMatchObject({
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 9001
    });
    expect(sent[1]).toMatchObject({
      committed_instance_policy: 'auto_terminate',
      next_sku_item_price_id: null
    });
  });

  it('refuses a committed upgrade with no workers and words an unknown price', async () => {
    const zero = await makeService(
      client({
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            auto_scale_policy: { max_replicas: 2, min_replicas: 0, rules: [] }
          })
      })
    );
    await expect(
      zero.upgrade('5512', {
        billingType: 'committed',
        committedPlanId: '9100',
        planId: '9001',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({
      message: 'A committed upgrade needs at least one worker.'
    });

    const asked: string[] = [];
    let answer = false;
    const unpriced = await makeService(client(), {
      confirm: false,
      deps: {
        confirm: (message) => {
          asked.push(message);
          return Promise.resolve(answer);
        },
        createTirPlanClient: () => ({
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
                      sku_type: 'committed'
                    }
                  ],
                  sku_id: 120
                }
              ]
            })
        })
      }
    });
    const declined = await unpriced.upgrade('5512', {
      billingType: 'committed',
      committedPlanId: '9100',
      planId: '9001',
      postCommitBehavior: 'delete',
      waitTimeout: '1m'
    });
    expect(declined.cancelled).toBe(true);
    expect(asked[0]).toBe(
      'Move model endpoint llama-chat to the new plan? Its workers restart. This charges ? USD for 1 worker for 30 days now and is not refunded. At the end of the term the endpoint is deleted. Continue?'
    );

    // A yes to the charge is the only question; the move goes ahead.
    asked.length = 0;
    answer = true;
    await unpriced.upgrade('5512', {
      billingType: 'committed',
      committedPlanId: '9100',
      planId: '9001',
      postCommitBehavior: 'delete',
      waitTimeout: '1m'
    });
    expect(asked).toHaveLength(1);
  });

  it('refuses an hourly fallback when the plan has no SKU id', async () => {
    const endpointAction = vi.fn(() => Promise.resolve({}));
    const service = await makeService(
      client({
        endpointAction,
        getEndpoint: () =>
          Promise.resolve({
            ...RAW,
            sku_details: {
              plan: { ...RAW.sku_details!.plan, sku_type: 'committed' },
              specs: { ...RAW.sku_details!.specs, sku_id: null }
            }
          } as never)
      })
    );
    await expect(
      service.update('5512', {
        postCommitBehavior: 'hourly',
        waitTimeout: '1m'
      })
    ).rejects.toMatchObject({
      message: "This endpoint's plan has no hourly plan to continue on."
    });
    expect(endpointAction).not.toHaveBeenCalled();
  });

  it('refuses container flags on a framework endpoint and any update of dynamo', async () => {
    const service = await makeService(client());
    await expect(
      service.update('5512', { publicImage: 'img:2', waitTimeout: '1m' })
    ).rejects.toMatchObject({
      message:
        '--public-image, --command and --args are only for the custom framework.'
    });
    const dynamo = await makeService(
      client({
        getEndpoint: () => Promise.resolve({ ...RAW, framework: 'dynamo' })
      })
    );
    await expect(
      dynamo.update('5512', { name: 'renamed', waitTimeout: '1m' })
    ).rejects.toMatchObject({ message: 'This endpoint cannot be updated.' });
  });

  it('scales on request rate', async () => {
    let body: Record<string, unknown> | undefined;
    const service = await makeService(
      client({
        endpointAction: (_id, sent) => {
          body = sent;
          return Promise.resolve({});
        }
      })
    );
    await service.autoscaleUpdate('5512', {
      maxWorkers: '3',
      metric: 'request-rate',
      minWorkers: '1',
      threshold: '10'
    });
    expect(body).toMatchObject({
      auto_scale_policy: { rules: [{ metric: 'requestRate', value: 10 }] }
    });
  });

  it('sends the async worker count once the dataset is found', async () => {
    let body: Record<string, unknown> | undefined;
    const service = await makeService(
      client({
        endpointAction: (_id, sent) => {
          body = sent;
          return Promise.resolve({});
        }
      }),
      {
        deps: {
          createTirDatasetClient: () =>
            ({
              listDatasets: () => Promise.resolve([{ id: 9 }])
            }) as unknown as TirDatasetClient
        }
      }
    );
    await service.asyncUpdate('5512', {
      concurrentWorkers: '4',
      datasetId: '9',
      enabled: 'true'
    });
    expect(body).toMatchObject({
      async_concurrent_workers: 4,
      async_dataset_id: 9,
      async_enabled: true
    });
    await expect(
      service.asyncUpdate('5512', { enabled: 'maybe' })
    ).rejects.toMatchObject({ message: '--enabled is true or false.' });
  });

  it('skips the dataset and model checks when no client is wired', async () => {
    const endpointAction = vi.fn(() => Promise.resolve({}));
    const createEndpoint = vi.fn(() => Promise.resolve(RAW));
    const service = await makeService(
      client({
        createEndpoint,
        endpointAction,
        listFrameworks: () =>
          Promise.resolve([
            {
              is_internal: false,
              name: 'vllm',
              versions: [
                { gpu_image_url: { model_selected: 'gpu-sel' }, id: 88 }
              ]
            }
          ] as never)
      }),
      { deps: { createTirDatasetClient: () => undefined } }
    );
    await service.asyncUpdate('5512', { datasetId: '9', enabled: 'true' });
    expect(endpointAction).toHaveBeenCalledTimes(1);

    await service.create({
      billingType: 'hourly',
      framework: 'vllm',
      frameworkVersionId: '88',
      maxWorkers: '1',
      minWorkers: '1',
      modelId: '77',
      modelServeType: 'full',
      name: 'llama-chat',
      planId: '9001',
      waitTimeout: '1m'
    });
    expect(createEndpoint).toHaveBeenCalledWith(
      expect.objectContaining({ model_id: 77 })
    );
  });

  it('names the failed alert when an attach fails', async () => {
    const service = await makeService(
      client({
        attachAlert: () =>
          Promise.reject(
            new AppError('bad', { code: 'API_REQUEST_FAILED', httpStatus: 400 })
          )
      })
    );
    await expect(
      service.alertAttach('5512', { alertId: ['1'] })
    ).rejects.toMatchObject({
      doneIds: [],
      message: 'Alert 1 could not be attached to model endpoint 5512.'
    });
  });
});

describe('endpoint service waits', () => {
  it('shows an endpoint without a status as unknown while waiting', async () => {
    const lines: string[] = [];
    let reads = 0;
    const service = await makeService(
      client({
        getEndpoint: () => {
          reads += 1;
          return Promise.resolve(
            reads === 1
              ? { ...RAW, status: 'Stopped' }
              : reads === 2
                ? ({ ...RAW, status: undefined } as never)
                : RAW
          );
        }
      }),
      { deps: { progress: (line) => lines.push(line) } }
    );
    const started = await service.start('5512', {
      wait: true,
      waitTimeout: '1m'
    });
    expect(started.item?.status).toBe('ready');
    expect(lines).toEqual([
      'Model endpoint 5512: unknown\n',
      'Model endpoint 5512: ready\n'
    ]);
  });

  it('fails the wait when the endpoint fails', async () => {
    let reads = 0;
    const service = await makeService(
      client({
        getEndpoint: () => {
          reads += 1;
          return Promise.resolve({
            ...RAW,
            status: reads === 1 ? 'Stopped' : 'Failed'
          });
        }
      })
    );
    await expect(
      service.start('5512', { wait: true, waitTimeout: '1m' })
    ).rejects.toMatchObject({
      code: 'TIR_ENDPOINT_FAILED',
      message: 'Model endpoint 5512 failed (status failed).'
    });
  });

  it('takes a poll interval override of a second or more only', async () => {
    let reads = 0;
    const stoppedThenReady = client({
      getEndpoint: () => {
        reads += 1;
        return Promise.resolve(
          reads % 2 === 1 ? { ...RAW, status: 'Stopped' } : RAW
        );
      }
    });
    const service = await makeService(stoppedThenReady);
    for (const value of ['1000', '5']) {
      vi.stubEnv('E2ECTL_TEST_TIR_POLL_INTERVAL_MS', value);
      try {
        // Ready on the first read, so no poll interval is slept.
        expect(
          (await service.start('5512', { wait: true, waitTimeout: '1m' }))
            .waited
        ).toBe(true);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });
});

describe('endpoint service failure pass-through', () => {
  const socket = new Error('socket closed');
  const outage = new AppError('boom', {
    code: 'API_REQUEST_FAILED',
    httpStatus: 500
  });

  it('keeps a read failure that is not a missing endpoint', async () => {
    for (const failure of [socket, outage]) {
      await expect(
        (
          await makeService(
            client({ getEndpoint: () => Promise.reject(failure) })
          )
        ).get('5512', {})
      ).rejects.toBe(failure);
    }
  });

  it('keeps a create failure that is not an API error', async () => {
    await expect(
      (
        await makeService(
          client({ createEndpoint: () => Promise.reject(socket) })
        )
      ).create({
        billingType: 'hourly',
        framework: 'vllm',
        frameworkVersionId: '88',
        hfIntegrationId: '5',
        huggingFaceId: 'meta-llama/Llama-3.1-8B-Instruct',
        maxWorkers: '1',
        minWorkers: '1',
        name: 'llama-chat',
        planId: '9001',
        waitTimeout: '1m'
      })
    ).rejects.toBe(socket);
  });

  it('maps a 404 delete and keeps other delete failures', async () => {
    const missing = new AppError('missing', {
      code: 'NOT_FOUND',
      httpStatus: 404
    });
    await expect(
      (
        await makeService(
          client({ deleteEndpoint: () => Promise.reject(missing) })
        )
      ).delete('5512', { force: true })
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Model endpoint 5512 was not found.'
    });
    for (const failure of [socket, outage]) {
      await expect(
        (
          await makeService(
            client({ deleteEndpoint: () => Promise.reject(failure) })
          )
        ).delete('5512', { force: true })
      ).rejects.toBe(failure);
    }
  });

  it('keeps a VPC attach or detach failure that is not an API error', async () => {
    const vpcIp: TirVpcIpApiItem = {
      connection_status: 'Connected',
      created_at: '2026-12-01T10:00:00Z',
      id: 4,
      ip_address: '10.20.0.15',
      location: 'Delhi',
      service_id: null,
      service_name: '',
      service_type: '',
      status: 'Available'
    };
    await expect(
      (
        await makeService(
          client({ attachVpcIp: () => Promise.reject(socket) }),
          {
            vpcIps: [vpcIp]
          }
        )
      ).vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toBe(socket);
    await expect(
      (
        await makeService(
          client({
            detachVpcIp: () => Promise.reject(socket),
            getEndpoint: () => Promise.resolve({ ...RAW, vpc_ips: [{ id: 4 }] })
          })
        )
      ).vpcDetach('5512', { force: true, vpcIpId: '4' })
    ).rejects.toBe(socket);
  });
});

describe('endpoint VPC attach edges', () => {
  it('refuses a VPC IP that something else holds', async () => {
    const attachVpcIp = vi.fn(() => Promise.resolve({}));
    const service = await makeService(client({ attachVpcIp }), {
      vpcIps: [
        {
          connection_status: 'Connected',
          created_at: '2026-12-01T10:00:00Z',
          id: 4,
          ip_address: '10.20.0.5',
          location: 'Delhi',
          service_id: 99,
          service_name: 'other',
          service_type: 'notebook',
          status: 'Unavailable'
        }
      ]
    });
    await expect(
      service.vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({ code: 'TIR_VPC_IP_IN_USE' });
    expect(attachVpcIp).not.toHaveBeenCalled();
  });

  it('refuses a VPC IP that is not in the project', async () => {
    const service = await makeService(client(), {
      vpcIps: [
        {
          connection_status: null,
          created_at: '2026-12-01T10:00:00Z',
          id: 5,
          ip_address: null,
          location: 'Delhi',
          service_id: null,
          service_name: '',
          service_type: '',
          status: 'Available'
        } as unknown as TirVpcIpApiItem
      ]
    });
    await expect(
      service.vpcAttach('5512', { vpcIpId: '4' })
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      suggestion: expect.stringContaining('tir vpc-ip list') as unknown
    });
  });

  it('reports no connection status when the IP is gone after the attach', async () => {
    let listed = 0;
    const service = await makeService(client(), {
      deps: {
        createTirReservedIpClient: () =>
          ({
            listVpcIps: () => {
              listed += 1;
              return Promise.resolve(
                listed === 1
                  ? [
                      {
                        connection_status: 'Connecting',
                        id: 4,
                        ip_address: '10.20.0.15',
                        status: 'Available'
                      }
                    ]
                  : []
              );
            }
          }) as unknown as TirReservedIpClient
      }
    });
    expect(
      (await service.vpcAttach('5512', { vpcIpId: '4' })).connection_status
    ).toBeNull();
  });
});
