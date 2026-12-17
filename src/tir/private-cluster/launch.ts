// Container, VM and endpoint creates on a private cluster. As in the
// console, such a create picks no plan: it sends the project's slice of the
// cluster as private_cloud_id and the resources as custom_sku, and the
// cluster's plan covers the compute, so it is not billed per hour.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId
} from '../../core/normalize.js';
import { formatTirCommand } from '../api.js';
import type { TirPlanClient, TirPlanQuery } from '../plan/index.js';
import type { TirPrivateClusterClient } from './client.js';
import { resolveTirPrivateClusterReference } from './service.js';
import type { TirPrivateClusterReference } from './types.js';

export interface TirPrivateClusterLaunchOptions {
  cpu?: string | undefined;
  gpu?: string | undefined;
  memory?: string | undefined;
  privateClusterId?: string | undefined;
}

export interface TirPrivateClusterLaunchFlags {
  cpu: number;
  gpu: number;
  memory: number;
  privateClusterId: number;
}

export interface TirPrivateClusterLaunch {
  body: {
    cluster_type: 'private-cluster';
    custom_sku: { cpu: number; gpu: number; memory: number; type: 'custom' };
    private_cloud_id: number;
  };
  reference: TirPrivateClusterReference;
}

// The free capacity one resource can take, from the plan list asked with
// private_cloud_id.
interface Capacity {
  max_available_cpu?: number;
  max_available_gpu?: number;
  max_available_memory?: number;
}

// undefined without --private-cluster-id. Checks the flags only; nothing is
// looked up.
export function readTirPrivateClusterLaunchFlags(
  options: TirPrivateClusterLaunchOptions
): TirPrivateClusterLaunchFlags | undefined {
  if (options.privateClusterId === undefined) {
    const stray = (['cpu', 'memory', 'gpu'] as const).find(
      (key) => options[key] !== undefined
    );
    if (stray !== undefined) {
      throw usage(
        `--${stray} is for a create on a private cluster.`,
        'Add --private-cluster-id <id>, or leave it out and pick a plan with --plan-id.'
      );
    }
    return undefined;
  }
  if (options.cpu === undefined || options.memory === undefined) {
    throw usage(
      'A create on a private cluster needs --cpu and --memory.',
      'Pass --cpu <n> --memory <GB>, and --gpu <n> for GPUs.'
    );
  }

  return {
    cpu: normalizeMinimumInteger(options.cpu, 'CPU cores', '--cpu', 1),
    gpu:
      options.gpu === undefined
        ? 0
        : normalizeMinimumInteger(options.gpu, 'GPUs', '--gpu', 0),
    memory: normalizeMinimumInteger(options.memory, 'Memory', '--memory', 1),
    privateClusterId: normalizePositiveId(
      options.privateClusterId,
      'Private cluster ID',
      '--private-cluster-id'
    )
  };
}

// Plan and billing flags do not apply on a private cluster.
export function assertNoPlanOnPrivateCluster(
  options: {
    billingType?: string | undefined;
    committedPlanId?: string | undefined;
    planId?: string | undefined;
    postCommitBehavior?: string | undefined;
  },
  suggestion = 'Give the resources with --cpu, --memory and --gpu instead.'
): void {
  const flag =
    options.planId !== undefined
      ? '--plan-id'
      : options.billingType === 'committed'
        ? '--billing-type committed'
        : options.committedPlanId !== undefined
          ? '--committed-plan-id'
          : options.postCommitBehavior !== undefined
            ? '--post-commit-behavior'
            : undefined;
  if (flag !== undefined) {
    throw usage(
      `${flag} does not go with --private-cluster-id: the cluster's plan covers the compute.`,
      suggestion
    );
  }
}

// The project's slice of the cluster, checked against what it has free.
export async function resolveTirPrivateClusterLaunch(
  clients: { plan: TirPlanClient; privateCluster: TirPrivateClusterClient },
  flags: TirPrivateClusterLaunchFlags,
  planQuery: TirPlanQuery,
  context: { location?: string | undefined; projectId?: string | undefined }
): Promise<TirPrivateClusterLaunch> {
  const reference = await resolveTirPrivateClusterReference(
    clients.privateCluster,
    flags.privateClusterId,
    context
  );
  const groups = (await clients.plan.listPlans({
    ...planQuery,
    privateCloudId: reference.private_cloud_id
  })) as Record<string, unknown>;
  assertFits(flags, groups.private_cloud_details as Capacity | undefined);

  return {
    body: {
      cluster_type: 'private-cluster',
      custom_sku: {
        cpu: flags.cpu,
        gpu: flags.gpu,
        memory: flags.memory,
        type: 'custom'
      },
      private_cloud_id: reference.private_cloud_id
    },
    reference
  };
}

// What is and is not billed, for the create's warnings. disk names a disk
// that is still billed past its free size.
export function describeTirPrivateClusterBilling(
  launch: Pick<TirPrivateClusterLaunch, 'reference'>,
  what: string,
  disk?: { label: string; freeGb: number }
): string {
  const { private_cluster_id: id, private_cluster_name: name } =
    launch.reference;
  const cluster = name === null ? `${id}` : `${id} (${name})`;
  const billed =
    disk === undefined
      ? ''
      : ` ${disk.label} beyond the free ${disk.freeGb} GB is still billed.`;
  return `${what} runs on private cluster ${cluster}, whose plan covers the compute: it is not billed per hour.${billed}`;
}

function assertFits(
  flags: TirPrivateClusterLaunchFlags,
  capacity: Capacity | undefined
): void {
  if (capacity === undefined || capacity === null) {
    return;
  }
  const cpu = capacity.max_available_cpu;
  const gpu = capacity.max_available_gpu;
  const memory = capacity.max_available_memory;
  if (
    (cpu === undefined || flags.cpu <= cpu) &&
    (gpu === undefined || flags.gpu <= gpu) &&
    (memory === undefined || flags.memory <= memory)
  ) {
    return;
  }
  throw new CliError(
    `Private cluster ${flags.privateClusterId} has room for at most ${cpu ?? '?'} CPU cores, ${gpu ?? '?'} GPUs and ${memory ?? '?'} GB of memory in one workload in this project right now.`,
    {
      code: 'TIR_PRIVATE_CLUSTER_FULL',
      exitCode: EXIT_CODES.general,
      suggestion: `Ask for less with --cpu, --gpu and --memory, free capacity on the cluster, or check \`${formatTirCommand(`private-cluster get ${flags.privateClusterId}`)}\`.`
    }
  );
}

function usage(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}
