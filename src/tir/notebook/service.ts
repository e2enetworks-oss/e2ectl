import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand, toTirStatus } from '../api.js';
import {
  parseMountFlag,
  type ParseMountOptions,
  type TirMount
} from '../mount.js';
import type { TirNotebookClient } from './client.js';
import type {
  TirNotebookApiItem,
  TirNotebookApiProgress,
  TirNotebookApiSku,
  TirNotebookApiSpecs,
  TirNotebookApiVpc,
  TirNotebookCommitted,
  TirNotebookItem,
  TirNotebookKind,
  TirNotebookPlan,
  TirNotebookProgress,
  TirNotebookVpc,
  TirPostCommitBehavior
} from './types.js';

// The notebook a command acts on, and where it was looked for.
export interface TirComputeRef {
  id: number;
  kind: TirNotebookKind;
  location: string;
  projectId: string;
}

export interface ReadComputeOptions {
  // stop still works on a container with an abuse flag.
  allowBlocked?: boolean;
  // VPC attach/detach is not blocked by the admin action lock.
  allowLocked?: boolean;
  // Start, stop, delete, SSH keys and security groups work in recovery mode.
  allowRecoveryMode?: boolean;
  // A write: refused on a locked or blocked notebook before any call.
  write?: boolean;
}

interface KindWords {
  // "container" or "VM", inside a sentence.
  noun: string;
  // The command group: "container" or "vm".
  product: string;
  // "Container" or "VM", at the start of a sentence.
  title: string;
}

const KIND_WORDS: Record<TirNotebookKind, KindWords> = {
  container: { noun: 'container', product: 'container', title: 'Container' },
  vm: { noun: 'VM', product: 'vm', title: 'VM' }
};

// Every container and VM command reads its notebook here first, in the
// current project and location, and checks in one order: not found, the
// other kind, locked by E2E, abuse flag (writes other than stop), recovery
// mode (VM writes). Commands then check their own preconditions.
export async function readCompute(
  client: TirNotebookClient,
  ref: TirComputeRef,
  options: ReadComputeOptions = {}
): Promise<TirNotebookApiItem> {
  let notebook: TirNotebookApiItem;
  try {
    notebook = await client.getNotebook(ref.id);
  } catch (error: unknown) {
    if (error instanceof AppError && error.httpStatus === 404) {
      throw computeNotFoundError(ref, error);
    }
    throw error;
  }

  assertKind(notebook, ref);
  if (options.write === true) {
    assertWritable(notebook, ref, options);
  }
  return notebook;
}

export function computeNotFoundError(
  ref: TirComputeRef,
  cause?: AppError
): CliError {
  const words = KIND_WORDS[ref.kind];
  return new CliError(
    `${words.title} ${ref.id} was not found in project ${ref.projectId} (${ref.location}).`,
    {
      cause,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`${words.product} list`)}\`.`
    }
  );
}

function assertKind(notebook: TirNotebookApiItem, ref: TirComputeRef): void {
  // A missing kind is a container, as the API defaults it.
  const kind: TirNotebookKind = notebook.kind === 'vm' ? 'vm' : 'container';
  if (kind === ref.kind) {
    return;
  }

  const actual = KIND_WORDS[kind];
  throw new CliError(
    kind === 'vm'
      ? `${ref.id} is a TIR virtual machine, not a container.`
      : `${ref.id} is a TIR container, not a VM.`,
    {
      code: kind === 'vm' ? 'TIR_IS_VM' : 'TIR_IS_CONTAINER',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`${actual.product} get ${ref.id}`)}\`.`
    }
  );
}

function assertWritable(
  notebook: TirNotebookApiItem,
  ref: TirComputeRef,
  options: ReadComputeOptions
): void {
  const words = KIND_WORDS[ref.kind];
  if (notebook.is_actions_disabled === true && options.allowLocked !== true) {
    throw new CliError(
      `Actions on ${words.noun} ${ref.id} are locked by E2E Networks.`,
      {
        code: 'TIR_LOCKED',
        exitCode: EXIT_CODES.general,
        suggestion: 'Contact E2E support.'
      }
    );
  }
  if (notebook.is_internet_blocked === true && options.allowBlocked !== true) {
    throw new CliError(
      `${words.title} ${ref.id} is blocked by an abuse flag.`,
      {
        code: 'TIR_BLOCKED',
        exitCode: EXIT_CODES.general,
        suggestion: `Only stop works on this ${words.noun}. Contact E2E support.`
      }
    );
  }
  if (
    ref.kind === 'vm' &&
    notebook.rescue_mode === true &&
    options.allowRecoveryMode !== true
  ) {
    throw new CliError(`VM ${ref.id} is in recovery mode.`, {
      code: 'TIR_VM_RECOVERY_MODE',
      exitCode: EXIT_CODES.general,
      suggestion: 'Contact support to turn it off.'
    });
  }
}

