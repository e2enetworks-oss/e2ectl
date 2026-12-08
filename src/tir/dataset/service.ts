import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus
} from '../api.js';
import type { TirDatasetClient } from './client.js';
import type {
  TirDatasetApiItem,
  TirDatasetContextOptions,
  TirDatasetCreateCommandResult,
  TirDatasetCreateOptions,
  TirDatasetCredentialCommandResult,
  TirDatasetDeleteCommandResult,
  TirDatasetDeleteOptions,
  TirDatasetGetCommandResult,
  TirDatasetItem,
  TirDatasetListCommandResult,
  TirDatasetListOptions,
  TirDatasetUpdateCommandResult,
  TirDatasetUpdateOptions
} from './types.js';

// Lowercase letters, digits and dashes, starting and ending with a letter
// or digit. An object storage name is also the bucket name, so it needs 3
// characters too.
const DATASET_NAME_PATTERN = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/;
const DATASET_NAME_MAX_LENGTH = 50;
const BUCKET_NAME_MIN_LENGTH = 3;
const DISK_MIN_SIZE_GB = 10;
const DATASET_POLL_INTERVAL_MS = 5_000;
export const DATASET_DEFAULT_WAIT_TIMEOUT = '10m';

const BLOCK_RESIZE_NOTE =
  'The VM sees the new size only after you detach the disk and attach it again. Unmount it inside the VM first.';

export interface TirDatasetServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirDatasetClient(credentials: ResolvedTirCredentials): TirDatasetClient;
  isInteractive: boolean;
  // Tests shorten the wait between reads.
  pollIntervalMs?: number;
  progress(line: string): void;
  store: CredentialResolutionStore;
}

export class TirDatasetService {
  constructor(private readonly dependencies: TirDatasetServiceDependencies) {}

  async list(
    options: TirDatasetListOptions
  ): Promise<TirDatasetListCommandResult> {
    const { client } = await this.createClient(options);
    let rows: TirDatasetApiItem[];
    try {
      rows = await client.listDatasets();
    } catch (error: unknown) {
      throw rewriteDatasetError(error, {});
    }

    // PFS rows belong to tir pfs.
    const items = rows
      .filter((row) =>
        ['e2e_s3', 'managed', 'pvc'].includes(row.storage_type ?? '')
      )
      .map(toDatasetItem)
      .filter(
        (item) => options.type === undefined || item.type === options.type
      );
    return { action: 'list', items };
  }

  async get(
    datasetId: string,
    options: TirDatasetContextOptions
  ): Promise<TirDatasetGetCommandResult> {
    const id = assertDatasetId(datasetId);
    const { client } = await this.createClient(options);
    return {
      action: 'get',
      item: toDatasetItem(await readDataset(client, id))
    };
  }

  async create(
    options: TirDatasetCreateOptions
  ): Promise<TirDatasetCreateCommandResult> {
    const name = assertDatasetName(options.name, options.type);
    const timeoutMs =
      options.wait === true ? parseWaitTimeout(options.waitTimeout) : undefined;
    const body =
      options.type === 'eos'
        ? buildEosBody(name, options)
        : buildDiskBody(name, options);
    const { client, location } = await this.createClient(options);

    if (options.type === 'eos') {
      assertEncryptionLocation(options.encryption, location);
      await assertBucketNameFree(client, name);
    }

    let created: TirDatasetApiItem;
    try {
      created = await client.createDataset(body);
    } catch (error: unknown) {
      throw rewriteDatasetError(error, { name });
    }

    if (timeoutMs === undefined) {
      return {
        action: 'create',
        items: [toDatasetItem(created)],
        waited: false
      };
    }

    const ready = await afterWrite(created.id, () =>
      this.waitUntilReady(client, created.id, timeoutMs)
    );
    return { action: 'create', items: [ready], waited: true };
  }

  async update(
    datasetId: string,
    options: TirDatasetUpdateOptions
  ): Promise<TirDatasetUpdateCommandResult> {
    const id = assertDatasetId(datasetId);
    const size = normalizeMinimumInteger(
      options.size,
      'Disk size (GB)',
      '--size',
      DISK_MIN_SIZE_GB
    );
    const { client } = await this.createClient(options);
    const current = toDatasetItem(await readDataset(client, id));
    assertResizable(current, size);

    if (current.size_gb === size) {
      return {
        action: 'update',
        changed: false,
        dataset_id: id,
        item: current,
        waited: false
      };
    }

    try {
      await client.resizeDataset(id, size);
    } catch (error: unknown) {
      throw rewriteDatasetError(error, { id });
    }

    const item = await afterWrite(id, async () =>
      toDatasetItem(await readDataset(client, id))
    );
    return {
      action: 'update',
      changed: true,
      dataset_id: id,
      item,
      waited: false,
      ...(current.volume_mode === 'block'
        ? { warnings: [BLOCK_RESIZE_NOTE] }
        : {})
    };
  }

