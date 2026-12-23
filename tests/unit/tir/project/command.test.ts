import { createProgram } from '../../../../src/app/program.js';
import type { ProfileConfig } from '../../../../src/config/index.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { CliError } from '../../../../src/core/errors.js';
import type { TirAccountClient } from '../../../../src/tir/account/index.js';
import type { TirProjectClient } from '../../../../src/tir/project/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

interface Harness {
  getMember: TirProjectClient['getMember'];
  listMembers: TirProjectClient['listMembers'];
  listProjects: TirProjectClient['listProjects'];
  output: string;
  store: ConfigStore;
}

async function runTir(
  args: string[],
  profile: Partial<ProfileConfig> = {},
  withProfile = true,
  store = new ConfigStore({
    configPath: createTestConfigPath('tir-project-command-test')
  })
): Promise<Harness> {
  if (withProfile) {
    await store.upsertProfile('work', {
      api_key: 'key',
      auth_token: 'token',
      ...profile
    });
  }
  const stdout = new MemoryWriter();
  const accountClient: TirAccountClient = {
    listAccounts: vi.fn(() =>
      Promise.resolve([
        {
          has_tir_access: true,
          id: 11,
          owner: { email: 'owner@example.com', name: 'Owner' },
          role: 'Owner'
        },
        { has_tir_access: false, id: 22, role: 'Member' }
      ])
    )
  };
  const listProjects = vi.fn(() =>
    Promise.resolve([
      {
        created_at: '2026-01-02T03:04:05Z',
        project_id: 33,
        project_name: 'research'
      }
    ])
  );
  const listMembers = vi.fn(() =>
    Promise.resolve([
      {
        id: 7,
        project_id: 33,
        role: 'ProjectLead',
        team_member: {
          iam_user: {
            added_user: { email: 'asha@example.com', name: 'Asha' }
          }
        }
      },
      {
        id: 8,
        project_id: 33,
        role: 'Member',
        team_member: {
          iam_user: {
            added_user: { email: 'ravi@example.com', name: 'Ravi' }
          }
        }
      }
    ])
  );
  const getMember = vi.fn(() =>
    Promise.resolve({
      id: 8,
      policies: [501, 502],
      project_id: 33,
      role: 'Member',
      team_member: {
        iam_user: {
          added_user: { email: 'ravi@example.com', name: 'Ravi' }
        }
      }
    })
  );
  const listPolicies = vi.fn(() =>
    Promise.resolve([
      { id: 501, name: 'read' },
      { id: 502, name: 'write' }
    ])
  );
  const projectClient = {
    getMember,
    listMembers,
    listPolicies,
    listProjects
  } as unknown as TirProjectClient;
  const program = createProgram(
    createTestRuntime({
      createTirAccountClient: () => accountClient,
      createTirProjectClient: () => projectClient,
      stdout,
      store
    })
  );

  await program.parseAsync(['node', 'e2ectl', ...args]);

  return {
    getMember,
    listMembers,
    listProjects,
    output: stdout.buffer,
    store
  };
}

async function captureError(
  args: string[],
  profile: Partial<ProfileConfig> = {},
  withProfile = true
): Promise<CliError> {
  try {
    await runTir(args, profile, withProfile);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(CliError);
    return error as CliError;
  }

  throw new Error('Expected a CliError.');
}

describe('tir project list', () => {
  it('lists the projects of the account passed with --account-id', async () => {
    const { output, listProjects } = await runTir([
      'tir',
      'project',
      'list',
      '--account-id',
      '11'
    ]);

    expect(listProjects).toHaveBeenCalledWith('11');
    expect(output).toContain('research');
    expect(output).toContain(
      'e2ectl configure --tir-account-id 11 --tir-project-id <id>'
    );
  });

  it('uses the saved TIR account and emits JSON', async () => {
    const { output } = await runTir(['--json', 'tir', 'project', 'list'], {
      tir: { account_id: '11' }
    });

    expect(JSON.parse(output)).toEqual({
      account_id: 11,
      action: 'list',
      items: [{ created_at: '2026-01-02T03:04:05Z', id: 33, name: 'research' }]
    });
  });

  it('says to run tir account list when no account is chosen', async () => {
    const error = await captureError(['tir', 'project', 'list']);

    expect(error.code).toBe('MISSING_TIR_ACCOUNT');
    expect(error.suggestion).toContain('account list');
  });
});

