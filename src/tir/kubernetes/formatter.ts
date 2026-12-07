import { stableStringify, type JsonValue } from '../../core/json.js';
import { buildTable } from '../../core/table.js';
import { formatTirCommand } from '../api.js';
import type {
  TirKubernetesCluster,
  TirKubernetesCommandResult,
  TirKubernetesMetricNode,
  TirKubernetesNodePool,
  TirKubernetesNodePoolSize,
  TirKubernetesPlan
} from './types.js';

type ClusterResult = Extract<
  TirKubernetesCommandResult,
  {
    action:
      | 'create'
      | 'delete'
      | 'get'
      | 'kubeconfig-get'
      | 'kubeconfig-update'
      | 'list'
      | 'plan-list'
      | 'version-list';
  }
>;

type WorkloadResult = Exclude<TirKubernetesCommandResult, ClusterResult>;

const CLUSTER_ACTIONS = new Set<string>([
  'create',
  'delete',
  'get',
  'kubeconfig-get',
  'kubeconfig-update',
  'list',
  'plan-list',
  'version-list'
]);

export function renderTirKubernetesResult(
  result: TirKubernetesCommandResult,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  return CLUSTER_ACTIONS.has(result.action)
    ? renderClusterResult(result as ClusterResult)
    : renderWorkloadResult(result as WorkloadResult);
}

function renderClusterResult(result: ClusterResult): string {
  switch (result.action) {
    case 'version-list':
      return renderVersions(result.items);
    case 'plan-list':
      return renderPlans(result);
    case 'list':
      return renderClusterList(result.items);
    case 'get':
      return renderCluster(result.item);
    case 'create':
      return renderCreate(result);
    case 'delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleting Kubernetes cluster ${result.cluster_id}.\n`;
    case 'kubeconfig-get':
      return result.kubeconfig.endsWith('\n')
        ? result.kubeconfig
        : `${result.kubeconfig}\n`;
    case 'kubeconfig-update':
      return renderKubeconfigUpdate(result);
  }
}

function renderWorkloadResult(result: WorkloadResult): string {
  switch (result.action) {
    case 'node-pool-list':
      return renderPoolTable(result.items, result.cluster_id);
    case 'node-pool-get':
      return renderPool(result.item, result.nodes, result.size);
    case 'node-pool-create':
      return renderPoolCreate(result);
    case 'node-pool-resize':
      return renderPoolResize(result);
    case 'node-pool-update':
      return renderPoolUpdate(result);
    case 'node-pool-delete':
      return result.cancelled
        ? 'Deletion cancelled.\n'
        : `Deleted node pool ${result.node_pool_id} from cluster ${result.cluster_id}.\n`;
    case 'reserved-ip-list':
      return renderLbIps(result);
    case 'reserved-ip-attach':
      return renderIpChanges(
        'Attached',
        result.ip_addresses,
        result.cluster_id
      );
    case 'reserved-ip-detach':
      return result.cancelled
        ? 'Detach cancelled; no IP was removed.\n'
        : renderIpChanges('Detached', result.ip_addresses, result.cluster_id);
    case 'metric-list':
      return renderMetrics(result);
  }
}

function renderVersions(
  items: Extract<
    TirKubernetesCommandResult,
    { action: 'version-list' }
  >['items']
): string {
  if (items.length === 0) {
    return 'No Kubernetes versions are offered in this location.\n';
  }
  const table = buildTable({ head: ['ID', 'Version'] });
  for (const item of items) {
    table.push([String(item.id), item.version]);
  }
  return `${table.toString()}\n`;
}

