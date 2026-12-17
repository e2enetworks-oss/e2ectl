import type { ConfigFile } from '../../../../src/config/index.js';
import {
  AppError,
  type CliError,
  EXIT_CODES
} from '../../../../src/core/errors.js';
import type { TirProjectClient } from '../../../../src/tir/project/index.js';
import { renderTirProjectMemberResult } from '../../../../src/tir/project/formatter.js';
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

function unexpected(name: string) {
  return vi.fn(() => Promise.reject(new Error(`${name} was not expected`)));
}

function createServiceFixture(
  methods: Partial<TirProjectClient> = {},
  io: { answer?: string; isInteractive?: boolean } = {}
) {
  const mocks = {
    addMember: unexpected('addMember'),
    createProject: unexpected('createProject'),
    deleteProject: unexpected('deleteProject'),
    getMember: unexpected('getMember'),
    getProject: unexpected('getProject'),
    inviteUser: unexpected('inviteUser'),
    listAccountUsers: unexpected('listAccountUsers'),
    listMembers: unexpected('listMembers'),
    listPolicies: unexpected('listPolicies'),
    listProjects: unexpected('listProjects'),
    removeMember: unexpected('removeMember'),
    updateMember: unexpected('updateMember'),
    updateProject: unexpected('updateProject')
  };
  const client: TirProjectClient = { ...mocks, ...methods };
  const prompt = vi.fn((_question: string) => Promise.resolve(io.answer ?? ''));

  const service = new TirProjectService({
    createTirProjectClient: () => client,
    isInteractive: io.isInteractive ?? false,
    prompt,
    store: {
      configPath: '/tmp/e2ectl-config.json',
      read: () => Promise.resolve(createConfig())
    }
  });

  return { mocks, prompt, service };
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

const PROJECT = {
  created_at: '2026-11-02T10:00:00Z',
  description: 'Model training',
  project_id: 44,
  project_name: 'research-team'
};

function member(id: number, role: string, email: string, policies?: number[]) {
  return {
    id,
    project_id: 33,
    role,
    team_member: {
      iam_user: { added_user: { email, name: email.split('@')[0] ?? '' } }
    },
    ...(policies === undefined ? {} : { policies })
  };
}

async function usageError(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error: unknown) {
    return error as CliError;
  }
  throw new Error('Expected an error.');
}

describe('TirProjectService project create', () => {
  it('creates the project in the account and location of the context', async () => {
    const createProject = vi.fn(() => Promise.resolve(PROJECT));
    const { service } = createServiceFixture({ createProject });

    const result = await service.create({
      description: ' Model training ',
      name: ' research-team '
    });

    expect(createProject).toHaveBeenCalledWith('11', 'Delhi', {
      description: 'Model training',
      project_name: 'research-team'
    });
    expect(result).toEqual({
      account_id: 11,
      action: 'create',
      items: [
        {
          created_at: '2026-11-02T10:00:00Z',
          description: 'Model training',
          id: 44,
          name: 'research-team'
        }
      ]
    });
  });

  it('sends no description when none is given and reads null as empty', async () => {
    const createProject = vi.fn(() =>
      Promise.resolve({ ...PROJECT, description: null })
    );
    const { service } = createServiceFixture({ createProject });

    const result = await service.create({ name: 'research-team' });

    expect(createProject).toHaveBeenCalledWith('11', 'Delhi', {
      project_name: 'research-team'
    });
    expect(result.items[0].description).toBe('');
  });

  it.each([
    ['has spaces', 'research team'],
    ['is too long', 'a'.repeat(51)]
  ])('refuses a name that %s before any call', async (_label, name) => {
    const { service } = createServiceFixture();

    const error = await usageError(service.create({ name }));

    expect(error.code).toBe('USAGE');
    expect(error.exitCode).toBe(EXIT_CODES.usage);
  });

  it('sends a long description as it is, like the console', async () => {
    const description = 'x'.repeat(1000);
    const createProject = vi.fn(() =>
      Promise.resolve({ ...PROJECT, description })
    );
    const { service } = createServiceFixture({ createProject });

    await service.create({ description, name: 'ok' });

    expect(createProject).toHaveBeenCalledWith('11', 'Delhi', {
      description,
      project_name: 'ok'
    });
  });
});

