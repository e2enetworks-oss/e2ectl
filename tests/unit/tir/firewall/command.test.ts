import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  TirFirewallApiClient,
  type TirFirewallApiItem
} from '../../../../src/tir/firewall/index.js';
import {
  readAdminSources,
  TirFirewallService
} from '../../../../src/tir/firewall/service.js';
import { renderTirFirewallResult } from '../../../../src/tir/firewall/formatter.js';
import type { TirPlanApiGroups } from '../../../../src/tir/plan/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const FIREWALL: TirFirewallApiItem & { legs: unknown[] } = {
  admin_access: {
    allowed_sources: ['203.0.113.4/32'],
    password_available: true,
    public: false,
    url: 'https://198.51.100.20:10443',
    username: 'admin'
  },
  cpu: 1,
  created_at: '2026-12-01T10:00:00Z',
  created_by: 'ops@example.com',
  egress_ip: '198.51.100.90',
  failure_reason: null,
  id: 9,
  image_version: '7.4.4',
  legs: [{ cidr: '10.0.0.0/24', ip: '10.0.0.2' }],
  location: 'Delhi',
  memory_gb: 2,
  name: 'edge-fw',
  plan: {
    currency: 'INR',
    name: 'FW-1',
    service_package: 'FC',
    sku_item_price_id: 812,
    unit_price: 12.5
  },
  public_ip: '198.51.100.20',
  published_ports: {
    ip: '198.51.100.20',
    ports: [{ port: 443, protocol: 'TCP' }]
  },
  stage: 'ready',
  status: 'Running',
  vpc_id: 31
};

const PORTS = { ip: '198.51.100.20', ports: [{ port: 443, protocol: 'TCP' }] };

function firewallMocks(
  reads: Partial<TirFirewallApiItem>[] = [],
  base: TirFirewallApiItem = FIREWALL
) {
  const getFirewall = vi.fn((): Promise<TirFirewallApiItem> =>
    Promise.resolve(base)
  );
  for (const read of reads) {
    getFirewall.mockResolvedValueOnce({ ...base, ...read });
  }
  return {
    createFirewall: vi.fn((): Promise<TirFirewallApiItem> =>
      Promise.resolve({ ...FIREWALL, stage: 'licence', status: 'Creating' })
    ),
    deleteFirewall: vi.fn(() => Promise.resolve()),
    getFirewall,
    listFirewalls: vi.fn(() =>
      Promise.resolve([
        FIREWALL,
        { ...FIREWALL, id: 8, name: 'old', status: 'Deleted' }
      ])
    ),
    listPublishedPorts: vi.fn(() =>
      Promise.resolve<typeof PORTS | null>(PORTS)
    ),
    runAction: vi.fn((_id: number, action: string) =>
      Promise.resolve({
        ...FIREWALL,
        status: { rebuild: 'Rebuilding', start: 'Starting', stop: 'Stopping' }[
          action
        ] as string
      })
    ),
    setAdminSources: vi.fn((_id: number, sources: string[]) =>
      Promise.resolve({
        ...FIREWALL,
        admin_access: {
          ...FIREWALL.admin_access,
          allowed_sources: sources,
          public: sources.includes('0.0.0.0/0')
        }
      })
    ),
    setPublishedPorts: vi.fn(
      (_id: number, ports: { port: number; protocol: string }[]) =>
        Promise.resolve({ ip: '198.51.100.20', ports })
    ),
    showAdminPassword: vi.fn(() =>
      Promise.resolve({ password: 'S3cret-once', username: 'admin' })
    )
  };
}

type Mocks = ReturnType<typeof firewallMocks>;

const PLAN_GROUPS = {
  CPU: [
    {
      cpu: '1',
      is_active: true,
      memory: '2 GB',
      name: 'FW-1',
      plans: [
        {
          currency: 'INR',
          sku_item_price_id: 812,
          sku_type: 'hourly',
          unit_price: 12.5
        }
      ],
      service_package: 'ATP',
      sku_id: 70
    },
    {
      cpu: '2',
      is_active: false,
      memory: '4 GB',
      name: 'FW-OLD',
      plans: [{ currency: 'INR', sku_item_price_id: 813, sku_type: 'hourly' }],
      sku_id: 71
    },
    { cpu: '2', memory: '4 GB', name: 'FW-NOPRICE', plans: [], sku_id: 72 }
  ],
  is_free_available: false
} as unknown as TirPlanApiGroups;

function apiError(status: number, text: string): AppError {
  return new AppError(`TIR API request failed: ${text}`, {
    apiErrors: text,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

async function createStore(location = 'Delhi'): Promise<ConfigStore> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-firewall-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location, project_id: '2' }
  });
  return store;
}

interface RunOptions {
  confirm?: boolean;
  location?: string;
  planGroups?: TirPlanApiGroups;
  // The answer typed at a name prompt.
  typed?: string;
}