// Paths a notebook keeps for itself, on top of the shared mount rules.
const RESERVED_MOUNT_PATHS = ['/mnt/local', '/home/jovyan'];

// --sfs-id and --pfs-id on a container or VM: "<id>[:<path>]" with the
// notebook's default path, never /datasets (or below), /mnt/local or
// /home/jovyan.
export function parseNotebookMountFlag(
  value: string,
  options: Required<ParseMountOptions>
): TirMount {
  const mount = parseMountFlag(value, options);
  if (
    mount.path === '/datasets' ||
    mount.path.startsWith('/datasets/') ||
    RESERVED_MOUNT_PATHS.includes(mount.path)
  ) {
    throw new CliError(
      `Mount path "${mount.path}" is not allowed. Use an absolute path like /mnt/data.`,
      {
        code: 'INVALID_MOUNT_PATH',
        exitCode: EXIT_CODES.usage,
        suggestion:
          '/datasets and paths below it, /mnt/local and /home/jovyan are kept for the container.'
      }
    );
  }
  return mount;
}

const POST_COMMIT_BEHAVIORS: Record<string, TirPostCommitBehavior> = {
  auto_renew: 'auto-renew',
  auto_terminate: 'delete',
  convert_to_hourly_billing: 'hourly'
};

// The API's end-of-term value for each --post-commit-behavior choice.
export const TIR_COMMITTED_POLICIES: Record<TirPostCommitBehavior, string> = {
  'auto-renew': 'auto_renew',
  delete: 'auto_terminate',
  hourly: 'convert_to_hourly_billing'
};

// The one container and VM object. Owner fields are never read.
export function toTirNotebookItem(raw: TirNotebookApiItem): TirNotebookItem {
  const status = toTirStatus(raw.status);
  const reservedIps = raw.reserve_ip ?? [];
  const vpcIps = raw.vpc_ips ?? [];
  const publicIp = emptyToNull(raw.public_ip);

  return {
    actions_locked: raw.is_actions_disabled === true,
    add_ons: Object.entries(raw.add_ons ?? {}).map(([name, url]) => ({
      name,
      url
    })),
    app_url:
      status === 'ready' && raw.app !== null && raw.app !== undefined
        ? emptyToNull(raw.app_url)
        : null,
    committed: toCommitted(raw),
    created_at: raw.created_at ?? null,
    disk_free_gb: raw.free_disk_size_in_gb ?? null,
    disk_size_gb: raw.disk_size_in_gb ?? null,
    egress_ip: emptyToNull(raw.egress_gateway_ip),
    id: raw.id,
    image: toImage(raw),
    internet_blocked: raw.is_internet_blocked === true,
    launch_flow: emptyToNull(raw.launch_flow),
    local_storage_gb: raw.node_local_storage ?? 0,
    location: raw.location ?? null,
    name: raw.name,
    plan: toPlan(raw.sku_details, raw.is_spot_instance === true),
    private_ip: emptyToNull(raw.vpc_private_ip),
    progress: toProgress(raw.progress),
    public_ip: publicIp,
    recovery_mode: raw.rescue_mode === true,
    reserved_ips: reservedIps.map(toAddress),
    ssh: toSsh(raw, status, publicIp),
    ssh_keys: (raw.ssh_keys ?? []).map((key) => ({
      id: key.pk,
      label: key.label
    })),
    startup_scripts: (raw.init_scripts ?? []).map((script) => ({
      id: script.id,
      name: script.name
    })),
    status,
    updated_at: raw.updated_at ?? null,
    vpc: toVpc(raw.tir_vpc),
    vpc_ips: vpcIps.map(toAddress)
  };
}

function toProgress(
  raw: TirNotebookApiProgress | null | undefined
): TirNotebookProgress | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return {
    can_relaunch: raw.can_relaunch === true,
    message: raw.message ?? null,
    percent: raw.percent ?? null,
    reason: raw.reason ?? null,
    stage:
      raw.stage === null || raw.stage === undefined
        ? null
        : toTirStatus(raw.stage)
  };
}

function toVpc(
  raw: TirNotebookApiVpc | null | undefined
): TirNotebookVpc | null {
  if (
    raw === null ||
    raw === undefined ||
    raw.vpc_id === null ||
    raw.vpc_id === undefined
  ) {
    return null;
  }
  return {
    id: raw.vpc_id,
    name: raw.vpc_name ?? null,
    status: toTirStatus(raw.status ?? '')
  };
}

