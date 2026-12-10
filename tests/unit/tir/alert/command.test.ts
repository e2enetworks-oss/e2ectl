import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError } from '../../../../src/core/errors.js';
import type { Mock } from 'vitest';

import type { TirAlertClient } from '../../../../src/tir/alert/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

const ALERT_ROW = {
  attached_resources: [{ id: 5512, name: 'trainer' }],
  created_at: '2026-12-01T10:00:00Z',
  created_by: { email: 'owner@example.com', name: 'Owner' },
  evaluate_for: '5m',
  id: 14,
  location: 'Delhi',
  location_key: 'Delhi',
  metric_type: 'Ephemeral Storage',
  metric_type_key: 'ephermal_storage',
  metric_type_unit: '%',
  monitoring_groups: [{ id: 3, name: 'oncall' }],
  name: 'disk-full',
  operator: 'Greater Than',
  operator_key: '>',
  resource_type: 'Instance',
  resource_type_key: 'notebook',
  severity: 'Critical',
  severity_key: 'Critical',
  threshold_value: 90
};

const ALERT_ITEM = {
  attached: [{ id: 5512, name: 'trainer' }],
  created_at: '2026-12-01T10:00:00Z',
  duration: '5m',
  group_ids: [3],
  id: 14,
  location: 'Delhi',
  metric: 'ephemeral_storage',
  name: 'disk-full',
  operator: '>',
  resource_type: 'container',
  severity: 'critical',
  threshold: 90,
  unit: '%'
};

const MEMBERS = [
  {
    id: 41,
    team_member: {
      iam_user: { added_user: { email: 'Ops@Example.com', name: 'Ops' } }
    }
  },
  {
    id: 42,
    team_member: {
      iam_user: { added_user: { email: 'dev@example.com', name: 'Dev' } }
    }
  }
];

// Spies as properties, so assertions can name them.
type FakeClient = { [K in keyof TirAlertClient]: Mock<TirAlertClient[K]> };

function fakeClient(overrides: Partial<TirAlertClient> = {}): FakeClient {
  const unexpected = (): never => {
    throw new Error('unexpected call');
  };
  return {
    createAlert: vi.fn(unexpected),
    createGroup: vi.fn(unexpected),
    deleteAlert: vi.fn(unexpected),
    getAlert: vi.fn(unexpected),
    getGroup: vi.fn(unexpected),
    listAlerts: vi.fn(unexpected),
    listGroups: vi.fn(unexpected),
    listProjectMembers: vi.fn(unexpected),
    testSlack: vi.fn(unexpected),
    updateAlert: vi.fn(unexpected),
    updateGroup: vi.fn(unexpected),
    ...overrides
  } as FakeClient;
}

async function run(
  client: TirAlertClient,
  args: string[]
): Promise<{ stderr: string; stdout: string }> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-alert-command-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  const program = createProgram(
    createTestRuntime({
      createTirAlertClient: () => client,
      stderr,
      stdout,
      store
    })
  );

  await program.parseAsync(['node', 'e2ectl', ...args]);
  return { stderr: stderr.buffer, stdout: stdout.buffer };
}

function apiError(httpStatus: number, apiErrors: unknown): AppError {
  return new AppError('TIR API request failed: refused', {
    apiErrors,
    code: 'API_REQUEST_FAILED',
    httpStatus
  });
}

