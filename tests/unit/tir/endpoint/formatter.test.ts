import { renderTirEndpointResult } from '../../../../src/tir/endpoint/formatter.js';
import type {
  TirEndpointCommandResult,
  TirEndpointItem
} from '../../../../src/tir/endpoint/types.js';

const ITEM: TirEndpointItem = {
  async_enabled: true,
  auto_scale: { enabled: false, max: 1, min: 1 },
  committed: { end_up_to: '2027-01-01', renewal: 'auto-renew' },
  created_at: '2026-12-01T10:00:00Z',
  curl_examples: ['curl example'],
  env: [{ key: 'API_TOKEN', value: null }],
  framework: 'vllm',
  id: 5512,
  message: 'ok',
  name: 'llama-chat',
  plan: {
    cpu: 12,
    currency: 'USD',
    gpu: 'H100',
    gpu_count: 1,
    memory_gb: 96,
    price_per_hour: 2.4,
    sku_item_price_id: 9001,
    sku_type: 'hourly'
  },
  replicas: { committed: 2, desired: 1, running: 1 },
  sample_request:
    'curl https://infer.e2enetworks.net/project/p-2/endpoint/is-5512/v1/chat/completions -d \'{"model": "Qwen/Qwen3-8B"}\'',
  security_groups: [{ id: 3, name: 'default' }],
  served_model: 'Qwen/Qwen3-8B',
  status: 'ready',
  storage: { disk_size_gb: 100, type: 'disk' },
  updated_at: '2026-12-02T10:00:00Z',
  url: 'https://infer.e2enetworks.net/project/p-2/endpoint/is-5512'
};

function render(result: unknown, json = false): string {
  return renderTirEndpointResult(result as TirEndpointCommandResult, json);
}

