// API rows to CLI output. Every output object is built field by field from
// an allow-list: created_by, auto_repair, optimal_rack, key text and the
// other internal fields never reach a table or --json.
import { formatApiMemory, parseApiCount, toTirStatus } from '../api.js';
import { toTirImageItems } from '../image/index.js';
import { toTirPlanItem, type TirPlanApiItem } from '../plan/index.js';
import type {
  TirPostCommitBehavior,
  TirTrainingClusterApiImage,
  TirTrainingClusterApiItem,
  TirTrainingClusterApiPrice,
  TirTrainingClusterApiSpecs,
  TirTrainingClusterApiJobs,
  TirTrainingClusterApiMonitoring,
  TirTrainingClusterApiStorage,
  TirTrainingClusterImageItem,
  TirTrainingClusterItem,
  TirTrainingClusterJobItem,
  TirTrainingClusterNodeItem,
  TirTrainingClusterPlanItem,
  TirTrainingClusterStorageItem,
  TirTrainingClusterStorageType
} from './types.js';

export const POLICY_TO_API: Record<TirPostCommitBehavior, string> = {
  'auto-renew': 'auto_renew',
  delete: 'auto_terminate',
  hourly: 'convert_to_hourly_billing'
};

const POLICY_FROM_API: Record<string, TirPostCommitBehavior> = {
  auto_renew: 'auto-renew',
  auto_terminate: 'delete',
  convert_to_hourly_billing: 'hourly'
};

// The billing type of a cluster on a private cluster.
export const PRIVATE_CLUSTER_BILLING = 'private-cluster';

// Jobs the platform runs to check GPUs are named hc-<run>-<node>.
const HEALTH_CHECK_JOB_NAME = /^hc-\d+-\d+$/;

// The console's label for a normalized status: "initializing_worker_nodes"
// gives "Initializing Worker Nodes".
export function statusLabel(status: string | null): string {
  if (status === null || status === '') {
    return '';
  }

  return status
    .split('_')
    .map((word) =>
      word === '' ? word : word[0]!.toUpperCase() + word.slice(1)
    )
    .join(' ');
}

export function toClusterItem(
  cluster: TirTrainingClusterApiItem
): TirTrainingClusterItem {
  return {
    billing: toBilling(cluster),
    created_at: cluster.created_at ?? null,
    id: cluster.id,
    image: toImage(cluster.image_version),
    name: cluster.name,
    nodes: cluster.no_of_nodes ?? null,
    plan: toPlan(cluster.sku_details?.specs ?? {}),
    private_cluster_name: cluster.private_cloud_name ?? null,
    status: toTirStatus(cluster.status),
    workers: {
      ready: cluster.workers?.ready ?? 0,
      total: cluster.workers?.total ?? cluster.no_of_nodes ?? 0
    }
  };
}

function toBilling(
  cluster: TirTrainingClusterApiItem
): TirTrainingClusterItem['billing'] {
  // The plan in the reply is then the private cluster's own.
  if (typeof cluster.private_cloud_id === 'number') {
    return {
      billing_type: PRIVATE_CLUSTER_BILLING,
      committed_days: null,
      committed_until: null,
      currency: null,
      plan_id: null,
      post_commit_behavior: null,
      unit_price: null
    };
  }

  const price: Partial<TirTrainingClusterApiPrice> =
    cluster.sku_details?.plan ?? {};
  const info = cluster.committed_info ?? {};

  return {
    billing_type: price.sku_type ?? null,
    committed_days:
      price.sku_type === 'committed' ? (price.committed_days ?? null) : null,
    committed_until: info.end_date ?? null,
    currency: price.currency ?? null,
    plan_id: price.sku_item_price_id ?? null,
    post_commit_behavior: POLICY_FROM_API[info.updation_policy ?? ''] ?? null,
    unit_price: price.unit_price ?? null
  };
}

function toImage(
  version: TirTrainingClusterApiItem['image_version']
): TirTrainingClusterItem['image'] {
  return version === undefined || version === null
    ? null
    : {
        name: version.name ?? null,
        version: version.version ?? null,
        version_id: version.id
      };
}

