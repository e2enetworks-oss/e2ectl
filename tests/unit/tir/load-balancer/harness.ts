// A tir load-balancer command run against fake TIR clients. Every id, name,
// address and domain here is made up.
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type { TirAutoscaleGroupClient } from '../../../../src/tir/autoscale-group/index.js';
import type { TirEndpointClient } from '../../../../src/tir/endpoint/index.js';
import type {
  TirLoadBalancerApiItem,
  TirLoadBalancerClient
} from '../../../../src/tir/load-balancer/index.js';
import type { TirNotebookClient } from '../../../../src/tir/notebook/index.js';
import type { TirPlanClient } from '../../../../src/tir/plan/index.js';
import type { TirSecurityGroupClient } from '../../../../src/tir/security-group/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { group as autoscaleGroup } from '../autoscale-group/harness.js';

export const PLATFORM_HOST = 'lb-9001-ab12cd.example-cloud.test';

export const HEALTH = {
  expected_statuses: [200],
  healthy_threshold: 2,
  interval_seconds: 10,
  path: '/healthz',
  protocol: 'HTTP',
  timeout_seconds: 3,
  unhealthy_threshold: 3
};

export function backendGroup(overrides: Record<string, unknown> = {}) {
  return {
    algorithm: 'ROUND_ROBIN',
    backend_type: 'vm',
    created_at: '2026-12-08T09:40:00Z',
    health_check_config: { ...HEALTH },
    id: 7001,
    name: 'default-pool',
    port: 8080,
    protocol: 'HTTP',
    request_timeout_seconds: 300,
    retry_attempts: 0,
    targets: [
      {
        id: 1,
        ip_address: null,
        name: 'web-1',
        port: 8080,
        resource_ref: 'n-web-1-a1b2',
        weight: 1
      },
      {
        id: 2,
        ip_address: null,
        name: 'web-2',
        port: 9090,
        resource_ref: 'n-web-2-c3d4',
        weight: 1
      }
    ],
    updated_at: '2026-12-08T09:40:00Z',
    ...overrides
  };
}

export function rule(overrides: Record<string, unknown> = {}) {
  return {
    created_at: '2026-12-08T09:45:00Z',
    id: 8001,
    route_name: 'catch-all',
    rules: {
      groups: [{ target_group_id: 7001, weight: 100 }],
      match: {}
    },
    status: 'Active',
    updated_at: '2026-12-08T09:45:00Z',
    ...overrides
  };
}

export function lb(
  overrides: Partial<TirLoadBalancerApiItem> = {}
): TirLoadBalancerApiItem {
  return {
    became_ready_at: '2026-12-08T09:36:00Z',
    certificate: {
      days_remaining: null,
      domains: [],
      managed: true,
      name: 'Platform wildcard',
      not_after: null,
      source: 'PLATFORM'
    },
    client_timeout: 60,
    committed_days: null,
    committed_info: null,
    configuration_state: { detail: '', state: 'ready' },
    connection_limit: 10000,
    connection_timeout: 60,
    created_at: '2026-12-08T09:35:18Z',
    domain: PLATFORM_HOST,
    eta_seconds: null,
    failure_reason: null,
    frontend_protocols: ['HTTPS'],
    http_keep_alive_timeout: 60,
    http_redirect: true,
    id: 9001,
    lb_type: 'L7',
    listener_port: 443,
    name: 'web',
    node_count: 2,
    plan: 'Web 50K',
    plan_type: 'hourly',
    progress_steps: [],
    public_ip: '203.0.113.10',
    rate_limit: 50000,
    rules: [
      {
        groups: [{ target_group_id: 7001, weight: 100 }],
        id: 8001,
        match: {},
        name: 'catch-all',
        priority: null,
        status: 'Active'
      }
    ],
    scheme: 'internet-facing',
    server_timeout: 60,
    sku_item_price_id: 4102,
    stage: 'running',
    stage_message: '',
    stage_percent: 100,
    status: 'Running',
    target_groups: [backendGroup()],
    updated_at: '2026-12-08T09:36:02Z',
    ...overrides
  };
}

