import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  assertUsableReservedIp,
  TirReservedIpApiClient,
  type TirReservedIpClient
} from '../../../../src/tir/reserved-ip/index.js';
import { TirReservedIpService } from '../../../../src/tir/reserved-ip/service.js';
import type {
  TirReservedIpApiItem,
  TirReservedIpApiList
} from '../../../../src/tir/reserved-ip/types.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const FREE: TirReservedIpApiItem = {
  created_at: '2026-12-01T10:00:00Z',
  id: 77,
  ip_address: '203.0.113.10',
  location: 'Delhi',
  reserved_by: { email: 'acme@example.com' },
  service_id: null,
  service_name: '',
  service_type: '',
  status: 'Available'
} as TirReservedIpApiItem;

const HELD: TirReservedIpApiItem = {
  created_at: '2026-12-02T10:00:00Z',
  id: 78,
  ip_address: '203.0.113.11',
  location: 'Delhi',
  service_id: 5512,
  service_name: 'trainer',
  service_type: 'notebook',
  status: 'Unavailable'
};

const LIST: TirReservedIpApiList = {
  available_reserved_ip: 3,
  reserved_ip_limit: 5,
  reserved_ips: [FREE, HELD]
};

type FakeClient = {
  [Method in keyof TirReservedIpClient]: TirReservedIpClient[Method] &
    ReturnType<typeof vi.fn>;
};

function fakeClient(overrides: Partial<TirReservedIpClient> = {}): FakeClient {
  return {
    createReservedIp: vi.fn(() => Promise.resolve(FREE)),
    deleteReservedIp: vi.fn(() => Promise.resolve()),
    listReservedIps: vi.fn(() => Promise.resolve(LIST)),
    reserveNotebookIp: vi.fn(() =>
      Promise.resolve({
        ...HELD,
        service_id: 5513,
        service_name: 'train-1',
        service_type: 'notebook'
      })
    ),
    reserveTrainingClusterIp: vi.fn(() =>
      Promise.resolve({
        ...HELD,
        service_id: 501,
        service_name: 'llm-train-a',
        service_type: 'distributed_jobs_v2'
      })
    ),
    ...overrides
  } as never;
}

async function run(
  client: TirReservedIpClient,
  args: string[],
  runtime: Partial<CliRuntime> = {}
): Promise<string> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-reserved-ip-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      createTirReservedIpClient: () => client,
      stdout,
      store,
      ...runtime
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return stdout.buffer;
}

function apiError(httpStatus: number, apiErrors: string): AppError {
  return new AppError(`TIR API request failed: ${apiErrors}`, {
    apiErrors,
    code: 'API_REQUEST_FAILED',
    httpStatus
  });
}

describe('tir reserved-ip list', () => {
  it('keeps the API status words, says what holds each IP, and gives the limit', async () => {
    const output = await run(fakeClient(), [
      '--json',
      'tir',
      'reserved-ip',
      'list'
    ]);

    expect(JSON.parse(output)).toEqual({
      action: 'list',
      available: 3,
      items: [
        {
          attached_to: null,
          created_at: '2026-12-01T10:00:00Z',
          id: 77,
          ip_address: '203.0.113.10',
          location: 'Delhi',
          status: 'available'
        },
        {
          attached_to: { id: 5512, name: 'trainer', type: 'compute' },
          created_at: '2026-12-02T10:00:00Z',
          id: 78,
          ip_address: '203.0.113.11',
          location: 'Delhi',
          status: 'unavailable'
        }
      ],
      limit: 5,
      location: 'Delhi'
    });
    expect(output).not.toContain('acme@example.com');
  });

  it('prints a footer with what is left', async () => {
    const output = await run(fakeClient(), ['tir', 'reserved-ip', 'list']);

    expect(output).toContain('compute 5512 (trainer)');
    expect(output).toContain('3 of 5 reserved IPs left in Delhi.');
  });
});

