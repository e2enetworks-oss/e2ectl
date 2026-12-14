/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/require-await, @typescript-eslint/unbound-method */
import { renderTirDatabaseResult } from '../../../../src/tir/database/formatter.js';
import type {
  TirDatabaseCommandResult,
  TirDatabaseItem
} from '../../../../src/tir/database/types.js';
import { renderTirParameterGroupResult } from '../../../../src/tir/parameter-group/formatter.js';
import type { TirParameterGroupCommandResult } from '../../../../src/tir/parameter-group/types.js';

const ITEM: TirDatabaseItem = {
  cpu: 2,
  created_at: '2026-12-08T09:15:00Z',
  disk_size_gb: 100,
  endpoint: 'pg-9101-rw.example.test:5432',
  engine: 'postgresql',
  engine_version: '16',
  extensions: ['pg_stat_statements', 'vector'],
  id: 9101,
  ip_allowlist: [{ cidr: '203.0.113.42/32', label: '' }],
  location: 'Delhi',
  memory_gb: 4,
  name: 'orders',
  parameter_group_id: 88,
  plan: {
    currency: 'INR',
    name: 'DB-C1',
    sku_item_price_id: 4102,
    unit_price: 9.5
  },
  provisioning: {
    can_retry: false,
    current_step: 'initializing',
    message: 'Initializing',
    percent: 40,
    started_at: '2026-12-08T09:15:02Z',
    status: 'creating',
    steps: [
      {
        completed_at: '2026-12-08T09:15:40Z',
        duration_seconds: 38.2,
        key: 'provisioning',
        label: 'Provisioning',
        started_at: '2026-12-08T09:15:02Z',
        status: 'completed'
      }
    ]
  },
  public_endpoint_enabled: true,
  read_only_endpoint: 'pg-9101-ro.example.test:5432',
  replicas: 2,
  status: 'running',
  updated_at: '2026-12-08T09:22:00Z',
  vpc: {
    name: 'backend',
    private_ip: '10.0.12.7',
    status: 'attached',
    subnet: 'app'
  },
  vpc_id: 12,
  vpc_private_ip: '10.0.12.7'
};

