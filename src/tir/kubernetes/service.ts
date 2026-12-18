import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, EXIT_CODES } from '../../core/errors.js';
import {
  acquireKubeconfigLock,
  contextBase,
  entryBase,
  kubeconfigModeWarning,
  mergeKubeconfig,
  pickKubeconfigPath,
  readExistingKubeconfig,
  readKubeconfigSource,
  renderKubeconfig,
  resolveRealPath,
  writeKubeconfigAtomically,
  type KubeconfigConflict
} from '../../core/kubeconfig.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatAddedCost,
  formatTirCommand,
  formatUpfrontChargeQuestion,
  rebuildError,
  tirWaitTimeoutError,
  toTirStatus
} from '../api.js';
import type { TirPostCommitBehavior } from '../notebook/index.js';
import type { TirPlanItem } from '../plan/index.js';
import { assertUsableReservedIp } from '../reserved-ip/index.js';
import { getVpc, type TirVpcItem } from '../vpc/index.js';
import {
  assertClusterSettled,
  assertControlPlanePlan,
  assertKubeconfigReady,
  committedPolicy,
  explainKubernetesError,
  findCommittedPrice,
  findHourlyPlan,
  KUBERNETES_PLAN_LIST,
  kubernetesError,
  listKubernetesPlans,
  nextPlanIdForConvert,
  noExecuteWarning,
  normalizeClusterName,
  normalizeNodeCount,
  normalizePoolBilling,
  normalizePoolName,
  parseLabels,
  parseTaints,
  readScalePlan,
  usage,
  type CommittedChoice,
  type HourlyPlanChoice,
  type PoolBilling,
  type ScalePlan
} from './checks.js';
import type { TirKubernetesClient } from './client.js';
import {
  toClusterHealth,
  toMetricNode,
  toTirKubernetesCluster,
  toTirKubernetesNode,
  toTirKubernetesNodePool
} from './normalizers.js';
import type {
  TirKubernetesApiAutoscaling,
  TirKubernetesApiCluster,
  TirKubernetesApiLbIp,
  TirKubernetesApiNodePool,
  TirKubernetesApiTrigger,
  TirKubernetesBillingSummary,
  TirKubernetesContextOptions,
  TirKubernetesCreateCommandResult,
  TirKubernetesCreateOptions,
  TirKubernetesDeleteCommandResult,
  TirKubernetesDeleteOptions,
  TirKubernetesGetCommandResult,
  TirKubernetesKubeconfigGetCommandResult,
  TirKubernetesKubeconfigGetOptions,
  TirKubernetesKubeconfigUpdateCommandResult,
  TirKubernetesKubeconfigUpdateOptions,
  TirKubernetesListCommandResult,
  TirKubernetesMetricListCommandResult,
  TirKubernetesMetricOptions,
  TirKubernetesNodePoolCreateCommandResult,
  TirKubernetesNodePoolCreateOptions,
  TirKubernetesNodePoolDeleteCommandResult,
  TirKubernetesNodePoolDeleteOptions,
  TirKubernetesNodePoolGetCommandResult,
  TirKubernetesNodePoolListCommandResult,
  TirKubernetesNodePoolScaleCommandResult,
  TirKubernetesNodePoolSize,
  TirKubernetesNodePoolUpdateCommandResult,
  TirKubernetesNodePool,
  TirKubernetesPlanListCommandResult,
  TirKubernetesReservedIpAttachCommandResult,
  TirKubernetesReservedIpDetachCommandResult,
  TirKubernetesReservedIpListCommandResult,
  TirKubernetesReservedIpOptions,
  TirKubernetesScaleOptions,
  TirKubernetesRuntime,
  TirKubernetesUpdateOptions,
  TirKubernetesVersionListCommandResult
} from './types.js';

export const KUBERNETES_CREATE_WAIT_TIMEOUT = '60m';
export const KUBERNETES_DELETE_WAIT_TIMEOUT = '40m';
export const KUBERNETES_NODE_POOL_WAIT_TIMEOUT = '60m';
export const KUBERNETES_NODE_POOL_DELETE_WAIT_TIMEOUT = '40m';
export const KUBERNETES_SCALE_WAIT_TIMEOUT = '30m';

const CLUSTER_INTERVAL_MS = 20_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const VPC_PREREQUISITE = `Create one: \`${formatTirCommand('vpc create --name <n> --cidr 10.20.0.0/16 --wait')}\` (billed).`;
const GPU_WARNING = 'GPU nodes will bill but cannot run GPU pods.';

export class TirKubernetesService {
  private location: string | null | undefined;
  private projectId: string | undefined;

  constructor(private readonly runtime: TirKubernetesRuntime) {}

  async listVersions(
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesVersionListCommandResult> {
    const client = await this.client(options);
    const versions = await client.listVersions();
    return {
      action: 'version-list',
      items: versions.map((version) => ({
        id: version.id,
        version: version.version
      }))
    };
  }

  async listPlans(
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesPlanListCommandResult> {
    const credentials = await this.credentials(options);
    const plans = await listKubernetesPlans(
      this.runtime.createTirPlanClient(credentials)
    );
    return { action: 'plan-list', items: plans.items, storage: plans.storage };
  }

  async list(
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesListCommandResult> {
    const client = await this.client(options);
    let clusters;
    try {
      clusters = await client.listClusters();
    } catch (error: unknown) {
      throw this.explain(error, { command: 'list' });
    }
    return {
      action: 'list',
      items: clusters.map((cluster) => toTirKubernetesCluster(cluster, false))
    };
  }

  async get(
    clusterId: string,
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesGetCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const client = await this.client(options);
    const raw = await this.readCluster(client, id);
    return { action: 'get', item: toTirKubernetesCluster(raw, true) };
  }

  async create(
    options: TirKubernetesCreateOptions
  ): Promise<TirKubernetesCreateCommandResult> {
    const timeoutMs = readWaitTimeout(options, KUBERNETES_CREATE_WAIT_TIMEOUT);
    const name = normalizeClusterName(options.name);
    const versionId = normalizePositiveId(
      options.versionId,
      'Version ID',
      '--version-id'
    );
    const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
    const controlNodes = normalizeControlPlaneNodes(options.controlPlaneNodes);
    const controlBilling = normalizePoolBilling(
      {
        billingType: options.controlPlaneBillingType,
        committedPlanId: options.controlPlaneCommittedPlanId,
        postCommitBehavior: options.controlPlanePostCommitBehavior
      },
      'control-plane-'
    );
    const poolBilling = normalizePoolBilling(
      {
        billingType: options.nodePoolBillingType,
        committedPlanId: options.nodePoolCommittedPlanId,
        postCommitBehavior: options.nodePoolPostCommitBehavior
      },
      'node-pool-'
    );
    const poolName = normalizePoolName(
      options.nodePoolName ?? '',
      '--node-pool-name',
      false,
      'worker-pool-1'
    );
    const poolNodes = normalizeNodeCount(
      options.nodePoolNodes,
      1,
      '--node-pool-nodes',
      '--node-pool-nodes'
    );
    const labels = parseLabels(options.nodePoolLabel);
    const taints = parseTaints(options.nodePoolTaint);
    const warnings = warningsOf(noExecuteWarning(taints));

    const credentials = await this.credentials(options);
    const client = this.runtime.createTirKubernetesClient(credentials);
    const plans = await listKubernetesPlans(
      this.runtime.createTirPlanClient(credentials)
    );
    const controlPlan = findHourlyPlan(
      plans.items,
      normalizePositiveId(
        options.controlPlanePlanId,
        'Control plane plan ID',
        '--control-plane-plan-id'
      ),
      credentials.location ?? null,
      'control-plane-'
    );
    assertControlPlanePlan(controlPlan);
    const poolPlan = findHourlyPlan(
      plans.items,
      normalizePositiveId(
        options.nodePoolPlanId,
        'Node pool plan ID',
        '--node-pool-plan-id'
      ),
      credentials.location ?? null,
      'node-pool-'
    );
    const controlCommitted = committedFor(controlPlan, controlBilling);
    const poolCommitted = committedFor(poolPlan, poolBilling);
    const vpc = await this.readVpc(credentials, vpcId);
    checkVpc(vpc, vpcId);

    const question = chargeQuestion([
      { choice: controlCommitted, nodes: controlNodes },
      { choice: poolCommitted, nodes: poolNodes }
    ]);
    if (
      question !== undefined &&
      !(await this.confirm(options.force, question))
    ) {
      return {
        action: 'create',
        cancelled: true,
        items: [],
        waited: false,
        ...billingExtras(controlPlan, controlBilling, poolPlan, poolBilling),
        ...warnings
      };
    }

    const body = buildCreateBody({
      controlBilling,
      controlCommitted,
      controlNodes,
      controlPlan,
      labels,
      name,
      poolBilling,
      poolCommitted,
      poolName,
      poolNodes,
      poolPlan,
      taints,
      versionId,
      vpc,
      vpcId
    });

    let created: TirKubernetesApiCluster;
    try {
      created = await client.createCluster(body);
    } catch (error: unknown) {
      throw this.explain(error, { command: 'create' });
    }

    const cluster =
      timeoutMs === undefined
        ? toTirKubernetesCluster(created, true)
        : await afterWrite(created.id, async () =>
            toTirKubernetesCluster(
              await this.waitForClusterReady(client, created.id, timeoutMs),
              true
            )
          );
    return {
      action: 'create',
      cancelled: false,
      items: [cluster],
      waited: timeoutMs !== undefined,
      ...billingExtras(controlPlan, controlBilling, poolPlan, poolBilling),
      ...warnings
    };
  }

  async delete(
    clusterId: string,
    options: TirKubernetesDeleteOptions
  ): Promise<TirKubernetesDeleteCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const timeoutMs = readWaitTimeout(options, KUBERNETES_DELETE_WAIT_TIMEOUT);
    const client = await this.client(options);
    // Read first, so a wrong id fails here instead of deleting, and the
    // question names the cluster to type, as the console does.
    const cluster = await this.readCluster(client, id);
    const committed = (cluster.node_pools ?? []).some(
      (pool) => toTirKubernetesNodePool(pool).commitment !== null
    );
    const confirmed = await this.confirmTyped(
      options.force,
      [
        `Delete Kubernetes cluster ${cluster.name} (${id})? Its pools, nodes and volumes are removed.`,
        ...(committed
          ? ['Committed time left on its pools is not refunded.']
          : [])
      ].join(' '),
      'cluster name',
      cluster.name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        cluster_id: id,
        waited: false
      };
    }

    try {
      await client.deleteCluster(id);
    } catch (error: unknown) {
      throw this.explain(error, { clusterId: id, command: 'delete' });
    }

    if (timeoutMs !== undefined) {
      await afterWrite(id, async () => {
        await this.waitForClusterGone(client, id, timeoutMs);
      });
    }

    return {
      action: 'delete',
      cancelled: false,
      cluster_id: id,
      status: 'deleting',
      waited: timeoutMs !== undefined
    };
  }

  async kubeconfigGet(
    clusterId: string,
    options: TirKubernetesKubeconfigGetOptions
  ): Promise<TirKubernetesKubeconfigGetCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const client = await this.client(options);
    const cluster = await this.readCluster(client, id);
    assertKubeconfigReady(cluster.status, id);
    const source = await this.fetchKubeconfig(
      client,
      cluster,
      id,
      options.context
    );
    return {
      action: 'kubeconfig-get',
      cluster_id: id,
      context: source.currentContext,
      kubeconfig: renderKubeconfig(source)
    };
  }