describe('tir reserved-ip create', () => {
  it('returns the new IP in items with --force', async () => {
    const client = fakeClient();
    const output = await run(client, [
      '--json',
      'tir',
      'reserved-ip',
      'create',
      '--force'
    ]);

    expect(client.createReservedIp).toHaveBeenCalledTimes(1);
    expect(JSON.parse(output)).toMatchObject({
      action: 'create',
      cancelled: false,
      items: [{ id: 77, ip_address: '203.0.113.10', status: 'available' }],
      waited: false
    });
  });

  it('asks about the monthly charge and reserves nothing when declined', async () => {
    const client = fakeClient();
    const confirm = vi.fn(() => Promise.resolve(false));
    const output = await run(client, ['tir', 'reserved-ip', 'create'], {
      confirm,
      isInteractive: true
    });

    expect(confirm).toHaveBeenCalledWith(
      'Reserving an IP charges one month now and is billed monthly until it is released; the charge is not refunded. Continue?'
    );
    expect(output).toBe('Reservation cancelled.\n');
    expect(client.createReservedIp).not.toHaveBeenCalled();
  });

  it('reports a declined prompt as cancelled in the envelope', async () => {
    const client = fakeClient();
    const store = new ConfigStore({
      configPath: createTestConfigPath('tir-reserved-ip-service-test')
    });
    await store.upsertProfile('default', {
      api_key: 'key',
      auth_token: 'token',
      tir: { account_id: '1', location: 'Delhi', project_id: '2' }
    });

    expect(
      await new TirReservedIpService({
        confirm: () => Promise.resolve(false),
        createTirNotebookClient: () => ({}) as never,
        createTirReservedIpClient: () => client,
        isInteractive: true,
        prompt: () => Promise.resolve(''),
        store
      }).create({})
    ).toEqual({ action: 'create', cancelled: true, items: [], waited: false });
    expect(client.createReservedIp).not.toHaveBeenCalled();
  });

  it('needs --force under --json and reserves nothing', async () => {
    const client = fakeClient();

    await expect(
      run(client, ['--json', 'tir', 'reserved-ip', 'create'], {
        isInteractive: true
      })
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(client.createReservedIp).not.toHaveBeenCalled();
  });

  it.each([
    [
      apiError(400, 'You have reached the maximum limit for reserving IPs.'),
      'TIR_RESERVED_IP_LIMIT'
    ],
    [
      apiError(412, 'Insufficient Credits! Please buy additional 500 credits.'),
      'TIR_INSUFFICIENT_CREDIT'
    ],
    [
      apiError(412, 'Failed to allocate IP. IP not available.'),
      'TIR_NO_CAPACITY'
    ]
  ])('maps %s to its code', async (error, code) => {
    await expect(
      run(
        fakeClient({ createReservedIp: vi.fn(() => Promise.reject(error)) }),
        ['tir', 'reserved-ip', 'create', '--force']
      )
    ).rejects.toMatchObject({ code, exitCode: 1 });
  });
});

describe('tir reserved-ip delete', () => {
  it('refuses an attached IP with the detach command, before asking', async () => {
    const client = fakeClient();

    await expect(
      run(client, ['tir', 'reserved-ip', 'delete', '78', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_RESERVED_IP_IN_USE',
      message:
        'Reserved IP 78 (203.0.113.11) is attached to compute 5512 (trainer).',
      suggestion: expect.stringContaining(
        'tir container reserved-ip detach 5512 --reserved-ip-id 78'
      ) as string
    });
    expect(client.deleteReservedIp).not.toHaveBeenCalled();
  });

  it('says an unknown IP was not found', async () => {
    await expect(
      run(fakeClient(), ['tir', 'reserved-ip', 'delete', '9', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('needs --force without a terminal, and cancels on a wrong typed address', async () => {
    const client = fakeClient();
    await expect(
      run(client, ['--json', 'tir', 'reserved-ip', 'delete', '77'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });

    expect(
      await run(client, ['tir', 'reserved-ip', 'delete', '77'], {
        isInteractive: true,
        prompt: vi.fn(() => Promise.resolve('203.0.113.1'))
      })
    ).toBe('Deletion cancelled.\n');
    expect(client.deleteReservedIp).not.toHaveBeenCalled();
  });

  it('releases once the address is typed', async () => {
    const client = fakeClient();
    const prompt = vi.fn(() => Promise.resolve('203.0.113.10'));
    await run(client, ['tir', 'reserved-ip', 'delete', '77'], {
      isInteractive: true,
      prompt
    });

    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Type the reserved IP address to confirm (203.0.113.10)'
      )
    );
    expect(client.deleteReservedIp).toHaveBeenCalledWith(77);
  });

  it('releases a free IP with --force', async () => {
    const client = fakeClient();
    const output = await run(client, [
      '--json',
      'tir',
      'reserved-ip',
      'delete',
      '77',
      '--force'
    ]);

    expect(client.deleteReservedIp).toHaveBeenCalledWith(77);
    expect(JSON.parse(output)).toEqual({
      action: 'delete',
      cancelled: false,
      reserved_ip_id: 77,
      waited: false
    });
  });

  it('treats a failed release as uncertain', async () => {
    const client = fakeClient({
      deleteReservedIp: vi.fn(() =>
        Promise.reject(apiError(412, 'Failed to delete IP.'))
      )
    });

    await expect(
      run(client, ['tir', 'reserved-ip', 'delete', '77', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
  });
});

describe('assertUsableReservedIp', () => {
  it('passes a free IP and refuses a held or unknown one', async () => {
    const client = fakeClient();

    expect(await assertUsableReservedIp(client, 77)).toMatchObject({ id: 77 });
    await expect(assertUsableReservedIp(client, 78)).rejects.toMatchObject({
      code: 'TIR_RESERVED_IP_IN_USE'
    });
    await expect(assertUsableReservedIp(client, 9)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
  });
});

describe('tir vpc-ip list', () => {
  const listVpcIps = vi.fn(() =>
    Promise.resolve([
      { ...FREE, connection_status: 'Idle', vpc_details: { name: 'prod' } },
      { ...HELD, connection_status: 'Connection Failed', vpc_details: null }
    ])
  );

  it('gives the id, the VPC and what holds each address, and no owner', async () => {
    const output = await run(fakeClient({ listVpcIps }), [
      '--json',
      'tir',
      'vpc-ip',
      'list'
    ]);
    expect(JSON.parse(output)).toEqual({
      action: 'list',
      items: [
        {
          attached_to: null,
          connection_status: 'idle',
          created_at: FREE.created_at,
          id: 77,
          ip_address: '203.0.113.10',
          location: 'Delhi',
          status: 'available',
          vpc_name: 'prod'
        },
        {
          attached_to: { id: 5512, name: 'trainer', type: 'compute' },
          connection_status: 'connection_failed',
          created_at: HELD.created_at,
          id: 78,
          ip_address: '203.0.113.11',
          location: 'Delhi',
          status: 'unavailable',
          vpc_name: null
        }
      ]
    });
  });

  it('prints a table, or where to reserve one', async () => {
    const table = await run(fakeClient({ listVpcIps }), [
      'tir',
      'vpc-ip',
      'list'
    ]);
    expect(table).toContain('prod');
    expect(table).toContain('compute 5512 (trainer)');
    expect(
      await run(fakeClient({ listVpcIps: () => Promise.resolve([]) }), [
        'tir',
        'vpc-ip',
        'list'
      ])
    ).toBe('No VPC IPs. Reserve one from a MyAccount VPC in the console.\n');
  });
});

describe('TirReservedIpApiClient', () => {
  it('creates with an empty body and lists the public route', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirReservedIpApiClient(transport);
    await client.createReservedIp();
    await client.listReservedIps();
    await client.deleteReservedIp(77);
    await client.listVpcIps();

    expect(calls).toEqual([
      { method: 'POST', options: { body: {} }, path: '/reserved_ips/' },
      { method: 'GET', options: undefined, path: '/reserved_ips/' },
      { method: 'DELETE', options: undefined, path: '/reserved_ips/77/' },
      {
        method: 'GET',
        options: undefined,
        path: '/reserved_ips/private-ip/'
      }
    ]);
  });
});

describe('tir reserved-ip reserve', () => {
  it('asks about the monthly charge and reserves nothing when declined', async () => {
    const client = fakeClient();
    const confirm = vi.fn(() => Promise.resolve(false));
    const output = await run(
      client,
      ['tir', 'reserved-ip', 'reserve', '--training-cluster-id', '501'],
      { confirm, isInteractive: true }
    );

    expect(confirm).toHaveBeenCalledWith(
      'Reserving an IP charges one month now and is billed monthly until it is released; the charge is not refunded. Continue?'
    );
    expect(output).toBe('Reservation cancelled.\n');
    expect(client.reserveTrainingClusterIp).not.toHaveBeenCalled();
  });

  it('needs --force under --json and reserves nothing', async () => {
    const client = fakeClient();

    await expect(
      run(
        client,
        [
          '--json',
          'tir',
          'reserved-ip',
          'reserve',
          '--training-cluster-id',
          '501'
        ],
        { isInteractive: true }
      )
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(client.reserveTrainingClusterIp).not.toHaveBeenCalled();
  });

  it('keeps a training cluster address and prints the reserved IP item', async () => {
    const client = fakeClient();
    const output = await run(client, [
      '--json',
      'tir',
      'reserved-ip',
      'reserve',
      '--training-cluster-id',
      '501',
      '--force'
    ]);

    expect(client.reserveTrainingClusterIp).toHaveBeenCalledWith(501);
    expect(JSON.parse(output)).toEqual({
      action: 'reserve',
      cancelled: false,
      item: {
        attached_to: { id: 501, name: 'llm-train-a', type: 'training-cluster' },
        created_at: '2026-12-02T10:00:00Z',
        id: 78,
        ip_address: '203.0.113.11',
        location: 'Delhi',
        status: 'unavailable'
      },
      training_cluster_id: 501
    });
  });

  it.each([[[]], [['--training-cluster-id', '0']]])(
    'refuses %j before any call',
    async (extra) => {
      const client = fakeClient();
      await expect(
        run(client, ['tir', 'reserved-ip', 'reserve', ...extra])
      ).rejects.toMatchObject({ exitCode: 2 });
      expect(client.reserveTrainingClusterIp).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      404,
      'Public IP not found',
      'TIR_RESERVED_IP_NO_PUBLIC_IP',
      'Training cluster 501 has no public IP to keep.'
    ],
    [
      404,
      'Invalid request, Cluster does not exist',
      'TIR_NOT_FOUND',
      'Training cluster 501 was not found.'
    ],
    [
      400,
      'You have reached the maximum limit for reserving IPs.',
      'TIR_RESERVED_IP_LIMIT',
      'You have reached the reserved IP limit in Delhi.'
    ],
    [
      400,
      'Insufficient Credits! Please buy additional 500 credits.',
      'TIR_INSUFFICIENT_CREDIT',
      'TIR API request failed: Insufficient Credits! Please buy additional 500 credits.'
    ]
  ])('explains a %i "%s"', async (status, text, code, message) => {
    const client = fakeClient({
      reserveTrainingClusterIp: () => Promise.reject(apiError(status, text))
    });
    await expect(
      run(client, [
        'tir',
        'reserved-ip',
        'reserve',
        '--training-cluster-id',
        '501',
        '--force'
      ])
    ).rejects.toMatchObject({ code, exitCode: 1, message });
  });

  it('says a reserved-but-unattached IP is billed and how to find it', async () => {
    const client = fakeClient({
      reserveTrainingClusterIp: () =>
        Promise.reject(
          apiError(400, 'IP Reserved successfully | IP Attach failed')
        )
    });
    const error = await run(client, [
      'tir',
      'reserved-ip',
      'reserve',
      '--training-cluster-id',
      '501',
      '--force'
    ]).catch((e: unknown) => e);

    expect(error).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      exitCode: 1,
      message:
        'The IP was reserved and is billed monthly, but was not attached.',
      suggestion: expect.stringMatching(
        /reserved-ip list.*reserved-ip delete.*console/
      )
    });
  });
});

describe('tir reserved-ip reserve', () => {
  const NOTEBOOK = {
    id: 5513,
    kind: 'container',
    name: 'train-1',
    status: 'ready'
  };

  function notebookClient() {
    return { getNotebook: vi.fn(() => Promise.resolve(NOTEBOOK)) };
  }

  it('keeps a container public IP and names container_id', async () => {
    const client = fakeClient();
    const notebooks = notebookClient();

    const output = await run(
      client,
      [
        '--json',
        'tir',
        'reserved-ip',
        'reserve',
        '--container-id',
        '5513',
        '--force'
      ],
      { createTirNotebookClient: () => notebooks as never }
    );

    expect(notebooks.getNotebook).toHaveBeenCalledWith(5513);
    expect(client.reserveNotebookIp).toHaveBeenCalledWith(5513);
    expect(JSON.parse(output)).toMatchObject({
      action: 'reserve',
      cancelled: false,
      container_id: 5513,
      item: { id: 78, status: 'unavailable' }
    });
  });

  it('keeps a VM public IP and names vm_id', async () => {
    const client = fakeClient();
    const notebooks = {
      getNotebook: vi.fn(() => Promise.resolve({ ...NOTEBOOK, kind: 'vm' }))
    };

    const output = await run(
      client,
      ['--json', 'tir', 'reserved-ip', 'reserve', '--vm-id', '5513', '--force'],
      { createTirNotebookClient: () => notebooks as never }
    );

    expect(JSON.parse(output)).toMatchObject({ vm_id: 5513 });
    expect(JSON.parse(output)).not.toHaveProperty('container_id');
  });

  it.each(['Public IP not found', 'Invalid request, container does not exist'])(
    'says the container has no public IP on a 404 "%s"',
    async (text) => {
      const client = fakeClient({
        reserveNotebookIp: () => Promise.reject(apiError(404, text))
      });

      await expect(
        run(
          client,
          [
            'tir',
            'reserved-ip',
            'reserve',
            '--container-id',
            '5513',
            '--force'
          ],
          { createTirNotebookClient: () => notebookClient() as never }
        )
      ).rejects.toMatchObject({
        code: 'TIR_RESERVED_IP_NO_PUBLIC_IP',
        message: 'Container 5513 has no public IP to keep.'
      });
    }
  );

  it('capitalises the VM noun on a 404', async () => {
    const client = fakeClient({
      reserveNotebookIp: () =>
        Promise.reject(apiError(404, 'Public IP not found'))
    });
    const notebooks = {
      getNotebook: vi.fn(() => Promise.resolve({ ...NOTEBOOK, kind: 'vm' }))
    };

    await expect(
      run(
        client,
        ['tir', 'reserved-ip', 'reserve', '--vm-id', '5513', '--force'],
        { createTirNotebookClient: () => notebooks as never }
      )
    ).rejects.toMatchObject({
      code: 'TIR_RESERVED_IP_NO_PUBLIC_IP',
      message: 'VM 5513 has no public IP to keep.'
    });
  });

  it('needs exactly one resource flag', async () => {
    const client = fakeClient();

    await expect(
      run(client, [
        '--json',
        'tir',
        'reserved-ip',
        'reserve',
        '--container-id',
        '5513',
        '--vm-id',
        '5514',
        '--force'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(client.reserveNotebookIp).not.toHaveBeenCalled();
  });

  it('asks about the monthly charge before reserving', async () => {
    const client = fakeClient();
    const confirm = vi.fn(() => Promise.resolve(false));

    const output = await run(
      client,
      ['tir', 'reserved-ip', 'reserve', '--container-id', '5513'],
      {
        confirm,
        createTirNotebookClient: () => notebookClient() as never,
        isInteractive: true
      }
    );

    expect(confirm).toHaveBeenCalled();
    expect(client.reserveNotebookIp).not.toHaveBeenCalled();
    expect(output).toBe('Reservation cancelled.\n');
  });
});
