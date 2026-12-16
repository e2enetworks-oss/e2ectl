import type {
  TirVectorDbDetailItem,
  TirVectorDbListItem,
  TirVectorDbSnapshotItem
} from '../../../../src/tir/vector-db/index.js';
import {
  toCredentialItem,
  toDetailVectorDbItem,
  toListVectorDbItem,
  toSnapshotItem
} from '../../../../src/tir/vector-db/index.js';
import { renderTirVectorDbResult } from '../../../../src/tir/vector-db/index.js';

const DETAIL: TirVectorDbDetailItem = {
  cluster_type: 'e2e',
  created_at: '2026-12-08T09:00:00Z',
  custom_sku: null,
  dashboard_url: 'https://db-7001.example.test:6333/dashboard',
  disk_size_gb: 30,
  endpoint_url: 'db-7001.example.test',
  id: 7001,
  location: 'Delhi',
  name: 'qdrant-search',
  node_count: 3,
  plan: {
    currency: 'INR',
    gpu: 0,
    gpu_memory_gb: 0,
    memory_gb: 8,
    name: 'C3.8GB',
    plan_id: 4101,
    series: 'CPU',
    sku_type: 'hourly',
    unit_price: 12.5,
    vcpu: 8
  },
  private_cloud_name: null,
  status: 'running',
  type: 'Qdrant',
  updated_at: '2026-12-08T09:04:11Z'
};

const LIST: TirVectorDbListItem = {
  created_at: null,
  dashboard_url: '',
  disk_size_gb: null,
  id: 7001,
  name: 'qdrant-search',
  status: 'restore_failed',
  type: 'Qdrant',
  updated_at: null
};

const SNAPSHOT: TirVectorDbSnapshotItem = {
  id: 9001,
  name: 'Snapshot-9001',
  restoring: false,
  snapshot_time: '2026-12-08T10:00:00Z',
  status: 'created'
};

function render(
  result: Parameters<typeof renderTirVectorDbResult>[0],
  json = false
): string {
  return renderTirVectorDbResult(result, json);
}

describe('tir vector-db formatter', () => {
  it('serialises any result for --json', () => {
    expect(JSON.parse(render({ action: 'get', item: DETAIL }, true))).toEqual({
      action: 'get',
      item: DETAIL
    });
  });

  it('names an empty plan list and prints rows with blanks', () => {
    expect(render({ action: 'plan-list', items: [] })).toContain(
      'No vector database plans found.'
    );
    const text = render({
      action: 'plan-list',
      items: [
        {
          available: false,
          available_nodes: null,
          committed: [],
          currency: null,
          gpu: null,
          hourly: null,
          memory: null,
          name: 'C1',
          series: 'CPU',
          sku_id: null,
          variant: null,
          vcpu: null
        }
      ]
    });
    expect(text).toContain('C1');
    expect(text).toContain('no');
  });

  it('names an empty list and prints placeholders', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No vector databases'
    );
    const text = render({ action: 'list', items: [LIST] });
    expect(text).toContain('Restore Failed');
    expect(text).toContain('Next:');
  });

  it('prints a private plan placeholder and a full plan', () => {
    const privateItem = render({
      action: 'get',
      item: { ...DETAIL, custom_sku: null, plan: null }
    });
    expect(privateItem).toContain('Custom: -');

    const custom = render({
      action: 'get',
      item: {
        ...DETAIL,
        custom_sku: { memory_gb: 16, vcpu: 4 },
        plan: null
      }
    });
    expect(custom).toContain('4 vCPU / 16 GB');

    const noPrice = render({
      action: 'get',
      item: {
        ...DETAIL,
        plan: {
          ...DETAIL.plan!,
          currency: null,
          name: null,
          unit_price: null
        }
      }
    });
    expect(noPrice).toContain('Plan:');
    expect(noPrice).toContain('Type: E2E Cluster');
    expect(
      render({
        action: 'get',
        item: { ...DETAIL, cluster_type: 'private' }
      })
    ).toContain('Type: Private Cluster');
  });

  it('prints create states', () => {
    expect(render({ action: 'create', items: [], waited: false })).toContain(
      'Creation cancelled'
    );
    expect(
      render({ action: 'create', items: [DETAIL], waited: false })
    ).toContain('is deploying');
    expect(
      render({ action: 'create', items: [DETAIL], waited: true })
    ).toContain('Vector database 7001');
  });

  it('prints resize and scale states', () => {
    expect(
      render({
        action: 'scale',
        cancelled: true,
        changed: false,
        item: DETAIL,
        node_count: 3,
        vector_db_id: 7001,
        waited: false
      })
    ).toContain('Cancelled');

    expect(
      render({
        action: 'scale',
        cancelled: false,
        changed: true,
        item: DETAIL,
        node_count: 5,
        vector_db_id: 7001,
        waited: false
      })
    ).toContain('now has 5 nodes');

    expect(
      render({
        action: 'scale',
        cancelled: false,
        changed: false,
        item: DETAIL,
        node_count: 3,
        vector_db_id: 7001,
        waited: false
      })
    ).toContain('already has 3 nodes');

    expect(
      render({
        action: 'resize',
        changed: true,
        disk_size_gb: 100,
        item: DETAIL,
        vector_db_id: 7001,
        waited: false
      })
    ).toContain('now 100 GB');

    expect(
      render({
        action: 'resize',
        changed: false,
        disk_size_gb: 30,
        item: DETAIL,
        vector_db_id: 7001,
        waited: false
      })
    ).toContain('already has a 30 GB');
  });

  it('prints state, delete and snapshot states', () => {
    expect(
      render({
        action: 'start',
        changed: true,
        item: DETAIL,
        vector_db_id: 7001,
        waited: false
      })
    ).toContain('started');

    expect(
      render({
        action: 'stop',
        changed: false,
        item: DETAIL,
        vector_db_id: 7001,
        waited: false
      })
    ).toContain('nothing changed');

    expect(
      render({
        action: 'delete',
        cancelled: true,
        vector_db_id: 7,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        vector_db_id: 7,
        waited: false
      })
    ).toContain('All charges');

    expect(
      render({ action: 'snapshot-list', items: [], vector_db_id: 7 })
    ).toContain('No snapshots');
    expect(
      render({ action: 'snapshot-list', items: [SNAPSHOT], vector_db_id: 7 })
    ).toContain('Snapshot-9001');
    expect(
      render({
        action: 'snapshot-create',
        items: [SNAPSHOT],
        vector_db_id: 7,
        waited: false
      })
    ).toContain('scheduled');
    expect(
      render({
        action: 'snapshot-restore',
        cancelled: true,
        changed: false,
        item: DETAIL,
        snapshot_id: 9001,
        vector_db_id: 7,
        waited: false
      })
    ).toContain('Restore cancelled');
    expect(
      render({
        action: 'snapshot-restore',
        cancelled: false,
        changed: true,
        item: DETAIL,
        snapshot_id: 9001,
        vector_db_id: 7,
        waited: false
      })
    ).toContain('Restored snapshot');
    expect(
      render({
        action: 'snapshot-delete',
        cancelled: true,
        snapshot_id: 9001,
        vector_db_id: 7,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'snapshot-delete',
        cancelled: false,
        snapshot_id: 9001,
        vector_db_id: 7,
        waited: false
      })
    ).toContain('Deleted snapshot');
  });

  it('prints metric list and metric get for every unit', () => {
    expect(
      render({
        action: 'metric-list',
        items: [
          { name: 'cluster_peers', unit: 'count', value: 3 },
          { name: 'collections', unit: 'count', value: null }
        ],
        vector_db_id: 7
      })
    ).toContain('-');

    const points = [{ label: '09:00', time: null, value: 2 }];
    const units = [
      ['percent', '2 %'],
      ['bytes', '2 GB'],
      ['seconds', '2 s'],
      ['count', '2']
    ] as const;
    for (const [unit, expected] of units) {
      const value = unit === 'bytes' ? 2147483648 : 2;
      const text = render({
        action: 'metric-get',
        interval: '5m',
        items: [
          {
            node: 'node-1',
            points: [{ ...points[0]!, value }]
          }
        ],
        metric: 'cpu_utilization',
        unit,
        vector_db_id: 7
      });
      expect(text).toContain(expected);
    }

    const empty = render({
      action: 'metric-get',
      interval: '5m',
      items: [{ node: null, points: [] }],
      metric: 'cpu_utilization',
      unit: 'percent',
      vector_db_id: 7
    });
    expect(empty).toContain('-');
  });

  it('prints the credential block', () => {
    const text = render({
      action: 'credential-get',
      item: {
        api_key: 'key',
        dashboard_url: 'https://d',
        endpoint_url: null,
        read_only_api_key: 'ro'
      },
      vector_db_id: 7
    });
    expect(text).toContain('API key: key');
    expect(text).toContain('QdrantClient');
  });
});