  async delete(
    datasetId: string,
    options: TirDatasetDeleteOptions
  ): Promise<TirDatasetDeleteCommandResult> {
    const id = assertDatasetId(datasetId);
    const { client } = await this.createClient(options);
    // Read first: the question says what the delete takes with it.
    const dataset = await readDataset(client, id);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      deleteQuestion(dataset)
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        dataset_id: id,
        waited: false
      };
    }

    try {
      await client.deleteDataset(id);
    } catch (error: unknown) {
      throw rewriteDatasetError(error, { id, operation: 'delete' });
    }

    return {
      action: 'delete',
      cancelled: false,
      dataset_id: id,
      waited: false
    };
  }

  // The one dataset command that prints the secret key.
  async getCredential(
    datasetId: string,
    options: TirDatasetContextOptions
  ): Promise<TirDatasetCredentialCommandResult> {
    const id = assertDatasetId(datasetId);
    const { client } = await this.createClient(options);
    const dataset = await readDataset(client, id);

    if (dataset.storage_type === 'pvc') {
      throw new CliError('Disk datasets have no upload key.', {
        code: 'TIR_DATASET_NO_KEY',
        exitCode: EXIT_CODES.general,
        suggestion: `Copy data in from an instance that mounts it at /datasets/${dataset.name}.`
      });
    }

    const accessKey = dataset.access_key?.access_key ?? '';
    const secretKey = dataset.access_key?.secret_key ?? '';
    const bucket = dataset.bucket?.bucket_name ?? '';
    const endpoint = dataset.bucket?.endpoint ?? '';
    if ([accessKey, secretKey, bucket, endpoint].includes('')) {
      throw new CliError(
        `E2E did not return the upload key for dataset ${id}.`,
        {
          code: 'TIR_DATASET_KEY_UNREADABLE',
          exitCode: EXIT_CODES.general,
          suggestion: `Check \`${formatTirCommand(`dataset get ${id}`)}\`; a dataset that is still pending has no key yet. If its status is ok, contact support.`
        }
      );
    }

    return {
      action: 'credential-get',
      dataset_id: id,
      item: { access_key: accessKey, bucket, endpoint, secret_key: secretKey }
    };
  }

  private async waitUntilReady(
    client: TirDatasetClient,
    id: number,
    timeoutMs: number
  ): Promise<TirDatasetItem> {
    const result = await waitForStatus({
      describe: (item: TirDatasetItem) => item.status ?? 'unknown',
      isDone: (item) => item.status === 'ok',
      isFailed: (item) => item.status === 'error',
      label: `Dataset ${id}`,
      poll: {
        intervalMs:
          this.dependencies.pollIntervalMs ?? DATASET_POLL_INTERVAL_MS,
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => {
        try {
          return toDatasetItem(await readDataset(client, id));
        } catch (error: unknown) {
          throw retryableSyncFailure(error);
        }
      }
    });

    if (result === undefined) {
      throw tirWaitTimeoutError({ id, noun: 'Dataset', product: 'dataset' });
    }

    if (result.failed) {
      throw new CliError(`Dataset ${id} failed (status error).`, {
        code: 'TIR_DATASET_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: `Delete it with \`${formatTirCommand(`dataset delete ${id}`)}\` and try again, or contact support.`
      });
    }

    return result.value;
  }

  private async createClient(
    options: TirDatasetContextOptions
  ): Promise<{ client: TirDatasetClient; location: string | undefined }> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      client: this.dependencies.createTirDatasetClient(credentials),
      location: credentials.location
    };
  }
}

// A detail read answers 412 when its status sync fails for a moment. In a
// wait that counts as a failed read worth trying again (exit 5), so one
// hiccup does not end it.
function retryableSyncFailure(error: unknown): unknown {
  return error instanceof AppError &&
    error.httpStatus === 412 &&
    /Unable to fetch dataset details/i.test(tirApiText(error))
    ? rebuildError(error, {
        code: error.code,
        exitCode: EXIT_CODES.network,
        suggestion: error.suggestion
      })
    : error;
}

// The stored name of a dataset, which training cluster mounts must repeat.
export async function getTirDatasetName(
  client: TirDatasetClient,
  id: number
): Promise<string> {
  return (await readDataset(client, id)).name;
}