describe('endpoint formatter', () => {
  it('prints total GPUs across workers, none while stopped', () => {
    const two = { ...ITEM, replicas: { committed: 0, desired: 2, running: 2 } };
    const rows = render({
      action: 'list',
      items: [
        { ...two, plan: { ...ITEM.plan, gpu_count: 4 } },
        { ...two, id: 5513, status: 'stopped' }
      ]
    });
    expect(rows).toContain('Total GPUs');
    expect(rows).toMatch(/5512.*│ 8 /);
    expect(rows).toMatch(/5513.*│ 0 /);
  });

  it('renders every list and detail shape', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No model endpoints'
    );
    expect(render({ action: 'list', items: [ITEM] })).toContain('llama-chat');
    expect(render({ action: 'get', item: ITEM })).toContain(
      '"model": "Qwen/Qwen3-8B"'
    );
    expect(render({ action: 'get', item: ITEM })).toContain(
      'Environment (values hidden; `--json --show-env` shows them):\n  API_TOKEN=***'
    );
    expect(render({ action: 'get', item: ITEM })).toContain(
      'Sample request (replace <auth-token> with the auth token that `e2ectl tir token create` prints):'
    );
    expect(
      render({ action: 'get', item: { ...ITEM, sample_request: null } })
    ).not.toContain('Sample request');
    expect(render({ action: 'get', item: { ...ITEM, url: null } })).toContain(
      'private'
    );
    expect(render({ action: 'create', items: [ITEM] })).toContain(
      'Created model endpoint'
    );
    expect(render({ action: 'list', items: [ITEM] }, true)).toContain(
      '"action": "list"'
    );
  });

  it('labels a committed price as the term price, not hourly', () => {
    expect(render({ action: 'get', item: ITEM })).toContain(
      'Price: 2.4 USD/hour per worker'
    );
    const committed = render({
      action: 'get',
      item: {
        ...ITEM,
        plan: { ...ITEM.plan, price_per_hour: 1500, sku_type: 'committed' }
      }
    });
    expect(committed).toContain(
      'Price: 1500 USD per worker for the committed term'
    );
    expect(committed).not.toContain('/hour');
  });

  it('renders state results, changed and unchanged', () => {
    expect(
      render({
        action: 'start',
        changed: false,
        endpoint_id: 5512,
        item: ITEM,
        waited: false
      })
    ).toContain('Nothing changed');
    expect(
      render({
        action: 'upgrade',
        changed: true,
        endpoint_id: 5512,
        item: ITEM,
        waited: true
      })
    ).toContain('Upgraded');
    expect(
      render({
        action: 'autoscale-update',
        changed: true,
        endpoint_id: 5512,
        item: null,
        waited: false
      })
    ).toContain('Updated autoscaling');
    expect(
      render({
        action: 'update',
        changed: true,
        endpoint_id: 5512,
        item: ITEM,
        waited: true
      })
    ).toContain('Updated');
  });

  it('renders a declined create or state change as cancelled', () => {
    expect(
      render({ action: 'create', cancelled: true, items: [], waited: false })
    ).toBe('Cancelled.\n');
    expect(
      render({
        action: 'restart',
        cancelled: true,
        changed: false,
        endpoint_id: 5512,
        item: ITEM,
        waited: false
      })
    ).toBe('Cancelled.\n');
  });

  it('renders delete, replicas and attaches', () => {
    expect(
      render({ action: 'delete', cancelled: true, endpoint_id: 1 })
    ).toContain('cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        committed: false,
        endpoint_id: 1
      })
    ).toContain('Deleted');
    expect(render({ action: 'worker-restart', cancelled: true })).toContain(
      'Cancelled'
    );
    expect(
      render({
        action: 'worker-restart',
        cancelled: false,
        item: { pod_name: 'p' }
      })
    ).toContain('p');
    expect(
      render({ action: 'worker-list', endpoint_id: 1, items: [] })
    ).toContain('No workers');
    expect(
      render({
        action: 'worker-list',
        endpoint_id: 1,
        items: [{ name: 'w', node: 'n', status: 'ready' }]
      })
    ).toMatch(/Node[\s\S]*w.*ready.*n/);
    expect(
      render({
        action: 'worker-list',
        endpoint_id: 1,
        items: [{ name: 'is-1-0', node: null, status: 'ready' }]
      })
    ).not.toContain('Node');
    expect(
      render({
        action: 'worker-get',
        endpoint_id: 1,
        item: {
          events: [
            {
              age: '2m',
              message: 'Back-off restarting failed container',
              reason: 'BackOff',
              type: 'Warning'
            }
          ],
          message: 'back-off 40s restarting failed container',
          name: 'is-1-0',
          node: null,
          status: 'crashloopbackoff'
        }
      })
    ).toBe(
      [
        'Worker: is-1-0',
        'Status: crashloopbackoff',
        'Message: back-off 40s restarting failed container',
        'Events:',
        '  Warning BackOff (2m): Back-off restarting failed container',
        ''
      ].join('\n')
    );
    expect(
      render({
        action: 'worker-get',
        endpoint_id: 1,
        item: {
          events: [],
          message: null,
          name: 'w',
          node: 'node-a',
          status: null
        }
      })
    ).toBe('Worker: w\nStatus: unknown\nNode: node-a\nEvents: none\n');
  });

  it('renders links and async results', () => {
    expect(
      render({ action: 'alert-list', endpoint_id: 1, items: [] })
    ).toContain('No alerts');
    expect(
      render({
        action: 'alert-list',
        endpoint_id: 1,
        items: [{ alert_id: 1, attachment_id: 2 }]
      })
    ).toContain('2');
    expect(
      render({ action: 'security-group-list', endpoint_id: 1, items: [] })
    ).toContain('No security groups');
    expect(
      render({
        action: 'security-group-list',
        endpoint_id: 1,
        items: [{ id: 1, name: 'g' }]
      })
    ).toContain('g');
    expect(
      render({
        action: 'alert-attach',
        alert_ids: [1],
        cancelled: true,
        done_ids: [],
        endpoint_id: 1
      })
    ).toContain('Cancelled');
    expect(
      render({
        action: 'alert-attach',
        alert_ids: [1],
        cancelled: false,
        done_ids: [1],
        endpoint_id: 1
      })
    ).toContain('Attached');
    expect(
      render({
        action: 'security-group-detach',
        cancelled: false,
        done_ids: [],
        endpoint_id: 1,
        security_group_ids: [2]
      })
    ).toContain('Detached');
    expect(
      render({
        action: 'async-get',
        endpoint_id: 1,
        item: {
          concurrent_workers: 1,
          dataset_id: 2,
          enabled: true,
          queues: ['a']
        }
      })
    ).toContain('Async: enabled');
    expect(
      render({
        action: 'async-get',
        endpoint_id: 1,
        item: {
          concurrent_workers: null,
          dataset_id: null,
          enabled: false,
          queues: []
        }
      })
    ).toContain('Async: disabled');
    expect(
      render({ action: 'async-request-list', endpoint_id: 1, items: [] })
    ).toContain('No async');
    expect(
      render({
        action: 'async-request-list',
        endpoint_id: 1,
        items: [{ id: 1 }]
      })
    ).toContain('"id":1');
  });

  it('renders logs, access logs and metrics', () => {
    expect(
      render({
        action: 'log-list',
        containers: [{ container_name: 'main-container', lines: [] }],
        endpoint_id: 1,
        pod_name: 'is-1-0'
      })
    ).toBe('No log lines.\n');
    expect(
      render({
        action: 'log-list',
        containers: [
          { container_name: 'main-container', lines: ['a', 'b'] },
          { container_name: '', lines: [] }
        ],
        endpoint_id: 1,
        pod_name: 'is-1-0'
      })
    ).toBe('==> main-container <==\na\nb\n\n==> container <==\n(no lines)\n');
    expect(
      render({ action: 'access-log-list', endpoint_id: 1, items: [] })
    ).toContain('No request-log');
    expect(
      render({
        action: 'access-log-list',
        endpoint_id: 1,
        items: [{ name: 'f' }]
      })
    ).toContain('f');
    expect(
      render({
        action: 'access-log-get',
        endpoint_id: 1,
        item: { file_name: 'f', lines: [] }
      })
    ).toContain('empty');
    expect(
      render({
        action: 'access-log-get',
        endpoint_id: 1,
        item: { file_name: 'f', lines: ['x'] }
      })
    ).toContain('x');
    expect(
      render({
        action: 'metric-list',
        endpoint_id: 1,
        interval: '5m',
        items: [],
        section: 'overview'
      })
    ).toContain('No metrics');
    expect(
      render({
        action: 'metric-list',
        endpoint_id: 1,
        interval: '5m',
        items: [{ label: 'l', metric: 'cpu', unit: '%', value: 4 }],
        section: 'overview'
      })
    ).toContain('cpu');
    expect(
      render({
        action: 'metric-get',
        endpoint_id: 1,
        interval: '5m',
        items: [],
        metric: 'cpu',
        unit: null
      })
    ).toContain('No points');
    expect(
      render({
        action: 'metric-get',
        endpoint_id: 1,
        interval: '5m',
        items: [
          { node: 'w', points: [{ label: '05:00', time: null, value: 4 }] }
        ],
        metric: 'cpu',
        unit: null
      })
    ).toContain('05:00');
  });

  it('renders discovery results', () => {
    expect(
      render({
        action: 'framework-list',
        items: [
          {
            creatable: true,
            description: null,
            display_name: 'vLLM',
            name: 'vllm',
            versions: [
              {
                auto_scale_metrics: [],
                default_commands: null,
                engine_args: {},
                id: 88,
                is_managed_args: false,
                version: 'v0.11.0'
              }
            ]
          }
        ]
      })
    ).toContain('88 (v0.11.0)');
    expect(render({ action: 'plan-list', items: [] })).toContain(
      'No TIR plans'
    );
  });
});