describe('TirProjectService project create that could not be set up', () => {
  const failure = (apiErrors: string, httpStatus = 400): AppError =>
    new AppError('TIR refused the request.', {
      apiErrors,
      code: httpStatus < 500 ? 'TIR_REQUEST_FAILED' : 'TIR_WRITE_UNCERTAIN',
      exitCode: EXIT_CODES.general,
      httpStatus
    });

  it.each([
    ['Chennai3', 'E2E_TIR_LOCATION=Delhi'],
    ['Delhi', 'Try again later']
  ])('says %s could not be set up', async (location, next) => {
    const { service } = createServiceFixture({
      createProject: () => Promise.reject(failure('Namespace creation failed'))
    });

    const error = await service
      .create({ location, name: 'ok' })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'TIR_PROJECT_SETUP_FAILED',
      message: `TIR could not set the project up in ${location}, so it was not created.`
    });
    expect((error as AppError).suggestion).toContain(next);
  });

  it.each([
    ['another refusal', failure('Name already exists')],
    ['a server error', failure('Namespace creation failed', 500)],
    ['a fault in the CLI', new Error('fetch is not defined')]
  ])('leaves %s as it is', async (_label, refused) => {
    const { service } = createServiceFixture({
      createProject: () => Promise.reject(refused)
    });

    await expect(service.create({ name: 'ok' })).rejects.toBe(refused);
  });
});

describe('TirProjectService project update', () => {
  it('resends the name when only the description changes', async () => {
    const getProject = vi.fn(() => Promise.resolve(PROJECT));
    const updateProject = vi.fn(() =>
      Promise.resolve({ ...PROJECT, description: 'New text' })
    );
    const { service } = createServiceFixture({ getProject, updateProject });

    const result = await service.update('44', { description: 'New text' });

    expect(getProject).toHaveBeenCalledWith('11', 44);
    expect(updateProject).toHaveBeenCalledWith('11', 44, {
      description: 'New text',
      project_name: 'research-team'
    });
    expect(result).toMatchObject({
      action: 'update',
      changed: true,
      item: { description: 'New text', name: 'research-team' },
      project_id: 44
    });
  });

  it('clears the description with an empty value', async () => {
    const updateProject = vi.fn(() =>
      Promise.resolve({ ...PROJECT, description: '' })
    );
    const { service } = createServiceFixture({
      getProject: vi.fn(() => Promise.resolve(PROJECT)),
      updateProject
    });

    await service.update('44', { description: '' });

    expect(updateProject).toHaveBeenCalledWith('11', 44, {
      description: '',
      project_name: 'research-team'
    });
  });

  it('writes nothing when the values are already set', async () => {
    const { mocks, service } = createServiceFixture({
      getProject: vi.fn(() => Promise.resolve(PROJECT))
    });

    const result = await service.update('44', { name: 'research-team' });

    expect(result.changed).toBe(false);
    expect(mocks.updateProject).not.toHaveBeenCalled();
  });

  it('asks for a flag when nothing is given', async () => {
    const { service } = createServiceFixture();

    const error = await usageError(service.update('44', {}));

    expect(error.message).toBe('Nothing to update.');
  });

  it('refuses a project id that is not a positive number', async () => {
    const { service } = createServiceFixture();

    const error = await usageError(service.update('0', { name: 'x' }));

    expect(error.code).toBe('INVALID_NUMERIC_ID');
  });
});

