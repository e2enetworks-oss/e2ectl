// Everything VM create checks and looks up before it sends the create:
// flags first, then the lookups in parallel.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { formatTirCommand, toTirStatus } from '../api.js';
import type { TirDatasetApiItem, TirDatasetClient } from '../dataset/index.js';
import {
  freeDiskForGpus,
  type TirNotebookCreateRequest
} from '../notebook/index.js';
import type { TirPlanItem } from '../plan/index.js';
import {
  assertNoPlanOnPrivateCluster,
  describeTirPrivateClusterBilling,
  readTirPrivateClusterLaunchFlags,
  resolveTirPrivateClusterLaunch,
  type TirPrivateClusterLaunch,
  type TirPrivateClusterLaunchFlags
} from '../private-cluster/index.js';
import { assertUsableReservedIp } from '../reserved-ip/index.js';
import {
  findSshGroup,
  type TirSecurityGroupClient
} from '../security-group/index.js';
import { resolveSshKeys } from '../ssh-key/index.js';
import type { TirImageApiVersion, TirImageClient } from '../image/index.js';
import {
  getSnapshotLaunchSource,
  type TirVmSnapshotLaunchSource
} from '../vm-snapshot/index.js';
import { getVpc, type TirVpcItem } from '../vpc/index.js';
import {
  assertCountNameFits,
  chargeQuestion,
  committedPlanRequest,
  findCommittedPrice,
  findHourlyPlan,
  findVmImageVersion,
  freeDiskFor,
  listVmPlans,
  normalizeBilling,
  normalizeVmCount,
  normalizeVmDisk,
  normalizeVmName,
  usageError,
  vmError,
  type NormalizedBilling
} from './checks.js';
import type {
  TirVmBilling,
  TirVmCreateOptions,
  TirVmRuntime
} from './types.js';

// The create body, plus the snapshot a VM's disk is cloned from.
type VmCreateBody = TirNotebookCreateRequest & { snapshot_id?: number };

export interface PreparedVmCreate {
  billing: TirVmBilling | undefined;
  body: VmCreateBody;
  question: string | undefined;
  // Set when the project's SSH group was picked for the caller.
  securityGroupId: number | undefined;
  warnings: string[];
}

interface CreateFlags {
  billing: NormalizedBilling | undefined;
  // Set with --private-cluster-id, which takes the place of a plan.
  cluster: TirPrivateClusterLaunchFlags | undefined;
  count: number;
  datasetIds: number[];
  disk: number | undefined;
  imageVersionId: number | undefined;
  name: string;
  planId: number;
  reservedIpId: number | undefined;
  securityGroupId: number | undefined;
  snapshotId: number | undefined;
  sshKeyIds: number[];
  startupScriptIds: number[];
  vpcId: number | undefined;
}

interface SecurityGroupChoice {
  defaulted: boolean;
  id: number | undefined;
  warning: string | undefined;
}

interface CreateLookups {
  cluster: TirPrivateClusterLaunch | undefined;
  imageVersion: number;
  snapshot: TirVmSnapshotLaunchSource | undefined;
  keys: string[];
  plans: TirPlanItem[];
  securityGroup: SecurityGroupChoice;
  vpc: { item: TirVpcItem; subnet_id: number | null } | undefined;
}

export async function prepareCreate(
  runtime: TirVmRuntime,
  credentials: ResolvedTirCredentials,
  flags: CreateFlags
): Promise<PreparedVmCreate> {
  const lookups = await lookUp(runtime, credentials, flags);
  if (lookups.cluster !== undefined) {
    return prepareClusterCreate(flags, lookups, lookups.cluster);
  }
  const plan = findHourlyPlan(
    lookups.plans,
    flags.planId,
    lookups.imageVersion
  );
  const committed =
    flags.billing === undefined
      ? undefined
      : findCommittedPrice(
          plan,
          flags.billing.committedPlanId ?? 0,
          flags.billing.postCommitBehavior
        );
  checkVpc(flags, lookups.vpc);

  return {
    billing:
      committed === undefined
        ? undefined
        : {
            billing_type: 'committed',
            committed_plan_id: committed.committedPlanId,
            post_commit_behavior: committed.postCommitBehavior
          },
    body: buildBody(
      flags,
      lookups,
      committed === undefined
        ? { sku_item_price_id: flags.planId }
        : committedPlanRequest(committed),
      freeDiskFor(plan)
    ),
    question:
      committed === undefined
        ? undefined
        : chargeQuestion(plan, committed, flags.count),
    securityGroupId: lookups.securityGroup.defaulted
      ? lookups.securityGroup.id
      : undefined,
    warnings: collectWarnings(lookups)
  };
}

