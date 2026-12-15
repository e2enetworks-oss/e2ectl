// Input checks and lookups that create, update and upgrade share.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  formatTirCommand,
  formatUpfrontChargeQuestion,
  rebuildError,
  tirApiText,
  toTirStatus
} from '../api.js';
import type { TirImageClient } from '../image/index.js';
import {
  TIR_COMMITTED_POLICIES,
  type TirNotebookApiItem,
  type TirNotebookClient,
  type TirNotebookImageRequest,
  type TirNotebookPlanRequest,
  type TirPostCommitBehavior
} from '../notebook/index.js';
import {
  listTirPlans,
  type TirPlanClient,
  type TirPlanItem
} from '../plan/index.js';
import {
  buildImageRef,
  parseDigestReference,
  type TirRegistryClient
} from '../registry/index.js';
import type {
  TirContainerBillingOptions,
  TirContainerImageOptions
} from './types.js';

const NAME_PATTERN = /^[A-Za-z]([A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const MAX_NAME_LENGTH = 50;
export const MIN_DISK_GB = 30;
export const MAX_DISK_GB = 15_000;
// Workspace included in the plan price: whole GPUs get 200 GB, CPU and MIG
// plans 30 GB. Also the default size.
const GPU_FREE_DISK_GB = 200;
const CPU_FREE_DISK_GB = 30;
const ADD_ONS = ['gradio', 'tensorboard'];

export const IMAGE_LIST_COMMAND = 'container image list';

export function normalizeContainerName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (name.length > MAX_NAME_LENGTH || !NAME_PATTERN.test(name)) {
    throw usageError(
      'Container names start with a letter, end with a letter or digit, and use letters, digits, - and _ (up to 50).',
      'Pass a --name such as train-1.'
    );
  }
  return name;
}

export function nameTakenError(name: string, cause?: AppError): CliError {
  return new CliError(
    `A container or VM named ${name} already exists in this project.`,
    {
      cause,
      code: 'TIR_CONTAINER_NAME_TAKEN',
      exitCode: EXIT_CODES.general,
      suggestion: 'Pick another --name.'
    }
  );
}

// A whole number of GB from 30 to 15000.
export function normalizeDiskSize(value: string): number {
  const text = value.trim();
  const size = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!(size >= MIN_DISK_GB && size <= MAX_DISK_GB)) {
    throw usageError(
      `--disk must be a whole number of GB from ${MIN_DISK_GB} to ${MAX_DISK_GB}.`,
      'Pass --disk such as 200.'
    );
  }
  return size;
}

// --add-on values. none (update only, and alone) clears the set.
export function normalizeAddOns(
  values: string[],
  allowNone: boolean
): string[] {
  const choices = allowNone ? [...ADD_ONS, 'none'] : ADD_ONS;
  const unknown = values.find((value) => !choices.includes(value));
  if (unknown !== undefined) {
    throw usageError(
      `Add-on "${unknown}" is not one of ${choices.join(', ')}.`,
      `Pass --add-on ${choices.join('|')}.`
    );
  }
  if (values.includes('none')) {
    if (values.length > 1) {
      throw usageError(
        '--add-on none clears the add-ons; do not give others with it.',
        'Pass --add-on none alone.'
      );
    }
    return [];
  }
  return [...new Set(values)].sort();
}

export type ImageSource =
  | { type: 'pre-built'; versionId: number }
  | { jupyterlab: boolean; registryId: number; repoTag: string; type: 'custom' }
  | { type: 'public'; url: string };

const IMAGE_SOURCE_HINT =
  'Pass one of --image-version-id <id>, --registry-id <id> --registry-image <repo>:<tag> (or <repo>@sha256:<digest>), or --public-image <name>:<tag>.';

// The image flags: exactly one source, or none when the command may go
// without one (update).
export function normalizeImageSource(
  options: TirContainerImageOptions
): ImageSource | undefined {
  const sources = [
    options.imageVersionId,
    options.registryId ?? options.registryImage,
    options.publicImage
  ].filter((value) => value !== undefined);
  if (sources.length > 1) {
    throw usageError('Pick one image source.', IMAGE_SOURCE_HINT);
  }
  if (
    (options.registryId === undefined) !==
    (options.registryImage === undefined)
  ) {
    throw usageError(
      '--registry-id and --registry-image go together.',
      'Pass both, for example --registry-id 301 --registry-image trainer:1.4.'
    );
  }
  if (options.jupyterlab === true && options.registryId === undefined) {
    throw usageError(
      '--jupyterlab is for --registry-image only.',
      'Pass --registry-id and --registry-image with it.'
    );
  }
  return toImageSource(options);
}