function toPlan(
  specs: TirTrainingClusterApiSpecs
): TirTrainingClusterItem['plan'] {
  return {
    gpu:
      specs.gpu_card_type === undefined || specs.gpu_card_type === null
        ? null
        : {
            count: parseApiCount(specs.gpu),
            memory: formatApiMemory(specs.gpu_memory),
            type: specs.gpu_card_type
          },
    memory: formatApiMemory(specs.memory),
    name: specs.name ?? null,
    vcpu: parseApiCount(specs.cpu)
  };
}

// get and create --wait add how to connect and which keys are on it (id and
// label only, never the key text).
export function toClusterDetailItem(
  cluster: TirTrainingClusterApiItem
): TirTrainingClusterItem {
  const publicIp = blankToNull(cluster.ssh_public_ip);
  const reservedIps = (cluster.reserve_ip ?? [])
    .map((ip) => blankToNull(ip.ip_address))
    .filter((ip): ip is string => ip !== null);
  const vpcIp = blankToNull(cluster.tir_vpc_ip);
  const addresses = [publicIp, ...reservedIps, vpcIp].filter(
    (ip): ip is string => ip !== null
  );

  return {
    ...toClusterItem(cluster),
    ssh: {
      commands: [...new Set(addresses)].map((ip) => `ssh root@${ip}`),
      public_ip: publicIp,
      reserved_ips: reservedIps,
      vpc_ip: vpcIp
    },
    ssh_keys: (cluster.ssh_keys ?? []).map((key) => ({
      id: key.pk,
      label: key.label ?? ''
    }))
  };
}

// Training clusters are offered on GPU plans only.
export function toPlanItems(
  plans: TirPlanApiItem[]
): TirTrainingClusterPlanItem[] {
  return plans.filter(isGpuPlan).map((plan) => toTirPlanItem(plan));
}

export function isGpuPlan(plan: TirPlanApiItem): boolean {
  return plan.series?.toUpperCase() !== 'CPU';
}

// Internal images and versions are never shown.
export function toImageItems(
  images: TirTrainingClusterApiImage[]
): TirTrainingClusterImageItem[] {
  return images.flatMap((image) =>
    toTirImageItems(image).map((version) => ({
      description: version.description,
      image_id: version.image_id,
      image_name: version.image_name,
      version: version.version,
      version_id: version.version_id
    }))
  );
}

// node_status lists nodes; gpu_current_metrics keys them by alias. A node
// with no metrics has no XID errors.
export function toNodeItems(
  monitoring: TirTrainingClusterApiMonitoring
): TirTrainingClusterNodeItem[] {
  const metrics = monitoring.gpu_current_metrics?.nodes ?? {};

  return (monitoring.node_status?.nodes ?? []).map((node) => ({
    gpu: {
      available: node.available_gpu ?? null,
      total: node.total_gpu ?? null
    },
    name: node.node_name,
    slurm_name: blankToNull(node.slurm_node_name),
    state: node.state ?? null,
    status:
      node.status === undefined || node.status === null
        ? null
        : toTirStatus(node.status),
    xid_errors: Object.entries(metrics[node.node_name]?.gpus ?? {})
      .map(([gpu, values]) => ({
        code: values.DCGM_FI_DEV_XID_ERRORS?.error_code ?? 0,
        gpu,
        message: values.DCGM_FI_DEV_XID_ERRORS?.error_msg ?? ''
      }))
      .filter((xid) => xid.code !== 0)
  }));
}

export function toJobItems(
  jobs: TirTrainingClusterApiJobs
): TirTrainingClusterJobItem[] {
  return (jobs.jobs ?? []).map((job) => ({
    gpus: job.gpus ?? null,
    job_id: job.job_id,
    name: job.job_name ?? '',
    nodes: job.nodes ?? null,
    partition: job.partition ?? null,
    platform_health_check: HEALTH_CHECK_JOB_NAME.test(job.job_name ?? ''),
    priority: job.priority ?? null,
    run_time: job.run_time ?? null,
    state: job.state ?? null,
    time_limit: job.time_limit ?? null,
    user: job.user ?? null
  }));
}

export function toStorageItem(
  row: TirTrainingClusterApiStorage,
  type: TirTrainingClusterStorageType
): TirTrainingClusterStorageItem {
  return {
    holds_login_homes: row.is_persistent_storage === true,
    id: row.id,
    mount_path: row.mount_path ?? null,
    name: row.name,
    // Datasets are always mounted read-only.
    read_only: type === 'dataset'
  };
}

function blankToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === ''
    ? null
    : value.trim();
}
