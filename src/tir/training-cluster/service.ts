import type {
  CredentialResolutionStore,
  ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { readTextInput } from '../../core/text-input.js';
import { afterWrite, toTirStatus, withDoneIds } from '../api.js';
import type { TirDatasetClient } from '../dataset/index.js';
import { assertPfsLocation, type TirPfsClient } from '../pfs/index.js';
import type { TirPlanApiItem } from '../plan/index.js';
import type { TirPrivateClusterClient } from '../private-cluster/index.js';
import {
  assertUsableReservedIp,
  type TirReservedIpClient
} from '../reserved-ip/index.js';
import type { TirSecurityGroupClient } from '../security-group/index.js';
import type { TirSfsClient } from '../sfs/index.js';
import type { TirSshKeyClient } from '../ssh-key/index.js';
import type { TirVpcClient } from '../vpc/index.js';
import { confirmCharge, createBilling } from './billing.js';
import { assertClusterId } from './checks.js';
import type { TirTrainingClusterClient } from './client.js';
import { RECONFIGURE_STATUSES, RUNNING } from './constants.js';
import {
  act,
  call,
  type Context,
  contextFor,
  contextFrom,
  itemAfterWrite,
  read,
  readGated,
  resolveCredentials,
  rewrite
} from './context.js';
import { parseCreateInput, postCluster, prepareCreate } from './create.js';
import { tcCommand, usageError } from './errors.js';
import {
  addCreateChecks,
  parseCreateChecks
} from './health-check-selection.js';
import {
  toClusterDetailItem,
  toClusterItem,
  toImageItems,
  toPlanItems
} from './normalizers.js';
import { onPrivateCluster, releaseEffect } from './private.js';
import {
  allWorkersReady,
  assertScalable,
  assertUniqueNames,
  scaleDownBody,
  scaleUpBody
} from './scale.js';
import { assertCreatable, readSlurmConfig } from './slurm.js';
import type {
  TirTrainingClusterContextOptions,
  TirTrainingClusterCreateOptions,
  TirTrainingClusterCreateResult,
  TirTrainingClusterDeleteResult,
  TirTrainingClusterForceOptions,
  TirTrainingClusterGetResult,
  TirTrainingClusterImageListResult,
  TirTrainingClusterListResult,
  TirTrainingClusterPlanListResult,
  TirTrainingClusterReconfigureResult,
  TirTrainingClusterReservedIpChangeResult,
  TirTrainingClusterReservedIpOptions,
  TirTrainingClusterRestartOptions,
  TirTrainingClusterRestartResult,
  TirTrainingClusterScaleOptions,
  TirTrainingClusterScaleResult,
  TirTrainingClusterSecurityGroupChangeResult,
  TirTrainingClusterSecurityGroupListResult,
  TirTrainingClusterSecurityGroupOptions,
  TirTrainingClusterTerminateResult,
  TirTrainingClusterUpdateOptions,
  TirTrainingClusterUpdateResult,
  TirTrainingClusterWaitOptions
} from './types.js';
import {
  convertToCommitted,
  parseUpdateChange,
  updateImage
} from './update.js';
import {
  readWaitTimeout,
  waitFor,
  waitUntilRunning,
  waitUntilSettled
} from './wait.js';

// Security groups taken in one call, as the API and console allow.
const MAX_SECURITY_GROUPS = 5;

export const RESTART_SCOPES = ['cluster', 'workers', 'login'] as const;
const RESTART_ACTIONS: Record<string, string> = {
  cluster: 'restart_cluster',
  login: 'restart_loginset',
  workers: 'restart_workers'
};

export interface TirTrainingClusterServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirDatasetClient(credentials: ResolvedTirCredentials): TirDatasetClient;
  createTirPfsClient(credentials: ResolvedTirCredentials): TirPfsClient;
  createTirPrivateClusterClient(
    credentials: ResolvedTirCredentials
  ): TirPrivateClusterClient;
  createTirReservedIpClient(
    credentials: ResolvedTirCredentials
  ): TirReservedIpClient;
  createTirVpcClient(credentials: ResolvedTirCredentials): TirVpcClient;
  createTirSecurityGroupClient(
    credentials: ResolvedTirCredentials
  ): TirSecurityGroupClient;
  createTirSfsClient(credentials: ResolvedTirCredentials): TirSfsClient;
  createTirSshKeyClient(credentials: ResolvedTirCredentials): TirSshKeyClient;
  createTirTrainingClusterClient(
    credentials: ResolvedTirCredentials
  ): TirTrainingClusterClient;
  isInteractive: boolean;
  // Tests shorten the wait between reads.
  pollIntervalMs?: number;
  progress(line: string): void;
  prompt(message: string): Promise<string>;
  store: CredentialResolutionStore;
}

