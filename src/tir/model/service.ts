import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeListFilter,
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { formatTirCommand, tirApiText, toTirStatus } from '../api.js';
import {
  downloadFromUrl,
  expectObjectGone,
  objectFolder,
  objectNotFound,
  readUploadFile,
  resolveDownloadPath,
  uploadObjectName,
  uploadToUrl,
  type TransferProgress
} from '../transfer.js';
import type { TirModelClient } from './client.js';
import type {
  TirModelApiItem,
  TirModelContextOptions,
  TirModelCreateCommandResult,
  TirModelCreateOptions,
  TirModelCredentialCommandResult,
  TirModelDeleteCommandResult,
  TirModelDeleteOptions,
  TirModelGetCommandResult,
  TirModelItem,
  TirModelListCommandResult,
  TirModelListOptions,
  TirModelObjectDeleteCommandResult,
  TirModelObjectDeleteOptions,
  TirModelObjectDownloadCommandResult,
  TirModelObjectDownloadOptions,
  TirModelObjectListCommandResult,
  TirModelObjectApiItem,
  TirModelObjectListOptions,
  TirModelObjectItem,
  TirModelObjectUploadCommandResult,
  TirModelObjectUploadOptions,
  TirModelStorageType
} from './types.js';

// A repository name is a full match, and the console caps it at 50.
const MODEL_NAME_PATTERN = /^[a-z](?:[-a-z0-9]*[a-z0-9])?$/;
const MODEL_NAME_MAX_LENGTH = 50;

const STORAGE_BILLING_WARNING =
  'Storage for this model is billed at the Object Storage rate.';

export interface TirModelServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirModelClient(credentials: ResolvedTirCredentials): TirModelClient;
  isInteractive: boolean;
  promptSecret(message: string): Promise<string>;
  readText(path: string, flag: string): Promise<string>;
  store: CredentialResolutionStore;
  // Set only when stderr is a terminal.
  transferProgress: TransferProgress | undefined;
}

export class TirModelService {
  constructor(private readonly dependencies: TirModelServiceDependencies) {}

  async list(options: TirModelListOptions): Promise<TirModelListCommandResult> {
    const client = await this.createClient(options);
    const rows = await this.runRead(() => client.listModels(), {});
    const given = options.name ?? [];
    const names = given.length === 0 ? [] : normalizeListFilter(given);

    return {
      action: 'list',
      items: rows
        .filter(
          (row) =>
            names.length === 0 || names.some((name) => row.name.includes(name))
        )
        .map(toTirModelItem)
    };
  }

  async get(
    modelId: string,
    options: TirModelContextOptions
  ): Promise<TirModelGetCommandResult> {
    const id = normalizeModelId(modelId);
    const client = await this.createClient(options);
    const row = await this.readModel(client, id);
    return {
      action: 'get',
      item: withCredentialHint(toTirModelItem(row), id)
    };
  }

  async create(
    options: TirModelCreateOptions
  ): Promise<TirModelCreateCommandResult> {
    const name = normalizeModelName(options.name);
    const body = await this.buildCreateBody(name, options);
    const client = await this.createClient(options);

    let created: TirModelApiItem;
    try {
      created = await client.createModel(body);
    } catch (error: unknown) {
      throw explainCreateError(error, name);
    }

    return {
      action: 'create',
      items: [withCredentialHint(toTirModelItem(created), created.id)],
      waited: false,
      warnings: [STORAGE_BILLING_WARNING]
    };
  }

  async delete(
    modelId: string,
    options: TirModelDeleteOptions
  ): Promise<TirModelDeleteCommandResult> {
    const id = normalizeModelId(modelId);
    const client = await this.createClient(options);
    const model = await this.readModel(client, id);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      deleteQuestion(model)
    );
    if (!confirmed) {
      return { action: 'delete', cancelled: true, model_id: id, waited: false };
    }

    try {
      await client.deleteModel(id);
    } catch (error: unknown) {
      throw explainDeleteError(error, id);
    }

