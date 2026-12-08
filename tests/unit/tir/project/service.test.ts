import type { ConfigFile } from '../../../../src/config/index.js';
import { AppError, EXIT_CODES } from '../../../../src/core/errors.js';
import type { TirProjectClient } from '../../../../src/tir/project/index.js';
import { TirProjectService } from '../../../../src/tir/project/service.js';

function createConfig(): ConfigFile {
  return {
    default: 'work',
    profiles: {
      work: {
        api_key: 'api-key',
        auth_token: 'auth-token',
        tir: { account_id: '11', location: 'Delhi', project_id: '33' }
      }
    }
  };
}

function createServiceFixture(methods: Partial<TirProjectClient> = {}) {
  const client: TirProjectClient = {
    listMembers: vi.fn(),
    listProjects: vi.fn(),
    ...methods
  };

  const service = new TirProjectService({
    createTirProjectClient: () => client,
    store: {
      configPath: '/tmp/e2ectl-config.json',
      read: () => Promise.resolve(createConfig())
    }
  });

  return { service };
}

describe('TirProjectService members', () => {
  it('lists every member with name, email and role, sorted by id', async () => {
    const listMembers = vi.fn(() =>
      Promise.resolve([
        {
          created_by: { email: 'ignored@example.com' },
          id: 9,
          project_id: 33,
          role: 'Member',
          team_member: {
            iam_user: {
              added_user: { email: 'ravi@example.com', name: 'Ravi' }
            }
          }
        },
        {
          id: 7,
          project_id: 33,
          role: 'ProjectLead',
          team_member: {
            iam_user: {
              added_user: { email: 'asha@example.com', name: 'Asha' }
            }
          }
        }
      ])
    );
    const { service } = createServiceFixture({ listMembers });

    const result = await service.listMembers({ profile: 'work' });

    expect(listMembers).toHaveBeenCalledWith('33');
    expect(result).toEqual({
      action: 'member-list',
      items: [
        {
          email: 'asha@example.com',
          id: 7,
          name: 'Asha',
          role: 'ProjectLead'
        },
        {
          email: 'ravi@example.com',
          id: 9,
          name: 'Ravi',
          role: 'Member'
        }
      ],
      project_id: 33
    });
  });

  it('passes a role refusal through unchanged', async () => {
    const forbidden = new AppError('Forbidden', {
      code: 'TIR_FORBIDDEN',
      exitCode: EXIT_CODES.general,
      httpStatus: 403
    });
    const listMembers = vi.fn(() => Promise.reject(forbidden));
    const { service } = createServiceFixture({ listMembers });

    await expect(service.listMembers({ profile: 'work' })).rejects.toBe(
      forbidden
    );
  });
});