describe('endpoint VPC output', () => {
  it('prints VPC attach and detach outcomes', () => {
    expect(
      render({
        action: 'vpc-ip-attach',
        connection_status: null,
        done_ids: [4],
        endpoint_id: 1,
        vpc_ip_ids: [4]
      })
    ).toContain('VPC IP 4 attach scheduled');
    expect(
      render({
        action: 'vpc-ip-attach',
        connection_status: 'Connected',
        done_ids: [4],
        endpoint_id: 1,
        vpc_ip_ids: [4]
      })
    ).toContain('(Connected)');
    expect(
      render({
        action: 'vpc-ip-detach',
        cancelled: true,
        changed: false,
        done_ids: [],
        endpoint_id: 1,
        vpc_ip_ids: [4]
      })
    ).toContain('Cancelled');
    expect(
      render({
        action: 'vpc-ip-detach',
        cancelled: false,
        changed: true,
        done_ids: [4],
        endpoint_id: 1,
        vpc_ip_ids: [4]
      })
    ).toContain('Detached VPC IP 4');
  });

  it('shows the attached VPC IPs on a detail', () => {
    const detail = render({
      action: 'get',
      item: {
        ...ITEM,
        vpc_ips: [
          {
            connection_status: 'Connected',
            egress_ip: '10.0.0.9',
            id: 4,
            ip_address: '10.0.0.5',
            name: 'prod-vpc'
          },
          {
            connection_status: null,
            egress_ip: null,
            id: 5,
            ip_address: null,
            name: null
          }
        ]
      }
    });
    expect(detail).toContain(
      'VPC IPs: prod-vpc 10.0.0.5 (Connected), VPC - (unknown)'
    );
  });
});