    return { action: 'delete', cancelled: false, model_id: id, waited: false };
  }

  // The only command that prints the bucket keys.
  async getCredential(
    modelId: string,
    options: TirModelContextOptions
  ): Promise<TirModelCredentialCommandResult> {
    const id = normalizeModelId(modelId);
    const client = await this.createClient(options);
    const model = await this.readModel(client, id);
    const accessKey = model.access_key?.access_key ?? '';
    const secretKey = model.access_key?.secret_key ?? '';
    const bucketName = model.bucket?.bucket_name ?? '';
    const endpoint = model.bucket?.endpoint ?? '';
    const bucketUrl = model.bucket?.bucket_url ?? '';

    if ([accessKey, secretKey, bucketName, endpoint].includes('')) {
      throw new CliError(
        `E2E did not return the bucket credentials for model ${id}.`,
        {
          code: 'TIR_MODEL_KEY_UNREADABLE',
          exitCode: EXIT_CODES.general,
          suggestion: `Check \`${formatTirCommand(`model get ${id}`)}\`. If its status is ok, contact support.`
        }
      );
    }

    return {
      action: 'credential-get',
      item: {
        access_key: accessKey,
        bucket_name: bucketName,
        bucket_url: bucketUrl,
        endpoint,
        secret_key: secretKey
      },
      model_id: id
    };
  }

  async listObjects(
    modelId: string,
    options: TirModelObjectListOptions
  ): Promise<TirModelObjectListCommandResult> {
    const id = normalizeModelId(modelId);
    const prefix = options.prefix?.trim();
    const client = await this.createClient(options);
    const rows = await this.runRead(() => client.listObjects(id, prefix), {
      id
    });

    return {
      action: 'object-list',
      items: rows.map(toTirModelObjectItem),
      model_id: id
    };
  }

  async deleteObject(
    modelId: string,
    options: TirModelObjectDeleteOptions
  ): Promise<TirModelObjectDeleteCommandResult> {
    const id = normalizeModelId(modelId);
    const objectName = normalizeRequiredString(
      options.objectName,
      'Object name',
      '--object-name'
    );
    const client = await this.createClient(options);
    const model = await this.readModel(client, id);
    const listHint = formatTirCommand(`model object list ${id}`);
    // Delete never fails for a name that is not there.
    if (!(await this.hasObject(client, id, objectName))) {
      throw objectNotFound(objectName, listHint);
    }
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Delete ${objectName} from model repository ${model.name}?`
    );
    if (!confirmed) {
      return {
        action: 'object-delete',
        cancelled: true,
        model_id: id,
        object_name: objectName,
        waited: false
      };
    }

    try {
      await client.deleteObject(id, objectName);
    } catch (error: unknown) {
      throw explainObjectDeleteError(error, objectName);
    }
    await expectObjectGone(
      () => this.hasObject(client, id, objectName),
      objectName,
      listHint
    );

    return {
      action: 'object-delete',
      cancelled: false,
      model_id: id,
      object_name: objectName,
      waited: false
    };
  }

  async uploadObject(
    modelId: string,
    options: TirModelObjectUploadOptions
  ): Promise<TirModelObjectUploadCommandResult> {
    const id = normalizeModelId(modelId);
    const file = await readUploadFile(
      normalizeRequiredString(options.file, 'File', '--file'),
      `Upload it with mc or another S3 tool: \`${formatTirCommand(`model credential get ${id}`)}\` prints the keys.`
    );
    const objectName = uploadObjectName(file.path, options.folder);
    const client = await this.createClient(options);
    await this.readModel(client, id);
    const url = await this.runRead(
      () => client.getObjectUrl(id, objectName, 'upload'),
      { id }
    );
    await uploadToUrl(
      url,
      file,
      objectName,
      this.dependencies.transferProgress
    );
    return {
      action: 'object-upload',
      model_id: id,
      object_name: objectName,
      size_bytes: file.size
    };
  }

  async downloadObject(
    modelId: string,
    options: TirModelObjectDownloadOptions
  ): Promise<TirModelObjectDownloadCommandResult> {
    const id = normalizeModelId(modelId);
    const objectName = normalizeRequiredString(
      options.objectName,
      'Object name',
      '--object-name'
    );
    const target = await resolveDownloadPath(
      objectName,
      options.output,
      options.force ?? false
    );
    const client = await this.createClient(options);
    await this.readModel(client, id);
    const url = await this.runRead(
      () => client.getObjectUrl(id, objectName, 'download'),
      { id }
    );
    const size = await downloadFromUrl(
      url,
      target,
      objectName,
      this.dependencies.transferProgress
    );
    return {
      action: 'object-download',
      model_id: id,
      object_name: objectName,
      path: target,
      size_bytes: size
    };
  }

  private async hasObject(
    client: TirModelClient,
    id: number,
    objectName: string
  ): Promise<boolean> {
    const rows = await this.runRead(
      () => client.listObjects(id, objectFolder(objectName)),
      { id }
    );
    return rows.some((row) => row.name === objectName);
  }

  private async buildCreateBody(
    name: string,
    options: TirModelCreateOptions
  ): Promise<Record<string, unknown>> {
    const storageType = options.storageType;
    switch (storageType) {
      case 'new':
        rejectUnusedBucketFlags(options);
        return { model_type: 'custom', name, storage_type: 'managed' };
      case 'existing':
        if (
          options.accessKey !== undefined ||
          options.secretKeyFile !== undefined
        ) {
          throw usage(
            'An existing EOS bucket does not need keys.',
            'Drop --access-key and --secret-key-file.'
          );
        }
        return {
          bucket_name: requireBucket(options.bucket),
          model_type: 'custom',
          name,
          storage_type: 'e2e_s3'
        };
      case 'external': {
        const accessKey = normalizeRequiredString(
          options.accessKey ?? '',
          'Access key',
          '--access-key'
        );
        const secretKey = await this.readSecretKey(options.secretKeyFile);
        return {
          access_key: accessKey,
          bucket_name: requireBucket(options.bucket),
          model_type: 'custom',
          name,
          secret_key: secretKey,
          storage_type: 'external'
        };
      }
    }
  }

  private async readSecretKey(
    secretKeyFile: string | undefined
  ): Promise<string> {
    if (secretKeyFile !== undefined) {
      const text = await this.dependencies.readText(
        normalizeRequiredString(
          secretKeyFile,
          'Secret key file',
          '--secret-key-file'
        ),
        '--secret-key-file'
      );
      const value = text.trim();
      if (value === '') {
        throw usage(
          'The secret key file is empty.',
          'Put the bucket secret key in the file, or use - to pipe it in.'
        );
      }
      return value;
    }

    if (!this.dependencies.isInteractive) {
      throw usage(
        'An external bucket needs its secret key.',
        'Pass --secret-key-file <path|-> (never the key on the command line).'
      );
    }

    const value = (
      await this.dependencies.promptSecret('Bucket secret key: ')
    ).trim();
    if (value === '') {
      throw usage(
        'The secret key cannot be empty.',
        'Type the bucket secret key.'
      );
    }
    return value;
  }

  private async createClient(
    options: TirModelContextOptions
  ): Promise<TirModelClient> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return this.dependencies.createTirModelClient(credentials);
  }

  private async readModel(
    client: TirModelClient,
    id: number
  ): Promise<TirModelApiItem> {
    return this.runRead(() => client.getModel(id), { id });
  }

  private async runRead<T>(
    run: () => Promise<T>,
    context: { id?: number }
  ): Promise<T> {
    try {
      return await run();
    } catch (error: unknown) {
      throw explainReadError(error, context);
    }
  }
}