// PFS rows share the dataset routes but belong to tir pfs.
async function readDataset(
  client: TirDatasetClient,
  id: number
): Promise<TirDatasetApiItem> {
  let dataset: TirDatasetApiItem;
  try {
    dataset = await client.getDataset(id);
  } catch (error: unknown) {
    throw rewriteDatasetError(error, { id });
  }

  if (dataset.storage_type === 'pfs') {
    throw new CliError(`Dataset ${id} is a PFS.`, {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Use \`${formatTirCommand(`pfs get ${id}`)}\`.`
    });
  }

  return dataset;
}

function assertDatasetId(value: string): number {
  return normalizePositiveId(value, 'Dataset ID', '<datasetId>');
}

function assertDatasetName(value: string, type: string): string {
  const name = normalizeRequiredString(value, 'Dataset name', '--name');
  const minimum = type === 'eos' ? BUCKET_NAME_MIN_LENGTH : 1;
  if (
    name.length < minimum ||
    name.length > DATASET_NAME_MAX_LENGTH ||
    !DATASET_NAME_PATTERN.test(name)
  ) {
    throw usage(
      `Dataset name "${name}" is not allowed.`,
      `Use ${minimum}-${DATASET_NAME_MAX_LENGTH} lowercase letters, digits and dashes, starting and ending with a letter or digit.${type === 'eos' ? ' For object storage it is also the bucket name.' : ''}`
    );
  }

  return name;
}

function buildEosBody(
  name: string,
  options: TirDatasetCreateOptions
): Record<string, unknown> {
  if (options.size !== undefined || options.volumeMode !== undefined) {
    throw usage(
      '--size and --volume-mode are for disk datasets.',
      'Drop them, or pass --type disk.'
    );
  }

  const encrypted = options.encryption !== 'none';
  return {
    bucket_name: name,
    encryption_enable: encrypted,
    ...(encrypted ? { encryption_type: options.encryption } : {}),
    name,
    storage_type: 'managed'
  };
}

function buildDiskBody(
  name: string,
  options: TirDatasetCreateOptions
): Record<string, unknown> {
  if (options.size === undefined) {
    throw usage(
      'A disk dataset needs --size.',
      'Pass --size in GB, 10 or more.'
    );
  }
  if (options.encryption === 'sse-c') {
    throw usage(
      'Disk datasets take --encryption none or sse-kms.',
      'Pass --encryption none or --encryption sse-kms.'
    );
  }

  const volumeMode = options.volumeMode ?? 'filesystem';
  if (volumeMode === 'block' && options.encryption !== 'none') {
    throw usage(
      'Block disk datasets cannot be encrypted.',
      'Drop --encryption, or use --volume-mode filesystem.'
    );
  }

  return {
    // The API encrypts disks unless told not to, and fails where it cannot,
    // so this is always sent.
    encryption_enable: options.encryption === 'sse-kms',
    ...(options.encryption === 'sse-kms' ? { encryption_type: 'sse-kms' } : {}),
    name,
    pvc: {
      disk_size: normalizeMinimumInteger(
        options.size,
        'Disk size (GB)',
        '--size',
        DISK_MIN_SIZE_GB
      ),
      pvc_type: 'custom_pvc',
      volume_mode: volumeMode === 'block' ? 'Block' : 'Filesystem'
    },
    storage_type: 'pvc'
  };
}

function assertEncryptionLocation(
  encryption: string,
  location: string | undefined
): void {
  if (encryption !== 'none' && location?.trim().toLowerCase() !== 'delhi') {
    throw usage(
      'Object storage encryption is offered in Delhi only.',
      'Drop --encryption, or pass --location Delhi.'
    );
  }
}

// Bucket names are one namespace for every E2E Object Storage account.
// When the check itself fails (412), create goes ahead and decides.
async function assertBucketNameFree(
  client: TirDatasetClient,
  name: string
): Promise<void> {
  let availability;
  try {
    availability = await client.checkBucketName(name);
  } catch (error: unknown) {
    if (error instanceof AppError && error.httpStatus === 412) {
      return;
    }
    throw error;
  }

  if (availability.is_available === false) {
    throw new CliError(
      `Bucket name "${name}" is taken: ${availability.reason ?? 'not available'}.`,
      {
        code: 'TIR_DATASET_NAME_TAKEN',
        exitCode: EXIT_CODES.general,
        suggestion:
          'Bucket names are shared across all E2E Object Storage accounts; choose another --name.'
      }
    );
  }
}

function assertResizable(dataset: TirDatasetItem, size: number): void {
  if (dataset.type !== 'disk') {
    throw new CliError(
      `Dataset ${dataset.id} is object storage; only disk datasets can be resized.`,
      {
        code: 'TIR_DATASET_NOT_DISK',
        exitCode: EXIT_CODES.general
      }
    );
  }

  if (dataset.size_gb !== null && size < dataset.size_gb) {
    throw usage(
      `--size must be larger than ${dataset.size_gb} GB.`,
      `Pass --size above ${dataset.size_gb}; disks can only grow.`
    );
  }
}