const RESULTS: TirDatabaseCommandResult[] = [
  { action: 'list', items: [ITEM] },
  { action: 'list', items: [] },
  { action: 'get', item: ITEM },
  { action: 'create', items: [ITEM], waited: true, warnings: [] },
  {
    action: 'start',
    changed: true,
    database_id: 9101,
    item: ITEM,
    waited: false
  },
  {
    action: 'start',
    changed: false,
    database_id: 9101,
    item: ITEM,
    waited: false
  },
  {
    action: 'stop',
    changed: true,
    database_id: 9101,
    item: ITEM,
    waited: false
  },
  {
    action: 'restart',
    changed: true,
    database_id: 9101,
    item: ITEM,
    waited: false
  },
  {
    action: 'resize',
    changed: true,
    database_id: 9101,
    disk_size_gb: 250,
    item: ITEM,
    waited: false
  },
  {
    action: 'relaunch',
    changed: true,
    database_id: 9101,
    item: ITEM,
    waited: false
  },
  { action: 'delete', cancelled: false, database_id: 9101, waited: true },
  { action: 'delete', cancelled: true, database_id: 9101, waited: false },
  {
    action: 'connect',
    database_id: 9101,
    item: {
      database: 'defaultdb',
      host: 'pg-9101-rw.example.test',
      port: 5432,
      purpose: 'application',
      ssl_required: true,
      url: 'postgresql://admin:<password>@pg-9101-rw.example.test:5432/defaultdb',
      user: 'admin',
      vpc_private_ip: '10.0.12.7'
    }
  },
  {
    action: 'replica-add',
    changed: true,
    database_id: 9101,
    item: ITEM,
    nodes: ['pg-9101', 'pg-9101-r1'],
    replica_count_after: 2,
    waited: true
  },
  {
    action: 'replica-remove',
    changed: true,
    database_id: 9101,
    item: ITEM,
    replica: 'pg-9101-r1',
    replica_count_after: 1,
    waited: true
  },
  {
    action: 'allowlist-list',
    database_id: 9101,
    items: ITEM.ip_allowlist,
    public_endpoint_enabled: true
  },
  {
    action: 'allowlist-update',
    changed: true,
    database_id: 9101,
    items: ITEM.ip_allowlist
  },
  {
    action: 'parameter-group-attach',
    cancelled: false,
    database_id: 9101,
    done_ids: [9101],
    item: ITEM,
    parameter_group_ids: [88],
    warnings: ['restart needed']
  },
  {
    action: 'parameter-group-detach',
    cancelled: false,
    database_id: 9101,
    done_ids: [],
    item: ITEM,
    parameter_group_ids: []
  },
  {
    action: 'extension-add',
    already_installed: ['vector'],
    database_id: 9101,
    extensions: ['pg_trgm'],
    failed: { pgcrypto: 'timeout' },
    installed: ['pg_trgm']
  },
  {
    action: 'vpc-attach',
    cancelled: false,
    database_id: 9101,
    done_ids: [9101],
    item: ITEM,
    private_ip: '10.0.12.7',
    vpc_ids: [12]
  },
  {
    action: 'vpc-attach',
    cancelled: true,
    database_id: 9101,
    done_ids: [],
    item: ITEM,
    private_ip: null,
    vpc_ids: []
  },
  {
    action: 'parameter-group-detach',
    cancelled: true,
    database_id: 9101,
    done_ids: [],
    item: ITEM,
    parameter_group_ids: []
  },
  {
    action: 'vpc-detach',
    cancelled: true,
    database_id: 9101,
    done_ids: [],
    item: ITEM,
    vpc_ids: []
  },
  {
    action: 'parameter-group-attach',
    cancelled: true,
    database_id: 9101,
    done_ids: [],
    item: ITEM,
    parameter_group_ids: []
  },
  {
    action: 'vpc-detach',
    cancelled: false,
    database_id: 9101,
    done_ids: [],
    item: ITEM,
    vpc_ids: []
  },
  {
    action: 'snapshot-list',
    database_id: 9101,
    items: [
      {
        created_at: '2026-12-08T10:00:00Z',
        id: 5501,
        name: 'before-upgrade',
        size_bytes: 1024,
        status: 'completed',
        type: 'manual'
      }
    ]
  },
  {
    action: 'snapshot-list',
    database_id: 9101,
    items: []
  },
  {
    action: 'snapshot-create',
    database_id: 9101,
    items: [
      {
        created_at: null,
        id: 5501,
        name: 'before-upgrade',
        size_bytes: null,
        status: 'creating',
        type: 'manual'
      }
    ],
    waited: true
  },
  {
    action: 'snapshot-delete',
    cancelled: false,
    database_id: 9101,
    snapshot_id: 5501,
    waited: false
  },
  {
    action: 'snapshot-restore',
    database_id: 9101,
    items: [ITEM],
    snapshot_id: 5501,
    waited: true
  },
  {
    action: 'snapshot-schedule-get',
    database_id: 9101,
    item: {
      cron_expression: '0 2 * * *',
      day_of_week: null,
      enabled: true,
      frequency: 'custom_cron',
      next_run_at: '2026-12-10T02:00:00+05:30',
      retention_count: 7,
      start_time: null,
      timezone: 'IST'
    }
  },
  {
    action: 'snapshot-schedule-update',
    changed: true,
    database_id: 9101,
    enabled: false,
    item: null
  },
  {
    action: 'snapshot-schedule-update',
    changed: true,
    database_id: 9101,
    item: {
      cron_expression: '0 2 * * *',
      day_of_week: null,
      enabled: true,
      frequency: 'custom_cron',
      next_run_at: null,
      retention_count: 7,
      start_time: null,
      timezone: 'IST'
    }
  },
  {
    action: 'user-list',
    database_id: 9101,
    items: [{ username: 'admin' }]
  },
  { action: 'user-list', database_id: 9101, items: [] },
  {
    action: 'user-reset-password',
    database_id: 9101,
    username: 'admin'
  },
  {
    action: 'node-list',
    database_id: 9101,
    items: [
      {
        connections: 3,
        cpu_percent: 10,
        memory_percent: 20,
        name: 'pg-9101',
        replication_lag_ms: null,
        role: 'primary',
        status: 'running',
        vpc_ip: '10.0.12.7'
      }
    ]
  },
  { action: 'node-list', database_id: 9101, items: [] },
  {
    action: 'metric-list',
    database_id: 9101,
    interval: '1h',
    items: [
      {
        avg: 36.25,
        current: 30,
        label: 'CPU Utilization',
        metric: 'cpu_utilization',
        min: 30,
        peak: 42.5,
        unit: 'percent'
      }
    ]
  },
  { action: 'metric-list', database_id: 9101, interval: '1h', items: [] },
  {
    action: 'metric-get',
    database_id: 9101,
    interval: '1h',
    items: [
      {
        node: 'pg-9101',
        points: [{ label: '05:00', time: '2026-12-09T05:00:00Z', value: 42.5 }]
      },
      { node: null, points: [] }
    ],
    metric: 'cpu_utilization',
    unit: 'percent'
  },
  {
    action: 'activity-list',
    database_id: 9101,
    items: [
      {
        actor: 'user',
        category: 'customer_action',
        created_at: '2026-12-08T10:00:00Z',
        description: 'started',
        event_type: 'db_started',
        id: 1,
        metadata: {},
        title: 'Database started'
      }
    ],
    limit: 50,
    truncated: false
  },
  {
    action: 'activity-list',
    database_id: 9101,
    items: [],
    limit: 0,
    truncated: false
  },
  {
    action: 'alert-list',
    database_id: 9101,
    items: [
      {
        alert: {
          evaluate_for: 300,
          id: 301,
          metric_type: 'cpu',
          name: 'high cpu',
          operator: '>',
          severity: 'critical',
          threshold_value: 90
        },
        created_at: '2026-12-08T10:00:00Z',
        firing_since: null,
        id: 77,
        is_firing: true
      }
    ]
  },
  { action: 'alert-list', database_id: 9101, items: [] },
  {
    action: 'alert-attach',
    alert_ids: [301],
    cancelled: false,
    database_id: 9101,
    done_ids: [9101]
  },
  {
    action: 'alert-detach',
    alert_ids: [301],
    cancelled: true,
    database_id: 9101,
    done_ids: []
  },
  { action: 'plan-list', items: [] },
  { action: 'engine-list', items: [] },
  {
    action: 'engine-list',
    items: [{ engine: 'postgresql', is_default: true, version: '16' }]
  },
  { action: 'extension-list', engine: 'postgresql', items: [] },
  {
    action: 'extension-list',
    engine: 'postgresql',
    items: [
      {
        default: true,
        description: 'pgvector',
        name: 'vector',
        requires_restart: false
      }
    ]
  }
];