function renderPlans(
  result: Extract<TirKubernetesCommandResult, { action: 'plan-list' }>
): string {
  if (result.items.length === 0) {
    return 'No Kubernetes plans are offered in this location.\n';
  }
  const table = buildTable({
    head: [
      'Name',
      'Series',
      'vCPU',
      'Memory',
      'GPU',
      'Hourly Plan ID',
      'Price/Hour',
      'Committed Options',
      'Free Nodes',
      'Available'
    ]
  });
  for (const item of result.items) {
    table.push([
      item.name,
      item.series,
      item.vcpu === null ? '' : String(item.vcpu),
      item.memory ?? '',
      formatGpu(item),
      item.hourly === null ? '' : String(item.hourly.plan_id),
      formatPrice(item),
      String(item.committed.length),
      item.available_nodes === null ? '-' : String(item.available_nodes),
      item.available ? 'yes' : 'no'
    ]);
  }
  const storage =
    result.storage === null
      ? 'Storage price is not listed.'
      : `Storage (volumes created in the cluster): ${result.storage.price ?? '-'} ${result.storage.currency ?? ''} per GB per month`;
  return `${table.toString()}\nCommitted plan ids and prices are in --json.\n${storage}\n`;
}

function formatGpu(item: { gpu: TirKubernetesPlan['gpu'] }): string {
  if (item.gpu === null) {
    return '';
  }
  return item.gpu.count === null
    ? (item.gpu.type ?? '')
    : `${item.gpu.count}x ${item.gpu.type ?? ''}`.trim();
}

function formatPrice(item: {
  currency: string | null;
  hourly: { plan_id: number; price: number | null } | null;
}): string {
  if (item.hourly === null || item.hourly.price === null) {
    return '';
  }
  return `${item.hourly.price} ${item.currency ?? ''}`.trim();
}

function renderClusterList(items: TirKubernetesCluster[]): string {
  if (items.length === 0) {
    return `No Kubernetes clusters in this project and location. Create one with \`${formatTirCommand('kubernetes create')}\`.\n`;
  }
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Status',
      'Version',
      'Control Plane',
      'Workers',
      'Pools',
      'Created'
    ]
  });
  for (const item of items) {
    table.push([
      String(item.id),
      item.name,
      clusterStatus(item),
      item.version ?? '',
      String(item.control_plane_nodes),
      `${item.ready_worker_nodes}/${item.worker_nodes}`,
      String(item.node_pools.length),
      item.created_at ?? ''
    ]);
  }
  return `${table.toString()}\nNext: ${formatTirCommand('kubernetes get <clusterId>')}\n`;
}

function clusterStatus(cluster: TirKubernetesCluster): string {
  const failed = cluster.failed_node_pool_ids.length;
  return failed === 0
    ? cluster.status
    : `${cluster.status}, ${failed} pool${failed === 1 ? '' : 's'} failed`;
}

function renderCluster(cluster: TirKubernetesCluster): string {
  const lines = keyValues([
    ['ID', String(cluster.id)],
    ['Name', cluster.name],
    ['Status', clusterStatus(cluster)],
    ['Version', cluster.version ?? '-'],
    ['Location', cluster.location ?? '-'],
    ['VPC', formatVpc(cluster)],
    ['API endpoint', cluster.api_server_endpoint ?? '-'],
    ['Control plane', String(cluster.control_plane_nodes)],
    ['Workers', `${cluster.ready_worker_nodes}/${cluster.worker_nodes}`],
    ['Created', cluster.created_at ?? '-']
  ]);
  const pools = renderPoolTable(cluster.node_pools, cluster.id);
  const nodes = renderNodeTable(cluster);
  return `${lines}\n${pools}\n${nodes}`;
}

function formatVpc(cluster: TirKubernetesCluster): string {
  if (cluster.vpc === null) {
    return '-';
  }
  const subnet =
    cluster.vpc.subnet === null
      ? ''
      : ` (subnet ${cluster.vpc.subnet.name ?? cluster.vpc.subnet.id ?? '-'})`;
  return `${cluster.vpc.name ?? '-'} ${cluster.vpc.cidr ?? ''}${subnet}`.trim();
}