function rejectUnusedBucketFlags(options: TirModelCreateOptions): void {
  if (
    options.bucket !== undefined ||
    options.accessKey !== undefined ||
    options.secretKeyFile !== undefined
  ) {
    throw usage(
      'A new bucket takes no --bucket, --access-key or --secret-key-file.',
      'Drop them, or use --storage-type existing or external.'
    );
  }
}

function requireBucket(bucket: string | undefined): string {
  return normalizeRequiredString(bucket ?? '', 'Bucket name', '--bucket');
}

function normalizeModelName(value: string): string {
  const name = normalizeRequiredString(value, 'Model name', '--name');
  if (name.length > MODEL_NAME_MAX_LENGTH || !MODEL_NAME_PATTERN.test(name)) {
    throw usage(
      `Model name "${name}" is not allowed.`,
      `Use 1-${MODEL_NAME_MAX_LENGTH} characters: a lowercase letter first, then lowercase letters, digits or dashes, ending in a letter or digit.`
    );
  }
  return name;
}

function normalizeModelId(value: string): number {
  return normalizePositiveId(value, 'Model ID', '<modelId>');
}

function toTirModelItem(row: TirModelApiItem): TirModelItem {
  return {
    bucket: {
      bucket_name: row.bucket?.bucket_name ?? null,
      bucket_url: row.bucket?.bucket_url ?? null,
      endpoint: row.bucket?.endpoint ?? null
    },
    created_at: row.created_at ?? null,
    id: row.id,
    model_type: row.model_type ?? null,
    name: row.name,
    score: row.score ?? {},
    status: typeof row.status === 'string' ? toTirStatus(row.status) : null,
    storage_type: row.storage_type ?? null,
    updated_at: row.updated_at ?? null
  };
}

