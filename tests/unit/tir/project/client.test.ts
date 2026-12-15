import { TirProjectApiClient } from '../../../../src/tir/project/client.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

describe('TirProjectApiClient writes', () => {
  it('sends project calls per account, without the project context', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirProjectApiClient(transport);
    const body = { description: 'Model training', project_name: 'research' };

    await client.createProject('11', 'Chennai', body);
    await client.getProject('11', 44);
    await client.updateProject('11', 44, body);
    await client.deleteProject('11', 44);

    expect(calls).toEqual([
      {
        method: 'POST',
        options: {
          body,
          includeProjectContext: false,
          query: { active_iam: '11', location: 'Chennai' }
        },
        path: '/projects/'
      },
      {
        method: 'GET',
        options: { includeProjectContext: false, query: { active_iam: '11' } },
        path: '/projects/44/'
      },
      {
        method: 'REQUEST',
        options: {
          body,
          includeProjectContext: false,
          method: 'PUT',
          path: '/projects/44/',
          query: { active_iam: '11' }
        }
      },
      {
        method: 'DELETE',
        options: { includeProjectContext: false, query: { active_iam: '11' } },
        path: '/projects/44/'
      }
    ]);
  });

  it('sends member, user, policy and invite calls with the project context', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirProjectApiClient(transport);
    const access = { policies: [5], project_role: 'Member' };
    const invite = {
      email: 'new@example.com',
      projects: [
        { policies: [], project_id: 33, project_role: 'ProjectLead' }
      ] as [{ policies: number[]; project_id: number; project_role: string }],
      role: 'IAMUser' as const
    };

    await client.addMember('33', { ...access, iam_member_id: 9 });
    await client.getMember('33', 7);
    await client.updateMember('33', 7, access);
    await client.removeMember('33', 7);
    await client.listAccountUsers();
    await client.listPolicies();
    await client.inviteUser(invite);

    expect(calls).toEqual([
      {
        method: 'POST',
        options: { body: { ...access, iam_member_id: 9 } },
        path: '/projects/33/members/'
      },
      {
        method: 'GET',
        options: { query: { policies: 'true' } },
        path: '/projects/33/members/7/'
      },
      {
        method: 'REQUEST',
        options: {
          body: access,
          method: 'PUT',
          path: '/projects/33/members/7/'
        }
      },
      {
        method: 'DELETE',
        options: undefined,
        path: '/projects/33/members/7/'
      },
      { method: 'GET', options: undefined, path: '/users/iams/' },
      { method: 'GET', options: undefined, path: '/users/policies/' },
      {
        method: 'POST',
        options: { body: invite },
        path: '/users/invites/create/'
      }
    ]);
  });

  it('lists the members of a project', async () => {
    const { calls, transport } = createStubTransport([]);

    await new TirProjectApiClient(transport).listMembers('33');

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/projects/33/members/' }
    ]);
  });
});