export function requireImageSource(
  source: ImageSource | undefined
): ImageSource {
  if (source === undefined) {
    throw usageError('Give the image to start from.', IMAGE_SOURCE_HINT);
  }
  return source;
}

function toImageSource(
  options: TirContainerImageOptions
): ImageSource | undefined {
  if (options.imageVersionId !== undefined) {
    return {
      type: 'pre-built',
      versionId: normalizePositiveId(
        options.imageVersionId,
        'Image version ID',
        '--image-version-id'
      )
    };
  }
  if (options.registryId !== undefined && options.registryImage !== undefined) {
    const repoTag = normalizeRequiredString(
      options.registryImage,
      'Registry image',
      '--registry-image'
    );
    // A malformed digest reference is refused before any API call.
    parseDigestReference(repoTag);
    return {
      jupyterlab: options.jupyterlab === true,
      registryId: normalizePositiveId(
        options.registryId,
        'Registry ID',
        '--registry-id'
      ),
      repoTag,
      type: 'custom'
    };
  }
  if (options.publicImage !== undefined) {
    return {
      type: 'public',
      url: normalizeRequiredString(
        options.publicImage,
        'Public image',
        '--public-image'
      )
    };
  }
  return undefined;
}

export interface ResolvedImage {
  request: TirNotebookImageRequest;
  // Whether the image's app needs SSH; undefined only when TIR does not
  // report it.
  sshRequired: boolean | undefined;
}

// What the API takes for the chosen image: a known pre-built version, or a
// registry image pinned by digest.
export async function resolveImage(
  source: ImageSource,
  clients: { image: TirImageClient; registry: TirRegistryClient }
): Promise<ResolvedImage> {
  switch (source.type) {
    case 'pre-built': {
      const version = await findImageVersion(clients.image, source.versionId);
      return {
        request: {
          image_type: 'pre-built',
          image_version_id: source.versionId
        },
        sshRequired: version.app?.is_ssh_required === true
      };
    }
    case 'custom': {
      const built = await buildImageRef(
        clients.registry,
        source.registryId,
        source.repoTag,
        source.jupyterlab
      );
      return {
        request: { image_type: 'custom', ...built.ref },
        sshRequired: built.sshRequired
      };
    }
    case 'public': {
      // A public image runs the base OS app, so read whether that needs SSH.
      const app = (await clients.registry.listImageApps()).find(
        (row) => row.name === 'base_os'
      );
      return {
        request: { e2e_registry_image_url: source.url, image_type: 'public' },
        sshRequired: app?.is_ssh_required ?? undefined
      };
    }
  }
}

async function findImageVersion(client: TirImageClient, versionId: number) {
  const version = (await client.listImages({ notAppName: 'vm' }))
    .filter((image) => image.is_internal !== true)
    .flatMap((image) => image.versions ?? [])
    .find(
      (candidate) =>
        candidate.image_version_id === versionId &&
        candidate.is_internal !== true
    );
  if (version === undefined) {
    throw new CliError(`TIR does not know image version ${versionId}.`, {
      code: 'TIR_IMAGE_VERSION_NOT_FOUND',
      exitCode: EXIT_CODES.usage,
      suggestion: `Run \`${formatTirCommand(IMAGE_LIST_COMMAND)}\` and pass a listed version id with --image-version-id.`
    });
  }
  return version;
}

export async function listContainerPlans(
  client: TirPlanClient,
  imageVersionId: number | undefined
): Promise<TirPlanItem[]> {
  return await listTirPlans(
    client,
    { imageVersionId, service: 'notebook' },
    IMAGE_LIST_COMMAND
  );
}

// The plan whose hourly price id is planId.
export function findHourlyPlan(
  plans: TirPlanItem[],
  planId: number,
  imageVersionId: number | undefined
): TirPlanItem {
  const plan = plans.find((candidate) => candidate.hourly?.plan_id === planId);
  if (plan === undefined) {
    const forImage =
      imageVersionId === undefined
        ? ''
        : ` --image-version-id ${imageVersionId}`;
    throw usageError(
      imageVersionId === undefined
        ? `Plan ${planId} is not an hourly plan offered here.`
        : `Plan ${planId} is not offered for image version ${imageVersionId} here.`,
      `Pick an hourly plan id from \`${formatTirCommand(`container plan list${forImage}`)}\`.`
    );
  }
  return plan;
}

// The plan that sells this price id, hourly or committed.
export function findPlanOfPrice(
  plans: TirPlanItem[],
  priceId: number
): TirPlanItem | undefined {
  return plans.find(
    (plan) =>
      plan.hourly?.plan_id === priceId ||
      plan.committed.some((price) => price.plan_id === priceId)
  );
}