function withCredentialHint(item: TirModelItem, id: number): TirModelItem {
  return { ...item, credential_hint: `e2ectl tir model credential get ${id}` };
}

function toTirModelObjectItem(row: TirModelObjectApiItem): TirModelObjectItem {
  return {
    is_dir: row.is_dir === true,
    last_modified: row.lastModified ?? null,
    name: row.name,
    size: row.size ?? null
  };
}

function deleteQuestion(model: TirModelApiItem): string {
  const bucket = model.bucket?.bucket_name ?? '';
  switch (model.storage_type) {
    case 'managed':
      return `Delete model repository ${model.name}? Its files are deleted and cannot be recovered.`;
    case 'e2e_s3':
    case 'existing':
    case 'external':
      return `Remove this model's access to bucket ${bucket}? The bucket and its files are kept.`;
    default:
      return `Delete model repository ${model.name}?`;
  }
}

function usage(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

function explainReadError(error: unknown, context: { id?: number }): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return new CliError(`Model repository ${context.id ?? ''} was not found.`, {
      cause: error,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('model list')}\` to see the repositories in this project and location.`
    });
  }
  return error;
}

function explainCreateError(error: unknown, name: string): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const text = tirApiText(error);
  if (/same name already exists/i.test(text)) {
    return new CliError(
      `A model repository named "${name}" already exists here.`,
      {
        cause: error,
        code: 'API_REQUEST_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion:
          'Choose another --name. A deleted repository keeps its name, so it cannot be reused.'
      }
    );
  }
  return error;
}

function explainDeleteError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const text = tirApiText(error);
  if (/delete inference service before deleting the model/i.test(text)) {
    return new CliError(`Model repository ${id} is used by a model endpoint.`, {
      cause: error,
      code: 'TIR_MODEL_IN_USE',
      exitCode: EXIT_CODES.general,
      suggestion:
        'Delete the endpoint that uses it with `e2ectl tir endpoint delete <id>`, then retry.'
    });
  }
  if (error.httpStatus === 404) {
    return explainReadError(error, { id });
  }
  return error;
}

function explainObjectDeleteError(error: unknown, objectName: string): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return new CliError(`Object "${objectName}" was not found in the bucket.`, {
      cause: error,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: 'Run `e2ectl tir model object list <id>` to see the keys.'
    });
  }
  return error;
}

export type { TirModelStorageType };
