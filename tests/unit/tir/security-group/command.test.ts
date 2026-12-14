import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError, EXIT_CODES } from '../../../../src/core/errors.js';
import {
  findSshGroup,
  TirSecurityGroupApiClient,
  type TirSecurityGroupClient
} from '../../../../src/tir/security-group/index.js';
import {
  parseRulesFile,
  TirSecurityGroupService
} from '../../../../src/tir/security-group/service.js';
import type { TirSecurityGroupApiItem } from '../../../../src/tir/security-group/types.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const SSH_GROUP: TirSecurityGroupApiItem = {
  attached_services: {
    distributed_job: [],
    distributed_job_v2: [],
    inference_service: [],
    notebook: []
  },
  created_at: '2026-11-02T09:00:00Z',
  description: 'Allows SSH.',
  id: 40,
  inbound_rules_count: 1,
  is_ssh_security_group: true,
  name: 'Default-SSH-Security-Group',
  outbound_rules_count: 1
};

const WEB_GROUP: TirSecurityGroupApiItem = {
  attached_services: {
    distributed_job_v2: [{ id: 77, name: 'slurm-a' }],
    notebook: [
      { id: 5512, kind: 'container', name: 'trainer' },
      { id: 6100, kind: 'vm', name: 'builder' }
    ]
  },
  created_at: '2026-12-01T09:00:00Z',
  created_by: { email: 'acme@example.com' },
  description: null,
  id: 41,
  is_ssh_security_group: false,
  name: 'web',
  rules: [
    {
      cidr_ip: null,
      cidr_subnet: 32,
      description: 'https',
      id: 1,
      network_type: 'any',
      ports: [443],
      protocol: 'TCP',
      protocol_type: 'CustomTCP',
      rule_type: 'inbound'
    },
    {
      cidr_ip: null,
      cidr_subnet: 32,
      description: null,
      id: 2,
      network_type: 'any',
      ports: [],
      protocol: 'All',
      protocol_type: 'AllTraffic',
      rule_type: 'outbound'
    }
  ]
} as TirSecurityGroupApiItem;

const RULES = [
  {
    network_type: 'any',
    ports: [8080],
    protocol_type: 'CustomTCP',
    rule_type: 'inbound'
  },
  { protocol_type: 'AllTraffic', rule_type: 'outbound' }
];

type FakeClient = {
  [Method in keyof TirSecurityGroupClient]: TirSecurityGroupClient[Method] &
    ReturnType<typeof vi.fn>;
};

function fakeClient(
  overrides: Partial<TirSecurityGroupClient> = {}
): FakeClient {
  return {
    createSecurityGroup: vi.fn(() => Promise.resolve(WEB_GROUP)),
    deleteSecurityGroup: vi.fn(() => Promise.resolve()),
    getSecurityGroup: vi.fn((id: number) =>
      id === 40
        ? Promise.resolve(SSH_GROUP)
        : id === 41
          ? Promise.resolve(WEB_GROUP)
          : Promise.reject(
              new AppError('TIR API request failed: Security Group not found', {
                code: 'API_REQUEST_FAILED',
                httpStatus: 404
              })
            )
    ),
    listSecurityGroups: vi.fn(() => Promise.resolve([SSH_GROUP, WEB_GROUP])),
    replaceRules: vi.fn(() => Promise.resolve()),
    updateSecurityGroup: vi.fn(() => Promise.resolve()),
    ...overrides
  } as never;
}

async function createStore(): Promise<ConfigStore> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-security-group-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  return store;
}

