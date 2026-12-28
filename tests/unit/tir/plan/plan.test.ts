import {
  flattenPlanGroups,
  renderTirPlanTable,
  toTirPlanItem,
  type TirPlanApiItem
} from '../../../../src/tir/plan/index.js';

const BASE: TirPlanApiItem = {
  name: 'LB.L7.Small',
  plans: [],
  series: 'LB'
};

describe('toTirPlanItem lb_capacity', () => {
  it('maps the L7 subset (requests and connections)', () => {
    const item = toTirPlanItem({
      ...BASE,
      lb_capacity: { connections: 100, requests: 1000 }
    });

    expect(item.lb_capacity).toEqual({ connections: 100, requests: 1000 });
  });

  it('maps the L4 subset (bandwidth only)', () => {
    const item = toTirPlanItem({
      ...BASE,
      lb_capacity: { bandwidth_mbps: 50 }
    });

    expect(item.lb_capacity).toEqual({ bandwidth_mbps: 50 });
  });

  it('omits lb_capacity when it is absent, never null', () => {
    const item = toTirPlanItem(BASE);
    expect('lb_capacity' in item).toBe(false);
  });

  it('omits lb_capacity when the API sends null', () => {
    const item = toTirPlanItem({ ...BASE, lb_capacity: null });
    expect('lb_capacity' in item).toBe(false);
  });

  it('copies only the three known keys', () => {
    const plan = {
      ...BASE,
      lb_capacity: { node_count: 3, requests: 1000 }
    } as unknown as TirPlanApiItem;

    expect(toTirPlanItem(plan).lb_capacity).toEqual({ requests: 1000 });
  });

  it('omits lb_capacity when the object is empty', () => {
    const plan = { ...BASE, lb_capacity: {} } as unknown as TirPlanApiItem;

    expect('lb_capacity' in toTirPlanItem(plan)).toBe(false);
  });

  it('omits lb_capacity when only unknown keys are present', () => {
    const plan = {
      ...BASE,
      lb_capacity: { node_count: 3 }
    } as unknown as TirPlanApiItem;

    expect('lb_capacity' in toTirPlanItem(plan)).toBe(false);
  });

  it('omits a capacity value of the wrong type', () => {
    const plan = {
      ...BASE,
      lb_capacity: { connections: '100', requests: 1000 }
    } as unknown as TirPlanApiItem;

    expect(toTirPlanItem(plan).lb_capacity).toEqual({ requests: 1000 });
  });

  it('keeps every shipped row key beside lb_capacity', () => {
    expect(toTirPlanItem({ ...BASE, lb_capacity: { requests: 1000 } })).toEqual(
      {
        available: false,
        available_nodes: null,
        committed: [],
        currency: null,
        gpu: null,
        hourly: null,
        lb_capacity: { requests: 1000 },
        memory: null,
        name: 'LB.L7.Small',
        series: 'LB',
        sku_id: null,
        variant: null,
        vcpu: null
      }
    );
  });
});

describe('renderTirPlanTable series', () => {
  it('shows a plan of another family under its family, leaving JSON as sent', () => {
    const items = flattenPlanGroups({
      GPU: [{ name: '1xH100', series: 'GPU', variant: 'e2e' }],
      PARTNER: [{ name: '8xH100-Commit', series: 'GPU', variant: 'partner' }]
    });

    expect(items.map((item) => item.series)).toEqual(['GPU', 'GPU']);
    const table = renderTirPlanTable(items);
    expect(table).toMatch(/8xH100-Commit\s*│\s*PARTNER\s/u);
    expect(table).toMatch(/1xH100\s*│\s*GPU\s/u);
  });
});

describe('renderTirPlanTable GPU column', () => {
  it('tells a 40GB card from an 80GB one and names the committed terms', () => {
    const items = flattenPlanGroups({
      GPU: [
        {
          gpu: '1',
          gpu_card_type: 'A100',
          gpu_memory: '40GB',
          name: 'A100-40',
          series: 'GPU'
        },
        {
          gpu: '1',
          gpu_card_type: 'A100',
          gpu_memory: '80GB',
          name: 'A100-80',
          series: 'GPU'
        },
        { gpu: '2', gpu_card_type: 'L4', name: 'L4-2', series: 'GPU' }
      ]
    });

    const table = renderTirPlanTable(items);
    expect(table).toContain('1x A100 40GB');
    expect(table).toContain('1x A100 80GB');
    expect(table).toMatch(/2x L4\s*│/u);
    expect(table).toContain('Committed Terms');
  });
});
