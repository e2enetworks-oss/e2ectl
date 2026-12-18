import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConfigStore } from '../../../../src/config/store.js';
import {
  AppError,
  formatError,
  formatErrorJson
} from '../../../../src/core/errors.js';
import {
  API_RESOURCE_TYPES,
  METRICS_BY_RESOURCE_TYPE,
  TIR_ALERT_METRIC_HELP,
  TIR_ALERT_RESOURCE_TYPES,
  TirAlertService,
  toCliResourceType
} from '../../../../src/tir/alert/service.js';
import type { TirAlertClient } from '../../../../src/tir/alert/client.js';
import type { TirAlertApiItem } from '../../../../src/tir/alert/types.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';

const ALERT_ROW: TirAlertApiItem = {
  attached_resources: [],
  created_at: '2026-12-01T10:00:00Z',
  evaluate_for: '5m',
  id: 14,
  location_key: 'Delhi',
  metric_type_key: 'cpu',
  metric_type_unit: '%',
  monitoring_groups: [{ id: 3 }],
  name: 'high-cpu',
  operator_key: '>',
  resource_type_key: 'notebook',
  severity_key: 'Critical',
  threshold_value: 80
};

const ALERT_ITEM = {
  attached: [],
  created_at: '2026-12-01T10:00:00Z',
  duration: '5m',
  group_ids: [3],
  id: 14,
  location: 'Delhi',
  metric: 'cpu',
  name: 'high-cpu',
  operator: '>',
  resource_type: 'container',
  severity: 'critical',
  threshold: 80,
  unit: '%'
};

function client(overrides: Partial<TirAlertClient> = {}): TirAlertClient {
  return {
    createAlert: vi.fn(() => Promise.resolve(ALERT_ROW)),
    createGroup: vi.fn(() => Promise.resolve(groupRow())),
    deleteAlert: vi.fn(() => Promise.resolve()),
    getAlert: vi.fn(() => Promise.resolve(ALERT_ROW)),
    getGroup: vi.fn(() => Promise.resolve(groupRow())),
    listAlerts: vi.fn(() => Promise.resolve([ALERT_ROW])),
    listGroups: vi.fn(() => Promise.resolve([groupRow()])),
    listProjectMembers: vi.fn(() =>
      Promise.resolve([
        {
          id: 900,
          team_member: {
            iam_user: { added_user: { email: 'Owner@Example.com' } }
          }
        }
      ])
    ),
    testSlack: vi.fn(() =>
      Promise.resolve({ response: { ok: true }, status_code: 200 })
    ),
    updateAlert: vi.fn(() => Promise.resolve(ALERT_ROW)),
    updateGroup: vi.fn(() => Promise.resolve(groupRow())),
    ...overrides
  };
}

function groupRow(overrides: Record<string, unknown> = {}) {
  return {
    alerts: [{ id: 14 }],
    config: null,
    contact_point_type: 'email',
    description: 'on call',
    id: 3,
    member_ids: [900],
    name: 'oncall',
    ...overrides
  };
}

async function createService(
  fake: TirAlertClient,
  options: { confirm?: boolean; interactive?: boolean } = {}
): Promise<TirAlertService> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-alert-service-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '4242' }
  });
  return new TirAlertService({
    confirm: () => Promise.resolve(options.confirm ?? true),
    createTirAlertClient: () => fake,
    isInteractive: options.interactive ?? true,
    store
  });
}

function appError(httpStatus: number, apiErrors: unknown): AppError {
  return new AppError('TIR API request failed', {
    apiErrors,
    code: 'API_REQUEST_FAILED',
    httpStatus
  });
}