async function run(
  client: TirSecurityGroupClient,
  args: string[],
  runtime: Partial<CliRuntime> = {}
): Promise<{ stderr: string; stdout: string }> {
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  await createProgram(
    createTestRuntime({
      createTirSecurityGroupClient: () => client,
      stderr,
      stdout,
      store: await createStore(),
      ...runtime
    })
  ).parseAsync(['node', 'e2ectl', ...args]);
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

async function service(client: TirSecurityGroupClient, rulesText = '') {
  return new TirSecurityGroupService({
    confirm: vi.fn(),
    createTirSecurityGroupClient: () => client,
    isInteractive: false,
    prompt: vi.fn(),
    readText: () => Promise.resolve(rulesText),
    store: await createStore()
  });
}

describe('tir security-group list and get', () => {
  it('lists groups with the default flag and every attachment, never the creator', async () => {
    const { stdout } = await run(fakeClient(), [
      '--json',
      'tir',
      'security-group',
      'list'
    ]);

    const result = JSON.parse(stdout) as { items: unknown[] };
    expect(result.items).toEqual([
      {
        attached: [],
        created_at: '2026-11-02T09:00:00Z',
        default: true,
        description: 'Allows SSH.',
        id: 40,
        inbound_rule_count: 1,
        name: 'Default-SSH-Security-Group',
        outbound_rule_count: 1
      },
      {
        attached: [
          { id: 5512, name: 'trainer', type: 'container' },
          { id: 6100, name: 'builder', type: 'vm' },
          { id: 77, name: 'slurm-a', type: 'training-cluster' }
        ],
        created_at: '2026-12-01T09:00:00Z',
        default: false,
        description: '',
        id: 41,
        inbound_rule_count: 1,
        name: 'web',
        outbound_rule_count: 1
      }
    ]);
    expect(stdout).not.toContain('acme@example.com');
  });

  it('gets one group with its rules', async () => {
    const json = await run(fakeClient(), [
      '--json',
      'tir',
      'security-group',
      'get',
      '41'
    ]);
    expect(JSON.parse(json.stdout)).toMatchObject({
      action: 'get',
      item: {
        id: 41,
        rules: [
          { ports: [443], protocol_type: 'CustomTCP', rule_type: 'inbound' },
          { ports: [], protocol_type: 'AllTraffic', rule_type: 'outbound' }
        ]
      }
    });

    const human = await run(fakeClient(), [
      'tir',
      'security-group',
      'get',
      '41'
    ]);
    expect(human.stdout).toContain('container 5512 (trainer)');
    expect(human.stdout).toContain('CustomTCP');
  });

  it('prints where each rule applies: any, one address, or a vpc address', async () => {
    const group = {
      ...WEB_GROUP,
      rules: [
        WEB_GROUP.rules![0],
        {
          ...WEB_GROUP.rules![0],
          cidr_ip: '203.0.113.7',
          id: 3,
          network_type: 'manual'
        },
        {
          ...WEB_GROUP.rules![0],
          cidr_ip: '10.20.0.5',
          id: 4,
          network_type: 'vpc'
        }
      ]
    } as TirSecurityGroupApiItem;
    const { stdout } = await run(
      fakeClient({ getSecurityGroup: vi.fn(() => Promise.resolve(group)) }),
      ['tir', 'security-group', 'get', '41']
    );

    const rows = stdout.split('\n').filter((line) => line.includes('443'));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/│ any\s+│/);
    expect(rows[1]).toMatch(/│ 203\.0\.113\.7\/32\s+│/);
    expect(rows[2]).toContain('vpc 10.20.0.5/32');
  });

  it('says a missing group was not found', async () => {
    await expect(
      run(fakeClient(), ['tir', 'security-group', 'get', '9'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Security group 9 was not found.'
    });
  });

  it('finds the project SSH group for compute creates', async () => {
    expect(await findSshGroup(fakeClient())).toMatchObject({
      default: true,
      id: 40,
      is_ssh_port_enabled: true
    });
    expect(
      await findSshGroup(
        fakeClient({
          listSecurityGroups: vi.fn(() => Promise.resolve([WEB_GROUP]))
        })
      )
    ).toBeUndefined();
    expect(
      await findSshGroup(
        fakeClient({
          listSecurityGroups: vi.fn(() =>
            Promise.resolve([{ ...SSH_GROUP, is_ssh_port_enabled: false }])
          )
        })
      )
    ).toMatchObject({ id: 40, is_ssh_port_enabled: false });
  });
});

describe('security group rules file', () => {
  it('accepts the rules of get --json as they are', async () => {
    const { stdout } = await run(fakeClient(), [
      '--json',
      'tir',
      'security-group',
      'get',
      '41'
    ]);
    const copied = (JSON.parse(stdout) as { item: { rules: unknown[] } }).item
      .rules;

    expect(parseRulesFile(JSON.stringify(copied))).toEqual([
      {
        cidr_subnet: 32,
        description: 'https',
        network_type: 'any',
        ports: [443],
        protocol_type: 'CustomTCP',
        rule_type: 'inbound'
      },
      {
        cidr_subnet: 32,
        network_type: 'any',
        ports: [],
        protocol_type: 'AllTraffic',
        rule_type: 'outbound'
      }
    ]);
  });

  it('accepts a manual rule with one address', () => {
    expect(
      parseRulesFile(
        JSON.stringify([
          { protocol_type: 'SSH', rule_type: 'inbound' },
          {
            cidr_ip: '203.0.113.7',
            cidr_subnet: 32,
            network_type: 'manual',
            protocol_type: 'AllTraffic',
            rule_type: 'outbound'
          }
        ])
      )
    ).toContainEqual({
      cidr_ip: '203.0.113.7',
      cidr_subnet: 32,
      network_type: 'manual',
      protocol_type: 'AllTraffic',
      rule_type: 'outbound'
    });
  });

  it.each([
    [
      { protocol_type: 'SSH' },
      'Rule 1: rule_type must be inbound or outbound.'
    ],
    [
      { cidr_subnet: null, protocol_type: 'SSH', rule_type: 'inbound' },
      'Rule 1: cidr_subnet must be 32, or left out.'
    ],
    [
      { ports: [25], protocol_type: 'CustomTCP', rule_type: 'inbound' },
      'Rule 1: ports must be a list of 22, 80, 443 or 1024-65535.'
    ],
    [
      {
        cidr_ip: '10.0.0.1',
        network_type: 'vpc',
        protocol_type: 'SSH',
        rule_type: 'inbound'
      },
      'Rule 1: network_type vpc rules can only be written in the console, and --rules-file replaces every rule; change this group there.'
    ],
    [
      { protocol_type: 'AllTraffic', rule_type: 'inbound' },
      'Rule 1: an inbound rule cannot allow AllTraffic.'
    ],
    [
      { network_type: 'manual', protocol_type: 'SSH', rule_type: 'inbound' },
      'Rule 1: cidr_ip is required when network_type is manual.'
    ],
    [
      {
        cidr_ip: '2001:db8::1',
        network_type: 'manual',
        protocol_type: 'SSH',
        rule_type: 'inbound'
      },
      'Rule 1: cidr_ip must be an IPv4 address such as 203.0.113.7.'
    ],
    [
      {
        cidr_ip: '300.1.1.1',
        network_type: 'manual',
        protocol_type: 'SSH',
        rule_type: 'inbound'
      },
      'Rule 1: cidr_ip must be an IPv4 address such as 203.0.113.7.'
    ],
    [
      { port: 22, protocol_type: 'SSH', rule_type: 'inbound' },
      'Rule 1: unknown field "port". Use cidr_ip, cidr_subnet, description, network_type, ports, protocol_type, rule_type.'
    ]
  ])('refuses %j with the rule number', (rule, message) => {
    expect(() =>
      parseRulesFile(
        JSON.stringify([
          rule,
          { protocol_type: 'AllTraffic', rule_type: 'outbound' }
        ])
      )
    ).toThrow(expect.objectContaining({ exitCode: 2, message }) as Error);
  });

  it.each(
    ['inbound', 'outbound'].flatMap((ruleType) =>
      ['CustomTCP', 'CustomUDP'].flatMap((protocolType) => [
        { protocol_type: protocolType, rule_type: ruleType },
        { ports: [], protocol_type: protocolType, rule_type: ruleType }
      ])
    )
  )('refuses %j with no ports', (rule) => {
    expect(() =>
      parseRulesFile(
        JSON.stringify([
          { protocol_type: 'SSH', rule_type: 'inbound' },
          { protocol_type: 'AllTraffic', rule_type: 'outbound' },
          rule
        ])
      )
    ).toThrow(
      expect.objectContaining({
        exitCode: 2,
        message:
          'Rule 3: ports needs at least one port: 22, 80, 443 or 1024-65535.'
      }) as Error
    );
  });

  it('lets an SSH rule leave its ports out', () => {
    expect(
      parseRulesFile(
        JSON.stringify([
          { protocol_type: 'SSH', rule_type: 'inbound' },
          { protocol_type: 'AllTraffic', rule_type: 'outbound' }
        ])
      )
    ).toEqual([
      { network_type: 'any', protocol_type: 'SSH', rule_type: 'inbound' },
      {
        network_type: 'any',
        protocol_type: 'AllTraffic',
        rule_type: 'outbound'
      }
    ]);
  });

  it('needs one inbound and one outbound rule, in a JSON array', () => {
    expect(() =>
      parseRulesFile(
        JSON.stringify([{ protocol_type: 'SSH', rule_type: 'inbound' }])
      )
    ).toThrow('Give at least one inbound and one outbound rule.');
    expect(() => parseRulesFile('{')).toThrow(
      'The rules file is not valid JSON.'
    );
    expect(() => parseRulesFile('[]')).toThrow(
      'The rules file must be a JSON array of rules.'
    );
  });
});

describe('tir security-group create', () => {
  it('names the single-host limit in create help', () => {
    const program = createProgram(createTestRuntime());
    const tir = program.commands.find((command) => command.name() === 'tir');
    const group = tir?.commands.find(
      (command) => command.name() === 'security-group'
    );
    const create = group?.commands.find(
      (command) => command.name() === 'create'
    );

    expect(create?.helpInformation().replaceAll(/\s+/g, ' ')).toContain(
      'The platform allows single hosts only; a rule for a whole subnet is not possible yet.'
    );
  });

  it('sends the name, description and checked rules', async () => {
    const client = fakeClient();
    const result = await (
      await service(client, JSON.stringify(RULES))
    ).create({
      description: 'web ports',
      name: 'web',
      rulesFile: 'rules.json'
    });

    expect(client.createSecurityGroup).toHaveBeenCalledWith({
      description: 'web ports',
      name: 'web',
      rules: [
        {
          network_type: 'any',
          ports: [8080],
          protocol_type: 'CustomTCP',
          rule_type: 'inbound'
        },
        {
          network_type: 'any',
          protocol_type: 'AllTraffic',
          rule_type: 'outbound'
        }
      ]
    });
    expect(result).toMatchObject({
      action: 'create',
      items: [{ id: 41 }],
      waited: false
    });
  });

  it('refuses a bad name locally and maps a taken name', async () => {
    const client = fakeClient({
      createSecurityGroup: vi.fn(() =>
        Promise.reject(
          new AppError(
            'TIR API request failed: name: Security group name already exists',
            {
              apiErrors: { name: ['Security group name already exists'] },
              code: 'API_REQUEST_FAILED',
              httpStatus: 400
            }
          )
        )
      )
    });
    const groups = await service(client, JSON.stringify(RULES));

    await expect(
      groups.create({ name: 'web site', rulesFile: 'r.json' })
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    await expect(
      groups.create({ name: 'web', rulesFile: 'r.json' })
    ).rejects.toMatchObject({
      code: 'TIR_SECURITY_GROUP_NAME_TAKEN',
      exitCode: 1
    });
  });
});

describe('tir security-group update', () => {
  it('names the single-host limit in update help', () => {
    const program = createProgram(createTestRuntime());
    const tir = program.commands.find((command) => command.name() === 'tir');
    const group = tir?.commands.find(
      (command) => command.name() === 'security-group'
    );
    const update = group?.commands.find(
      (command) => command.name() === 'update'
    );

    expect(update?.helpInformation().replaceAll(/\s+/g, ' ')).toContain(
      'The platform allows single hosts only; a rule for a whole subnet is not possible yet.'
    );
  });

  it('needs something to change', async () => {
    await expect(
      (await service(fakeClient())).update('41', {})
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
  });

  it('writes nothing when the name and description are already set', async () => {
    const client = fakeClient();
    const result = await (
      await service(client)
    ).update('41', { description: '', name: 'web' });

    expect(result).toMatchObject({ changed: false, security_group_id: 41 });
    expect(client.updateSecurityGroup).not.toHaveBeenCalled();
  });

  it('checks a new name against the list, because a rename is not checked', async () => {
    const client = fakeClient();

    await expect(
      (await service(client)).update('41', {
        name: 'Default-SSH-Security-Group'
      })
    ).rejects.toMatchObject({ code: 'TIR_SECURITY_GROUP_NAME_TAKEN' });
    expect(client.updateSecurityGroup).not.toHaveBeenCalled();
  });

  it('renames and replaces rules, re-reads the group and warns about the background update', async () => {
    const client = fakeClient();
    const result = await (
      await service(client, JSON.stringify(RULES))
    ).update('41', { name: 'web2', rulesFile: 'rules.json' });

    expect(client.updateSecurityGroup).toHaveBeenCalledWith(41, {
      name: 'web2'
    });
    expect(client.replaceRules).toHaveBeenCalledWith(41, expect.any(Array));
    expect(result).toMatchObject({
      action: 'update',
      changed: true,
      security_group_id: 41,
      waited: false,
      warnings: ['Rules saved; attached resources update in the background.']
    });
  });

  it('writes the rules before the name, so a refused rules write renames nothing', async () => {
    const refused = new AppError('TIR API request failed: cidr_ip invalid', {
      code: 'API_REQUEST_FAILED',
      httpStatus: 400
    });
    const client = fakeClient({
      replaceRules: vi.fn(() => Promise.reject(refused))
    });

    await expect(
      (await service(client, JSON.stringify(RULES))).update('41', {
        name: 'web2',
        rulesFile: 'rules.json'
      })
    ).rejects.toBe(refused);
    expect(client.updateSecurityGroup).not.toHaveBeenCalled();
  });

  it('names the saved rules when the rename after them fails', async () => {
    const client = fakeClient({
      updateSecurityGroup: vi.fn(() =>
        Promise.reject(
          new AppError('TIR API request failed', {
            code: 'API_REQUEST_FAILED',
            httpStatus: 500
          })
        )
      )
    });

    await expect(
      (await service(client, JSON.stringify(RULES))).update('41', {
        name: 'web2',
        rulesFile: 'rules.json'
      })
    ).rejects.toMatchObject({ doneIds: [41], exitCode: EXIT_CODES.general });
    expect(client.replaceRules).toHaveBeenCalledTimes(1);
  });

  it('names the saved rules when the re-read after them fails', async () => {
    const client = fakeClient({
      getSecurityGroup: vi
        .fn()
        .mockResolvedValueOnce(WEB_GROUP)
        .mockRejectedValueOnce(
          new AppError('TIR API request failed', {
            code: 'API_REQUEST_FAILED',
            exitCode: EXIT_CODES.network
          })
        )
    });

    await expect(
      (await service(client, JSON.stringify(RULES))).update('41', {
        rulesFile: 'rules.json'
      })
    ).rejects.toMatchObject({ doneIds: [41], exitCode: EXIT_CODES.general });
    expect(client.replaceRules).toHaveBeenCalledTimes(1);
  });

  it('names the saved rename when the re-read after it fails', async () => {
    const client = fakeClient({
      getSecurityGroup: vi
        .fn()
        .mockResolvedValueOnce(WEB_GROUP)
        .mockRejectedValueOnce(
          new AppError('TIR API request failed', {
            code: 'API_REQUEST_FAILED',
            exitCode: EXIT_CODES.network
          })
        )
    });

    await expect(
      (await service(client)).update('41', { name: 'web2' })
    ).rejects.toMatchObject({ doneIds: [41], exitCode: EXIT_CODES.general });
    expect(client.updateSecurityGroup).toHaveBeenCalledWith(41, {
      name: 'web2'
    });
  });

  it('refuses to change the default SSH group', async () => {
    await expect(
      (await service(fakeClient())).update('40', { name: 'mine' })
    ).rejects.toMatchObject({
      code: 'TIR_SECURITY_GROUP_DEFAULT',
      exitCode: 1
    });
  });
});

describe('tir security-group delete', () => {
  it('names every attachment in the question and cancels on a wrong typed name', async () => {
    const prompt = vi.fn(() => Promise.resolve('we'));
    const client = fakeClient();
    const { stdout } = await run(
      client,
      ['tir', 'security-group', 'delete', '41'],
      { isInteractive: true, prompt }
    );

    expect(prompt).toHaveBeenCalledWith(
      'Delete security group 41 (web)? It is attached to container 5512 (trainer), vm 6100 (builder), training-cluster 77 (slurm-a).\nType the security group name to confirm (web): '
    );
    expect(stdout).toBe('Deletion cancelled.\n');
    expect(client.deleteSecurityGroup).not.toHaveBeenCalled();
  });

  it('deletes once the security group name is typed', async () => {
    const client = fakeClient();
    await run(client, ['tir', 'security-group', 'delete', '41'], {
      isInteractive: true,
      prompt: () => Promise.resolve('web')
    });
    expect(client.deleteSecurityGroup).toHaveBeenCalledWith(41);
  });

  it('needs --force without a terminal', async () => {
    const client = fakeClient();
    await expect(
      run(client, ['tir', 'security-group', 'delete', '41'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(client.deleteSecurityGroup).not.toHaveBeenCalled();
  });

  it('refuses the default group and explains the SSH refusal', async () => {
    await expect(
      run(fakeClient(), ['tir', 'security-group', 'delete', '40', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_SECURITY_GROUP_DEFAULT' });

    const client = fakeClient({
      deleteSecurityGroup: vi.fn(() =>
        Promise.reject(
          new AppError('TIR API request failed', {
            apiErrors:
              'This security group is the only one attached to a service with SSH enabled and cannot be deleted, as at least one security group must remain attached when SSH is enabled.',
            code: 'API_REQUEST_FAILED',
            httpStatus: 400
          })
        )
      )
    });
    await expect(
      run(client, ['tir', 'security-group', 'delete', '41', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_SECURITY_GROUP_IN_USE',
      exitCode: 1,
      message:
        'Security group 41 is the only group on a resource with SSH enabled.'
    });
  });
});

describe('TirSecurityGroupApiClient', () => {
  it('replaces rules with a bare array on their own route', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirSecurityGroupApiClient(transport);
    await client.replaceRules(41, [
      { protocol_type: 'SSH', rule_type: 'inbound' }
    ]);
    await client.updateSecurityGroup(41, { name: 'web2' });
    await client.listSecurityGroups();
    await client.deleteSecurityGroup(41);

    expect(calls).toEqual([
      {
        method: 'REQUEST',
        options: {
          body: [{ protocol_type: 'SSH', rule_type: 'inbound' }],
          method: 'PUT',
          path: '/security_groups/41/rules/'
        }
      },
      {
        method: 'REQUEST',
        options: {
          body: { name: 'web2' },
          method: 'PUT',
          path: '/security_groups/41/'
        }
      },
      { method: 'GET', options: undefined, path: '/security_groups/' },
      { method: 'DELETE', options: undefined, path: '/security_groups/41/' }
    ]);
  });
});
