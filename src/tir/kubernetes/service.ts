import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError } from '../../core/errors.js';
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
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  toTirStatus
} from '../api.js';
import { assertUsableReservedIp } from '../reserved-ip/index.js';
import { getVpc } from '../vpc/index.js';
import { billingExtras, chargeQuestion, committedFor } from './billing.js';
import {
  assertControlPlanePlan,
  assertKubeconfigReady,
  findHourlyPlan,
  kubernetesError,
  listKubernetesPlans,
  noExecuteWarning,
  normalizeClusterName,
  normalizeNodeCount,
  normalizePoolBilling,
  normalizePoolName,
  parseLabels,
  parseTaints,
  usage,
  warningsOf
} from './checks.js';
import type { TirKubernetesClient } from './client.js';
import {
  buildCreateBody,
  checkVpc,
  normalizeControlPlaneNodes,
  VPC_PREREQUISITE
} from './create.js';
import {
  toClusterHealth,
  toMetricNode,
  toTirKubernetesCluster,
  toTirKubernetesNodePool
} from './normalizers.js';
import { TirKubernetesServiceBase } from './service-base.js';
import type {
  TirKubernetesApiCluster,
  TirKubernetesApiLbIp,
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
  TirKubernetesPlanListCommandResult,
  TirKubernetesReservedIpAttachCommandResult,
  TirKubernetesReservedIpDetachCommandResult,
  TirKubernetesReservedIpListCommandResult,
  TirKubernetesReservedIpOptions,
  TirKubernetesVersionListCommandResult
} from './types.js';
import {
  KUBERNETES_CREATE_WAIT_TIMEOUT,
  KUBERNETES_DELETE_WAIT_TIMEOUT,
  readWaitTimeout,
  waitForClusterGone,
  waitForClusterReady
} from './waits.js';

export class TirKubernetesService extends TirKubernetesServiceBase {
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
      {
        choice: controlCommitted,
        label: 'the control plane',
        nodes: controlNodes
      },
      { choice: poolCommitted, label: 'the node pool', nodes: poolNodes }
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
              await waitForClusterReady(
                this.runtime,
                client,
                created.id,
                timeoutMs
              ),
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
        await waitForClusterGone(this.runtime, client, id, timeoutMs);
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

  // --- reads and helpers ---------------------------------------------------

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
}

// --- module helpers --------------------------------------------------------

function conflictKind(
  conflict: KubeconfigConflict
): 'clusters' | 'contexts' | 'users' {
  return conflict.kind === 'cluster'
    ? 'clusters'
    : conflict.kind === 'user'
      ? 'users'
      : 'contexts';
}

function wireInterval(interval: string): string {
  return interval === '30d' ? '1mn' : interval;
}