describe('tir vector-db normalizers', () => {
  it('keeps only the list fields', () => {
    expect(
      toListVectorDbItem({
        created_at: null,
        dashboard_url: null,
        disk_size: '30',
        id: 1,
        name: 'x',
        status: null,
        vectordb_type: null
      })
    ).toEqual({
      created_at: null,
      dashboard_url: '',
      disk_size_gb: 30,
      id: 1,
      name: 'x',
      status: '',
      type: 'Qdrant',
      updated_at: null
    });
  });

  it('omits a plan when there are no details and parses numbers', () => {
    const item = toDetailVectorDbItem({
      created_at: null,
      dashboard_url: null,
      disk_size: '30',
      id: 1,
      name: 'x',
      replicas: '3',
      status: 'Running',
      vectordb_type: 'Qdrant'
    });
    expect(item.plan).toBeNull();
    expect(item.node_count).toBe(3);
    expect(item.endpoint_url).toBeNull();
  });

  it('maps a private custom sku and a price-only plan', () => {
    const custom = toDetailVectorDbItem({
      custom_sku: { cpu: 2, memory: 4 },
      id: 1,
      name: 'x',
      private_cloud_id: 9,
      sku_details: { plan: null, specs: null }
    });
    expect(custom.cluster_type).toBe('private');
    expect(custom.custom_sku).toEqual({ memory_gb: 4, vcpu: 2 });

    const priceOnly = toDetailVectorDbItem({
      id: 1,
      name: 'x',
      sku_details: {
        plan: {
          currency: 'USD',
          sku_item_price_id: 5,
          sku_type: 'hourly',
          unit_price: 1.5
        },
        specs: null
      }
    });
    expect(priceOnly.plan).toMatchObject({
      currency: 'USD',
      plan_id: 5,
      unit_price: 1.5
    });
  });

  it('normalizes a snapshot row', () => {
    expect(
      toSnapshotItem({ id: 2, restoring_status: true, status: 'Created' })
    ).toEqual({
      id: 2,
      name: 'Snapshot-2',
      restoring: true,
      snapshot_time: null,
      status: 'created'
    });
  });

  it('defaults missing credential fields', () => {
    expect(toCredentialItem({ id: 1, name: 'x' })).toEqual({
      api_key: '',
      dashboard_url: '',
      endpoint_url: null,
      read_only_api_key: ''
    });
  });
});