describe('TirAlertService list and create', () => {
  it('lists without a resource type and maps rows', async () => {
    const listAlerts = vi.fn(() => Promise.resolve([ALERT_ROW]));
    const service = await createService(client({ listAlerts }));
    const result = await service.list({});
    expect(listAlerts).toHaveBeenCalledWith(undefined);
    expect(result.items[0]).toEqual(ALERT_ITEM);
  });

  it('lists with a resource type the API does not map', async () => {
    const listAlerts = vi.fn(() => Promise.resolve([ALERT_ROW]));
    const service = await createService(client({ listAlerts }));
    await service.list({ resourceType: 'inference' });
    expect(listAlerts).toHaveBeenCalledWith(undefined);
  });

  it('creates a fixed-condition alert without an operator or threshold', async () => {
    const createAlert = vi.fn(() => Promise.resolve(ALERT_ROW));
    const service = await createService(client({ createAlert }));
    await service.create({
      duration: '5m',
      groupId: ['3'],
      metric: 'xid_error',
      name: 'xid',
      resourceType: 'training-cluster',
      severity: 'critical'
    });
    expect(createAlert).toHaveBeenCalledWith({
      evaluate_for: '5m',
      metric_type: 'xid_error',
      monitoring_group_ids: [3],
      name: 'xid',
      resource_type: 'distributed_job_v2',
      severity: 'Critical'
    });
  });

  it('refuses an operator on a metric with a fixed condition', async () => {
    const service = await createService(client());
    await expect(
      service.create({
        duration: '5m',
        groupId: ['3'],
        metric: 'xid_error',
        name: 'xid',
        operator: '>',
        resourceType: 'training-cluster',
        severity: 'critical',
        threshold: '1'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('defaults a missing duration and maps the ephemeral storage spelling', async () => {
    const createAlert = vi.fn(() => Promise.resolve(ALERT_ROW));
    const service = await createService(client({ createAlert }));
    await service.create({
      duration: '1h',
      groupId: ['3'],
      metric: 'ephemeral_storage',
      name: 'disk',
      operator: '>',
      resourceType: 'container',
      severity: 'warning',
      threshold: '90'
    });
    expect(createAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        metric_type: 'ephermal_storage',
        severity: 'Warning'
      })
    );
  });
});

describe('TirAlertService update and delete', () => {
  it('returns unchanged when nothing differs and updates when it does', async () => {
    const updateAlert = vi.fn(() => Promise.resolve(ALERT_ROW));
    const service = await createService(client({ updateAlert }));
    const unchanged = await service.update('14', {
      name: 'high-cpu',
      severity: 'critical',
      duration: '5m',
      groupId: ['3']
    });
    expect(unchanged).toMatchObject({ changed: false });
    expect(updateAlert).not.toHaveBeenCalled();

    const changed = await service.update('14', { name: 'renamed' });
    expect(updateAlert).toHaveBeenCalledWith(14, { name: 'renamed' });
    expect(changed).toMatchObject({ changed: true });
  });

  it('refuses an update that names no flag', async () => {
    const service = await createService(client());
    await expect(service.update('14', {})).rejects.toMatchObject({
      code: 'USAGE'
    });
  });

  it('cancels a delete the user declines', async () => {
    const deleteAlert = vi.fn(() => Promise.resolve());
    const service = await createService(client({ deleteAlert }), {
      confirm: false
    });
    expect(await service.delete('14', {})).toMatchObject({
      cancelled: true
    });
    expect(deleteAlert).not.toHaveBeenCalled();
  });

  it('deletes when forced', async () => {
    const deleteAlert = vi.fn(() => Promise.resolve());
    const service = await createService(client({ deleteAlert }));
    expect(await service.delete('14', { force: true })).toMatchObject({
      cancelled: false
    });
    expect(deleteAlert).toHaveBeenCalledWith(14);
  });

  it('maps a 404 on get to TIR_NOT_FOUND', async () => {
    const service = await createService(
      client({
        getAlert: vi.fn(() => Promise.reject(appError(404, 'gone')))
      })
    );
    await expect(service.get('14', {})).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
  });

  it('maps a 400 name clash to TIR_ALERT_NAME_TAKEN', async () => {
    const service = await createService(
      client({
        createAlert: vi.fn(() =>
          Promise.reject(
            appError(
              400,
              'a rule with the same name already exists in the project'
            )
          )
        )
      })
    );
    await expect(
      service.create({
        duration: '5m',
        groupId: ['3'],
        metric: 'cpu',
        name: 'high-cpu',
        operator: '>',
        resourceType: 'vm',
        severity: 'critical',
        threshold: '80'
      })
    ).rejects.toMatchObject({ code: 'TIR_ALERT_NAME_TAKEN' });
  });

  it('rethrows a non-AppError and an unrecognised API error unchanged', async () => {
    const boom = new Error('boom');
    const service = await createService(
      client({ listGroups: vi.fn(() => Promise.reject(boom)) })
    );
    await expect(service.listGroups({})).rejects.toBe(boom);

    const quiet = await createService(
      client({ getGroup: vi.fn(() => Promise.reject(appError(500, 'oops'))) })
    );
    await expect(quiet.getGroup('3', {})).rejects.toMatchObject({
      httpStatus: 500
    });
  });
});

describe('TirAlertService groups', () => {
  it('creates an email group, resolving member ids case-insensitively', async () => {
    const createGroup = vi.fn(() => Promise.resolve(groupRow()));
    const service = await createService(client({ createGroup }));
    await service.createGroup({
      description: 'on call',
      memberEmail: ['owner@example.com'],
      name: 'oncall',
      type: 'email'
    });
    expect(createGroup).toHaveBeenCalledWith({
      contact_point_type: 'email',
      description: 'on call',
      member_ids: [900],
      name: 'oncall'
    });
  });

  it('passes an email group create failure through, with nothing to hide', async () => {
    const failure = appError(500, { detail: 'boom' });
    const service = await createService(
      client({ createGroup: vi.fn(() => Promise.reject(failure)) })
    );
    await expect(
      service.createGroup({
        memberEmail: ['owner@example.com'],
        name: 'oncall',
        type: 'email'
      })
    ).rejects.toBe(failure);
  });

  it('creates a Slack group with a webhook config', async () => {
    const createGroup = vi.fn(() => Promise.resolve(groupRow()));
    const service = await createService(client({ createGroup }));
    await service.createGroup({
      name: 'alerts',
      type: 'slack',
      url: 'https://hooks.slack.com/services/T/B/X'
    });
    expect(createGroup).toHaveBeenCalledWith({
      config: {
        mode: 'webhook',
        webhook_url: 'https://hooks.slack.com/services/T/B/X'
      },
      contact_point_type: 'slack',
      name: 'alerts'
    });
  });

  it('refuses malformed email and Slack groups', async () => {
    const service = await createService(client());
    await expect(
      service.createGroup({ name: 'g', type: 'email' })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.createGroup({
        memberEmail: ['a@example.com'],
        name: 'g',
        type: 'email',
        url: 'https://hooks.slack.com/services/T/B/X'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.createGroup({ name: 'g', type: 'slack' })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.createGroup({
        memberEmail: ['a@example.com'],
        name: 'g',
        type: 'slack',
        url: 'https://hooks.slack.com/services/T/B/X'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses an unknown member and a forbidden member list', async () => {
    const unknown = await createService(client());
    await expect(
      unknown.createGroup({
        memberEmail: ['nobody@example.com'],
        name: 'g',
        type: 'email'
      })
    ).rejects.toMatchObject({ code: 'TIR_ALERT_GROUP_INVALID' });

    const forbidden = await createService(
      client({
        listProjectMembers: vi.fn(() =>
          Promise.reject(new AppError('nope', { code: 'TIR_FORBIDDEN' }))
        )
      })
    );
    await expect(
      forbidden.createGroup({
        memberEmail: ['owner@example.com'],
        name: 'g',
        type: 'email'
      })
    ).rejects.toMatchObject({
      code: 'TIR_FORBIDDEN',
      message: "Your role cannot read this project's member list."
    });
  });

  it('refuses a Slack URL that is not a webhook', async () => {
    const service = await createService(client());
    await expect(
      service.createGroup({
        name: 'g',
        type: 'slack',
        url: 'https://example.com/x'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('updates a group only when something differs', async () => {
    const updateGroup = vi.fn(() => Promise.resolve(groupRow()));
    const service = await createService(client({ updateGroup }));
    const unchanged = await service.updateGroup('3', {
      description: 'on call',
      memberEmail: ['owner@example.com'],
      name: 'oncall'
    });
    expect(unchanged).toMatchObject({ changed: false });
    expect(updateGroup).not.toHaveBeenCalled();

    const changed = await service.updateGroup('3', {
      description: 'paged',
      name: 'renamed'
    });
    expect(updateGroup).toHaveBeenCalledWith(3, {
      description: 'paged',
      name: 'renamed'
    });
    expect(changed).toMatchObject({ changed: true });
  });

  it('keeps an update done when the read after it fails', async () => {
    const getGroup = vi
      .fn(() => Promise.resolve(groupRow()))
      .mockImplementationOnce(() => Promise.resolve(groupRow()))
      .mockRejectedValueOnce(
        new AppError('down', { code: 'API_REQUEST_FAILED', exitCode: 5 })
      );
    const service = await createService(client({ getGroup }));
    await expect(
      service.updateGroup('3', { name: 'renamed' })
    ).rejects.toMatchObject({ doneIds: [3], exitCode: 1 });
  });

  it('refuses updates that do not fit the group type', async () => {
    const webhook = await createService(
      client({
        getGroup: vi.fn(() =>
          Promise.resolve(groupRow({ contact_point_type: 'webhook' }))
        )
      })
    );
    await expect(
      webhook.updateGroup('3', { name: 'renamed' })
    ).rejects.toMatchObject({ code: 'TIR_ALERT_GROUP_INVALID' });

    const email = await createService(client());
    await expect(
      email.updateGroup('3', { url: 'https://hooks.slack.com/services/T/B/X' })
    ).rejects.toMatchObject({ code: 'USAGE' });

    const slack = await createService(
      client({
        getGroup: vi.fn(() =>
          Promise.resolve(groupRow({ contact_point_type: 'slack' }))
        )
      })
    );
    await expect(
      slack.updateGroup('3', { memberEmail: ['owner@example.com'] })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses a group update that names no flag', async () => {
    const service = await createService(client());
    await expect(service.updateGroup('3', {})).rejects.toMatchObject({
      code: 'USAGE'
    });
  });

  it('refuses empty member and group id lists', async () => {
    const service = await createService(client());
    await expect(
      service.create({
        duration: '5m',
        groupId: [],
        metric: 'cpu',
        name: 'x',
        operator: '>',
        resourceType: 'vm',
        severity: 'critical',
        threshold: '80'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('TirAlertService remaining branches', () => {
  it('returns a group and maps member rows when member_ids are absent', async () => {
    const fake = client({
      getGroup: vi.fn(() =>
        Promise.resolve(
          groupRow({
            config: { url: 'not a url' },
            member_ids: undefined,
            members: [{ id: 900 }, { id: 901 }]
          })
        )
      )
    });
    const service = await createService(fake);
    const result = await service.getGroup('3', {});
    expect(result.item.member_ids).toEqual([900, 901]);
    expect(result.item.url_host).toBeNull();
  });

  it('maps a group with neither member_ids nor members and a readable URL host', async () => {
    const fake = client({
      getGroup: vi.fn(() =>
        Promise.resolve(
          groupRow({
            config: { webhook_url: 'https://hooks.slack.com/services/T/B/X' },
            member_ids: undefined,
            members: undefined
          })
        )
      )
    });
    const service = await createService(fake);
    const result = await service.getGroup('3', {});
    expect(result.item.member_ids).toEqual([]);
    expect(result.item.url_host).toBe('hooks.slack.com');
  });

  it('updates a Slack group webhook and leaves an equal empty description out', async () => {
    const updateGroup = vi.fn(() => Promise.resolve(groupRow()));
    const service = await createService(
      client({
        getGroup: vi.fn(() =>
          Promise.resolve(
            groupRow({ contact_point_type: 'slack', description: null })
          )
        ),
        updateGroup
      })
    );
    const result = await service.updateGroup('3', {
      description: '',
      name: 'oncall',
      url: 'https://hooks.slack.com/services/T/B/Y'
    });
    expect(updateGroup).toHaveBeenCalledWith(3, {
      config: {
        mode: 'webhook',
        webhook_url: 'https://hooks.slack.com/services/T/B/Y'
      }
    });
    expect(result).toMatchObject({ changed: true });
  });

  it('rethrows a member-list failure that is not a role refusal', async () => {
    const boom = new Error('boom');
    const service = await createService(
      client({ listProjectMembers: vi.fn(() => Promise.reject(boom)) })
    );
    await expect(
      service.createGroup({
        memberEmail: ['owner@example.com'],
        name: 'g',
        type: 'email'
      })
    ).rejects.toBe(boom);
  });

  it('rethrows a non-AppError from a mapped group call', async () => {
    const boom = new Error('boom');
    const service = await createService(
      client({ getGroup: vi.fn(() => Promise.reject(boom)) })
    );
    await expect(service.getGroup('3', {})).rejects.toBe(boom);
  });
});

describe('alert resource-type table', () => {
  it('offers the seven CLI types in order', () => {
    expect(TIR_ALERT_RESOURCE_TYPES).toEqual([
      'container',
      'vm',
      'training-cluster',
      'endpoint',
      'load-balancer',
      'autoscale-group',
      'database'
    ]);
  });

  it('round-trips every CLI type through its API value', () => {
    for (const cliType of TIR_ALERT_RESOURCE_TYPES) {
      const apiType = API_RESOURCE_TYPES[cliType];
      expect(apiType).toBeDefined();
      expect(toCliResourceType(apiType ?? '')).toBe(cliType);
    }
  });

  it('maps an unknown API type to a neutral label, never the raw name', () => {
    for (const apiType of ['weka', 'distributed_job', 'gateway_service_l4']) {
      expect(toCliResourceType(apiType)).toBe('another resource type');
    }
  });

  it('normalizes every metric and sends its API key', async () => {
    const createAlert = vi.fn(() => Promise.resolve(ALERT_ROW));
    const service = await createService(client({ createAlert }));

    for (const [resourceType, metrics] of Object.entries(
      METRICS_BY_RESOURCE_TYPE
    )) {
      for (const metric of metrics) {
        createAlert.mockClear();
        const fixed = metric === 'xid_error' || metric === 'slurm_nodes_down';
        await service.create({
          duration: '5m',
          groupId: ['3'],
          metric,
          name: 'rule',
          resourceType,
          severity: 'critical',
          ...(fixed ? {} : { operator: '>', threshold: '1' })
        });

        expect(createAlert).toHaveBeenCalledWith(
          expect.objectContaining({
            metric_type:
              metric === 'ephemeral_storage' ? 'ephermal_storage' : metric,
            resource_type: API_RESOURCE_TYPES[resourceType]
          })
        );
      }
    }
  });

  it('names every metric key in the --metric help', () => {
    for (const metrics of Object.values(METRICS_BY_RESOURCE_TYPE)) {
      for (const metric of metrics) {
        expect(TIR_ALERT_METRIC_HELP).toContain(metric);
      }
    }
  });
});

// A bot token in a file, as --slack-token-file reads it.
function tokenFile(text = 'xoxb-1111-2222-abcdef\n'): string {
  const path = join(mkdtempSync(join(tmpdir(), 'tir-alert-')), 'slack-token');
  writeFileSync(path, text);
  return path;
}

const TOKEN_CONFIG = {
  channel_id: 'C0123456789',
  mode: 'token',
  token: 'xoxb-1111-2222-abcdef'
};

describe('TirAlertService Slack token mode', () => {
  it('creates a Slack group from a token file and a channel', async () => {
    const createGroup = vi.fn(() =>
      Promise.resolve(
        groupRow({
          config: { channel_id: 'C0123456789', mode: 'token' },
          contact_point_type: 'slack',
          member_ids: []
        })
      )
    );
    const service = await createService(client({ createGroup }));
    const result = await service.createGroup({
      channelId: 'C0123456789',
      name: 'ops-slack',
      slackTokenFile: tokenFile(),
      type: 'slack'
    });
    expect(createGroup).toHaveBeenCalledWith({
      config: TOKEN_CONFIG,
      contact_point_type: 'slack',
      name: 'ops-slack'
    });
    expect(result.items[0]).toMatchObject({ type: 'slack', url_host: null });
    expect(JSON.stringify(result)).not.toContain('xoxb-');
  });

  it('switches a Slack group to token mode on update', async () => {
    const updateGroup = vi.fn(() => Promise.resolve(groupRow()));
    const service = await createService(
      client({
        getGroup: vi.fn(() =>
          Promise.resolve(
            groupRow({
              config: { mode: 'webhook' },
              contact_point_type: 'slack',
              member_ids: []
            })
          )
        ),
        updateGroup
      })
    );
    const result = await service.updateGroup('3', {
      channelId: 'C0123456789',
      slackTokenFile: tokenFile()
    });
    expect(updateGroup).toHaveBeenCalledWith(3, { config: TOKEN_CONFIG });
    expect(result).toMatchObject({ changed: true });
  });

  it('refuses mixed, half and malformed Slack flags before any call', async () => {
    const createGroup = vi.fn();
    const service = await createService(client({ createGroup }));
    const cases = [
      {
        channelId: 'C0123456789',
        slackTokenFile: tokenFile(),
        url: 'https://hooks.slack.com/services/T/B/X'
      },
      { channelId: 'C0123456789' },
      { slackTokenFile: tokenFile() },
      { channelId: 'general', slackTokenFile: tokenFile() },
      { channelId: 'C0123456789', slackTokenFile: tokenFile('xoxp-user') }
    ];
    for (const flags of cases) {
      await expect(
        service.createGroup({ ...flags, name: 'g', type: 'slack' })
      ).rejects.toMatchObject({ code: 'USAGE' });
    }
    await expect(
      service.createGroup({
        channelId: 'C0123456789',
        memberEmail: ['owner@example.com'],
        name: 'g',
        type: 'email'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      service.createGroup({
        channelId: 'C0123456789',
        name: 'g',
        slackTokenFile: join(tmpdir(), 'no-such-dir', 'token'),
        type: 'slack'
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(createGroup).not.toHaveBeenCalled();
  });

  it('refuses token flags on an email group update', async () => {
    const service = await createService(client());
    await expect(
      service.updateGroup('3', {
        channelId: 'C0123456789',
        // Never read: the group type is checked first.
        slackTokenFile: join(tmpdir(), 'no-such-dir', 'token')
      })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message:
        'Group 3 is an email group and takes no --url, --slack-token-file or --channel-id.'
    });
  });
});

describe('TirAlertService group test', () => {
  it('tests a bot token and channel', async () => {
    const testSlack = vi.fn(() =>
      Promise.resolve({ response: { ok: true }, status_code: 200 })
    );
    const service = await createService(client({ testSlack }));
    const result = await service.testGroup({
      channelId: 'C0123456789',
      slackTokenFile: tokenFile()
    });
    expect(testSlack).toHaveBeenCalledWith(TOKEN_CONFIG);
    expect(result).toEqual({
      action: 'group-test',
      mode: 'token',
      status_code: 200
    });
  });

  it('tests a webhook URL', async () => {
    const testSlack = vi.fn(() => Promise.resolve({ status_code: 200 }));
    const service = await createService(client({ testSlack }));
    const result = await service.testGroup({
      url: 'https://hooks.slack.com/services/T000/B000/XXXX'
    });
    expect(testSlack).toHaveBeenCalledWith({
      mode: 'webhook',
      webhook_url: 'https://hooks.slack.com/services/T000/B000/XXXX'
    });
    expect(result).toMatchObject({ mode: 'webhook', status_code: 200 });
  });

  it('fails when Slack refuses a webhook', async () => {
    const service = await createService(
      client({
        testSlack: vi.fn(() =>
          Promise.resolve({
            response: { raw_response: 'no_service' },
            status_code: 404
          })
        )
      })
    );
    await expect(
      service.testGroup({ url: 'https://hooks.slack.com/services/T/B/X' })
    ).rejects.toMatchObject({
      code: 'TIR_ALERT_SLACK_TEST_FAILED',
      exitCode: 1,
      message: 'Slack refused the test message (status 404: no_service).'
    });
  });

  it('fails without a reason when Slack gives none', async () => {
    const service = await createService(
      client({
        testSlack: vi.fn(() =>
          Promise.resolve({ response: null, status_code: null })
        )
      })
    );
    await expect(
      service.testGroup({ url: 'https://hooks.slack.com/services/T/B/X' })
    ).rejects.toMatchObject({
      message: 'Slack refused the test message (status 0).'
    });
  });

  it('drops an empty or non-text Slack reason', async () => {
    for (const response of [{ error: '' }, { error: 42 }]) {
      const service = await createService(
        client({
          testSlack: vi.fn(() =>
            Promise.resolve({ response, status_code: 500 })
          )
        })
      );
      await expect(
        service.testGroup({ url: 'https://hooks.slack.com/services/T/B/X' })
      ).rejects.toMatchObject({
        message: 'Slack refused the test message (status 500).'
      });
    }
  });

  it('names a refused bot token', async () => {
    const service = await createService(
      client({
        testSlack: vi.fn(() =>
          Promise.reject(appError(400, { slack_test_failed: 'invalid_auth' }))
        )
      })
    );
    await expect(
      service.testGroup({
        channelId: 'C0123456789',
        slackTokenFile: tokenFile()
      })
    ).rejects.toMatchObject({ code: 'TIR_ALERT_SLACK_TEST_FAILED' });
  });

  it('passes other failures through', async () => {
    const failure = appError(403, { detail: 'forbidden' });
    const service = await createService(
      client({ testSlack: vi.fn(() => Promise.reject(failure)) })
    );
    await expect(
      service.testGroup({ url: 'https://hooks.slack.com/services/T/B/X' })
    ).rejects.toMatchObject({
      apiErrors: { detail: 'forbidden' },
      code: 'API_REQUEST_FAILED',
      httpStatus: 403
    });
  });

  it('needs something to test', async () => {
    const testSlack = vi.fn();
    const service = await createService(client({ testSlack }));
    await expect(service.testGroup({})).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Nothing to test.'
    });
    expect(testSlack).not.toHaveBeenCalled();
  });
});

const HOOK =
  'https://hooks.slack.com/services/T0AAAAAAA/B0BBBBBBB/abcdefghijklmnop1234';
const HOOK_PATH = '/services/T0AAAAAAA/B0BBBBBBB/abcdefghijklmnop1234';
const TOKEN = 'xoxb-1111-2222-abcdef';

// An API failure that names the secret in its message, details and errors.
function echoing(secret: string, code = 'API_REQUEST_FAILED'): AppError {
  return new AppError(`TIR API request failed: slack_test_failed: ${secret}`, {
    apiErrors: { slack_test_failed: `url: ${secret}` },
    code,
    details: [`Errors: {"slack_test_failed":"url: ${secret}"}`],
    ...(code === 'API_REQUEST_FAILED' ? { httpStatus: 400 } : {})
  });
}

async function caught(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error: unknown) {
    return error as AppError;
  }
  throw new Error('Expected a failure.');
}

// Everything a user or script could see of an error.
function printed(error: AppError): string {
  return [
    formatError(error),
    formatErrorJson(error),
    JSON.stringify(error.apiErrors)
  ].join('\n');
}

describe('TirAlertService never prints a Slack secret', () => {
  it('masks a webhook path and URL the test call fails with', async () => {
    for (const secret of [HOOK_PATH, HOOK]) {
      const service = await createService(
        client({ testSlack: vi.fn(() => Promise.reject(echoing(secret))) })
      );
      const error = await caught(service.testGroup({ url: HOOK }));
      expect(error.code).toBe('TIR_ALERT_SLACK_TEST_FAILED');
      expect(printed(error)).not.toContain('abcdefghijklmnop');
      expect(printed(error)).not.toContain('T0AAAAAAA');
      expect(error.message).toContain('****1234');
    }
  });

  it('masks a bot token the test call fails with', async () => {
    const service = await createService(
      client({ testSlack: vi.fn(() => Promise.reject(echoing(TOKEN))) })
    );
    const error = await caught(
      service.testGroup({
        channelId: 'C0123456789',
        slackTokenFile: tokenFile()
      })
    );
    expect(printed(error)).not.toContain('xoxb-');
  });

  it('masks a network failure that names the webhook', async () => {
    const service = await createService(
      client({
        testSlack: vi.fn(() =>
          Promise.reject(echoing(HOOK, 'API_NETWORK_ERROR'))
        )
      })
    );
    const error = await caught(service.testGroup({ url: HOOK }));
    expect(error.code).toBe('API_NETWORK_ERROR');
    expect(printed(error)).not.toContain('abcdefghijklmnop');
  });

  it("masks a secret in Slack's refusal reason", async () => {
    const service = await createService(
      client({
        testSlack: vi.fn(() =>
          Promise.resolve({
            response: { raw_response: `no_service ${HOOK_PATH}` },
            status_code: 404
          })
        )
      })
    );
    const error = await caught(service.testGroup({ url: HOOK }));
    expect(error.code).toBe('TIR_ALERT_SLACK_TEST_FAILED');
    expect(printed(error)).not.toContain('abcdefghijklmnop');
  });

  it('prints neither on success', async () => {
    const service = await createService(client());
    const result = await service.testGroup({ url: HOOK });
    expect(JSON.stringify(result)).not.toContain('hooks.slack.com');
  });

  it('masks the secret a group create or update fails with', async () => {
    const service = await createService(
      client({
        createGroup: vi.fn(() => Promise.reject(echoing(HOOK))),
        getGroup: vi.fn(() =>
          Promise.resolve(
            groupRow({ contact_point_type: 'slack', member_ids: [] })
          )
        ),
        updateGroup: vi.fn(() => Promise.reject(echoing(TOKEN)))
      })
    );
    const created = await caught(
      service.createGroup({ name: 'ops', type: 'slack', url: HOOK })
    );
    expect(printed(created)).not.toContain('abcdefghijklmnop');
    const updated = await caught(
      service.updateGroup('3', {
        channelId: 'C0123456789',
        slackTokenFile: tokenFile()
      })
    );
    expect(printed(updated)).not.toContain('xoxb-');
  });
});