describe('tir configure', () => {
  const flags = [
    '--account-id',
    '11',
    '--project-id',
    '33',
    '--location',
    'Chennai'
  ];

  it('checks the values against TIR and saves them in the default profile', async () => {
    const { output, store } = await runTir(['tir', 'configure', ...flags], {
      myaccount: { location: 'Delhi', project_id: '5' }
    });

    expect(output).toBe(
      'TIR context saved for profile "work": account 11 (owner@example.com), project 33 (research), Chennai.\n'
    );
    const saved = (await store.read()).profiles.work;
    expect(saved?.tir).toEqual({
      account_id: '11',
      location: 'Chennai',
      project_id: '33'
    });
    expect(saved?.myaccount?.project_id).toBe('5');
  });

  it('emits the shared --json shape', async () => {
    const { output } = await runTir([
      '--json',
      'tir',
      'configure',
      ...flags,
      '--profile',
      'work'
    ]);

    expect(JSON.parse(output)).toEqual({
      account: { email: 'owner@example.com', id: 11, name: 'Owner' },
      action: 'configure',
      profile: 'work',
      location: 'Chennai',
      platform: 'tir',
      project: { id: 33, name: 'research' }
    });
  });

  it('names the flag to add without a terminal', async () => {
    const error = await captureError([
      'tir',
      'configure',
      '--account-id',
      '11'
    ]);

    expect(error.message).toBe('No TIR project and location given.');
    expect(error.suggestion).toContain('--project-id <id>');
  });

  it('refuses a project outside the account', async () => {
    const error = await captureError([
      'tir',
      'configure',
      '--account-id',
      '11',
      '--project-id',
      '44',
      '--location',
      'Delhi'
    ]);

    expect(error.message).toBe('TIR project 44 was not found in account 11.');
  });

  it('refuses to save when there is no profile', async () => {
    const error = await captureError(['tir', 'configure', ...flags], {}, false);

    expect(error.code).toBe('PROFILE_NOT_FOUND');
    expect(error.suggestion).toContain('e2ectl configure');
  });
});

describe('tir project member get', () => {
  it("shows a member's current policy names", async () => {
    const { getMember, output } = await runTir(
      ['tir', 'project', 'member', 'get', '8'],
      { tir: { account_id: '11', location: 'Delhi', project_id: '33' } }
    );

    expect(getMember).toHaveBeenCalledWith('33', 8);
    expect(output).toContain('Policies: read (501), write (502)');
  });

  it('emits the current policies in --json', async () => {
    const { output } = await runTir(
      ['--json', 'tir', 'project', 'member', 'get', '8'],
      { tir: { account_id: '11', location: 'Delhi', project_id: '33' } }
    );
    expect(JSON.parse(output)).toMatchObject({
      action: 'member-get',
      item: {
        id: 8,
        policies: [
          { id: 501, name: 'read' },
          { id: 502, name: 'write' }
        ]
      }
    });
  });
});

describe('tir project member list', () => {
  it('lists the members of the saved project with their role', async () => {
    const { listMembers, output } = await runTir(
      ['tir', 'project', 'member', 'list'],
      {
        tir: { account_id: '11', location: 'Delhi', project_id: '33' }
      }
    );

    expect(listMembers).toHaveBeenCalledWith('33');
    expect(output).toContain('asha@example.com');
    expect(output).toContain('ProjectLead');
    expect(output).not.toContain('member get');
  });

  it('emits the list envelope for one project', async () => {
    const { output } = await runTir(
      ['--json', 'tir', 'project', 'member', 'list', '--project-id', '33'],
      { tir: { account_id: '11', location: 'Delhi' } }
    );

    expect(JSON.parse(output)).toEqual({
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
          id: 8,
          name: 'Ravi',
          role: 'Member'
        }
      ],
      project_id: 33
    });
  });
});