function renderNodeTable(cluster: TirKubernetesCluster): string {
  const nodes = cluster.nodes ?? [];
  if (nodes.length === 0) {
    return `Node list not available; see \`${formatTirCommand(`kubernetes metric list ${cluster.id}`)}\`.\n`;
  }
  const table = buildTable({
    head: ['Hostname', 'Role', 'Pool', 'State', 'IP']
  });
  for (const node of nodes) {
    table.push([
      node.hostname ?? '-',
      node.role,
      node.node_pool_id === null ? '-' : String(node.node_pool_id),
      node.state,
      node.ip ?? '-'
    ]);
  }
  return `${table.toString()}\n`;
}

function renderCreate(
  result: Extract<TirKubernetesCommandResult, { action: 'create' }>
): string {
  if (result.cancelled || result.items.length === 0) {
    return 'Creation cancelled; nothing was created.\n';
  }
  const cluster = result.items[0]!;
  const line = result.waited
    ? `Cluster ${cluster.id} (${cluster.name}) is ${cluster.status}.`
    : `Cluster ${cluster.id} (${cluster.name}) is queued. It takes 10 to 30 minutes to become ready.`;
  return [
    line,
    `Next: ${formatTirCommand(`kubernetes kubeconfig update ${cluster.id}`)}`,
    ''
  ].join('\n');
}

function renderKubeconfigUpdate(
  result: Extract<TirKubernetesCommandResult, { action: 'kubeconfig-update' }>
): string {
  if (result.cancelled) {
    return 'Update cancelled; the kubeconfig file was not changed.\n';
  }
  const switched =
    result.current_context === result.context &&
    result.current_context !== result.previous_context;
  const previous =
    result.previous_context === null
      ? ''
      : ` Previous context: ${result.previous_context}.`;
  return [
    `Saved context "${result.context}" to ${result.path}${switched ? ' and switched to it' : ''}.${previous}`,
    `Next: kubectl get nodes`,
    ''
  ].join('\n');
}

function renderPoolTable(
  pools: TirKubernetesNodePool[],
  clusterId: number
): string {
  if (pools.length === 0) {
    return `No node pools on cluster ${clusterId}.\n`;
  }
  const table = buildTable({
    head: [
      'ID',
      'Name',
      'Role',
      'Status',
      'Nodes',
      'Plan',
      'Billing',
      'Labels',
      'Taints'
    ]
  });
  for (const pool of pools) {
    table.push([
      String(pool.id),
      pool.name,
      pool.role,
      pool.status,
      pool.autoscaling === null
        ? `${pool.ready_nodes}/${pool.nodes}`
        : `auto ${pool.autoscaling.min_nodes}-${pool.autoscaling.max_nodes}`,
      pool.plan?.name ?? '-',
      pool.plan?.billing_type ?? '-',
      String(pool.labels.length),
      String(pool.taints.length)
    ]);
  }
  return `${table.toString()}\n`;
}

function renderPool(
  pool: TirKubernetesNodePool,
  nodes: Extract<
    TirKubernetesCommandResult,
    { action: 'node-pool-get' }
  >['nodes'],
  size: TirKubernetesNodePoolSize
): string {
  const lines = keyValues([
    ['ID', String(pool.id)],
    ['Name', pool.name],
    ['Role', pool.role],
    ['Status', pool.status],
    ['Nodes', `${pool.ready_nodes}/${pool.nodes}`],
    ['Plan', pool.plan?.name ?? '-'],
    ['Billing', pool.plan?.billing_type ?? '-'],
    [
      'Commitment',
      pool.commitment === null
        ? '-'
        : `${pool.commitment.post_commit_behavior ?? '-'} until ${pool.commitment.end_date ?? '-'}`
    ],
    [
      'Autoscaling',
      pool.autoscaling === null
        ? 'fixed'
        : `${pool.autoscaling.min_nodes} to ${pool.autoscaling.max_nodes}`
    ],
    ['Labels', formatLabels(pool)],
    ['Taints', formatTaints(pool)],
    ['Size', formatSize(size)]
  ]);
  const nodeTable =
    nodes.length === 0
      ? 'No nodes reported for this pool.\n'
      : renderNodesOfPool(nodes);
  return `${lines}\n${nodeTable}`;
}