export interface CommittedChoice {
  committedPlanId: number;
  days: number | null;
  hourlyPlanId: number | null;
  postCommitBehavior: TirPostCommitBehavior;
  price: number | null;
}

export function findCommittedPrice(
  plan: TirPlanItem,
  committedPlanId: number,
  postCommitBehavior: TirPostCommitBehavior
): CommittedChoice {
  const price = plan.committed.find(
    (candidate) => candidate.plan_id === committedPlanId
  );
  if (price === undefined) {
    throw usageError(
      `Committed plan ${committedPlanId} is not one of the committed options of plan ${plan.name}.`,
      `Pick a committed[].plan_id of that plan from \`${formatTirCommand('container plan list --json')}\`.`
    );
  }
  return {
    committedPlanId,
    days: price.days,
    hourlyPlanId: plan.hourly?.plan_id ?? null,
    postCommitBehavior,
    price: price.price
  };
}

export interface NormalizedBilling {
  committedPlanId: number | undefined;
  postCommitBehavior: TirPostCommitBehavior;
}

// The billing trio. Undefined for hourly billing.
export function normalizeBilling(
  options: TirContainerBillingOptions
): NormalizedBilling | undefined {
  const committed = options.billingType === 'committed';
  if (!committed && options.committedPlanId !== undefined) {
    throw usageError(
      '--committed-plan-id needs --billing-type committed.',
      'Pass --billing-type committed with it, or leave it out for hourly billing.'
    );
  }
  if (!committed && options.postCommitBehavior !== undefined) {
    throw usageError(
      '--post-commit-behavior is for committed billing only.',
      'Pass --billing-type committed --committed-plan-id <id> with it.'
    );
  }
  if (!committed) {
    return undefined;
  }
  if (options.committedPlanId === undefined) {
    throw usageError(
      '--billing-type committed needs --committed-plan-id.',
      `Pick a committed[].plan_id from \`${formatTirCommand('container plan list --json')}\`.`
    );
  }
  return {
    committedPlanId: normalizePositiveId(
      options.committedPlanId,
      'Committed plan ID',
      '--committed-plan-id'
    ),
    postCommitBehavior: options.postCommitBehavior ?? 'auto-renew'
  };
}

// The body that puts a notebook on a committed plan: what renews it, or
// what it falls back to, at the end of the term.
export function committedPlanRequest(
  choice: CommittedChoice
): TirNotebookPlanRequest {
  const next =
    choice.postCommitBehavior === 'auto-renew'
      ? choice.committedPlanId
      : choice.postCommitBehavior === 'hourly'
        ? choice.hourlyPlanId
        : null;
  return {
    committed_instance_policy:
      TIR_COMMITTED_POLICIES[choice.postCommitBehavior],
    ...(next === null ? {} : { next_sku_item_price_id: next }),
    sku_item_price_id: choice.committedPlanId
  };
}

export function chargeQuestion(
  plan: TirPlanItem,
  choice: CommittedChoice
): string {
  if (choice.price === null || choice.days === null) {
    return `This charges committed plan ${choice.committedPlanId} of ${plan.name} now and is not refunded. Continue?`;
  }
  return formatUpfrontChargeQuestion({
    currency: plan.currency,
    days: choice.days,
    price: choice.price
  });
}

// A spot plan can be reclaimed at any time and cannot be started on a spot
// plan again afterwards.
export function spotPlanWarning(plan: TirPlanItem): string | undefined {
  return plan.series === 'SPOT_INSTANCE'
    ? `Plan ${plan.name} is a spot plan: E2E can stop this container at any time to reclaim capacity, and a reclaimed spot container cannot be started on a spot plan again.`
    : undefined;
}

// The workspace included in a plan, which is also the default disk.
export function freeDiskFor(plan: TirPlanItem): number {
  return freeDiskForGpus(plan.series === 'MIG' ? 0 : (plan.gpu?.count ?? 0));
}

// The same for whole GPUs given directly, as on a private cluster.
export function freeDiskForGpus(gpus: number): number {
  return gpus > 0 ? GPU_FREE_DISK_GB : CPU_FREE_DISK_GB;
}

// The included workspace for a container read from the API. The reply
// normally carries free_disk_size_in_gb; older replies are derived from the
// plan specs the same way freeDiskFor() does.
export function freeDiskForItem(raw: TirNotebookApiItem): number | undefined {
  const free = raw.free_disk_size_in_gb;
  if (free !== null && free !== undefined) {
    return free;
  }
  const specs = raw.sku_details?.specs;
  if (specs === null || specs === undefined) {
    return undefined;
  }
  const gpus = specs.gpu ?? 0;
  return gpus > 0 && specs.series !== 'MIG'
    ? GPU_FREE_DISK_GB
    : CPU_FREE_DISK_GB;
}