export class TirTrainingClusterService {
  constructor(
    private readonly dependencies: TirTrainingClusterServiceDependencies
  ) {}

  // ---- discovery ----

  async planList(
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterPlanListResult> {
    const context = await contextFor(this.dependencies, options);
    let plans: TirPlanApiItem[];
    try {
      plans = await context.client.listPlans();
    } catch (error: unknown) {
      // A set that turns out empty after the inventory check answers 412.
      if (!(error instanceof AppError && error.httpStatus === 412)) {
        throw rewrite(error, context);
      }
      plans = [];
    }

    return {
      action: 'plan-list',
      items: toPlanItems(plans),
      location: context.errors.location
    };
  }

  async imageList(
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterImageListResult> {
    const context = await contextFor(this.dependencies, options);
    return {
      action: 'image-list',
      items: toImageItems(await context.client.listImages())
    };
  }

  // ---- cluster ----

  async list(
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterListResult> {
    const context = await contextFor(this.dependencies, options);
    try {
      return {
        action: 'list',
        items: (await context.client.listClusters()).map(toClusterItem)
      };
    } catch (error: unknown) {
      throw rewrite(error, context);
    }
  }

  async get(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterGetResult> {
    const id = assertClusterId(clusterId);
    const context = await contextFor(this.dependencies, options, id);
    return {
      action: 'get',
      item: toClusterDetailItem(await read(context, id))
    };
  }

  async create(
    options: TirTrainingClusterCreateOptions
  ): Promise<TirTrainingClusterCreateResult> {
    const input = parseCreateInput(options);
    const healthChecks = parseCreateChecks(options);
    const timeoutMs = readWaitTimeout(options);
    const credentials = await resolveCredentials(this.dependencies, options);
    if (input.mounts.pfs.length > 0) {
      assertPfsLocation(credentials.location);
    }
    const lifecycleScript =
      options.lifecycleScriptFile === undefined
        ? ''
        : await readTextInput(
            options.lifecycleScriptFile,
            '--lifecycle-script-file'
          );
    const slurmConfig =
      options.slurmConfigFile === undefined
        ? undefined
        : await readSlurmConfig(options.slurmConfigFile);
    if (slurmConfig !== undefined) {
      assertCreatable(slurmConfig);
    }
    const context = contextFrom(this.dependencies, credentials);
    context.errors.name = input.name;

    const prepared = await prepareCreate(
      this.dependencies,
      context,
      input,
      lifecycleScript
    );
    if (slurmConfig !== undefined) {
      prepared.body.slurm_config = slurmConfig;
    }
    if (healthChecks !== undefined) {
      await addCreateChecks(
        prepared,
        context.client.healthChecks,
        healthChecks,
        prepared.body.no_of_nodes
      );
    }
    const billing = createBilling(input.billing, prepared.postCommitBehavior);
    const base = {
      action: 'create' as const,
      billing,
      security_group_id: prepared.body.security_group_id,
      ...(prepared.warnings.length === 0 ? {} : { warnings: prepared.warnings })
    };

    if (prepared.chargeQuestion !== undefined) {
      const confirmed = await confirmCharge(
        this.dependencies,
        options.force,
        prepared.chargeQuestion
      );
      if (!confirmed) {
        return { ...base, cancelled: true, items: [], waited: false };
      }
    }

    const created = await postCluster(context, prepared.body);
    if (timeoutMs === undefined) {
      return {
        ...base,
        cancelled: false,
        items: [toClusterItem(created)],
        waited: false
      };
    }

    const ready = await afterWrite(created.id, () =>
      waitUntilRunning(this.dependencies, context, created.id, timeoutMs)
    );
    return {
      ...base,
      cancelled: false,
      items: [toClusterDetailItem(ready)],
      waited: true
    };
  }

  async delete(
    clusterId: string,
    options: TirTrainingClusterForceOptions
  ): Promise<TirTrainingClusterDeleteResult> {
    const id = assertClusterId(clusterId);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await read(context, id);
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete training cluster ${cluster.name} (${id})? Running jobs stop, ${releaseEffect(toClusterItem(cluster))}. Mounted storage is kept.`,
      'training cluster name',
      cluster.name
    );
    if (!confirmed) {
      return deleteResult(id, true);
    }

    let message: string;
    try {
      message = await context.client.deleteCluster(id);
    } catch (error: unknown) {
      throw rewrite(error, context);
    }

    return {
      ...deleteResult(id, false),
      ...(message === '' ? {} : { message })
    };
  }

  async terminate(
    clusterId: string,
    options: TirTrainingClusterWaitOptions
  ): Promise<TirTrainingClusterTerminateResult> {
    const id = assertClusterId(clusterId);
    const timeoutMs = readWaitTimeout(options);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await read(context, id);
    const result = {
      action: 'terminate' as const,
      cancelled: false,
      changed: false,
      item: toClusterItem(cluster),
      training_cluster_id: id,
      waited: false
    };

    // Terminating again would restart the teardown, so it is a no-op here.
    if (['terminating', 'terminated'].includes(result.item.status)) {
      return result;
    }

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Terminate training cluster ${cluster.name} (${id})? Running jobs stop, ${releaseEffect(result.item)}. The record stays until you delete it.`,
      'training cluster name',
      cluster.name
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await act(context, id, { action: 'terminate_cluster' });
    return await afterWrite(id, async () => {
      if (timeoutMs === undefined) {
        return {
          ...result,
          changed: true,
          item: toClusterItem(await read(context, id))
        };
      }

      const { result: waited } = await waitFor(
        this.dependencies,
        context,
        id,
        timeoutMs,
        (value) => toTirStatus(value.status) === 'terminated'
      );
      if (waited === undefined) {
        throw new CliError(`Training cluster ${id} is still terminating.`, {
          code: 'TIR_WAIT_TIMEOUT',
          details: [`Training cluster ID: ${id}`],
          exitCode: EXIT_CODES.general,
          suggestion: `${onPrivateCluster(result.item) ? '' : 'Billing stopped when termination began. '}Check ${tcCommand(`get ${id}`)}.`
        });
      }
      if (waited.failed) {
        throw new CliError(
          `Training cluster ${waited.value.name} (${id}) is Failed.`,
          {
            code: 'TIR_TRAINING_CLUSTER_FAILED',
            exitCode: EXIT_CODES.general,
            suggestion: `Check ${tcCommand(`get ${id}`)}, or contact support.`
          }
        );
      }

      return {
        ...result,
        changed: true,
        item: toClusterItem(waited.value),
        waited: true
      };
    });
  }

  async scale(
    clusterId: string,
    options: TirTrainingClusterScaleOptions
  ): Promise<TirTrainingClusterScaleResult> {
    const id = assertClusterId(clusterId);
    const nodes = normalizeMinimumInteger(options.nodes, 'Nodes', '--nodes', 1);
    const removeNames = assertUniqueNames(options.removeNodeName);
    const timeoutMs = readWaitTimeout(options);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await read(context, id);
    const item = toClusterItem(cluster);
    assertScalable(item);
    const before = item.workers.total;
    const result = {
      action: 'scale' as const,
      cancelled: false,
      changed: false,
      item,
      nodes: { after: nodes, before },
      removed_node_names: [] as string[],
      training_cluster_id: id,
      waited: false
    };

    if (nodes === before) {
      if (removeNames.length > 0) {
        throw usageError(
          `Training cluster ${id} already has ${before} nodes; there is nothing to remove.`,
          'Pass --remove-node-name only when --nodes is below the current count.'
        );
      }
      return result;
    }

    const body =
      nodes > before
        ? await scaleUpBody(this.dependencies, context, item, {
            added: nodes - before,
            force: options.force,
            removeNames
          })
        : await scaleDownBody(this.dependencies, context, cluster, {
            force: options.force,
            removeNames,
            removed: before - nodes
          });
    if (body === undefined) {
      return { ...result, cancelled: true };
    }

    const updated = await act(context, id, body);
    return await afterWrite(id, async () => {
      const changed = {
        ...result,
        changed: true,
        item: await itemAfterWrite(context, id, updated),
        removed_node_names: removeNames
      };
      if (timeoutMs === undefined) {
        return changed;
      }

      const value = await waitUntilSettled(
        this.dependencies,
        context,
        id,
        timeoutMs,
        (c) => allWorkersReady(c, nodes)
      );
      return { ...changed, item: toClusterItem(value), waited: true };
    });
  }

  async restart(
    clusterId: string,
    options: TirTrainingClusterRestartOptions
  ): Promise<TirTrainingClusterRestartResult> {
    const id = assertClusterId(clusterId);
    const action = RESTART_ACTIONS[options.scope];
    if (action === undefined) {
      throw usageError(
        `Restart scope "${options.scope}" is not one of ${RESTART_SCOPES.join(', ')}.`,
        'Pass --scope cluster, workers or login.'
      );
    }
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await readGated(context, id, RUNNING, 'Restarting');
    const result = {
      action: 'restart' as const,
      cancelled: false,
      changed: true,
      item: null,
      scope: options.scope,
      training_cluster_id: id,
      waited: false
    };

    const effect =
      options.scope === 'login'
        ? 'Restarting disconnects SSH sessions.'
        : 'Restarting stops running jobs.';
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Restart the ${options.scope === 'login' ? 'login service' : options.scope} of training cluster ${cluster.name} (${id})? ${effect}`
    );
    if (!confirmed) {
      return { ...result, cancelled: true, changed: false };
    }

    await act(context, id, { action });
    return result;
  }

  async update(
    clusterId: string,
    options: TirTrainingClusterUpdateOptions
  ): Promise<TirTrainingClusterUpdateResult> {
    const id = assertClusterId(clusterId);
    const change = parseUpdateChange(options);
    const context = await contextFor(this.dependencies, options, id);

    return change.kind === 'image'
      ? await updateImage(
          this.dependencies,
          context,
          id,
          change.imageVersionId,
          options.force
        )
      : await convertToCommitted(
          this.dependencies,
          context,
          id,
          change,
          options.force
        );
  }

  // ---- security groups and reserved IPs ----

  async securityGroupList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterSecurityGroupListResult> {
    const id = assertClusterId(clusterId);
    const context = await contextFor(this.dependencies, options, id);
    await readGated(context, id, RUNNING, 'Listing security groups');
    return {
      action: 'security-group-list',
      items: await this.attachedGroups(context, id),
      training_cluster_id: id
    };
  }

  async securityGroupAttach(
    clusterId: string,
    options: TirTrainingClusterSecurityGroupOptions
  ): Promise<TirTrainingClusterSecurityGroupChangeResult> {
    const id = assertClusterId(clusterId);
    const ids = assertGroupIds(options.securityGroupId);
    const context = await contextFor(this.dependencies, options, id);
    await readGated(context, id, RUNNING, 'Changing security groups');
    const attached = (await this.attachedGroups(context, id)).map((g) => g.id);
    const added = ids.filter((groupId) => !attached.includes(groupId));
    const skipped = ids.filter((groupId) => attached.includes(groupId));
    // The limit is on the ids sent.
    if (added.length > MAX_SECURITY_GROUPS) {
      throw usageError(
        `Attach at most ${MAX_SECURITY_GROUPS} security groups in one call.`,
        'Pass five ids or fewer and run the command again for the rest.'
      );
    }
    const result = {
      action: 'security-group-attach' as const,
      done_ids: [] as number[],
      security_group_ids: ids,
      training_cluster_id: id,
      ...(skipped.length === 0
        ? {}
        : {
            warnings: [
              `Security group${plural(skipped)} ${skipped.join(', ')} ${skipped.length === 1 ? 'is' : 'are'} already attached to training cluster ${id}; nothing to do for ${skipped.length === 1 ? 'it' : 'them'}.`
            ]
          })
    };
    if (added.length === 0) {
      return result;
    }

    // Name every id that may be missing.
    const groups = await this.dependencies
      .createTirSecurityGroupClient(context.credentials)
      .listSecurityGroups();
    const missing = added.find(
      (groupId) => !groups.some((group) => group.id === groupId)
    );
    if (missing !== undefined) {
      throw new CliError(
        `Security group ${missing} is not in this project and location.`,
        {
          code: 'TIR_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: 'Run `e2ectl tir security-group list`.'
        }
      );
    }

    try {
      await act(context, id, {
        action: 'add_security_group',
        security_groups_ids: added
      });
    } catch (error: unknown) {
      // Groups are added one by one and not rolled back: say which landed.
      const after = await this.attachedGroups(context, id).catch(() => []);
      throw withDoneIds(
        error,
        added.filter((groupId) => after.some((group) => group.id === groupId))
      );
    }
    return { ...result, done_ids: added };
  }

  async securityGroupDetach(
    clusterId: string,
    options: TirTrainingClusterSecurityGroupOptions
  ): Promise<TirTrainingClusterSecurityGroupChangeResult> {
    const id = assertClusterId(clusterId);
    const ids = assertGroupIds(options.securityGroupId);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await readGated(
      context,
      id,
      RUNNING,
      'Changing security groups'
    );
    const attached = await this.attachedGroups(context, id);
    const detaching = ids.map((groupId) => {
      const group = attached.find((candidate) => candidate.id === groupId);
      if (group === undefined) {
        throw new CliError(
          `Security group ${groupId} is not attached to training cluster ${id}.`,
          {
            code: 'TIR_NOT_FOUND',
            exitCode: EXIT_CODES.general,
            suggestion: `Run ${tcCommand(`security-group list ${id}`)}.`
          }
        );
      }
      return group;
    });
    if (attached.length - detaching.length < 1) {
      throw usageError(
        `Training cluster ${cluster.name} (${id}) needs at least one security group.`,
        `Attach another first with ${tcCommand(`security-group attach ${id} --security-group-id <id>`)}.`
      );
    }
    const result = {
      action: 'security-group-detach' as const,
      cancelled: false,
      done_ids: [] as number[],
      security_group_ids: ids,
      training_cluster_id: id
    };

    const names = detaching.map((group) => `${group.name} (${group.id})`);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach security group${plural(ids)} ${names.join(', ')} from training cluster ${cluster.name} (${id})? The ports ${ids.length === 1 ? 'it opens' : 'they open'} close unless another group opens them.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    // One group per call: stop at the first failure and say which are done.
    const done: number[] = [];
    for (const groupId of ids) {
      try {
        await act(context, id, {
          action: 'remove_security_group',
          security_group_id: groupId
        });
      } catch (error: unknown) {
        throw withDoneIds(error, done);
      }
      done.push(groupId);
    }
    return { ...result, done_ids: done };
  }

  async reservedIpAttach(
    clusterId: string,
    options: TirTrainingClusterReservedIpOptions
  ): Promise<TirTrainingClusterReservedIpChangeResult> {
    const id = assertClusterId(clusterId);
    const ipId = assertReservedIpId(options.reservedIpId);
    const context = await contextFor(this.dependencies, options, id);
    await readGated(context, id, RUNNING, 'Changing reserved IPs');
    await assertUsableReservedIp(
      this.dependencies.createTirReservedIpClient(context.credentials),
      ipId
    );
    await act(context, id, { action: 'attach_ip', reserved_ip_id: ipId });
    return {
      action: 'reserved-ip-attach',
      done_ids: [ipId],
      reserved_ip_ids: [ipId],
      training_cluster_id: id
    };
  }

  async reservedIpDetach(
    clusterId: string,
    options: TirTrainingClusterReservedIpOptions
  ): Promise<TirTrainingClusterReservedIpChangeResult> {
    const id = assertClusterId(clusterId);
    const ipId = assertReservedIpId(options.reservedIpId);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await readGated(
      context,
      id,
      RUNNING,
      'Changing reserved IPs'
    );
    const ip = (cluster.reserve_ip ?? []).find((row) => row.id === ipId);
    if (ip === undefined) {
      throw new CliError(
        `Reserved IP ${ipId} is not attached to training cluster ${id}.`,
        {
          code: 'TIR_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: 'Run `e2ectl tir reserved-ip list` (Attached To).'
        }
      );
    }
    const result = {
      action: 'reserved-ip-detach' as const,
      cancelled: false,
      done_ids: [] as number[],
      reserved_ip_ids: [ipId],
      training_cluster_id: id
    };

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach reserved IP ${ip.ip_address ?? ''} (${ipId}) from training cluster ${cluster.name} (${id})? SSH to that address stops working. The IP stays reserved and billed.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await act(context, id, {
      action: 'detach_ip',
      ip_type: 'reserved',
      reserved_ip_id: ipId
    });
    return { ...result, done_ids: [ipId] };
  }

  // ---- reconfigure ----

  async reconfigure(
    clusterId: string,
    options: TirTrainingClusterForceOptions
  ): Promise<TirTrainingClusterReconfigureResult> {
    const id = assertClusterId(clusterId);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await readGated(
      context,
      id,
      RECONFIGURE_STATUSES,
      'Reconfiguring'
    );
    const result = {
      action: 'reconfigure' as const,
      cancelled: false,
      changed: true,
      item: null,
      training_cluster_id: id,
      waited: false
    };

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Reconfigure training cluster ${cluster.name} (${id})? TIR applies the cluster's saved settings to it again.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true, changed: false };
    }

    await act(context, id, { action: 'reconfigure_cluster' });
    return result;
  }

  // ---- internals ----

  private async attachedGroups(
    context: Context,
    id: number
  ): Promise<{ id: number; name: string }[]> {
    const groups = await call(context, (c) => c.listSecurityGroups(id));
    return groups.map((group) => ({ id: group.id, name: group.name }));
  }
}

// ---- input checks (all before any call) ----

function assertGroupIds(values: string[]): number[] {
  const ids = normalizePositiveIds(
    values,
    'Security group ID',
    '--security-group-id'
  );
  if (ids.length === 0) {
    throw usageError(
      'Pass at least one --security-group-id.',
      'Run `e2ectl tir security-group list`.'
    );
  }
  return ids;
}

function assertReservedIpId(value: string): number {
  return normalizePositiveId(value, 'Reserved IP ID', '--reserved-ip-id');
}

function plural(values: unknown[]): string {
  return values.length === 1 ? '' : 's';
}

// ---- small builders ----

function deleteResult(
  id: number,
  cancelled: boolean
): TirTrainingClusterDeleteResult {
  return {
    action: 'delete',
    cancelled,
    training_cluster_id: id,
    waited: false
  };
}
