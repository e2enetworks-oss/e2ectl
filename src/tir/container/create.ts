// Everything container create checks and looks up before it sends the
// create: flags first, then the lookups in parallel.
import type { ResolvedTirCredentials } from '../../config/index.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { formatTirCommand } from '../api.js';
import type { TirDatasetClient } from '../dataset/index.js';
import { assertUniqueMountPaths, type TirMount } from '../mount.js';
import {
  freeDiskForGpus,
  parseNotebookMountFlag,
  type TirNotebookCreateRequest
} from '../notebook/index.js';
import { assertPfsLocation, type TirPfsClient } from '../pfs/index.js';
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
import {
  chargeQuestion,
  committedPlanRequest,
  findCommittedPrice,
  findHourlyPlan,
  freeDiskFor,
  listContainerPlans,
  normalizeAddOns,
  normalizeBilling,
  normalizeDiskSize,
  normalizeImageSource,
  normalizeContainerName,
  readDiskLimit,
  requireImageSource,
  resolveImage,
  spotPlanWarning,
  usageError,
  type ImageSource,
  type NormalizedBilling,
  type ResolvedImage
} from './checks.js';
import type {
  TirContainerBilling,
  TirContainerCreateOptions,
  TirContainerRuntime
} from './types.js';

export interface PreparedCreate {
  billing: TirContainerBilling | undefined;
  body: TirNotebookCreateRequest;
  // The upfront-charge question, for committed billing.
  question: string | undefined;
  // Set when the project's SSH group was picked for the caller.
  securityGroupId: number | undefined;
  // The spot-plan sentence, also the last entry of warnings. The service
  // prints it before the create so the plan is understood before it bills.
  spotWarning: string | undefined;
  warnings: string[];
}

interface CreateFlags {
  addOns: string[];
  billing: NormalizedBilling | undefined;
  // Set with --private-cluster-id, which takes the place of a plan.
  cluster: TirPrivateClusterLaunchFlags | undefined;
  datasetIds: number[];
  disk: number | undefined;
  encryptDisk: boolean;
  name: string;
  pfs: TirMount | undefined;
  pfsReadOnly: boolean;
  planId: number;
  reservedIpId: number | undefined;
  securityGroupId: number | undefined;
  source: ImageSource;
  sfs: TirMount | undefined;
  sshKeyIds: number[];
  startupScriptIds: number[];
}

interface SecurityGroupChoice {
  defaulted: boolean;
  id: number | undefined;
  warning: string | undefined;
}

interface CreateLookups {
  cluster: TirPrivateClusterLaunch | undefined;
  image: ResolvedImage;
  keys: string[];
  plans: TirPlanItem[];
  securityGroup: SecurityGroupChoice;
}

export async function prepareCreate(
  runtime: TirContainerRuntime,
  credentials: ResolvedTirCredentials,
  options: TirContainerCreateOptions
): Promise<PreparedCreate> {
  const flags = readCreateFlags(options);
  if (flags.pfs !== undefined) {
    assertPfsLocation(credentials.location);
  }
  const lookups = await lookUp(runtime, credentials, flags);
  if (lookups.cluster !== undefined) {
    return prepareClusterCreate(flags, lookups, lookups.cluster);
  }
  const plan = findHourlyPlan(
    lookups.plans,
    flags.planId,
    flags.source.type === 'pre-built' ? flags.source.versionId : undefined
  );
  const committed =
    flags.billing === undefined
      ? undefined
      : findCommittedPrice(
          plan,
          flags.billing.committedPlanId ?? 0,
          flags.billing.postCommitBehavior
        );
  checkSsh(flags, lookups);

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
      committed === undefined ? undefined : chargeQuestion(plan, committed),
    securityGroupId: lookups.securityGroup.defaulted
      ? lookups.securityGroup.id
      : undefined,
    spotWarning: spotPlanWarning(plan),
    warnings: addWarnings(collectWarnings(flags, lookups), plan)
  };
}

// On a private cluster: no plan, no commitment, no spot.
function prepareClusterCreate(
  flags: CreateFlags,
  lookups: CreateLookups,
  cluster: TirPrivateClusterLaunch
): PreparedCreate {
  checkSsh(flags, lookups);
  const freeDisk = freeDiskForGpus(cluster.body.custom_sku.gpu);
  return {
    billing: undefined,
    body: buildBody(flags, lookups, cluster.body, freeDisk),
    question: undefined,
    securityGroupId: lookups.securityGroup.defaulted
      ? lookups.securityGroup.id
      : undefined,
    spotWarning: undefined,
    warnings: [
      ...collectWarnings(flags, lookups),
      describeTirPrivateClusterBilling(cluster, 'The container', {
        freeGb: freeDisk,
        label: 'Its workspace'
      })
    ]
  };
}