function deleteQuestion(dataset: TirDatasetApiItem): string {
  const bucket = dataset.bucket?.bucket_name ?? '';
  switch (dataset.storage_type) {
    case 'managed':
      return `Delete dataset ${dataset.id} and its bucket ${bucket}, with every object in it? This cannot be undone.`;
    case 'e2e_s3':
      return `Delete dataset ${dataset.id}? Its bucket ${bucket} and objects stay; only TIR's key to it is removed.`;
    default:
      return `Delete disk dataset ${dataset.id} and its data? This cannot be undone.`;
  }
}

function usage(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

// The dataset texts worth a clearer message or code.
function rewriteDatasetError(
  error: unknown,
  context: { id?: number; name?: string; operation?: 'delete' }
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  const text = tirApiText(error);
  const rules: [RegExp, () => AppError][] = [
    [
      /Dataset not found/i,
      () =>
        rebuildError(error, {
          code: 'TIR_NOT_FOUND',
          message: `Dataset ${context.id ?? ''} was not found.`,
          suggestion: `Run \`${formatTirCommand('dataset list')}\` to see the datasets in this project and location.`
        })
    ],
    [
      /Cannot delete dataset as it is being used/i,
      () =>
        rebuildError(error, {
          code: 'TIR_DATASET_IN_USE',
          suggestion: 'Detach it from those first, then delete it.'
        })
    ],
    [
      /Storage with this name already exists/i,
      () =>
        rebuildError(error, {
          code: 'TIR_DATASET_NAME_TAKEN',
          message: `Storage named "${context.name ?? ''}" already exists in this project.`,
          suggestion:
            'Choose another --name. Names of deleted datasets cannot be reused.'
        })
    ],
    [
      /deletion failed/i,
      () =>
        context.operation === 'delete'
          ? rebuildError(error, {
              code: 'TIR_DATASET_BUSY',
              exitCode: EXIT_CODES.general,
              message: `Dataset ${context.id ?? ''} could not be deleted yet`,
              suggestion: `If an instance or VM that mounted it was deleted or detached moments ago, wait a few seconds and run the command again; \`${formatTirCommand(`dataset get ${context.id ?? ''}`)}\` shows \`mounted\`.`
            })
          : rebuildError(error, {
              code: 'TIR_WRITE_UNCERTAIN',
              suggestion: `Check \`${formatTirCommand('dataset list')}\` before running it again.`
            })
    ],
    [
      /creation failed|updation failed/i,
      () =>
        rebuildError(error, {
          code: 'TIR_WRITE_UNCERTAIN',
          suggestion: `Check \`${formatTirCommand('dataset list')}\` before running it again.`
        })
    ],
    [
      /Unable to fetch dataset details/i,
      () =>
        rebuildError(error, {
          code: 'API_REQUEST_FAILED',
          suggestion: 'Try again in a minute.'
        })
    ],
    [
      /Insufficient Credits/i,
      () =>
        rebuildError(error, {
          code: 'TIR_INSUFFICIENT_CREDIT',
          suggestion: 'Add credits in the console.'
        })
    ]
  ];

  return rules.find(([pattern]) => pattern.test(text))?.[1]() ?? error;
}

// Never reads access_key or created_by: list and get output carry no
// secret and no person.
export function toDatasetItem(dataset: TirDatasetApiItem): TirDatasetItem {
  const volumeMode = readVolumeMode(dataset);
  const bucket = dataset.bucket ?? null;

  return {
    bucket: bucket?.bucket_name ?? null,
    created_at: dataset.created_at ?? null,
    encryption:
      dataset.encryption_enable === true
        ? (dataset.encryption_type ?? 'sse-kms')
        : 'none',
    endpoint: bucket?.endpoint ?? null,
    id: dataset.id,
    mounted: dataset.is_mounted_on_another_node ?? null,
    // Block disks are raw disks on a VM, not a folder.
    mount_path: volumeMode === 'block' ? null : `/datasets/${dataset.name}`,
    name: dataset.name,
    size_gb: dataset.pvc?.disk_size ?? null,
    status:
      typeof dataset.status === 'string' ? toTirStatus(dataset.status) : null,
    type: dataset.storage_type === 'pvc' ? 'disk' : 'eos',
    volume_mode: volumeMode
  };
}

function readVolumeMode(
  dataset: TirDatasetApiItem
): TirDatasetItem['volume_mode'] {
  if (dataset.pvc === undefined || dataset.pvc === null) {
    return null;
  }

  return dataset.pvc.volume_mode?.toLowerCase() === 'block'
    ? 'block'
    : 'filesystem';
}
