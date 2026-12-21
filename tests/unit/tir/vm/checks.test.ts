import { AppError } from '../../../../src/core/errors.js';
import type { TirImageApiItem } from '../../../../src/tir/image/index.js';
import type { TirNotebookApiItem } from '../../../../src/tir/notebook/index.js';
import type { TirPlanItem } from '../../../../src/tir/plan/index.js';
import {
  assertCountNameFits,
  assertHourly,
  assertHourlyForPower,
  assertResizeDisk,
  chargeQuestion,
  committedPlanRequest,
  committedPriceId,
  describeTirStatus,
  explainWriteError,
  findCommittedPrice,
  findHourlyPlan,
  findPlanOfPrice,
  findVmImageVersion,
  freeDiskFor,
  imageVersionOf,
  normalizeBilling,
  normalizeVmCount,
  normalizeVmDisk,
  normalizeVmName,
  statusIs
} from '../../../../src/tir/vm/checks.js';

function plan(overrides: Partial<TirPlanItem> = {}): TirPlanItem {
  return {
    available: true,
    available_nodes: 2,
    committed: [
      { days: 30, plan_id: 2699, price: 3000 },
      { days: null, plan_id: 2700, price: null }
    ],
    currency: 'INR',
    gpu: null,
    hourly: { plan_id: 1565, price: 6 },
    memory: '8GB',
    name: 'C3.8GB',
    series: 'CPU',
    sku_id: 120,
    variant: null,
    vcpu: 4,
    ...overrides
  };
}

function raw(overrides: Partial<TirNotebookApiItem> = {}): TirNotebookApiItem {
  return {
    id: 4102,
    name: 'web-1',
    status: 'ready',
    ...overrides
  };
}

function error(text: string): AppError {
  return new AppError('Bad Request', {
    apiErrors: text,
    code: 'API_REQUEST_FAILED',
    httpStatus: 400
  });
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error: unknown) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('vm name, count and disk checks', () => {
  it('accepts a good name and refuses a bad one', () => {
    expect(normalizeVmName('web-1')).toBe('web-1');
    expect(thrown(() => normalizeVmName('1web'))).toMatchObject({
      code: 'USAGE'
    });
    expect(thrown(() => normalizeVmName('a'.repeat(51)))).toMatchObject({
      code: 'USAGE'
    });
  });

  it('checks a batch name suffix and the count', () => {
    expect(() => {
      assertCountNameFits('web', 2);
    }).not.toThrow();
    expect(
      thrown(() => {
        assertCountNameFits('a'.repeat(49), 10);
      })
    ).toMatchObject({ code: 'USAGE' });
    expect(normalizeVmCount(undefined)).toBe(1);
    expect(normalizeVmCount('3')).toBe(3);
    expect(thrown(() => normalizeVmCount('0'))).toMatchObject({
      code: 'USAGE'
    });
    expect(thrown(() => normalizeVmCount('2.5'))).toMatchObject({
      code: 'USAGE'
    });
    expect(thrown(() => normalizeVmCount('11'))).toMatchObject({
      code: 'USAGE'
    });
  });

  it('checks disk sizes for create and resize', () => {
    expect(normalizeVmDisk(' 200 ')).toBe(200);
    expect(thrown(() => normalizeVmDisk('abc'))).toMatchObject({
      code: 'USAGE'
    });
    expect(thrown(() => normalizeVmDisk('10'))).toMatchObject({
      code: 'USAGE'
    });
    expect(thrown(() => normalizeVmDisk('5000'))).toMatchObject({
      code: 'USAGE'
    });
    expect(() => {
      assertResizeDisk(30, 100);
    }).not.toThrow();
    expect(
      thrown(() => {
        assertResizeDisk(100, 30);
      })
    ).toMatchObject({
      code: 'USAGE'
    });
    expect(
      thrown(() => {
        assertResizeDisk(100, 5000);
      })
    ).toMatchObject({
      code: 'USAGE'
    });
  });
});

