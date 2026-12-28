// Create: the input checks, and the body built from what the API returns.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { toTirStatus } from '../api.js';
import { getTirDatasetName } from '../dataset/index.js';
import { assertUniqueMountPaths, type TirMount } from '../mount.js';
import { getTirPfsName } from '../pfs/index.js';
import { chooseSshSecurityGroup } from '../security-group/index.js';
import { getTirSfsName, TIR_STORAGE_NAME_PATTERN } from '../sfs/index.js';
import {
  assertCapacity,
  type BillingChoice,
  chargeQuestion,
  committedTerms,
  findSku,
  parseCreateBilling,
  priceOf
} from './billing.js';
import { assertOwnKeys, assertSshKeyIds } from './checks.js';
import { call, type Context, rewrite } from './context.js';
import { tcCommand, usageError } from './errors.js';
import { statusLabel, toImageItems } from './normalizers.js';
import {
  parsePrivateClusterChoice,
  preparePrivateCluster,
  type PrivateClusterChoice
} from './private.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import { parseMounts } from './storage.js';
import type {
  TirPostCommitBehavior,
  TirTrainingClusterApiItem,
  TirTrainingClusterCreateBody,
  TirTrainingClusterCreateOptions,
  TirTrainingClusterMountBody,
  TirTrainingClusterPlacement,
  TirTrainingClusterStorageType
} from './types.js';

const NAME_MAX_LENGTH = 50;

type Mounts = Record<TirTrainingClusterStorageType, TirMount[]>;

export interface CreateInput {
  billing: BillingChoice | PrivateClusterChoice;
  homeSfsId: number;
  imageVersionId: number;
  mounts: Mounts;
  name: string;
  nodes: number;
  securityGroupId: number | undefined;
  sshKeyIds: number[];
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

export function parseCreateInput(
  options: TirTrainingClusterCreateOptions
): CreateInput {
  const mounts = {
    dataset: parseMounts('dataset', options.datasetId),
    pfs: parseMounts('pfs', options.pfsId),
    sfs: parseMounts('sfs', options.sfsId)
  };
  const homeSfsId = parseHomeSfsId(options.homeSfsId, mounts.sfs);
  assertUniqueMountPaths([...mounts.sfs, ...mounts.pfs, ...mounts.dataset]);

  return {
    billing: parsePrivateClusterChoice(options) ?? parseCreateBilling(options),
    homeSfsId,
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

// Home directories go on the first mounted SFS unless --home-sfs-id names
// another one of the mounts, as in the console.
function parseHomeSfsId(value: string | undefined, sfs: TirMount[]): number {
  const [first] = sfs;
  if (first === undefined) {
    throw usageError(
      "Mount at least one SFS with --sfs-id: it holds each user's home directory.",
      'No SFS yet? Create one: `e2ectl sfs create --name <name> --size 250`'
    );
  }
  if (value === undefined) {
    return first.id;
  }
  const id = normalizePositiveId(value, 'Home SFS ID', '--home-sfs-id');
  if (!sfs.some((mount) => mount.id === id)) {
    throw usageError(
      `SFS ${id} is not mounted on this cluster.`,
      `Mount it with --sfs-id ${id}:<path>, or pass one of the --sfs-id ids to --home-sfs-id.`
    );
  }
  return id;
}

export async function prepareCreate(
  dependencies: TirTrainingClusterServiceDependencies,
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
  const [choice, images, clusters, group, mounts] = await call(context, () =>
    Promise.all([
      choosePlacement(dependencies, context, input.billing, input.nodes),
      client.listImages(),
      client.listClusters(),
      // The console pre-selects the project's SSH group once keys are added.
      chooseSshSecurityGroup(
        dependencies.createTirSecurityGroupClient(credentials),
        input.securityGroupId
      ),
      mountBodies(dependencies, credentials, input.mounts),
      assertOwnKeys(
        dependencies.createTirSshKeyClient(credentials),
        input.sshKeyIds
      )
    ])
  );

  assertImageListed(images, input.imageVersionId);
  assertNameFree(clusters, input.name);
  const adminLogin = hasAdminLogin(images, input.imageVersionId);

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
      admin_ssh_key_ids: adminLogin ? input.sshKeyIds : [],
      home_dir_sfs_id: input.homeSfsId,
      ssh_key_ids: adminLogin ? [] : input.sshKeyIds
    },
    chargeQuestion: choice.chargeQuestion,
    postCommitBehavior: choice.postCommitBehavior,
    warnings: [
      ...(group.warning === undefined ? [] : [group.warning]),
      ...choice.warnings
    ]
  };
}

async function choosePlacement(
  dependencies: TirTrainingClusterServiceDependencies,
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
        privateCluster: dependencies.createTirPrivateClusterClient(credentials),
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

  const terms = await committedTerms(context, sku, billing);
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

export async function postCluster(
  context: Context,
  body: TirTrainingClusterCreateBody
): Promise<TirTrainingClusterApiItem> {
  try {
    return await context.client.createCluster(body);
  } catch (error: unknown) {
    const rewritten = rewrite(error, context);
    throw await nameFailedRecord(context, rewritten, body.name);
  }
}

// A create that failed to reserve nodes leaves a Failed record holding
// the name; name its id so it can be deleted.
async function nameFailedRecord(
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

// The API needs each mount's real storage name.
async function mountBodies(
  dependencies: TirTrainingClusterServiceDependencies,
  credentials: ResolvedTirCredentials,
  mounts: Mounts
): Promise<
  Record<TirTrainingClusterStorageType, TirTrainingClusterMountBody[]>
> {
  const sfsClient = dependencies.createTirSfsClient(credentials);
  const pfsClient = dependencies.createTirPfsClient(credentials);
  const datasetClient = dependencies.createTirDatasetClient(credentials);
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

export function assertImageListed(
  images: Parameters<typeof toImageItems>[0],
  versionId: number
): void {
  if (!toImageItems(images).some((image) => image.version_id === versionId)) {
    throw usageError(
      `Image version ${versionId} is not available.`,
      'Run `e2ectl training-cluster image list`.'
    );
  }
}

// On these image versions SSH logs in as an admin user, not root, so the
// keys are the admin's.
export function hasAdminLogin(
  images: Parameters<typeof toImageItems>[0],
  versionId: number
): boolean {
  return images.some((image) =>
    (image.versions ?? []).some(
      (version) =>
        version.image_version_id === versionId && version.default_admin === true
    )
  );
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
