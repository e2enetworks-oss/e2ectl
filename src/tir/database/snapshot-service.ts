// Snapshots of a database and the schedule that takes them.
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import { afterWrite, formatTirCommand } from '../api.js';
import { createClient, readItem } from './context.js';
import {
  explainScheduleError,
  explainSnapshotError,
  notRunningError,
  snapshotNotFoundError
} from './errors.js';
import {
  toDatabaseItem,
  toScheduleItem,
  toSnapshotItem
} from './normalizers.js';
import type { TirDatabaseServiceDependencies } from './service.js';
import type {
  TirDatabaseContextOptions,
  TirDatabaseScheduleGetCommandResult,
  TirDatabaseScheduleUpdateCommandResult,
  TirDatabaseScheduleUpdateOptions,
  TirDatabaseSnapshotCreateCommandResult,
  TirDatabaseSnapshotCreateOptions,
  TirDatabaseSnapshotDeleteCommandResult,
  TirDatabaseSnapshotDeleteOptions,
  TirDatabaseSnapshotListCommandResult,
  TirDatabaseSnapshotRestoreCommandResult,
  TirDatabaseSnapshotRestoreOptions
} from './types.js';
import {
  normalizeCron,
  normalizeDatabaseId,
  normalizeDatabaseName,
  normalizeRetention,
  normalizeSnapshotId,
  normalizeSnapshotName,
  usageError
} from './validators.js';
import {
  CREATE_POLL,
  DATABASE_CREATE_WAIT_TIMEOUT,
  DATABASE_SNAPSHOT_WAIT_TIMEOUT,
  isRunningOrDegraded,
  waitForDatabase,
  waitForSnapshot
} from './wait.js';

const RETAINED_RESTORE_WARNING =
  "This database was restored from a snapshot; sign in with the source database's logins (`e2ectl tir database user list <id>`).";

export class TirDatabaseSnapshotService {
  constructor(private readonly dependencies: TirDatabaseServiceDependencies) {}

