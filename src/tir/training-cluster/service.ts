import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizePositiveIds,
  normalizeRequiredString
} from '../../core/normalize.js';
import { readTextInput } from '../../core/text-input.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatAddedCost,
  formatUpfrontChargeQuestion,
  requirePlanPrice,
  tirWaitTimeoutError,
  toTirStatus,
  withAfterTerm,
  withDoneIds
} from '../api.js';
import { getTirDatasetName, type TirDatasetClient } from '../dataset/index.js';
import {
  assertUniqueMountPaths,
  parseMountFlag,
  type TirMount
} from '../mount.js';
import {
  assertPfsLocation,
  getTirPfsName,
  type TirPfsClient
} from '../pfs/index.js';
import type { TirPlanApiItem } from '../plan/index.js';
import type { TirPrivateClusterClient } from '../private-cluster/index.js';
import {
  assertUsableReservedIp,
  type TirReservedIpClient
} from '../reserved-ip/index.js';
import type { TirVpcClient } from '../vpc/index.js';
import {
  findSshGroup,
  type TirSecurityGroupClient
} from '../security-group/index.js';
import {
  getTirSfsName,
  TIR_STORAGE_NAME_PATTERN,
  type TirSfsClient
} from '../sfs/index.js';
import type { TirSshKeyClient } from '../ssh-key/index.js';
import * as attach from './attach.js';
import { assertClusterId, assertOwnKeys } from './checks.js';
import type { TirTrainingClusterClient } from './client.js';
import * as observe from './observe.js';
import {
  addCreateChecks,
  parseCreateChecks
} from './health-check-selection.js';
import {
  notRunningError,
  slurmWriteError,
  rewriteTrainingError,
  tcCommand,
  usageError,
  type TrainingErrorContext
} from './errors.js';
import {
  isGpuPlan,
  POLICY_TO_API,
  statusLabel,
  toClusterDetailItem,
  toClusterItem,
  toImageItems,
  toJobItems,
  toNodeItems,
  toPlanItems,
  toStorageItem
} from './normalizers.js';
import {
  onPrivateCluster,
  parsePrivateClusterChoice,
  preparePrivateCluster,
  type PrivateClusterChoice,
  privateClusterName,
  releaseEffect
} from './private.js';
import {
  adoptLivePartitions,
  assertCreatable,
  assertNodes,
  assertPartitionName,
  assertState,
  findPartition,
  isPlatformPartition,
  normalizeSlurmConfig,
  parseNodeList,
  parseSlurmConfigFile,
  partitionItems,
  sameSlurmConfig,
  toLogLines,
  withResolvedDefault
} from './slurm.js';
import type {
  TirPostCommitBehavior,
  TirTrainingClusterAlertChangeResult,
  TirTrainingClusterAlertListResult,
  TirTrainingClusterAlertOptions,
  TirTrainingClusterApiItem,
  TirTrainingClusterApiStorage,
  TirTrainingClusterBillingOptions,
  TirTrainingClusterContextOptions,
  TirTrainingClusterCreateBody,
  TirTrainingClusterCreateOptions,
  TirTrainingClusterCreateResult,
  TirTrainingClusterDeleteResult,
  TirTrainingClusterForceOptions,
  TirTrainingClusterGetResult,
  TirTrainingClusterImageListResult,
  TirTrainingClusterItem,
  TirTrainingClusterJobListResult,
  TirTrainingClusterListResult,
  TirTrainingClusterLogListResult,
  TirTrainingClusterLogOptions,
  TirTrainingClusterMetricGetOptions,
  TirTrainingClusterMetricGetResult,
  TirTrainingClusterMetricListResult,
  TirTrainingClusterMetricOptions,
  TirTrainingClusterMountBody,
  TirTrainingClusterNodeListResult,
  TirTrainingClusterNodeRebootOptions,
  TirTrainingClusterNodeRebootResult,
  TirTrainingClusterPartitionChangeResult,
  TirTrainingClusterPartitionRemoveResult,
  TirTrainingClusterPartitionListResult,
  TirTrainingClusterPartitionOptions,
  TirTrainingClusterPlacement,
  TirTrainingClusterPlanListResult,
  TirTrainingClusterReconfigureResult,
  TirTrainingClusterReservedIpChangeResult,
  TirTrainingClusterReservedIpOptions,
  TirTrainingClusterScaleOptions,
  TirTrainingClusterScaleResult,
  TirTrainingClusterRestartOptions,
  TirTrainingClusterRestartResult,
  TirTrainingClusterSecurityGroupChangeResult,
  TirTrainingClusterSecurityGroupListResult,
  TirTrainingClusterSecurityGroupOptions,
  TirTrainingClusterSlurmConfig,
  TirTrainingClusterSlurmConfigGetResult,
  TirTrainingClusterSlurmConfigOptions,
  TirTrainingClusterSlurmConfigUpdateResult,
  TirTrainingClusterSlurmPartition,
  TirTrainingClusterSshKeyOptions,
  TirTrainingClusterSshKeyResult,
  TirTrainingClusterStorageChangeResult,
  TirTrainingClusterStorageListResult,
  TirTrainingClusterStorageOptions,
  TirTrainingClusterStorageType,
  TirTrainingClusterTerminateResult,
  TirTrainingClusterUpdateOptions,
  TirTrainingClusterUpdateResult,
  TirTrainingClusterVpcChangeResult,
  TirTrainingClusterVpcGetResult,
  TirTrainingClusterVpcIpChangeResult,
  TirTrainingClusterVpcIpListResult,
  TirTrainingClusterVpcIpOptions,
  TirTrainingClusterVpcOptions,
  TirTrainingClusterWaitOptions
} from './types.js';

const NAME_MAX_LENGTH = 50;
const POLL_INTERVAL_MS = 15_000;
export const TRAINING_CLUSTER_DEFAULT_WAIT_TIMEOUT = '30m';

// The console offers each change only in these statuses.
const RUNNING = ['running'];
const NODE_STATUSES = [
  'initializing_worker_nodes',
  'health_check_running',
  'running'
];
// Jobs, monitoring and logs.
const JOB_STATUSES = ['health_check_running', 'running'];
// The console offers Reconfigure Cluster from Creating until Running.
const RECONFIGURE_STATUSES = ['creating', ...NODE_STATUSES];
// Security groups taken in one call, as the API and console allow.
const MAX_SECURITY_GROUPS = 5;
// On this version, a Slurm configuration change restarts the controller.
const CHART_RECREATES_CONTROLLER = '1.0.2';

export const RESTART_SCOPES = ['cluster', 'workers', 'login'] as const;
const RESTART_ACTIONS: Record<string, string> = {
  cluster: 'restart_cluster',
  login: 'restart_loginset',
  workers: 'restart_workers'
};

export const POST_COMMIT_BEHAVIORS: TirPostCommitBehavior[] = [
  'auto-renew',
  'hourly',
  'delete'
];

interface StorageKind {
  add: string;
  flag: string;
  label: string;
  listKey: string;
  remove: string;
}

const STORAGE: Record<TirTrainingClusterStorageType, StorageKind> = {
  dataset: {
    add: 'add_dataset',
    flag: '--dataset-id',
    label: 'Dataset',
    listKey: 'dataset_mount_list',
    remove: 'remove_dataset'
  },
  pfs: {
    add: 'add_pfs',
    flag: '--pfs-id',
    label: 'PFS',
    listKey: 'pfs_mount_list',
    remove: 'remove_pfs'
  },
  sfs: {
    add: 'add_sfs',
    flag: '--sfs-id',
    label: 'SFS',
    listKey: 'sfs_mount_list',
    remove: 'remove_sfs'
  }
};
const STORAGE_TYPES: TirTrainingClusterStorageType[] = [
  'sfs',
  'pfs',
  'dataset'
];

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

interface Context {
  client: TirTrainingClusterClient;
  credentials: ResolvedTirCredentials;
  errors: TrainingErrorContext;
}

type Mounts = Record<TirTrainingClusterStorageType, TirMount[]>;

type BillingChoice =
  | { planId: number; type: 'hourly' }
  | {
      behavior: TirPostCommitBehavior | undefined;
      committedPlanId: number;
      planId: number | undefined;
      type: 'committed';
    };

interface CreateInput {
  billing: BillingChoice | PrivateClusterChoice;
  imageVersionId: number;
  mounts: Mounts;
  name: string;
  nodes: number;
  securityGroupId: number | undefined;
  sshKeyIds: number[];
}

interface CommittedTerms {
  behavior: TirPostCommitBehavior;
  next: number | null;
  policy: string;
}

export class TirTrainingClusterService {
  constructor(
    private readonly dependencies: TirTrainingClusterServiceDependencies
  ) {}

  // ---- discovery ----

