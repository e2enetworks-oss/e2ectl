import { AppError } from '../../../../src/core/errors.js';
import type {
  CommittedChoice,
  ImageSource
} from '../../../../src/tir/container/checks.js';
import {
  assertNotSavingImage,
  chargeQuestion,
  committedPlanRequest,
  describeTirStatus,
  explainSavedImageDelete,
  explainWriteError,
  findCommittedPrice,
  findHourlyPlan,
  findPlanOfPrice,
  freeDiskFor,
  normalizeAddOns,
  normalizeBilling,
  normalizeDiskSize,
  normalizeImageSource,
  normalizeContainerName,
  readDiskLimit,
  requireImageSource,
  resolveImage
} from '../../../../src/tir/container/checks.js';
import type { TirImageClient } from '../../../../src/tir/image/client.js';
import type { TirRegistryClient } from '../../../../src/tir/registry/client.js';
import {
  freeDiskForItem,
  type TirNotebookClient
} from '../../../../src/tir/notebook/index.js';
import type { TirPlanItem } from '../../../../src/tir/plan/index.js';

function plan(overrides: Partial<TirPlanItem> = {}): TirPlanItem {
  return {
    available: true,
    available_nodes: 1,
    committed: [],
    currency: 'INR',
    gpu: null,
    hourly: { plan_id: 10, price: 5 },
    memory: '8GB',
    name: 'C3.8GB',
    series: 'CPU',
    sku_id: 1,
    variant: 'e2e',
    vcpu: 2,
    ...overrides
  };
}

describe('container name and disk checks', () => {
  it('accepts a good name and refuses bad ones', () => {
    expect(normalizeContainerName('train-1')).toBe('train-1');
    expect(() => normalizeContainerName('1bad')).toThrow(
      /Container names start/
    );
    expect(() => normalizeContainerName('x'.repeat(60))).toThrow(
      /Container names start/
    );
  });

  it('normalises a disk size and refuses text or out-of-range values', () => {
    expect(normalizeDiskSize('200')).toBe(200);
    expect(() => normalizeDiskSize('abc')).toThrow(/--disk must/);
    expect(() => normalizeDiskSize('1')).toThrow(/--disk must/);
    expect(() => normalizeDiskSize('99999')).toThrow(/--disk must/);
  });

  it('normalises add-ons, including none alone and duplicates', () => {
    expect(normalizeAddOns(['tensorboard', 'gradio', 'gradio'], false)).toEqual(
      ['gradio', 'tensorboard']
    );
    expect(normalizeAddOns(['none'], true)).toEqual([]);
    expect(() => normalizeAddOns(['none', 'gradio'], true)).toThrow(
      /do not give others/
    );
    expect(() => normalizeAddOns(['nope'], false)).toThrow(/is not one of/);
  });
});

describe('image source checks', () => {
  it('refuses more than one source and a lone registry flag', () => {
    expect(() =>
      normalizeImageSource({ imageVersionId: '1', publicImage: 'x:1' })
    ).toThrow(/Pick one image source/);
    expect(() => normalizeImageSource({ registryId: '3' })).toThrow(
      /go together/
    );
  });

  it('refuses jupyterlab without a registry image', () => {
    expect(() => normalizeImageSource({ jupyterlab: true })).toThrow(
      /--jupyterlab is for --registry-image/
    );
  });

  it('resolves each source kind and requires one', () => {
    expect(normalizeImageSource({ imageVersionId: '7' })).toEqual({
      type: 'pre-built',
      versionId: 7
    });
    expect(normalizeImageSource({})).toBeUndefined();
    expect(() => requireImageSource(undefined)).toThrow(
      /Give the image to start from/
    );
  });
});

function imageClient(
  images: Awaited<ReturnType<TirImageClient['listImages']>>
): TirImageClient {
  return {
    listImages: vi.fn(() => Promise.resolve(images))
  };
}

function registryClient(apps: unknown): TirRegistryClient {
  return {
    listImageApps: vi.fn(() => Promise.resolve(apps))
  } as unknown as TirRegistryClient;
}

describe('resolveImage', () => {
  it('reads the SSH requirement of a pre-built version', async () => {
    const images = [
      {
        is_internal: false,
        name: 'vm',
        versions: [
          { app: { is_ssh_required: true }, image_version_id: 7 },
          { app: null, image_version_id: 8 }
        ]
      },
      { is_internal: false, name: 'base' }
    ];
    const clients = {
      image: imageClient(images as never),
      registry: registryClient([])
    };

    await expect(
      resolveImage({ type: 'pre-built', versionId: 7 }, clients)
    ).resolves.toMatchObject({ sshRequired: true });
    await expect(
      resolveImage({ type: 'pre-built', versionId: 8 }, clients)
    ).resolves.toMatchObject({ sshRequired: false });
    await expect(
      resolveImage({ type: 'pre-built', versionId: 99 }, clients)
    ).rejects.toMatchObject({ code: 'TIR_IMAGE_VERSION_NOT_FOUND' });
  });

  it('reads whether the public base image needs SSH, and tolerates its absence', async () => {
    const source: ImageSource = { type: 'public', url: 'ubuntu:22.04' };
    const withApp = {
      image: imageClient([]),
      registry: registryClient([
        { is_ssh_required: true, name: 'base_os' },
        { name: 'other' }
      ])
    };
    await expect(resolveImage(source, withApp)).resolves.toMatchObject({
      sshRequired: true
    });

    const withoutApp = {
      image: imageClient([]),
      registry: registryClient([{ name: 'other' }])
    };
    await expect(resolveImage(source, withoutApp)).resolves.toMatchObject({
      sshRequired: undefined
    });
  });
});