export const PLANS = {
  GATEWAY: [
    {
      lb_capacity: { connections: 10000, requests: 50000 },
      name: 'Web 50K',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 4102,
          sku_type: 'hourly',
          unit_price: 2.5
        },
        {
          committed_days: 30,
          currency: 'INR',
          sku_item_price_id: 4103,
          sku_type: 'committed',
          unit_price: 1500
        }
      ],
      sku_id: 61
    },
    {
      lb_capacity: { connections: 20000, requests: 100000 },
      name: 'Web 100K',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 4105,
          sku_type: 'hourly',
          unit_price: 4.5
        }
      ],
      sku_id: 62
    },
    {
      lb_capacity: { bandwidth_mbps: 500 },
      name: 'Network 500',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 4201,
          sku_type: 'hourly',
          unit_price: 1
        }
      ],
      sku_id: 63
    },
    {
      lb_capacity: { connections: 5000, requests: 10000 },
      name: 'Web 10K (no price)',
      plans: [],
      sku_id: 64
    }
  ],
  is_free: false
};

export const CERTIFICATE = {
  cert_chain:
    '-----BEGIN CERTIFICATE-----\nMIIBexample\n-----END CERTIFICATE-----',
  days_remaining: 170,
  domains: ['*.example.com', 'example.com'],
  fingerprint: 'AB:CD:EF',
  id: 41,
  in_use_by: [],
  is_expired: false,
  issuer: 'Example CA',
  key_type: 'RSA-2048',
  name: 'star-example',
  not_after: '2027-06-01T00:00:00Z',
  not_before: '2026-06-01T00:00:00Z',
  source: 'UPLOADED',
  status: 'Active'
};

export function domain(overrides: Record<string, unknown> = {}) {
  return {
    certificate: CERTIFICATE,
    cname_target: PLATFORM_HOST,
    dns_verified: true,
    domain: 'api.example.com',
    reason: '',
    status: 'active',
    ...overrides
  };
}

export const SECURITY_GROUP = {
  description: 'web',
  id: 12,
  name: 'web-in',
  rules: [
    { ports: [443], protocol_type: 'CustomTCP', rule_type: 'inbound' },
    { ports: [], protocol_type: 'AllTraffic', rule_type: 'outbound' }
  ]
};

export const ALERT_ATTACHMENT = {
  alert: {
    id: 301,
    metric_type: 'Error rate',
    metric_type_unit: '%',
    name: '5xx error rate above 5%',
    operator: '>',
    severity: 'Warning',
    threshold_value: 5
  },
  id: 3301
};

type Fake<T> = { [K in keyof T]: ReturnType<typeof vi.fn> & T[K] };

export type FakeLoadBalancerClient = Fake<TirLoadBalancerClient>;

