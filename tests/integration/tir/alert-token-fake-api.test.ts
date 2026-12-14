import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

const ALERT_ROW = {
  attached_resources: [],
  created_at: '2026-12-07T09:00:00Z',
  evaluate_for: '10m',
  id: 14,
  location_key: 'Delhi',
  metric_type_key: 'gpu_temperature',
  metric_type_unit: '°C',
  monitoring_groups: [{ id: 3, name: 'oncall' }],
  name: 'gpu-hot',
  operator_key: '>',
  resource_type_key: 'notebook',
  severity_key: 'Warning',
  threshold_value: 85
};

function ok(data: unknown, code = 200): ReturnType<HttpRouteHandler> {
  return { body: { code, data, errors: {}, message: 'Success' }, status: code };
}

describe('tir alert and token against a fake TIR API', () => {
  let server: TestHttpServer | undefined;
  let tempHome: TempHome;

  async function start(
    handlers: Record<string, HttpRouteHandler>
  ): Promise<Record<string, string>> {
    server = await startTestHttpServer(handlers);
    tempHome = await createTempHome();
    await tempHome.writeConfig({
      default: 'work',
      profiles: {
        work: {
          api_key: 'work-key-1234',
          auth_token: 'work-token',
          tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
        }
      }
    });
    return {
      HOME: tempHome.path,
      [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
    };
  }

  afterEach(async () => {
    await server?.close();
    await tempHome.cleanup();
    server = undefined;
  });

  it('creates an email group from a member email, then a rule that tells it', async () => {
    const env = await start({
      'GET /gpu/projects/91011/members/': () =>
        ok([
          {
            id: 41,
            team_member: {
              iam_user: {
                added_user: { email: 'acme@example.com', name: 'Acme' }
              }
            }
          }
        ]),
      'POST /gpu/alerts/': () => ok(ALERT_ROW, 201),
      'POST /gpu/alerts/monitoring-groups/': () =>
        ok(
          {
            alerts: [],
            config: {},
            contact_point_type: 'email',
            description: null,
            id: 3,
            member_ids: [41],
            name: 'oncall'
          },
          201
        )
    });

    const group = await runBuiltCli(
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
        'ACME@example.com'
      ],
      { env }
    );
    expect(group.exitCode).toBe(0);
    expect(JSON.parse(group.stdout)).toEqual({
      action: 'group-create',
      items: [
        {
          alert_ids: [],
          description: null,
          id: 3,
          member_ids: [41],
          name: 'oncall',
          type: 'email',
          url_host: null
        }
      ],
      waited: false
    });

    const alert = await runBuiltCli(
      [
        '--json',
        'tir',
        'alert',
        'create',
        '--name',
        'gpu-hot',
        '--resource-type',
        'container',
        '--metric',
        'gpu_temperature',
        '--operator',
        '>',
        '--threshold',
        '85',
        '--severity',
        'warning',
        '--duration',
        '10m',
        '--group-id',
        '3'
      ],
      { env }
    );
    expect(alert.exitCode).toBe(0);
    expect(JSON.parse(alert.stdout)).toMatchObject({
      action: 'create',
      items: [{ id: 14, resource_type: 'container', severity: 'warning' }],
      waited: false
    });

    const posts = server!.requests.filter(
      (request) => request.method === 'POST'
    );
    expect(posts.map((request) => JSON.parse(request.body) as unknown)).toEqual(
      [
        { contact_point_type: 'email', member_ids: [41], name: 'oncall' },
        {
          evaluate_for: '10m',
          metric_type: 'gpu_temperature',
          monitoring_group_ids: [3],
          name: 'gpu-hot',
          operator: '>',
          resource_type: 'notebook',
          severity: 'Warning',
          threshold_value: 85
        }
      ]
    );
    expect(posts[1]?.query).toMatchObject({
      active_iam: '1234',
      location: 'Delhi',
      project_id: '91011'
    });
  });

  it('re-reads a group after update, since the PUT reply holds the old members', async () => {
    const oldGroup = {
      alerts: [],
      config: {},
      contact_point_type: 'email',
      description: null,
      id: 3,
      member_ids: [41],
      name: 'oncall'
    };
    let groupGets = 0;
    const env = await start({
      'GET /gpu/alerts/monitoring-groups/3/': () => {
        groupGets += 1;
        return ok(
          groupGets === 1 ? oldGroup : { ...oldGroup, member_ids: [41, 42] }
        );
      },
      'GET /gpu/projects/91011/members/': () =>
        ok([
          {
            id: 41,
            team_member: {
              iam_user: { added_user: { email: 'acme@example.com' } }
            }
          },
          {
            id: 42,
            team_member: {
              iam_user: { added_user: { email: 'ops@example.com' } }
            }
          }
        ]),
      'PUT /gpu/alerts/monitoring-groups/3/': () => ok(oldGroup)
    });

    const result = await runBuiltCli(
      [
        '--json',
        'tir',
        'alert',
        'group',
        'update',
        '3',
        '--member-email',
        'acme@example.com',
        '--member-email',
        'ops@example.com'
      ],
      { env }
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      action: 'group-update',
      alert_group_id: 3,
      changed: true,
      item: {
        alert_ids: [],
        description: null,
        id: 3,
        member_ids: [41, 42],
        name: 'oncall',
        type: 'email',
        url_host: null
      },
      waited: false
    });
    expect(groupGets).toBe(2);
  });

  it('maps a taken alert name from the API field errors', async () => {
    const env = await start({
      'POST /gpu/alerts/': () => ({
        body: {
          code: 400,
          data: {},
          errors: {
            name: ['Alert with the same name already exists in the project.']
          },
          message: 'Bad Request'
        },
        status: 400
      })
    });

    const result = await runBuiltCli(
      [
        '--json',
        'tir',
        'alert',
        'create',
        '--name',
        'gpu-hot',
        '--resource-type',
        'vm',
        '--metric',
        'cpu',
        '--operator',
        '>',
        '--threshold',
        '90',
        '--severity',
        'critical',
        '--group-id',
        '3'
      ],
      { env }
    );

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: {
        code: 'TIR_ALERT_NAME_TAKEN',
        message: expect.stringContaining('same name already exists') as unknown
      }
    });
  });

  it('reads a Slack bot token from stdin and never prints it', async () => {
    const env = await start({
      'POST /gpu/alerts/monitoring-groups/': () =>
        ok(
          {
            alerts: [],
            config: { channel_id: 'C0123456789', mode: 'token' },
            contact_point_type: 'slack',
            description: null,
            id: 5,
            member_ids: [],
            name: 'ops-slack'
          },
          201
        ),
      'POST /gpu/alerts/monitoring-groups/test-slack/': () =>
        ok({ response: { ok: false, error: 'not_in_channel' }, status_code: 0 })
    });

    const created = await runBuiltCli(
      [
        '--json',
        'tir',
        'alert',
        'group',
        'create',
        '--name',
        'ops-slack',
        '--type',
        'slack',
        '--slack-token-file',
        '-',
        '--channel-id',
        'C0123456789'
      ],
      { env, stdin: 'xoxb-1111-2222-abcdef\n' }
    );
    expect(created.exitCode).toBe(0);
    expect(JSON.parse(created.stdout)).toMatchObject({
      action: 'group-create',
      items: [{ id: 5, type: 'slack' }]
    });
    expect(`${created.stdout}${created.stderr}`).not.toContain('xoxb-');
    expect(JSON.parse(server!.requests[0]?.body ?? '')).toEqual({
      config: {
        channel_id: 'C0123456789',
        mode: 'token',
        token: 'xoxb-1111-2222-abcdef'
      },
      contact_point_type: 'slack',
      name: 'ops-slack'
    });

    const tested = await runBuiltCli(
      [
        'tir',
        'alert',
        'group',
        'test',
        '--slack-token-file',
        '-',
        '--channel-id',
        'C0123456789'
      ],
      { env, stdin: 'xoxb-1111-2222-abcdef' }
    );
    expect(tested.exitCode).toBe(1);
    expect(tested.stderr).toContain(
      'Slack refused the test message (status 0: not_in_channel).'
    );
    expect(`${tested.stdout}${tested.stderr}`).not.toContain('xoxb-');
  });

  it('never prints a webhook URL or bot token when the test call fails', async () => {
    const hook =
      'https://hooks.slack.com/services/T0AAAAAAA/B0BBBBBBB/abcdefghijklmnop1234';
    const token = 'xoxb-1111-2222-abcdefghijklmnop';
    // The API returns the raw request error, which names the webhook path
    // (and, for defence, one that names the token).
    const env = await start({
      'POST /gpu/alerts/monitoring-groups/test-slack/': (request) => ({
        body: {
          code: 400,
          data: {},
          errors: {
            slack_test_failed: request.body.includes('xoxb-')
              ? `invalid_auth for ${token}`
              : "HTTPSConnectionPool(host='hooks.slack.com', port=443): Max retries exceeded with url: /services/T0AAAAAAA/B0BBBBBBB/abcdefghijklmnop1234 (Caused by NameResolutionError)"
          },
          message: 'Bad Request'
        },
        status: 400
      })
    });

    const runs = [
      [['tir', 'alert', 'group', 'test', '--url', hook], undefined],
      [['--json', 'tir', 'alert', 'group', 'test', '--url', hook], undefined],
      [
        [
          '--json',
          'tir',
          'alert',
          'group',
          'test',
          '--slack-token-file',
          '-',
          '--channel-id',
          'C0123456789'
        ],
        token
      ]
    ] as const;
    for (const [args, stdin] of runs) {
      const result = await runBuiltCli([...args], {
        env,
        ...(stdin === undefined ? {} : { stdin })
      });
      const output = `${result.stdout}${result.stderr}`;
      expect(result.exitCode).toBe(1);
      expect(output).toContain('****');
      expect(output).not.toContain('abcdefghijklmnop');
      expect(output).not.toContain('T0AAAAAAA');
    }
  });

  it('has no webhook group type', async () => {
    const env = await start({});

    const result = await runBuiltCli(
      [
        'tir',
        'alert',
        'group',
        'create',
        '--name',
        'hook',
        '--type',
        'webhook'
      ],
      { env }
    );

    expect(result.exitCode).toBe(2);
    expect(server!.requests).toEqual([]);
  });

  it('revokes the token in use with --force and warns on stderr', async () => {
    const env = await start({
      'DELETE /gpu/auth-token/3/': () => ok('laptop - Deleted Successfully'),
      'GET /gpu/auth-token/': () =>
        ok([
          {
            api_key: 'work-key-1234',
            auth_token: 'work-token',
            created_at: '3 Days ago',
            expiry: '2027-12-04',
            id: 3,
            token_name: 'laptop'
          }
        ])
    });

    const result = await runBuiltCli(
      ['tir', 'token', 'delete', '3', '--force'],
      { env }
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('Revoked API token 3.\n');
    expect(result.stderr).toContain(
      'Warning: This is the token e2ectl is using now.'
    );
    expect(
      server!.requests.map((request) => `${request.method} ${request.pathname}`)
    ).toEqual(['GET /gpu/auth-token/', 'DELETE /gpu/auth-token/3/']);
  });

  it('maps a taken token name', async () => {
    const env = await start({
      'POST /gpu/auth-token/': () => ({
        body: {
          code: 412,
          data: {},
          errors: 'Token With Same Name Already Exist - laptop',
          message: 'Precondition Failed'
        },
        status: 412
      })
    });

    const result = await runBuiltCli(
      ['--json', 'tir', 'token', 'create', '--name', 'laptop'],
      { env }
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: {
        code: 'TIR_TOKEN_NAME_TAKEN',
        message:
          'TIR API request failed: Token With Same Name Already Exist - laptop'
      }
    });
  });
});
