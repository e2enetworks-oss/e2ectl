import { ConfigStore } from '../../../../src/config/store.js';
import { AppError, EXIT_CODES } from '../../../../src/core/errors.js';
import {
  assertUsableReservedIp,
  type TirReservedIpClient
} from '../../../../src/tir/reserved-ip/index.js';
import { TirReservedIpService } from '../../../../src/tir/reserved-ip/service.js';
import type {
  TirReservedIpApiItem,
  TirReservedIpApiList
} from '../../../../src/tir/reserved-ip/types.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';

function row(
  overrides: Partial<TirReservedIpApiItem> & { id: number }
): TirReservedIpApiItem {
  return {
    created_at: '2026-12-01T10:00:00Z',
    ip_address: `203.0.113.${overrides.id}`,
    location: 'Delhi',
    service_id: null,
    service_name: '',
    service_type: '',
    status: 'Available',
    ...overrides
  };
}

function listOf(rows: TirReservedIpApiItem[]): TirReservedIpApiList {
  return {
    available_reserved_ip: 1,
    reserved_ip_limit: 5,
    reserved_ips: rows
  };
}

type FakeClient = {
  [Method in keyof TirReservedIpClient]: TirReservedIpClient[Method] &
    ReturnType<typeof vi.fn>;
};

function fakeClient(
  rows: TirReservedIpApiItem[],
  overrides: Partial<TirReservedIpClient> = {}
): FakeClient {
  return {
    createReservedIp: vi.fn(() => Promise.resolve(rows[0]!)),
    deleteReservedIp: vi.fn(() => Promise.resolve()),
    listReservedIps: vi.fn(() => Promise.resolve(listOf(rows))),
    reserveNotebookIp: vi.fn(() => Promise.resolve(rows[0]!)),
    reserveTrainingClusterIp: vi.fn(() => Promise.resolve(rows[0]!)),
    ...overrides
  } as unknown as FakeClient;
}

async function service(
  client: TirReservedIpClient,
  overrides: { confirm?: () => Promise<boolean> } = {}
): Promise<TirReservedIpService> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-reserved-ip-service-extra')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  return new TirReservedIpService({
    confirm: overrides.confirm ?? (() => Promise.resolve(true)),
    createTirNotebookClient: () =>
      ({
        getNotebook: vi.fn(() =>
          Promise.resolve({
            id: 5513,
            kind: 'container',
            name: 'train-1',
            status: 'ready'
          })
        )
      }) as never,
    createTirReservedIpClient: () => client,
    isInteractive: true,
    prompt: () => Promise.resolve(''),
    store
  });
}

function apiError(
  httpStatus: number | undefined,
  message: string,
  apiErrors: unknown = message
): AppError {
  return new AppError(message, {
    apiErrors,
    code: 'API_REQUEST_FAILED',
    ...(httpStatus === undefined ? {} : { httpStatus })
  });
}

describe('TirReservedIpService list mapping', () => {
  it('keeps an unknown holder type and a free row', async () => {
    const client = fakeClient([
      row({ id: 10 }),
      row({
        id: 11,
        service_id: 9,
        service_name: 'worker',
        service_type: 'mystery',
        status: 'Unavailable'
      })
    ]);

    const result = await (await service(client)).list({});

    expect(result.items[0]?.attached_to).toBeNull();
    expect(result.items[1]?.attached_to).toEqual({
      id: 9,
      name: 'worker',
      type: 'mystery'
    });
  });
});

describe('assertUsableReservedIp', () => {
  it('names the status of an unavailable IP that nothing holds', async () => {
    const client = fakeClient([row({ id: 12, status: 'Unavailable' })]);

    await expect(assertUsableReservedIp(client, 12)).rejects.toMatchObject({
      code: 'TIR_RESERVED_IP_IN_USE',
      message: 'Reserved IP 12 cannot be used (unavailable).'
    });
  });
});