describe('plan and billing checks', () => {
  it('finds an hourly plan and explains a miss with and without an image', () => {
    expect(findHourlyPlan([plan()], 10, undefined).name).toBe('C3.8GB');
    expect(() => findHourlyPlan([plan()], 11, undefined)).toThrow(
      /is not an hourly plan/
    );
    expect(() => findHourlyPlan([plan()], 11, 7)).toThrow(
      /is not offered for image version 7/
    );
  });

  it('finds a plan by either price id', () => {
    const committed = plan({
      committed: [{ days: 30, plan_id: 20, price: 100 }]
    });
    expect(findPlanOfPrice([committed], 10)).toBe(committed);
    expect(findPlanOfPrice([committed], 20)).toBe(committed);
    expect(findPlanOfPrice([committed], 99)).toBeUndefined();
  });

  it('reads a committed price, including a plan with no hourly price', () => {
    const withPrice = plan({
      committed: [{ days: 30, plan_id: 20, price: 100 }]
    });
    expect(findCommittedPrice(withPrice, 20, 'auto-renew')).toEqual({
      committedPlanId: 20,
      days: 30,
      hourlyPlanId: 10,
      postCommitBehavior: 'auto-renew',
      price: 100
    });

    const noHourly = plan({
      committed: [{ days: null, plan_id: 20, price: null }],
      hourly: null
    });
    expect(findCommittedPrice(noHourly, 20, 'delete').hourlyPlanId).toBeNull();
    expect(() => findCommittedPrice(plan(), 99, 'delete')).toThrow(
      /is not one of the committed options/
    );
  });

  it('normalises the billing trio', () => {
    expect(normalizeBilling({})).toBeUndefined();
    expect(
      normalizeBilling({ billingType: 'committed', committedPlanId: '20' })
    ).toEqual({ committedPlanId: 20, postCommitBehavior: 'auto-renew' });
    expect(() => normalizeBilling({ committedPlanId: '20' })).toThrow(
      /needs --billing-type committed/
    );
    expect(() => normalizeBilling({ postCommitBehavior: 'delete' })).toThrow(
      /is for committed billing only/
    );
    expect(() => normalizeBilling({ billingType: 'committed' })).toThrow(
      /needs --committed-plan-id/
    );
  });

  it('builds the committed plan request for each end-of-term behaviour', () => {
    const choice: CommittedChoice = {
      committedPlanId: 20,
      days: 30,
      hourlyPlanId: 10,
      postCommitBehavior: 'auto-renew',
      price: 100
    };
    expect(committedPlanRequest(choice)).toMatchObject({
      next_sku_item_price_id: 20
    });
    expect(
      committedPlanRequest({ ...choice, postCommitBehavior: 'hourly' })
    ).toMatchObject({ next_sku_item_price_id: 10 });
    expect(
      committedPlanRequest({ ...choice, postCommitBehavior: 'delete' })
    ).not.toHaveProperty('next_sku_item_price_id');
  });

  it('asks about a committed charge with and without a price', () => {
    const base: CommittedChoice = {
      committedPlanId: 20,
      days: 30,
      hourlyPlanId: 10,
      postCommitBehavior: 'auto-renew',
      price: 100
    };
    expect(chargeQuestion(plan(), base)).toContain('This charges 100 INR');
    expect(
      chargeQuestion(plan(), { ...base, days: null, price: null })
    ).toContain('committed plan 20 of C3.8GB');
  });

  it('works out the free disk for GPU, MIG and CPU plans', () => {
    expect(freeDiskFor(plan())).toBe(30);
    expect(
      freeDiskFor(plan({ gpu: { count: 1, memory: '80GB', type: 'H100' } }))
    ).toBe(200);
    expect(
      freeDiskFor(
        plan({ gpu: { count: 1, memory: '80GB', type: 'MIG' }, series: 'MIG' })
      )
    ).toBe(30);
  });
});