describe('TirProjectService project delete', () => {
  it('names the project and what is lost, then deletes it once the name is typed', async () => {
    const deleteProject = vi.fn(() => Promise.resolve());
    const { prompt, service } = createServiceFixture(
      { deleteProject, getProject: vi.fn(() => Promise.resolve(PROJECT)) },
      { answer: 'research-team', isInteractive: true }
    );

    const result = await service.delete('44', {});

    expect(prompt).toHaveBeenCalledWith(
      'Delete TIR project 44 (research-team)? Every resource in it is deleted in every location, not only this one: containers, VMs, endpoints, datasets, training clusters and the rest. Its members lose access and its policies are deleted. This cannot be undone.\nType the project name to confirm (research-team): '
    );
    expect(deleteProject).toHaveBeenCalledWith('11', 44);
    expect(result).toEqual({
      action: 'delete',
      cancelled: false,
      project_id: 44,
      waited: false
    });
  });

  it.each(['y', 'yes', 'research', 'Research-Team', ''])(
    'deletes nothing when %j is typed instead of the project name',
    async (answer) => {
      const { mocks, service } = createServiceFixture(
        { getProject: vi.fn(() => Promise.resolve(PROJECT)) },
        { answer, isInteractive: true }
      );

      const result = await service.delete('44', {});

      expect(result.cancelled).toBe(true);
      expect(mocks.deleteProject).not.toHaveBeenCalled();
    }
  );

  it('skips the typed confirmation with --force', async () => {
    const deleteProject = vi.fn(() => Promise.resolve());
    const { prompt, service } = createServiceFixture(
      { deleteProject, getProject: vi.fn(() => Promise.resolve(PROJECT)) },
      { isInteractive: true }
    );

    const result = await service.delete('44', { force: true });

    expect(prompt).not.toHaveBeenCalled();
    expect(result.cancelled).toBe(false);
    expect(deleteProject).toHaveBeenCalledWith('11', 44);
  });

  it('needs --force without a terminal', async () => {
    const { mocks, service } = createServiceFixture({
      getProject: vi.fn(() => Promise.resolve(PROJECT))
    });

    const error = await usageError(service.delete('44', {}));

    expect(error.code).toBe('CONFIRMATION_REQUIRED');
    expect(mocks.deleteProject).not.toHaveBeenCalled();
  });

  it('warns when the deleted project is the one the context uses', async () => {
    const { service } = createServiceFixture({
      deleteProject: vi.fn(() => Promise.resolve()),
      getProject: vi.fn(() => Promise.resolve({ ...PROJECT, project_id: 33 }))
    });

    const result = await service.delete('33', { force: true });

    expect(result.warnings?.[0]).toContain(
      'Your TIR context still points at project 33'
    );
  });
});

