import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

const SECRET = 'S3CR3T-inference-only';

const ENDPOINT = {
  async_enabled: false,
  auto_scale_policy: { max_replicas: 1, min_replicas: 1, rules: [] },
  committed_info: null,
  created_at: '2026-12-01T10:00:00Z',
  custom_endpoint_details: {
    container: {
      advance_config: { is_liveness_probe_enabled: false },
      container_name: 'vllm:1',
      container_type: 'public',
      private_image_details: {
        docker_config: { code: SECRET },
        password_auth_details: { password: SECRET }
      }
    },
    resource_details: {
      disk_size: 100,
      env_variables: [
        { key: 'API_TOKEN', value: 'customer-env-secret' },
        { key: 'E2E_TIR_API_KEY', value: 'platform-env-secret' }
      ]
    }
  },
  detailed_info: { args: ['serve'], commands: [] },
  framework: 'vllm',
  framework_version_id: 88,
  id: 5512,
  is_auto_scale_enabled: false,
  model: {
    bucket: { bucket_name: 'tir-model-77' },
    id: 77,
    name: 'support-bot'
  },
  storage_url: 's3://tir-model-77/weights/',
  name: 'llama-chat',
  private_cloud_id: null,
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
  storage_type: 'disk',
  updated_at: '2026-12-02T10:00:00Z'
};

const CATALOGUE = {
  facts: [{ label: 'Parameters', value: '8B' }],
  hf_model_id: 'meta-llama/Llama-3.1-8B-Instruct',
  modality: 'Text',
  name: 'Llama 3.1 8B Instruct',
  optimized_profiles: [{ slug: 'staff-only' }],
  optimised_framework_version_id: 999,
  provider: 'Meta',
  requires_hf_integration: false,
  runs_on: ['H100x1'],
  slug: 'llama-3-1-8b-instruct',
  tags: ['Tool Calling']
};

const MODEL = {
  access_key: { access_key: 'AKTEST', secret_key: SECRET },
  bucket: {
    bucket_name: 'tir-model-77',
    bucket_url: 's3://tir-model-77/',
    endpoint: 'https://objectstore.example.test'
  },
  created_at: '2026-11-01T10:00:00Z',
  id: 77,
  model_type: 'custom',
  name: 'support-bot',
  score: {},
  status: 'OK',
  storage_type: 'managed',
  updated_at: '2026-11-02T10:00:00Z'
};

function ok(data: unknown, code = 200): ReturnType<HttpRouteHandler> {
  return { body: { code, data, errors: {}, message: 'OK' }, status: code };
}

// E2E parses detailed_info.args and .commands on every create: each must be
// an empty string or a base64 list; a missing key fails the parse.
function parsesArgsAndCommands(info: Record<string, unknown>): boolean {
  return [info.args, info.commands].every((value) => {
    if (value === '') {
      return true;
    }
    if (typeof value !== 'string') {
      return false;
    }
    try {
      return Array.isArray(
        JSON.parse(Buffer.from(value, 'base64').toString('utf8'))
      );
    } catch {
      return false;
    }
  });
}

function createEndpointRoute(
  onBody: (body: Record<string, unknown>) => void
): HttpRouteHandler {
  return (request) => {
    const body = JSON.parse(request.body) as Record<string, unknown>;
    onBody(body);
    if (!parsesArgsAndCommands(body.detailed_info as Record<string, unknown>)) {
      const errors = {
        detailed_info: 'inappropriate format of args and commands'
      };
      return {
        body: { code: 400, data: null, errors, message: 'Bad Request' },
        status: 400
      };
    }
    return ok(ENDPOINT, 201);
  };
}

