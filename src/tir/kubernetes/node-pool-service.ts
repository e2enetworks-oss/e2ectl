// Node pools: list and show them, add a worker pool, resize it, change its
// labels, taints or billing, and delete it.
import { AppError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { afterWrite, formatTirCommand } from '../api.js';
import type { TirPostCommitBehavior } from '../notebook/index.js';
import {
  assertRenewal,
  billingExtra,
  chargeQuestion,
  committedFor,
  findPlanForPool,
  renewalNextPlan
} from './billing.js';
import {
  assertClusterSettled,
  committedPolicy,
  findCommittedPrice,
  findHourlyPlan,
  kubernetesError,
  listKubernetesPlans,
  nextPlanIdForConvert,
  noExecuteWarning,
  normalizeNodeCount,
  normalizePoolBilling,
  normalizePoolName,
  parseLabels,
  parseTaints,
  readScalePlan,
  usage,
  warningsOf,
  type ScalePlan
} from './checks.js';
import type { TirKubernetesClient } from './client.js';
import {
  buildPoolCreateBody,
  GPU_WARNING,
  hasGpuOperator,
  poolCreateQuestions
} from './create.js';
import {
  apiLabels,
  apiTaints,
  assertScalable,
  findPool,
  scaleCancelled,
  scaleQuestion
} from './node-pool.js';
import {
  poolSize,
  toTirKubernetesNode,
  toTirKubernetesNodePool
} from './normalizers.js';
import { TirKubernetesServiceBase } from './service-base.js';
import type {
  TirKubernetesApiAutoscaling,
  TirKubernetesApiNodePool,
  TirKubernetesContextOptions,
  TirKubernetesNodePool,
  TirKubernetesNodePoolCreateCommandResult,
  TirKubernetesNodePoolCreateOptions,
  TirKubernetesNodePoolDeleteCommandResult,
  TirKubernetesNodePoolDeleteOptions,
  TirKubernetesNodePoolGetCommandResult,
  TirKubernetesNodePoolListCommandResult,
  TirKubernetesNodePoolScaleCommandResult,
  TirKubernetesNodePoolUpdateCommandResult,
  TirKubernetesScaleOptions,
  TirKubernetesUpdateOptions
} from './types.js';
import {
  KUBERNETES_NODE_POOL_DELETE_WAIT_TIMEOUT,
  KUBERNETES_NODE_POOL_WAIT_TIMEOUT,
  KUBERNETES_SCALE_WAIT_TIMEOUT,
  readWaitTimeout,
  waitForPoolFixed,
  waitForPoolGone,
  waitForPoolReady
} from './waits.js';

export class TirKubernetesNodePoolService extends TirKubernetesServiceBase {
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

    // Without the new pool's id the CLI cannot tell it from the others, so
    // it neither guesses nor waits. The cluster id never stands in for it.
    const created = reply as TirKubernetesApiNodePool | null | undefined;
    const createdPoolId = created?.id;
    if (createdPoolId === undefined) {
      throw new AppError('TIR did not confirm the new node pool.', {
        code: 'TIR_WRITE_UNCERTAIN',
        exitCode: EXIT_CODES.general,
        suggestion: `It may exist and be billed. Check \`${formatTirCommand(`kubernetes node-pool list ${id}`)}\` before you retry.`
      });
    }
    const pool =
      timeoutMs === undefined
        ? toTirKubernetesNodePool(created as TirKubernetesApiNodePool)
        : await afterWrite(createdPoolId, async () =>
            toTirKubernetesNodePool(
              await waitForPoolReady(
                this.runtime,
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
        await waitForPoolGone(this.runtime, client, id, poolId, timeoutMs);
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
          : await waitForPoolFixed(
              this.runtime,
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
}
