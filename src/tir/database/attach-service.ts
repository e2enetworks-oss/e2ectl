// What attaches to a database: a parameter group, a VPC and alerts.
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import { afterWrite, formatTirCommand } from '../api.js';
import { createClient, readItem } from './context.js';
import {
  explainAlertError,
  explainDatabaseError,
  explainParameterGroupError,
  notRunningError
} from './errors.js';
import { toAlertItem } from './normalizers.js';
import type { TirDatabaseServiceDependencies } from './service.js';
import type {
  TirDatabaseAlertAttachCommandResult,
  TirDatabaseAlertAttachOptions,
  TirDatabaseAlertDetachCommandResult,
  TirDatabaseAlertDetachOptions,
  TirDatabaseAlertListCommandResult,
  TirDatabaseContextOptions,
  TirDatabaseParameterGroupAttachCommandResult,
  TirDatabaseParameterGroupAttachOptions,
  TirDatabaseParameterGroupDetachCommandResult,
  TirDatabaseParameterGroupDetachOptions,
  TirDatabaseVpcAttachCommandResult,
  TirDatabaseVpcAttachOptions,
  TirDatabaseVpcDetachCommandResult,
  TirDatabaseVpcDetachOptions
} from './types.js';
import {
  normalizeDatabaseId,
  normalizeParameterGroupId,
  normalizeSubnetId,
  normalizeVpcId,
  usageError
} from './validators.js';
import {
  CREATE_POLL,
  DATABASE_CREATE_WAIT_TIMEOUT,
  DATABASE_VPC_WAIT_TIMEOUT,
  isRunningOrDegraded,
  waitForDatabase,
  waitForVpc
} from './wait.js';

export class TirDatabaseAttachService {
  constructor(private readonly dependencies: TirDatabaseServiceDependencies) {}