describe('TirProjectService member add', () => {
  const policies = vi.fn(() =>
    Promise.resolve([
      { id: 5, name: 'data-scientists' },
      { id: 6, name: 'readers' }
    ])
  );

  it('adds a user who is already in the account', async () => {
    const addMember = vi.fn(() =>
      Promise.resolve(member(70, 'Member', 'ravi@example.com'))
    );
    const { service } = createServiceFixture({
      addMember,
      listAccountUsers: vi.fn(() =>
        Promise.resolve([{ added_user: { email: 'Ravi@Example.com' }, id: 9 }])
      ),
      listMembers: vi.fn(() => Promise.resolve([])),
      listPolicies: policies
    });

    const result = await service.addMember({
      email: 'ravi@example.com',
      policy: ['readers', 'data-scientists'],
      role: 'member'
    });

    expect(addMember).toHaveBeenCalledWith('33', {
      iam_member_id: 9,
      policies: [6, 5],
      project_role: 'Member'
    });
    expect(result).toEqual({
      action: 'member-add',
      email: 'ravi@example.com',
      invited: false,
      member_id: 70,
      project_id: 33,
      role: 'Member'
    });
  });

  it('invites an email with no user in the account', async () => {
    const inviteUser = vi.fn(() => Promise.resolve());
    const { mocks, service } = createServiceFixture({
      inviteUser,
      listAccountUsers: vi.fn(() => Promise.resolve([])),
      listMembers: vi.fn(() => Promise.resolve([]))
    });

    const result = await service.addMember({
      email: 'new@example.com',
      role: 'project-lead'
    });

    expect(inviteUser).toHaveBeenCalledWith({
      email: 'new@example.com',
      projects: [{ policies: [], project_id: 33, project_role: 'ProjectLead' }],
      role: 'IAMUser'
    });
    expect(mocks.listPolicies).not.toHaveBeenCalled();
    expect(result).toMatchObject({ invited: true, member_id: null });
  });

  it('refuses an email that is already a member', async () => {
    const { mocks, service } = createServiceFixture({
      listMembers: vi.fn(() =>
        Promise.resolve([member(7, 'Member', 'asha@example.com')])
      )
    });

    const error = await usageError(
      service.addMember({ email: 'ASHA@example.com', role: 'project-manager' })
    );

    expect(error.code).toBe('TIR_PROJECT_MEMBER_EXISTS');
    expect(error.suggestion).toContain('project member update 7');
    expect(mocks.addMember).not.toHaveBeenCalled();
  });

  it('points at IAM when the email is an Owner, Admin or Team Lead row', async () => {
    const { mocks, service } = createServiceFixture({
      listMembers: vi.fn(() =>
        Promise.resolve([member(2, 'TeamLead', 'lead@example.com')])
      )
    });

    const error = await usageError(
      service.addMember({ email: 'lead@example.com', role: 'project-lead' })
    );

    expect(error.code).toBe('TIR_PROJECT_MEMBER_EXISTS');
    expect(error.suggestion).toBe(
      'Change it under Identity & Access Management (IAM) in the console.'
    );
    expect(mocks.addMember).not.toHaveBeenCalled();
  });

  it('needs a policy for the member role, before any call', async () => {
    const { service } = createServiceFixture();

    const error = await usageError(
      service.addMember({ email: 'a@example.com', role: 'member' })
    );

    expect(error.message).toBe('A project member needs at least one policy.');
  });

  it('refuses a policy for a lead or manager', async () => {
    const { service } = createServiceFixture();

    const error = await usageError(
      service.addMember({
        email: 'a@example.com',
        policy: ['readers'],
        role: 'project-lead'
      })
    );

    expect(error.message).toBe('--policy applies only to --role member.');
  });

  it('refuses a malformed email', async () => {
    const { service } = createServiceFixture();

    const error = await usageError(
      service.addMember({ email: 'not-an-email', role: 'project-lead' })
    );

    expect(error.code).toBe('USAGE');
  });

  it('lists the policies there are when a name is unknown', async () => {
    const { service } = createServiceFixture({
      listMembers: vi.fn(() => Promise.resolve([])),
      listPolicies: policies
    });

    const error = await usageError(
      service.addMember({
        email: 'a@example.com',
        policy: ['writers'],
        role: 'member'
      })
    );

    expect(error.code).toBe('TIR_PROJECT_POLICY_NOT_FOUND');
    expect(error.suggestion).toBe(
      'Policies in this project: data-scientists, readers.'
    );
  });

  it('says where to create a policy when the project has none', async () => {
    const { service } = createServiceFixture({
      listMembers: vi.fn(() => Promise.resolve([])),
      listPolicies: vi.fn(() => Promise.resolve([]))
    });

    const error = await usageError(
      service.addMember({
        email: 'a@example.com',
        policy: ['readers'],
        role: 'member'
      })
    );

    expect(error.suggestion).toContain('has no policies yet');
  });

  it('refuses a policy name two policies share', async () => {
    const { service } = createServiceFixture({
      listMembers: vi.fn(() => Promise.resolve([])),
      listPolicies: vi.fn(() =>
        Promise.resolve([
          { id: 5, name: 'readers' },
          { id: 8, name: 'readers' }
        ])
      )
    });

    const error = await usageError(
      service.addMember({
        email: 'a@example.com',
        policy: ['readers'],
        role: 'member'
      })
    );

    expect(error.code).toBe('TIR_PROJECT_POLICY_AMBIGUOUS');
  });
});