describe('tir alert', () => {
  it('lists rules from the *_key fields, filtered by the API resource type', async () => {
    const listAlerts = vi.fn(() => Promise.resolve([ALERT_ROW]));
    const { stdout } = await run(fakeClient({ listAlerts }), [
      '--json',
      'tir',
      'alert',
      'list',
      '--resource-type',
      'training-cluster'
    ]);

    expect(listAlerts).toHaveBeenCalledWith('distributed_job_v2');
    expect(JSON.parse(stdout)).toEqual({ action: 'list', items: [ALERT_ITEM] });
    expect(stdout).not.toContain('owner@example.com');
  });

  it('prints a training-cluster rule under the CLI name', async () => {
    const row = { ...ALERT_ROW, resource_type_key: 'distributed_job_v2' };
    const { stdout } = await run(
      fakeClient({ getAlert: () => Promise.resolve(row) }),
      ['--json', 'tir', 'alert', 'get', '14']
    );

    expect(JSON.parse(stdout)).toMatchObject({
      action: 'get',
      item: { resource_type: 'training-cluster' }
    });
  });

  it('creates a rule with the API spellings and the default duration', async () => {
    const createAlert = vi.fn(() => Promise.resolve(ALERT_ROW));
    const { stdout } = await run(fakeClient({ createAlert }), [
      '--json',
      'tir',
      'alert',
      'create',
      '--name',
      'disk-full',
      '--resource-type',
      'container',
      '--metric',
      'ephemeral_storage',
      '--operator',
      '>',
      '--threshold',
      '90',
      '--severity',
      'critical',
      '--group-id',
      '3',
      '--group-id',
      '4'
    ]);

    expect(createAlert).toHaveBeenCalledWith({
      evaluate_for: '5m',
      metric_type: 'ephermal_storage',
      monitoring_group_ids: [3, 4],
      name: 'disk-full',
      operator: '>',
      resource_type: 'notebook',
      severity: 'Critical',
      threshold_value: 90
    });
    expect(JSON.parse(stdout)).toEqual({
      action: 'create',
      items: [ALERT_ITEM],
      waited: false
    });
  });

  it('sends a fixed-condition metric without operator or threshold', async () => {
    const createAlert = vi.fn(() => Promise.resolve(ALERT_ROW));
    await run(fakeClient({ createAlert }), [
      'tir',
      'alert',
      'create',
      '--name',
      'xid',
      '--resource-type',
      'training-cluster',
      '--metric',
      'xid_error',
      '--severity',
      'warning',
      '--group-id',
      '3'
    ]);

    expect(createAlert).toHaveBeenCalledWith({
      evaluate_for: '5m',
      metric_type: 'xid_error',
      monitoring_group_ids: [3],
      name: 'xid',
      resource_type: 'distributed_job_v2',
      severity: 'Warning'
    });
  });

  it.each([
    [['--metric', 'xid_error', '--operator', '>'], 'fixed condition'],
    [['--metric', 'cpu', '--threshold', '80'], 'needs --operator'],
    [['--metric', 'cpu', '--operator', '>', '--threshold', '120'], '0 to 100'],
    [
      ['--metric', 'disk_usage', '--operator', '>', '--threshold', '8'],
      'not offered'
    ],
    [
      ['--metric', 'cpu', '--operator', '>', '--threshold', 'hot'],
      'not a number'
    ],
    [
      [
        '--metric',
        'cpu',
        '--operator',
        '>',
        '--threshold',
        '8',
        '--duration',
        '5 minutes'
      ],
      'Duration'
    ]
  ])('refuses %j before any call', async (extra, text) => {
    const client = fakeClient();
    await expect(
      run(client, [
        'tir',
        'alert',
        'create',
        '--name',
        'rule',
        '--resource-type',
        'training-cluster',
        '--severity',
        'info',
        '--group-id',
        '3',
        ...extra
      ])
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: expect.stringContaining(text) as unknown
    });
    expect(client.createAlert).not.toHaveBeenCalled();
  });

  it('refuses a bad name, a zero id and a repeated group id', async () => {
    const base = ['tir', 'alert', 'create', '--resource-type', 'vm'];
    const rest = [
      '--metric',
      'cpu',
      '--operator',
      '>',
      '--threshold',
      '8',
      '--severity',
      'info'
    ];

    await expect(
      run(fakeClient(), [...base, '--name', 'bad-', ...rest, '--group-id', '3'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      run(fakeClient(), [...base, '--name', 'ok', ...rest, '--group-id', '0'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      run(fakeClient(), [
        ...base,
        '--name',
        'ok',
        ...rest,
        '--group-id',
        '3',
        '--group-id',
        '3'
      ])
    ).rejects.toMatchObject({ code: 'DUPLICATE_ID', exitCode: 2 });
    await expect(
      run(fakeClient(), ['tir', 'alert', 'get', 'abc'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('gives a taken name and unknown groups their own codes', async () => {
    const taken = apiError(400, {
      name: ['Alert with the same name already exists in the project.']
    });
    const badGroups = apiError(400, {
      monitoring_group_ids: [
        'One or more monitoring groups are invalid for this project.'
      ]
    });
    const args = [
      'tir',
      'alert',
      'create',
      '--name',
      'rule',
      '--resource-type',
      'vm',
      '--metric',
      'cpu',
      '--operator',
      '>',
      '--threshold',
      '80',
      '--severity',
      'info',
      '--group-id',
      '3'
    ];

    await expect(
      run(fakeClient({ createAlert: () => Promise.reject(taken) }), args)
    ).rejects.toMatchObject({ code: 'TIR_ALERT_NAME_TAKEN', exitCode: 1 });
    await expect(
      run(fakeClient({ createAlert: () => Promise.reject(badGroups) }), args)
    ).rejects.toMatchObject({
      code: 'TIR_ALERT_GROUP_INVALID',
      suggestion: expect.stringContaining('alert group list') as unknown
    });
  });

  it('turns a 404 into TIR_NOT_FOUND', async () => {
    const missing = apiError(404, 'Alert not found.');

    await expect(
      run(fakeClient({ getAlert: () => Promise.reject(missing) }), [
        'tir',
        'alert',
        'get',
        '99'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Alert 99 was not found in this project and location.'
    });
  });

  it('sends only what changed and re-reads nothing extra', async () => {
    const updateAlert = vi.fn(() =>
      Promise.resolve({ ...ALERT_ROW, threshold_value: 95 })
    );
    const { stdout } = await run(
      fakeClient({ getAlert: () => Promise.resolve(ALERT_ROW), updateAlert }),
      [
        '--json',
        'tir',
        'alert',
        'update',
        '14',
        '--name',
        'disk-full',
        '--threshold',
        '95',
        '--severity',
        'critical',
        '--group-id',
        '3'
      ]
    );

    expect(updateAlert).toHaveBeenCalledWith(14, { threshold_value: 95 });
    expect(JSON.parse(stdout)).toEqual({
      action: 'update',
      alert_id: 14,
      changed: true,
      item: { ...ALERT_ITEM, threshold: 95 },
      waited: false
    });
  });

  it('makes no call when nothing differs and says so on stderr', async () => {
    const client = fakeClient({ getAlert: () => Promise.resolve(ALERT_ROW) });
    const { stderr, stdout } = await run(client, [
      '--json',
      'tir',
      'alert',
      'update',
      '14',
      '--metric',
      'ephemeral_storage',
      '--duration',
      '5m'
    ]);

    expect(client.updateAlert).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toMatchObject({
      changed: false,
      item: ALERT_ITEM
    });
    expect(stderr).toContain('Nothing changed');
  });

  it.each([
    [
      'xid_error',
      {
        metric_type_key: 'xid_error',
        operator_key: '!=',
        resource_type_key: 'distributed_job_v2',
        threshold_value: 0
      },
      []
    ],
    [
      'gpu_power',
      {
        metric_type_key: 'gpu_power',
        metric_type_unit: 'W',
        threshold_value: 300
      },
      ['--threshold', '50']
    ]
  ])(
    'refuses a new metric from %s without a full condition',
    async (_from, stored, extra) => {
      const client = fakeClient({
        getAlert: () => Promise.resolve({ ...ALERT_ROW, ...stored })
      });
      await expect(
        run(client, [
          'tir',
          'alert',
          'update',
          '14',
          '--metric',
          'cpu',
          ...extra
        ])
      ).rejects.toMatchObject({
        code: 'USAGE',
        exitCode: 2,
        message: 'Metric cpu needs --operator and --threshold.'
      });
      expect(client.updateAlert).not.toHaveBeenCalled();
    }
  );

  it('sends the metric with its condition', async () => {
    const updateAlert = vi.fn(() =>
      Promise.resolve({ ...ALERT_ROW, metric_type_key: 'cpu' })
    );
    await run(
      fakeClient({
        getAlert: () =>
          Promise.resolve({
            ...ALERT_ROW,
            metric_type_key: 'gpu_power',
            operator_key: '>=',
            threshold_value: 300
          }),
        updateAlert
      }),
      [
        'tir',
        'alert',
        'update',
        '14',
        '--metric',
        'cpu',
        '--operator',
        '>',
        '--threshold',
        '80'
      ]
    );

    expect(updateAlert).toHaveBeenCalledWith(14, {
      metric_type: 'cpu',
      operator: '>',
      threshold_value: 80
    });
  });

  it('sends a condition equal to the stored one when the metric changes', async () => {
    const stored = {
      ...ALERT_ROW,
      metric_type_key: 'gpu_power',
      metric_type_unit: 'W',
      operator_key: '>',
      threshold_value: 300
    };
    const update = ['tir', 'alert', 'update', '14', '--metric', 'cpu'];
    const refused = fakeClient({ getAlert: () => Promise.resolve(stored) });
    await expect(
      run(refused, [...update, '--operator', '>', '--threshold', '300'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(refused.updateAlert).not.toHaveBeenCalled();

    const updateAlert = vi.fn(() =>
      Promise.resolve({ ...ALERT_ROW, metric_type_key: 'cpu' })
    );
    await run(
      fakeClient({ getAlert: () => Promise.resolve(stored), updateAlert }),
      [...update, '--operator', '>', '--threshold', '80']
    );

    expect(updateAlert).toHaveBeenCalledWith(14, {
      metric_type: 'cpu',
      operator: '>',
      threshold_value: 80
    });
  });

  it('changes to a fixed-condition metric without a condition', async () => {
    const training = {
      ...ALERT_ROW,
      metric_type_key: 'cpu',
      resource_type_key: 'distributed_job_v2'
    };
    const updateAlert = vi.fn(() =>
      Promise.resolve({ ...training, metric_type_key: 'xid_error' })
    );
    await run(
      fakeClient({ getAlert: () => Promise.resolve(training), updateAlert }),
      ['tir', 'alert', 'update', '14', '--metric', 'xid_error']
    );

    expect(updateAlert).toHaveBeenCalledWith(14, { metric_type: 'xid_error' });
  });

  it('refuses an update with no flags', async () => {
    await expect(
      run(fakeClient(), ['tir', 'alert', 'update', '14'])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
  });

  it('asks before delete and needs --force without a terminal', async () => {
    const client = fakeClient();
    await expect(
      run(client, ['tir', 'alert', 'delete', '14'])
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(client.deleteAlert).not.toHaveBeenCalled();

    const deleteAlert = vi.fn(() => Promise.resolve());
    const { stdout } = await run(fakeClient({ deleteAlert }), [
      '--json',
      'tir',
      'alert',
      'delete',
      '14',
      '--force'
    ]);
    expect(deleteAlert).toHaveBeenCalledWith(14);
    expect(JSON.parse(stdout)).toEqual({
      action: 'delete',
      alert_id: 14,
      cancelled: false,
      waited: false
    });
  });
});

describe('tir alert group', () => {
  const EMAIL_GROUP = {
    alerts: [{ id: 14, name: 'disk-full' }],
    config: {},
    contact_point_type: 'email',
    description: 'Night shift',
    id: 3,
    members: [{ id: 41, team_member: {} }],
    name: 'oncall'
  };

  it('resolves member emails to project member row ids', async () => {
    const { members: _members, ...listRow } = EMAIL_GROUP;
    const createGroup = vi.fn(() =>
      Promise.resolve({ ...listRow, member_ids: [41] })
    );
    const listProjectMembers = vi.fn(() => Promise.resolve(MEMBERS));
    const { stdout } = await run(
      fakeClient({ createGroup, listProjectMembers }),
      [
        '--json',
        'tir',
        'alert',
        'group',
        'create',
        '--name',
        'oncall',
        '--type',
        'email',
        '--member-email',
        'ops@example.com'
      ]
    );

    expect(listProjectMembers).toHaveBeenCalledWith('2');
    expect(createGroup).toHaveBeenCalledWith({
      contact_point_type: 'email',
      member_ids: [41],
      name: 'oncall'
    });
    expect(JSON.parse(stdout)).toEqual({
      action: 'group-create',
      items: [
        {
          alert_ids: [14],
          description: 'Night shift',
          id: 3,
          member_ids: [41],
          name: 'oncall',
          type: 'email',
          url_host: null
        }
      ],
      waited: false
    });
    expect(stdout).not.toContain('example.com');
  });

  it('refuses an email that is not a project member', async () => {
    const client = fakeClient({
      listProjectMembers: () => Promise.resolve(MEMBERS)
    });
    await expect(
      run(client, [
        'tir',
        'alert',
        'group',
        'create',
        '--name',
        'oncall',
        '--type',
        'email',
        '--member-email',
        'stranger@example.com'
      ])
    ).rejects.toMatchObject({
      exitCode: 1,
      message: 'stranger@example.com is not a member of project 2.'
    });
    expect(client.createGroup).not.toHaveBeenCalled();
  });

  it('explains a member list the role cannot read', async () => {
    const forbidden = new AppError(
      'Your TIR role or policy does not allow this.',
      {
        code: 'TIR_FORBIDDEN',
        httpStatus: 403
      }
    );
    await expect(
      run(fakeClient({ listProjectMembers: () => Promise.reject(forbidden) }), [
        'tir',
        'alert',
        'group',
        'create',
        '--name',
        'oncall',
        '--type',
        'email',
        '--member-email',
        'ops@example.com'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_FORBIDDEN',
      message: "Your role cannot read this project's member list.",
      suggestion: 'Ask a project Owner or Admin to create the group.'
    });
  });

  it('sends a Slack group as a webhook config and checks the URL first', async () => {
    const createGroup = vi.fn(() =>
      Promise.resolve({
        config: { mode: 'webhook' },
        contact_point_type: 'slack',
        id: 4,
        member_ids: [],
        name: 'chat'
      })
    );
    await run(fakeClient({ createGroup }), [
      'tir',
      'alert',
      'group',
      'create',
      '--name',
      'chat',
      '--type',
      'slack',
      '--url',
      'https://hooks.slack.com/services/T000/B000/abc'
    ]);
    expect(createGroup).toHaveBeenCalledWith({
      config: {
        mode: 'webhook',
        webhook_url: 'https://hooks.slack.com/services/T000/B000/abc'
      },
      contact_point_type: 'slack',
      name: 'chat'
    });

    await expect(
      run(fakeClient(), [
        'tir',
        'alert',
        'group',
        'create',
        '--name',
        'chat',
        '--type',
        'slack',
        '--url',
        'https://example.com/hook'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    await expect(
      run(fakeClient(), [
        'tir',
        'alert',
        'group',
        'create',
        '--name',
        'chat',
        '--type',
        'email'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
  });

  it('shows only the host of an old webhook group, never its headers', async () => {
    const webhook = {
      alerts: [],
      config: {
        headers: { Authorization: 'Bearer hidden-value' },
        url: 'https://hooks.example.test/path/secret-part'
      },
      contact_point_type: 'webhook',
      id: 5,
      member_ids: [],
      name: 'legacy'
    };
    const client = fakeClient({ listGroups: () => Promise.resolve([webhook]) });

    for (const args of [
      ['--json', 'tir', 'alert', 'group', 'list'],
      ['tir', 'alert', 'group', 'list']
    ]) {
      const { stdout } = await run(client, args);
      expect(stdout).toContain('hooks.example.test');
      expect(stdout).not.toContain('secret-part');
      expect(stdout).not.toContain('hidden-value');
    }
  });

  it('updates an email group with only what changed and re-reads it', async () => {
    // The PUT reply holds the old members; only a GET shows the new ones.
    const updateGroup = vi.fn(() => Promise.resolve(EMAIL_GROUP));
    const getGroup = vi
      .fn()
      .mockResolvedValueOnce(EMAIL_GROUP)
      .mockResolvedValueOnce({
        ...EMAIL_GROUP,
        members: [
          { id: 41, team_member: {} },
          { id: 42, team_member: {} }
        ]
      });
    const client = fakeClient({
      getGroup,
      listProjectMembers: () => Promise.resolve(MEMBERS),
      updateGroup
    });
    const { stdout } = await run(client, [
      '--json',
      'tir',
      'alert',
      'group',
      'update',
      '3',
      '--name',
      'oncall',
      '--member-email',
      'ops@example.com',
      '--member-email',
      'dev@example.com'
    ]);

    expect(updateGroup).toHaveBeenCalledWith(3, { member_ids: [41, 42] });
    expect(getGroup).toHaveBeenCalledTimes(2);
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'group-update',
      alert_group_id: 3,
      changed: true,
      item: { member_ids: [41, 42] }
    });
  });

  it('makes no group call when nothing differs and says so on stderr', async () => {
    const client = fakeClient({ getGroup: () => Promise.resolve(EMAIL_GROUP) });
    const { stderr, stdout } = await run(client, [
      '--json',
      'tir',
      'alert',
      'group',
      'update',
      '3',
      '--name',
      'oncall'
    ]);

    expect(client.updateGroup).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'group-update',
      alert_group_id: 3,
      changed: false,
      item: { id: 3, member_ids: [41], name: 'oncall' }
    });
    expect(stderr).toContain('Nothing changed');
  });

  it('refuses flags that do not fit the group type', async () => {
    const client = fakeClient({ getGroup: () => Promise.resolve(EMAIL_GROUP) });
    await expect(
      run(client, [
        'tir',
        'alert',
        'group',
        'update',
        '3',
        '--url',
        'https://hooks.slack.com/services/T000/B000/abc'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    expect(client.updateGroup).not.toHaveBeenCalled();

    const webhook = fakeClient({
      getGroup: () =>
        Promise.resolve({ ...EMAIL_GROUP, contact_point_type: 'webhook' })
    });
    await expect(
      run(webhook, ['tir', 'alert', 'group', 'update', '3', '--name', 'hook'])
    ).rejects.toMatchObject({
      code: 'TIR_ALERT_GROUP_INVALID',
      exitCode: 1,
      message: 'Group 3 sends to a webhook, which the CLI cannot change.'
    });
    expect(webhook.updateGroup).not.toHaveBeenCalled();
  });
});

describe('tir alert group test', () => {
  it('sends a sample alert through a bot token read from a file', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'tir-alert-')), 'token');
    writeFileSync(path, 'xoxb-1111-2222-abcdef\n');
    const testSlack = vi.fn(() =>
      Promise.resolve({ response: { ok: true }, status_code: 200 })
    );
    const human = await run(fakeClient({ testSlack }), [
      'tir',
      'alert',
      'group',
      'test',
      '--slack-token-file',
      path,
      '--channel-id',
      'C0123456789'
    ]);
    expect(testSlack).toHaveBeenCalledWith({
      channel_id: 'C0123456789',
      mode: 'token',
      token: 'xoxb-1111-2222-abcdef'
    });
    expect(human.stdout).toBe('Slack accepted the test message (bot token).\n');

    const json = await run(fakeClient({ testSlack }), [
      '--json',
      'tir',
      'alert',
      'group',
      'test',
      '--url',
      'https://hooks.slack.com/services/T000/B000/abc'
    ]);
    expect(JSON.parse(json.stdout)).toEqual({
      action: 'group-test',
      mode: 'webhook',
      status_code: 200
    });
    expect(json.stdout).not.toContain('hooks.slack.com');
  });

  it('prints the webhook mode in words', async () => {
    const { stdout } = await run(
      fakeClient({
        testSlack: vi.fn(() => Promise.resolve({ status_code: 200 }))
      }),
      [
        'tir',
        'alert',
        'group',
        'test',
        '--url',
        'https://hooks.slack.com/services/T000/B000/abc'
      ]
    );
    expect(stdout).toBe('Slack accepted the test message (webhook).\n');
  });
});
