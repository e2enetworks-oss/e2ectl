// Who can reach a database and sign in to it: the IP allowlist of the public
// endpoint, and the database logins.
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand } from '../api.js';
import { createClient, readItem, readSecret } from './context.js';
import {
  explainDatabaseError,
  explainUserError,
  notRunningError
} from './errors.js';
import { toUserItem } from './normalizers.js';
import type { TirDatabaseServiceDependencies } from './service.js';
import type {
  TirDatabaseAllowlistListCommandResult,
  TirDatabaseAllowlistUpdateCommandResult,
  TirDatabaseContextOptions,
  TirDatabaseUserListCommandResult,
  TirDatabaseUserResetPasswordCommandResult,
  TirDatabaseUserResetPasswordOptions
} from './types.js';
import {
  normalizeAdminPassword,
  normalizeAllowlist,
  normalizeDatabaseId,
  usageError
} from './validators.js';

export class TirDatabaseAccessService {
  constructor(private readonly dependencies: TirDatabaseServiceDependencies) {}

  async allowlistList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseAllowlistListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    await readItem(client, id);
    let allowlist;
    try {
      allowlist = await client.getAllowlist(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'allowlist');
    }
    const items = allowlist.ip_allowlist;
    return {
      action: 'allowlist-list',
      database_id: id,
      items,
      public_endpoint_enabled: items.length > 0
    };
  }

  async allowlistUpdate(
    databaseId: string,
    options: { cidr?: string[]; force?: boolean } & TirDatabaseContextOptions
  ): Promise<TirDatabaseAllowlistUpdateCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const entries = normalizeAllowlist(options.cidr ?? []);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const key = (list: { cidr: string; label: string }[]): string =>
      list
        .map((entry) => `${entry.cidr} ${entry.label}`)
        .sort()
        .join('\n');
    if (key(entries) === key(current.ip_allowlist)) {
      return {
        action: 'allowlist-update',
        changed: false,
        database_id: id,
        items: current.ip_allowlist
      };
    }
    const nextCidrs = new Set(entries.map((entry) => entry.cidr));
    const removed = current.ip_allowlist.filter(
      (entry) => !nextCidrs.has(entry.cidr)
    );
    if (removed.length > 0) {
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `This replaces the allowlist and removes ${removed.length} existing ${removed.length === 1 ? 'entry' : 'entries'} (${removed.map((entry) => entry.cidr).join(', ')}). Applications using them lose access. Continue?`
      );
      if (!confirmed) {
        return {
          action: 'allowlist-update',
          cancelled: true,
          changed: false,
          database_id: id,
          items: current.ip_allowlist
        };
      }
    }
    let items;
    try {
      items = await client.updateAllowlist(id, entries);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'allowlist');
    }
    return {
      action: 'allowlist-update',
      changed: true,
      database_id: id,
      items
    };
  }
  async userList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseUserListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    let users;
    try {
      users = await client.listUsers(id);
    } catch (error: unknown) {
      throw explainUserError(error, id);
    }
    const items = users
      .map(toUserItem)
      .filter((user): user is { username: string } => user !== null);
    return { action: 'user-list', database_id: id, items };
  }

  async userResetPassword(
    databaseId: string,
    username: string,
    options: TirDatabaseUserResetPasswordOptions
  ): Promise<TirDatabaseUserResetPasswordCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const login = username.trim();
    if (login === '') {
      throw usageError('Give a username.', 'Pass the login as <username>.');
    }
    if (
      login === 'postgres' ||
      login === 'replicator' ||
      login === 'e2emanaged' ||
      login.startsWith('pg_')
    ) {
      throw usageError(
        `"${login}" is a protected system role.`,
        'Choose a customer login from `database user list`.'
      );
    }
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const users = (await client.listUsers(id))
      .map(toUserItem)
      .filter((user): user is { username: string } => user !== null);
    if (!users.some((user) => user.username === login)) {
      throw new CliError(`"${login}" is not a login on database ${id}.`, {
        code: 'TIR_DATABASE_USER_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database user list ${id}`)}\` to see the logins.`
      });
    }
    const password = normalizeAdminPassword(
      await readSecret(
        this.dependencies,
        options.passwordFile,
        '--password-file',
        `New password for ${login}: `
      )
    );
    try {
      await client.resetPassword(id, login, password);
    } catch (error: unknown) {
      throw explainUserError(error, id);
    }
    return {
      action: 'user-reset-password',
      database_id: id,
      username: login
    };
  }
}
