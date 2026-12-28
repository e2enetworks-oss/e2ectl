import { AppError } from '../../../../src/core/errors.js';
import { TirLoginApiClient } from '../../../../src/tir/training-cluster/login-client.js';
import { rewriteLoginError } from '../../../../src/tir/training-cluster/login-errors.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';
import { CLUSTER, clientMocks, runCli, type ClientMocks } from './fixtures.js';

const LOGIN = ['tir', 'training-cluster', 'login'];
const ON = {
  ...CLUSTER,
  ldap_details: {
    id: 9,
    mount_path: '/shared',
    name: 'ldap-9'
  },
  persistent_login_enabled: true
};

function mocksOn(): ClientMocks {
  const mocks = clientMocks();
  mocks.getCluster.mockResolvedValue(ON);
  return mocks;
}

async function runJson(
  args: string[],
  mocks: ClientMocks,
  options: Parameters<typeof runCli>[2] = {}
): Promise<Record<string, unknown>> {
  const { stdout } = await runCli(
    ['--json', ...LOGIN, ...args],
    mocks,
    options
  );
  expect(stdout).not.toMatch(/ldap|AAAA/i);
  return JSON.parse(stdout) as Record<string, unknown>;
}

function apiError(status: number, errors: unknown): AppError {
  return new AppError('TIR API request failed: Bad Request', {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    details: [`Errors: ${JSON.stringify(errors)}`],
    exitCode: 1,
    httpStatus: status
  });
}