describe('TirReservedIpService delete refusals', () => {
  it.each([
    [
      'tenant_cluster',
      'Detach it first: `e2ectl tir kubernetes reserved-ip detach 9 --reserved-ip-id 13`.'
    ],
    [
      'distributed_jobs_v2',
      'Detach it first: `e2ectl tir training-cluster reserved-ip detach 9 --reserved-ip-id 13`.'
    ],
    ['inferenceservice', 'Detach it from that resource in the console first.']
  ])('points an attached %s at the right command', async (type, suggestion) => {
    const client = fakeClient([
      row({
        id: 13,
        service_id: 9,
        service_name: 'holder',
        service_type: type,
        status: 'Unavailable'
      })
    ]);

    await expect(
      (await service(client)).delete('13', { force: true })
    ).rejects.toMatchObject({
      code: 'TIR_RESERVED_IP_IN_USE',
      suggestion
    });
  });

  it('turns a 404 into a not-found and names an attached 400', async () => {
    const missing = fakeClient([row({ id: 14 })], {
      deleteReservedIp: vi.fn(() => Promise.reject(apiError(404, 'gone')))
    });
    await expect(
      (await service(missing)).delete('14', { force: true })
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    const raced = fakeClient([row({ id: 14 })], {
      deleteReservedIp: vi.fn(() => Promise.reject(apiError(400, 'attached')))
    });
    await expect(
      (await service(raced)).delete('14', { force: true })
    ).rejects.toMatchObject({ code: 'TIR_RESERVED_IP_IN_USE' });
  });

  it('passes a plain delete failure through', async () => {
    const boom = new Error('socket closed');
    const client = fakeClient([row({ id: 15 })], {
      deleteReservedIp: vi.fn(() => Promise.reject(boom))
    });

    await expect(
      (await service(client)).delete('15', { force: true })
    ).rejects.toBe(boom);
  });
});

describe('TirReservedIpService create and reserve failures', () => {
  it('passes a plain create failure through', async () => {
    const boom = new Error('socket closed');
    const client = fakeClient([row({ id: 16 })], {
      createReservedIp: vi.fn(() => Promise.reject(boom))
    });

    await expect((await service(client)).create({ force: true })).rejects.toBe(
      boom
    );
  });

  it('leaves a structured refusal it does not match alone', async () => {
    const structured = apiError(400, 'maximum limit reached', {
      detail: 'maximum limit reached'
    });
    const client = fakeClient([row({ id: 16 })], {
      createReservedIp: vi.fn(() => Promise.reject(structured))
    });

    await expect((await service(client)).create({ force: true })).rejects.toBe(
      structured
    );
  });

  it('leaves a 412 that is not a capacity refusal alone', async () => {
    const rejected = apiError(412, 'something else');
    const client = fakeClient([row({ id: 16 })], {
      createReservedIp: vi.fn(() => Promise.reject(rejected))
    });

    await expect((await service(client)).create({ force: true })).rejects.toBe(
      rejected
    );
  });

  it('passes a plain cluster reserve failure through', async () => {
    const boom = new Error('socket closed');
    const client = fakeClient([row({ id: 17 })], {
      reserveTrainingClusterIp: vi.fn(() => Promise.reject(boom))
    });

    await expect(
      (await service(client)).reserve({
        force: true,
        trainingClusterId: '501'
      })
    ).rejects.toBe(boom);
  });

  it('passes a plain container reserve failure through', async () => {
    const boom = new Error('socket closed');
    const client = fakeClient([row({ id: 17 })], {
      reserveNotebookIp: vi.fn(() => Promise.reject(boom))
    });

    await expect(
      (await service(client)).reserve({ force: true, containerId: '5513' })
    ).rejects.toBe(boom);
  });

  it('treats a retained-but-unattached IP as uncertain without a status', async () => {
    const error = apiError(
      undefined,
      'IP reserved successfully, but IP attach failed'
    );
    const client = fakeClient([row({ id: 17 })], {
      reserveTrainingClusterIp: vi.fn(() => Promise.reject(error))
    });

    await expect(
      (await service(client)).reserve({
        force: true,
        trainingClusterId: '501'
      })
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general,
      message:
        'The IP was reserved and is billed monthly, but was not attached.'
    });
  });
});

describe('TirReservedIpService more refusals', () => {
  it('treats a 412 release as uncertain', async () => {
    const client = fakeClient([row({ id: 18 })], {
      deleteReservedIp: vi.fn(() => Promise.reject(apiError(412, 'try again')))
    });

    await expect(
      (await service(client)).delete('18', { force: true })
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('leaves a structured cluster reserve refusal alone', async () => {
    const structured = apiError(400, 'maximum limit reached', {
      detail: 'maximum limit reached'
    });
    const client = fakeClient([row({ id: 19 })], {
      reserveTrainingClusterIp: vi.fn(() => Promise.reject(structured))
    });

    await expect(
      (await service(client)).reserve({
        force: true,
        trainingClusterId: '501'
      })
    ).rejects.toBe(structured);
  });
});