// On a private cluster: no plan and no commitment.
function prepareClusterCreate(
  flags: CreateFlags,
  lookups: CreateLookups,
  cluster: TirPrivateClusterLaunch
): PreparedVmCreate {
  checkVpc(flags, lookups.vpc);
  const freeDisk = freeDiskForGpus(cluster.body.custom_sku.gpu);
  return {
    billing: undefined,
    body: buildBody(flags, lookups, cluster.body, freeDisk),
    question: undefined,
    securityGroupId: lookups.securityGroup.defaulted
      ? lookups.securityGroup.id
      : undefined,
    warnings: [
      ...collectWarnings(lookups),
      describeTirPrivateClusterBilling(
        cluster,
        flags.count > 1 ? 'Each VM' : 'The VM',
        { freeGb: freeDisk, label: 'Its disk' }
      )
    ]
  };
}

export function readCreateFlags(options: TirVmCreateOptions): CreateFlags {
  const count = normalizeVmCount(options.count);
  const datasetIds = normalizePositiveIds(
    options.datasetId ?? [],
    'Dataset ID',
    '--dataset-id'
  );
  const reservedIpId = optionalId(
    options.reservedIpId,
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  if (count > 1 && (reservedIpId !== undefined || datasetIds.length > 0)) {
    throw usageError(
      'A batch create cannot take --reserved-ip-id or --dataset-id.',
      'Launch one VM with either flag, or launch several without them.'
    );
  }
  const name = normalizeVmName(options.name);
  assertCountNameFits(name, count);
  if (
    options.imageVersionId === undefined &&
    options.snapshotId === undefined
  ) {
    throw usageError(
      'Give `--image-version-id` or `--snapshot-id`.',
      `Pick an image version from \`${formatTirCommand('vm image list')}\`, or a ready snapshot from \`${formatTirCommand('vm snapshot list')}\`.`
    );
  }

  const cluster = readTirPrivateClusterLaunchFlags(options);
  if (cluster !== undefined) {
    assertNoPlanOnPrivateCluster(options);
  } else if (options.planId === undefined) {
    throw usageError(
      'Pick a plan with --plan-id.',
      `Find one with \`${formatTirCommand('vm plan list')}\`, or launch on a private cluster with --private-cluster-id, --cpu and --memory.`
    );
  }

  return {
    billing: cluster === undefined ? normalizeBilling(options) : undefined,
    cluster,
    count,
    datasetIds,
    disk:
      options.disk === undefined ? undefined : normalizeVmDisk(options.disk),
    imageVersionId: optionalId(
      options.imageVersionId,
      'Image version ID',
      '--image-version-id'
    ),
    name,
    planId:
      options.planId === undefined
        ? 0
        : normalizePositiveId(options.planId, 'Plan ID', '--plan-id'),
    reservedIpId,
    securityGroupId: optionalId(
      options.securityGroupId,
      'Security group ID',
      '--security-group-id'
    ),
    snapshotId: optionalId(options.snapshotId, 'Snapshot ID', '--snapshot-id'),
    sshKeyIds: normalizePositiveIds(
      options.sshKeyId ?? [],
      'SSH key ID',
      '--ssh-key-id'
    ),
    startupScriptIds: normalizePositiveIds(
      options.startupScriptId ?? [],
      'Startup script ID',
      '--startup-script-id'
    ),
    vpcId: optionalId(options.vpcId, 'VPC ID', '--vpc-id')
  };
}

function optionalId(
  value: string | undefined,
  label: string,
  flag: string
): number | undefined {
  return value === undefined
    ? undefined
    : normalizePositiveId(value, label, flag);
}

async function lookUp(
  runtime: TirVmRuntime,
  credentials: ResolvedTirCredentials,
  flags: CreateFlags
): Promise<CreateLookups> {
  if (flags.sshKeyIds.length === 0) {
    throw usageError(
      'A VM needs an SSH key: pass --ssh-key-id <id>.',
      `Add one with \`${formatTirCommand('ssh-key create --name <name> --public-key-file <path>')}\` if \`${formatTirCommand('ssh-key list')}\` is empty.`
    );
  }
  const snapshot =
    flags.snapshotId === undefined
      ? undefined
      : await getSnapshotLaunchSource(
          runtime.createTirVmSnapshotClient(credentials),
          flags.snapshotId
        );
  const imageVersionId = launchImageVersion(flags, snapshot);
  const planClient = runtime.createTirPlanClient(credentials);
  const [imageVersion, plans, keys, securityGroup, vpc] = await Promise.all([
    findLaunchImage(
      runtime.createTirImageClient(credentials),
      imageVersionId,
      snapshot !== undefined
    ),
    flags.cluster === undefined
      ? listVmPlans(planClient, imageVersionId)
      : resolveTirPrivateClusterLaunch(
          {
            plan: planClient,
            privateCluster: runtime.createTirPrivateClusterClient(credentials)
          },
          flags.cluster,
          { imageVersionId, service: 'vm' },
          { location: credentials.location, projectId: credentials.project_id }
        ),
    resolveSshKeys(runtime.createTirSshKeyClient(credentials), flags.sshKeyIds),
    chooseSecurityGroup(
      runtime.createTirSecurityGroupClient(credentials),
      flags.securityGroupId
    ),
    flags.vpcId === undefined
      ? Promise.resolve(undefined)
      : getVpc(runtime.createTirVpcClient(credentials), flags.vpcId),
    flags.reservedIpId === undefined
      ? Promise.resolve()
      : assertUsableReservedIp(
          runtime.createTirReservedIpClient(credentials),
          flags.reservedIpId
        ),
    checkDatasets(runtime.createTirDatasetClient(credentials), flags.datasetIds)
  ]);

  return {
    cluster: Array.isArray(plans) ? undefined : plans,
    imageVersion: imageVersion.image_version_id,
    keys: keys.map((key) => key.text),
    plans: Array.isArray(plans) ? plans : [],
    securityGroup,
    snapshot,
    vpc
  };
}

// A launch from a snapshot runs the snapshot's own image version, and its
// disk cannot be smaller than the snapshot's.
function launchImageVersion(
  flags: CreateFlags,
  snapshot: TirVmSnapshotLaunchSource | undefined
): number {
  if (snapshot === undefined) {
    // readCreateFlags refuses a create with neither.
    return flags.imageVersionId ?? 0;
  }
  if (
    flags.imageVersionId !== undefined &&
    flags.imageVersionId !== snapshot.image_version_id
  ) {
    throw usageError(
      `Snapshot ${snapshot.id} was taken from image version ${snapshot.image_version_id}.`,
      `Use the snapshot's source image version ${snapshot.image_version_id}, or omit --image-version-id.`
    );
  }
  if (
    flags.disk !== undefined &&
    snapshot.disk_floor_gb !== null &&
    flags.disk < snapshot.disk_floor_gb
  ) {
    throw usageError(
      `--disk must be at least ${snapshot.disk_floor_gb} GB, the snapshot's source disk.`,
      `Use --disk ${snapshot.disk_floor_gb} or more.`
    );
  }
  return snapshot.image_version_id;
}

// A snapshot's image version can be retired after it was taken.
async function findLaunchImage(
  client: TirImageClient,
  versionId: number,
  fromSnapshot: boolean
): Promise<TirImageApiVersion> {
  try {
    return await findVmImageVersion(client, versionId);
  } catch (error: unknown) {
    if (
      fromSnapshot &&
      error instanceof AppError &&
      error.code === 'TIR_IMAGE_VERSION_NOT_FOUND'
    ) {
      throw vmError(
        'TIR_VM_SNAPSHOT_NO_IMAGE',
        "This snapshot's image version is no longer available, so it can't be launched.",
        `Choose another snapshot from \`${formatTirCommand('vm snapshot list')}\`.`
      );
    }
    throw error;
  }
}

// With keys and no group, the project's SSH group, as the console picks it.
async function chooseSecurityGroup(
  client: TirSecurityGroupClient,
  id: number | undefined
): Promise<SecurityGroupChoice> {
  if (id !== undefined) {
    const opensSsh =
      (await client.getSecurityGroup(id)).is_ssh_port_enabled !== false;
    return {
      defaulted: false,
      id,
      warning: opensSsh
        ? undefined
        : `Security group ${id} does not open port 22, so SSH will not connect until it does.`
    };
  }

  const group = await findSshGroup(client);
  if (group === undefined) {
    throw usageError(
      'This project has no SSH security group to use with --ssh-key-id.',
      `Pass --security-group-id <id>; run \`${formatTirCommand('security-group list')}\`.`
    );
  }
  const using = `Using security group ${group.id} (${group.name}), the project's SSH group.`;
  return {
    defaulted: true,
    id: group.id,
    warning: group.is_ssh_port_enabled
      ? using
      : `${using} It does not open port 22, so SSH will not connect until it does.`
  };
}

async function checkDatasets(
  client: TirDatasetClient,
  ids: number[]
): Promise<TirDatasetApiItem[]> {
  if (ids.length === 0) {
    return [];
  }
  const datasets = await client.listDatasets();
  for (const id of ids) {
    const dataset = datasets.find((candidate) => candidate.id === id);
    if (dataset === undefined) {
      throw usageError(
        `Dataset ${id} is not in this project and location.`,
        `Run \`${formatTirCommand('dataset list')}\`.`
      );
    }
    if (!isBlockDataset(dataset)) {
      throw usageError(
        `VM create takes Block disk datasets only. Attach object storage after the VM is running: ${formatTirCommand(`vm dataset attach <vmId> --dataset-id ${id}`)}.`,
        'Create a Block disk dataset, or attach this one after create.'
      );
    }
    if (toTirStatus(dataset.status ?? '') !== 'ok') {
      throw usageError(
        `Dataset ${id} is not ready yet (${toTirStatus(dataset.status ?? '')}).`,
        'Wait until its status is ok, then try again.'
      );
    }
  }
  return datasets;
}

function isBlockDataset(dataset: TirDatasetApiItem): boolean {
  return (
    dataset.storage_type === 'pvc' &&
    dataset.pvc?.volume_mode?.toLowerCase() === 'block'
  );
}

function checkVpc(flags: CreateFlags, vpc: CreateLookups['vpc']): void {
  if (flags.vpcId === undefined || vpc === undefined) {
    return;
  }
  if (vpc.item.status !== 'active') {
    throw usageError(
      `VPC ${flags.vpcId} is not active yet (${vpc.item.status}).`,
      `Wait for it with \`${formatTirCommand(`vpc get ${flags.vpcId}`)}\`.`
    );
  }
  if ((vpc.item.available_ips ?? 0) < flags.count) {
    throw usageError(
      `VPC ${flags.vpcId} has ${vpc.item.available_ips ?? 0} free IPs and this launch needs ${flags.count}.`,
      'Choose a VPC with more free IPs, or launch fewer VMs.'
    );
  }
}

function collectWarnings(lookups: CreateLookups): string[] {
  return lookups.securityGroup.warning === undefined
    ? []
    : [lookups.securityGroup.warning];
}

// compute is the plan, or on a private cluster the cluster and resources.
function buildBody(
  flags: CreateFlags,
  lookups: CreateLookups,
  compute: Partial<VmCreateBody>,
  freeDisk: number
): VmCreateBody {
  return {
    cluster_type: 'tir-cluster',
    ...compute,
    ...optionalFields(flags, lookups),
    disk_size_in_gb:
      flags.disk ?? Math.max(freeDisk, lookups.snapshot?.disk_floor_gb ?? 0),
    image_type: 'pre-built',
    image_version_id: lookups.imageVersion,
    instance_type: 'paid_usage',
    kind: 'vm',
    name: flags.name
  };
}

// Optional keys are left out when unset: the API refuses some as null.
function optionalFields(
  flags: CreateFlags,
  lookups: CreateLookups
): Partial<VmCreateBody> {
  return {
    ...(flags.datasetIds.length > 0
      ? { dataset_id_list: flags.datasetIds }
      : {}),
    ...(flags.startupScriptIds.length > 0
      ? { init_script_id_list: flags.startupScriptIds }
      : {}),
    ...(lookups.keys.length > 0 ? { public_key: lookups.keys } : {}),
    ...(lookups.securityGroup.id === undefined
      ? {}
      : { security_group_id: lookups.securityGroup.id }),
    ...(flags.reservedIpId === undefined
      ? {}
      : { reserve_ip_id: flags.reservedIpId }),
    ...(flags.count > 1 ? { quantity: flags.count } : {}),
    ...(lookups.snapshot === undefined
      ? {}
      : { snapshot_id: lookups.snapshot.id }),
    ...(lookups.vpc === undefined
      ? {}
      : {
          vpc_id: lookups.vpc.item.id,
          ...(lookups.vpc.subnet_id === null
            ? {}
            : { subnet_id: lookups.vpc.subnet_id })
        })
  };
}