async function run(
  args: string[],
  mocks: Mocks = firewallMocks(),
  options: RunOptions = {}
): Promise<{
  confirm: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  stderr: string;
  stdout: string;
}> {
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  const confirm = vi.fn(() => Promise.resolve(options.confirm ?? false));
  const prompt = vi.fn(() => Promise.resolve(options.typed ?? ''));
  await createProgram(
    createTestRuntime({
      confirm,
      prompt,
      createTirFirewallClient: () => mocks,
      createTirPlanClient: () => ({
        listPlans: () => Promise.resolve(options.planGroups ?? PLAN_GROUPS)
      }),
      isInteractive:
        options.confirm !== undefined || options.typed !== undefined,
      stderr,
      stdout,
      store: await createStore(options.location)
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return { confirm, prompt, stderr: stderr.buffer, stdout: stdout.buffer };
}

async function json(
  args: string[],
  mocks: Mocks = firewallMocks()
): Promise<Record<string, unknown>> {
  const { stdout } = await run(['--json', 'tir', 'firewall', ...args], mocks);
  return JSON.parse(stdout) as Record<string, unknown>;
}

async function createService(mocks: Mocks) {
  const progress: string[] = [];
  const service = new TirFirewallService({
    confirm: () => Promise.resolve(true),
    createTirFirewallClient: () => mocks,
    createTirPlanClient: () => ({ listPlans: () => Promise.resolve({}) }),
    isInteractive: false,
    pollIntervalMs: 1,
    progress: (line) => progress.push(line),
    prompt: () => Promise.resolve(''),
    store: await createStore()
  });
  return { progress, service };
}

describe('tir firewall', () => {
  it('lists active hourly plans with the protection their licence carries', async () => {
    const result = await json(['plan', 'list']);

    expect(result).toEqual({
      action: 'plan-list',
      items: [
        expect.objectContaining({
          hourly: { plan_id: 812, price: 12.5 },
          name: 'FW-1',
          protection: 'ATP',
          vcpu: 1
        })
      ]
    });
    const { stdout } = await run(['tir', 'firewall', 'plan', 'list']);
    expect(stdout).toContain('Advanced Threat Protection');
    expect(stdout).toContain('812');
  });

  it('says when a location has no plans', async () => {
    const { stdout } = await run(
      ['tir', 'firewall', 'plan', 'list'],
      firewallMocks(),
      { planGroups: {} }
    );
    expect(stdout).toBe('No firewall plans in this location.\n');
  });

  it('lists firewalls without the deleted ones and never the legs', async () => {
    const result = await json(['list']);

    expect(result).toEqual({
      action: 'list',
      items: [
        {
          admin_access: {
            allowed_sources: ['203.0.113.4/32'],
            password_available: true,
            public: false,
            url: 'https://198.51.100.20:10443',
            username: 'admin'
          },
          created_at: '2026-12-01T10:00:00Z',
          created_by: 'ops@example.com',
          egress_ip: '198.51.100.90',
          failure_reason: null,
          fortios_version: '7.4.4',
          id: 9,
          location: 'Delhi',
          memory_gb: 2,
          name: 'edge-fw',
          plan: {
            currency: 'INR',
            hourly_price: 12.5,
            name: 'FW-1',
            plan_id: 812,
            protection: 'FC'
          },
          public_ip: '198.51.100.20',
          published_ports: [{ port: 443, protocol: 'tcp' }],
          stage: 'ready',
          status: 'running',
          vcpu: 1,
          vpc_id: 31
        }
      ]
    });
    expect(JSON.stringify(result)).not.toContain('10.0.0.2');
    const { stdout } = await run(['tir', 'firewall', 'list']);
    expect(stdout).toContain('edge-fw');
    expect(stdout).not.toContain('old');
  });

  it('says when there is no firewall', async () => {
    const mocks = firewallMocks();
    mocks.listFirewalls.mockResolvedValueOnce([]);
    const { stdout } = await run(['tir', 'firewall', 'list'], mocks);
    expect(stdout).toContain('No firewalls in this project and location.');
  });

  it('shows one firewall in full, never a password', async () => {
    const { stdout } = await run(['tir', 'firewall', 'get', '9']);

    expect(stdout).toContain('Firewall 9 (edge-fw)');
    expect(stdout).toContain('FortiGate UI: https://198.51.100.20:10443');
    expect(stdout).toContain('Allowed sources: 203.0.113.4/32');
    expect(stdout).toContain('Published ports: 443/TCP');
    expect(stdout).toContain('FortiCare support');
    expect(stdout).toContain('12.5 INR per hour');
    expect(stdout).toContain('firewall credential get 9');
  });

  it('shows a closed UI, a failure and a firewall without a plan', async () => {
    const mocks = firewallMocks([
      {
        admin_access: { allowed_sources: [], password_available: false },
        failure_reason: 'The FortiGate did not start. Retry.',
        plan: null,
        published_ports: null,
        stage: '',
        status: 'Failed'
      }
    ]);
    const { stdout } = await run(['tir', 'firewall', 'get', '9'], mocks);

    expect(stdout).toContain('Status: failed\n');
    expect(stdout).toContain('Failure: The FortiGate did not start.');
    expect(stdout).toContain('none (the FortiGate UI is closed)');
    expect(stdout).toContain('Published ports: none');
    expect(stdout).toContain('Admin password: not available');
  });

  it('names a missing firewall and keeps the 404', async () => {
    const mocks = firewallMocks();
    mocks.getFirewall.mockRejectedValueOnce(
      apiError(404, 'Firewall not found.')
    );

    await expect(
      run(['tir', 'firewall', 'get', '15'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      httpStatus: 404,
      message: 'Firewall 15 was not found.'
    });
  });

  it('works in Chennai too', async () => {
    const { stdout } = await run(['tir', 'firewall', 'list'], firewallMocks(), {
      location: 'chennai'
    });
    expect(stdout).toContain('edge-fw');
  });

  describe('create', () => {
    const base = [
      'create',
      '--name',
      'edge-fw',
      '--vpc-id',
      '31',
      '--plan-id',
      '812',
      '--reserved-ip-id',
      '77'
    ];

    it('sends the body, leaves the sources to the API and warns when the UI is public', async () => {
      const mocks = firewallMocks();
      mocks.createFirewall.mockResolvedValueOnce({
        ...FIREWALL,
        admin_access: {
          ...FIREWALL.admin_access,
          allowed_sources: ['0.0.0.0/0'],
          public: true
        },
        status: 'Creating'
      });
      const { stderr, stdout } = await run(['tir', 'firewall', ...base], mocks);

      expect(mocks.createFirewall).toHaveBeenCalledWith({
        name: 'edge-fw',
        reserved_ip_id: 77,
        sku_item_price_id: 812,
        vpc_id: 31
      });
      expect(stdout).toContain('Firewall 9 (edge-fw) is being created');
      expect(stderr).toContain('Billed 12.5 INR per hour while it runs');
      expect(stderr).toContain('any IPv4 address (0.0.0.0/0)');
    });

    it('normalizes and de-duplicates --admin-source, and --no-admin-source sends none', async () => {
      const mocks = firewallMocks();
      const result = await json(
        [
          ...base,
          '--admin-source',
          '203.0.113.4',
          '--admin-source',
          '198.51.100.7/24',
          '--admin-source',
          '203.0.113.4/32'
        ],
        mocks
      );
      expect(mocks.createFirewall).toHaveBeenCalledWith(
        expect.objectContaining({
          admin_allowed_sources: ['203.0.113.4/32', '198.51.100.0/24']
        })
      );
      expect(result).toMatchObject({
        action: 'create',
        items: [{ id: 9, stage: 'licence', status: 'creating' }],
        waited: false,
        warnings: [expect.stringContaining('Billed 12.5 INR')]
      });

      await json([...base, '--no-admin-source'], mocks);
      expect(mocks.createFirewall).toHaveBeenLastCalledWith(
        expect.objectContaining({ admin_allowed_sources: [] })
      );
    });

    it.each([
      [['--name', 'Edge']],
      [['--name', 'edge-']],
      [['--vpc-id', '0']],
      [['--admin-source', '10.0.0.0/7']],
      [['--admin-source', '203.0.113.4/0']],
      [['--admin-source', '300.1.1.1']],
      [['--admin-source', '10.0.0.0/33']],
      [['--admin-source', '10.0.0.0/8/1']],
      [
        Array.from({ length: 11 }, (_, index) => [
          '--admin-source',
          `10.0.${index}.1`
        ]).flat()
      ]
    ])('refuses %j before calling the API', async (extra) => {
      const mocks = firewallMocks();
      await expect(
        run(['tir', 'firewall', ...base, ...extra], mocks)
      ).rejects.toMatchObject({ exitCode: 2 });
      expect(mocks.createFirewall).not.toHaveBeenCalled();
    });

    it('takes only 0.0.0.0/0 as anyone, as the console does', () => {
      expect(readAdminSources(['0.0.0.0/0'])).toEqual(['0.0.0.0/0']);
      expect(readAdminSources(['10.200.3.4/8'])).toEqual(['10.0.0.0/8']);
      expect(() => readAdminSources(['203.0.113.4/0'])).toThrow(
        expect.objectContaining({
          code: 'USAGE',
          message: '203.0.113.4/0 would allow anyone.',
          suggestion:
            'Use 0.0.0.0/0 to allow anyone, or 203.0.113.4 for that one address.'
        }) as Error
      );
    });

    it('never rewords a create whose outcome is unknown', async () => {
      const mocks = firewallMocks();
      const uncertain = new AppError('Firewall plan not found.', {
        code: 'TIR_WRITE_UNCERTAIN',
        httpStatus: 500
      });
      mocks.createFirewall.mockRejectedValueOnce(uncertain);
      await expect(run(['tir', 'firewall', ...base], mocks)).rejects.toBe(
        uncertain
      );
    });

    it('points a refused plan, VPC or reserved IP at the list to pick from', async () => {
      const mocks = firewallMocks();
      mocks.createFirewall.mockRejectedValueOnce(
        apiError(404, 'Firewall plan not found.')
      );
      await expect(
        run(['tir', 'firewall', ...base], mocks)
      ).rejects.toMatchObject({
        suggestion: expect.stringContaining('firewall plan list')
      });
      mocks.createFirewall.mockRejectedValueOnce(
        apiError(
          400,
          'The Reserve IP does not exist here or is already in use.'
        )
      );
      await expect(
        run(['tir', 'firewall', ...base], mocks)
      ).rejects.toMatchObject({
        suggestion: expect.stringContaining('reserved-ip list')
      });
      mocks.createFirewall.mockRejectedValueOnce(
        apiError(400, 'This VPC already has a firewall.')
      );
      await expect(
        run(['tir', 'firewall', ...base], mocks)
      ).rejects.toMatchObject({
        message: 'TIR API request failed: This VPC already has a firewall.'
      });
      mocks.createFirewall.mockRejectedValueOnce(new Error('boom'));
      await expect(run(['tir', 'firewall', ...base], mocks)).rejects.toThrow(
        'boom'
      );
    });

    it('waits through the stages until running', async () => {
      const mocks = firewallMocks([
        { stage: 'boot', status: 'Creating' },
        { stage: 'fortios', status: 'Creating' }
      ]);
      const { progress, service } = await createService(mocks);

      const result = await service.create({
        name: 'edge-fw',
        planId: '812',
        reservedIpId: '77',
        vpcId: '31',
        wait: true,
        waitTimeout: '1m'
      });

      expect(result).toMatchObject({
        items: [{ status: 'running' }],
        waited: true
      });
      expect(progress).toEqual([
        'Firewall 9: creating (boot)\n',
        'Firewall 9: creating (fortios)\n',
        'Firewall 9: running\n'
      ]);
      const { stdout } = await run(
        ['tir', 'firewall', ...base, '--wait'],
        firewallMocks()
      );
      expect(stdout).toContain('Created firewall 9.');
    });

    it('stops at a failure with its reason and the id', async () => {
      const mocks = firewallMocks([
        { failure_reason: 'The FortiGate did not start.', status: 'Failed' }
      ]);
      const { service } = await createService(mocks);

      await expect(
        service.create({
          name: 'edge-fw',
          planId: '812',
          reservedIpId: '77',
          vpcId: '31',
          wait: true,
          waitTimeout: '1m'
        })
      ).rejects.toMatchObject({
        code: 'TIR_FIREWALL_FAILED',
        doneIds: [9],
        exitCode: 1,
        message: 'Firewall 9 failed: The FortiGate did not start.'
      });
    });

    it('times out with the id', async () => {
      const mocks = firewallMocks();
      mocks.getFirewall.mockResolvedValue({ ...FIREWALL, status: 'Creating' });
      const { service } = await createService(mocks);

      await expect(
        service.create({
          name: 'edge-fw',
          planId: '812',
          reservedIpId: '77',
          vpcId: '31',
          wait: true,
          waitTimeout: '1s'
        })
      ).rejects.toMatchObject({
        code: 'TIR_WAIT_TIMEOUT',
        doneIds: [9],
        message:
          'Firewall 9 is not running yet. It is billed by the hour once it runs.'
      });
    });
  });

  describe('update', () => {
    it('replaces the allowed sources', async () => {
      const mocks = firewallMocks();
      const result = await json(
        ['update', '9', '--admin-source', '198.51.100.0/24'],
        mocks
      );

      expect(mocks.setAdminSources).toHaveBeenCalledWith(9, [
        '198.51.100.0/24'
      ]);
      expect(result).toMatchObject({
        action: 'update',
        cancelled: false,
        changed: true,
        firewall_id: 9,
        waited: false
      });
      expect(result).not.toHaveProperty('warnings');
      const { stdout } = await run(
        ['tir', 'firewall', 'update', '9', '--admin-source', '198.51.100.0/24'],
        mocks
      );
      expect(stdout).toBe(
        'Updated firewall 9: running.\nAllowed sources: 198.51.100.0/24\n'
      );
    });

    it('warns when the UI becomes public', async () => {
      const { stderr } = await run([
        'tir',
        'firewall',
        'update',
        '9',
        '--admin-source',
        '0.0.0.0/0'
      ]);
      expect(stderr).toContain('firewall update 9 --admin-source <your-ip>');
    });

    it('changes nothing when the list is the same', async () => {
      const mocks = firewallMocks();
      const { stderr } = await run(
        ['tir', 'firewall', 'update', '9', '--admin-source', '203.0.113.4'],
        mocks
      );
      expect(mocks.setAdminSources).not.toHaveBeenCalled();
      expect(stderr).toBe('The allowed sources are unchanged.\n');
    });

    it('needs a flag', async () => {
      await expect(
        run(['tir', 'firewall', 'update', '9'])
      ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    });

    it('asks before closing the UI to everyone', async () => {
      const mocks = firewallMocks();
      await expect(
        run(
          ['--json', 'tir', 'firewall', 'update', '9', '--no-admin-source'],
          mocks
        )
      ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });

      const declined = await run(
        ['tir', 'firewall', 'update', '9', '--no-admin-source'],
        mocks,
        { confirm: false }
      );
      expect(declined.stdout).toBe('Cancelled; nothing changed.\n');
      expect(declined.confirm).toHaveBeenCalledWith(
        expect.stringContaining('nobody can open it')
      );
      expect(mocks.setAdminSources).not.toHaveBeenCalled();

      await run(
        ['tir', 'firewall', 'update', '9', '--no-admin-source', '--force'],
        mocks
      );
      expect(mocks.setAdminSources).toHaveBeenCalledWith(9, []);
    });
  });

  describe('start, stop and rebuild', () => {
    it('starts a stopped firewall and states the price', async () => {
      const mocks = firewallMocks([{ status: 'Stopped' }]);
      const { stderr, stdout } = await run(
        ['tir', 'firewall', 'start', '9'],
        mocks
      );
      expect(mocks.runAction).toHaveBeenCalledWith(9, 'start');
      expect(stdout).toContain('Starting firewall 9; follow it with');
      expect(stderr).toContain('Billed 12.5 INR per hour');
    });

    it('does nothing when already in the state asked for', async () => {
      const mocks = firewallMocks();
      const result = await json(['start', '9'], mocks);
      expect(result).toMatchObject({ action: 'start', changed: false });
      expect(mocks.runAction).not.toHaveBeenCalled();

      const stopped = firewallMocks([{ status: 'Stopped' }]);
      const { stderr, stdout } = await run(
        ['tir', 'firewall', 'stop', '9'],
        stopped
      );
      expect(stderr).toBe('Firewall 9 is already stopped.\n');
      expect(stdout).toContain('Firewall 9 (edge-fw)');
    });

    it('asks before a stop and says the configuration is kept', async () => {
      const mocks = firewallMocks();
      const declined = await run(['tir', 'firewall', 'stop', '9'], mocks, {
        confirm: false
      });
      expect(declined.confirm).toHaveBeenCalledWith(
        expect.stringContaining('configuration is kept, and billing stops')
      );
      expect(mocks.runAction).not.toHaveBeenCalled();

      const result = await json(['stop', '9', '--force'], mocks);
      expect(result).toMatchObject({
        action: 'stop',
        changed: true,
        item: { status: 'stopping' }
      });
    });

    it('waits for a stop with its own timeout text', async () => {
      const mocks = firewallMocks();
      mocks.getFirewall.mockResolvedValueOnce(FIREWALL);
      mocks.getFirewall.mockResolvedValue({ ...FIREWALL, status: 'Stopping' });
      const { service } = await createService(mocks);

      await expect(
        service.stop('9', { force: true, wait: true, waitTimeout: '1s' })
      ).rejects.toMatchObject({
        code: 'TIR_WAIT_TIMEOUT',
        message:
          'Firewall 9 is still stopping. Billing stopped when the stop began.'
      });
    });

    it('rebuilds after the factory-reset question and points at the new password', async () => {
      const mocks = firewallMocks([{}, { status: 'Rebuilding' }]);
      const { service } = await createService(mocks);
      const result = await service.rebuild('9', {
        force: true,
        wait: true,
        waitTimeout: '1m'
      });
      expect(result).toMatchObject({
        action: 'rebuild',
        changed: true,
        item: { status: 'running' },
        waited: true,
        warnings: [expect.stringContaining('firewall credential get 9')]
      });

      const declined = await run(['tir', 'firewall', 'rebuild', '9'], mocks, {
        confirm: false
      });
      expect(declined.confirm).toHaveBeenCalledWith(
        expect.stringContaining('configuration is erased')
      );
      const { stdout } = await run(
        ['tir', 'firewall', 'rebuild', '9', '--wait', '--force'],
        firewallMocks([{}, { status: 'Running' }])
      );
      expect(stdout).toBe('Rebuilding firewall 9: running.\n');
    });

    it('passes the API refusal through', async () => {
      const mocks = firewallMocks([{ status: 'Stopped' }]);
      mocks.runAction.mockRejectedValueOnce(
        apiError(400, 'Start the firewall before rebuilding it.')
      );
      await expect(
        run(['tir', 'firewall', 'rebuild', '9', '--force'], mocks)
      ).rejects.toMatchObject({
        message:
          'TIR API request failed: Start the firewall before rebuilding it.'
      });
    });
  });

  describe('delete', () => {
    it('always asks, naming the reserved IP that stays billed', async () => {
      const mocks = firewallMocks();
      await expect(
        run(['--json', 'tir', 'firewall', 'delete', '9'], mocks)
      ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
      // As in the console, the firewall name is typed; anything else cancels.
      const declined = await run(['tir', 'firewall', 'delete', '9'], mocks, {
        typed: 'edge'
      });
      expect(declined.stdout).toBe('Deletion cancelled.\n');
      expect(declined.prompt).toHaveBeenCalledWith(
        expect.stringContaining(
          'reserved IP (198.51.100.20) is kept, and billed, until you delete it.\nType the firewall name to confirm (edge-fw): '
        )
      );
      expect(mocks.deleteFirewall).not.toHaveBeenCalled();

      await run(['tir', 'firewall', 'delete', '9'], mocks, {
        typed: 'edge-fw'
      });
      expect(mocks.deleteFirewall).toHaveBeenCalledWith(9);
      mocks.deleteFirewall.mockClear();

      const result = await json(['delete', '9', '--force'], mocks);
      expect(mocks.deleteFirewall).toHaveBeenCalledWith(9);
      expect(result).toEqual({
        action: 'delete',
        cancelled: false,
        firewall_id: 9,
        waited: false
      });
    });

    it('waits until the firewall is gone', async () => {
      const mocks = firewallMocks([{}, { status: 'Deleting' }]);
      mocks.getFirewall.mockRejectedValueOnce(
        apiError(404, 'Firewall not found.')
      );
      const { progress, service } = await createService(mocks);

      await expect(
        service.delete('9', { force: true, wait: true, waitTimeout: '1m' })
      ).resolves.toMatchObject({ waited: true });
      expect(progress).toEqual([
        'Firewall 9: deleting\n',
        'Firewall 9: deleted\n'
      ]);

      const done = firewallMocks();
      done.getFirewall.mockResolvedValueOnce(FIREWALL);
      done.getFirewall.mockRejectedValueOnce(
        apiError(404, 'Firewall not found.')
      );
      const { stdout } = await run(
        ['tir', 'firewall', 'delete', '9', '--force', '--wait'],
        done
      );
      expect(stdout).toBe('Deleted firewall 9.\n');
    });

    it('stops when the delete fails', async () => {
      const mocks = firewallMocks([{}, { status: 'Failed' }]);
      const { service } = await createService(mocks);
      await expect(
        service.delete('9', { force: true, wait: true, waitTimeout: '1m' })
      ).rejects.toMatchObject({ code: 'TIR_FIREWALL_FAILED', doneIds: [9] });
    });

    it('passes on why the API refused', async () => {
      const mocks = firewallMocks();
      mocks.deleteFirewall.mockRejectedValueOnce(
        apiError(
          409,
          'Start web-1 first (they route through this firewall), or delete them.'
        )
      );
      await expect(
        run(['tir', 'firewall', 'delete', '9', '--force'], mocks)
      ).rejects.toMatchObject({
        message: expect.stringContaining('Start web-1 first')
      });
    });
  });

  describe('port', () => {
    it('adds a port to the full list', async () => {
      const mocks = firewallMocks();
      const result = await json(
        ['port', 'add', '9', '--port', '51820', '--protocol', 'udp'],
        mocks
      );
      expect(mocks.setPublishedPorts).toHaveBeenCalledWith(9, [
        { port: 443, protocol: 'TCP' },
        { port: 51820, protocol: 'UDP' }
      ]);
      expect(result).toEqual({
        action: 'port-add',
        cancelled: false,
        changed: true,
        firewall_id: 9,
        item: {
          ip: '198.51.100.20',
          ports: [
            { port: 443, protocol: 'tcp' },
            { port: 51820, protocol: 'udp' }
          ]
        }
      });
      const { stdout } = await run(
        ['tir', 'firewall', 'port', 'add', '9', '--port', '80'],
        mocks
      );
      expect(stdout).toContain('Published on 198.51.100.20:');
      expect(stdout).toContain('80');
    });

    it('adds nothing for a port already published', async () => {
      const mocks = firewallMocks();
      const { stderr } = await run(
        ['tir', 'firewall', 'port', 'add', '9', '--port', '443'],
        mocks
      );
      expect(stderr).toBe('443/TCP is already published.\n');
      expect(mocks.setPublishedPorts).not.toHaveBeenCalled();
    });

    it.each([['0'], ['65536'], ['10443'], ['10022'], ['http']])(
      'refuses --port %s',
      async (port) => {
        const mocks = firewallMocks();
        await expect(
          run(['tir', 'firewall', 'port', 'add', '9', '--port', port], mocks)
        ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
        expect(mocks.listPublishedPorts).not.toHaveBeenCalled();
      }
    );

    it('refuses a 65th port and a firewall without a public IP', async () => {
      const full = firewallMocks();
      full.listPublishedPorts.mockResolvedValueOnce({
        ip: '198.51.100.20',
        ports: Array.from({ length: 64 }, (_, index) => ({
          port: 1000 + index,
          protocol: 'TCP'
        }))
      });
      await expect(
        run(['tir', 'firewall', 'port', 'add', '9', '--port', '80'], full)
      ).rejects.toMatchObject({ code: 'USAGE' });

      const none = firewallMocks();
      none.listPublishedPorts.mockResolvedValueOnce(null);
      await expect(
        run(['tir', 'firewall', 'port', 'add', '9', '--port', '80'], none)
      ).rejects.toMatchObject({ code: 'TIR_FIREWALL_NO_PUBLIC_IP' });
    });

    it('asks before removing a port', async () => {
      const mocks = firewallMocks();
      const declined = await run(
        ['tir', 'firewall', 'port', 'remove', '9', '--port', '443'],
        mocks,
        { confirm: false }
      );
      expect(declined.stdout).toBe('Removal cancelled.\n');
      expect(declined.confirm).toHaveBeenCalledWith(
        'Remove 443/TCP from firewall 9? It closes on 198.51.100.20 at once, and traffic your FortiGate forwards on it stops.'
      );

      const { stdout } = await run(
        ['tir', 'firewall', 'port', 'remove', '9', '--port', '443', '--force'],
        mocks
      );
      expect(mocks.setPublishedPorts).toHaveBeenCalledWith(9, []);
      expect(stdout).toBe('No ports published on 198.51.100.20.\n');
    });

    it('removes nothing for a port not published', async () => {
      const mocks = firewallMocks();
      const result = await json(
        ['port', 'remove', '9', '--port', '443', '--protocol', 'udp'],
        mocks
      );
      expect(result).toMatchObject({
        changed: false,
        warnings: ['443/UDP is not published.']
      });
      expect(mocks.setPublishedPorts).not.toHaveBeenCalled();
    });

    it('names a missing firewall', async () => {
      const mocks = firewallMocks();
      mocks.listPublishedPorts.mockRejectedValueOnce(
        apiError(404, 'Firewall not found.')
      );
      await expect(
        run(['tir', 'firewall', 'port', 'add', '9', '--port', '80'], mocks)
      ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    });
  });

  describe('credential get', () => {
    it('needs --force under --json, then shows the password once', async () => {
      const mocks = firewallMocks();
      await expect(
        run(['--json', 'tir', 'firewall', 'credential', 'get', '9'], mocks)
      ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
      expect(mocks.showAdminPassword).not.toHaveBeenCalled();

      const result = await json(['credential', 'get', '9', '--force'], mocks);
      expect(result).toEqual({
        action: 'credential-get',
        cancelled: false,
        firewall_id: 9,
        item: {
          password: 'S3cret-once',
          url: 'https://198.51.100.20:10443',
          username: 'admin'
        }
      });
    });

    it('asks first, naming the loss, and prints the password in human mode', async () => {
      const mocks = firewallMocks();
      const declined = await run(
        ['tir', 'firewall', 'credential', 'get', '9'],
        mocks,
        { confirm: false }
      );
      expect(declined.stdout).toContain('Nothing was shown');
      expect(declined.confirm).toHaveBeenCalledWith(
        expect.stringContaining('shown only once and cannot be recovered')
      );
      expect(mocks.showAdminPassword).not.toHaveBeenCalled();

      const { stdout } = await run(
        ['tir', 'firewall', 'credential', 'get', '9'],
        mocks,
        { confirm: true }
      );
      expect(stdout).toContain('Password: S3cret-once');
      expect(stdout).toContain('shown only once');
    });

    it('refuses before asking when the password is gone or the firewall is not running', async () => {
      const shown = firewallMocks([
        {
          admin_access: { ...FIREWALL.admin_access, password_available: false }
        }
      ]);
      await expect(
        run(['tir', 'firewall', 'credential', 'get', '9', '--force'], shown)
      ).rejects.toMatchObject({
        code: 'TIR_FIREWALL_PASSWORD_SHOWN',
        exitCode: 1
      });

      const stopped = firewallMocks([{ status: 'Stopped' }]);
      await expect(
        run(['tir', 'firewall', 'credential', 'get', '9', '--force'], stopped)
      ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
      expect(shown.showAdminPassword).not.toHaveBeenCalled();
      expect(stopped.showAdminPassword).not.toHaveBeenCalled();
    });

    it('explains a 409 from a password shown elsewhere meanwhile', async () => {
      const mocks = firewallMocks();
      mocks.showAdminPassword.mockRejectedValueOnce(
        apiError(
          409,
          'The password was already shown. Change it in the FortiGate UI.'
        )
      );
      await expect(
        run(['tir', 'firewall', 'credential', 'get', '9', '--force'], mocks)
      ).rejects.toMatchObject({
        code: 'TIR_FIREWALL_PASSWORD_SHOWN',
        httpStatus: 409
      });
    });

    it('says a lost reply may have used up the password, and how to check', async () => {
      const mocks = firewallMocks();
      mocks.showAdminPassword.mockRejectedValueOnce(
        new AppError('TIR API request failed: Bad Gateway', {
          code: 'TIR_WRITE_UNCERTAIN',
          httpStatus: 502,
          suggestion: 'The change may have gone through.'
        })
      );
      const error: unknown = await run(
        ['tir', 'firewall', 'credential', 'get', '9', '--force'],
        mocks
      ).catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: 'TIR_WRITE_UNCERTAIN',
        httpStatus: 502,
        message:
          'The admin password of firewall 9 may have been shown, and TIR keeps no copy.',
        suggestion: expect.stringMatching(
          /firewall get 9.*no longer available.*firewall rebuild 9/s
        ) as unknown
      });
    });
  });

  it('sends each call to its route', async () => {
    const { calls, transport } = createStubTransport(FIREWALL);
    const client = new TirFirewallApiClient(transport);

    await client.listFirewalls();
    await client.getFirewall(9);
    await client.createFirewall({
      name: 'edge-fw',
      reserved_ip_id: 77,
      sku_item_price_id: 812,
      vpc_id: 31
    });
    await client.deleteFirewall(9);
    await client.runAction(9, 'stop');
    await client.setAdminSources(9, ['203.0.113.4/32']);
    await client.listPublishedPorts(9);
    await client.setPublishedPorts(9, [{ port: 443, protocol: 'TCP' }]);
    await client.showAdminPassword(9);

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/firewall/' },
      { method: 'GET', options: undefined, path: '/firewall/9/' },
      {
        method: 'POST',
        options: {
          body: {
            name: 'edge-fw',
            reserved_ip_id: 77,
            sku_item_price_id: 812,
            vpc_id: 31
          }
        },
        path: '/firewall/'
      },
      { method: 'DELETE', options: undefined, path: '/firewall/9/' },
      {
        method: 'REQUEST',
        options: {
          body: { action: 'stop' },
          method: 'PUT',
          path: '/firewall/9/actions/'
        }
      },
      {
        method: 'REQUEST',
        options: {
          body: { allowed_sources: ['203.0.113.4/32'] },
          method: 'PUT',
          path: '/firewall/9/admin-access/'
        }
      },
      {
        method: 'GET',
        options: undefined,
        path: '/firewall/9/published-ports/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { ports: [{ port: 443, protocol: 'TCP' }] },
          method: 'PUT',
          path: '/firewall/9/published-ports/'
        }
      },
      {
        method: 'POST',
        options: { body: {} },
        path: '/firewall/9/admin-access/password/'
      }
    ]);
  });
});

describe('tir firewall edges', () => {
  const PLAN = {
    currency: 'INR',
    name: 'FW-1',
    service_package: 'FC',
    sku_item_price_id: 812,
    unit_price: 12.5
  };

  it('names a firewall that went away during an update or port change', async () => {
    const mocks = firewallMocks();
    mocks.setAdminSources.mockRejectedValueOnce(
      apiError(404, 'Firewall not found')
    );
    await expect(
      run(
        ['tir', 'firewall', 'update', '9', '--admin-source', '198.51.100.0/24'],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Firewall 9 was not found.'
    });

    mocks.setPublishedPorts.mockRejectedValueOnce(
      apiError(404, 'Firewall not found')
    );
    await expect(
      run(['tir', 'firewall', 'port', 'add', '9', '--port', '80'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('shows no ports when the port write answers nothing', async () => {
    const mocks = firewallMocks();
    mocks.setPublishedPorts.mockResolvedValueOnce(null as never);
    const result = await json(['port', 'add', '9', '--port', '80'], mocks);
    expect(result).toMatchObject({ item: { ip: '', ports: [] } });
  });

  it('asks to delete a firewall with no public IP without naming one', async () => {
    const mocks = firewallMocks([{ public_ip: null }]);
    const { prompt } = await run(['tir', 'firewall', 'delete', '9'], mocks, {
      typed: 'nope'
    });
    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Its reserved IP is kept, and billed, until you delete it.'
      )
    );
  });

  it('calls the user admin when the API gives no username', async () => {
    const mocks = firewallMocks([
      { admin_access: { ...FIREWALL.admin_access, username: null } }
    ]);
    const { confirm } = await run(
      ['tir', 'firewall', 'credential', 'get', '9'],
      mocks,
      { confirm: false }
    );
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining('Show the admin password for admin on firewall')
    );
  });

  it('states no price for a plan without one, and a price without a currency', async () => {
    const startedWith = (plan: NonNullable<TirFirewallApiItem['plan']>) => {
      const mocks = firewallMocks([{ status: 'Stopped' }]);
      mocks.runAction.mockResolvedValueOnce({
        ...FIREWALL,
        plan,
        status: 'Starting'
      });
      return mocks;
    };
    const noPrice = await run(
      ['tir', 'firewall', 'start', '9'],
      startedWith({ ...PLAN, unit_price: null })
    );
    expect(noPrice.stderr).not.toContain('Billed');

    const priced = await run(
      ['tir', 'firewall', 'start', '9'],
      startedWith({ ...PLAN, currency: null })
    );
    expect(priced.stderr).toContain('Billed 12.5 per hour');
  });

  it('shows a firewall the API sends without admin access or a known licence', async () => {
    const mocks = firewallMocks([
      {
        admin_access: null,
        plan: { ...PLAN, service_package: 'XYZ' }
      }
    ]);
    const { stdout } = await run(['tir', 'firewall', 'get', '9'], mocks);
    expect(stdout).toContain('none (the FortiGate UI is closed)');
    expect(stdout).toContain('XYZ');
  });

  it('prints nothing for a create that returned no firewall', () => {
    expect(
      renderTirFirewallResult(
        { action: 'create', items: [], waited: false },
        false
      )
    ).toBe('');
  });

  it('prints help when the group is run without a command', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      await run(['tir', 'firewall']);
      expect(write).toHaveBeenCalledWith(
        expect.stringContaining('Usage: e2ectl tir firewall')
      );
    } finally {
      write.mockRestore();
    }
  });
});