  async snapshotList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseSnapshotListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    await readItem(client, id);
    const items = (await client.listSnapshots(id)).map(toSnapshotItem);
    return { action: 'snapshot-list', database_id: id, items };
  }

  async snapshotCreate(
    databaseId: string,
    options: TirDatabaseSnapshotCreateOptions
  ): Promise<TirDatabaseSnapshotCreateCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const name = normalizeSnapshotName(options.name);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(
            options.waitTimeout ?? DATABASE_SNAPSHOT_WAIT_TIMEOUT
          )
        : undefined;
    let created;
    try {
      created = toSnapshotItem(await client.createSnapshot(id, name));
    } catch (error: unknown) {
      throw explainSnapshotError(error, id);
    }
    if (timeoutMs === undefined) {
      return {
        action: 'snapshot-create',
        database_id: id,
        items: [created],
        waited: false
      };
    }
    const snapshot = await afterWrite(created.id, () =>
      waitForSnapshot(this.dependencies, client, id, created.id, timeoutMs)
    );
    return {
      action: 'snapshot-create',
      database_id: id,
      items: [snapshot],
      waited: true
    };
  }

  async snapshotDelete(
    databaseId: string,
    snapshotId: string,
    options: TirDatabaseSnapshotDeleteOptions
  ): Promise<TirDatabaseSnapshotDeleteCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const snapshot = normalizeSnapshotId(snapshotId);
    const { client } = await createClient(this.dependencies, options);
    await readItem(client, id);
    const found = (await client.listSnapshots(id))
      .map(toSnapshotItem)
      .find((item) => item.id === snapshot);
    // Without a name to type (the snapshot is not listed), type its ID.
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete snapshot ${snapshot}${found === undefined ? '' : ` (${found.name})`}? This cannot be undone. Continue?`,
      found === undefined ? 'snapshot ID' : 'snapshot name',
      found === undefined ? String(snapshot) : found.name
    );
    if (!confirmed) {
      return {
        action: 'snapshot-delete',
        cancelled: true,
        database_id: id,
        snapshot_id: snapshot,
        waited: false
      };
    }
    try {
      await client.deleteSnapshot(id, snapshot);
    } catch (error: unknown) {
      throw explainSnapshotError(error, id);
    }
    return {
      action: 'snapshot-delete',
      cancelled: false,
      database_id: id,
      snapshot_id: snapshot,
      waited: false
    };
  }

  async snapshotRestore(
    databaseId: string,
    snapshotId: string,
    options: TirDatabaseSnapshotRestoreOptions
  ): Promise<TirDatabaseSnapshotRestoreCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const snapshot = normalizeSnapshotId(snapshotId);
    const name = normalizeDatabaseName(options.name);
    const { client } = await createClient(this.dependencies, options);
    await readItem(client, id);
    const found = (await client.listSnapshots(id))
      .map(toSnapshotItem)
      .find((item) => item.id === snapshot);
    if (found === undefined) {
      throw snapshotNotFoundError(id, snapshot);
    }
    if (found.status !== 'completed') {
      throw new CliError(
        `Snapshot ${snapshot} is ${found.status}; only a completed snapshot can be restored.`,
        {
          code: 'TIR_DATABASE_SNAPSHOT_NOT_COMPLETED',
          exitCode: EXIT_CODES.general,
          suggestion: `Wait for it with \`${formatTirCommand(`database snapshot list ${id}`)}\`, then retry.`
        }
      );
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    let restored;
    try {
      restored = toDatabaseItem(
        await client.restoreSnapshot(id, snapshot, name)
      );
    } catch (error: unknown) {
      throw explainSnapshotError(error, id);
    }
    const item =
      timeoutMs === undefined
        ? restored
        : await afterWrite(restored.id, () =>
            waitForDatabase(
              this.dependencies,
              client,
              restored.id,
              timeoutMs,
              CREATE_POLL,
              {
                failCode: 'TIR_DATABASE_FAILED',
                isDone: isRunningOrDegraded,
                noun: 'Database'
              }
            )
          );
    return {
      action: 'snapshot-restore',
      database_id: id,
      items: [item],
      snapshot_id: snapshot,
      waited: timeoutMs !== undefined,
      warnings: [
        `The restored database ${item.id} has no public endpoint until you add an allowlist with \`${formatTirCommand(`database allowlist update ${item.id} --cidr <cidr>`)}\`.`,
        RETAINED_RESTORE_WARNING.replace('<id>', String(item.id))
      ]
    };
  }

  async scheduleGet(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseScheduleGetCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    await readItem(client, id);
    let schedule;
    try {
      schedule = await client.getSchedule(id);
    } catch (error: unknown) {
      throw explainScheduleError(error, id);
    }
    return {
      action: 'snapshot-schedule-get',
      database_id: id,
      item: toScheduleItem(schedule)
    };
  }

  // eslint-disable-next-line complexity
  async scheduleUpdate(
    databaseId: string,
    options: TirDatabaseScheduleUpdateOptions
  ): Promise<TirDatabaseScheduleUpdateCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    if (
      options.disable !== true &&
      options.cron === undefined &&
      options.retention === undefined
    ) {
      throw usageError(
        'Give --cron, --retention or --disable.',
        'Pass a five-field --cron and/or --retention, or --disable to turn it off.'
      );
    }
    if (
      options.disable === true &&
      (options.cron !== undefined || options.retention !== undefined)
    ) {
      throw usageError(
        '--disable cannot be combined with --cron or --retention.',
        'Pass --disable alone to turn the schedule off, or --cron and/or --retention to change it.'
      );
    }
    const cron =
      options.cron === undefined ? undefined : normalizeCron(options.cron);
    const retention =
      options.retention === undefined
        ? undefined
        : normalizeRetention(options.retention);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status === 'terminating' || current.status === 'failed') {
      throw new CliError(
        `The snapshot schedule cannot change while database ${id} is ${current.status}.`,
        {
          code: 'TIR_DATABASE_WRONG_STATE',
          exitCode: EXIT_CODES.general,
          suggestion: `Wait for the database to settle, then retry.`
        }
      );
    }
    if (options.disable === true) {
      try {
        await client.deleteSchedule(id);
      } catch (error: unknown) {
        throw explainScheduleError(error, id);
      }
      return {
        action: 'snapshot-schedule-update',
        changed: true,
        database_id: id,
        enabled: false,
        item: null
      };
    }
    let currentSchedule;
    try {
      currentSchedule = toScheduleItem(await client.getSchedule(id));
    } catch (error: unknown) {
      throw explainScheduleError(error, id);
    }
    // Saving a schedule always turns it on, so a retention change alone
    // would quietly restart a schedule that was turned off.
    if (!currentSchedule.enabled && cron === undefined) {
      throw usageError(
        `The snapshot schedule of database ${id} is off.`,
        'Pass --cron to turn it on again, with --retention if needed.'
      );
    }
    if (
      retention !== undefined &&
      currentSchedule.retention_count !== null &&
      retention < currentSchedule.retention_count
    ) {
      const scheduled = (await client.listSnapshots(id))
        .map(toSnapshotItem)
        .filter((snapshot) => snapshot.type === 'scheduled');
      const older = scheduled.slice(retention);
      if (older.length > 0) {
        const confirmed = await confirmUnlessForced(
          this.dependencies,
          options.force,
          `${older.length} scheduled snapshots older than the newest ${retention} will be deleted on the next run. Continue?`
        );
        if (!confirmed) {
          return {
            action: 'snapshot-schedule-update',
            cancelled: true,
            changed: false,
            database_id: id,
            item: currentSchedule
          };
        }
      }
    }
    let schedule;
    try {
      schedule = await client.updateSchedule(id, {
        ...(cron === undefined
          ? {}
          : { cron_expression: cron, frequency: 'custom_cron' as const }),
        ...(retention === undefined ? {} : { retention_count: retention })
      });
    } catch (error: unknown) {
      throw explainScheduleError(error, id);
    }
    return {
      action: 'snapshot-schedule-update',
      changed: true,
      database_id: id,
      item: toScheduleItem(schedule)
    };
  }
}
