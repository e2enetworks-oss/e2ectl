import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirProjectClient } from '../../../../src/tir/project/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

const PROJECT = {
  created_at: '2026-11-02T10:00:00Z',
  description: 'Model training',
  project_id: 44,
  project_name: 'research-team'
};

function memberRow(id: number, role: string, email: string) {
  return {
    id,
    project_id: 33,
    role,
    team_member: { iam_user: { added_user: { email, name: 'Ravi' } } }
  };
}

async function run(
  args: string[],
  methods: Partial<TirProjectClient>,
  options: { answer?: string; isInteractive?: boolean } = {}
) {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-project-write-test')
  });
  await store.upsertProfile('work', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '11', location: 'Chennai', project_id: '33' }
  });
  const stdout = new MemoryWriter();
  const stderr = new MemoryWriter();
  const prompt = vi.fn((_question: string) =>
    Promise.resolve(options.answer ?? '')
  );
  const program = createProgram(
    createTestRuntime({
      createTirProjectClient: () => methods as TirProjectClient,
      isInteractive: options.isInteractive ?? false,
      prompt,
      stderr,
      stdout,
      store
    })
  );

  await program.parseAsync(['node', 'e2ectl', ...args]);

  return { prompt, stderr: stderr.buffer, stdout: stdout.buffer };
}

