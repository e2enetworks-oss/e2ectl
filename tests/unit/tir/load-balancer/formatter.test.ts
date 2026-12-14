import { renderTirLoadBalancerResult } from '../../../../src/tir/load-balancer/formatter.js';
import type {
  TirLoadBalancerGroupItem,
  TirLoadBalancerItem,
  TirLoadBalancerRuleItem
} from '../../../../src/tir/load-balancer/types.js';
import { createHarness, lb } from './harness.js';

async function item(
  overrides: Parameters<typeof lb>[0] = {}
): Promise<TirLoadBalancerItem> {
  const harness = await createHarness({
    client: { getLoadBalancer: vi.fn(() => Promise.resolve(lb(overrides))) }
  });
  return ((await harness.run(['get', '9001'])) as { item: TirLoadBalancerItem })
    .item;
}

const GROUP: TirLoadBalancerGroupItem = {
  algorithm: null,
  backend_type: 'inference',
  created_at: null,
  health_check: {
    expected_statuses: null,
    healthy_threshold: 2,
    interval_seconds: 5,
    path: null,
    protocol: 'grpc',
    timeout_seconds: 3,
    unhealthy_threshold: 3
  },
  id: 7003,
  name: 'llm',
  port: 8000,
  protocol: 'grpc',
  request_timeout_seconds: 300,
  retry_attempts: 0,
  targets: [
    {
      autoscale_group_id: null,
      endpoint_id: 61,
      id: 4,
      ip_address: null,
      name: 'llama',
      port: 8000,
      resource_ref: '61',
      vm_id: null,
      weight: 1
    }
  ],
  updated_at: null
};

const RULE: TirLoadBalancerRuleItem = {
  created_at: null,
  groups: [
    {
      backend_group_id: 7001,
      backend_group_name: 'stable',
      percent: 90,
      weight: 90
    },
    {
      backend_group_id: 7003,
      backend_group_name: null,
      percent: 10,
      weight: 10
    }
  ],
  id: 8002,
  match: {
    headers: [
      { name: 'x-canary', type: 'Present', value: '' },
      { name: 'x-env', type: 'Exact', value: 'prod' },
      { name: 'ua', type: 'RegularExpression', value: '^curl' }
    ],
    methods: ['GET', 'POST'],
    path: { type: 'prefix', value: '/api' },
    query_params: [
      { name: 'v', type: 'Exact', value: '2' },
      { name: 'q', type: 'RegularExpression', value: 'a.*' }
    ]
  },
  name: 'api',
  priority: 1,
  status: 'active',
  updated_at: null
};