describe('training-cluster login get, enable and disable', () => {
  it('shows the state and home directory, and never the server', async () => {
    const mocks = mocksOn();
    expect(await runJson(['get', '501'], mocks)).toEqual({
      action: 'login-get',
      item: {
        enabled: true,
        home_directory: '/shared/slinky-slurm-501/home',
        status: 'enabled'
      },
      training_cluster_id: 501
    });
    const human = await runCli([...LOGIN, 'get', '501'], mocks);
    expect(human.stdout).toContain('/shared/slinky-slurm-501/home');
  });

  it('reads off without asking for servers', async () => {
    const mocks = clientMocks();
    const { stdout } = await runCli([...LOGIN, 'get', '501'], mocks);
    expect(stdout).toContain('is off on training cluster 501');
    expect(mocks.login.listServers).not.toHaveBeenCalled();
  });

  it('enables on a mounted SFS after naming the restart', async () => {
    const mocks = clientMocks();
    const asked: string[] = [];
    mocks.login.enable.mockImplementation(() => {
      mocks.getCluster.mockResolvedValue(ON);
      mocks.login.listServers.mockResolvedValue([
        { id: 9, status: 'In Progress' }
      ]);
      return Promise.resolve();
    });
    const { stdout } = await runCli(
      [...LOGIN, 'enable', '501', '--sfs-id', '77'],
      mocks,
      { asked, confirm: true }
    );
    expect(asked[0]).toContain('restart');
    expect(asked[0]).toContain('SFS shared-a');
    expect(mocks.login.enable).toHaveBeenCalledWith(501, { sfs_id: 77 });
    expect(stdout).toContain('it takes a few minutes');
  });

  it('fails without --wait when E2E already undid the setup', async () => {
    const mocks = clientMocks();
    await expect(
      runCli([...LOGIN, 'enable', '501', '--sfs-id', '77', '--force'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE',
      doneIds: [501]
    });
  });

  it('does not call a failed login service already on', async () => {
    const mocks = mocksOn();
    mocks.login.listServers.mockResolvedValue([{ id: 9, status: 'Failed' }]);
    await expect(
      runCli([...LOGIN, 'enable', '501', '--sfs-id', '77'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE',
      suggestion: 'Contact support.'
    });
  });

  it('refuses to turn off login users a cluster has had from the start', async () => {
    const mocks = mocksOn();
    mocks.getCluster.mockResolvedValue({ ...ON, ldap_by_default: true });
    await expect(
      runCli([...LOGIN, 'disable', '501', '--force'], mocks)
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining(
        'Login User Management cannot be turned off'
      ) as unknown
    });
    expect(mocks.login.disable).not.toHaveBeenCalled();
  });

  it('points a refused switch at login get', async () => {
    const mocks = mocksOn();
    mocks.login.disable.mockRejectedValue(apiError(412, 'Failed to disable'));
    await expect(
      runCli([...LOGIN, 'disable', '501', '--force'], mocks)
    ).rejects.toMatchObject({
      message: 'E2E could not turn Login User Management on or off.',
      suggestion: expect.stringContaining('login get 501') as unknown
    });
  });

  it('waits until the server is ready', async () => {
    const mocks = clientMocks();
    mocks.login.enable.mockImplementation(() => {
      mocks.getCluster.mockResolvedValue(ON);
      return Promise.resolve();
    });
    const result = await runJson(
      ['enable', '501', '--sfs-id', '77', '--wait', '--force'],
      mocks
    );
    expect(result).toMatchObject({
      changed: true,
      item: { status: 'enabled' },
      waited: true
    });
  });

  it('fails the wait when E2E undoes the setup', async () => {
    // The cluster keeps reading as off: what a rolled back setup looks like.
    const mocks = clientMocks();
    await expect(
      runCli(
        [...LOGIN, 'enable', '501', '--sfs-id', '77', '--wait', '--force'],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE',
      doneIds: [501],
      exitCode: 1
    });
  });

  it('says the setup goes on when the wait runs out', async () => {
    const mocks = mocksOn();
    mocks.login.listServers.mockResolvedValue([{ id: 9, status: 'Enabling' }]);
    await expect(
      runCli(
        [
          ...LOGIN,
          'enable',
          '501',
          '--sfs-id',
          '77',
          '--wait',
          '--wait-timeout',
          '1s'
        ],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT' });
    expect(mocks.login.enable).not.toHaveBeenCalled();
  }, 30_000);

  it.each([
    [['--sfs-id', '77', '--pfs-id', '88'], 'exactly one'],
    [[], 'exactly one'],
    [['--sfs-id', '79'], 'not mounted']
  ])('refuses %j before the change', async (flags, message) => {
    const mocks = clientMocks();
    await expect(
      runCli([...LOGIN, 'enable', '501', ...flags, '--force'], mocks)
    ).rejects.toThrow(message);
    expect(mocks.login.enable).not.toHaveBeenCalled();
  });

  it('takes a PFS in Delhi only', async () => {
    const mocks = clientMocks();
    mocks.listStorage.mockResolvedValue([{ id: 88, name: 'pfs-a' }]);
    mocks.login.enable.mockImplementation(() => {
      mocks.getCluster.mockResolvedValue(ON);
      return Promise.resolve();
    });
    const args = [...LOGIN, 'enable', '501', '--pfs-id', '88', '--force'];
    await expect(runCli(args, mocks, { location: 'Chennai' })).rejects.toThrow(
      'Delhi only'
    );
    await runCli(args, mocks);
    expect(mocks.login.enable).toHaveBeenCalledExactlyOnceWith(501, {
      pfs_id: 88
    });
  });

  it('refuses to enable on a cluster that is not running', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({ ...CLUSTER, status: 'Creating' });
    await expect(
      runCli([...LOGIN, 'enable', '501', '--sfs-id', '77', '--force'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('disables after asking, and changes nothing on a no', async () => {
    const mocks = mocksOn();
    const no = await runCli([...LOGIN, 'disable', '501'], mocks, {
      confirm: false
    });
    expect(no.stdout).toBe('Cancelled; nothing changed.\n');
    expect(mocks.login.disable).not.toHaveBeenCalled();

    mocks.login.disable.mockImplementation(() => {
      mocks.getCluster.mockResolvedValue(CLUSTER);
      return Promise.resolve();
    });
    expect(await runJson(['disable', '501', '--force'], mocks)).toMatchObject({
      changed: true,
      item: { enabled: false, status: 'disabled' }
    });
  });

  it('notes when it is already on or off', async () => {
    const on = await runCli(
      [...LOGIN, 'enable', '501', '--sfs-id', '77'],
      mocksOn()
    );
    expect(on.stderr).toContain('is already on for training cluster 501;');
    expect(
      await runJson(['enable', '501', '--sfs-id', '77', '--wait'], mocksOn())
    ).toMatchObject({ changed: false, waited: true });
    const off = await runCli([...LOGIN, 'disable', '501'], clientMocks());
    expect(off.stderr).toContain('already off');
  });
});

describe('training-cluster login users', () => {
  it('lists users, or those of one group', async () => {
    const mocks = mocksOn();
    expect(await runJson(['user', 'list', '501'], mocks)).toMatchObject({
      items: [
        { gid: 1001, id: 22, name: 'ben', ssh_keys: [], uid: 1001 },
        {
          id: 21,
          name: 'asha',
          ssh_keys: [{ id: 301, name: 'laptop' }],
          created_by: 'owner@example.com'
        }
      ]
    });
    const { stdout } = await runCli(
      [...LOGIN, 'user', 'list', '501', '--group-id', '5'],
      mocks
    );
    expect(stdout).toContain('laptop (301)');
    expect(mocks.login.listGroupUsers).toHaveBeenCalledWith(9, 5);
  });

  it('creates a user with own keys and existing groups', async () => {
    const mocks = mocksOn();
    await runJson(
      // prettier-ignore
      ['user', 'create', '501', '--name', 'chen', '--ssh-key-id', '301', '--group-id', '5'],
      mocks
    );
    expect(mocks.login.createUser).toHaveBeenCalledWith(9, {
      allow_ssh: true,
      identity_group_ids: [5],
      login_name: 'chen',
      ssh_keys: [301]
    });
  });

  it('takes the login names E2E takes, underscores too', async () => {
    const mocks = mocksOn();
    await runJson(['user', 'create', '501', '--name', 'first_last'], mocks);
    expect(mocks.login.createUser.mock.calls[0]![1].login_name).toBe(
      'first_last'
    );
  });

  it('says what a user without a key still needs', async () => {
    const { stdout } = await runCli(
      [...LOGIN, 'user', 'create', '501', '--name', 'chen'],
      mocksOn()
    );
    expect(stdout).toContain('a first key cannot be added later');
    expect(stdout).toContain('once a group it is in has access');
  });

  it.each([
    [['--name', 'Chen'], 'lowercase'],
    [['--name', '_ab'], 'lowercase'],
    [['--name', `a${'b'.repeat(32)}`], '1 to 32'],
    [['--name', 'chen', '--ssh-key-id', '399'], 'not one of your keys'],
    [['--name', 'chen', '--group-id', '99'], 'Login group 99 is not in']
  ])('refuses create %j before the call', async (flags, message) => {
    const mocks = mocksOn();
    await expect(
      runCli([...LOGIN, 'user', 'create', '501', ...flags], mocks)
    ).rejects.toThrow(message);
    expect(mocks.login.createUser).not.toHaveBeenCalled();
  });

  it('says a failed create may have used up the name', async () => {
    const mocks = mocksOn();
    mocks.login.createUser.mockRejectedValue(
      apiError(412, 'Failed to retrieve LDAP credentials')
    );
    await expect(
      runCli([...LOGIN, 'user', 'create', '501', '--name', 'chen'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LOGIN_FAILED',
      message: expect.stringContaining('name may be used up') as unknown
    });
  });

  it('tells an empty group from an empty project', async () => {
    const mocks = mocksOn();
    mocks.login.listGroupUsers.mockResolvedValue([]);
    const list = [...LOGIN, 'user', 'list', '501', '--group-id'];
    const { stdout } = await runCli([...list, '6'], mocks);
    expect(stdout).toContain('No users in login group 6.');
    await expect(runCli([...list, '99'], mocks)).rejects.toThrow(
      'Login group 99 is not in'
    );
  });

  it('fails with the new id when E2E skips a group', async () => {
    const mocks = mocksOn();
    mocks.login.createUser.mockResolvedValue({
      group_errors: [{ error: 'x', group_id: 5 }],
      id: 23,
      login_name: 'chen'
    });
    await expect(
      runCli(
        [
          ...LOGIN,
          'user',
          'create',
          '501',
          '--name',
          'chen',
          '--group-id',
          '5'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LOGIN_PARTIAL',
      doneIds: [23]
    });
  });

  it('deletes only when the login name is typed', async () => {
    const mocks = mocksOn();
    const args = [...LOGIN, 'user', 'delete', '501', '--user-id', '21'];
    const asked: string[] = [];
    await runCli(args, mocks, { asked, confirm: true, typed: 'ben' });
    expect(asked[0]).toContain('never be used again');
    expect(mocks.login.deleteUser).not.toHaveBeenCalled();
    const { stdout } = await runCli(args, mocks, {
      confirm: true,
      typed: 'asha'
    });
    expect(stdout).toBe('Deleted login user asha (21).\n');
    expect(mocks.login.deleteUser).toHaveBeenCalledWith(9, 21);
  });

  it('attaches and detaches keys, skipping what is already so', async () => {
    const mocks = mocksOn();
    const keys = (side: string, ...rest: string[]) => [
      ...['ssh-key', side, '501', '--user-id', '21', '--ssh-key-id', '301'],
      ...rest
    ];
    expect(
      await runJson(keys('attach', '--ssh-key-id', '302'), mocks)
    ).toMatchObject({ done_ids: [302], skipped_ids: [301] });
    expect(mocks.login.updateUserKeys).toHaveBeenLastCalledWith(9, 21, {
      keys_to_add: [302],
      keys_to_remove: []
    });
    const { stdout } = await runCli(
      [...LOGIN, ...keys('detach', '--force')],
      mocks
    );
    expect(stdout).toBe('Detached SSH key 301 from login user asha (21).\n');
    expect(mocks.login.updateUserKeys).toHaveBeenLastCalledWith(9, 21, {
      keys_to_add: [],
      keys_to_remove: [301]
    });
  });

  it('says why a user created without a key cannot get one', async () => {
    const mocks = mocksOn();
    mocks.login.updateUserKeys.mockRejectedValue(
      apiError(412, 'Failed to update SSH keys')
    );
    await expect(
      runCli(
        // prettier-ignore
        [...LOGIN, 'ssh-key', 'attach', '501', '--user-id', '22', '--ssh-key-id', '301'],
        mocks
      )
    ).rejects.toMatchObject({
      message: expect.stringContaining('created without an SSH key') as unknown,
      suggestion: expect.stringContaining('login user create 501') as unknown
    });
  });

  it('reports the keys that did go through', async () => {
    const mocks = mocksOn();
    mocks.login.updateUserKeys.mockResolvedValue({
      errors: [{ error: 'SSH key not found', id: 302 }]
    });
    await expect(
      runCli(
        // prettier-ignore
        [...LOGIN, 'ssh-key', 'attach', '501', '--user-id', '22', '--ssh-key-id', '301', '--ssh-key-id', '302'],
        mocks
      )
    ).rejects.toMatchObject({ doneIds: [301], exitCode: 1 });
  });
});

describe('training-cluster login groups', () => {
  it('lists groups with their users and clusters', async () => {
    const mocks = mocksOn();
    expect(await runJson(['group', 'list', '501'], mocks)).toMatchObject({
      items: [
        { has_access: false, id: 6, name: 'viewers', users: [] },
        {
          gid: 3100,
          id: 5,
          name: 'trainers',
          has_access: true,
          users: [{ id: 21, name: 'asha' }]
        }
      ]
    });
    const { stdout } = await runCli([...LOGIN, 'group', 'list', '501'], mocks);
    expect(stdout).toContain('asha (21)');
  });

  it('creates a group, and gives it access only when asked', async () => {
    const mocks = mocksOn();
    const args = ['group', 'create', '501', '--name', 'ml', '--user-id', '22'];
    const { stdout } = await runCli([...LOGIN, ...args], mocks);
    expect(stdout).toContain('login group attach 501 --group-id 7');
    expect(mocks.login.createGroup).toHaveBeenCalledWith(9, {
      identity_ids: [22],
      name: 'ml'
    });
    expect(mocks.login.attachGroups).not.toHaveBeenCalled();

    expect(await runJson([...args, '--allow-access'], mocks)).toMatchObject({
      items: [
        {
          id: 7,
          has_access: true,
          users: [{ id: 22, name: 'ben' }]
        }
      ]
    });
    expect(mocks.login.attachGroups).toHaveBeenCalledWith(9, 501, [7]);
  });

  it('keeps the new group id when giving access fails', async () => {
    const mocks = mocksOn();
    mocks.login.attachGroups.mockRejectedValue(
      apiError(412, 'Failed to grant group access on cluster llm-train-a.')
    );
    await expect(
      runCli(
        [...LOGIN, 'group', 'create', '501', '--name', 'ml', '--allow-access'],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LOGIN_FAILED',
      doneIds: [7],
      message: expect.stringContaining('Created login group ml (7)') as unknown,
      suggestion: expect.stringContaining(
        'login group attach 501 --group-id 7'
      ) as unknown
    });
  });

  it('reports a group created without every user', async () => {
    const mocks = mocksOn();
    mocks.login.createGroup.mockResolvedValue({
      errors: [{ error: 'Identity not found', identity_id: 22 }],
      id: 7,
      name: 'ml'
    });
    await expect(
      runCli(
        [...LOGIN, 'group', 'create', '501', '--name', 'ml', '--user-id', '22'],
        mocks
      )
    ).rejects.toMatchObject({ doneIds: [7] });
  });

  it('deletes a group when its name is typed', async () => {
    const mocks = mocksOn();
    const args = [...LOGIN, 'group', 'delete', '501', '--group-id', '5'];
    await runCli(args, mocks, { confirm: true, typed: 'no' });
    expect(mocks.login.deleteGroup).not.toHaveBeenCalled();
    await runCli(args, mocks, { confirm: true, typed: 'trainers' });
    expect(mocks.login.deleteGroup).toHaveBeenCalledWith(9, 5);
  });

  it('gives and takes access, skipping what is already so', async () => {
    const mocks = mocksOn();
    const both = ['--group-id', '5', '--group-id', '6'];
    expect(
      await runJson(['group', 'attach', '501', ...both], mocks)
    ).toMatchObject({ done_ids: [6], skipped_ids: [5] });
    expect(mocks.login.attachGroups).toHaveBeenCalledWith(9, 501, [6]);

    const asked: string[] = [];
    const detach = [...LOGIN, 'group', 'detach', '501', ...both];
    const no = await runCli(detach, mocks, { asked, confirm: false });
    expect(asked[0]).toContain('trainers (5)');
    expect(no.stdout).toContain('Cancelled');
    expect(mocks.login.detachGroups).not.toHaveBeenCalled();
    const yes = await runCli(detach, mocks, { confirm: true });
    expect(mocks.login.detachGroups).toHaveBeenCalledWith(9, 501, [5]);
    expect(yes.stdout).toBe(
      'Detached login group 5 from training cluster 501.\nLogin group 6 is not attached to training cluster 501; nothing to do.\n'
    );
  });

  it('names the users and keys a detach takes away', async () => {
    const mocks = mocksOn();
    const asked: string[] = [];
    const options = { asked, confirm: false };
    await runCli(
      [
        ...LOGIN,
        'member',
        'detach',
        '501',
        '--group-id',
        '5',
        '--user-id',
        '21'
      ],
      mocks,
      options
    );
    await runCli(
      // prettier-ignore
      [...LOGIN, 'ssh-key', 'detach', '501', '--user-id', '21', '--ssh-key-id', '301'],
      mocks,
      options
    );
    expect(asked[0]).toContain('asha (21) from group trainers (5)');
    expect(asked[1]).toContain('laptop (301) from login user asha (21)');
    expect(mocks.login.updateMembers).not.toHaveBeenCalled();
    expect(mocks.login.updateUserKeys).not.toHaveBeenCalled();
  });

  it('does not call a change partial when nothing went through', async () => {
    const mocks = mocksOn();
    mocks.login.updateUserKeys.mockResolvedValue({ errors: [{ id: 301 }] });
    await expect(
      runCli(
        // prettier-ignore
        [...LOGIN, 'ssh-key', 'attach', '501', '--user-id', '22', '--ssh-key-id', '301'],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_TRAINING_CLUSTER_LOGIN_FAILED' });
  });

  it('adds and removes members', async () => {
    const mocks = mocksOn();
    const member = (side: string, user: string) => [
      ...[...LOGIN, 'member', side, '501', '--group-id', '5'],
      ...['--user-id', user]
    ];
    const added = await runCli(member('attach', '22'), mocks);
    expect(added.stdout).toBe(
      'Attached login user 22 to group trainers (5).\n'
    );
    expect(mocks.login.updateMembers).toHaveBeenLastCalledWith(9, 5, {
      members_to_add: [22],
      members_to_remove: []
    });
    await runCli([...member('detach', '21'), '--force'], mocks);
    expect(mocks.login.updateMembers).toHaveBeenLastCalledWith(9, 5, {
      members_to_add: [],
      members_to_remove: [21]
    });
    const calls = mocks.login.updateMembers.mock.calls.length;
    const again = await runCli(member('attach', '21'), mocks);
    expect(again.stdout).toBe(
      'Login user 21 is already in group trainers (5); nothing to do.\n'
    );
    expect(mocks.login.updateMembers).toHaveBeenCalledTimes(calls);
  });

  it('needs login users on, and the server ready', async () => {
    await expect(
      runCli([...LOGIN, 'group', 'list', '501'], clientMocks())
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LOGIN_NOT_READY'
    });
    for (const [status, code] of [
      ['In Progress', 'TIR_TRAINING_CLUSTER_LOGIN_NOT_READY'],
      ['Failed', 'TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE']
    ]) {
      const mocks = mocksOn();
      mocks.login.listServers.mockResolvedValue([{ id: 9, status: status! }]);
      await expect(
        runCli([...LOGIN, 'group', 'list', '501'], mocks)
      ).rejects.toMatchObject({ code });
      expect(mocks.login.listGroups).not.toHaveBeenCalled();
    }
  });
});

describe('rewriteLoginError', () => {
  const context = { id: 501, location: 'Delhi', projectId: '4242' };

  it.each([
    [
      400,
      {
        login_name: [
          "Login name 'asha' has already been used in this project and cannot be reused, even if the original identity was deleted."
        ]
      },
      'LOGIN_NAME_TAKEN'
    ],
    [
      400,
      "A group named 'ml' already exists in this project",
      'LOGIN_NAME_TAKEN'
    ],
    [400, ['No available UID in range 1000–1050'], 'LOGIN_USER_LIMIT'],
    [
      400,
      'Persistent login is not enabled on this cluster. Enable it first.',
      'LOGIN_NOT_READY'
    ],
    [404, 'LDAP not found', 'LOGIN_NOT_READY'],
    [412, 'Failed to create group ml.', 'LOGIN_FAILED'],
    [412, 'Failed to retrieve LDAP credentials', 'LOGIN_FAILED'],
    [412, 'Failed to configure the server', 'LOGIN_UNAVAILABLE'],
    [412, 'Persistent Login server creation failed.', 'LOGIN_UNAVAILABLE'],
    [
      412,
      'Persistent Login is not available in Delhi: not configured.',
      'LOGIN_UNAVAILABLE'
    ]
  ])('turns %i %j into %s with no internal words', (status, errors, code) => {
    const error = rewriteLoginError(apiError(status, errors), context);
    expect(error).toMatchObject({
      code: `TIR_TRAINING_CLUSTER_${code}`,
      exitCode: 1
    });
    const { details, message, suggestion } = error as AppError;
    expect([message, suggestion, ...details].join('\n')).not.toMatch(
      /ldap|identity|uid|internal|storage class|persistent/i
    );
  });

  it.each([
    'Identity not found',
    'Group 5 not found',
    'Group 5 already has access to the cluster',
    'No active access grant found for group 5 on the cluster'
  ])('maps "%s" to TIR_NOT_FOUND', (text) => {
    expect(rewriteLoginError(apiError(400, text), context)).toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
  });

  it('leaves other failures to the shared rules', () => {
    const odd = apiError(400, 'Something else');
    expect(rewriteLoginError(odd, context)).toBe(odd);
    const plain = new Error('boom');
    expect(rewriteLoginError(plain, context)).toBe(plain);
  });
});

describe('TirLoginApiClient', () => {
  it('calls the login routes', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirLoginApiClient(transport);
    await client.enable(501, { sfs_id: 77 });
    await client.disable(501);
    await client.listServers();
    await client.listUsers(9);
    await client.listGroupUsers(9, 5);
    await client.createUser(9, {
      allow_ssh: false,
      identity_group_ids: [],
      login_name: 'chen',
      ssh_keys: []
    });
    await client.updateUserKeys(9, 21, {
      keys_to_add: [1],
      keys_to_remove: []
    });
    await client.deleteUser(9, 21);
    await client.listGroups(9);
    await client.createGroup(9, { identity_ids: [], name: 'ml' });
    await client.updateMembers(9, 5, {
      members_to_add: [22],
      members_to_remove: []
    });
    await client.deleteGroup(9, 5);
    await client.attachGroups(9, 501, [5]);
    await client.detachGroups(9, 501, [5]);

    const sent = calls.map(({ method, options, path }) => {
      const request = options as
        { body?: unknown; method?: string; path?: string } | undefined;
      const body =
        request?.body === undefined ? '' : ` ${JSON.stringify(request.body)}`;
      return `${request?.method ?? method} ${request?.path ?? path}${body}`;
    });
    expect(sent).toEqual([
      'POST /persistent_login/cluster/501/ {"sfs_id":77}',
      'DELETE /persistent_login/cluster/501/',
      'GET /persistent_login/',
      'GET /persistent_login/9/identity/',
      'GET /persistent_login/9/groups/5/members/',
      'POST /persistent_login/9/identity/ {"allow_ssh":false,"identity_group_ids":[],"login_name":"chen","ssh_keys":[]}',
      'PUT /persistent_login/9/identity/21/ {"keys_to_add":[1],"keys_to_remove":[]}',
      'DELETE /persistent_login/9/identity/ {"identity_ids":[21]}',
      'GET /persistent_login/9/groups/',
      'POST /persistent_login/9/groups/ {"identity_ids":[],"name":"ml"}',
      'PUT /persistent_login/9/groups/5/members/ {"members_to_add":[22],"members_to_remove":[]}',
      'DELETE /persistent_login/9/groups/5/',
      'POST /persistent_login/9/cluster/501/access/groups/ {"group_ids":[5]}',
      'DELETE /persistent_login/9/cluster/501/access/groups/ {"group_ids":[5]}'
    ]);
  });
});

describe('training-cluster login when there is little to show or do', () => {
  it('changes nothing when turning it on is declined', async () => {
    const mocks = clientMocks();
    const { stdout } = await runCli(
      [...LOGIN, 'enable', '501', '--sfs-id', '77'],
      mocks,
      { confirm: false }
    );
    expect(stdout).toContain('Cancelled');
    expect(mocks.login.enable).not.toHaveBeenCalled();
  });

  it('lists users and groups whose reply leaves fields out', async () => {
    const mocks = mocksOn();
    mocks.login.listUsers.mockResolvedValue([
      { id: 31, login_name: 'cara', ssh_keys: [{ id: 301 }] },
      { id: 32, login_name: 'dev' }
    ]);
    mocks.login.listGroups.mockResolvedValue([{ id: 8, name: 'new-team' }]);
    expect(await runJson(['user', 'list', '501'], mocks)).toMatchObject({
      items: [
        {
          created_by: null,
          gid: null,
          name: 'cara',
          ssh_keys: [{ id: 301, name: '' }],
          uid: null
        },
        { name: 'dev', ssh_keys: [] }
      ]
    });
    expect(await runJson(['group', 'list', '501'], mocks)).toMatchObject({
      items: [{ gid: null, has_access: false, name: 'new-team', users: [] }]
    });
  });

  it('says how to create the first user and group', async () => {
    const mocks = mocksOn();
    mocks.login.listUsers.mockResolvedValue([]);
    mocks.login.listGroups.mockResolvedValue([]);
    const users = await runCli([...LOGIN, 'user', 'list', '501'], mocks);
    expect(users.stdout).toContain('login user create 501');
    const groups = await runCli([...LOGIN, 'group', 'list', '501'], mocks);
    expect(groups.stdout).toContain('login group create 501');
  });

  it.each(['Ml-Team', '9team', 'team-', 'a'.repeat(80)])(
    'refuses group name %s before any request',
    async (name) => {
      const mocks = mocksOn();
      await expect(
        runCli([...LOGIN, 'group', 'create', '501', '--name', name], mocks)
      ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
      expect(mocks.login.createGroup).not.toHaveBeenCalled();
    }
  );

  it('sends nothing when a link is already as asked', async () => {
    const mocks = mocksOn();
    mocks.login.listUsers.mockResolvedValue([{ id: 32, login_name: 'dev' }]);
    mocks.login.listGroups.mockResolvedValue([{ id: 8, name: 'new-team' }]);
    const user = ['--user-id', '32'];
    const calls: string[][] = [
      ['ssh-key', 'detach', '501', ...user, '--ssh-key-id', '301'],
      ['group', 'detach', '501', '--group-id', '8'],
      ['member', 'detach', '501', '--group-id', '8', ...user]
    ];
    for (const args of calls) {
      expect(await runJson([...args, '--force'], mocks)).toMatchObject({
        done_ids: []
      });
    }
    expect(mocks.login.detachGroups).not.toHaveBeenCalled();
  });
});