export function fakeClient(
  overrides: Partial<Record<keyof TirLoadBalancerClient, unknown>> = {}
): FakeLoadBalancerClient {
  const defaults: Record<keyof TirLoadBalancerClient, unknown> = {
    attachAlert: vi.fn(() => Promise.resolve({ id: 3302 })),
    attachSecurityGroups: vi.fn(() => Promise.resolve('ok')),
    createCertificate: vi.fn(() => Promise.resolve({ ...CERTIFICATE, id: 42 })),
    createGroup: vi.fn((_id: number, body: Record<string, unknown>) =>
      Promise.resolve(
        backendGroup({
          ...body,
          id: 7002,
          targets: ((body.targets as Record<string, unknown>[]) ?? []).map(
            (target, index) => ({
              id: 10 + index,
              ip_address: null,
              port: body.port,
              ...target
            })
          )
        })
      )
    ),
    createLoadBalancer: vi.fn(() => Promise.resolve({ id: 9001, name: 'web' })),
    createRule: vi.fn((_id: number, body: Record<string, unknown>) =>
      Promise.resolve(rule({ ...body, id: 8002 }))
    ),
    deleteCertificate: vi.fn(() => Promise.resolve()),
    deleteDomain: vi.fn(() => Promise.resolve()),
    deleteGroup: vi.fn(() => Promise.resolve()),
    deleteLoadBalancer: vi.fn(() => Promise.resolve()),
    deleteRule: vi.fn(() => Promise.resolve()),
    detachAlert: vi.fn(() => Promise.resolve()),
    detachSecurityGroup: vi.fn(() => Promise.resolve()),
    getDomain: vi.fn(() => Promise.resolve(null)),
    getGroup: vi.fn(() => Promise.resolve(backendGroup())),
    getLoadBalancer: vi.fn(() => Promise.resolve(lb())),
    getLogs: vi.fn(() =>
      Promise.resolve({
        logs: [
          {
            container_name: 'proxy',
            logs: ['GET /api 200', 'GET /api 503'],
            pod_name: 'lb-0'
          }
        ]
      })
    ),
    getMetric: vi.fn(() =>
      Promise.resolve({
        time_series: ['11:58PM', '12:00AM'],
        value_series: ['1.50', '2.00']
      })
    ),
    getMetricSummary: vi.fn(() =>
      Promise.resolve({
        request_count: {
          current_value: '12.50',
          description: 'Total requests per second',
          metric_name: 'Requests / sec',
          unit: 'req/s'
        },
        error_rate: {
          current_value: '0.00',
          description: 'Percentage of failing requests',
          metric_name: 'Error Rate',
          unit: '%'
        }
      })
    ),
    getRule: vi.fn(() => Promise.resolve(rule())),
    listAlerts: vi.fn(() => Promise.resolve([ALERT_ATTACHMENT])),
    listCertificates: vi.fn(() => Promise.resolve([CERTIFICATE])),
    listGroups: vi.fn(() => Promise.resolve([backendGroup()])),
    listLoadBalancers: vi.fn(() => Promise.resolve([lb()])),
    listRules: vi.fn(() => Promise.resolve([rule()])),
    listSecurityGroups: vi.fn(() => Promise.resolve([])),
    resizeLoadBalancer: vi.fn((_id: number, body: Record<string, unknown>) =>
      Promise.resolve(
        lb({
          ...(body.sku_item_price_id === undefined
            ? {}
            : {
                plan: 'Web 100K',
                sku_item_price_id: body.sku_item_price_id as number
              }),
          ...(body.ha === undefined ? {} : { node_count: body.ha ? 2 : 1 })
        })
      )
    ),
    setDomain: vi.fn(() => Promise.resolve(domain())),
    updateGroup: vi.fn(
      (_id: number, _gid: number, body: Record<string, unknown>) =>
        Promise.resolve(backendGroup(body))
    ),
    updateLoadBalancer: vi.fn(() => Promise.resolve()),
    updateRule: vi.fn(
      (_id: number, _rid: number, body: Record<string, unknown>) =>
        Promise.resolve(rule(body))
    )
  };
  return { ...defaults, ...overrides } as unknown as FakeLoadBalancerClient;
}

export interface HarnessOptions {
  autoscale?: Partial<Record<keyof TirAutoscaleGroupClient, unknown>>;
  client?: Partial<Record<keyof TirLoadBalancerClient, unknown>>;
  confirm?: boolean;
  // Leave the poll interval to the service's own default.
  defaultPollInterval?: boolean;
  endpoint?: Partial<Record<keyof TirEndpointClient, unknown>>;
  interactive?: boolean;
  location?: string;
  notebook?: Partial<Record<keyof TirNotebookClient, unknown>>;
  plans?: unknown;
  promptSecret?: (message: string) => Promise<string>;
  securityGroup?: unknown;
  // What is typed at a type-the-name question.
  typed?: string;
}

export interface Harness {
  autoscale: Fake<TirAutoscaleGroupClient>;
  client: FakeLoadBalancerClient;
  confirm: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  endpoint: Fake<TirEndpointClient>;
  notebook: Fake<TirNotebookClient>;
  run(args: string[], runOptions?: { json?: boolean }): Promise<unknown>;
  securityGroups: Fake<TirSecurityGroupClient>;
  stderr: MemoryWriter;
  stdout: MemoryWriter;
}

export const VM = {
  id: 501,
  kind: 'vm',
  name: 'web-1',
  slug_name: 'n-web-1-a1b2',
  status: 'Ready'
};