  async parameterGroupAttach(
    databaseId: string,
    options: TirDatabaseParameterGroupAttachOptions
  ): Promise<TirDatabaseParameterGroupAttachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const parameterGroupId = normalizeParameterGroupId(
      options.parameterGroupId
    );
    const { client, parameterGroupClient } = await createClient(
      this.dependencies,
      options
    );
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (current.parameter_group_id === parameterGroupId) {
      return {
        action: 'parameter-group-attach',
        cancelled: false,
        database_id: id,
        done_ids: [],
        item: current,
        parameter_group_ids: []
      };
    }
    const group = await parameterGroupClient
      .getParameterGroup(parameterGroupId)
      .catch((error: unknown) => {
        throw explainParameterGroupError(error, parameterGroupId);
      });
    const expectedFamily = `${current.engine}-${current.engine_version}`;
    if (group.family !== expectedFamily) {
      throw usageError(
        `Parameter group ${parameterGroupId} is ${group.family}, not ${expectedFamily}.`,
        `Run \`${formatTirCommand('parameter-group list')}\` and choose one for this engine and version.`
      );
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    if (options.restart === true) {
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `This restarts every node of database ${id}. Open connections are dropped. Continue?`
      );
      if (!confirmed) {
        return {
          action: 'parameter-group-attach',
          cancelled: true,
          database_id: id,
          done_ids: [],
          item: current,
          parameter_group_ids: []
        };
      }
    }
    try {
      await client.attachParameterGroup(id, parameterGroupId);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'parameter-group');
    }
    const warnings =
      options.restart === true
        ? undefined
        : [
            `Some settings take effect only after \`${formatTirCommand(`database restart ${id}`)}\`.`
          ];
    const item = await afterWrite(parameterGroupId, async () => {
      if (options.restart === true) {
        await client.restartDatabase(id);
        if (timeoutMs !== undefined) {
          return waitForDatabase(
            this.dependencies,
            client,
            id,
            timeoutMs,
            CREATE_POLL,
            {
              failCode: 'TIR_DATABASE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            }
          );
        }
      }
      return readItem(client, id);
    });
    return {
      action: 'parameter-group-attach',
      cancelled: false,
      database_id: id,
      done_ids: [parameterGroupId],
      item,
      parameter_group_ids: [parameterGroupId],
      ...(warnings === undefined ? {} : { warnings })
    };
  }

  async parameterGroupDetach(
    databaseId: string,
    options: TirDatabaseParameterGroupDetachOptions
  ): Promise<TirDatabaseParameterGroupDetachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (current.parameter_group_id === null) {
      return {
        action: 'parameter-group-detach',
        cancelled: false,
        database_id: id,
        done_ids: [],
        item: current,
        parameter_group_ids: []
      };
    }
    const parameterGroupId = current.parameter_group_id;
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_CREATE_WAIT_TIMEOUT)
        : undefined;
    if (options.restart === true) {
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `This restarts every node of database ${id}. Open connections are dropped. Continue?`
      );
      if (!confirmed) {
        return {
          action: 'parameter-group-detach',
          cancelled: true,
          database_id: id,
          done_ids: [],
          item: current,
          parameter_group_ids: []
        };
      }
    }
    try {
      await client.detachParameterGroup(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'parameter-group');
    }
    const warnings =
      options.restart === true
        ? undefined
        : [
            `The database keeps its current settings until another group is attached. Some changes take effect only after \`${formatTirCommand(`database restart ${id}`)}\`.`
          ];
    const item = await afterWrite(parameterGroupId, async () => {
      if (options.restart === true) {
        await client.restartDatabase(id);
        if (timeoutMs !== undefined) {
          return waitForDatabase(
            this.dependencies,
            client,
            id,
            timeoutMs,
            CREATE_POLL,
            {
              failCode: 'TIR_DATABASE_FAILED',
              isDone: isRunningOrDegraded,
              noun: 'Database'
            }
          );
        }
      }
      return readItem(client, id);
    });
    return {
      action: 'parameter-group-detach',
      cancelled: false,
      database_id: id,
      done_ids: [parameterGroupId],
      item,
      parameter_group_ids: [],
      ...(warnings === undefined ? {} : { warnings })
    };
  }
  async vpcAttach(
    databaseId: string,
    options: TirDatabaseVpcAttachOptions
  ): Promise<TirDatabaseVpcAttachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const vpcId = normalizeVpcId(options.vpcId);
    const subnetId =
      options.subnetId === undefined
        ? undefined
        : normalizeSubnetId(options.subnetId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (current.vpc_id === vpcId) {
      return {
        action: 'vpc-attach',
        cancelled: false,
        database_id: id,
        done_ids: [],
        item: current,
        private_ip: current.vpc_private_ip,
        vpc_ids: []
      };
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `This restarts every node of database ${id} and moves it to VPC ${vpcId}. Open connections are dropped. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'vpc-attach',
        cancelled: true,
        database_id: id,
        done_ids: [],
        item: current,
        private_ip: current.vpc_private_ip,
        vpc_ids: []
      };
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_VPC_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.attachVpc(id, {
        vpc_id: vpcId,
        ...(subnetId === undefined ? {} : { subnet_id: subnetId })
      });
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'vpc');
    }
    const item = await afterWrite(vpcId, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForVpc(this.dependencies, client, id, timeoutMs, 'attached')
    );
    return {
      action: 'vpc-attach',
      cancelled: false,
      database_id: id,
      done_ids: [vpcId],
      item,
      private_ip: item.vpc_private_ip,
      vpc_ids: [vpcId]
    };
  }

  async vpcDetach(
    databaseId: string,
    options: TirDatabaseVpcDetachOptions
  ): Promise<TirDatabaseVpcDetachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const vpcId = normalizeVpcId(options.vpcId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    if (current.vpc_id === null) {
      return {
        action: 'vpc-detach',
        cancelled: false,
        database_id: id,
        done_ids: [],
        item: current,
        vpc_ids: []
      };
    }
    if (current.vpc_id !== vpcId) {
      throw new CliError(
        `Database ${id} is attached to VPC ${current.vpc_id}, not ${vpcId}.`,
        {
          code: 'TIR_DATABASE_VPC_INVALID',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`database get ${id}`)}\` to confirm the attached VPC.`
        }
      );
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `This restarts every node of database ${id}. Open connections are dropped. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'vpc-detach',
        cancelled: true,
        database_id: id,
        done_ids: [],
        item: current,
        vpc_ids: []
      };
    }
    const timeoutMs =
      options.wait === true
        ? parseWaitTimeout(options.waitTimeout ?? DATABASE_VPC_WAIT_TIMEOUT)
        : undefined;
    try {
      await client.detachVpc(id);
    } catch (error: unknown) {
      throw explainDatabaseError(error, id, 'vpc');
    }
    const item = await afterWrite(vpcId, () =>
      timeoutMs === undefined
        ? readItem(client, id)
        : waitForVpc(this.dependencies, client, id, timeoutMs, 'detached')
    );
    return {
      action: 'vpc-detach',
      cancelled: false,
      database_id: id,
      done_ids: [vpcId],
      item,
      vpc_ids: []
    };
  }
  async alertList(
    databaseId: string,
    options: TirDatabaseContextOptions
  ): Promise<TirDatabaseAlertListCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const { client } = await createClient(this.dependencies, options);
    await readItem(client, id);
    let alerts;
    try {
      alerts = await client.listAlerts(id);
    } catch (error: unknown) {
      throw explainAlertError(error, id);
    }
    return {
      action: 'alert-list',
      database_id: id,
      items: alerts.map(toAlertItem)
    };
  }

  async alertAttach(
    databaseId: string,
    options: TirDatabaseAlertAttachOptions
  ): Promise<TirDatabaseAlertAttachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const alertId = normalizeAlertId(options.alertId);
    const { client } = await createClient(this.dependencies, options);
    const current = await readItem(client, id);
    if (
      current.status !== 'running' &&
      current.status !== 'degraded' &&
      current.status !== 'scaling'
    ) {
      throw notRunningError(id, current.status);
    }
    try {
      await client.attachAlert(id, alertId);
    } catch (error: unknown) {
      throw explainAlertError(error, id);
    }
    return {
      action: 'alert-attach',
      alert_ids: [alertId],
      cancelled: false,
      database_id: id,
      done_ids: [alertId]
    };
  }

  async alertDetach(
    databaseId: string,
    options: TirDatabaseAlertDetachOptions
  ): Promise<TirDatabaseAlertDetachCommandResult> {
    const id = normalizeDatabaseId(databaseId);
    const alertId = normalizeAlertId(options.alertId);
    const { client } = await createClient(this.dependencies, options);
    await readItem(client, id);
    const alerts = await client.listAlerts(id).catch((error: unknown) => {
      throw explainAlertError(error, id);
    });
    const attachment = alerts.find((alert) => alert.alert?.id === alertId);
    if (attachment === undefined) {
      throw new CliError(
        `Alert ${alertId} is not attached to database ${id}.`,
        {
          code: 'TIR_DATABASE_ALERT_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`database alert list ${id}`)}\`.`
        }
      );
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach alert ${alertId} from database ${id}? It stops notifying for this database. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'alert-detach',
        alert_ids: [alertId],
        cancelled: true,
        database_id: id,
        done_ids: []
      };
    }
    try {
      await client.detachAlert(id, attachment.id);
    } catch (error: unknown) {
      throw explainAlertError(error, id);
    }
    return {
      action: 'alert-detach',
      alert_ids: [alertId],
      cancelled: false,
      database_id: id,
      done_ids: [alertId]
    };
  }
}

function normalizeAlertId(value: string): number {
  return normalizePositiveId(value, 'Alert ID', '--alert-id');
}