function addWarnings(warnings: string[], plan: TirPlanItem): string[] {
  const spot = spotPlanWarning(plan);
  return spot === undefined ? warnings : [...warnings, spot];
}

function readCreateFlags(options: TirContainerCreateOptions): CreateFlags {
  const source = requireImageSource(normalizeImageSource(options));
  const addOns = normalizeAddOns(options.addOn ?? [], false);
  if (
    source.type !== 'pre-built' &&
    (addOns.length > 0 || options.encryptDisk === true)
  ) {
    throw usageError(
      addOns.length > 0
        ? '--add-on is available only with --image-version-id.'
        : '--encrypt-disk is available only with --image-version-id.',
      'Pick a pre-built image from `e2ectl tir container image list`, or leave the flag out.'
    );
  }

  const cluster = readTirPrivateClusterLaunchFlags(options);
  if (cluster !== undefined) {
    assertNoPlanOnPrivateCluster(options);
  } else if (options.planId === undefined) {
    throw usageError(
      'Pick a plan with --plan-id.',
      `Find one with \`${formatTirCommand('container plan list')}\`, or launch on a private cluster with --private-cluster-id, --cpu and --memory.`
    );
  }

  return {
    addOns,
    billing: cluster === undefined ? normalizeBilling(options) : undefined,
    cluster,
    datasetIds: normalizePositiveIds(
      options.datasetId ?? [],
      'Dataset ID',
      '--dataset-id'
    ),
    disk:
      options.disk === undefined ? undefined : normalizeDiskSize(options.disk),
    encryptDisk: options.encryptDisk === true,
    name: normalizeContainerName(options.name),
    pfsReadOnly: options.pfsReadOnly === true,
    planId:
      options.planId === undefined
        ? 0
        : normalizePositiveId(options.planId, 'Plan ID', '--plan-id'),
    reservedIpId: optionalId(
      options.reservedIpId,
      'Reserved IP ID',
      '--reserved-ip-id'
    ),
    securityGroupId: optionalId(
      options.securityGroupId,
      'Security group ID',
      '--security-group-id'
    ),
    source,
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
    ...readMounts(options)
  };
}

function readMounts(
  options: TirContainerCreateOptions
): Pick<CreateFlags, 'pfs' | 'sfs'> {
  const sfs =
    options.sfsId === undefined
      ? undefined
      : parseNotebookMountFlag(options.sfsId, {
          defaultPath: '/mnt/sfs',
          noun: 'SFS'
        });
  const pfs =
    options.pfsId === undefined
      ? undefined
      : parseNotebookMountFlag(options.pfsId, {
          defaultPath: '/mnt/pfs',
          noun: 'PFS'
        });
  if (options.pfsReadOnly === true && pfs === undefined) {
    throw usageError(
      '--pfs-read-only needs --pfs-id.',
      'Pass --pfs-id with it.'
    );
  }
  assertUniqueMountPaths([sfs, pfs].filter((mount) => mount !== undefined));
  return { pfs, sfs };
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
  runtime: TirContainerRuntime,
  credentials: ResolvedTirCredentials,
  flags: CreateFlags
): Promise<CreateLookups> {
  const hasKeys = flags.sshKeyIds.length > 0;
  const versionId =
    flags.source.type === 'pre-built' ? flags.source.versionId : undefined;
  const planClient = runtime.createTirPlanClient(credentials);
  const [image, plans, keys, securityGroup, diskLimit] = await Promise.all([
    resolveImage(flags.source, {
      image: runtime.createTirImageClient(credentials),
      registry: runtime.createTirRegistryClient(credentials)
    }),
    flags.cluster === undefined
      ? listContainerPlans(planClient, versionId)
      : resolveTirPrivateClusterLaunch(
          {
            plan: planClient,
            privateCluster: runtime.createTirPrivateClusterClient(credentials)
          },
          flags.cluster,
          { imageVersionId: versionId, service: 'notebook' },
          { location: credentials.location, projectId: credentials.project_id }
        ),
    hasKeys
      ? resolveSshKeys(
          runtime.createTirSshKeyClient(credentials),
          flags.sshKeyIds
        )
      : Promise.resolve([]),
    chooseSecurityGroup(
      runtime.createTirSecurityGroupClient(credentials),
      flags.securityGroupId,
      hasKeys
    ),
    flags.disk === undefined
      ? Promise.resolve(Number.POSITIVE_INFINITY)
      : readDiskLimit(runtime.createTirNotebookClient(credentials)),
    flags.reservedIpId === undefined
      ? Promise.resolve()
      : assertUsableReservedIp(
          runtime.createTirReservedIpClient(credentials),
          flags.reservedIpId
        ),
    checkDatasets(
      runtime.createTirDatasetClient(credentials),
      flags.datasetIds
    ),
    flags.pfs === undefined
      ? Promise.resolve()
      : checkPfs(runtime.createTirPfsClient(credentials), flags.pfs.id)
  ]);
  if (flags.disk !== undefined && flags.disk > diskLimit) {
    throw usageError(
      `--disk can be at most ${diskLimit} GB on this account.`,
      `Pass --disk ${diskLimit} or less.`
    );
  }

  return {
    cluster: Array.isArray(plans) ? undefined : plans,
    image,
    keys: keys.map((key) => key.text),
    plans: Array.isArray(plans) ? plans : [],
    securityGroup
  };
}

