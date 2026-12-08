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