describe('TirProjectService member update', () => {
  it('writes nothing when the member already has those policies', async () => {
    const getMember = vi.fn((_project: string, _id: number) =>
      Promise.resolve(member(8, 'Member', 'ravi@example.com', [6, 5]))
    );
    const { mocks, service } = createServiceFixture({
      getMember,
      listPolicies: vi.fn(() =>
        Promise.resolve([
          { id: 5, name: 'data-scientists' },
          { id: 6, name: 'readers' }
        ])
      )
    });

    const result = await service.updateMember('8', {
      policy: ['data-scientists', 'readers']
    });

    expect(getMember).toHaveBeenCalledWith('33', 8);
    expect(result.changed).toBe(false);
    expect(mocks.updateMember).not.toHaveBeenCalled();
  });

  it('turns a member into a project manager with no policies', async () => {
    const updateMember = vi.fn(() =>
      Promise.resolve(member(8, 'ProjectManager', 'ravi@example.com'))
    );
    const { service } = createServiceFixture({
      getMember: vi.fn(() =>
        Promise.resolve(member(8, 'Member', 'ravi@example.com', [5]))
      ),
      updateMember
    });

    const result = await service.updateMember('8', {
      role: 'project-manager'
    });

    expect(updateMember).toHaveBeenCalledWith('33', 8, {
      policies: [],
      project_role: 'ProjectManager'
    });
    expect(result).toEqual({
      action: 'member-update',
      changed: true,
      item: {
        email: 'ravi@example.com',
        id: 8,
        name: 'ravi',
        role: 'ProjectManager'
      },
      project_id: 33
    });
  });

  it('replaces the policies of a member, keeping the role', async () => {
    const updateMember = vi.fn(() =>
      Promise.resolve(member(8, 'Member', 'ravi@example.com'))
    );
    const { service } = createServiceFixture({
      getMember: vi.fn(() =>
        Promise.resolve(member(8, 'Member', 'ravi@example.com', [5]))
      ),
      listPolicies: vi.fn(() => Promise.resolve([{ id: 6, name: 'readers' }])),
      updateMember
    });

    await service.updateMember('8', { policy: ['readers'] });

    expect(updateMember).toHaveBeenCalledWith('33', 8, {
      policies: [6],
      project_role: 'Member'
    });
  });

  it('needs a policy to make a lead a member', async () => {
    const { mocks, service } = createServiceFixture({
      getMember: vi.fn(() =>
        Promise.resolve(member(8, 'ProjectLead', 'ravi@example.com'))
      )
    });

    const error = await usageError(
      service.updateMember('8', { role: 'member' })
    );

    expect(error.message).toBe('A project member needs at least one policy.');
    expect(mocks.updateMember).not.toHaveBeenCalled();
  });

  it('refuses an Owner, Admin or Team Lead row', async () => {
    const { service } = createServiceFixture({
      getMember: vi.fn(() =>
        Promise.resolve(member(2, 'Owner', 'owner@example.com'))
      )
    });

    const error = await usageError(
      service.updateMember('2', { role: 'member', policy: ['x'] })
    );

    expect(error.code).toBe('TIR_PROJECT_MEMBER_NOT_EDITABLE');
    expect(error.suggestion).toContain('Identity & Access Management');
  });

  it('asks for a flag when nothing is given', async () => {
    const { service } = createServiceFixture();

    const error = await usageError(service.updateMember('8', {}));

    expect(error.suggestion).toBe('Pass --role, --policy or both.');
  });
});