describe('vm plan and billing checks', () => {
  it('finds an hourly plan, with and without an image hint', () => {
    expect(findHourlyPlan([plan()], 1565, undefined).name).toBe('C3.8GB');
    expect(findHourlyPlan([plan()], 1565, 98).name).toBe('C3.8GB');
    expect(
      thrown(() => findHourlyPlan([plan()], 2699, undefined))
    ).toMatchObject({ code: 'USAGE' });
    expect(thrown(() => findHourlyPlan([plan()], 2699, 98))).toMatchObject({
      code: 'USAGE'
    });
  });

  it('finds a plan by its hourly or committed price', () => {
    expect(findPlanOfPrice([plan()], 1565)?.name).toBe('C3.8GB');
    expect(findPlanOfPrice([plan()], 2699)?.name).toBe('C3.8GB');
    expect(findPlanOfPrice([plan()], 999)).toBeUndefined();
  });

  it('finds a committed price and builds its request', () => {
    const choice = findCommittedPrice(plan(), 2699, 'auto-renew');
    expect(choice).toMatchObject({
      committedPlanId: 2699,
      days: 30,
      hourlyPlanId: 1565,
      postCommitBehavior: 'auto-renew',
      price: 3000
    });
    expect(
      thrown(() => findCommittedPrice(plan(), 999, 'auto-renew'))
    ).toMatchObject({ code: 'USAGE' });

    expect(committedPlanRequest(choice)).toMatchObject({
      committed_instance_policy: 'auto_renew',
      next_sku_item_price_id: 2699,
      sku_item_price_id: 2699
    });
    expect(
      committedPlanRequest({ ...choice, postCommitBehavior: 'hourly' })
    ).toMatchObject({
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 1565
    });
    expect(
      committedPlanRequest({ ...choice, postCommitBehavior: 'delete' })
    ).toEqual({
      committed_instance_policy: 'auto_terminate',
      sku_item_price_id: 2699
    });
  });

  it('normalizes billing and refuses mismatched flags', () => {
    expect(normalizeBilling({})).toBeUndefined();
    expect(
      normalizeBilling({ billingType: 'committed', committedPlanId: '2699' })
    ).toEqual({ committedPlanId: 2699, postCommitBehavior: 'auto-renew' });
    expect(
      normalizeBilling({
        billingType: 'committed',
        committedPlanId: '2699',
        postCommitBehavior: 'delete'
      })
    ).toEqual({ committedPlanId: 2699, postCommitBehavior: 'delete' });
    expect(
      thrown(() => normalizeBilling({ committedPlanId: '2699' }))
    ).toMatchObject({ code: 'USAGE' });
    expect(
      thrown(() => normalizeBilling({ postCommitBehavior: 'delete' }))
    ).toMatchObject({ code: 'USAGE' });
    expect(
      thrown(() => normalizeBilling({ billingType: 'committed' }))
    ).toMatchObject({ code: 'USAGE' });
  });

  it('asks a charge question with and without a fixed price', () => {
    const priced = findCommittedPrice(plan(), 2699, 'auto-renew');
    expect(chargeQuestion(plan(), priced)).toContain('3000 INR for 30 days');
    expect(chargeQuestion(plan(), priced, 3)).toContain('for 3 VMs');

    const unpriced = findCommittedPrice(plan(), 2700, 'auto-renew');
    expect(chargeQuestion(plan(), unpriced)).toContain(
      'This charges committed plan 2700'
    );
    expect(chargeQuestion(plan(), unpriced, 2)).toContain('for 2 VMs');
  });

  it('handles a plan with no hourly id and no currency', () => {
    const choice = findCommittedPrice(
      plan({ hourly: null, currency: null }),
      2699,
      'auto-renew'
    );
    expect(choice.hourlyPlanId).toBeNull();
    expect(chargeQuestion(plan({ currency: null }), choice)).toContain(
      '3000 for 30 days'
    );
  });

  it('picks the free disk from the plan shape', () => {
    expect(freeDiskFor(plan())).toBe(30);
    expect(
      freeDiskFor(
        plan({ gpu: { count: 1, memory: '80GB', type: 'H100' }, series: 'GPU' })
      )
    ).toBe(200);
    expect(
      freeDiskFor(
        plan({ gpu: { count: 1, memory: '80GB', type: 'H100' }, series: 'MIG' })
      )
    ).toBe(30);
  });

  it('reads committed pricing and guards hourly-only actions', () => {
    expect(committedPriceId(raw())).toBeUndefined();
    const committed = raw({
      sku_details: { plan: { sku_item_price_id: 2699, sku_type: 'committed' } }
    });
    expect(committedPriceId(committed)).toBe(2699);
    expect(
      thrown(() => {
        assertHourly(committed, 4102);
      })
    ).toMatchObject({
      code: 'TIR_VM_COMMITTED'
    });
    expect(
      thrown(() => {
        assertHourlyForPower(committed, 4102);
      })
    ).toMatchObject({
      code: 'TIR_VM_COMMITTED'
    });
    expect(() => {
      assertHourly(raw(), 4102);
    }).not.toThrow();
    expect(() => {
      assertHourlyForPower(raw(), 4102);
    }).not.toThrow();
  });
});