  async kubeconfigUpdate(
    clusterId: string,
    options: TirKubernetesKubeconfigUpdateOptions
  ): Promise<TirKubernetesKubeconfigUpdateCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const client = await this.client(options);
    const cluster = await this.readCluster(client, id);
    assertKubeconfigReady(cluster.status, id);
    const source = await this.fetchKubeconfig(
      client,
      cluster,
      id,
      options.context
    );

    // Lock the path kubectl locks, before reading, and hold it through the
    // conflict prompts and the rename; write the real file behind a symlink.
    const configured = pickKubeconfigPath(options.kubeconfig, process.env);
    const target = resolveRealPath(configured);
    const lock = acquireKubeconfigLock(configured);
    try {
      const existing = readExistingKubeconfig(target);
      const setCurrent = options.setCurrentContext !== false;
      let plan = mergeKubeconfig(existing, source, {
        filePath: target,
        replace: new Set<string>(),
        setCurrent
      });

      if (plan.conflicts.length > 0) {
        const replace = new Set<string>();
        for (const conflict of plan.conflicts) {
          const approved = await this.confirmConflict(
            options.force,
            conflict,
            target
          );
          if (!approved) {
            return {
              action: 'kubeconfig-update',
              cancelled: true,
              cluster_id: id,
              context: source.currentContext,
              current_context: plan.previousContext,
              entries: {
                cluster: 'unchanged',
                context: 'unchanged',
                user: 'unchanged'
              },
              path: target,
              previous_context: plan.previousContext
            };
          }
          replace.add(`${conflictKind(conflict)}:${conflict.name}`);
        }
        plan = mergeKubeconfig(existing, source, {
          filePath: target,
          replace,
          setCurrent
        });
      }

      const modeWarning = kubeconfigModeWarning(target);
      writeKubeconfigAtomically(target, plan.text, { lock: false });

      return {
        action: 'kubeconfig-update',
        cancelled: false,
        cluster_id: id,
        context: source.currentContext,
        current_context: plan.currentContext,
        entries: {
          cluster: plan.clusters,
          context: plan.contexts,
          user: plan.users
        },
        path: target,
        previous_context: plan.previousContext,
        ...warningsOf(modeWarning)
      };
    } finally {
      lock.release();
    }
  }

  async nodePoolList(
    clusterId: string,
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesNodePoolListCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const client = await this.client(options);
    const cluster = await this.readCluster(client, id);
    return {
      action: 'node-pool-list',
      cluster_id: id,
      items: (cluster.node_pools ?? []).map(toTirKubernetesNodePool)
    };
  }

  async nodePoolGet(
    clusterId: string,
    nodePoolId: string,
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesNodePoolGetCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const poolId = normalizePositiveId(
      nodePoolId,
      'Node pool ID',
      '<nodePoolId>'
    );
    const client = await this.client(options);
    const cluster = await this.readCluster(client, id);
    const raw = findPool(cluster, id, poolId);
    const autoscaling = await this.readAutoscaling(client, id, raw, poolId);

    return {
      action: 'node-pool-get',
      cluster_id: id,
      item: toTirKubernetesNodePool(raw),
      nodes: (cluster.nodes ?? [])
        .filter((node) => node.node_pool_id === poolId)
        .map(toTirKubernetesNode),
      size: poolSize(autoscaling)
    };
  }

  async nodePoolCreate(
    clusterId: string,
    options: TirKubernetesNodePoolCreateOptions
  ): Promise<TirKubernetesNodePoolCreateCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const timeoutMs = readWaitTimeout(
      options,
      KUBERNETES_NODE_POOL_WAIT_TIMEOUT
    );
    const name = normalizePoolName(options.name, '--name', true, '');
    const nodes = normalizeNodeCount(options.nodes, 1, '--nodes', '--nodes');
    const labels = parseLabels(options.label);
    const taints = parseTaints(options.taint);
    const noExecute = noExecuteWarning(taints);
    const billing = normalizePoolBilling(options, '');

    const credentials = await this.credentials(options);
    const client = this.runtime.createTirKubernetesClient(credentials);
    const plans = await listKubernetesPlans(
      this.runtime.createTirPlanClient(credentials)
    );
    const hourly = findHourlyPlan(
      plans.items,
      normalizePositiveId(options.planId, 'Plan ID', '--plan-id'),
      credentials.location ?? null,
      ''
    );
    const committed = committedFor(hourly, billing);

    const cluster = await this.readCluster(client, id);
    assertClusterSettled(cluster.status, id);

    const gpuWithoutOperator =
      (hourly.item.gpu?.count ?? 0) > 0 && !hasGpuOperator(cluster);
    const warnings = warningsOf(
      gpuWithoutOperator ? GPU_WARNING : undefined,
      noExecute
    );
    const question = poolCreateQuestions(committed, nodes, gpuWithoutOperator);
    if (
      question !== undefined &&
      !(await this.confirm(options.force, question))
    ) {
      return {
        action: 'node-pool-create',
        cancelled: true,
        cluster_id: id,
        items: [],
        waited: false,
        ...billingExtra(hourly, billing),
        ...warnings
      };
    }

    const body = buildPoolCreateBody({
      billing,
      committed,
      hourly,
      labels,
      name,
      nodes,
      taints
    });

    let reply: unknown;
    try {
      reply = await client.createNodePool(id, body);
    } catch (error: unknown) {
      throw this.explain(error, { clusterId: id, command: 'node-pool-create' });
    }

    // With --wait the newest pool is looked up when the reply has no id. The
    // cluster id never stands in for the pool's.
    const created = reply as TirKubernetesApiNodePool | null | undefined;
    const createdPoolId = created?.id;
    if (timeoutMs === undefined && createdPoolId === undefined) {
      throw new AppError('TIR did not confirm the new node pool.', {
        code: 'TIR_WRITE_UNCERTAIN',
        exitCode: EXIT_CODES.general,
        suggestion: `It may exist and be billed. Check \`${formatTirCommand(`kubernetes node-pool list ${id}`)}\` before you retry.`
      });
    }
    const pool =
      timeoutMs === undefined
        ? toTirKubernetesNodePool(created as TirKubernetesApiNodePool)
        : await afterWrite(createdPoolId ?? [], async () =>
            toTirKubernetesNodePool(
              await this.waitForPoolReady(
                client,
                id,
                createdPoolId,
                nodes,
                timeoutMs
              )
            )
          );

    return {
      action: 'node-pool-create',
      cancelled: false,
      cluster_id: id,
      items: [pool],
      waited: timeoutMs !== undefined,
      ...warnings,
      ...billingExtra(hourly, billing)
    };
  }

  async nodePoolScale(
    clusterId: string,
    nodePoolId: string,
    options: TirKubernetesScaleOptions
  ): Promise<TirKubernetesNodePoolScaleCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const poolId = normalizePositiveId(
      nodePoolId,
      'Node pool ID',
      '<nodePoolId>'
    );
    const plan = readScalePlan(options);
    const timeoutMs =
      plan.mode === 'fixed'
        ? readWaitTimeout(options, KUBERNETES_SCALE_WAIT_TIMEOUT)
        : undefined;
    if (plan.mode === 'autoscale' && options.wait === true) {
      throw usage(
        '--wait is not accepted when autoscaling.',
        'Nodes follow load; check the pool with node-pool get.'
      );
    }

    const client = await this.client(options);
    const cluster = await this.readCluster(client, id);
    assertClusterSettled(cluster.status, id);
    const raw = findPool(cluster, id, poolId);
    const pool = toTirKubernetesNodePool(raw);
    assertScalable(pool);

    if (plan.mode === 'fixed') {
      return await this.scaleFixed(
        client,
        id,
        poolId,
        pool,
        plan.nodes!,
        timeoutMs,
        options.force
      );
    }
    return await this.scaleAutoscale(client, id, pool, plan, options.force);
  }

  async nodePoolUpdate(
    clusterId: string,
    nodePoolId: string,
    options: TirKubernetesUpdateOptions
  ): Promise<TirKubernetesNodePoolUpdateCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const poolId = normalizePositiveId(
      nodePoolId,
      'Node pool ID',
      '<nodePoolId>'
    );
    const scheduled =
      options.label !== undefined ||
      options.taint !== undefined ||
      options.clearLabels === true ||
      options.clearTaints === true;
    const billing =
      options.billingType !== undefined ||
      options.committedPlanId !== undefined ||
      options.postCommitBehavior !== undefined;
    if (scheduled && billing) {
      throw usage(
        'Change labels and taints, or billing, in one call, not both.',
        'Run one command for scheduling and another for billing.'
      );
    }
    if (!scheduled && !billing) {
      throw usage(
        'Nothing to update.',
        'Pass --label/--taint/--clear-labels/--clear-taints, or the billing flags.'
      );
    }

    const client = await this.client(options);
    const cluster = await this.readCluster(client, id);
    assertClusterSettled(cluster.status, id);
    const raw = findPool(cluster, id, poolId);

    return scheduled
      ? await this.updateScheduling(client, id, poolId, raw, options)
      : await this.updateBilling(client, id, poolId, raw, options);
  }

  async nodePoolDelete(
    clusterId: string,
    nodePoolId: string,
    options: TirKubernetesNodePoolDeleteOptions
  ): Promise<TirKubernetesNodePoolDeleteCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const poolId = normalizePositiveId(
      nodePoolId,
      'Node pool ID',
      '<nodePoolId>'
    );
    const timeoutMs = readWaitTimeout(
      options,
      KUBERNETES_NODE_POOL_DELETE_WAIT_TIMEOUT
    );
    const client = await this.client(options);
    const cluster = await this.readCluster(client, id);
    assertClusterSettled(cluster.status, id);
    const pool = findPool(cluster, id, poolId);
    // The console only deletes worker pools; the control plane cannot be removed
    // on its own.
    if (pool.role === 'control_plane') {
      throw kubernetesError(
        'TIR_KUBERNETES_CONTROL_PLANE_POOL',
        `Node pool ${poolId} is the control plane of cluster ${id} and cannot be deleted.`,
        `Only worker pools can be deleted. To remove the whole cluster, run \`${formatTirCommand(`kubernetes delete ${id}`)}\`.`
      );
    }
    const confirmed = await this.confirmTyped(
      options.force,
      [
        `Delete worker pool ${pool.name} (${poolId}) from cluster ${cluster.name} (${id})? Its nodes are removed.`,
        ...(toTirKubernetesNodePool(pool).commitment === null
          ? []
          : ['Committed time left on it is not refunded.'])
      ].join(' '),
      'node pool name',
      pool.name
    );
    if (!confirmed) {
      return {
        action: 'node-pool-delete',
        cancelled: true,
        cluster_id: id,
        node_pool_id: poolId,
        waited: false
      };
    }

    try {
      await client.deleteNodePool(id, poolId);
    } catch (error: unknown) {
      throw this.explain(error, {
        clusterId: id,
        command: 'node-pool-delete',
        nodePoolId: poolId
      });
    }

    if (timeoutMs !== undefined) {
      await afterWrite(poolId, async () => {
        await this.waitForPoolGone(client, id, poolId, timeoutMs);
      });
    }

    return {
      action: 'node-pool-delete',
      cancelled: false,
      cluster_id: id,
      node_pool_id: poolId,
      waited: timeoutMs !== undefined
    };
  }

  async reservedIpList(
    clusterId: string,
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesReservedIpListCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const client = await this.client(options);
    let reply;
    try {
      reply = await client.listLbIps(id);
    } catch (error: unknown) {
      throw this.explain(error, { clusterId: id, command: 'reserved-ip-list' });
    }
    return {
      action: 'reserved-ip-list',
      cluster_id: id,
      items: (reply.lb_ips ?? []).map((ip) => ({
        id: ip.id,
        ip_address: ip.ip_address,
        status: toTirStatus(ip.status ?? '')
      })),
      pool_synced: reply.pool_synced === true,
      sync_error: reply.sync_error ?? null,
      ...(reply.pool_synced === true
        ? {}
        : {
            warnings: [
              `The LoadBalancer IP pool is not synced${reply.sync_error ? `: ${reply.sync_error}` : ''}.`
            ]
          })
    };
  }

  async reservedIpAttach(
    clusterId: string,
    options: TirKubernetesReservedIpOptions
  ): Promise<TirKubernetesReservedIpAttachCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const ids = normalizePositiveIds(
      options.reservedIpId,
      'Reserved IP ID',
      '--reserved-ip-id'
    );
    const credentials = await this.credentials(options);
    const client = this.runtime.createTirKubernetesClient(credentials);
    const cluster = await this.readCluster(client, id);
    const status = toTirStatus(cluster.status);
    if (!['ready', 'worker_joined', 'worker_joining'].includes(status)) {
      throw kubernetesError(
        'TIR_KUBERNETES_NOT_SETTLED',
        `Cluster ${id} is ${status}; attach IPs once it is worker_joining, worker_joined or ready.`,
        `Check it with \`${formatTirCommand(`kubernetes get ${id}`)}\`.`
      );
    }

    for (const reservedIpId of ids) {
      try {
        await assertUsableReservedIp(
          this.runtime.createTirReservedIpClient(credentials),
          reservedIpId
        );
      } catch (error: unknown) {
        throw this.explain(error, {
          clusterId: id,
          command: 'reserved-ip-attach',
          reservedIpId
        });
      }
    }

    let reply: TirKubernetesApiLbIp[];
    try {
      reply = await client.attachLbIps(id, ids);
    } catch (error: unknown) {
      throw this.explain(error, {
        clusterId: id,
        command: 'reserved-ip-attach'
      });
    }

    return {
      action: 'reserved-ip-attach',
      cluster_id: id,
      done_ids: ids,
      ip_addresses: reply.map((ip) => ({
        id: ip.id,
        ip_address: ip.ip_address
      })),
      reserved_ip_ids: ids
    };
  }

  async reservedIpDetach(
    clusterId: string,
    options: TirKubernetesReservedIpOptions
  ): Promise<TirKubernetesReservedIpDetachCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const ids = normalizePositiveIds(
      options.reservedIpId,
      'Reserved IP ID',
      '--reserved-ip-id'
    );
    const confirmed = await this.confirm(
      options.force,
      `Detach reserved IP ${ids.join(', ')} from cluster ${id}? ${
        ids.length === 1 ? 'It stays' : 'They stay'
      } reserved in the project.`
    );
    if (!confirmed) {
      return {
        action: 'reserved-ip-detach',
        cancelled: true,
        cluster_id: id,
        done_ids: [],
        ip_addresses: [],
        reserved_ip_ids: ids
      };
    }

    const client = await this.client(options);
    const done: number[] = [];
    const addresses: { id: number; ip_address: string }[] = [];
    for (const [index, reservedIpId] of ids.entries()) {
      try {
        const reply = await client.detachLbIp(id, reservedIpId);
        done.push(reservedIpId);
        addresses.push({ id: reply.id, ip_address: reply.ip_address });
      } catch (error: unknown) {
        const mapped = this.explain(error, {
          clusterId: id,
          command: 'reserved-ip-detach',
          reservedIpId
        });
        const notAttempted = ids.slice(index + 1);
        const detached = addresses.map((ip) => ip.ip_address).join(', ');
        const details = [
          ...(done.length === 0 ? [] : [`Already detached: ${detached}`]),
          ...(notAttempted.length === 0
            ? []
            : [`Not attempted: ${notAttempted.join(', ')}`])
        ];
        throw mapped instanceof AppError
          ? rebuildError(mapped, {
              code: mapped.code,
              details: [...mapped.details, ...details],
              doneIds: done,
              suggestion: mapped.suggestion
            })
          : mapped;
      }
    }

    return {
      action: 'reserved-ip-detach',
      cancelled: false,
      cluster_id: id,
      done_ids: done,
      ip_addresses: addresses,
      reserved_ip_ids: ids
    };
  }

  async metricList(
    clusterId: string,
    options: TirKubernetesMetricOptions
  ): Promise<TirKubernetesMetricListCommandResult> {
    const id = normalizePositiveId(clusterId, 'Cluster ID', '<clusterId>');
    const interval = wireInterval(options.interval);
    const client = await this.client(options);
    if (options.nodeName !== undefined) {
      let reply;
      try {
        reply = await client.getNodeMonitoring(id, options.nodeName, interval);
      } catch (error: unknown) {
        throw this.explain(error, {
          clusterId: id,
          command: 'metric-list',
          hostname: options.nodeName
        });
      }
      return {
        action: 'metric-list',
        cluster_id: id,
        health: null,
        interval: options.interval,
        items: [],
        ...(reply.node === undefined || reply.node === null
          ? {}
          : { node: reply.node }),
        series: reply.graphs ?? {}
      };
    }

    let reply;
    try {
      reply = await client.getMonitoring(id, interval);
    } catch (error: unknown) {
      throw this.explain(error, { clusterId: id, command: 'metric-list' });
    }
    return {
      action: 'metric-list',
      cluster_id: id,
      health: toClusterHealth(reply.cluster_health),
      interval: options.interval,
      items: (reply.nodes ?? []).map(toMetricNode)
    };
  }

  // --- internals -----------------------------------------------------------

  private async scaleFixed(
    client: TirKubernetesClient,
    clusterId: number,
    poolId: number,
    pool: TirKubernetesNodePool,
    nodes: number,
    timeoutMs: number | undefined,
    force: boolean | undefined
  ): Promise<TirKubernetesNodePoolScaleCommandResult> {
    if (pool.status !== 'ready') {
      throw kubernetesError(
        'TIR_KUBERNETES_POOL_BUSY',
        `Node pool ${poolId} is ${pool.status}; its size can only be changed while it is ready.`,
        `Check it with \`${formatTirCommand(`kubernetes node-pool get ${clusterId} ${poolId}`)}\`.`
      );
    }

    if (
      pool.autoscaling === null &&
      pool.nodes === nodes &&
      pool.ready_nodes === nodes
    ) {
      return {
        action: 'node-pool-scale',
        cancelled: false,
        changed: false,
        cluster_id: clusterId,
        item: pool,
        mode: 'fixed',
        node_pool_id: poolId,
        waited: false
      };
    }

    const question = scaleQuestion(pool, nodes, 'fixed');
    if (question !== undefined && !(await this.confirm(force, question))) {
      return scaleCancelled(clusterId, pool, 'fixed');
    }

    // A shrink is a write that may have gone through even if the wait fails.
    try {
      await client.updateAutoscaling(clusterId, poolId, {
        max_replicas: nodes,
        min_replicas: nodes,
        triggers: []
      });
    } catch (error: unknown) {
      throw this.explain(error, {
        clusterId,
        command: 'node-pool-scale',
        nodePoolId: poolId
      });
    }
    return await afterWrite(poolId, async () => {
      const raw =
        timeoutMs === undefined
          ? await this.readCluster(client, clusterId)
          : await this.waitForPoolFixed(
              client,
              clusterId,
              poolId,
              nodes,
              timeoutMs
            );
      return {
        action: 'node-pool-scale',
        cancelled: false,
        changed: true,
        cluster_id: clusterId,
        item: toTirKubernetesNodePool(findPool(raw, clusterId, poolId)),
        mode: 'fixed',
        node_pool_id: poolId,
        waited: timeoutMs !== undefined
      };
    });
  }

  private async scaleAutoscale(
    client: TirKubernetesClient,
    clusterId: number,
    pool: TirKubernetesNodePool,
    plan: ScalePlan,
    force: boolean | undefined
  ): Promise<TirKubernetesNodePoolScaleCommandResult> {
    const poolId = pool.id;
    const question = scaleQuestion(pool, plan.minNodes!, 'autoscale');
    if (question !== undefined && !(await this.confirm(force, question))) {
      return scaleCancelled(clusterId, pool, 'autoscale');
    }
    const triggers: { target_utilization_percent: number; type: string }[] = [];
    if (plan.cpuTarget !== undefined) {
      triggers.push({
        target_utilization_percent: plan.cpuTarget,
        type: 'cpu'
      });
    }
    if (plan.memoryTarget !== undefined) {
      triggers.push({
        target_utilization_percent: plan.memoryTarget,
        type: 'memory'
      });
    }

    try {
      await client.updateAutoscaling(clusterId, poolId, {
        max_replicas: plan.maxNodes,
        min_replicas: plan.minNodes,
        polling_interval_seconds: plan.pollingInterval ?? null,
        scale_down_stabilization_window_seconds: plan.scaleDownWindow ?? null,
        scale_up_stabilization_window_seconds: plan.scaleUpWindow ?? null,
        triggers
      });
    } catch (error: unknown) {
      throw this.explain(error, {
        clusterId,
        command: 'node-pool-scale',
        nodePoolId: poolId
      });
    }

    return await afterWrite(poolId, async () => {
      const raw = await this.readCluster(client, clusterId);
      return {
        action: 'node-pool-scale',
        cancelled: false,
        changed: true,
        cluster_id: clusterId,
        item: toTirKubernetesNodePool(findPool(raw, clusterId, poolId)),
        mode: 'autoscale',
        node_pool_id: poolId,
        waited: false
      };
    });
  }

  private async updateScheduling(
    client: TirKubernetesClient,
    clusterId: number,
    poolId: number,
    raw: TirKubernetesApiNodePool,
    options: TirKubernetesUpdateOptions
  ): Promise<TirKubernetesNodePoolUpdateCommandResult> {
    const pool = toTirKubernetesNodePool(raw);
    if (pool.role !== 'worker') {
      throw usage(
        `Pool ${poolId} is the control plane; labels and taints are worker-pool settings.`,
        'Use the cluster detail for the control plane.'
      );
    }
    if (pool.status !== 'ready') {
      throw kubernetesError(
        'TIR_KUBERNETES_POOL_BUSY',
        `Node pool ${poolId} is ${pool.status}; labels and taints can only be changed while it is ready.`,
        `Check it with \`${formatTirCommand(`kubernetes node-pool get ${clusterId} ${poolId}`)}\`.`
      );
    }

    const labels =
      options.label !== undefined
        ? parseLabels(options.label)
        : options.clearLabels === true
          ? []
          : apiLabels(pool);
    const taints =
      options.taint !== undefined
        ? parseTaints(options.taint)
        : options.clearTaints === true
          ? []
          : apiTaints(pool);
    const warnings =
      options.taint === undefined ? {} : warningsOf(noExecuteWarning(taints));

    if (
      JSON.stringify(labels) === JSON.stringify(apiLabels(pool)) &&
      JSON.stringify(taints) === JSON.stringify(apiTaints(pool))
    ) {
      return {
        action: 'node-pool-update',
        cancelled: false,
        change: 'scheduling',
        changed: false,
        cluster_id: clusterId,
        item: pool,
        node_pool_id: poolId,
        waited: false,
        ...warnings
      };
    }

    try {
      await client.updateNodePoolConfig(clusterId, poolId, { labels, taints });
    } catch (error: unknown) {
      throw this.explain(error, {
        clusterId,
        command: 'node-pool-update',
        nodePoolId: poolId
      });
    }

    return await afterWrite(poolId, async () => {
      const cluster = await this.readCluster(client, clusterId);
      return {
        action: 'node-pool-update',
        cancelled: false,
        change: 'scheduling',
        changed: true,
        cluster_id: clusterId,
        item: toTirKubernetesNodePool(findPool(cluster, clusterId, poolId)),
        node_pool_id: poolId,
        waited: false,
        ...warnings
      };
    });
  }

  private async updateBilling(
    client: TirKubernetesClient,
    clusterId: number,
    poolId: number,
    raw: TirKubernetesApiNodePool,
    options: TirKubernetesUpdateOptions
  ): Promise<TirKubernetesNodePoolUpdateCommandResult> {
    const pool = toTirKubernetesNodePool(raw);
    const committedPlanId = options.committedPlanId;
    const billingType = options.billingType;

    if (billingType === 'hourly') {
      throw usage(
        '--billing-type hourly is not a change. Leave the billing flags out to keep a pool hourly.',
        'To move a pool to committed, pass --billing-type committed --committed-plan-id <id>.'
      );
    }
    if (committedPlanId !== undefined && billingType !== 'committed') {
      throw usage(
        '--committed-plan-id needs --billing-type committed.',
        'Pass --billing-type committed with it.'
      );
    }
    if (billingType === 'committed' && committedPlanId === undefined) {
      throw usage(
        '--billing-type committed needs --committed-plan-id.',
        'Pick a committed[].plan_id from `tir kubernetes plan list --json`.'
      );
    }

    if (billingType === 'committed') {
      return await this.convertPool(
        client,
        clusterId,
        poolId,
        pool,
        normalizePositiveId(
          committedPlanId!,
          'Committed plan ID',
          '--committed-plan-id'
        ),
        options.postCommitBehavior ?? 'auto-renew',
        options.force,
        options
      );
    }

    return await this.renewPool(
      client,
      clusterId,
      poolId,
      pool,
      options.postCommitBehavior,
      options
    );
  }

  private async convertPool(
    client: TirKubernetesClient,
    clusterId: number,
    poolId: number,
    pool: TirKubernetesNodePool,
    committedPlanId: number,
    postCommitBehavior: TirPostCommitBehavior,
    force: boolean | undefined,
    context: TirKubernetesContextOptions
  ): Promise<TirKubernetesNodePoolUpdateCommandResult> {
    if (pool.plan?.billing_type === 'committed' || pool.commitment !== null) {
      throw usage(
        `Pool ${poolId} is already on a committed plan.`,
        'Change its renewal with --post-commit-behavior.'
      );
    }
    if (pool.autoscaling !== null) {
      throw kubernetesError(
        'TIR_KUBERNETES_POOL_BUSY',
        `Node pool ${poolId} is autoscaled; give it a fixed size before moving it to a committed plan.`,
        `Run \`${formatTirCommand(`kubernetes node-pool scale ${clusterId} ${poolId} --nodes <n>`)}\`.`
      );
    }
    if (pool.status !== 'ready') {
      throw kubernetesError(
        'TIR_KUBERNETES_POOL_BUSY',
        `Node pool ${poolId} can only be moved to a committed plan once it is ready.`,
        `Check it with \`${formatTirCommand(`kubernetes node-pool get ${clusterId} ${poolId}`)}\`.`
      );
    }

    const credentials = await this.credentials(context);
    const plans = await listKubernetesPlans(
      this.runtime.createTirPlanClient(credentials)
    );
    const hourlyPlanId = pool.plan?.plan_id ?? null;
    const source = findPlanForPool(plans.items, hourlyPlanId);
    const choice = findCommittedPrice(
      source,
      committedPlanId,
      postCommitBehavior
    );
    const question = chargeQuestion([{ choice, nodes: pool.nodes }]);
    if (question !== undefined && !(await this.confirm(force, question))) {
      return {
        action: 'node-pool-update',
        cancelled: true,
        change: 'convert',
        changed: false,
        cluster_id: clusterId,
        item: pool,
        node_pool_id: poolId,
        waited: false
      };
    }

    try {
      await client.updateCommittedPlan(clusterId, poolId, {
        next_sku_item_price_id: nextPlanIdForConvert(choice, hourlyPlanId),
        sku_item_price_id: committedPlanId,
        updation_policy: committedPolicy(postCommitBehavior)
      });
    } catch (error: unknown) {
      throw this.explain(error, {
        clusterId,
        command: 'node-pool-update',
        nodePoolId: poolId
      });
    }

    return await afterWrite(poolId, async () => {
      const cluster = await this.readCluster(client, clusterId);
      return {
        action: 'node-pool-update',
        cancelled: false,
        change: 'convert',
        changed: true,
        cluster_id: clusterId,
        item: toTirKubernetesNodePool(findPool(cluster, clusterId, poolId)),
        node_pool_id: poolId,
        waited: false
      };
    });
  }

  private async renewPool(
    client: TirKubernetesClient,
    clusterId: number,
    poolId: number,
    pool: TirKubernetesNodePool,
    behavior: TirPostCommitBehavior | undefined,
    context: TirKubernetesContextOptions
  ): Promise<TirKubernetesNodePoolUpdateCommandResult> {
    const chosen = assertRenewal(pool, poolId, behavior);
    if (chosen.changed === false) {
      return {
        action: 'node-pool-update',
        cancelled: false,
        change: 'renewal',
        changed: false,
        cluster_id: clusterId,
        item: pool,
        node_pool_id: poolId,
        waited: false
      };
    }

    const credentials = await this.credentials(context);
    const plans = await listKubernetesPlans(
      this.runtime.createTirPlanClient(credentials)
    );
    const source = findPlanForPool(plans.items, pool.plan?.plan_id);
    const next = renewalNextPlan(chosen.behavior, pool, source);

    try {
      await client.updateCommittedPlan(clusterId, poolId, {
        next_sku_item_price_id: next,
        updation_policy: committedPolicy(chosen.behavior)
      });
    } catch (error: unknown) {
      throw this.explain(error, {
        clusterId,
        command: 'node-pool-update',
        nodePoolId: poolId
      });
    }

    return await afterWrite(poolId, async () => {
      const cluster = await this.readCluster(client, clusterId);
      return {
        action: 'node-pool-update',
        cancelled: false,
        change: 'renewal',
        changed: true,
        cluster_id: clusterId,
        item: toTirKubernetesNodePool(findPool(cluster, clusterId, poolId)),
        node_pool_id: poolId,
        waited: false
      };
    });
  }

  // --- waiting -------------------------------------------------------------

  private async waitForClusterReady(
    client: TirKubernetesClient,
    clusterId: number,
    timeoutMs: number
  ): Promise<TirKubernetesApiCluster> {
    const result = await waitForStatus({
      describe: (raw) => toTirStatus(raw.status),
      isDone: clusterReady,
      isFailed: clusterFailed,
      label: `Cluster ${clusterId}`,
      poll: { intervalMs: this.intervalMs(), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: () => client.getCluster(clusterId)
    });
    if (result === undefined) {
      throw tirWaitTimeoutError({
        id: clusterId,
        noun: 'Kubernetes cluster',
        product: 'kubernetes'
      });
    }
    if (result.failed) {
      throw clusterFailure(clusterId, result.value);
    }
    return result.value;
  }

  private async waitForClusterGone(
    client: TirKubernetesClient,
    clusterId: number,
    timeoutMs: number
  ): Promise<void> {
    const result = await waitForStatus({
      describe: (value) => (value.gone ? 'deleted' : toTirStatus(value.status)),
      isDone: (value) => value.gone,
      isFailed: (value) =>
        !value.gone && toTirStatus(value.status) === 'failed',
      label: `Cluster ${clusterId}`,
      poll: { intervalMs: this.intervalMs(), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: () => readClusterOrGone(client, clusterId)
    });
    if (result === undefined) {
      throw tirWaitTimeoutError({
        id: clusterId,
        noun: 'Kubernetes cluster',
        product: 'kubernetes'
      });
    }
    if (result.failed) {
      throw kubernetesError(
        'TIR_KUBERNETES_FAILED',
        `Kubernetes cluster ${clusterId} failed while being deleted; it still exists.`,
        `Try again with \`${formatTirCommand(`kubernetes delete ${clusterId} --force`)}\`.`
      );
    }
  }

  private async waitForPoolReady(
    client: TirKubernetesClient,
    clusterId: number,
    poolId: number | undefined,
    nodes: number,
    timeoutMs: number
  ): Promise<TirKubernetesApiNodePool> {
    let resolvedId = poolId;
    const result = await waitForStatus({
      describe: (value) => toTirStatus(value.pool?.status ?? value.status),
      isDone: (value) =>
        value.pool !== undefined &&
        toTirStatus(value.pool.status ?? '') === 'ready' &&
        (value.pool.ready_replicas ?? 0) === (value.pool.replicas ?? nodes),
      isFailed: (value) =>
        toTirStatus(value.status) === 'failed' ||
        (value.pool !== undefined &&
          toTirStatus(value.pool.status ?? '') === 'failed'),
      label: `Node pool ${poolId ?? ''}`.trim(),
      poll: { intervalMs: this.intervalMs(), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: async () => {
        const cluster = await client.getCluster(clusterId);
        const pool =
          resolvedId === undefined
            ? newestWorkerPool(cluster)
            : (cluster.node_pools ?? []).find(
                (candidate) => candidate.id === resolvedId
              );
        resolvedId = pool?.id ?? resolvedId;
        return { pool, status: cluster.status };
      }
    });
    if (result === undefined) {
      throw poolTimeoutError(clusterId, resolvedId);
    }
    if (result.failed || result.value.pool === undefined) {
      throw poolFailure(clusterId, result.value.pool, resolvedId);
    }
    return result.value.pool;
  }

  private async waitForPoolFixed(
    client: TirKubernetesClient,
    clusterId: number,
    poolId: number,
    nodes: number,
    timeoutMs: number
  ): Promise<TirKubernetesApiCluster> {
    const result = await waitForStatus({
      describe: (cluster) => {
        const pool = (cluster.node_pools ?? []).find(
          (candidate) => candidate.id === poolId
        );
        return toTirStatus(pool?.status ?? cluster.status);
      },
      isDone: (cluster) => {
        const pool = (cluster.node_pools ?? []).find(
          (candidate) => candidate.id === poolId
        );
        return (
          pool !== undefined &&
          toTirStatus(pool.status ?? '') === 'ready' &&
          (pool.replicas ?? 0) === nodes &&
          (pool.ready_replicas ?? 0) === nodes
        );
      },
      isFailed: (cluster) => {
        const pool = (cluster.node_pools ?? []).find(
          (candidate) => candidate.id === poolId
        );
        return (
          toTirStatus(cluster.status) === 'failed' ||
          pool === undefined ||
          toTirStatus(pool.status ?? '') === 'failed'
        );
      },
      label: `Node pool ${poolId}`,
      poll: { intervalMs: this.intervalMs(), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: () => client.getCluster(clusterId)
    });
    if (result === undefined) {
      throw poolTimeoutError(clusterId, poolId);
    }
    if (result.failed) {
      const pool = (result.value.node_pools ?? []).find(
        (candidate) => candidate.id === poolId
      );
      throw poolFailure(clusterId, pool, poolId);
    }
    return result.value;
  }

  private async waitForPoolGone(
    client: TirKubernetesClient,
    clusterId: number,
    poolId: number,
    timeoutMs: number
  ): Promise<void> {
    const result = await waitForStatus({
      describe: (value) =>
        value.gone
          ? 'deleted'
          : toTirStatus(value.pool?.status ?? value.status),
      isDone: (value) => value.gone,
      isFailed: (value) =>
        !value.gone &&
        (toTirStatus(value.status) === 'failed' ||
          toTirStatus(value.pool?.status ?? '') === 'failed'),
      label: `Node pool ${poolId}`,
      poll: { intervalMs: this.intervalMs(), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: async () => {
        try {
          const cluster = await client.getCluster(clusterId);
          return {
            gone: !(cluster.node_pools ?? []).some(
              (candidate) => candidate.id === poolId
            ),
            pool: (cluster.node_pools ?? []).find(
              (candidate) => candidate.id === poolId
            ),
            status: cluster.status
          };
        } catch (error: unknown) {
          if (error instanceof AppError && error.httpStatus === 404) {
            return { gone: true, pool: undefined, status: 'deleted' };
          }
          throw error;
        }
      }
    });
    if (result === undefined) {
      throw poolTimeoutError(clusterId, poolId);
    }
    if (result.failed) {
      throw kubernetesError(
        'TIR_KUBERNETES_FAILED',
        `Node pool ${poolId} on cluster ${clusterId} failed while being deleted; it still exists.`,
        `Try again with \`${formatTirCommand(`kubernetes node-pool delete ${clusterId} ${poolId} --force`)}\`.`
      );
    }
  }

  // --- reads and helpers ---------------------------------------------------

  private async client(
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesClient> {
    const credentials = await this.credentials(options);
    return this.runtime.createTirKubernetesClient(credentials);
  }

  private async credentials(
    options: TirKubernetesContextOptions
  ): Promise<ResolvedTirCredentials> {
    const credentials = await resolveStoredTirCredentials(
      this.runtime.store,
      options,
      'project'
    );
    // Error texts name the project and location the command actually used.
    this.projectId = credentials.project_id;
    this.location = credentials.location ?? null;
    return credentials;
  }

  private async readCluster(
    client: TirKubernetesClient,
    id: number
  ): Promise<TirKubernetesApiCluster> {
    try {
      return await client.getCluster(id);
    } catch (error: unknown) {
      throw this.explain(error, { clusterId: id, command: 'get' });
    }
  }

  private async readVpc(
    credentials: ResolvedTirCredentials,
    vpcId: number
  ): Promise<Awaited<ReturnType<typeof getVpc>>> {
    try {
      return await getVpc(this.runtime.createTirVpcClient(credentials), vpcId);
    } catch (error: unknown) {
      if (error instanceof AppError && error.httpStatus === 404) {
        throw kubernetesError(
          'TIR_KUBERNETES_VPC_NOT_READY',
          `VPC ${vpcId} was not found in this project and location.`,
          VPC_PREREQUISITE
        );
      }
      throw error;
    }
  }

  private async readAutoscaling(
    client: TirKubernetesClient,
    clusterId: number,
    pool: TirKubernetesApiNodePool,
    poolId: number
  ): Promise<TirKubernetesApiAutoscaling | null> {
    if (pool.role === 'control_plane' || pool.role === 'master') {
      return null;
    }
    try {
      return await client.getAutoscaling(clusterId, poolId);
    } catch (error: unknown) {
      if (error instanceof AppError && error.httpStatus === 404) {
        return null;
      }
      throw this.explain(error, {
        clusterId,
        command: 'node-pool-get',
        nodePoolId: poolId
      });
    }
  }

  private async fetchKubeconfig(
    client: TirKubernetesClient,
    cluster: TirKubernetesApiCluster,
    id: number,
    contextOverride: string | undefined
  ) {
    let reply;
    try {
      reply = await client.getKubeconfig(id);
    } catch (error: unknown) {
      throw this.explain(error, { clusterId: id, command: 'kubeconfig' });
    }
    const base =
      contextOverride === undefined
        ? entryBase(cluster.name, id)
        : contextBase(contextOverride);
    if (base === '') {
      throw usage(
        '--context needs a name with letters or digits.',
        'Pass --context my-cluster.'
      );
    }
    return readKubeconfigSource(reply.kubeconfig, base);
  }

  private async confirm(
    force: boolean | undefined,
    question: string
  ): Promise<boolean> {
    return await confirmUnlessForced(
      {
        confirm: (message) => this.runtime.confirm(message),
        isInteractive: this.runtime.isInteractive
      },
      force,
      question
    );
  }

  // The console's rule for deletes: type the name to confirm.
  private async confirmTyped(
    force: boolean | undefined,
    question: string,
    label: string,
    expected: string
  ): Promise<boolean> {
    return await confirmByTypingUnlessForced(
      {
        isInteractive: this.runtime.isInteractive,
        prompt: (message) => this.runtime.prompt(message)
      },
      force,
      question,
      label,
      expected
    );
  }

  private async confirmConflict(
    force: boolean | undefined,
    conflict: KubeconfigConflict,
    target: string
  ): Promise<boolean> {
    return await this.confirm(
      force,
      `Replace the existing ${conflict.kind} ${conflict.name} in ${target}? (To keep it, re-run with another name: --context <name>.)`
    );
  }

  private explain(
    error: unknown,
    context: Parameters<typeof explainKubernetesError>[1]
  ): unknown {
    return explainKubernetesError(error, {
      ...(this.location === undefined ? {} : { location: this.location }),
      ...(this.projectId === undefined ? {} : { projectId: this.projectId }),
      ...context
    });
  }

  private intervalMs(): number {
    return (
      this.runtime.pollIntervalMs ??
      readTestPollIntervalMs() ??
      CLUSTER_INTERVAL_MS
    );
  }
}

// --- module helpers --------------------------------------------------------

function readWaitTimeout(
  options: { wait?: boolean; waitTimeout?: string },
  defaultTimeout: string
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout ?? defaultTimeout)
    : undefined;
}

function readTestPollIntervalMs(): number | undefined {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : undefined;
}

function normalizeControlPlaneNodes(value: string | undefined): number {
  const nodes = normalizeNodeCount(
    value,
    3,
    '--control-plane-nodes',
    '--control-plane-nodes'
  );
  if (![1, 3, 5].includes(nodes)) {
    throw usage(
      '--control-plane-nodes must be 1, 3 or 5.',
      'Pass --control-plane-nodes 3.'
    );
  }
  return nodes;
}

function checkVpc(
  vpc: { item: TirVpcItem; subnet_id: number | null },
  vpcId: number
): void {
  if (toTirStatus(vpc.item.status) !== 'active') {
    throw kubernetesError(
      'TIR_KUBERNETES_VPC_NOT_READY',
      `VPC ${vpcId} is ${vpc.item.status}; it must be Active.`,
      `Wait for it with \`${formatTirCommand(`vpc get ${vpcId}`)}\`. ${VPC_PREREQUISITE}`
    );
  }
  if (vpc.subnet_id === null) {
    throw usage(
      `VPC ${vpcId} has no subnet.`,
      'The selected VPC has no available subnet.'
    );
  }
}

function committedFor(
  plan: HourlyPlanChoice,
  billing: PoolBilling
): CommittedChoice | undefined {
  if (billing.committedPlanId === undefined) {
    return undefined;
  }
  return findCommittedPrice(
    plan.item,
    billing.committedPlanId,
    billing.postCommitBehavior
  );
}

function requireSkuId(plan: HourlyPlanChoice): number {
  if (plan.item.sku_id === null) {
    throw usage(
      `Plan ${plan.planId} has no SKU id.`,
      `Run \`${formatTirCommand(KUBERNETES_PLAN_LIST)}\` again.`
    );
  }
  return plan.item.sku_id;
}

function isPricedPool(pool: {
  choice: CommittedChoice;
  nodes: number;
}): pool is {
  choice: CommittedChoice & { days: number; price: number };
  nodes: number;
} {
  return pool.choice.price !== null && pool.choice.days !== null;
}

function chargeBody(
  pools: { choice: CommittedChoice | undefined; nodes: number }[]
): string | undefined {
  const charged = pools.filter(
    (pool): pool is { choice: CommittedChoice; nodes: number } =>
      pool.choice !== undefined
  );
  if (charged.length === 0) {
    return undefined;
  }

  if (charged.some((pool) => !isPricedPool(pool))) {
    return `This charges the committed plan${charged.length > 1 ? 's' : ''} now and is not refunded.`;
  }
  const priced = charged.filter(isPricedPool);
  const first = priced[0]!.choice;

  // Pools on different terms or currencies cannot share one summed line.
  const sameTerms = priced.every(
    (pool) =>
      pool.choice.currency === first.currency && pool.choice.days === first.days
  );
  if (!sameTerms) {
    return priced
      .map((pool) =>
        formatUpfrontChargeQuestion(
          {
            currency: pool.choice.currency,
            days: pool.choice.days,
            nodes: pool.nodes,
            price: pool.choice.price * pool.nodes
          },
          { question: false }
        )
      )
      .join(' ');
  }

  const total = priced.reduce(
    (sum, pool) => sum + pool.choice.price * pool.nodes,
    0
  );
  return formatUpfrontChargeQuestion(
    {
      currency: first.currency,
      days: first.days,
      price: total
    },
    { question: false }
  );
}

function chargeQuestion(
  pools: { choice: CommittedChoice | undefined; nodes: number }[]
): string | undefined {
  const body = chargeBody(pools);
  return body === undefined ? undefined : `${body} Continue?`;
}

function warningsOf(...lines: (string | undefined)[]): { warnings?: string[] } {
  const warnings = lines.filter((line): line is string => line !== undefined);
  return warnings.length === 0 ? {} : { warnings };
}

function billingExtras(
  controlPlan: HourlyPlanChoice,
  controlBilling: PoolBilling,
  poolPlan: HourlyPlanChoice,
  poolBilling: PoolBilling
): {
  billing?: {
    control_plane: TirKubernetesBillingSummary;
    node_pool: TirKubernetesBillingSummary;
  };
} {
  if (!controlBilling.given && !poolBilling.given) {
    return {};
  }
  return {
    billing: {
      control_plane: billingSummary(controlPlan.planId, controlBilling),
      node_pool: billingSummary(poolPlan.planId, poolBilling)
    }
  };
}

function billingExtra(
  plan: HourlyPlanChoice,
  billing: PoolBilling
): { billing?: TirKubernetesBillingSummary } {
  return billing.given ? { billing: billingSummary(plan.planId, billing) } : {};
}

function billingSummary(
  hourlyPlanId: number,
  billing: PoolBilling
): TirKubernetesBillingSummary {
  return {
    billing_type: billing.billingType,
    committed_plan_id: billing.committedPlanId ?? null,
    plan_id: hourlyPlanId,
    post_commit_behavior:
      billing.billingType === 'committed' ? billing.postCommitBehavior : null
  };
}

interface CreateBodyInput {
  controlBilling: PoolBilling;
  controlCommitted: CommittedChoice | undefined;
  controlNodes: number;
  controlPlan: HourlyPlanChoice;
  labels: { key: string; value: string }[];
  name: string;
  poolBilling: PoolBilling;
  poolCommitted: CommittedChoice | undefined;
  poolName: string;
  poolPlan: HourlyPlanChoice;
  poolNodes: number;
  taints: { effect: string; key: string; value: string }[];
  versionId: number;
  vpc: { item: TirVpcItem; subnet_id: number | null };
  vpcId: number;
}

function buildCreateBody(input: CreateBodyInput): Record<string, unknown> {
  return {
    ...(input.controlCommitted === undefined
      ? {}
      : {
          control_plane_committed_instance_policy: committedPolicy(
            input.controlCommitted.postCommitBehavior
          ),
          control_plane_next_sku_item_price_id: nextPlanIdForConvert(
            input.controlCommitted,
            input.controlPlan.item.hourly?.plan_id ?? null
          )
        }),
    control_plane_replicas: input.controlNodes,
    control_plane_sku_id: requireSkuId(input.controlPlan),
    control_plane_sku_item_price_id:
      input.controlBilling.committedPlanId ?? input.controlPlan.planId,
    name: input.name,
    subnet_id: input.vpc.subnet_id,
    tenant_k8s_version_id: input.versionId,
    vpc_id: input.vpcId,
    worker_pools: [
      {
        ...(input.poolCommitted === undefined
          ? {}
          : {
              committed_instance_policy: committedPolicy(
                input.poolCommitted.postCommitBehavior
              ),
              next_sku_item_price_id: nextPlanIdForConvert(
                input.poolCommitted,
                input.poolPlan.item.hourly?.plan_id ?? null
              )
            }),
        labels: input.labels,
        name: input.poolName,
        replicas: input.poolNodes,
        sku_id: requireSkuId(input.poolPlan),
        sku_item_price_id:
          input.poolBilling.committedPlanId ?? input.poolPlan.planId,
        taints: input.taints
      }
    ]
  };
}

function poolCreateQuestions(
  committed: CommittedChoice | undefined,
  nodes: number,
  gpuWithoutOperator: boolean
): string | undefined {
  const parts = [
    chargeBody(committed === undefined ? [] : [{ choice: committed, nodes }]),
    gpuWithoutOperator ? GPU_WARNING : undefined
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? undefined : `${parts.join(' ')} Continue?`;
}

interface PoolCreateBodyInput {
  billing: PoolBilling;
  committed: CommittedChoice | undefined;
  hourly: HourlyPlanChoice;
  labels: { key: string; value: string }[];
  name: string;
  nodes: number;
  taints: { effect: string; key: string; value: string }[];
}

function buildPoolCreateBody(
  input: PoolCreateBodyInput
): Record<string, unknown> {
  const base = {
    labels: input.labels,
    name: input.name,
    replicas: input.nodes,
    sku_id: requireSkuId(input.hourly),
    sku_item_price_id: input.billing.committedPlanId ?? input.hourly.planId,
    taints: input.taints
  };
  if (input.committed === undefined) {
    return base;
  }
  return {
    ...base,
    committed_instance_policy: committedPolicy(
      input.committed.postCommitBehavior
    ),
    next_sku_item_price_id: nextPlanIdForConvert(
      input.committed,
      input.hourly.item.hourly?.plan_id ?? null
    )
  };
}

function assertRenewal(
  pool: TirKubernetesNodePool,
  poolId: number,
  behavior: TirPostCommitBehavior | undefined
): { behavior: TirPostCommitBehavior; changed: boolean } {
  if (behavior === undefined) {
    throw usage(
      'Nothing to update.',
      'Pass --post-commit-behavior, or --billing-type committed --committed-plan-id to convert.'
    );
  }
  if (pool.commitment === null) {
    throw usage(
      `Pool ${poolId} is hourly; --post-commit-behavior alone changes a committed pool's renewal.`,
      'To move it to committed, pass --billing-type committed --committed-plan-id <id>.'
    );
  }
  return {
    behavior,
    changed: pool.commitment.post_commit_behavior !== behavior
  };
}

function renewalNextPlan(
  behavior: TirPostCommitBehavior,
  pool: TirKubernetesNodePool,
  source: TirPlanItem
): number {
  const next =
    behavior === 'auto-renew'
      ? (pool.plan?.plan_id ?? null)
      : (source.hourly?.plan_id ?? null);
  if (next === null) {
    throw usage(
      `Plan ${pool.plan?.plan_id ?? pool.id} has no hourly plan to continue on.`,
      'Use --post-commit-behavior auto-renew.'
    );
  }
  return next;
}

function clusterReady(raw: TirKubernetesApiCluster): boolean {
  return (
    toTirStatus(raw.status) === 'ready' &&
    workerPools(raw).every(
      (pool) =>
        toTirStatus(pool.status ?? '') === 'ready' &&
        (pool.ready_replicas ?? 0) === (pool.replicas ?? 0)
    )
  );
}

function clusterFailed(raw: TirKubernetesApiCluster): boolean {
  const status = toTirStatus(raw.status);
  if (status === 'failed' || status === 'deleting') {
    return true;
  }
  return (
    status === 'ready' &&
    workerPools(raw).some((pool) => toTirStatus(pool.status ?? '') === 'failed')
  );
}

function workerPools(raw: TirKubernetesApiCluster): TirKubernetesApiNodePool[] {
  return (raw.node_pools ?? []).filter(
    (pool) => pool.role !== 'control_plane' && pool.role !== 'master'
  );
}

function clusterFailure(
  clusterId: number,
  raw: TirKubernetesApiCluster
): AppError {
  const failedPools = workerPools(raw).filter(
    (pool) => toTirStatus(pool.status ?? '') === 'failed'
  );
  if (failedPools.length > 0) {
    return kubernetesError(
      'TIR_KUBERNETES_FAILED',
      `Node pool ${failedPools[0]!.id} on cluster ${clusterId} failed. The cluster and its other pools are running and billed.`,
      `Add a replacement with \`${formatTirCommand(`kubernetes node-pool create ${clusterId} --name <name> --plan-id <id>`)}\`, then delete the failed pool, or delete the cluster with \`${formatTirCommand(`kubernetes delete ${clusterId} --force`)}\`.`
    );
  }
  return kubernetesError(
    'TIR_KUBERNETES_FAILED',
    `Kubernetes cluster ${clusterId} failed to provision. It still exists and is billed.`,
    `Delete it with \`${formatTirCommand(`kubernetes delete ${clusterId} --force`)}\`.`
  );
}

function poolTimeoutError(
  clusterId: number,
  poolId: number | undefined
): AppError {
  const id = poolId === undefined ? '<nodePoolId>' : String(poolId);
  return new AppError(
    `Node pool ${id} on cluster ${clusterId} still exists and is billed.`,
    {
      code: 'TIR_WAIT_TIMEOUT',
      details: [`Node pool ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`kubernetes node-pool get ${clusterId} ${id}`)}\`; delete it with \`${formatTirCommand(`kubernetes node-pool delete ${clusterId} ${id}`)}\` if you do not need it.`
    }
  );
}

function poolFailure(
  clusterId: number,
  pool: TirKubernetesApiNodePool | undefined,
  poolId: number | undefined
): AppError {
  const id = pool?.id ?? poolId;
  return kubernetesError(
    'TIR_KUBERNETES_FAILED',
    `Node pool ${id === undefined ? '<nodePoolId>' : id} on cluster ${clusterId} failed. The cluster and its other pools are running and billed.`,
    `Add a replacement with \`${formatTirCommand(`kubernetes node-pool create ${clusterId} --name <name> --plan-id <id>`)}\`, then delete the failed pool, or delete the cluster with \`${formatTirCommand(`kubernetes delete ${clusterId} --force`)}\`.`
  );
}

function findPool(
  raw: TirKubernetesApiCluster,
  clusterId: number,
  poolId: number
): TirKubernetesApiNodePool {
  const pool = (raw.node_pools ?? []).find(
    (candidate) => candidate.id === poolId
  );
  if (pool === undefined) {
    throw kubernetesError(
      'TIR_NOT_FOUND',
      `Node pool ${poolId} was not found on cluster ${clusterId}.`,
      `Run \`${formatTirCommand(`kubernetes node-pool list ${clusterId}`)}\`.`
    );
  }
  return pool;
}

function newestWorkerPool(
  raw: TirKubernetesApiCluster
): TirKubernetesApiNodePool | undefined {
  return workerPools(raw).at(-1);
}

function hasGpuOperator(raw: TirKubernetesApiCluster): boolean {
  return (raw.addons ?? []).some((addon) =>
    (addon.addon_service_name ?? '').includes('gpu-operator')
  );
}

function assertScalable(pool: TirKubernetesNodePool): void {
  if (pool.role !== 'worker') {
    throw usage(
      `Pool ${pool.id} is the control plane; its size cannot change.`,
      'Only worker pools can be scaled.'
    );
  }
  if (pool.plan?.billing_type === 'committed' || pool.commitment !== null) {
    throw usage(
      `Pool ${pool.id} is on a committed plan and cannot be scaled until the commitment ends.`,
      'Wait for the committed term to end.'
    );
  }
}

// A size that removes running nodes, or that raises the count the pool always
// runs at, is asked about first.
function scaleQuestion(
  pool: TirKubernetesNodePool,
  nodes: number,
  mode: 'autoscale' | 'fixed'
): string | undefined {
  // A fixed size changes the nodes running now; an autoscale size raises the minimum.
  const base =
    mode === 'fixed' ? pool.nodes : (pool.autoscaling?.min_nodes ?? pool.nodes);
  const target = `node pool ${pool.name} (${pool.id})`;
  const parts: string[] = [];
  if (nodes > base) {
    const cost = formatAddedCost({
      added: nodes - base,
      currency: pool.plan?.currency,
      price: pool.plan?.price,
      unit: 'node',
      upTo: mode === 'autoscale' && pool.autoscaling !== null
    });
    parts.push(
      `${mode === 'fixed' ? `Set ${target} to ${nodes} nodes?` : `Raise the minimum of ${target} from ${base} to ${nodes} nodes?`} ${cost}`
    );
  }
  if (mode === 'fixed' && nodes < pool.nodes) {
    parts.push(
      `Shrinking to ${nodes} nodes evicts pods running on the removed nodes.`
    );
  }
  return parts.length === 0 ? undefined : `${parts.join(' ')} Continue?`;
}

function scaleCancelled(
  clusterId: number,
  pool: TirKubernetesNodePool,
  mode: 'autoscale' | 'fixed'
): TirKubernetesNodePoolScaleCommandResult {
  return {
    action: 'node-pool-scale',
    cancelled: true,
    changed: false,
    cluster_id: clusterId,
    item: pool,
    mode,
    node_pool_id: pool.id,
    waited: false
  };
}

function findPlanForPool(
  plans: TirPlanItem[],
  planId: number | null | undefined
): TirPlanItem {
  const byPlan = plans.find(
    (candidate) =>
      candidate.hourly?.plan_id === planId ||
      candidate.committed.some((price) => price.plan_id === planId)
  );
  if (byPlan !== undefined) {
    return byPlan;
  }
  throw usage(
    `Plan ${planId ?? '<id>'} is not in the Kubernetes plan list.`,
    `Run \`${formatTirCommand(KUBERNETES_PLAN_LIST)}\`.`
  );
}

function apiLabels(
  pool: TirKubernetesNodePool
): { key: string; value: string }[] {
  return pool.labels.map((label) => ({
    key: stripPrefix(label.key),
    value: label.value
  }));
}

function apiTaints(
  pool: TirKubernetesNodePool
): { effect: string; key: string; value: string }[] {
  return pool.taints.map((taint) => ({
    effect: taint.effect,
    key: stripPrefix(taint.key),
    value: taint.value
  }));
}

function stripPrefix(key: string): string {
  const prefix = 'node.e2enetworks.com/';
  return key.startsWith(prefix) ? key.slice(prefix.length) : key;
}

function poolSize(
  autoscaling: TirKubernetesApiAutoscaling | null
): TirKubernetesNodePoolSize {
  const triggers = autoscaling?.triggers ?? [];
  const live = autoscaling?.live ?? null;
  return {
    cpu_target: triggerTarget(triggers, 'cpu'),
    live:
      live === null
        ? null
        : {
            desired_nodes: n(live.desired_replicas),
            message: n(live.message),
            metrics_unavailable: n(live.metrics_unavailable),
            ready: n(live.scaled_object_ready),
            ready_nodes: n(live.ready_replicas)
          },
    max_nodes: n(autoscaling?.max_replicas),
    memory_target: triggerTarget(triggers, 'memory'),
    min_nodes: n(autoscaling?.min_replicas),
    polling_interval: n(autoscaling?.polling_interval_seconds),
    scale_down_window: n(autoscaling?.scale_down_stabilization_window_seconds),
    scale_up_window: n(autoscaling?.scale_up_stabilization_window_seconds)
  };
}

function n<T>(value: T | null | undefined): T | null {
  return value ?? null;
}

function triggerTarget(
  triggers: TirKubernetesApiTrigger[],
  type: string
): number | null {
  return (
    triggers.find((trigger) => trigger.type === type)
      ?.target_utilization_percent ?? null
  );
}

function conflictKind(
  conflict: KubeconfigConflict
): 'clusters' | 'contexts' | 'users' {
  return conflict.kind === 'cluster'
    ? 'clusters'
    : conflict.kind === 'user'
      ? 'users'
      : 'contexts';
}

async function readClusterOrGone(
  client: TirKubernetesClient,
  clusterId: number
): Promise<{ gone: boolean; status: string }> {
  try {
    const cluster = await client.getCluster(clusterId);
    return { gone: false, status: cluster.status };
  } catch (error: unknown) {
    if (error instanceof AppError && error.httpStatus === 404) {
      return { gone: true, status: 'deleted' };
    }
    throw error;
  }
}

function wireInterval(interval: string): string {
  return interval === '30d' ? '1mn' : interval;
}
