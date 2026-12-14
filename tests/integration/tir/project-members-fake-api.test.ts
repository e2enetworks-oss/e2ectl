import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import { startTestHttpServer } from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

async function seedProfile(tempHome: TempHome): Promise<void> {
  await tempHome.writeConfig({
    default: 'work',
    profiles: {
      work: {
        api_key: 'work-key',
        auth_token: 'work-token',
        tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
      }
    }
  });
}

const MEMBERS = {
  code: 200,
  data: [
    {
      created_at: '2026-09-02T10:00:00Z',
      created_by: { email: 'owner@example.com', id: 1, name: 'Owner' },
      id: 7,
      project_id: 91011,
      role: 'ProjectLead',
      team_member: {
        iam_user: {
          added_user: { email: 'asha@example.com', id: 2, name: 'Asha' }
        }
      }
    }
  ],
  errors: {},
  message: 'Success'
};

describe('tir project members against a fake TIR API', () => {
  it('lists the members with their name, email and role', async () => {
    const server = await startTestHttpServer({
      'GET /gpu/projects/91011/members/': () => ({ body: MEMBERS })
    });
    const tempHome = await createTempHome();
    const env = {
      HOME: tempHome.path,
      [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
    };

    try {
      await seedProfile(tempHome);

      const members = await runBuiltCli(
        ['--json', 'tir', 'project', 'member', 'list'],
        { env }
      );
      expect(members.exitCode).toBe(0);
      expect(JSON.parse(members.stdout)).toEqual({
        action: 'member-list',
        items: [
          {
            email: 'asha@example.com',
            id: 7,
            name: 'Asha',
            role: 'ProjectLead'
          }
        ],
        project_id: 91011
      });

      const memberRequest = server.requests.find(
        (request) => request.pathname === '/gpu/projects/91011/members/'
      );
      expect(memberRequest?.query).toMatchObject({
        active_iam: '1234',
        location: 'Delhi',
        project_id: '91011'
      });
      expect(memberRequest?.headers.authorization).toBe('Bearer work-token');
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });

  it('turns a real permission refusal into a next step', async () => {
    const server = await startTestHttpServer({
      'GET /gpu/projects/91011/members/': () => ({
        body: {
          code: 403,
          data: {},
          errors: "You don't have the permission to perform this action",
          message: 'Forbidden'
        },
        status: 403
      })
    });
    const tempHome = await createTempHome();

    try {
      await seedProfile(tempHome);

      const result = await runBuiltCli(['tir', 'project', 'member', 'list'], {
        env: {
          HOME: tempHome.path,
          [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
        }
      });

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(
        "TIR API request failed: You don't have the permission to perform this action"
      );
      expect(result.stderr).toContain('Check the TIR account and project');
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });
});

function envelope(data: unknown, code = 200) {
  return { code, data, errors: {}, message: 'Success' };
}

const PROJECT = {
  created_at: '2026-11-02T10:00:00Z',
  description: 'Model training',
  project_id: 44,
  project_name: 'research-team',
  team_id: 3
};

async function withFakeApi(
  routes: Parameters<typeof startTestHttpServer>[0],
  body: (
    run: (args: string[]) => ReturnType<typeof runBuiltCli>,
    server: Awaited<ReturnType<typeof startTestHttpServer>>
  ) => Promise<void>
): Promise<void> {
  const server = await startTestHttpServer(routes);
  const tempHome = await createTempHome();
  const env = {
    HOME: tempHome.path,
    [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
  };
  try {
    await seedProfile(tempHome);
    await body((args) => runBuiltCli(args, { env }), server);
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

describe('tir project writes against a fake TIR API', () => {
  it('creates, renames and deletes a project in the account', async () => {
    await withFakeApi(
      {
        'DELETE /gpu/projects/44/': () => ({ body: envelope({}) }),
        'GET /gpu/projects/44/': () => ({ body: envelope(PROJECT) }),
        'POST /gpu/projects/': () => ({
          body: envelope(PROJECT, 201),
          status: 201
        }),
        'PUT /gpu/projects/44/': () => ({
          body: envelope({ ...PROJECT, project_name: 'vision' })
        })
      },
      async (run, server) => {
        const created = await run([
          '--json',
          'tir',
          'project',
          'create',
          '--name',
          'research-team',
          '--description',
          'Model training'
        ]);
        expect(created.exitCode).toBe(0);
        expect(JSON.parse(created.stdout)).toMatchObject({
          account_id: 1234,
          action: 'create',
          items: [{ id: 44, name: 'research-team' }]
        });

        const updated = await run([
          '--json',
          'tir',
          'project',
          'update',
          '44',
          '--name',
          'vision'
        ]);
        expect(updated.exitCode).toBe(0);
        expect(JSON.parse(updated.stdout)).toMatchObject({
          changed: true,
          item: { name: 'vision' }
        });

        const deleted = await run([
          '--json',
          'tir',
          'project',
          'delete',
          '44',
          '--force'
        ]);
        expect(deleted.exitCode).toBe(0);

        const [post, , put, , del] = server.requests;
        expect(post?.method).toBe('POST');
        expect(post?.query).toEqual({
          active_iam: '1234',
          apikey: 'work-key',
          location: 'Delhi'
        });
        expect(JSON.parse(post?.body ?? '')).toEqual({
          description: 'Model training',
          project_name: 'research-team'
        });
        expect(put?.method).toBe('PUT');
        expect(put?.query).toEqual({ active_iam: '1234', apikey: 'work-key' });
        expect(JSON.parse(put?.body ?? '')).toEqual({
          description: 'Model training',
          project_name: 'vision'
        });
        expect(del?.method).toBe('DELETE');
        expect(del?.pathname).toBe('/gpu/projects/44/');
      }
    );
  });

  it('refuses to delete without --force when no terminal can ask', async () => {
    await withFakeApi(
      { 'GET /gpu/projects/44/': () => ({ body: envelope(PROJECT) }) },
      async (run, server) => {
        const result = await run(['tir', 'project', 'delete', '44']);

        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain('--force');
        expect(server.requests.map((request) => request.method)).toEqual([
          'GET'
        ]);
      }
    );
  });

  it('adds an account user and invites an unknown email', async () => {
    await withFakeApi(
      {
        'GET /gpu/projects/91011/members/': () => ({ body: MEMBERS }),
        'GET /gpu/users/iams/': () => ({
          body: envelope([
            { added_user: { email: 'ravi@example.com', name: 'Ravi' }, id: 9 }
          ])
        }),
        'GET /gpu/users/policies/': () => ({
          body: envelope([{ id: 5, name: 'readers' }])
        }),
        'POST /gpu/projects/91011/members/': () => ({
          body: envelope(
            {
              id: 70,
              project_id: 91011,
              role: 'Member',
              team_member: {
                iam_user: {
                  added_user: { email: 'ravi@example.com', name: 'Ravi' }
                }
              }
            },
            201
          ),
          status: 201
        }),
        'POST /gpu/users/invites/create/': () => ({
          body: envelope({ email: 'new@example.com', id: 3 }, 201),
          status: 201
        })
      },
      async (run, server) => {
        const added = await run([
          '--json',
          'tir',
          'project',
          'member',
          'add',
          '--email',
          'ravi@example.com',
          '--role',
          'member',
          '--policy',
          'readers'
        ]);
        expect(added.exitCode).toBe(0);
        expect(JSON.parse(added.stdout)).toEqual({
          action: 'member-add',
          email: 'ravi@example.com',
          invited: false,
          member_id: 70,
          project_id: 91011,
          role: 'Member'
        });

        const invited = await run([
          'tir',
          'project',
          'member',
          'add',
          '--email',
          'new@example.com',
          '--role',
          'project-lead'
        ]);
        expect(invited.exitCode).toBe(0);
        expect(invited.stdout).toContain('Invited new@example.com');

        const iams = server.requests.find(
          (request) => request.pathname === '/gpu/users/iams/'
        );
        expect(iams?.query).toMatchObject({ project_id: '91011' });
        const addBody = server.requests.find(
          (request) =>
            request.method === 'POST' &&
            request.pathname === '/gpu/projects/91011/members/'
        )?.body;
        expect(JSON.parse(addBody ?? '')).toEqual({
          iam_member_id: 9,
          policies: [5],
          project_role: 'Member'
        });
        const invite = server.requests.find(
          (request) => request.pathname === '/gpu/users/invites/create/'
        );
        expect(JSON.parse(invite?.body ?? '')).toEqual({
          email: 'new@example.com',
          projects: [
            { policies: [], project_id: 91011, project_role: 'ProjectLead' }
          ],
          role: 'IAMUser'
        });
      }
    );
  });

  it('updates and removes a member', async () => {
    const row = {
      id: 7,
      policies: [],
      project_id: 91011,
      role: 'ProjectLead',
      team_member: {
        iam_user: { added_user: { email: 'asha@example.com', name: 'Asha' } }
      }
    };
    await withFakeApi(
      {
        'DELETE /gpu/projects/91011/members/7/': () => ({ body: envelope({}) }),
        'GET /gpu/projects/91011/members/7/': () => ({ body: envelope(row) }),
        'PUT /gpu/projects/91011/members/7/': () => ({
          body: envelope({ ...row, role: 'ProjectManager' })
        })
      },
      async (run, server) => {
        const updated = await run([
          'tir',
          'project',
          'member',
          'update',
          '7',
          '--role',
          'project-manager'
        ]);
        expect(updated.exitCode).toBe(0);
        expect(updated.stdout).toContain('Updated member 7');

        const removed = await run([
          'tir',
          'project',
          'member',
          'remove',
          '7',
          '--force'
        ]);
        expect(removed.exitCode).toBe(0);

        const get = server.requests[0];
        expect(get?.query).toMatchObject({ policies: 'true' });
        const put = server.requests.find((request) => request.method === 'PUT');
        expect(JSON.parse(put?.body ?? '')).toEqual({
          policies: [],
          project_role: 'ProjectManager'
        });
        expect(
          server.requests.some((request) => request.method === 'DELETE')
        ).toBe(true);
      }
    );
  });
});
