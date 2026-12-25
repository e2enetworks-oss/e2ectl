// Login User Management: people log in to a cluster as themselves instead of
// root. Users and groups belong to the project and location. A user gets in
// through a group, and a group is given access to each cluster separately.
import { resolveStoredTirCredentials } from '../../config/index.js';
import type { ResolvedTirCredentials } from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import { afterWrite, toTirStatus } from '../api.js';
import { assertPfsLocation } from '../pfs/index.js';
import { assertClusterId, assertOwnKeys } from './checks.js';
import type { TirTrainingClusterClient } from './client.js';
import {
  notRunningError,
  rewriteTrainingError,
  tcCommand,
  usageError,
  type TrainingErrorContext
} from './errors.js';
import {
  CREATE_USER_FAILED,
  FIRST_KEY_FAILED,
  groupAccessError,
  loginNotFoundError,
  loginNotReadyError,
  loginOffError,
  loginPartialError,
  loginSetupFailedError,
  rewriteLoginError,
  SWITCH_FAILED,
  type LoginRule
} from './login-errors.js';
import type { TirLoginClient } from './login-client.js';
import type {
  TirLoginApiGroup,
  TirLoginApiServer,
  TirLoginApiUser,
  TirLoginDeleteResult,
  TirLoginEnableOptions,
  TirLoginForceOptions,
  TirLoginGetResult,
  TirLoginGroupAccessOptions,
  TirLoginGroupCreateOptions,
  TirLoginGroupCreateResult,
  TirLoginGroupDeleteOptions,
  TirLoginGroupItem,
  TirLoginGroupListResult,
  TirLoginItem,
  TirLoginLinkResult,
  TirLoginMemberOptions,
  TirLoginSshKeyOptions,
  TirLoginSwitchResult,
  TirLoginUserCreateOptions,
  TirLoginUserCreateResult,
  TirLoginUserDeleteOptions,
  TirLoginUserItem,
  TirLoginUserListOptions,
  TirLoginUserListResult
} from './login-types.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import type {
  TirTrainingClusterApiItem,
  TirTrainingClusterContextOptions
} from './types.js';

const POLL_INTERVAL_MS = 15_000;
// A new login server is ready within about five minutes.
export const LOGIN_DEFAULT_WAIT_TIMEOUT = '10m';

// E2E's rule for login names, and the console's for groups.
const USER_NAME_PATTERN = /^[a-z][-_a-z0-9]*$/;
const GROUP_NAME_PATTERN = /^[a-z](?:[-a-z0-9]*[a-z0-9])?$/;
const USER_NAME_MAX_LENGTH = 32;
const GROUP_NAME_MAX_LENGTH = 50;

interface Context {
  client: TirTrainingClusterClient;
  credentials: ResolvedTirCredentials;
  errors: TrainingErrorContext;
  id: number;
}

interface State {
  cluster: TirTrainingClusterApiItem;
  item: TirLoginItem;
}

interface Storage {
  body: { pfs_id: number } | { sfs_id: number };
  id: number;
  type: 'pfs' | 'sfs';
}

export class TirTrainingClusterLoginService {
  constructor(
    private readonly dependencies: TirTrainingClusterServiceDependencies
  ) {}

  // ---- on and off ----