async function runAgainst(
  handlers:
    | Record<string, HttpRouteHandler>
    | ((baseUrl: string) => Record<string, HttpRouteHandler>),
  args: string[]
) {
  // The routes are read at request time, so a storage link can name the
  // server's own address.
  const routes: Record<string, HttpRouteHandler> = {};
  const server = await startTestHttpServer(routes);
  Object.assign(
    routes,
    typeof handlers === 'function' ? handlers(server.baseUrl) : handlers
  );
  const tempHome = await createTempHome();
  try {
    await tempHome.writeConfig({
      default: 'work',
      profiles: {
        work: {
          api_key: 'work-key',
          auth_token: 'work-token',
          tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
        }
      }
    });
    const result = await runBuiltCli(args, {
      env: {
        HOME: tempHome.path,
        [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
      }
    });
    return { ...result, requests: server.requests };
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

const CREATE_READS: Record<string, HttpRouteHandler> = {
  'GET /gpu/gpu_service/sku/': () =>
    ok({
      GPU: [
        {
          gpu_card_type: 'H100',
          gpu: '1',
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
    }),
  'GET /gpu/serving/inference/framework-details/': () =>
    ok([
      {
        is_internal: false,
        name: 'vllm',
        versions: [
          {
            gpu_image_url: { model_not_selected: 'vllm:1' },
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
      }
    ])
};

describe('tir inference against a fake TIR API', () => {
  it('lists the catalogue with no staff-only fields', async () => {
    const result = await runAgainst(
      { 'GET /gpu/serving/inference/model-library/': () => ok([CATALOGUE]) },
      ['--json', 'tir', 'model-library', 'list']
    );
    expect(result.exitCode).toBe(0);
    expect((JSON.parse(result.stdout) as { items: unknown[] }).items).toEqual([
      expect.objectContaining({
        hf_model_id: 'meta-llama/Llama-3.1-8B-Instruct',
        slug: 'llama-3-1-8b-instruct'
      })
    ]);
    expect(result.stdout).not.toContain('optimized_profiles');
    expect(result.stdout).not.toContain('staff-only');
  });

  it('lists Hugging Face integrations without the token', async () => {
    const result = await runAgainst(
      {
        'GET /gpu/integrations/': () =>
          ok([
            {
              created_by: { email: 'a@example.test' },
              id: 5,
              integration_details: { token: 'hf-token' },
              integration_type: 'hugging_face',
              name: 'gated'
            }
          ])
      },
      ['--json', 'tir', 'external-integration', 'list']
    );
    expect(result.exitCode).toBe(0);
    expect((JSON.parse(result.stdout) as { items: unknown[] }).items).toEqual([
      { id: 5, name: 'gated', type: 'hugging-face' }
    ]);
    expect(result.stdout).not.toContain('hf-token');
    expect(result.requests[0]?.query).toMatchObject({
      integration_type: 'hugging_face'
    });
  });

  it('builds the endpoint URL and hides every secret', async () => {
    const result = await runAgainst(
      {
        'GET /gpu/serving/inference/5512/': () => ok(ENDPOINT),
        'GET /gpu/serving/inference/5512/security-groups/': () => ok([])
      },
      ['--json', 'tir', 'endpoint', 'get', '5512']
    );
    expect(result.exitCode).toBe(0);
    const item = (
      JSON.parse(result.stdout) as {
        item: { env: unknown[]; url: string };
      }
    ).item;
    expect(item.url).toBe(
      'https://infer.e2enetworks.net/project/p-91011/endpoint/is-5512'
    );
    expect(item.env).toEqual([{ key: 'API_TOKEN', value: null }]);
    expect(result.stdout).not.toContain(SECRET);
    expect(result.stdout).not.toContain('customer-env-secret');
    expect(result.stdout).not.toContain('platform-env-secret');
  });

  // The pod-log reply is the cluster's JSON, with no envelope.
  it('reads a worker log grouped by container', async () => {
    const handlers = {
      'GET /gpu/serving/inference/5512/': () => ok(ENDPOINT),
      'GET /gpu/serving/inference/5512/logs/is-5512-0/': () => ({
        body: {
          logs: [
            {
              container_name: 'main-container',
              logs: ['INFO starting server', 'ERROR no model found']
            }
          ]
        },
        status: 200
      })
    };
    const json = await runAgainst(handlers, [
      '--json',
      'tir',
      'endpoint',
      'log',
      'list',
      '5512',
      '--worker-name',
      'is-5512-0'
    ]);
    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual({
      action: 'log-list',
      containers: [
        {
          container_name: 'main-container',
          lines: ['INFO starting server', 'ERROR no model found']
        }
      ],
      endpoint_id: 5512,
      pod_name: 'is-5512-0'
    });

    const human = await runAgainst(handlers, [
      'tir',
      'endpoint',
      'log',
      'list',
      '5512',
      '--worker-name',
      'is-5512-0'
    ]);
    expect(human.stdout).toBe(
      '==> main-container <==\nINFO starting server\nERROR no model found\n'
    );
  });

  it('shows env values with --show-env but never the platform keys', async () => {
    const result = await runAgainst(
      {
        'GET /gpu/serving/inference/5512/': () => ok(ENDPOINT),
        'GET /gpu/serving/inference/5512/security-groups/': () => ok([])
      },
      ['--json', 'tir', 'endpoint', 'get', '5512', '--show-env']
    );
    expect(result.stdout).toContain('customer-env-secret');
    expect(result.stdout).not.toContain('platform-env-secret');
    expect(result.stdout).not.toContain(SECRET);
  });

  it('refuses to stop a committed endpoint', async () => {
    const result = await runAgainst(
      {
        'GET /gpu/serving/inference/5512/': () =>
          ok({
            ...ENDPOINT,
            committed_info: { end_date: '2027-01-01' },
            sku_details: {
              ...ENDPOINT.sku_details,
              plan: { ...ENDPOINT.sku_details.plan, sku_type: 'committed' }
            }
          })
      },
      ['--json', 'tir', 'endpoint', 'stop', '5512']
    );
    expect(result.exitCode).toBe(1);
    expect(
      (JSON.parse(result.stderr) as { error: { code: string } }).error.code
    ).toBe('TIR_ENDPOINT_COMMITTED');
  });

  it('deletes an endpoint only with --force', async () => {
    const handlers = {
      'DELETE /gpu/serving/inference/5512/': () => ok(null),
      'GET /gpu/serving/inference/5512/': () => ok(ENDPOINT)
    };
    const args = ['--json', 'tir', 'endpoint', 'delete', '5512'];

    const asked = await runAgainst(handlers, args);
    expect(asked.exitCode).toBe(2);
    expect(asked.stderr).toContain('--force');
    expect(asked.requests.map((request) => request.method)).toEqual(['GET']);

    const deleted = await runAgainst(handlers, [...args, '--force']);
    expect(deleted.exitCode).toBe(0);
    expect(JSON.parse(deleted.stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      committed: false,
      endpoint_id: 5512,
      waited: false
    });
    expect(deleted.requests.map((request) => request.method)).toEqual([
      'GET',
      'DELETE'
    ]);
  });

  it('uploads and downloads a model file through links it never prints', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-model-transfer-'));
    const file = join(dir, 'config.json');
    await writeFile(file, '{"layers":2}');
    let stored = '';
    const handlers = (baseUrl: string): Record<string, HttpRouteHandler> => ({
      'GET /gpu/serving/model/77/': () => ok(MODEL),
      'GET /gpu/serving/model/77/objects/': () =>
        ok(`${baseUrl}/store/weights/config.json?X-Amz-Signature=LINK-SECRET`),
      'GET /store/weights/config.json': () => ({ body: stored, status: 200 }),
      'PUT /store/weights/config.json': (request) => {
        stored = request.body;
        return { body: '', status: 200 };
      }
    });
    const object = ['tir', 'model', 'object'];

    const upload = await runAgainst(handlers, [
      '--json',
      ...object,
      'upload',
      '77',
      '--file',
      file,
      '--folder',
      'weights'
    ]);
    expect(upload.exitCode).toBe(0);
    expect(JSON.parse(upload.stdout)).toMatchObject({
      action: 'object-upload',
      model_id: 77,
      object_name: 'weights/config.json',
      size_bytes: 12
    });
    expect(stored).toBe('{"layers":2}');
    expect(
      upload.requests.find((request) => request.pathname.endsWith('/objects/'))
        ?.query
    ).toMatchObject({ action: 'upload', file_name: 'weights/config.json' });
    // The storage host gets the link only, never the TIR credentials.
    const put = upload.requests.find((request) => request.method === 'PUT');
    expect(put?.headers.authorization).toBeUndefined();
    expect(put?.query.apikey).toBeUndefined();

    const copy = join(dir, 'copy.json');
    const args = [
      ...object,
      'download',
      '77',
      '--object-name',
      'weights/config.json',
      '--destination',
      copy
    ];
    const download = await runAgainst(handlers, args);
    expect(download.exitCode).toBe(0);
    expect(await readFile(copy, 'utf8')).toBe('{"layers":2}');

    const again = await runAgainst(handlers, args);
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain('--force');
    for (const result of [upload, download, again]) {
      expect(`${result.stdout}${result.stderr}`).not.toContain('LINK-SECRET');
    }
  }, 30_000);

  it('sends is_advanced_search and the raw status filter', async () => {
    const result = await runAgainst(
      { 'GET /gpu/serving/inference/': () => ok([ENDPOINT]) },
      ['--json', 'tir', 'endpoint', 'list', '--status', 'partially_available']
    );
    expect(result.exitCode).toBe(0);
    expect(result.requests[0]?.query).toMatchObject({
      is_advanced_search: 'true',
      status: 'partially available'
    });
  });

  it('creates a framework-mode endpoint from a Hugging Face id', async () => {
    let posted: Record<string, unknown> | undefined;
    const result = await runAgainst(
      {
        ...CREATE_READS,
        'POST /gpu/serving/inference/': createEndpointRoute((body) => {
          posted = body;
        })
      },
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
        'meta-llama/Llama-3.1-8B-Instruct',
        '--hf-integration-id',
        '5',
        '--plan-id',
        '9001'
      ]
    );
    expect(result.exitCode).toBe(0);
    expect(posted).toMatchObject({
      model_load_integration_id: 5,
      cluster_type: 'tir-cluster',
      disk_path: '/mnt/models',
      framework: 'vllm',
      framework_version_id: 88,
      is_auto_scale_enabled: false,
      name: 'llama-chat',
      replica: 1,
      sku_item_price_id: 9001,
      storage_type: 'disk'
    });
    expect(posted?.auto_scale_policy).toMatchObject({ rules: [] });
    expect(posted?.detailed_info).toEqual({
      args: '',
      commands: '',
      hugging_face_id: 'meta-llama/Llama-3.1-8B-Instruct',
      model_serve_type: 'full-model'
    });
    const created = (
      JSON.parse(result.stdout) as { items: Array<{ url: string }> }
    ).items[0];
    expect(created?.url).toContain('/endpoint/is-5512');
  });

  // The private-cluster path needs the private-cluster client as well as the
  // endpoint and plan clients; run it through the built command wiring so a
  // missing factory in TirEndpointServiceDependencies fails here.
  it('creates an endpoint on a private cluster slice', async () => {
    let posted: Record<string, unknown> | undefined;
    const result = await runAgainst(
      {
        ...CREATE_READS,
        'GET /gpu/node-allocations/': () =>
          ok([
            {
              free_nodes_count: 1,
              id: 77,
              nodes_count: 2,
              parent_private_cluster_id: 31,
              private_cluster_name: 'gpu-pool',
              sku_details: { specs: { gpu_card_type: 'H100' } }
            }
          ]),
        'GET /gpu/gpu_service/sku/': () =>
          ok({
            private_cloud_details: {
              max_available_cpu: 52,
              max_available_gpu: 2,
              max_available_memory: 500
            }
          }),
        'POST /gpu/serving/inference/': createEndpointRoute((body) => {
          posted = body;
        })
      },
      [
        '--json',
        'tir',
        'endpoint',
        'create',
        '--name',
        'qwen-private',
        '--framework',
        'vllm',
        '--framework-version-id',
        '88',
        '--hugging-face-id',
        'Qwen/Qwen3-8B',
        '--hf-integration-id',
        '5',
        '--private-cluster-id',
        '31',
        '--cpu',
        '26',
        '--memory',
        '250',
        '--gpu',
        '1'
      ]
    );
    expect(result.stderr).not.toContain('is not a function');
    expect(result.exitCode).toBe(0);
    expect(posted).toMatchObject({
      cluster_type: 'private-cluster',
      custom_sku: { cpu: 26, gpu: 1, memory: 250, type: 'custom' },
      private_cloud_id: 77
    });
    expect(posted).not.toHaveProperty('sku_item_price_id');
  });

  it('sends a custom command and args the API can parse', async () => {
    let posted: Record<string, unknown> | undefined;
    const result = await runAgainst(
      {
        ...CREATE_READS,
        'POST /gpu/serving/inference/': createEndpointRoute((body) => {
          posted = body;
        })
      },
      [
        '--json',
        'tir',
        'endpoint',
        'create',
        '--name',
        'api-server',
        '--framework',
        'custom',
        '--framework-version-id',
        '90',
        '--public-image',
        'ghcr.io/acme/api:1',
        '--command',
        '["python3","serve.py"]',
        '--args',
        '["--verbose"]',
        '--plan-id',
        '9001'
      ]
    );
    expect(result.exitCode).toBe(0);
    expect(posted?.detailed_info).toEqual({
      args: Buffer.from('["--verbose"]').toString('base64'),
      commands: Buffer.from('["python3","serve.py"]').toString('base64')
    });
  });

  it('changes the async workers and keeps the dataset and queues', async () => {
    const routes = [
      { route_name: 'QUEUE_1', route_value: 'api/v1/completion' }
    ];
    let posted: Record<string, unknown> | undefined;
    const result = await runAgainst(
      {
        'GET /gpu/serving/inference/5512/': () => ok(ENDPOINT),
        'GET /gpu/serving/inference/5512/async_config/': () =>
          ok({
            async_concurrent_workers: posted?.async_concurrent_workers ?? 4,
            async_dataset_id: 9,
            async_enabled: true,
            async_target_routes: routes
          }),
        'PUT /gpu/serving/inference/5512/': (request) => {
          posted = JSON.parse(request.body) as Record<string, unknown>;
          return ok({});
        }
      },
      [
        '--json',
        'tir',
        'endpoint',
        'async',
        'update',
        '5512',
        '--enabled',
        'true',
        '--concurrent-workers',
        '8'
      ]
    );
    expect(result.exitCode).toBe(0);
    expect(posted).toEqual({
      action: 'update_async_configuration',
      async_concurrent_workers: 8,
      async_dataset_id: 9,
      async_destination_type: 'dataset',
      async_enabled: true,
      async_target_routes: routes,
      framework: 'vllm'
    });
    expect(JSON.parse(result.stdout)).toMatchObject({
      item: {
        concurrent_workers: 8,
        dataset_id: 9,
        queues: ['QUEUE_1:api/v1/completion']
      }
    });
  });

  it('names the flags when the API cannot parse args and commands', async () => {
    const result = await runAgainst(
      {
        ...CREATE_READS,
        'POST /gpu/serving/inference/': createEndpointRoute((body) => {
          (body.detailed_info as Record<string, unknown>).args = 'not-a-list';
        })
      },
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
        'Qwen/Qwen3-8B',
        '--hf-integration-id',
        '5',
        '--plan-id',
        '9001'
      ]
    );
    expect(result.exitCode).toBe(1);
    const error = (
      JSON.parse(result.stderr) as {
        error: { message: string; next_step: string };
      }
    ).error;
    expect(error.message).toBe('E2E could not read --command or --args.');
    expect(error.next_step).toContain('--command and --args');
  });

  it('creates and reads back a model repository without its secret', async () => {
    let created: Record<string, unknown> | undefined;
    const result = await runAgainst(
      {
        'GET /gpu/serving/model/': () => ok([MODEL]),
        'GET /gpu/serving/model/77/': () => ok(MODEL),
        'POST /gpu/serving/model/': (request) => {
          created = JSON.parse(request.body) as Record<string, unknown>;
          return ok(MODEL, 201);
        }
      },
      [
        '--json',
        'tir',
        'model',
        'create',
        '--name',
        'support-bot',
        '--storage-type',
        'new'
      ]
    );
    expect(result.exitCode).toBe(0);
    expect(created).toEqual({
      model_type: 'custom',
      name: 'support-bot',
      storage_type: 'managed'
    });
    expect(result.stdout).not.toContain(SECRET);
  });

  it('prints the model bucket credential only from credential get', async () => {
    const result = await runAgainst(
      { 'GET /gpu/serving/model/77/': () => ok(MODEL) },
      ['tir', 'model', 'credential', 'get', '77']
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('AKTEST');
    expect(result.stdout).toContain(SECRET);
  });

  it('removes env values and the pull secret from a rename update body', async () => {
    let put: Record<string, unknown> | undefined;
    const result = await runAgainst(
      {
        'GET /gpu/serving/inference/5512/': () =>
          ok({ ...ENDPOINT, status: 'Stopped' }),
        'GET /gpu/serving/inference/': () =>
          ok([{ ...ENDPOINT, id: 1, name: 'other' }]),
        'PUT /gpu/serving/inference/5512/': (request) => {
          put = JSON.parse(request.body) as Record<string, unknown>;
          return ok(ENDPOINT);
        }
      },
      ['--json', 'tir', 'endpoint', 'update', '5512', '--name', 'llama-chat-2']
    );
    expect(result.exitCode).toBe(0);
    expect(put).toMatchObject({
      action: 'update',
      detailed_info: { args: Buffer.from('["serve"]').toString('base64') },
      name: 'llama-chat-2',
      path: 'weights/'
    });
    const ced = put?.custom_endpoint_details as Record<string, unknown>;
    expect(ced.container).toMatchObject({
      private_image_details: {
        docker_config: { code: SECRET },
        password_auth_details: { password: SECRET }
      }
    });
    const resource = ced.resource_details as Record<string, unknown>;
    expect(resource.env_variables).toEqual([
      { key: 'API_TOKEN', value: 'customer-env-secret' },
      { key: 'E2E_TIR_API_KEY', value: 'platform-env-secret' }
    ]);
  });
});