// The account's largest disk; a role that cannot read datasets gets the
// platform's own limit and the API decides.
export async function readDiskLimit(
  client: TirNotebookClient
): Promise<number> {
  try {
    return Math.min(
      MAX_DISK_GB,
      (await client.getDiskSizeLimit()) ?? MAX_DISK_GB
    );
  } catch (error: unknown) {
    if (error instanceof AppError && error.httpStatus === 403) {
      return MAX_DISK_GB;
    }
    throw error;
  }
}

export function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

export function containerError(
  code: string,
  message: string,
  suggestion: string
): CliError {
  return new CliError(message, {
    code,
    exitCode: EXIT_CODES.general,
    suggestion
  });
}

// A status as a sentence: the raw API value is not English ("not_found"),
// and "terminating" reads as stopping.
export function describeTirStatus(status: string): string {
  switch (status) {
    case 'not_found':
      return 'is missing';
    case 'error':
    case 'failed':
      return 'has failed';
    case 'building':
    case 'pushing':
      return 'is still being saved';
    case 'terminating':
      return 'is stopping';
    default:
      return `is ${status.replace(/_/g, ' ')}`;
  }
}

export function assertNotSavingImage(
  raw: TirNotebookApiItem,
  id: number
): void {
  if (toTirStatus(raw.status) === 'saving_image') {
    throw containerError(
      'TIR_CONTAINER_SAVING_IMAGE',
      `Container ${id} is saving an image; try again when it is done.`,
      `Check \`${formatTirCommand(`container saved-image list ${id}`)}\`.`
    );
  }
}

interface WriteFailure {
  code: string;
  message?: string;
  pattern: RegExp;
  suggestion: (id: number | undefined) => string;
}

// Domain refusals of create, start and plan changes, told apart by the
// API's text only to give a better next step.
const WRITE_FAILURES: WriteFailure[] = [
  {
    code: 'TIR_NO_CAPACITY',
    pattern: /inventory temporarily unavailable/i,
    suggestion: () =>
      `Try again later, or pick a plan with available: yes in \`${formatTirCommand('container plan list')}\`.`
  },
  {
    code: 'TIR_INSUFFICIENT_CREDIT',
    pattern: /insufficient credits/i,
    suggestion: () => 'Add credit in MyAccount, then run the command again.'
  },
  {
    code: 'TIR_CONTAINER_SPOT_PREEMPTED',
    message:
      'This spot container was reclaimed and cannot be started again on a spot plan.',
    pattern: /terminated spot instance/i,
    suggestion: (id) =>
      `Move it to a CPU or GPU plan with \`${formatTirCommand(`container upgrade ${id ?? '<containerId>'} --plan-id <planId>`)}\`.`
  }
];

// A saved image cannot be deleted while a container or endpoint still runs it.
// The API names the resources in parentheses; keep them and say how to proceed.
export function explainSavedImageDelete(
  error: unknown,
  savedImageId: number
): unknown {
  if (!(error instanceof AppError) || error.httpStatus !== 400) {
    return error;
  }
  const text = `${tirApiText(error)} ${error.message}`;
  if (!/currently in use by one or more resources/i.test(text)) {
    return error;
  }
  const names = /\(([^)]*)\)/.exec(text)?.[1];
  return rebuildError(error, {
    code: 'TIR_CONTAINER_SAVED_IMAGE_IN_USE',
    message:
      names === undefined || names === ''
        ? `Saved image ${savedImageId} is still in use by another resource.`
        : `Saved image ${savedImageId} is still in use by ${names}.`,
    suggestion: `Point each resource at another image first with \`${formatTirCommand('container update <id> --image-version-id <id>')}\`, then delete the saved image again.`
  });
}

export function explainWriteError(
  error: unknown,
  id: number | undefined
): unknown {
  if (
    !(error instanceof AppError) ||
    (error.httpStatus !== 400 && error.httpStatus !== 412)
  ) {
    return error;
  }
  const text = `${tirApiText(error)} ${error.message}`;
  const failure = WRITE_FAILURES.find((candidate) =>
    candidate.pattern.test(text)
  );
  return failure === undefined
    ? error
    : rebuildError(error, {
        code: failure.code,
        ...(failure.message === undefined ? {} : { message: failure.message }),
        suggestion: failure.suggestion(id)
      });
}