describe('tir database formatter', () => {
  it('renders every action in human and JSON mode', () => {
    for (const result of RESULTS) {
      const human = renderTirDatabaseResult(result, false);
      expect(typeof human).toBe('string');
      expect(human.length).toBeGreaterThan(0);
      const json = renderTirDatabaseResult(result, true);
      expect(JSON.parse(json)).toMatchObject({ action: result.action });
    }
  });

  it('points metric list at metric get for the series', () => {
    const result = {
      action: 'metric-list' as const,
      database_id: 9101,
      interval: '1h',
      items: [
        {
          avg: 36.25,
          current: 30,
          label: 'CPU Utilization',
          metric: 'cpu_utilization',
          min: 30,
          peak: 42.5,
          unit: 'percent'
        }
      ]
    };
    expect(renderTirDatabaseResult(result, false)).toContain(
      'database metric get 9101 --metric <key>'
    );
  });
});

const GROUP_RESULTS: TirParameterGroupCommandResult[] = [
  {
    action: 'list',
    items: [
      {
        attached_databases: [{ id: 9101, name: 'orders' }],
        description: 'fast',
        engine: 'postgresql',
        engine_version: '16',
        family: 'postgresql-16',
        id: 88,
        is_attached: true,
        name: 'fast-pg',
        parameters: { max_connections: '200' },
        template_id: 7
      }
    ]
  },
  { action: 'list', items: [] },
  {
    action: 'get',
    item: {
      attached_databases: [],
      description: '',
      engine: 'postgresql',
      engine_version: '16',
      family: 'postgresql-16',
      id: 88,
      is_attached: false,
      name: 'fast-pg',
      parameters: {},
      template_id: 7
    }
  },
  {
    action: 'create',
    items: [
      {
        attached_databases: [],
        description: '',
        engine: 'postgresql',
        engine_version: '16',
        family: 'postgresql-16',
        id: 88,
        is_attached: false,
        name: 'fast-pg',
        parameters: {},
        template_id: 7
      }
    ],
    waited: false
  },
  {
    action: 'update',
    apply_failed: [],
    changed: true,
    item: {
      attached_databases: [],
      description: '',
      engine: 'postgresql',
      engine_version: '16',
      family: 'postgresql-16',
      id: 88,
      is_attached: false,
      name: 'fast-pg',
      parameters: {},
      template_id: 7
    },
    parameter_group_id: 88,
    waited: false
  },
  {
    action: 'update',
    apply_failed: ['orders'],
    changed: true,
    item: {
      attached_databases: [],
      description: '',
      engine: 'postgresql',
      engine_version: '16',
      family: 'postgresql-16',
      id: 88,
      is_attached: false,
      name: 'fast-pg',
      parameters: {},
      template_id: 7
    },
    parameter_group_id: 88,
    waited: false
  },
  { action: 'delete', cancelled: false, parameter_group_id: 88, waited: false },
  { action: 'delete', cancelled: true, parameter_group_id: 88, waited: false },
  { action: 'template-list', items: [] },
  {
    action: 'template-list',
    items: [
      {
        engine: 'postgresql',
        engine_version: '16',
        family: 'postgresql-16',
        id: 7
      }
    ]
  },
  {
    action: 'template-get',
    item: {
      engine: 'postgresql',
      engine_version: '16',
      family: 'postgresql-16',
      id: 7,
      parameters: [
        {
          allowedValues: '1-500',
          dataType: 'integer',
          isModifiable: true,
          parameterName: 'max_connections',
          parameterValue: 100,
          source: 'engine'
        }
      ]
    }
  }
];

describe('tir parameter-group formatter', () => {
  it('renders every action in human and JSON mode', () => {
    for (const result of GROUP_RESULTS) {
      const human = renderTirParameterGroupResult(result, false);
      expect(typeof human).toBe('string');
      expect(human.length).toBeGreaterThan(0);
      const json = renderTirParameterGroupResult(result, true);
      expect(JSON.parse(json)).toMatchObject({ action: result.action });
    }
  });
});