describe('endpoint formatter blanks', () => {
  it('prints a CPU plan and leaves unknown values blank', () => {
    const cpu = {
      ...ITEM,
      env: undefined,
      plan: {
        ...ITEM.plan,
        gpu: null,
        gpu_count: null,
        sku_item_price_id: null
      }
    };
    const list = render({ action: 'list', items: [cpu] });
    expect(list).toContain('12 vCPU ? (Hourly)');
    // No GPUs: the Total GPUs cell is empty, not 0.
    expect(list).toMatch(/5512.*│ +│/u);
    const detail = render({ action: 'get', item: cpu });
    expect(detail).not.toContain('Environment');
  });

  it('leaves a missing worker status, node and group name blank', () => {
    const workers = render({
      action: 'worker-list',
      endpoint_id: 1,
      items: [
        { name: 'is-1-0', node: 'n', status: null },
        { name: 'is-1-1', node: null, status: 'ready' }
      ]
    });
    expect(workers).toContain('Node');
    expect(workers).toMatch(/is-1-0 +│ +│ n/u);
    expect(workers).toMatch(/is-1-1 +│ ready +│ +│/u);

    const groups = render({
      action: 'security-group-list',
      endpoint_id: 1,
      items: [{ id: 3, name: null }]
    });
    expect(groups).toMatch(/│ 3 +│ +│/u);
  });

  it('names the endpoint-wide series all and a missing value n/a', () => {
    expect(
      render({
        action: 'metric-get',
        endpoint_id: 1,
        interval: '5m',
        items: [
          { node: null, points: [{ label: '05:00', time: null, value: null }] }
        ],
        metric: 'cpu',
        unit: null
      })
    ).toBe('all:\n  05:00 n/a\n');
  });

  it('prints a framework version without a version name by id', () => {
    expect(
      render({
        action: 'framework-list',
        items: [
          {
            creatable: false,
            description: null,
            display_name: null,
            name: 'triton',
            versions: [
              {
                auto_scale_metrics: [],
                default_commands: null,
                engine_args: {},
                id: 91,
                is_managed_args: false,
                version: null
              }
            ]
          }
        ]
      })
    ).toMatch(/triton +│ +│ no +│ 91 /u);
  });
});