describe('status and write errors', () => {
  it('describes every status', () => {
    expect(describeTirStatus('not_found')).toBe('is missing');
    expect(describeTirStatus('error')).toBe('has failed');
    expect(describeTirStatus('failed')).toBe('has failed');
    expect(describeTirStatus('building')).toBe('is still being saved');
    expect(describeTirStatus('pushing')).toBe('is still being saved');
    expect(describeTirStatus('terminating')).toBe('is stopping');
    expect(describeTirStatus('saving_image')).toBe('is saving image');
  });

  it('refuses a container that is saving an image', () => {
    expect(() => {
      assertNotSavingImage({ status: 'Saving Image' } as never, 5);
    }).toThrow(/saving an image/);
    expect(() => {
      assertNotSavingImage({ status: 'Running' } as never, 5);
    }).not.toThrow();
  });

  it('reads the disk limit and falls back for a forbidden role', async () => {
    const ok = {
      getDiskSizeLimit: vi.fn(() => Promise.resolve(400))
    } as unknown as TirNotebookClient;
    await expect(readDiskLimit(ok)).resolves.toBe(400);

    const none = {
      getDiskSizeLimit: vi.fn(() => Promise.resolve(null))
    } as unknown as TirNotebookClient;
    await expect(readDiskLimit(none)).resolves.toBe(15_000);

    const forbidden = {
      getDiskSizeLimit: vi.fn(() =>
        Promise.reject(new AppError('no', { code: 'X', httpStatus: 403 }))
      )
    } as unknown as TirNotebookClient;
    await expect(readDiskLimit(forbidden)).resolves.toBe(15_000);

    const broken = {
      getDiskSizeLimit: vi.fn(() =>
        Promise.reject(new AppError('no', { code: 'X', httpStatus: 500 }))
      )
    } as unknown as TirNotebookClient;
    await expect(readDiskLimit(broken)).rejects.toMatchObject({
      httpStatus: 500
    });
  });

  it('returns errors it cannot improve unchanged', () => {
    const plain = new Error('plain');
    expect(explainWriteError(plain, 1)).toBe(plain);
    const wrongStatus = new AppError('x', { code: 'X', httpStatus: 500 });
    expect(explainWriteError(wrongStatus, 1)).toBe(wrongStatus);
    const unknown = new AppError('x', {
      apiErrors: 'something else',
      code: 'X',
      httpStatus: 400
    });
    expect(explainWriteError(unknown, 1)).toBe(unknown);
  });

  it('turns domain refusals into better next steps', () => {
    const noCapacity = new AppError('inventory temporarily unavailable', {
      code: 'X',
      httpStatus: 400
    });
    expect(explainWriteError(noCapacity, 1)).toMatchObject({
      code: 'TIR_NO_CAPACITY'
    });

    const noCredit = new AppError('insufficient credits', {
      code: 'X',
      httpStatus: 412
    });
    expect(explainWriteError(noCredit, undefined)).toMatchObject({
      code: 'TIR_INSUFFICIENT_CREDIT'
    });

    const spot = new AppError('terminated spot instance', {
      code: 'X',
      httpStatus: 400
    });
    expect(explainWriteError(spot, undefined)).toMatchObject({
      code: 'TIR_CONTAINER_SPOT_PREEMPTED',
      suggestion: expect.stringContaining('<containerId>')
    });
  });
});

describe('free disk of a read container', () => {
  it('derives the workspace from the plan specs when the reply has none', () => {
    const item = (specs: Record<string, unknown> | undefined) =>
      ({ sku_details: { specs } }) as never;
    expect(freeDiskForItem({ free_disk_size_in_gb: 75 } as never)).toBe(75);
    expect(freeDiskForItem(item(undefined))).toBeUndefined();
    expect(freeDiskForItem(item({ series: 'CPU' }))).toBe(30);
    expect(freeDiskForItem(item({ gpu: 1, series: 'GPU' }))).toBe(200);
    expect(freeDiskForItem(item({ gpu: 1, series: 'MIG' }))).toBe(30);
  });
});

describe('explainSavedImageDelete', () => {
  const inUse = (text: string, httpStatus = 400) =>
    new AppError(`TIR API request failed: ${text}`, {
      apiErrors: text,
      code: 'API_REQUEST_FAILED',
      httpStatus
    });

  it('names the resources that still use the image', () => {
    expect(
      explainSavedImageDelete(
        inUse('Image is currently in use by one or more resources (nb-1)'),
        7
      )
    ).toMatchObject({
      code: 'TIR_CONTAINER_SAVED_IMAGE_IN_USE',
      message: 'Saved image 7 is still in use by nb-1.'
    });
  });

  it('leaves other failures alone', () => {
    const plain = new Error('socket closed');
    const notFound = inUse('currently in use by one or more resources', 404);
    const other = inUse('Something else went wrong');
    expect(explainSavedImageDelete(plain, 7)).toBe(plain);
    expect(explainSavedImageDelete(notFound, 7)).toBe(notFound);
    expect(explainSavedImageDelete(other, 7)).toBe(other);
  });
});