export async function createHarness(
  options: HarnessOptions = {}
): Promise<Harness> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-load-balancer-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: {
      account_id: '1234',
      location: options.location ?? 'Delhi',
      project_id: '91011'
    }
  });
  const client = fakeClient(options.client);
  const notebook = {
    getNotebook: vi.fn(() => Promise.resolve(VM)),
    listNotebooks: vi.fn(() =>
      Promise.resolve([
        VM,
        { ...VM, id: 502, name: 'web-2', slug_name: 'n-web-2-c3d4' }
      ])
    ),
    ...options.notebook
  } as unknown as Fake<TirNotebookClient>;
  const endpoint = {
    getEndpoint: vi.fn(() =>
      Promise.resolve({ id: 61, name: 'llama', status: 'Ready' })
    ),
    ...options.endpoint
  } as unknown as Fake<TirEndpointClient>;
  const autoscale = {
    getGroup: vi.fn(() =>
      Promise.resolve(autoscaleGroup({ id: 21, vmpool_name: 'ag-web-7f3a' }))
    ),
    listGroups: vi.fn(() =>
      Promise.resolve([autoscaleGroup({ id: 21, vmpool_name: 'ag-web-7f3a' })])
    ),
    ...options.autoscale
  } as unknown as Fake<TirAutoscaleGroupClient>;
  const securityGroups = {
    getSecurityGroup: vi.fn(() =>
      Promise.resolve(options.securityGroup ?? SECURITY_GROUP)
    )
  } as unknown as Fake<TirSecurityGroupClient>;
  const plans = {
    listPlans: vi.fn(() => Promise.resolve(options.plans ?? PLANS))
  } as unknown as TirPlanClient;
  const confirm = vi.fn(() => Promise.resolve(options.confirm ?? true));
  const prompt = vi.fn(() => Promise.resolve(options.typed ?? ''));
  const stderr = new MemoryWriter();
  const stdout = new MemoryWriter();
  const runtime: CliRuntime & { pollIntervalMs?: number } = {
    ...createTestRuntime({
      confirm,
      createTirAutoscaleGroupClient: () => autoscale,
      createTirEndpointClient: () => endpoint,
      createTirLoadBalancerClient: () => client,
      createTirNotebookClient: () => notebook,
      createTirPlanClient: () => plans,
      createTirSecurityGroupClient: () => securityGroups,
      isInteractive: options.interactive ?? false,
      prompt,
      ...(options.promptSecret === undefined
        ? {}
        : { promptSecret: options.promptSecret }),
      stderr,
      stdout,
      store
    }),
    ...(options.defaultPollInterval === true ? {} : { pollIntervalMs: 1 })
  };

  return {
    autoscale,
    client,
    confirm,
    endpoint,
    notebook,
    prompt,
    securityGroups,
    stderr,
    stdout,
    run: async (args, runOptions = {}) => {
      stdout.buffer = '';
      await createProgram(runtime).parseAsync([
        'node',
        'e2ectl',
        ...(runOptions.json === false ? [] : ['--json']),
        'tir',
        'load-balancer',
        ...args
      ]);
      return runOptions.json === false
        ? stdout.buffer
        : (JSON.parse(stdout.buffer) as unknown);
    }
  };
}

export async function failureOf(promise: Promise<unknown>): Promise<AppError> {
  return await promise.then(
    () => {
      throw new Error('expected the command to fail');
    },
    (error: unknown) => {
      if (!(error instanceof AppError)) {
        throw error;
      }
      return error;
    }
  );
}

// A failed API reply as the transport builds it.
export function apiError(
  status: number,
  errors: string,
  options: { code?: string; exitCode?: 1 | 2 | 5 } = {}
): AppError {
  return new AppError(`TIR API request failed: ${errors}`, {
    apiErrors: errors,
    code: options.code ?? 'API_REQUEST_FAILED',
    details: [`HTTP status: ${status}`, `Errors: "${errors}"`],
    exitCode: options.exitCode ?? 1,
    httpStatus: status
  });
}

// The body of the n-th call to a fake method.
export function bodyOf(
  fn: ReturnType<typeof vi.fn>,
  call = 0
): Record<string, unknown> {
  const args = fn.mock.calls[call] as unknown[] | undefined;
  return (args?.at(-1) ?? {}) as Record<string, unknown>;
}