function formatSize(size: TirKubernetesNodePoolSize): string {
  if (size.min_nodes === null && size.max_nodes === null) {
    return '-';
  }
  const targets = [
    size.cpu_target === null ? undefined : `cpu ${size.cpu_target}%`,
    size.memory_target === null ? undefined : `memory ${size.memory_target}%`
  ].filter((value): value is string => value !== undefined);
  return `${size.min_nodes ?? '-'}-${size.max_nodes ?? '-'}${targets.length === 0 ? '' : ` (${targets.join(', ')})`}`;
}

function renderNodesOfPool(
  nodes: Extract<
    TirKubernetesCommandResult,
    { action: 'node-pool-get' }
  >['nodes']
): string {
  const table = buildTable({
    head: ['ID', 'Hostname', 'State', 'Ready', 'IP']
  });
  for (const node of nodes) {
    table.push([
      String(node.id),
      node.hostname ?? '-',
      node.state,
      node.kubernetes_ready ? 'yes' : 'no',
      node.ip ?? '-'
    ]);
  }
  return `${table.toString()}\n`;
}

function formatLabels(pool: TirKubernetesNodePool): string {
  return pool.labels.length === 0
    ? '-'
    : pool.labels.map((label) => `${label.key}=${label.value}`).join(', ');
}

function formatTaints(pool: TirKubernetesNodePool): string {
  return pool.taints.length === 0
    ? '-'
    : pool.taints
        .map((taint) =>
          taint.value === ''
            ? `${taint.key}:${taint.effect}`
            : `${taint.key}=${taint.value}:${taint.effect}`
        )
        .join(', ');
}

function renderPoolCreate(
  result: Extract<TirKubernetesCommandResult, { action: 'node-pool-create' }>
): string {
  if (result.cancelled || result.items.length === 0) {
    return 'Creation cancelled; no pool was added.\n';
  }
  const pool = result.items[0]!;
  return `Added node pool ${pool.id} (${pool.name}) to cluster ${result.cluster_id}.\nNext: ${formatTirCommand(`kubernetes node-pool get ${result.cluster_id} ${pool.id}`)}\n`;
}

function renderPoolResize(
  result: Extract<TirKubernetesCommandResult, { action: 'node-pool-resize' }>
): string {
  if (result.cancelled) {
    return 'Resize cancelled; the pool was not changed.\n';
  }
  if (!result.changed) {
    return `Node pool ${result.node_pool_id} already has that size; nothing changed.\n`;
  }
  const size =
    result.item.autoscaling === null
      ? `${result.item.nodes} nodes`
      : `${result.item.autoscaling.min_nodes} to ${result.item.autoscaling.max_nodes} nodes`;
  return `Node pool ${result.node_pool_id} is set to ${size}.\n`;
}

function renderPoolUpdate(
  result: Extract<TirKubernetesCommandResult, { action: 'node-pool-update' }>
): string {
  if (result.cancelled) {
    return 'Update cancelled; the pool was not changed.\n';
  }
  if (!result.changed) {
    return `Node pool ${result.node_pool_id} already has that setting; nothing changed.\n`;
  }
  const what =
    result.change === 'convert'
      ? 'moved to a committed plan'
      : result.change === 'renewal'
        ? 'renewal updated'
        : 'labels and taints updated';
  return `Node pool ${result.node_pool_id} ${what}.\n`;
}

function renderLbIps(
  result: Extract<TirKubernetesCommandResult, { action: 'reserved-ip-list' }>
): string {
  const warning =
    result.pool_synced === false
      ? `The LoadBalancer IP pool is not synced${result.sync_error === null ? '' : `: ${result.sync_error}`}.\n`
      : '';
  if (result.items.length === 0) {
    return `${warning}No reserved IPs in the LoadBalancer pool. Attach one with \`${formatTirCommand(`kubernetes reserved-ip attach ${result.cluster_id} --reserved-ip-id <id>`)}\`.\n`;
  }
  const table = buildTable({ head: ['ID', 'IP', 'Status'] });
  for (const ip of result.items) {
    table.push([String(ip.id), ip.ip_address, ip.status]);
  }
  return `${warning}${table.toString()}\n`;
}