  async planList(
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterPlanListResult> {
    const context = await this.context(options);
    let plans: TirPlanApiItem[];
    try {
      plans = await context.client.listPlans();
    } catch (error: unknown) {
      // A set that turns out empty after the inventory check answers 412.
      if (!(error instanceof AppError && error.httpStatus === 412)) {
        throw this.rewrite(error, context);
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
    const context = await this.context(options);
    return {
      action: 'image-list',
      items: toImageItems(await context.client.listImages())
    };
  }

  // ---- cluster ----

  async list(
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterListResult> {
    const context = await this.context(options);
    try {
      return {
        action: 'list',
        items: (await context.client.listClusters()).map(toClusterItem)
      };
    } catch (error: unknown) {
      throw this.rewrite(error, context);
    }
  }

  async get(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterGetResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options, id);
    return {
      action: 'get',
      item: toClusterDetailItem(await this.read(context, id))
    };
  }

  async create(
    options: TirTrainingClusterCreateOptions
  ): Promise<TirTrainingClusterCreateResult> {
    const input = parseCreateInput(options);
    const healthChecks = parseCreateChecks(options);
    const timeoutMs = readWaitTimeout(options);
    const credentials = await this.credentials(options);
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
    const context = this.contextFrom(credentials);
    context.errors.name = input.name;

    const prepared = await this.prepareCreate(context, input, lifecycleScript);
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
      const confirmed = await this.confirmCharge(
        options.force,
        prepared.chargeQuestion
      );
      if (!confirmed) {
        return { ...base, cancelled: true, items: [], waited: false };
      }
    }

    const created = await this.postCluster(context, prepared.body);
    if (timeoutMs === undefined) {
      return {
        ...base,
        cancelled: false,
        items: [toClusterItem(created)],
        waited: false
      };
    }

    const ready = await afterWrite(created.id, () =>
      this.waitUntilRunning(context, created.id, timeoutMs)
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
    const context = await this.context(options, id);
    const cluster = await this.read(context, id);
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
      throw this.rewrite(error, context);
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
    const context = await this.context(options, id);
    const cluster = await this.read(context, id);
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

    await this.act(context, id, { action: 'terminate_cluster' });
    return await afterWrite(id, async () => {
      if (timeoutMs === undefined) {
        return {
          ...result,
          changed: true,
          item: toClusterItem(await this.read(context, id))
        };
      }

      const { result: waited } = await this.waitFor(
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
    const context = await this.context(options, id);
    const cluster = await this.read(context, id);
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
        ? await this.scaleUpBody(context, item, {
            added: nodes - before,
            force: options.force,
            removeNames
          })
        : await this.scaleDownBody(context, cluster, {
            force: options.force,
            removeNames,
            removed: before - nodes
          });
    if (body === undefined) {
      return { ...result, cancelled: true };
    }

    const updated = await this.act(context, id, body);
    return await afterWrite(id, async () => {
      const changed = {
        ...result,
        changed: true,
        item: await this.itemAfterWrite(context, id, updated),
        removed_node_names: removeNames
      };
      if (timeoutMs === undefined) {
        return changed;
      }

      const value = await this.waitUntilSettled(context, id, timeoutMs, (c) =>
        allWorkersReady(c, nodes)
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
    const context = await this.context(options, id);
    const cluster = await this.readGated(context, id, RUNNING, 'Restarting');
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

    await this.act(context, id, { action });
    return result;
  }

  async update(
    clusterId: string,
    options: TirTrainingClusterUpdateOptions
  ): Promise<TirTrainingClusterUpdateResult> {
    const id = assertClusterId(clusterId);
    const change = parseUpdateChange(options);
    const context = await this.context(options, id);

    return change.kind === 'image'
      ? await this.updateImage(
          context,
          id,
          change.imageVersionId,
          options.force
        )
      : await this.convertToCommitted(context, id, change, options.force);
  }

  // ---- ssh keys ----

  async sshKeyAttach(
    clusterId: string,
    options: TirTrainingClusterSshKeyOptions
  ): Promise<TirTrainingClusterSshKeyResult> {
    const id = assertClusterId(clusterId);
    const ids = assertSshKeyIds(options.sshKeyId);
    const context = await this.context(options, id);
    const cluster = await this.readGated(
      context,
      id,
      RUNNING,
      'Changing SSH keys'
    );
    const current = (cluster.ssh_keys ?? []).map((key) => key.pk);
    const added = ids.filter((keyId) => !current.includes(keyId));
    const skipped = ids.filter((keyId) => current.includes(keyId));
    const result = sshKeyResult(
      'ssh-key-attach',
      id,
      ids,
      cluster,
      skipped,
      'already on'
    );

    if (added.length === 0) {
      return result;
    }

    // Only the caller's own keys are sent. Keys other members attached stay.
    await assertOwnKeys(
      this.dependencies.createTirSshKeyClient(context.credentials),
      added
    );
    const updated = await this.act(context, id, {
      action: 'update_ssh_keys',
      ssh_key_ids: [...current, ...added]
    });
    return { ...result, done_ids: added, keys: keysOf(updated, cluster) };
  }

  async sshKeyDetach(
    clusterId: string,
    options: TirTrainingClusterSshKeyOptions
  ): Promise<TirTrainingClusterSshKeyResult> {
    const id = assertClusterId(clusterId);
    const ids = assertSshKeyIds(options.sshKeyId);
    const context = await this.context(options, id);
    const cluster = await this.readGated(
      context,
      id,
      RUNNING,
      'Changing SSH keys'
    );
    const keys = cluster.ssh_keys ?? [];
    const removed = keys.filter((key) => ids.includes(key.pk));
    const skipped = ids.filter(
      (keyId) => !keys.some((key) => key.pk === keyId)
    );
    const result = {
      ...sshKeyResult('ssh-key-detach', id, ids, cluster, skipped, 'not on'),
      cancelled: false
    };

    if (removed.length === 0) {
      return result;
    }
    if (removed.length === keys.length) {
      throw usageError(
        `Training cluster ${cluster.name} (${id}) needs at least one SSH key.`,
        `Attach another key first with ${tcCommand(`ssh-key attach ${id} --ssh-key-id <id>`)}.`
      );
    }

    const labels = removed.map((key) => `${key.label ?? ''} (${key.pk})`);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach SSH keys ${labels.join(', ')}? They lose SSH access to ${cluster.name}.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    const removedIds = removed.map((key) => key.pk);
    const updated = await this.act(context, id, {
      action: 'update_ssh_keys',
      ssh_key_ids: keys
        .map((key) => key.pk)
        .filter((keyId) => !removedIds.includes(keyId))
    });
    return { ...result, done_ids: removedIds, keys: keysOf(updated, cluster) };
  }

  // ---- nodes and jobs ----

  async nodeList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterNodeListResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options, id);
    await this.readGated(context, id, NODE_STATUSES, 'The node list');
    return {
      action: 'node-list',
      items: toNodeItems(await this.call(context, (c) => c.getMonitoring(id))),
      training_cluster_id: id
    };
  }

  // Offered, as in the console, only for a node that reports GPU (XID)
  // errors and is not rebooting already.
  async nodeReboot(
    clusterId: string,
    options: TirTrainingClusterNodeRebootOptions
  ): Promise<TirTrainingClusterNodeRebootResult> {
    const id = assertClusterId(clusterId);
    const nodeName = normalizeRequiredString(
      options.nodeName,
      'Node name',
      '--node-name'
    );
    const context = await this.context(options, id);
    const cluster = await this.readGated(
      context,
      id,
      NODE_STATUSES,
      'Rebooting a node'
    );
    const nodes = toNodeItems(
      await this.call(context, (c) => c.getMonitoring(id))
    );
    const node = nodes.find((candidate) => candidate.name === nodeName);
    assertRebootable(id, nodeName, node);

    const errors = node!.xid_errors
      .map(
        (xid) =>
          `${xid.gpu} XID ${xid.code}${xid.message === '' ? '' : ` (${xid.message})`}`
      )
      .join(', ');
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Reboot ${nodeName} of training cluster ${cluster.name} (${id})? Rebooting stops the jobs on this node. GPU errors: ${errors}.`
    );
    const result = {
      action: 'node-reboot' as const,
      cancelled: !confirmed,
      node_name: nodeName,
      training_cluster_id: id
    };
    if (confirmed) {
      await this.call(context, (c) => c.rebootNode(id, nodeName));
    }
    return result;
  }

  async jobList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterJobListResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options, id);
    await this.readGated(context, id, JOB_STATUSES, 'The job list');
    const jobs = await this.call(context, (c) => c.listJobs(id));
    return {
      action: 'job-list',
      counts: { ...(jobs.job_status_count ?? {}) },
      items: toJobItems(jobs),
      training_cluster_id: id
    };
  }

  // ---- storage ----

  async storageList(
    type: TirTrainingClusterStorageType,
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterStorageListResult> {
    const id = assertClusterId(clusterId);
    const context = await this.storageContext(type, options, id);
    await this.readGated(context, id, RUNNING, 'Storage');
    const rows = await this.call(context, (c) => c.listStorage(id, type, true));
    return {
      action: `${type}-list`,
      items: rows.map((row) => toStorageItem(row, type)),
      training_cluster_id: id
    };
  }

  async storageAttach(
    type: TirTrainingClusterStorageType,
    clusterId: string,
    options: TirTrainingClusterStorageOptions
  ): Promise<TirTrainingClusterStorageChangeResult> {
    const id = assertClusterId(clusterId);
    const mounts = parseMounts(type, storageValues(type, options));
    if (mounts.length === 0) {
      throw usageError(
        `Pass ${STORAGE[type].flag} <id>:<path>.`,
        `For example ${STORAGE[type].flag} 77:/mnt/data.`
      );
    }
    const context = await this.storageContext(type, options, id);
    await this.readGated(context, id, RUNNING, 'Storage');
    const [rows, mounted] = await Promise.all([
      this.call(context, (c) => c.listStorage(id, type, false)),
      this.mountedStorage(context, id)
    ]);
    const body = mounts.map((mount) =>
      mountBody(type, mount, rows, mounted, id)
    );

    await this.act(context, id, {
      action: STORAGE[type].add,
      [STORAGE[type].listKey]: body
    });
    const ids = mounts.map((mount) => mount.id);
    return {
      action: `${type}-attach`,
      done_ids: ids,
      ids,
      training_cluster_id: id,
      type
    };
  }

  async storageDetach(
    type: TirTrainingClusterStorageType,
    clusterId: string,
    options: TirTrainingClusterStorageOptions
  ): Promise<TirTrainingClusterStorageChangeResult> {
    const id = assertClusterId(clusterId);
    const { flag, label } = STORAGE[type];
    const ids = normalizePositiveIds(
      storageValues(type, options),
      `${label} ID`,
      flag
    );
    if (ids.length === 0) {
      throw usageError(`Pass ${flag} <id>.`, `For example ${flag} 77.`);
    }
    const context = await this.storageContext(type, options, id);
    const cluster = await this.readGated(context, id, RUNNING, 'Storage');
    const mounted = await this.mountedStorage(context, id);
    const detaching = assertDetachable(type, ids, mounted, id);
    const result = {
      action: `${type}-detach` as const,
      cancelled: false,
      done_ids: [] as number[],
      ids,
      training_cluster_id: id,
      type
    };

    const paths = detaching.map((row) => row.mount_path ?? row.name);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach ${label} ${ids.join(', ')} from training cluster ${cluster.name} (${id})? Jobs using ${paths.join(', ')} lose access.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    return { ...result, done_ids: await this.detach(context, type, id, ids) };
  }

  // ---- Slurm configuration and partitions ----

  async slurmConfigGet(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterSlurmConfigGetResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options, id);
    const cluster = await this.read(context, id);
    return {
      action: 'slurm-config-get',
      item: normalizeSlurmConfig(cluster.slurm_config),
      training_cluster_id: id
    };
  }

  // Fields the file leaves out keep their saved value, so a partial file
  // never clears the rest.
  async slurmConfigUpdate(
    clusterId: string,
    options: TirTrainingClusterSlurmConfigOptions
  ): Promise<TirTrainingClusterSlurmConfigUpdateResult> {
    const id = assertClusterId(clusterId);
    const changes = await readSlurmConfig(options.slurmConfigFile);
    const context = await this.context(options, id);
    const cluster = await this.readGated(
      context,
      id,
      RUNNING,
      'Changing the Slurm configuration'
    );
    const current = normalizeSlurmConfig(cluster.slurm_config);
    const next = normalizeSlurmConfig({ ...current, ...changes });
    const result = {
      action: 'slurm-config-update' as const,
      cancelled: false,
      changed: false,
      item: current,
      training_cluster_id: id
    };
    if (sameSlurmConfig(current, next)) {
      return result;
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Apply this Slurm configuration to training cluster ${cluster.name} (${id})? ${reloadEffect(cluster)}`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    return {
      ...result,
      changed: true,
      item: await this.writeSlurmConfig(context, id, next)
    };
  }

  async partitionList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterPartitionListResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options, id);
    const { config, live, nodes } = await this.partitionState(context, id);
    return {
      action: 'partition-list',
      items: partitionItems(live, config, nodes),
      training_cluster_id: id
    };
  }

  async partitionAdd(
    clusterId: string,
    options: TirTrainingClusterPartitionOptions
  ): Promise<TirTrainingClusterPartitionChangeResult> {
    const id = assertClusterId(clusterId);
    const name = normalizeRequiredString(
      options.name,
      'Partition name',
      '--name'
    );
    const partition = {
      ...applyPartitionFlags({ name, nodes: [] }, options),
      name
    };
    const context = await this.context(options, id);
    const { cluster, config, nodes } = await this.partitionState(context, id);
    assertPartitionName(config, name);
    assertNodes(partition.nodes, nodes);

    const next = {
      ...config,
      default_partition:
        options.default === true ? name : config.default_partition,
      partitions: [...config.partitions, partition]
    };
    // The partition as sent: the reply may not carry the configuration.
    await this.writeSlurmConfig(context, id, next);
    return {
      action: 'partition-add',
      changed: true,
      item: savedPartition(withResolvedDefault(next), name),
      training_cluster_id: id,
      ...controllerWarning(cluster)
    };
  }

  async partitionUpdate(
    clusterId: string,
    options: TirTrainingClusterPartitionOptions
  ): Promise<TirTrainingClusterPartitionChangeResult> {
    const id = assertClusterId(clusterId);
    const name = normalizeRequiredString(
      options.name,
      'Partition name',
      '--name'
    );
    const flags = [
      options.nodeName,
      options.state,
      options.maxTime,
      options.defaultTime,
      options.default,
      options.enable,
      options.disable,
      options.extraConfig
    ];
    if (flags.every((flag) => flag === undefined)) {
      throw usageError(
        'Pass at least one change.',
        'Use --node-name, --state, --max-time, --default-time, --extra-config, --default, --no-default, --enable or --disable.'
      );
    }
    const context = await this.context(options, id);
    const { cluster, config, nodes } = await this.partitionState(context, id);
    const index = assertSavedPartition(config, name, id);
    const before = config.partitions[index]!;
    const after = applyPartitionFlags(before, options);
    if (options.nodeName !== undefined) {
      assertNodes(after.nodes, nodes);
    }

    const isDefault =
      config.default_partition.toLowerCase() === before.name.toLowerCase();
    const next = {
      ...config,
      default_partition:
        options.default === true
          ? before.name
          : options.default === false && isDefault
            ? ''
            : config.default_partition,
      partitions: config.partitions.map((partition, at) =>
        at === index ? after : partition
      )
    };
    const result = {
      action: 'partition-update' as const,
      changed: false,
      item: savedPartition(withResolvedDefault(config), before.name),
      training_cluster_id: id
    };
    if (
      sameSlurmConfig(withResolvedDefault(config), withResolvedDefault(next))
    ) {
      return result;
    }

    await this.writeSlurmConfig(context, id, next);
    return {
      ...result,
      changed: true,
      item: savedPartition(withResolvedDefault(next), before.name),
      ...controllerWarning(cluster)
    };
  }

  async partitionRemove(
    clusterId: string,
    options: TirTrainingClusterPartitionOptions
  ): Promise<TirTrainingClusterPartitionRemoveResult> {
    const id = assertClusterId(clusterId);
    const name = normalizeRequiredString(
      options.name,
      'Partition name',
      '--name'
    );
    const context = await this.context(options, id);
    const { cluster, config } = await this.partitionState(context, id);
    const index = assertSavedPartition(config, name, id);
    const saved = config.partitions[index]!;
    const result = {
      action: 'partition-remove' as const,
      cancelled: false,
      name: saved.name,
      training_cluster_id: id,
      waited: false as const
    };

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Remove partition ${saved.name} of training cluster ${cluster.name} (${id})? Running jobs keep running; queued jobs that name it will not be scheduled.${controllerRestarts(cluster)}`,
      'partition name',
      saved.name
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    await this.writeSlurmConfig(context, id, {
      ...config,
      partitions: config.partitions.filter((_, at) => at !== index)
    });
    return result;
  }

  // ---- logs ----

  async logList(
    clusterId: string,
    options: TirTrainingClusterLogOptions
  ): Promise<TirTrainingClusterLogListResult> {
    const id = assertClusterId(clusterId);
    const wanted =
      options.replicaName === undefined
        ? undefined
        : normalizeRequiredString(
            options.replicaName,
            'Replica name',
            '--replica-name'
          );
    const filter = observe.readLogFilter(options);
    const context = await this.context(options, id);
    await this.readGated(context, id, JOB_STATUSES, 'The log');
    const pods = await this.call(context, (c) => c.listPods(id));
    const aliases = pods.map((pod) => pod.alias);
    const result = {
      action: 'log-list' as const,
      lines: [] as string[],
      replica: null,
      replicas: aliases,
      training_cluster_id: id
    };

    // As in the console, the first replica unless one is named.
    const pod =
      wanted === undefined
        ? pods[0]
        : pods.find((candidate) => candidate.alias === wanted);
    if (pod === undefined) {
      if (wanted === undefined) {
        return result;
      }
      throw usageError(
        `Training cluster ${id} has no replica ${wanted}.`,
        aliases.length === 0
          ? 'It reports no replicas yet; try again shortly.'
          : `Pass --replica-name ${aliases.join(', ')}.`
      );
    }

    const data = await this.call(context, (c) =>
      c.getPodLogs(id, pod.name, filter)
    );
    return { ...result, lines: toLogLines(data), replica: pod.alias };
  }

  // ---- monitoring ----

  async metricList(
    clusterId: string,
    options: TirTrainingClusterMetricOptions
  ): Promise<TirTrainingClusterMetricListResult> {
    return await observe.metricList(this.observed(clusterId, options), options);
  }

  async metricGet(
    clusterId: string,
    options: TirTrainingClusterMetricGetOptions
  ): Promise<TirTrainingClusterMetricGetResult> {
    return await observe.metricGet(this.observed(clusterId, options), options);
  }

  private observed(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): observe.Load {
    return async () => {
      const id = assertClusterId(clusterId);
      const context = await this.context(options, id);
      await this.readGated(context, id, JOB_STATUSES, 'Monitoring');
      return { call: (run) => this.call(context, run), id };
    };
  }

  // ---- security groups and reserved IPs ----

  async securityGroupList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterSecurityGroupListResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options, id);
    await this.readGated(context, id, RUNNING, 'Listing security groups');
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
    const context = await this.context(options, id);
    await this.readGated(context, id, RUNNING, 'Changing security groups');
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
      await this.act(context, id, {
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
    const context = await this.context(options, id);
    const cluster = await this.readGated(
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
        await this.act(context, id, {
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
    const context = await this.context(options, id);
    await this.readGated(context, id, RUNNING, 'Changing reserved IPs');
    await assertUsableReservedIp(
      this.dependencies.createTirReservedIpClient(context.credentials),
      ipId
    );
    await this.act(context, id, { action: 'attach_ip', reserved_ip_id: ipId });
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
    const context = await this.context(options, id);
    const cluster = await this.readGated(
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

    await this.act(context, id, {
      action: 'detach_ip',
      ip_type: 'reserved',
      reserved_ip_id: ipId
    });
    return { ...result, done_ids: [ipId] };
  }

  // ---- VPC IPs and alert rules ----

  async vpcIpList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterVpcIpListResult> {
    return await attach.vpcIpList(this.attachContext(clusterId, options));
  }

  async vpcGet(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterVpcGetResult> {
    return await attach.vpcGet(this.attachContext(clusterId, options));
  }

  async vpcAttach(
    clusterId: string,
    options: TirTrainingClusterVpcOptions
  ): Promise<TirTrainingClusterVpcChangeResult> {
    return await attach.vpcAttach(
      this.attachContext(clusterId, options),
      options
    );
  }

  async vpcDetach(
    clusterId: string,
    options: TirTrainingClusterVpcOptions
  ): Promise<TirTrainingClusterVpcChangeResult> {
    return await attach.vpcDetach(
      this.attachContext(clusterId, options),
      options
    );
  }

  async vpcIpDetach(
    clusterId: string,
    options: TirTrainingClusterVpcIpOptions
  ): Promise<TirTrainingClusterVpcIpChangeResult> {
    return await attach.vpcIpDetach(
      this.attachContext(clusterId, options),
      options
    );
  }

  async alertList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterAlertListResult> {
    return await attach.alertList(this.attachContext(clusterId, options));
  }

  async alertAttach(
    clusterId: string,
    options: TirTrainingClusterAlertOptions
  ): Promise<TirTrainingClusterAlertChangeResult> {
    return await attach.alertAttach(
      this.attachContext(clusterId, options),
      options
    );
  }

  async alertDetach(
    clusterId: string,
    options: TirTrainingClusterAlertOptions
  ): Promise<TirTrainingClusterAlertChangeResult> {
    return await attach.alertDetach(
      this.attachContext(clusterId, options),
      options
    );
  }

  // ---- reconfigure ----

  async reconfigure(
    clusterId: string,
    options: TirTrainingClusterForceOptions
  ): Promise<TirTrainingClusterReconfigureResult> {
    const id = assertClusterId(clusterId);
    const context = await this.context(options, id);
    const cluster = await this.readGated(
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

    await this.act(context, id, { action: 'reconfigure_cluster' });
    return result;
  }

  // ---- internals ----

  private async detach(
    context: Context,
    type: TirTrainingClusterStorageType,
    id: number,
    ids: number[]
  ): Promise<number[]> {
    // Datasets go in one call, so it is all or nothing.
    if (type === 'dataset') {
      try {
        await this.act(context, id, {
          action: 'remove_dataset',
          dataset_ids: ids
        });
      } catch (error: unknown) {
        throw withDoneIds(error, []);
      }
      return ids;
    }

    // SFS and PFS take one id per call: stop at the first failure and say
    // which ones are already detached.
    const done: number[] = [];
    for (const storageId of ids) {
      try {
        await this.act(context, id, {
          action: STORAGE[type].remove,
          [`${type}_id`]: storageId
        });
      } catch (error: unknown) {
        throw withDoneIds(error, done);
      }
      done.push(storageId);
    }
    return done;
  }

  // The saved configuration with the partitions Slurm shows, and the node
  // names a partition may select. Partitions exist only while Running.
  private async partitionState(context: Context, id: number) {
    const cluster = await this.readGated(
      context,
      id,
      RUNNING,
      'Partition management'
    );
    const live = await this.call(context, (c) => c.listSlurmPartitions(id));
    const nodes = cluster.slurm_config_nodes ?? [];
    return {
      cluster,
      config: adoptLivePartitions(
        normalizeSlurmConfig(cluster.slurm_config),
        live,
        nodes
      ),
      live,
      nodes
    };
  }

  // The API applies the whole configuration at once and restores the old
  // one if that fails.
  private async writeSlurmConfig(
    context: Context,
    id: number,
    config: TirTrainingClusterSlurmConfig
  ): Promise<TirTrainingClusterSlurmConfig> {
    const sent = withResolvedDefault(config);
    let data: unknown;
    try {
      data = await this.act(context, id, {
        action: 'update_slurm_config',
        slurm_config: sent
      });
    } catch (error: unknown) {
      throw slurmWriteError(error, id);
    }
    return isCluster(data) && data.slurm_config !== undefined
      ? normalizeSlurmConfig(data.slurm_config)
      : sent;
  }

  private attachContext(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): (action?: string) => Promise<attach.AttachContext> {
    const id = assertClusterId(clusterId);
    return async (action) => {
      const context = await this.context(options, id);
      return {
        call: (run) => this.call(context, run),
        cluster:
          action === undefined
            ? await this.read(context, id)
            : await this.readGated(context, id, RUNNING, action),
        confirm: (force, question) =>
          confirmUnlessForced(this.dependencies, force, question),
        id,
        vpcs: this.dependencies.createTirVpcClient(context.credentials)
      };
    };
  }

  private async attachedGroups(
    context: Context,
    id: number
  ): Promise<{ id: number; name: string }[]> {
    const groups = await this.call(context, (c) => c.listSecurityGroups(id));
    return groups.map((group) => ({ id: group.id, name: group.name }));
  }

  private async mountedStorage(
    context: Context,
    id: number
  ): Promise<
    Record<TirTrainingClusterStorageType, TirTrainingClusterApiStorage[]>
  > {
    const [sfs, pfs, dataset] = await Promise.all(
      STORAGE_TYPES.map((type) =>
        this.call(context, (c) => c.listStorage(id, type, true))
      )
    );
    return { dataset: dataset!, pfs: pfs!, sfs: sfs! };
  }

  private async storageContext(
    type: TirTrainingClusterStorageType,
    options: TirTrainingClusterContextOptions,
    id: number
  ): Promise<Context> {
    const credentials = await this.credentials(options);
    // The console offers PFS in Delhi only; checked before any call.
    if (type === 'pfs') {
      assertPfsLocation(credentials.location);
    }
    const context = this.contextFrom(credentials);
    context.errors.id = id;
    return context;
  }

  private async prepareCreate(
    context: Context,
    input: CreateInput,
    lifecycleScript: string
  ): Promise<{
    body: TirTrainingClusterCreateBody;
    chargeQuestion: string | undefined;
    postCommitBehavior: TirPostCommitBehavior | undefined;
    warnings: string[];
  }> {
    const { client, credentials } = context;
    const [choice, images, clusters, group, mounts] = await this.call(
      context,
      () =>
        Promise.all([
          this.choosePlacement(context, input.billing, input.nodes),
          client.listImages(),
          client.listClusters(),
          this.securityGroup(credentials, input.securityGroupId),
          this.mountBodies(credentials, input.mounts),
          assertOwnKeys(
            this.dependencies.createTirSshKeyClient(credentials),
            input.sshKeyIds
          )
        ])
    );

    assertImageListed(images, input.imageVersionId);
    assertNameFree(clusters, input.name);

    return {
      body: {
        ...choice.body,
        dataset_mount_list: mounts.dataset,
        image_version_id: input.imageVersionId,
        lifecycle_script: lifecycleScript,
        name: input.name,
        no_of_nodes: input.nodes,
        pfs_mount_list: mounts.pfs,
        script_added: lifecycleScript !== '',
        security_group_id: group.id,
        sfs_mount_list: mounts.sfs,
        ssh_key_ids: input.sshKeyIds
      },
      chargeQuestion: choice.chargeQuestion,
      postCommitBehavior: choice.postCommitBehavior,
      warnings: [
        ...(group.warning === undefined ? [] : [group.warning]),
        ...choice.warnings
      ]
    };
  }

  private async choosePlacement(
    context: Context,
    billing: CreateInput['billing'],
    nodes: number
  ): Promise<{
    body: TirTrainingClusterPlacement;
    chargeQuestion?: string;
    postCommitBehavior?: TirPostCommitBehavior;
    warnings: string[];
  }> {
    const { client, credentials } = context;
    if (billing.type === 'private-cluster') {
      return await preparePrivateCluster(
        {
          privateCluster:
            this.dependencies.createTirPrivateClusterClient(credentials),
          trainingCluster: client
        },
        billing,
        nodes,
        { location: credentials.location, projectId: credentials.project_id }
      );
    }

    const sku = findSku(await client.listPlans(), billing);
    assertCapacity(sku, nodes);
    if (billing.type === 'hourly') {
      return {
        body: {
          committed_instance_policy: '',
          next_sku_item_price_id: null,
          sku_id: sku.sku_id!,
          sku_item_price_id: billing.planId
        },
        warnings: []
      };
    }

    const terms = await this.committedTerms(context, sku, billing);
    return {
      body: {
        committed_instance_policy: terms.policy,
        next_sku_item_price_id: terms.next,
        sku_id: sku.sku_id!,
        sku_item_price_id: billing.committedPlanId
      },
      chargeQuestion: chargeQuestion(
        priceOf(sku, billing.committedPlanId),
        billing.committedPlanId,
        nodes,
        terms.behavior
      ),
      postCommitBehavior: terms.behavior,
      warnings: []
    };
  }

  private async postCluster(
    context: Context,
    body: TirTrainingClusterCreateBody
  ): Promise<TirTrainingClusterApiItem> {
    try {
      return await context.client.createCluster(body);
    } catch (error: unknown) {
      const rewritten = this.rewrite(error, context);
      throw await this.nameFailedRecord(context, rewritten, body.name);
    }
  }

  // A create that failed to reserve nodes leaves a Failed record holding
  // the name; name its id so it can be deleted.
  private async nameFailedRecord(
    context: Context,
    error: unknown,
    name: string
  ): Promise<unknown> {
    if (
      !(error instanceof AppError) ||
      error.code !== 'TIR_TRAINING_CLUSTER_CREATE_FAILED'
    ) {
      return error;
    }

    try {
      const record = (await context.client.listClusters()).find(
        (cluster) => cluster.name === name
      );
      return record === undefined
        ? error
        : new AppError(error.message, {
            cause: error,
            code: error.code,
            details: [`Training cluster ID: ${record.id}`],
            exitCode: error.exitCode,
            suggestion: `Delete it (${tcCommand(`delete ${record.id}`)}) or use another name.`
          });
    } catch {
      return error;
    }
  }

  private async waitUntilRunning(
    context: Context,
    id: number,
    timeoutMs: number
  ): Promise<TirTrainingClusterApiItem> {
    const { last, result } = await this.waitFor(
      context,
      id,
      timeoutMs,
      (value) => toTirStatus(value.status) === 'running'
    );

    if (result === undefined) {
      const workers = last === undefined ? undefined : toClusterItem(last);
      throw tirWaitTimeoutError({
        billed: workers === undefined || !onPrivateCluster(workers),
        id,
        noun: 'Training cluster',
        product: 'training-cluster',
        ...(workers?.status === 'initializing_worker_nodes'
          ? {
              note: `The login node is up but only ${workers.workers.ready} of ${workers.workers.total} workers have joined; the address to connect to may not be ready yet.`
            }
          : {})
      });
    }

    if (result.failed) {
      throw new CliError(
        `Training cluster ${result.value.name} (${id}) failed to start. Nothing is billed for it, but it keeps its name until you delete it.`,
        {
          code: 'TIR_TRAINING_CLUSTER_FAILED',
          exitCode: EXIT_CODES.general,
          suggestion: `Delete it with ${tcCommand(`delete ${id}`)}, then try again, or contact support.`
        }
      );
    }

    return result.value;
  }

  private async waitUntilSettled(
    context: Context,
    id: number,
    timeoutMs: number,
    isDone: (cluster: TirTrainingClusterApiItem) => boolean
  ): Promise<TirTrainingClusterApiItem> {
    const { last, result } = await this.waitFor(context, id, timeoutMs, isDone);
    if (result === undefined) {
      throw tirWaitTimeoutError({
        billed: last === undefined || !onPrivateCluster(toClusterItem(last)),
        id,
        noun: 'Training cluster',
        product: 'training-cluster'
      });
    }
    if (result.failed) {
      throw new CliError(
        `Training cluster ${result.value.name} (${id}) is Failed.`,
        {
          code: 'TIR_TRAINING_CLUSTER_FAILED',
          exitCode: EXIT_CODES.general,
          suggestion: `Check ${tcCommand(`get ${id}`)}, or contact support.`
        }
      );
    }
    return result.value;
  }

  private async waitFor(
    context: Context,
    id: number,
    timeoutMs: number,
    isDone: (cluster: TirTrainingClusterApiItem) => boolean
  ) {
    let last: TirTrainingClusterApiItem | undefined;
    const result = await waitForStatus({
      describe: (cluster: TirTrainingClusterApiItem) => {
        const item = toClusterItem(cluster);
        return `${statusLabel(item.status)} (${item.workers.ready}/${item.workers.total} workers ready)`;
      },
      isDone,
      isFailed: (cluster) => toTirStatus(cluster.status) === 'failed',
      label: `Training cluster ${id}`,
      poll: {
        intervalMs: this.dependencies.pollIntervalMs ?? POLL_INTERVAL_MS,
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => {
        last = await this.read(context, id);
        return last;
      }
    });
    return { last, result };
  }

  private async scaleUpBody(
    context: Context,
    item: TirTrainingClusterItem,
    request: {
      added: number;
      force: boolean | undefined;
      removeNames: string[];
    }
  ): Promise<Record<string, unknown> | undefined> {
    const { added, force, removeNames } = request;
    if (removeNames.length > 0) {
      throw usageError(
        '--remove-node-name is only for scaling down.',
        'Drop --remove-node-name, or pass a --nodes below the current count.'
      );
    }

    // Nodes must be close to the cluster, as the console checks.
    const upgrade = await this.call(context, (c) => c.getUpgradePlans(item.id));
    const free = upgrade.available_inventory_count ?? 0;
    if (added > free) {
      throw new CliError(
        free === 0
          ? 'No more nodes are free next to this cluster.'
          : `Only ${free} more node${free === 1 ? ' is' : 's are'} free next to this cluster.`,
        {
          code: 'TIR_NO_CAPACITY',
          exitCode: EXIT_CODES.general,
          suggestion:
            free === 0
              ? 'Try later.'
              : `Pass --nodes up to the current count plus ${free}, or try later.`
        }
      );
    }
    const cost = onPrivateCluster(item)
      ? `The added node${added === 1 ? '' : 's'} come${added === 1 ? 's' : ''} from ${privateClusterName(item)}, whose plan already covers ${added === 1 ? 'it' : 'them'}.`
      : formatAddedCost({
          added,
          currency: item.billing.currency,
          price: item.billing.unit_price,
          unit: 'node'
        });
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      force,
      `Grow training cluster ${item.name} (${item.id}) to ${item.workers.total + added} nodes? ${cost} Continue?`
    );
    return confirmed
      ? { action: 'scale_cluster', additional_nodes: added }
      : undefined;
  }

  private async scaleDownBody(
    context: Context,
    cluster: TirTrainingClusterApiItem,
    request: {
      force: boolean | undefined;
      removeNames: string[];
      removed: number;
    }
  ): Promise<Record<string, unknown> | undefined> {
    const { force, removeNames, removed } = request;
    const id = cluster.id;
    if (removeNames.length !== removed) {
      throw usageError(
        `Going down to that size removes ${removed} node${removed === 1 ? '' : 's'}; name exactly ${removed} with --remove-node-name.`,
        `Run ${tcCommand(`node list ${id}`)} to see the node names.`
      );
    }

    const names = toNodeItems(
      await this.call(context, (c) => c.getMonitoring(id))
    ).map((node) => node.name);
    const unknown = removeNames.find((name) => !names.includes(name));
    if (unknown !== undefined) {
      throw usageError(
        `${unknown} is not a node of training cluster ${id}.`,
        `Run ${tcCommand(`node list ${id}`)} to see the node names.`
      );
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      force,
      `Remove ${removeNames.join(', ')} from training cluster ${cluster.name} (${id})? Removing nodes stops the jobs on them and restarts the remaining workers.`
    );
    return confirmed
      ? {
          action: 'scale_down',
          node_alias_names: removeNames,
          scale_down_nodes_count: removed
        }
      : undefined;
  }

  private async updateImage(
    context: Context,
    id: number,
    imageVersionId: number,
    force: boolean | undefined
  ): Promise<TirTrainingClusterUpdateResult> {
    const cluster = await this.readGated(
      context,
      id,
      RUNNING,
      'Updating the image'
    );
    const result = {
      action: 'update' as const,
      cancelled: false,
      change: 'image' as const,
      changed: false,
      item: toClusterItem(cluster),
      training_cluster_id: id,
      waited: false
    };
    if (cluster.image_version?.id === imageVersionId) {
      return result;
    }

    assertImageListed(
      await this.call(context, (c) => c.listImages()),
      imageVersionId
    );
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      force,
      `Update the image of training cluster ${cluster.name} (${id})? Every node restarts in turn; running jobs stop.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    const updated = await this.act(context, id, {
      action: 'update_image',
      image_version_id: imageVersionId
    });
    return {
      ...result,
      changed: true,
      item: await this.itemAfterWrite(context, id, updated)
    };
  }

  private async convertToCommitted(
    context: Context,
    id: number,
    change: {
      behavior: TirPostCommitBehavior | undefined;
      committedPlanId: number;
    },
    force: boolean | undefined
  ): Promise<TirTrainingClusterUpdateResult> {
    const cluster = await this.read(context, id);
    assertConvertible(cluster);
    const result = {
      action: 'update' as const,
      cancelled: false,
      change: 'billing' as const,
      changed: false,
      item: toClusterItem(cluster),
      training_cluster_id: id,
      waited: false
    };

    // The upgrade plans carry the prices for the cluster's machine type, but
    // the IndiaAI rule and the hourly counterpart come from the cluster's
    // own SKU, as the console reads them.
    const upgrade = await this.call(context, (c) => c.getUpgradePlans(id));
    const specs = cluster.sku_details?.specs;
    const sku = {
      ...upgrade,
      sku_id: specs?.sku_id ?? null,
      variant: specs?.variant ?? null
    };
    const price = (sku.plans ?? []).find(
      (plan) =>
        plan.sku_type === 'committed' &&
        plan.sku_item_price_id === change.committedPlanId
    );
    if (price === undefined) {
      throw usageError(
        `Committed plan ${change.committedPlanId} is not offered for this cluster's machine type.`,
        `Run ${tcCommand('plan list')} and pick a committed plan of ${sku.name}.`
      );
    }

    const terms = await this.committedTerms(context, sku, {
      behavior: change.behavior,
      committedPlanId: change.committedPlanId
    });
    const confirmed = await this.confirmCharge(
      force,
      chargeQuestion(
        price,
        change.committedPlanId,
        result.item.workers.total || (cluster.no_of_nodes ?? 1),
        terms.behavior
      )
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    const updated = await this.act(context, id, {
      action: 'convert_to_committed',
      committed_instance_policy: terms.policy,
      next_sku_item_price_id: terms.next,
      sku_item_price_id: change.committedPlanId
    });
    return {
      ...result,
      changed: true,
      item: await this.itemAfterWrite(context, id, updated)
    };
  }

  // What happens at the end of the term, as the API spells it.
  private async committedTerms(
    context: Context,
    sku: TirPlanApiItem,
    billing: {
      behavior: TirPostCommitBehavior | undefined;
      committedPlanId: number;
    }
  ): Promise<CommittedTerms> {
    const indiaAi = sku.variant?.toLowerCase() === 'indiaai';
    // The console's default: IndiaAI plans cannot renew, so they move to
    // their counterpart's hourly plan when it has one, else are deleted.
    const behavior =
      billing.behavior ??
      (!indiaAi
        ? 'auto-renew'
        : (await this.indiaAiHourly(context, sku)) === undefined
          ? 'delete'
          : 'hourly');
    const policy = POLICY_TO_API[behavior];

    if (behavior === 'delete') {
      return { behavior, next: null, policy };
    }
    if (behavior === 'auto-renew') {
      if (indiaAi) {
        throw usageError(
          'IndiaAI plans cannot renew automatically; use --post-commit-behavior hourly or delete.',
          'Pass --post-commit-behavior hourly or delete.'
        );
      }
      return { behavior, next: billing.committedPlanId, policy };
    }

    // hourly: the same machine type's hourly plan; for IndiaAI, the hourly
    // plan of its standard counterpart.
    const hourly = indiaAi
      ? await this.indiaAiHourly(context, sku)
      : sku.plans?.find((plan) => plan.sku_type === 'hourly');
    if (hourly === undefined) {
      throw usageError(
        'This plan has no hourly fallback; use --post-commit-behavior delete.',
        'Pass --post-commit-behavior delete.'
      );
    }
    return { behavior, next: hourly.sku_item_price_id, policy };
  }

  // The hourly plan of an IndiaAI plan's standard counterpart, if any.
  private async indiaAiHourly(
    context: Context,
    sku: TirPlanApiItem
  ): Promise<{ sku_item_price_id: number } | undefined> {
    const counterpart =
      sku.sku_id === undefined || sku.sku_id === null
        ? null
        : await this.call(context, (c) => c.getIndiaAiCounterpart(sku.sku_id!));
    return counterpart?.plans?.find((plan) => plan.sku_type === 'hourly');
  }

  private async confirmCharge(
    force: boolean | undefined,
    question: string
  ): Promise<boolean> {
    try {
      return await confirmUnlessForced(this.dependencies, force, question);
    } catch (error: unknown) {
      if (error instanceof AppError && error.code === 'CONFIRMATION_REQUIRED') {
        throw new CliError(
          'This charges for the full committed term now. Add --force to confirm.',
          {
            code: error.code,
            details: error.details,
            exitCode: error.exitCode,
            suggestion: 'Re-run the command with --force.'
          }
        );
      }
      throw error;
    }
  }

  private async securityGroup(
    credentials: ResolvedTirCredentials,
    id: number | undefined
  ): Promise<{ id: number; warning?: string }> {
    if (id !== undefined) {
      return { id };
    }

    // The console pre-selects the project's SSH group once keys are added.
    const group = await findSshGroup(
      this.dependencies.createTirSecurityGroupClient(credentials)
    );
    if (group === undefined) {
      throw usageError(
        'This project has no default SSH security group.',
        'Pass --security-group-id; run `e2ectl tir security-group list`.'
      );
    }
    return {
      id: group.id,
      warning: `Using security group ${group.id} (${group.name})`
    };
  }

  // The API needs each mount's real storage name.
  private async mountBodies(
    credentials: ResolvedTirCredentials,
    mounts: Mounts
  ): Promise<
    Record<TirTrainingClusterStorageType, TirTrainingClusterMountBody[]>
  > {
    const sfsClient = this.dependencies.createTirSfsClient(credentials);
    const pfsClient = this.dependencies.createTirPfsClient(credentials);
    const datasetClient = this.dependencies.createTirDatasetClient(credentials);
    const named = (mount: TirMount, name: string) => ({
      id: mount.id,
      mount_path: mount.path,
      name
    });

    const [sfs, pfs, dataset] = await Promise.all([
      Promise.all(
        mounts.sfs.map(async (m) =>
          named(m, await getTirSfsName(sfsClient, m.id))
        )
      ),
      Promise.all(
        mounts.pfs.map(async (m) =>
          named(m, await getTirPfsName(pfsClient, m.id))
        )
      ),
      Promise.all(
        mounts.dataset.map(async (m) =>
          named(m, await getTirDatasetName(datasetClient, m.id))
        )
      )
    ]);
    return { dataset, pfs, sfs };
  }

  private async readGated(
    context: Context,
    id: number,
    allowed: string[],
    action: string
  ): Promise<TirTrainingClusterApiItem> {
    const cluster = await this.read(context, id);
    const status = toTirStatus(cluster.status);
    if (!allowed.includes(status)) {
      throw notRunningError(
        { id, name: cluster.name, status },
        allowed,
        action
      );
    }
    return cluster;
  }

  private async read(
    context: Context,
    id: number
  ): Promise<TirTrainingClusterApiItem> {
    return await this.call(context, (client) => client.getCluster(id));
  }

  // Most actions answer with the cluster; the rest are re-read.
  private async itemAfterWrite(
    context: Context,
    id: number,
    data: unknown
  ): Promise<TirTrainingClusterItem> {
    return await afterWrite(id, async () =>
      toClusterItem(isCluster(data) ? data : await this.read(context, id))
    );
  }

  private async act(
    context: Context,
    id: number,
    body: Record<string, unknown>
  ): Promise<unknown> {
    return await this.call(context, (client) => client.runAction(id, body));
  }

  private async call<T>(
    context: Context,
    run: (client: TirTrainingClusterClient) => Promise<T>
  ): Promise<T> {
    try {
      return await run(context.client);
    } catch (error: unknown) {
      throw this.rewrite(error, context);
    }
  }

  private rewrite(error: unknown, context: Context): unknown {
    return rewriteTrainingError(error, context.errors);
  }

  private async context(
    options: TirTrainingClusterContextOptions,
    id?: number
  ): Promise<Context> {
    const context = this.contextFrom(await this.credentials(options));
    if (id !== undefined) {
      context.errors.id = id;
    }
    return context;
  }

  private contextFrom(credentials: ResolvedTirCredentials): Context {
    return {
      client: this.dependencies.createTirTrainingClusterClient(credentials),
      credentials,
      errors: {
        location: credentials.location ?? '',
        projectId: credentials.project_id ?? ''
      }
    };
  }

  private async credentials(
    options: TirTrainingClusterContextOptions
  ): Promise<ResolvedTirCredentials> {
    return await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
  }
}

// ---- input checks (all before any call) ----

function assertSshKeyIds(values: string[]): number[] {
  const ids = normalizePositiveIds(values, 'SSH key ID', '--ssh-key-id');
  if (ids.length === 0) {
    throw usageError(
      'Pass at least one --ssh-key-id.',
      'Run `e2ectl tir ssh-key list`.'
    );
  }
  return ids;
}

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

async function readSlurmConfig(
  path: string
): Promise<Partial<TirTrainingClusterSlurmConfig>> {
  return parseSlurmConfigFile(
    await readTextInput(path, '--slurm-config-file'),
    '--slurm-config-file'
  );
}

// The flags of partition add and update over a partition.
function applyPartitionFlags(
  partition: Partial<TirTrainingClusterSlurmPartition>,
  options: TirTrainingClusterPartitionOptions
): TirTrainingClusterSlurmPartition {
  if (options.enable === true && options.disable === true) {
    throw usageError(
      'Pass --enable or --disable, not both.',
      'Drop one of them.'
    );
  }
  const base = { ...emptyPartitionFor(partition), ...partition };
  return {
    ...base,
    ...(options.nodeName === undefined
      ? {}
      : { nodes: parseNodeList(options.nodeName) }),
    ...(options.state === undefined
      ? {}
      : { state: assertState(options.state) }),
    ...(options.maxTime === undefined
      ? {}
      : { max_time: options.maxTime.trim() }),
    ...(options.defaultTime === undefined
      ? {}
      : { default_time: options.defaultTime.trim() }),
    ...(options.extraConfig === undefined
      ? {}
      : { extra_config: options.extraConfig }),
    ...(options.enable === true ? { enabled: true } : {}),
    ...(options.disable === true ? { enabled: false } : {})
  };
}

function emptyPartitionFor(
  partition: Partial<TirTrainingClusterSlurmPartition>
): TirTrainingClusterSlurmPartition {
  return normalizeSlurmConfig({
    partitions: [{ ...partition } as TirTrainingClusterSlurmPartition]
  }).partitions[0]!;
}

function assertSavedPartition(
  config: TirTrainingClusterSlurmConfig,
  name: string,
  id: number
): number {
  if (isPlatformPartition(name)) {
    throw usageError(
      `Partition ${name} is managed by the platform and cannot be changed.`,
      `Add your own with ${tcCommand(`partition add ${id} --name <name> --node-name ALL`)}.`
    );
  }
  const index = findPartition(config, name);
  if (index === -1) {
    throw new CliError(`Training cluster ${id} has no partition ${name}.`, {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run ${tcCommand(`partition list ${id}`)}.`
    });
  }
  return index;
}

function savedPartition(
  config: TirTrainingClusterSlurmConfig,
  name: string
): TirTrainingClusterSlurmPartition & { default: boolean } {
  const partition = config.partitions[findPartition(config, name)]!;
  return {
    ...partition,
    default:
      config.default_partition.toLowerCase() === partition.name.toLowerCase()
  };
}

function reloadEffect(cluster: TirTrainingClusterApiItem): string {
  return `Slurm reloads slurm.conf; running jobs keep running and queued jobs use the new settings.${controllerRestarts(cluster)}`;
}

function controllerRestarts(cluster: TirTrainingClusterApiItem): string {
  return cluster.chart_version === CHART_RECREATES_CONTROLLER
    ? ' The controller restarts.'
    : '';
}

// Partition add and update do not ask, so the restart is a warning.
function controllerWarning(cluster: TirTrainingClusterApiItem): {
  warnings?: string[];
} {
  return cluster.chart_version === CHART_RECREATES_CONTROLLER
    ? {
        warnings: [
          `The controller of training cluster ${cluster.id} restarts to apply this change.`
        ]
      }
    : {};
}

function plural(values: unknown[]): string {
  return values.length === 1 ? '' : 's';
}

function assertName(value: string): string {
  const name = normalizeRequiredString(
    value,
    'Training cluster name',
    '--name'
  );
  if (name.length > NAME_MAX_LENGTH || !TIR_STORAGE_NAME_PATTERN.test(name)) {
    throw usageError(
      `Training cluster name "${name}" is not allowed.`,
      `Use up to ${NAME_MAX_LENGTH} lowercase letters, digits and dashes, starting with a letter and not ending with a dash.`
    );
  }
  return name;
}

function assertUniqueNames(values: string[]): string[] {
  const names = values.map((value) =>
    normalizeRequiredString(value, 'Node name', '--remove-node-name')
  );
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated !== undefined) {
    throw usageError(
      `Node ${repeated} is given more than once.`,
      'Pass each --remove-node-name once.'
    );
  }
  return names;
}

function parseCreateInput(
  options: TirTrainingClusterCreateOptions
): CreateInput {
  const mounts = {
    dataset: parseMounts('dataset', options.datasetId),
    pfs: parseMounts('pfs', options.pfsId),
    sfs: parseMounts('sfs', options.sfsId)
  };
  const all = [...mounts.sfs, ...mounts.pfs, ...mounts.dataset];
  if (all.length === 0) {
    throw usageError(
      'Mount at least one SFS, PFS or dataset (--sfs-id, --pfs-id, --dataset-id).',
      'No storage yet? Create one: `e2ectl tir sfs create --name <name> --size 250`'
    );
  }
  assertUniqueMountPaths(all);

  return {
    billing: parsePrivateClusterChoice(options) ?? parseCreateBilling(options),
    imageVersionId: normalizePositiveId(
      options.imageVersionId,
      'Image version ID',
      '--image-version-id'
    ),
    mounts,
    name: assertName(options.name),
    nodes: normalizeMinimumInteger(options.nodes, 'Nodes', '--nodes', 1),
    securityGroupId:
      options.securityGroupId === undefined
        ? undefined
        : normalizePositiveId(
            options.securityGroupId,
            'Security group ID',
            '--security-group-id'
          ),
    sshKeyIds: assertSshKeyIds(options.sshKeyId)
  };
}

// "<id>:<path>" values of one storage type: the path is required, each id
// once.
function parseMounts(
  type: TirTrainingClusterStorageType,
  values: string[] | undefined
): TirMount[] {
  const { flag, label } = STORAGE[type];
  const mounts = (values ?? []).map((value) =>
    parseMountFlag(value, { noun: label })
  );
  normalizePositiveIds(
    mounts.map((mount) => String(mount.id)),
    `${label} ID`,
    flag
  );
  assertUniqueMountPaths(mounts);
  return mounts;
}

function storageValues(
  type: TirTrainingClusterStorageType,
  options: TirTrainingClusterStorageOptions
): string[] {
  return (
    { dataset: options.datasetId, pfs: options.pfsId, sfs: options.sfsId }[
      type
    ] ?? []
  );
}

// Left out, the default depends on the plan; committedTerms picks it.
function parseBehavior(
  value: string | undefined
): TirPostCommitBehavior | undefined {
  if (value === undefined) {
    return undefined;
  }
  const behavior = value as TirPostCommitBehavior;
  if (!POST_COMMIT_BEHAVIORS.includes(behavior)) {
    throw usageError(
      `--post-commit-behavior "${value ?? ''}" is not one of ${POST_COMMIT_BEHAVIORS.join(', ')}.`,
      'Pass auto-renew, hourly or delete.'
    );
  }
  return behavior;
}

function parseCreateBilling(
  options: TirTrainingClusterCreateOptions
): BillingChoice {
  const type = options.billingType ?? 'hourly';
  const planId =
    options.planId === undefined
      ? undefined
      : normalizePositiveId(options.planId, 'Plan ID', '--plan-id');

  if (type === 'committed') {
    return {
      behavior: parseBehavior(options.postCommitBehavior),
      committedPlanId: requireCommittedPlanId(options),
      planId,
      type
    };
  }

  rejectCommittedFlags(options);
  if (planId === undefined) {
    throw usageError(
      'Pass --plan-id (the Hourly Plan ID from `e2ectl tir training-cluster plan list`).',
      'Or pass --billing-type committed --committed-plan-id <id>, or --private-cluster-id <id>.'
    );
  }
  return { planId, type: 'hourly' };
}

function requireCommittedPlanId(
  options: TirTrainingClusterBillingOptions
): number {
  if (options.committedPlanId === undefined) {
    throw usageError(
      '--billing-type committed needs --committed-plan-id.',
      'Pick a committed plan from `e2ectl tir training-cluster plan list`.'
    );
  }
  return normalizePositiveId(
    options.committedPlanId,
    'Committed plan ID',
    '--committed-plan-id'
  );
}

function rejectCommittedFlags(options: TirTrainingClusterBillingOptions): void {
  if (options.committedPlanId !== undefined) {
    throw usageError(
      '--committed-plan-id needs --billing-type committed.',
      'Add --billing-type committed, or drop --committed-plan-id.'
    );
  }
  if (options.postCommitBehavior !== undefined) {
    throw usageError(
      '--post-commit-behavior needs --billing-type committed.',
      'Add --billing-type committed, or drop --post-commit-behavior.'
    );
  }
}

type UpdateChange =
  | { imageVersionId: number; kind: 'image' }
  | {
      behavior: TirPostCommitBehavior | undefined;
      committedPlanId: number;
      kind: 'billing';
    };

// Exactly one of: --image-version-id, or --billing-type committed
// --committed-plan-id [--post-commit-behavior]. The end-of-term choice of a
// committed cluster cannot be changed on its own.
function parseUpdateChange(
  options: TirTrainingClusterUpdateOptions
): UpdateChange {
  const billing =
    options.billingType !== undefined ||
    options.committedPlanId !== undefined ||
    options.postCommitBehavior !== undefined;

  if (billing === (options.imageVersionId !== undefined)) {
    throw usageError(
      'Pass exactly one change: --image-version-id, or --billing-type committed --committed-plan-id <id>.',
      'Run one update per change.'
    );
  }

  if (options.imageVersionId !== undefined) {
    return {
      imageVersionId: normalizePositiveId(
        options.imageVersionId,
        'Image version ID',
        '--image-version-id'
      ),
      kind: 'image'
    };
  }

  if (options.billingType !== 'committed') {
    throw usageError(
      options.billingType === undefined && options.committedPlanId === undefined
        ? '--post-commit-behavior can only be set when converting to committed billing.'
        : 'A committed cluster returns to hourly billing only at the end of its term (--post-commit-behavior hourly).',
      'Convert with --billing-type committed --committed-plan-id <id> [--post-commit-behavior ...].'
    );
  }

  return {
    behavior: parseBehavior(options.postCommitBehavior),
    committedPlanId: requireCommittedPlanId(options),
    kind: 'billing'
  };
}

function readWaitTimeout(
  options: TirTrainingClusterWaitOptions
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout)
    : undefined;
}

// ---- checks against what the API returned ----

function findSku(
  plans: TirPlanApiItem[],
  billing: BillingChoice
): TirPlanApiItem {
  const owner = (planId: number, skuType: string) =>
    plans
      .filter(isGpuPlan)
      .find((plan) =>
        (plan.plans ?? []).some(
          (price) =>
            price.sku_item_price_id === planId && price.sku_type === skuType
        )
      );

  const wanted =
    billing.type === 'committed' ? billing.committedPlanId : billing.planId;
  const sku = owner(wanted, billing.type);
  if (sku === undefined || sku.sku_id === undefined || sku.sku_id === null) {
    throw planNotFound(wanted);
  }

  if (billing.type === 'committed' && billing.planId !== undefined) {
    if (owner(billing.planId, 'hourly')?.sku_id !== sku.sku_id) {
      throw usageError(
        `Plan ${billing.planId} and committed plan ${billing.committedPlanId} are different machine types.`,
        'Pick both from the same row of `e2ectl tir training-cluster plan list`, or drop --plan-id.'
      );
    }
  }
  return sku;
}

function planNotFound(id: number): CliError {
  return usageError(
    `Plan ${id} is not a training cluster plan here.`,
    'Run `e2ectl tir training-cluster plan list`.'
  );
}

function assertCapacity(sku: TirPlanApiItem, nodes: number): void {
  const free = sku.available_inventory_count;
  if (free !== undefined && free !== null && nodes > free) {
    throw new CliError(
      `Plan ${sku.name} has only ${free} free nodes right now.`,
      {
        code: 'TIR_NO_CAPACITY',
        exitCode: EXIT_CODES.general,
        suggestion: 'Ask for fewer nodes or another plan, or try later.'
      }
    );
  }
}

function assertImageListed(
  images: Parameters<typeof toImageItems>[0],
  versionId: number
): void {
  if (!toImageItems(images).some((image) => image.version_id === versionId)) {
    throw usageError(
      `Image version ${versionId} is not available.`,
      'Run `e2ectl tir training-cluster image list`.'
    );
  }
}

// Names are unique across the project, so this catches only clashes in
// this location early; the API refuses the rest.
function assertNameFree(
  clusters: TirTrainingClusterApiItem[],
  name: string
): void {
  const taken = clusters.find((cluster) => cluster.name === name);
  if (taken !== undefined) {
    throw new CliError(
      `A training cluster named ${name} already exists in this project (${taken.id}, ${statusLabel(toTirStatus(taken.status))}).`,
      {
        code: 'TIR_TRAINING_CLUSTER_NAME_TAKEN',
        exitCode: EXIT_CODES.general,
        suggestion: `Delete it (${tcCommand(`delete ${taken.id}`)}) or choose another name.`
      }
    );
  }
}

function assertScalable(item: TirTrainingClusterItem): void {
  const cluster = { id: item.id, name: item.name, status: item.status };
  if (item.status !== 'running') {
    throw notRunningError(cluster, RUNNING, 'Scaling');
  }
  if (item.billing.billing_type !== 'hourly' && !onPrivateCluster(item)) {
    throw new CliError(
      `Training cluster ${item.name} (${item.id}) is on committed billing. Scaling is available only on hourly billing or a private cluster.`,
      { code: 'TIR_TRAINING_CLUSTER_COMMITTED', exitCode: EXIT_CODES.general }
    );
  }
  if (item.workers.total < 1) {
    throw new CliError(
      `Training cluster ${item.name} (${item.id}) has no workers to scale.`,
      { code: 'TIR_TRAINING_CLUSTER_NO_WORKERS', exitCode: EXIT_CODES.general }
    );
  }
}

// Convert runs only on a Running, hourly, GPU, non-private cluster.
function assertConvertible(cluster: TirTrainingClusterApiItem): void {
  const item = toClusterItem(cluster);
  if (item.status !== 'running') {
    throw notRunningError(item, RUNNING, 'Converting to committed billing');
  }

  const onPrivate = onPrivateCluster(item);
  const committed = !onPrivate && item.billing.billing_type !== 'hourly';
  const reason = committed
    ? 'is already on committed billing'
    : onPrivate
      ? `runs on ${privateClusterName(item)}, whose plan covers it`
      : cluster.sku_details?.specs?.series?.toUpperCase() === 'CPU'
        ? 'is a CPU cluster'
        : undefined;
  if (reason !== undefined) {
    throw new CliError(
      `Training cluster ${item.name} (${item.id}) ${reason}; it cannot be converted to committed billing.`,
      {
        code: committed
          ? 'TIR_TRAINING_CLUSTER_COMMITTED'
          : 'TIR_TRAINING_CLUSTER_NOT_CONVERTIBLE',
        exitCode: EXIT_CODES.general
      }
    );
  }
}

function assertRebootable(
  id: number,
  nodeName: string,
  node: ReturnType<typeof toNodeItems>[number] | undefined
): void {
  const refuse = (message: string, code: string) =>
    new CliError(message, {
      code,
      exitCode: EXIT_CODES.general,
      suggestion: `Run ${tcCommand(`node list ${id}`)}.`
    });

  if (node === undefined) {
    throw refuse(
      `${nodeName} is not a node of training cluster ${id}.`,
      'TIR_NOT_FOUND'
    );
  }
  if (node.xid_errors.length === 0) {
    throw refuse(
      `${nodeName} reports no GPU errors. Reboot is offered only for nodes with GPU XID errors.`,
      'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE'
    );
  }
  if (node.status === 'rebooting') {
    throw refuse(
      `${nodeName} is already rebooting. Try again once it is back.`,
      'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE'
    );
  }
}

function mountBody(
  type: TirTrainingClusterStorageType,
  mount: TirMount,
  rows: TirTrainingClusterApiStorage[],
  mounted: Record<
    TirTrainingClusterStorageType,
    TirTrainingClusterApiStorage[]
  >,
  id: number
): TirTrainingClusterMountBody {
  const { label } = STORAGE[type];
  const row = rows.find((candidate) => candidate.id === mount.id);
  if (row === undefined) {
    // The id was checked against the API, not the command line: this is a
    // not-found (exit 1), as when create resolves the same id.
    throw new CliError(
      type === 'dataset'
        ? `Dataset ${mount.id} cannot be mounted: it is not in this project and location, or it is a disk. Clusters mount only object storage datasets.`
        : `${label} ${mount.id} is not in this project and location.`,
      {
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`e2ectl tir ${type} list${type === 'dataset' ? ' --type eos' : ''}\`.`
      }
    );
  }
  if (row.is_mounted === true) {
    throw usageError(
      `${label} ${mount.id} is already mounted on training cluster ${id}.`,
      `Run ${tcCommand(`${type} list ${id}`)}.`
    );
  }
  const clash = STORAGE_TYPES.flatMap((other) => mounted[other]).find(
    (existing) => existing.mount_path === mount.path
  );
  if (clash !== undefined) {
    throw usageError(
      `Mount path "${mount.path}" is already used by ${clash.name} on training cluster ${id}.`,
      'Pick another path.'
    );
  }
  return { id: mount.id, mount_path: mount.path, name: row.name };
}

function assertDetachable(
  type: TirTrainingClusterStorageType,
  ids: number[],
  mounted: Record<
    TirTrainingClusterStorageType,
    TirTrainingClusterApiStorage[]
  >,
  id: number
): TirTrainingClusterApiStorage[] {
  const { label } = STORAGE[type];
  const rows = ids.map((storageId) => {
    const row = mounted[type].find((candidate) => candidate.id === storageId);
    if (row === undefined) {
      throw new CliError(
        `${label} ${storageId} is not mounted on training cluster ${id}.`,
        {
          code: 'TIR_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: `Run ${tcCommand(`${type} list ${id}`)}.`
        }
      );
    }
    if (row.is_persistent_storage === true) {
      throw new CliError(
        `${label} ${storageId} holds the login users' home directories.`,
        {
          code: 'TIR_TRAINING_CLUSTER_LOGIN_HOME_VOLUME',
          exitCode: EXIT_CODES.general,
          suggestion: `Turn off Login User Management first with ${tcCommand(`login disable ${id}`)}.`
        }
      );
    }
    return row;
  });

  const total = STORAGE_TYPES.reduce(
    (sum, other) => sum + mounted[other].length,
    0
  );
  if (total - rows.length < 1) {
    throw usageError(
      `Training cluster ${id} needs at least one mounted SFS, PFS or dataset.`,
      'Attach another storage first, then detach this one.'
    );
  }
  return rows;
}

// ---- small builders ----

function priceOf(
  sku: TirPlanApiItem,
  planId: number
): { committed_days?: number; currency?: string; unit_price?: number } {
  return (
    (sku.plans ?? []).find((price) => price.sku_item_price_id === planId) ?? {}
  );
}

function chargeQuestion(
  price: {
    committed_days?: number | null;
    currency?: string | null;
    unit_price?: number | null;
  },
  planId: number,
  nodes: number,
  behavior: string
): string {
  const question = formatUpfrontChargeQuestion({
    currency: price.currency ?? null,
    days: price.committed_days ?? 0,
    nodes,
    price: requirePlanPrice(price, planId, 'training-cluster plan list') * nodes
  });
  return withAfterTerm(question, 'training cluster', behavior);
}

function createBilling(
  billing: CreateInput['billing'],
  behavior: TirPostCommitBehavior | undefined
): TirTrainingClusterCreateResult['billing'] {
  return billing.type === 'committed'
    ? {
        billing_type: 'committed',
        committed_plan_id: billing.committedPlanId,
        post_commit_behavior: behavior ?? billing.behavior ?? 'auto-renew'
      }
    : { billing_type: billing.type };
}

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

function allWorkersReady(
  cluster: TirTrainingClusterApiItem,
  nodes: number
): boolean {
  const { workers } = toClusterItem(cluster);
  return workers.ready === workers.total && workers.total === nodes;
}

function isCluster(data: unknown): data is TirTrainingClusterApiItem {
  return (
    typeof data === 'object' &&
    data !== null &&
    'id' in data &&
    'status' in data &&
    'name' in data
  );
}

function keysOf(
  data: unknown,
  fallback: TirTrainingClusterApiItem
): TirTrainingClusterSshKeyResult['keys'] {
  return toClusterDetailItem(isCluster(data) ? data : fallback).ssh_keys ?? [];
}

function sshKeyResult(
  action: 'ssh-key-attach' | 'ssh-key-detach',
  id: number,
  ids: number[],
  cluster: TirTrainingClusterApiItem,
  skipped: number[],
  verb: string
): TirTrainingClusterSshKeyResult {
  return {
    action,
    done_ids: [],
    keys: toClusterDetailItem(cluster).ssh_keys ?? [],
    ssh_key_ids: ids,
    training_cluster_id: id,
    ...(skipped.length === 0
      ? {}
      : {
          warnings: [
            `SSH key${skipped.length === 1 ? '' : 's'} ${skipped.join(', ')} ${skipped.length === 1 ? 'is' : 'are'} ${verb} training cluster ${id}; nothing to do for ${skipped.length === 1 ? 'it' : 'them'}.`
          ]
        })
  };
}