// With keys and no group, the project's SSH group, as the console picks it.
async function chooseSecurityGroup(
  client: TirSecurityGroupClient,
  id: number | undefined,
  hasKeys: boolean
): Promise<SecurityGroupChoice> {
  if (id !== undefined) {
    const opensSsh = hasKeys
      ? (await client.getSecurityGroup(id)).is_ssh_port_enabled !== false
      : true;
    return {
      defaulted: false,
      id,
      warning: opensSsh
        ? undefined
        : `Security group ${id} does not open port 22, so SSH will not connect until it does.`
    };
  }
  if (!hasKeys) {
    return { defaulted: false, id: undefined, warning: undefined };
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
): Promise<void> {
  if (ids.length === 0) {
    return;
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
    if (dataset.pvc?.volume_mode?.toLowerCase() === 'block') {
      throw usageError(
        `${dataset.name} is a Block dataset: it can only be attached to a VM.`,
        'Pick an object storage or Filesystem disk dataset.'
      );
    }
  }
}

async function checkPfs(client: TirPfsClient, id: number): Promise<void> {
  if (!(await client.listPfs()).some((pfs) => pfs.id === id)) {
    throw usageError(
      `PFS ${id} is not in this project.`,
      `Run \`${formatTirCommand('pfs list')}\`.`
    );
  }
}

function checkSsh(flags: CreateFlags, lookups: CreateLookups): void {
  if (lookups.image.sshRequired === true && flags.sshKeyIds.length === 0) {
    throw usageError(
      'This image needs SSH. Pass --ssh-key-id <id>.',
      `Add a key first with \`${formatTirCommand('ssh-key create --name <name> --public-key-file <path>')}\` if \`${formatTirCommand('ssh-key list')}\` is empty.`
    );
  }
}

function collectWarnings(flags: CreateFlags, lookups: CreateLookups): string[] {
  const warnings: string[] = [];
  if (lookups.securityGroup.warning !== undefined) {
    warnings.push(lookups.securityGroup.warning);
  }
  if (lookups.image.sshRequired === true && flags.addOns.length > 0) {
    warnings.push('This image needs SSH, so its add-ons are not installed.');
  }
  if (flags.source.type !== 'pre-built' && flags.sshKeyIds.length === 0) {
    warnings.push(
      'Without --ssh-key-id you can reach this container only through its app URL.'
    );
  }
  return warnings;
}

// compute is the plan, or on a private cluster the cluster and resources.
function buildBody(
  flags: CreateFlags,
  lookups: CreateLookups,
  compute: Partial<TirNotebookCreateRequest>,
  freeDisk: number
): TirNotebookCreateRequest {
  return {
    ...lookups.image.request,
    cluster_type: 'tir-cluster',
    ...compute,
    ...optionalFields(flags, lookups),
    disk_size_in_gb: flags.disk ?? freeDisk,
    instance_type: 'paid_usage',
    kind: 'container',
    name: flags.name
  };
}

// Optional keys are left out when unset: the API refuses some as null.
function optionalFields(
  flags: CreateFlags,
  lookups: CreateLookups
): Partial<TirNotebookCreateRequest> {
  return {
    ...(flags.addOns.length > 0 ? { add_ons: flags.addOns } : {}),
    ...(flags.encryptDisk ? { is_pvc_encrypted: true } : {}),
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
    ...(flags.sfs === undefined
      ? {}
      : { sfs_id: flags.sfs.id, sfs_path: flags.sfs.path }),
    ...(flags.pfs === undefined
      ? {}
      : {
          pfs_id: flags.pfs.id,
          pfs_path: flags.pfs.path,
          pfs_read_only: flags.pfsReadOnly
        })
  };
}