function toAddress(address: { id: number; ip_address: string }): {
  id: number;
  ip_address: string;
} {
  return { id: address.id, ip_address: address.ip_address };
}

function toImage(raw: TirNotebookApiItem): TirNotebookItem['image'] {
  const registryId =
    raw.e2e_registry_id === null || raw.e2e_registry_id === undefined
      ? null
      : Number(raw.e2e_registry_id);
  return {
    app: raw.app?.name ?? null,
    name: raw.image_details?.name ?? null,
    registry_id: Number.isInteger(registryId) ? registryId : null,
    type: raw.image_type ?? null,
    url: emptyToNull(raw.e2e_registry_image_url),
    version: raw.image_details?.version ?? null,
    version_id: raw.image_details?.version_id ?? null
  };
}

function toPlan(
  sku: TirNotebookApiSku | null | undefined,
  spot: boolean
): TirNotebookPlan {
  const specs = sku?.specs ?? {};
  const price = sku?.plan;
  return {
    billing_type: price?.sku_type ?? null,
    gpu: toGpu(specs),
    memory_gb: specs.memory ?? null,
    name: specs.name ?? null,
    plan_id: price?.sku_item_price_id ?? null,
    series: specs.series ?? null,
    spot,
    vcpu: specs.cpu ?? null
  };
}

function toGpu(specs: TirNotebookApiSpecs): TirNotebookPlan['gpu'] {
  const count = specs.gpu ?? 0;
  return count > 0
    ? {
        count,
        memory_gb: specs.gpu_memory ?? null,
        type: specs.gpu_card_type ?? null
      }
    : null;
}

function toCommitted(raw: TirNotebookApiItem): TirNotebookCommitted | null {
  const info = raw.committed_info;
  if (
    info === null ||
    info === undefined ||
    raw.sku_details?.plan?.sku_type !== 'committed'
  ) {
    return null;
  }
  return {
    ends_at: info.end_date ?? null,
    next_plan_id: info.next_sku_item_price?.plan?.sku_item_price_id ?? null,
    post_commit_behavior:
      POST_COMMIT_BEHAVIORS[info.updation_policy ?? ''] ?? null
  };
}

// The SSH command shows only when it would work: SSH on, the notebook
// running, and an address to reach (public, then reserved, then VPC).
function toSsh(
  raw: TirNotebookApiItem,
  status: string,
  publicIp: string | null
): TirNotebookItem['ssh'] {
  const enabled = raw.is_ssh_enabled === true;
  const host =
    publicIp ??
    raw.reserve_ip?.[0]?.ip_address ??
    raw.vpc_ips?.[0]?.ip_address ??
    null;
  return {
    command:
      enabled && status === 'ready' && host !== null
        ? `ssh root@${host}`
        : null,
    enabled,
    host,
    user: 'root'
  };
}

function emptyToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === ''
    ? null
    : value;
}

// Storage included in the plan price, also the default size: 200 GB with a
// whole GPU, 30 GB on CPU and MIG plans.
const GPU_FREE_DISK_GB = 200;
const CPU_FREE_DISK_GB = 30;

export function freeDiskForGpus(gpus: number): number {
  return gpus > 0 ? GPU_FREE_DISK_GB : CPU_FREE_DISK_GB;
}

// The included storage of a notebook read from the API. The reply normally
// carries free_disk_size_in_gb; older replies are derived from the plan specs.
export function freeDiskForItem(raw: TirNotebookApiItem): number | undefined {
  const free = raw.free_disk_size_in_gb;
  if (free !== null && free !== undefined) {
    return free;
  }
  const specs = raw.sku_details?.specs;
  if (specs === null || specs === undefined) {
    return undefined;
  }
  return freeDiskForGpus(specs.series === 'MIG' ? 0 : (specs.gpu ?? 0));
}

// What a disk resize has to say, on a container and on a VM.
export function diskResizeWarnings(
  raw: TirNotebookApiItem,
  noun: 'container' | 'VM'
): string[] {
  const free = freeDiskForItem(raw);
  return [
    `The new size can take a few minutes to show inside the ${noun}.`,
    free === undefined
      ? "Storage above the plan's included size is billed per GB per 720-hour month."
      : `Storage above the ${free} GB included with this plan is billed per GB per 720-hour month.`
  ];
}

const STATUS_LABELS: Record<string, string> = {
  ready: 'Running',
  terminating: 'Stopping'
};

// The words the console shows for a notebook status, for human tables:
// ready is Running, terminating is Stopping, the rest title-cased.
export function tirNotebookStatusLabel(status: string): string {
  return (
    STATUS_LABELS[status] ??
    status
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  );
}