describe('TirProjectService member remove', () => {
  it('names the person and what they lose, then removes them once the email is typed', async () => {
    const removeMember = vi.fn(() => Promise.resolve());
    const { prompt, service } = createServiceFixture(
      {
        getMember: vi.fn(() =>
          Promise.resolve(member(8, 'Member', 'ravi@example.com'))
        ),
        removeMember
      },
      { answer: 'ravi@example.com', isInteractive: true }
    );

    const result = await service.removeMember('8', {});

    expect(prompt).toHaveBeenCalledWith(
      "Remove ravi@example.com (member 8) from TIR project 33? They lose access to the project and its resources. SSH keys already attached to resources stay until you remove them.\nType the member's email to confirm (ravi@example.com): "
    );
    expect(removeMember).toHaveBeenCalledWith('33', 8);
    expect(result).toEqual({
      action: 'member-remove',
      cancelled: false,
      member_id: 8,
      project_id: 33
    });
  });

  it.each([
    ['y', 'ravi@example.com'],
    ['ravi@example', 'ravi@example.com'],
    // Without an email to type, only --force removes the member.
    ['', '']
  ])('removes nothing when %j is typed for %j', async (answer, email) => {
    const { mocks, service } = createServiceFixture(
      { getMember: vi.fn(() => Promise.resolve(member(8, 'Member', email))) },
      { answer, isInteractive: true }
    );

    const result = await service.removeMember('8', {});

    expect(result.cancelled).toBe(true);
    expect(mocks.removeMember).not.toHaveBeenCalled();
  });

  it('refuses an Admin row before asking', async () => {
    const { prompt, service } = createServiceFixture({
      getMember: vi.fn(() =>
        Promise.resolve(member(3, 'Admin', 'admin@example.com'))
      )
    });

    const error = await usageError(service.removeMember('3', { force: true }));

    expect(error.code).toBe('TIR_PROJECT_MEMBER_NOT_EDITABLE');
    expect(prompt).not.toHaveBeenCalled();
  });
});

describe('TirProjectService member edges', () => {
  it('shows no policies without reading the policy list', async () => {
    const { mocks, service } = createServiceFixture({
      getMember: vi.fn(() =>
        Promise.resolve(member(8, 'ProjectLead', 'asha@example.com'))
      )
    });

    const result = await service.getMember('8', {});

    expect(result.item.policies).toEqual([]);
    expect(mocks.listPolicies).not.toHaveBeenCalled();
    expect(renderTirProjectMemberResult(result, false)).toContain(
      'Policies: none'
    );
  });

  it('names a policy by its id when the policy list cannot be read', async () => {
    const { service } = createServiceFixture({
      getMember: vi.fn(() =>
        Promise.resolve(member(8, 'Member', 'ravi@example.com', [501]))
      ),
      listPolicies: vi.fn(() => Promise.reject(new Error('forbidden')))
    });

    const result = await service.getMember('8', {});

    expect(result.item.policies).toEqual([{ id: 501, name: '501' }]);
  });

  it('invites past account users and members that carry no email', async () => {
    const inviteUser = vi.fn(() => Promise.resolve());
    const { service } = createServiceFixture({
      inviteUser,
      listAccountUsers: vi.fn(() => Promise.resolve([{ id: 9 }])),
      listMembers: vi.fn(() =>
        Promise.resolve([{ id: 4, project_id: 33, role: 'Member' }])
      )
    });

    const result = await service.addMember({
      email: 'new@example.com',
      role: 'project-lead'
    });

    expect(inviteUser).toHaveBeenCalled();
    expect(result).toMatchObject({ invited: true });
  });

  it('refuses a member row with no role', async () => {
    const { role: _role, ...noRole } = member(3, 'Member', 'x@example.com');
    const { service } = createServiceFixture({
      getMember: vi.fn(() => Promise.resolve(noRole))
    });

    const error = await usageError(
      service.updateMember('3', { role: 'member', policy: ['x'] })
    );

    expect(error.code).toBe('TIR_PROJECT_MEMBER_NOT_EDITABLE');
    expect(error.message).toBe(
      "Member 3 is the account's unknown role; their project access comes from that role."
    );
  });
});