function renderIpChanges(
  verb: string,
  addresses: { id: number; ip_address: string }[],
  clusterId: number
): string {
  if (addresses.length === 0) {
    return `No reserved IPs were ${verb.toLowerCase()}.\n`;
  }
  return `${addresses
    .map(
      (ip) =>
        `${verb} ${ip.ip_address} ${verb === 'Attached' ? 'to' : 'from'} cluster ${clusterId}.`
    )
    .join('\n')}\n`;
}

function renderMetrics(
  result: Extract<TirKubernetesCommandResult, { action: 'metric-list' }>
): string {
  return result.node === undefined
    ? renderClusterMetrics(result)
    : renderNodeMetrics(result.node, result.series);
}

function renderNodeMetrics(
  node: NonNullable<
    Extract<TirKubernetesCommandResult, { action: 'metric-list' }>['node']
  >,
  series: Record<string, unknown> | undefined
): string {
  const lines = keyValues([
    ['Node', node.hostname],
    ['Role', node.role ?? '-'],
    ['State', node.state ?? '-'],
    ['CPU %', formatNumber(node.cpu_utilization ?? null)],
    ['Memory %', formatNumber(node.memory_utilization ?? null)],
    ['Disk %', formatNumber(node.disk_utilization ?? null)],
    ['GPU %', formatGpuPercent(node.gpu_metrics)],
    ['Load', formatNumber(node.load_average ?? null)],
    ['Uptime', node.uptime ?? '-']
  ]);
  const count = Object.keys(series ?? {}).length;
  return `${lines}\nSeries: ${count} metric${count === 1 ? '' : 's'} in --json.\n`;
}

function renderClusterMetrics(
  result: Extract<TirKubernetesCommandResult, { action: 'metric-list' }>
): string {
  const health = result.health;
  const summary = keyValues([
    [
      'Nodes',
      `${health.ready_nodes ?? '-'}/${health.total_nodes ?? '-'} ready`
    ],
    ['CPU', formatNumber(health.provisioned_cpu ?? null)],
    ['Memory', formatNumber(health.total_memory ?? null)],
    ['GPU', String(health.total_gpu ?? 0)],
    ['Disk', formatNumber(health.total_disk ?? null)]
  ]);
  if (result.items.length === 0) {
    return `${summary}\nNo nodes are reporting yet.\n`;
  }
  const table = buildTable({
    head: [
      'Node',
      'Role',
      'State',
      'CPU %',
      'Memory %',
      'Disk %',
      'GPU %',
      'Load',
      'Uptime'
    ]
  });
  for (const item of result.items) {
    table.push([
      item.hostname,
      item.role,
      item.state,
      formatNumber(item.cpu_utilization),
      formatNumber(item.memory_utilization),
      formatNumber(item.disk_utilization),
      formatGpuPercent(item.gpu_metrics),
      formatNumber(item.load_average),
      item.uptime ?? '-'
    ]);
  }
  return `${summary}\n${table.toString()}\n`;
}

function formatGpuPercent(
  metrics: Record<string, number | null> | null | undefined
): string {
  if (metrics === null || metrics === undefined) {
    return '-';
  }
  const value =
    metrics['gpu_utilization'] ??
    metrics['DCGM_FI_DEV_GPU_UTIL'] ??
    Object.values(metrics).find((entry) => entry !== null) ??
    null;
  return formatNumber(value ?? null);
}

function formatNumber(value: number | null): string {
  return value === null ? '-' : String(Math.round(value * 100) / 100);
}

function keyValues(pairs: [string, string][]): string {
  const table = buildTable({ head: ['Field', 'Value'] });
  for (const [field, value] of pairs) {
    table.push([field, value]);
  }
  return table.toString();
}

// Kept so a formatter test can reuse the same null rule.
export function metricValueLabel(item: TirKubernetesMetricNode): string {
  return formatNumber(item.cpu_utilization);
}