describe('load balancer human output', () => {
  it('prints a waited create, a committed one and legacy rows', async () => {
    const running = await item();
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'create',
          cancelled: false,
          instances: 2,
          items: [running],
          waited: true
        },
        false
      )
    ).toContain('Next: e2ectl tir load-balancer backend-group create 9001');
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'create',
          cancelled: false,
          instances: 1,
          items: [running],
          waited: false
        },
        false
      )
    ).toContain('on 1 instance(s) is starting on plan Web 50K.');

    const legacy = await item({
      frontend_protocols: [],
      sku_item_price_id: null
    });
    const output = renderTirLoadBalancerResult(
      { action: 'get', item: legacy },
      false
    );
    expect(output).toMatch(/Type: +Legacy\n/);
    expect(output).toContain('HTTP, HTTPS (HTTP redirects to HTTPS)');
    const tcp = await item({ lb_type: 'L4' });
    expect(
      renderTirLoadBalancerResult({ action: 'list', items: [tcp] }, false)
    ).toContain('Network Traffic (TCP)');
  });

  it('shows an L4 bandwidth instead of the web capacity', async () => {
    const l4 = await item({ bandwidth_mbps: 500, lb_type: 'L4' });
    const output = renderTirLoadBalancerResult(
      { action: 'get', item: l4 },
      false
    );
    expect(output).toMatch(/Throughput:\s+500 Mbps/);
    expect(output).not.toContain('Requests/sec');
  });

  it('keeps the human-only total out of --json', () => {
    const json = renderTirLoadBalancerResult(
      {
        action: 'create',
        cancelled: false,
        hourly_total: { currency: 'INR', price: 5 },
        instances: 2,
        items: [],
        waited: false
      },
      true
    );
    expect(json).not.toContain('hourly_total');
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'create',
          cancelled: false,
          instances: 2,
          items: [],
          waited: false
        },
        false
      )
    ).toBe('');
  });

  it('prints group and rule results', () => {
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'backend-group-create',
          items: [GROUP],
          load_balancer_id: 9001,
          waited: false
        },
        false
      )
    ).toContain('Endpoint');
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'backend-group-list',
          items: [GROUP],
          load_balancer_id: 9001
        },
        false
      )
    ).toContain('GRPC every 5s');
    for (const changed of [true, false]) {
      expect(
        renderTirLoadBalancerResult(
          {
            action: 'backend-group-update',
            backend_group_id: 7003,
            changed,
            item: { ...GROUP, backend_type: 'autoscale', targets: [] },
            load_balancer_id: 9001,
            waited: false
          },
          false
        )
      ).toContain(changed ? 'No backends' : 'was not changed');
      expect(
        renderTirLoadBalancerResult(
          {
            action: 'rule-update',
            changed,
            item: RULE,
            load_balancer_id: 9001,
            rule_id: 8002,
            waited: false
          },
          false
        )
      ).toContain(changed ? 'Updated rule 8002' : 'was not changed');
    }
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'backend-group-get',
          item: {
            ...GROUP,
            backend_type: 'raw_ip',
            targets: [
              {
                ...GROUP.targets[0]!,
                endpoint_id: null,
                ip_address: '198.51.100.7'
              }
            ]
          },
          load_balancer_id: 9001
        },
        false
      )
    ).toContain('198.51.100.7');
    const created = renderTirLoadBalancerResult(
      {
        action: 'rule-create',
        items: [RULE],
        load_balancer_id: 9001,
        waited: false
      },
      false
    );
    expect(created).toContain(
      'path prefix /api and GET|POST and header x-canary present and header x-env=prod and header ua~^curl and query v=2 and query q~a.*'
    );
    expect(
      renderTirLoadBalancerResult(
        { action: 'rule-list', items: [RULE], load_balancer_id: 9001 },
        false
      )
    ).toContain('stable 90% · 7003 10%');
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'backend-group-create',
          items: [],
          load_balancer_id: 9001,
          waited: false
        },
        false
      )
    ).toBe('Created backend group  on load balancer 9001.\n');
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'rule-create',
          items: [],
          load_balancer_id: 9001,
          waited: false
        },
        false
      )
    ).toBe('Created rule  on load balancer 9001.\n');
  });

  it('prints upgrade, update and certificate results', async () => {
    const running = await item();
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'upgrade',
          cancelled: false,
          changed: true,
          item: running,
          load_balancer_id: 9001,
          waited: false
        },
        false
      )
    ).toBe('Changed load balancer 9001: Web 50K on 2 instance(s).\n');
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'upgrade',
          cancelled: false,
          changed: false,
          item: running,
          load_balancer_id: 9001,
          waited: false
        },
        false
      )
    ).toBe('Load balancer 9001 was not changed.\n');
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'update',
          cancelled: false,
          change: 'name',
          changed: true,
          item: running,
          load_balancer_id: 9001,
          waited: false
        },
        false
      )
    ).toBe('Renamed load balancer 9001 to web.\n');
    expect(
      renderTirLoadBalancerResult(
        { action: 'certificate-list', items: [] },
        false
      )
    ).toBe('No certificates in this project.\n');
    expect(
      renderTirLoadBalancerResult({ action: 'plan-list', items: [] }, false)
    ).toBe('No load balancer plans in this location.\n');
    expect(
      renderTirLoadBalancerResult(
        {
          action: 'metric-get',
          interval: '1h',
          items: [],
          load_balancer_id: 9001,
          metric: 'error_rate',
          unit: null
        },
        false
      )
    ).toBe('error_rate: no data\nUse --json for the series.\n');
  });
});