describe('tir project create', () => {
  it('creates a project and points at e2ectl configure', async () => {
    const createProject = vi.fn(() => Promise.resolve(PROJECT));

    const { stdout } = await run(
      [
        'tir',
        'project',
        'create',
        '--name',
        'research-team',
        '--description',
        'Model training'
      ],
      { createProject }
    );

    expect(createProject).toHaveBeenCalledWith('11', 'Chennai', {
      description: 'Model training',
      project_name: 'research-team'
    });
    expect(stdout).toContain('Created TIR project 44 (research-team).');
    expect(stdout).toContain(
      'e2ectl configure --tir-account-id 11 --tir-project-id 44 --tir-location <Delhi|Chennai|Chennai3>'
    );
  });

  it('emits the create envelope', async () => {
    const { stdout } = await run(
      ['--json', 'tir', 'project', 'create', '--name', 'research-team'],
      { createProject: vi.fn(() => Promise.resolve(PROJECT)) }
    );

    expect(JSON.parse(stdout)).toEqual({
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
});

describe('tir project update', () => {
  it('says when it changed the project', async () => {
    const { stdout } = await run(
      ['tir', 'project', 'update', '44', '--name', 'vision'],
      {
        getProject: vi.fn(() => Promise.resolve(PROJECT)),
        updateProject: vi.fn(() =>
          Promise.resolve({ ...PROJECT, project_name: 'vision' })
        )
      }
    );

    expect(stdout).toContain('Updated TIR project 44.');
    expect(stdout).toContain('vision');
  });

  it('says when nothing changed', async () => {
    const { stdout } = await run(
      ['tir', 'project', 'update', '44', '--description', 'Model training'],
      { getProject: vi.fn(() => Promise.resolve(PROJECT)) }
    );

    expect(stdout).toContain('already has those values; nothing changed.');
  });
});

describe('tir project delete', () => {
  it('deletes with --force and warns on stderr about the saved context', async () => {
    const deleteProject = vi.fn(() => Promise.resolve());

    const { stderr, stdout } = await run(
      ['tir', 'project', 'delete', '33', '--force'],
      {
        deleteProject,
        getProject: vi.fn(() => Promise.resolve({ ...PROJECT, project_id: 33 }))
      }
    );

    expect(deleteProject).toHaveBeenCalledWith('11', 33);
    expect(stdout).toBe(
      'Deleted TIR project 33. Its resources are being deleted in the background, in every location.\n'
    );
    expect(stderr).toContain('Your TIR context still points at project 33.');
  });

  it('keeps the warning in the JSON document, not on stderr', async () => {
    const { stderr, stdout } = await run(
      ['--json', 'tir', 'project', 'delete', '33', '--force'],
      {
        deleteProject: vi.fn(() => Promise.resolve()),
        getProject: vi.fn(() => Promise.resolve({ ...PROJECT, project_id: 33 }))
      }
    );

    expect(stderr).toBe('');
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'delete',
      cancelled: false,
      project_id: 33,
      waited: false
    });
  });

  it('says the deletion was cancelled when y is typed instead of the name', async () => {
    const { stdout } = await run(
      ['tir', 'project', 'delete', '44'],
      { getProject: vi.fn(() => Promise.resolve(PROJECT)) },
      { answer: 'y', isInteractive: true }
    );

    expect(stdout).toBe('Deletion cancelled.\n');
  });

  it('deletes once the project name is typed in a terminal', async () => {
    const deleteProject = vi.fn(() => Promise.resolve());
    const { prompt, stdout } = await run(
      ['tir', 'project', 'delete', '44'],
      { deleteProject, getProject: vi.fn(() => Promise.resolve(PROJECT)) },
      { answer: 'research-team', isInteractive: true }
    );

    expect(prompt.mock.calls[0]?.[0]).toContain(
      'Type the project name to confirm (research-team): '
    );
    expect(deleteProject).toHaveBeenCalledWith('11', 44);
    expect(stdout).toContain('Deleted TIR project 44.');
  });

  it('needs --force with --json, even in a terminal', async () => {
    const deleteProject = vi.fn(() => Promise.resolve());

    await expect(
      run(
        ['--json', 'tir', 'project', 'delete', '44'],
        { deleteProject, getProject: vi.fn(() => Promise.resolve(PROJECT)) },
        { answer: 'research-team', isInteractive: true }
      )
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(deleteProject).not.toHaveBeenCalled();
  });
});

describe('tir project member add, update and remove', () => {
  it('collects repeated --policy values and reports an added member', async () => {
    const addMember = vi.fn(() =>
      Promise.resolve(memberRow(70, 'Member', 'ravi@example.com'))
    );

    const { stdout } = await run(
      [
        'tir',
        'project',
        'member',
        'add',
        '--email',
        'ravi@example.com',
        '--role',
        'member',
        '--policy',
        'readers',
        '--policy',
        'data scientists'
      ],
      {
        addMember,
        listAccountUsers: vi.fn(() =>
          Promise.resolve([
            { added_user: { email: 'ravi@example.com' }, id: 9 }
          ])
        ),
        listMembers: vi.fn(() => Promise.resolve([])),
        listPolicies: vi.fn(() =>
          Promise.resolve([
            { id: 5, name: 'data scientists' },
            { id: 6, name: 'readers' }
          ])
        )
      }
    );

    expect(addMember).toHaveBeenCalledWith('33', {
      iam_member_id: 9,
      policies: [6, 5],
      project_role: 'Member'
    });
    expect(stdout).toBe(
      'Added ravi@example.com to TIR project 33 as Member (member 70).\n'
    );
  });

  it('says an unknown email was invited', async () => {
    const { stdout } = await run(
      [
        'tir',
        'project',
        'member',
        'add',
        '--email',
        'new@example.com',
        '--role',
        'project-manager'
      ],
      {
        inviteUser: vi.fn(() => Promise.resolve()),
        listAccountUsers: vi.fn(() => Promise.resolve([])),
        listMembers: vi.fn(() => Promise.resolve([]))
      }
    );

    expect(stdout).toContain(
      'Invited new@example.com to TIR project 33 as ProjectManager.'
    );
    expect(stdout).toContain('once they accept it');
  });

  it('reports an updated member and an unchanged one', async () => {
    const changed = await run(
      ['tir', 'project', 'member', 'update', '8', '--role', 'project-lead'],
      {
        getMember: vi.fn(() =>
          Promise.resolve(memberRow(8, 'Member', 'ravi@example.com'))
        ),
        updateMember: vi.fn(() =>
          Promise.resolve(memberRow(8, 'ProjectLead', 'ravi@example.com'))
        )
      }
    );
    const unchanged = await run(
      ['tir', 'project', 'member', 'update', '8', '--role', 'project-lead'],
      {
        getMember: vi.fn(() =>
          Promise.resolve(memberRow(8, 'ProjectLead', 'ravi@example.com'))
        )
      }
    );

    expect(changed.stdout).toContain('Updated member 8 of TIR project 33.');
    expect(changed.stdout).toContain('ProjectLead');
    expect(unchanged.stdout).toContain(
      'Member 8 already has that access; nothing changed.'
    );
  });

  it('removes a member and says when removal was cancelled', async () => {
    const getMember = vi.fn(() =>
      Promise.resolve(memberRow(8, 'Member', 'ravi@example.com'))
    );
    const removed = await run(
      ['tir', 'project', 'member', 'remove', '8', '--force'],
      { getMember, removeMember: vi.fn(() => Promise.resolve()) }
    );
    const cancelled = await run(
      ['tir', 'project', 'member', 'remove', '8'],
      { getMember },
      { answer: 'y', isInteractive: true }
    );

    expect(removed.stdout).toBe('Removed member 8 from TIR project 33.\n');
    expect(cancelled.stdout).toBe('Removal cancelled.\n');
  });

  it('emits the member-remove envelope', async () => {
    const { stdout } = await run(
      ['--json', 'tir', 'project', 'member', 'remove', '8', '--force'],
      {
        getMember: vi.fn(() =>
          Promise.resolve(memberRow(8, 'Member', 'ravi@example.com'))
        ),
        removeMember: vi.fn(() => Promise.resolve())
      }
    );

    expect(JSON.parse(stdout)).toEqual({
      action: 'member-remove',
      cancelled: false,
      member_id: 8,
      project_id: 33
    });
  });
});

describe('tir project help', () => {
  function help(...path: string[]): string {
    let command = createProgram(createTestRuntime());
    for (const name of ['tir', 'project', ...path]) {
      command = command.commands.find((child) => child.name() === name)!;
    }
    return command.helpInformation().replaceAll(/\s+/g, ' ');
  }

  it('says who is added to a new project', () => {
    expect(help('create')).toContain(
      'the account Owner, its Admins and Team Leads are added to it, and so are you.'
    );
  });

  it.each([['add'], ['update']])(
    'says member %s can give only roles below your own',
    (name) => {
      expect(help('member', name)).toContain(
        'You can give only a role below your own project role; the API refuses the rest.'
      );
    }
  );

  it('uses a placeholder policy in the member add example', () => {
    let command = createProgram(createTestRuntime());
    for (const name of ['tir', 'project', 'member', 'add']) {
      command = command.commands.find((child) => child.name() === name)!;
    }
    let text = '';
    command.configureOutput({
      writeErr: () => undefined,
      writeOut: (chunk) => {
        text += chunk;
      }
    });
    command.outputHelp();
    expect(text.replaceAll(/\s+/g, ' ')).toContain('--policy <policy-name>');
    expect(text).not.toContain('notebook');
  });
});