describe('vm status and image checks', () => {
  it('reads the image version only for a pre-built image', () => {
    expect(
      imageVersionOf(
        raw({
          image_details: { version_id: 98 },
          image_type: 'pre-built'
        })
      )
    ).toBe(98);
    expect(
      imageVersionOf(raw({ image_details: {}, image_type: 'pre-built' }))
    ).toBeUndefined();
    expect(
      imageVersionOf(
        raw({ image_details: { version_id: 98 }, image_type: 'custom' })
      )
    ).toBeUndefined();
  });

  it('describes each status', () => {
    expect(describeTirStatus('not_found')).toBe('is missing');
    expect(describeTirStatus('error')).toBe('has failed');
    expect(describeTirStatus('failed')).toBe('has failed');
    expect(describeTirStatus('terminating')).toBe('is stopping');
    expect(describeTirStatus('ready')).toBe('is ready');
    expect(describeTirStatus('saving_image')).toBe('is saving image');
  });

  it('compares a raw status after normalization', () => {
    expect(statusIs(raw({ status: 'Active' }), 'active')).toBe(true);
    expect(statusIs(raw({ status: 'stopped' }), 'active')).toBe(false);
  });

  it('finds a VM image version and skips internal ones', async () => {
    const images: TirImageApiItem[] = [
      {
        image_id: 9,
        name: 'Ubuntu',
        versions: [{ image_version_id: 98, version: '22.04' }]
      },
      { image_id: 8, name: 'No versions' },
      {
        image_id: 10,
        is_internal: true,
        name: 'Internal',
        versions: [{ image_version_id: 99, version: '1' }]
      },
      {
        image_id: 11,
        name: 'Mixed',
        versions: [
          { image_version_id: 100, is_internal: true, version: '2' },
          { image_version_id: 101, version: '3' }
        ]
      }
    ];
    const client = { listImages: vi.fn(() => Promise.resolve(images)) };

    expect((await findVmImageVersion(client, 98)).image_version_id).toBe(98);
    expect((await findVmImageVersion(client, 101)).image_version_id).toBe(101);
    await expect(findVmImageVersion(client, 99)).rejects.toMatchObject({
      code: 'TIR_IMAGE_VERSION_NOT_FOUND'
    });
    await expect(findVmImageVersion(client, 100)).rejects.toMatchObject({
      code: 'TIR_IMAGE_VERSION_NOT_FOUND'
    });
  });
});

describe('vm write error wording', () => {
  it('maps each known backend failure', () => {
    expect(
      explainWriteError(error('inventory temporarily unavailable'), 4102)
    ).toMatchObject({ code: 'TIR_NO_CAPACITY' });
    expect(
      explainWriteError(error('insufficient credits'), 4102)
    ).toMatchObject({ code: 'TIR_INSUFFICIENT_CREDIT' });
    expect(
      explainWriteError(error("could not set up the project's vpc"), 4102)
    ).toMatchObject({
      code: 'TIR_VM_PRIVATE_NETWORK',
      message: expect.stringContaining('Nothing was launched') as string
    });
    expect(
      explainWriteError(
        error('another start, stop or restart is still in progress'),
        undefined
      )
    ).toMatchObject({ code: 'TIR_VM_ACTION_IN_PROGRESS' });
    expect(
      explainWriteError(error("couldn't be confirmed right now"), 4102)
    ).toMatchObject({ code: 'TIR_VM_ACTION_IN_PROGRESS' });
  });

  it('passes through errors it does not own', () => {
    const generic = new Error('boom');
    expect(explainWriteError(generic, 4102)).toBe(generic);

    const server = new AppError('Server Error', {
      code: 'API_REQUEST_FAILED',
      httpStatus: 500
    });
    expect(explainWriteError(server, 4102)).toBe(server);

    const unknown400 = error('something else');
    expect(explainWriteError(unknown400, 4102)).toBe(unknown400);
  });
});
