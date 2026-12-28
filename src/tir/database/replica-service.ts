// Read replicas of a database: add one or remove one by name.
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import { afterWrite, formatAddedCost, formatTirCommand } from '../api.js';
import { createClient, readItem } from './context.js';
import { explainDatabaseError, notRunningError } from './errors.js';
import type { TirDatabaseServiceDependencies } from './service.js';
import type {
  TirDatabaseReplicaAddCommandResult,
  TirDatabaseReplicaAddOptions,
  TirDatabaseReplicaRemoveCommandResult,
  TirDatabaseReplicaRemoveOptions
} from './types.js';
import { normalizeDatabaseId, normalizeReplicaName } from './validators.js';
import {
  DATABASE_RESIZE_WAIT_TIMEOUT,
  isRunningOrDegraded,
  SCALE_POLL,
  waitForDatabase
} from './wait.js';

export class TirDatabaseReplicaService {
  constructor(private readonly dependencies: TirDatabaseServiceDependencies) {}

  async replicaAdd(
    databaseId: string,
    options: TirDatabaseReplicaAddOptions
  ): Promise<TirDatabaseReplicaAddCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_RESIZE_WAIT_TIMEOUT)
        : undefined;
    const warning = `${formatAddedCost({ added: 1, currency: current.plan?.currency, price: current.plan?.unit_price, unit: 'node' })} Storage is billed separately.`;
    // The console asks before adding a billed node.
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Add a read replica to database ${id} (${current.name})? ${warning} Continue?`
    );
    if (!confirmed) {
      return {
        action: 'replica-add',
        cancelled: true,
        changed: false,
        database_id: id,
        item: current,
        nodes: [],
        replica_count_after: current.replicas,
        waited: false,
        warnings: []
      };
    }
    try {
      await client.addReplica(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'replica');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForDatabase(
            this.dependencies,
            client,
            id,
            timeoutMs,
            SCALE_POLL,
            {
              failCode: 'TIR_DATABASE_SCALE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            }
          )
    );
    const warnings = [warning];
    let nodes: string[] = [];
    try {
      nodes = (await client.listNodes(id))
        .map((node) => node.name ?? '')
        .filter((name) => name !== '');
    } catch {
      warnings.push(
        `The replica was added, but its nodes could not be read. Check \`${formatTirCommand(`database node list ${id}`)}\`.`
      );
    }
    return {
      action: 'replica-add',
      changed: true,
      database_id: id,
      item,
      nodes,
      replica_count_after: item.replicas,
      waited: timeoutMs !== undefined,
      warnings
    };
  }

  async replicaRemove(
    databaseId: string,
    options: TirDatabaseReplicaRemoveOptions
  ): Promise<TirDatabaseReplicaRemoveCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const replica = normalizeReplicaName(options.nodeName);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running' && current.status !== 'degraded') {
      throw notRunningError(id, current.status);
    }
    if ((current.replicas ?? 1) <= 1) {
      throw new CliError('Cannot remove the last replica (primary).', {
        code: 'TIR_DATABASE_REPLICA_INVALID',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`database node list ${id}`)}\` to see the nodes.`
      });
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Remove read replica ${replica} from database ${id}? Its data stops replicating and is deleted. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'replica-remove',
        cancelled: true,
        changed: false,
        database_id: id,
        item: current,
        replica,
        replica_count_after: current.replicas,
        waited: false
      };
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_RESIZE_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.removeReplica(id, replica);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'replica');
    }
    const item = await afterWrite(id, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForDatabase(
            this.dependencies,
            client,
            id,
            timeoutMs,
            SCALE_POLL,
            {
              failCode: 'TIR_DATABASE_SCALE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            }
          )
    );
    return {
      action: 'replica-remove',
      changed: true,
      database_id: id,
      item,
      replica,
      replica_count_after: item.replicas,
      waited: timeoutMs !== undefined
    };
  }
}