  async get(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirLoginGetResult> {
    const context = await this.context(clusterId, options);
    const { item } = await this.state(context);
    return { action: 'login-get', item, training_cluster_id: context.id };
  }

  async enable(
    clusterId: string,
    options: TirLoginEnableOptions
  ): Promise<TirLoginSwitchResult> {
    const storage = parseStorage(options);
    const timeoutMs = parseWaitTimeout(
      options.waitTimeout ?? LOGIN_DEFAULT_WAIT_TIMEOUT
    );
    const context = await this.context(clusterId, options);
    const { id } = context;
    if (storage.type === 'pfs') {
      assertPfsLocation(context.credentials.location);
    }

    const before = await this.state(context);
    const result: TirLoginSwitchResult = {
      action: 'login-enable',
      cancelled: false,
      changed: false,
      item: before.item,
      training_cluster_id: id,
      waited: false
    };
    if (before.item.status === 'failed') {
      throw loginNotReadyError(id, before.item.status);
    }
    if (before.item.enabled) {
      return options.wait === true
        ? {
            ...result,
            item: await this.waitUntilEnabled(context, timeoutMs),
            waited: true
          }
        : result;
    }
    const status = toTirStatus(before.cluster.status);
    if (status !== 'running') {
      throw notRunningError(
        { id, name: before.cluster.name, status },
        ['running'],
        'Turning on Login User Management'
      );
    }

    const mount = await this.mountedStorage(context, storage);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Turn on Login User Management on training cluster ${before.cluster.name} (${id})? Its login service and controller restart, which can drop SSH sessions. Home directories go on ${storage.type.toUpperCase()} ${mount.name}, which cannot be detached while this is on.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await this.login(
      context,
      (login) => login.enable(id, storage.body),
      SWITCH_FAILED
    );
    const item = await afterWrite(id, async () =>
      options.wait === true
        ? await this.waitUntilEnabled(context, timeoutMs)
        : await this.startedItem(context)
    );
    return { ...result, changed: true, item, waited: options.wait === true };
  }

  async disable(
    clusterId: string,
    options: TirLoginForceOptions
  ): Promise<TirLoginSwitchResult> {
    const context = await this.context(clusterId, options);
    const { id } = context;
    const { cluster, item } = await this.state(context);
    const result: TirLoginSwitchResult = {
      action: 'login-disable',
      cancelled: false,
      changed: false,
      item,
      training_cluster_id: id,
      waited: false
    };
    if (!item.enabled) {
      return result;
    }
    if (cluster.ldap_by_default === true) {
      throw usageError(
        `Training cluster ${cluster.name} (${id}) has had login users from the start, so Login User Management cannot be turned off.`,
        `To stop a group logging in, run ${tcCommand(`login group detach ${id} --group-id <id>`)}.`
      );
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Turn off Login User Management on training cluster ${cluster.name} (${id})? Login users can no longer log in to it, and every group loses its access to it. Users and groups are kept.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await this.login(context, (login) => login.disable(id), SWITCH_FAILED);
    return {
      ...result,
      changed: true,
      item: await afterWrite(id, async () => (await this.state(context)).item)
    };
  }

  // ---- users ----

  async userList(
    clusterId: string,
    options: TirLoginUserListOptions
  ): Promise<TirLoginUserListResult> {
    const groupId =
      options.groupId === undefined
        ? undefined
        : assertGroupId(options.groupId);
    const context = await this.context(clusterId, options);
    const serverId = await this.ready(context);
    if (groupId !== undefined) {
      await this.findGroups(context, serverId, [groupId]);
    }
    const users = await this.login(context, (login) =>
      groupId === undefined
        ? login.listUsers(serverId)
        : login.listGroupUsers(serverId, groupId)
    );
    return {
      action: 'login-user-list',
      ...(groupId === undefined ? {} : { group_id: groupId }),
      items: users.map(toUserItem),
      training_cluster_id: context.id
    };
  }

  async userCreate(
    clusterId: string,
    options: TirLoginUserCreateOptions
  ): Promise<TirLoginUserCreateResult> {
    const name = assertUserName(options.name);
    const keyIds = keyIdsOf(options.sshKeyId ?? []);
    const groupIds = groupIdsOf(options.groupId ?? []);
    const context = await this.context(clusterId, options);
    const serverId = await this.ready(context);
    if (keyIds.length > 0) {
      await this.assertOwnKeys(context, keyIds);
    }
    if (groupIds.length > 0) {
      await this.findGroups(context, serverId, groupIds);
    }

    const created = await this.login(
      context,
      (login) =>
        login.createUser(serverId, {
          allow_ssh: keyIds.length > 0,
          identity_group_ids: groupIds,
          login_name: name,
          ssh_keys: keyIds
        }),
      CREATE_USER_FAILED
    );
    if ((created.group_errors ?? []).length > 0) {
      throw loginPartialError(
        `Created login user ${name} (${created.id}), but E2E did not add it to every group.`,
        [created.id],
        `Check ${tcCommand(`login group list ${context.id}`)}, then add it with ${tcCommand(`login member attach ${context.id} --group-id <id> --user-id ${created.id}`)}.`
      );
    }
    return {
      action: 'login-user-create',
      items: [toUserItem(created)],
      training_cluster_id: context.id
    };
  }

  async userDelete(
    clusterId: string,
    options: TirLoginUserDeleteOptions
  ): Promise<TirLoginDeleteResult> {
    const userId = assertUserId(options.userId);
    const context = await this.context(clusterId, options);
    const serverId = await this.ready(context);
    const user = await this.findUser(context, serverId, userId);
    const result: TirLoginDeleteResult = {
      action: 'login-user-delete',
      cancelled: false,
      id: userId,
      name: user.login_name,
      training_cluster_id: context.id,
      waited: false
    };
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete login user ${user.login_name} (${userId})? It loses access to every training cluster in this project and location, and the name can never be used again. Its home directories stay on the storage, readable only by root.`,
      'login name',
      user.login_name
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await this.login(context, (login) => login.deleteUser(serverId, userId));
    return result;
  }

  // ---- a user's SSH keys ----

  async sshKeyAttach(
    clusterId: string,
    options: TirLoginSshKeyOptions
  ): Promise<TirLoginLinkResult> {
    return await this.changeKeys('attach', clusterId, options);
  }

  async sshKeyDetach(
    clusterId: string,
    options: TirLoginSshKeyOptions
  ): Promise<TirLoginLinkResult> {
    return await this.changeKeys('detach', clusterId, options);
  }

  // ---- groups ----

  async groupList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirLoginGroupListResult> {
    const context = await this.context(clusterId, options);
    const serverId = await this.ready(context);
    const groups = await this.login(context, (login) =>
      login.listGroups(serverId)
    );
    return {
      action: 'login-group-list',
      items: groups.map((group) => toGroupItem(group, context.id)),
      training_cluster_id: context.id
    };
  }

  async groupCreate(
    clusterId: string,
    options: TirLoginGroupCreateOptions
  ): Promise<TirLoginGroupCreateResult> {
    const name = assertGroupName(options.name);
    const userIds = userIdsOf(options.userId ?? []);
    const context = await this.context(clusterId, options);
    const { id } = context;
    const serverId = await this.ready(context);
    const users = await this.findUsers(context, serverId, userIds);

    const created = await this.login(context, (login) =>
      login.createGroup(serverId, { identity_ids: userIds, name })
    );
    const allowAccess = options.allowAccess === true;
    if (allowAccess) {
      await afterWrite(created.id, async () => {
        try {
          await this.login(context, (login) =>
            login.attachGroups(serverId, id, [created.id])
          );
        } catch (error: unknown) {
          throw error instanceof AppError
            ? groupAccessError(error, created, id)
            : error;
        }
      });
    }
    if ((created.errors ?? []).length > 0) {
      throw loginPartialError(
        `Created login group ${name} (${created.id}), but E2E did not add every user to it.`,
        [created.id],
        `Check ${tcCommand(`login user list ${id} --group-id ${created.id}`)}, then add the rest with ${tcCommand(`login member attach ${id} --group-id ${created.id} --user-id <id>`)}.`
      );
    }
    return {
      action: 'login-group-create',
      items: [
        {
          created_by: null,
          gid: created.gid_number ?? null,
          has_access: allowAccess,
          id: created.id,
          name: created.name,
          users: users.map((user) => ({ id: user.id, name: user.login_name }))
        }
      ],
      training_cluster_id: id
    };
  }

  async groupDelete(
    clusterId: string,
    options: TirLoginGroupDeleteOptions
  ): Promise<TirLoginDeleteResult> {
    const groupId = assertGroupId(options.groupId);
    const context = await this.context(clusterId, options);
    const serverId = await this.ready(context);
    const [group] = await this.findGroups(context, serverId, [groupId]);
    const { name } = group!;
    const result: TirLoginDeleteResult = {
      action: 'login-group-delete',
      cancelled: false,
      id: groupId,
      name,
      training_cluster_id: context.id,
      waited: false
    };
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete login group ${name} (${groupId})? Its users lose the access it gives to every training cluster. The users are kept.`,
      'group name',
      name
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await this.login(context, (login) => login.deleteGroup(serverId, groupId));
    return result;
  }

  async groupAttach(
    clusterId: string,
    options: TirLoginGroupAccessOptions
  ): Promise<TirLoginLinkResult> {
    return await this.changeAccess('attach', clusterId, options);
  }

  async groupDetach(
    clusterId: string,
    options: TirLoginGroupAccessOptions
  ): Promise<TirLoginLinkResult> {
    return await this.changeAccess('detach', clusterId, options);
  }

  // ---- group members ----

  async memberAttach(
    clusterId: string,
    options: TirLoginMemberOptions
  ): Promise<TirLoginLinkResult> {
    return await this.changeMembers('attach', clusterId, options);
  }

  async memberDetach(
    clusterId: string,
    options: TirLoginMemberOptions
  ): Promise<TirLoginLinkResult> {
    return await this.changeMembers('detach', clusterId, options);
  }

  // ---- shared steps ----

  private async changeKeys(
    side: 'attach' | 'detach',
    clusterId: string,
    options: TirLoginSshKeyOptions
  ): Promise<TirLoginLinkResult> {
    const userId = assertUserId(options.userId);
    const ids = keyIdsOf(options.sshKeyId);
    const context = await this.context(clusterId, options);
    const serverId = await this.ready(context);
    const user = await this.findUser(context, serverId, userId);
    const name = user.login_name;
    const { done, result } = linkChange(
      `login-ssh-key-${side}`,
      context.id,
      ids,
      (user.ssh_keys ?? []).map((key) => key.id),
      { id: userId, name }
    );
    if (done.length === 0) {
      return result;
    }

    const labels = done.map((id) => {
      const key = user.ssh_keys?.find((candidate) => candidate.id === id);
      return `${key?.label ?? 'key'} (${id})`;
    });
    if (side === 'attach') {
      await this.assertOwnKeys(context, done);
    } else if (
      !(await confirmUnlessForced(
        this.dependencies,
        options.force,
        `Detach SSH key${plural(done)} ${labels.join(', ')} from login user ${name} (${userId})? ${plural(done) === '' ? 'It' : 'They'} can no longer log in as ${name}.`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }

    const reply = await this.login(
      context,
      (login) =>
        login.updateUserKeys(serverId, userId, {
          keys_to_add: side === 'attach' ? done : [],
          keys_to_remove: side === 'detach' ? done : []
        }),
      (user.ssh_keys ?? []).length === 0 ? FIRST_KEY_FAILED : undefined
    );
    assertAllDone(
      reply.errors,
      'id',
      done,
      `E2E did not ${side} every SSH key.`,
      `Check ${tcCommand(`login user list ${context.id}`)}.`
    );
    return result;
  }

  private async changeAccess(
    side: 'attach' | 'detach',
    clusterId: string,
    options: TirLoginGroupAccessOptions
  ): Promise<TirLoginLinkResult> {
    const ids = groupIdsOf(options.groupId);
    const context = await this.context(clusterId, options);
    const { id } = context;
    const serverId = await this.ready(context);
    const groups = await this.findGroups(context, serverId, ids);
    const { done, result } = linkChange(
      `login-group-${side}`,
      id,
      ids,
      groups
        .filter((group) => (group.clusters ?? []).includes(id))
        .map((group) => group.id)
    );
    if (done.length === 0) {
      return result;
    }

    if (side === 'detach') {
      const names = groups
        .filter((group) => done.includes(group.id))
        .map((group) => `${group.name} (${group.id})`);
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `Remove the access of login group${plural(done)} ${names.join(', ')} to training cluster ${id}? Users with no other group on this cluster can no longer log in to it.`
      );
      if (!confirmed) {
        return { ...result, cancelled: true, done_ids: [] };
      }
    }

    await this.login(context, (login) =>
      side === 'attach'
        ? login.attachGroups(serverId, id, done)
        : login.detachGroups(serverId, id, done)
    );
    return result;
  }

  private async changeMembers(
    side: 'attach' | 'detach',
    clusterId: string,
    options: TirLoginMemberOptions
  ): Promise<TirLoginLinkResult> {
    const groupId = assertGroupId(options.groupId);
    const ids = userIdsOf(options.userId);
    const context = await this.context(clusterId, options);
    const serverId = await this.ready(context);
    const [group] = await this.findGroups(context, serverId, [groupId]);
    const { name } = group!;
    const users = await this.findUsers(context, serverId, ids);
    const { done, result } = linkChange(
      `login-member-${side}`,
      context.id,
      ids,
      (group!.members ?? []).map((member) => member.id),
      { id: groupId, name }
    );
    if (done.length === 0) {
      return result;
    }

    const names = users
      .filter((user) => done.includes(user.id))
      .map((user) => `${user.login_name} (${user.id})`);
    if (
      side === 'detach' &&
      !(await confirmUnlessForced(
        this.dependencies,
        options.force,
        `Remove login user${plural(done)} ${names.join(', ')} from group ${name} (${groupId})? ${done.length === 1 ? 'It loses' : 'They lose'} the access this group gives.`
      ))
    ) {
      return { ...result, cancelled: true, done_ids: [] };
    }

    const reply = await this.login(context, (login) =>
      login.updateMembers(serverId, groupId, {
        members_to_add: side === 'attach' ? done : [],
        members_to_remove: side === 'detach' ? done : []
      })
    );
    assertAllDone(
      reply.errors,
      'identity_id',
      done,
      `E2E did not ${side} every user.`,
      `Check ${tcCommand(`login user list ${context.id} --group-id ${groupId}`)}.`
    );
    return result;
  }

  private async findUser(
    context: Context,
    serverId: number,
    userId: number
  ): Promise<TirLoginApiUser> {
    const [user] = await this.findUsers(context, serverId, [userId]);
    return user!;
  }

  private async findUsers(
    context: Context,
    serverId: number,
    ids: number[]
  ): Promise<TirLoginApiUser[]> {
    if (ids.length === 0) {
      return [];
    }
    const users = await this.login(context, (login) =>
      login.listUsers(serverId)
    );
    return pick(users, ids, 'user', context.id);
  }

  private async findGroups(
    context: Context,
    serverId: number,
    ids: number[]
  ): Promise<TirLoginApiGroup[]> {
    const groups = await this.login(context, (login) =>
      login.listGroups(serverId)
    );
    return pick(groups, ids, 'group', context.id);
  }

  private async assertOwnKeys(context: Context, ids: number[]): Promise<void> {
    await assertOwnKeys(
      this.dependencies.createTirSshKeyClient(context.credentials),
      ids
    );
  }

  private async mountedStorage(context: Context, storage: Storage) {
    const { id } = context;
    const rows = await this.call(context, (client) =>
      client.listStorage(id, storage.type, true)
    );
    const row = rows.find((candidate) => candidate.id === storage.id);
    if (row === undefined) {
      throw loginNotFoundError(
        `${storage.type.toUpperCase()} ${storage.id} is not mounted on training cluster ${id}.`,
        `Run ${tcCommand(`${storage.type} list ${id}`)}, or mount it with ${tcCommand(`${storage.type} attach ${id} --${storage.type}-id ${storage.id}:<path>`)}.`
      );
    }
    return row;
  }

  // As in the console, users and groups are managed from a cluster that has
  // login users on, once the login server is up.
  private async ready(context: Context): Promise<number> {
    const { cluster, item } = await this.state(context);
    const serverId = cluster.ldap_details?.id ?? undefined;
    if (!item.enabled) {
      throw loginOffError(context.id);
    }
    if (item.status !== 'enabled' || serverId === undefined) {
      throw loginNotReadyError(context.id, item.status);
    }
    return serverId;
  }

  private async state(context: Context): Promise<State> {
    const cluster = await this.call(context, (client) =>
      client.getCluster(context.id)
    );
    const servers =
      cluster.persistent_login_enabled === true
        ? await this.login(context, (login) => login.listServers())
        : [];
    return { cluster, item: toLoginItem(cluster, servers) };
  }

  // What an enable without --wait shows: still being set up, or done.
  private async startedItem(context: Context): Promise<TirLoginItem> {
    const { item } = await this.state(context);
    if (setupFailed(item)) {
      throw loginSetupFailedError(context.id);
    }
    return item;
  }

  // The status is the login server's, which every cluster in the project and
  // location shares.
  private async waitUntilEnabled(
    context: Context,
    timeoutMs: number
  ): Promise<TirLoginItem> {
    const { id } = context;
    const result = await waitForStatus({
      describe: (item: TirLoginItem) =>
        (item.status ?? 'unknown').replace('_', ' '),
      isDone: (item) => item.status === 'enabled',
      isFailed: setupFailed,
      label: `Login User Management on training cluster ${id}`,
      poll: {
        intervalMs: this.dependencies.pollIntervalMs ?? POLL_INTERVAL_MS,
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => (await this.state(context)).item
    });
    if (result === undefined) {
      throw new AppError(
        `Login User Management on training cluster ${id} is still being set up.`,
        {
          code: 'TIR_WAIT_TIMEOUT',
          exitCode: EXIT_CODES.general,
          suggestion: `Check ${tcCommand(`login get ${id}`)}.`
        }
      );
    }
    if (result.failed) {
      throw loginSetupFailedError(id);
    }
    return result.value;
  }

  private async call<T>(
    context: Context,
    run: (client: TirTrainingClusterClient) => Promise<T>
  ): Promise<T> {
    try {
      return await run(context.client);
    } catch (error: unknown) {
      throw rewriteTrainingError(error, context.errors);
    }
  }

  private async login<T>(
    context: Context,
    run: (login: TirLoginClient) => Promise<T>,
    refused?: LoginRule
  ): Promise<T> {
    try {
      return await run(context.client.login);
    } catch (error: unknown) {
      throw rewriteLoginError(error, context.errors, refused);
    }
  }

  private async context(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<Context> {
    const id = assertClusterId(clusterId);
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      client: this.dependencies.createTirTrainingClusterClient(credentials),
      credentials,
      errors: {
        id,
        location: credentials.location ?? '',
        projectId: credentials.project_id ?? ''
      },
      id
    };
  }
}

// ---- input checks (all before any call) ----

function parseStorage(options: TirLoginEnableOptions): Storage {
  const { pfsId, sfsId } = options;
  if (sfsId !== undefined && pfsId === undefined) {
    const id = normalizePositiveId(sfsId, 'SFS ID', '--sfs-id');
    return { body: { sfs_id: id }, id, type: 'sfs' };
  }
  if (pfsId !== undefined && sfsId === undefined) {
    const id = normalizePositiveId(pfsId, 'PFS ID', '--pfs-id');
    return { body: { pfs_id: id }, id, type: 'pfs' };
  }
  throw usageError(
    'Pass exactly one of --sfs-id and --pfs-id.',
    'Home directories are created on that volume. It must be mounted on the cluster.'
  );
}

function assertUserName(value: string): string {
  const name = value.trim();
  if (name.length > USER_NAME_MAX_LENGTH || !USER_NAME_PATTERN.test(name)) {
    throw usageError(
      `Login name must be 1 to ${USER_NAME_MAX_LENGTH} lowercase letters, digits, dashes or underscores, and start with a letter.`,
      'For example --name asha.'
    );
  }
  return name;
}

function assertGroupName(value: string): string {
  const name = value.trim();
  if (name.length > GROUP_NAME_MAX_LENGTH || !GROUP_NAME_PATTERN.test(name)) {
    throw usageError(
      `Group name must be 1 to ${GROUP_NAME_MAX_LENGTH} lowercase letters, digits or dashes, start with a letter and not end with a dash.`,
      'For example --name ml-team.'
    );
  }
  return name;
}

function assertUserId(value: string): number {
  return normalizePositiveId(value, 'User ID', '--user-id');
}

function assertGroupId(value: string): number {
  return normalizePositiveId(value, 'Group ID', '--group-id');
}

function keyIdsOf(values: string[]): number[] {
  return normalizePositiveIds(values, 'SSH key ID', '--ssh-key-id');
}

function groupIdsOf(values: string[]): number[] {
  return normalizePositiveIds(values, 'Group ID', '--group-id');
}

function userIdsOf(values: string[]): number[] {
  return normalizePositiveIds(values, 'User ID', '--user-id');
}

// ---- checks on replies ----

// A setup that fails is undone by E2E: the cluster reads as off again.
function setupFailed(item: TirLoginItem): boolean {
  return !item.enabled || item.status === 'failed';
}

function pick<T extends { id: number }>(
  rows: T[],
  ids: number[],
  noun: 'group' | 'user',
  clusterId: number
): T[] {
  return ids.map((id) => {
    const row = rows.find((candidate) => candidate.id === id);
    if (row === undefined) {
      throw loginNotFoundError(
        `Login ${noun} ${id} is not in this project and location.`,
        `Run ${tcCommand(`login ${noun} list ${clusterId}`)}.`
      );
    }
    return row;
  });
}

// What a link command has to do: ids already in the wanted state are skipped.
function linkChange(
  action: TirLoginLinkResult['action'],
  clusterId: number,
  ids: number[],
  linked: number[],
  target?: { id: number; name: string }
): { done: number[]; result: TirLoginLinkResult } {
  const attaching = action.endsWith('-attach');
  const done = ids.filter((id) => linked.includes(id) !== attaching);
  return {
    done,
    result: {
      action,
      cancelled: false,
      done_ids: done,
      skipped_ids: ids.filter((id) => !done.includes(id)),
      training_cluster_id: clusterId,
      ...(target === undefined ? {} : { target })
    }
  };
}

function assertAllDone(
  errors: Record<string, unknown>[] | null | undefined,
  key: string,
  ids: number[],
  message: string,
  suggestion: string
): void {
  if (errors === null || errors === undefined || errors.length === 0) {
    return;
  }
  const failed = errors.map((entry) => Number(entry[key]));
  throw loginPartialError(
    message,
    ids.filter((id) => !failed.includes(id)),
    suggestion
  );
}

// ---- API rows to output ----

function toLoginItem(
  cluster: TirTrainingClusterApiItem,
  servers: TirLoginApiServer[]
): TirLoginItem {
  const enabled = cluster.persistent_login_enabled === true;
  const details = enabled ? cluster.ldap_details : undefined;
  const server = servers.find((candidate) => candidate.id === details?.id);
  const mountPath = details?.mount_path ?? null;
  return {
    enabled,
    home_directory:
      mountPath === null
        ? null
        : `${mountPath}/slinky-slurm-${cluster.id}/home`,
    status: enabled ? toTirStatus(server?.status ?? '') || null : 'disabled'
  };
}

function toUserItem(user: TirLoginApiUser): TirLoginUserItem {
  return {
    created_by: user.created_by ?? null,
    gid: user.gidNumber ?? null,
    id: user.id,
    name: user.login_name,
    ssh_keys: (user.ssh_keys ?? []).map((key) => ({
      id: key.id,
      name: key.label ?? ''
    })),
    uid: user.uidNumber ?? null
  };
}

function toGroupItem(
  group: TirLoginApiGroup,
  clusterId: number
): TirLoginGroupItem {
  return {
    created_by: group.created_by ?? null,
    gid: group.gid_number ?? null,
    has_access: (group.clusters ?? []).includes(clusterId),
    id: group.id,
    name: group.name,
    users: (group.members ?? []).map((member) => ({
      id: member.id,
      name: member.login_name
    }))
  };
}

function plural(values: unknown[]): string {
  return values.length === 1 ? '' : 's';
}
