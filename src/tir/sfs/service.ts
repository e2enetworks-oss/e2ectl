import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  formatTirCommand,
  isOutcomeUnknown,
  rebuildError,
  tirApiText
} from '../api.js';
import type { TirSfsClient } from './client.js';
import type {
  TirSfsApiItem,
  TirSfsContextOptions,
  TirSfsCreateCommandResult,
  TirSfsCreateOptions,
  TirSfsDeleteCommandResult,
  TirSfsDeleteOptions,
  TirSfsGetCommandResult,
  TirSfsItem,
  TirSfsListCommandResult,
  TirSfsResizeCommandResult,
  TirSfsResizeOptions
} from './types.js';

// The console's SFS rules: a lowercase letter first, then lowercase
// letters, digits and dashes, no dash at the end, 30 characters at most.
export const TIR_STORAGE_NAME_PATTERN = /^[a-z](?:[-a-z0-9]*[a-z0-9])?$/;
const SFS_NAME_MAX_LENGTH = 30;
const SFS_MIN_SIZE_GB = 250;

export interface TirSfsServiceDependencies {
  confirm(message: string): Promise<boolean>;
  prompt(message: string): Promise<string>;
  createTirSfsClient(credentials: ResolvedTirCredentials): TirSfsClient;
  isInteractive: boolean;
  store: CredentialResolutionStore;
}

export class TirSfsService {
  constructor(private readonly dependencies: TirSfsServiceDependencies) {}

  async list(options: TirSfsContextOptions): Promise<TirSfsListCommandResult> {
    const client = await this.createClient(options);
    return { action: 'list', items: (await client.listSfs()).map(toSfsItem) };
  }

  async get(
    sfsId: string,
    options: TirSfsContextOptions
  ): Promise<TirSfsGetCommandResult> {
    const id = assertSfsId(sfsId);
    const client = await this.createClient(options);
    return { action: 'get', item: toSfsItem(await readSfs(client, id)) };
  }

  async create(
    options: TirSfsCreateOptions
  ): Promise<TirSfsCreateCommandResult> {
    const name = assertSfsName(options.name);
    const size = normalizeMinimumInteger(
      options.size,
      'SFS size (GB)',
      '--size',
      SFS_MIN_SIZE_GB
    );
    const client = await this.createClient(options);

    try {
      const created = await client.createSfs({ disk_size: size, name });
      return { action: 'create', items: [toSfsItem(created)], waited: false };
    } catch (error: unknown) {
      throw rewriteSfsError(error, { name });
    }
  }

  async resize(
    sfsId: string,
    options: TirSfsResizeOptions
  ): Promise<TirSfsResizeCommandResult> {
    const id = assertSfsId(sfsId);
    const size = normalizeMinimumInteger(
      options.size,
      'SFS size (GB)',
      '--size',
      SFS_MIN_SIZE_GB
    );
    const client = await this.createClient(options);
    const current = toSfsItem(await readSfs(client, id));

    if (current.size_gb === size) {
      return unchanged(id, current);
    }

    if (current.size_gb !== null && size < current.size_gb) {
      throw new CliError(`--size must be larger than ${current.size_gb} GB.`, {
        code: 'USAGE',
        details: [`SFS ${id} is ${current.size_gb} GB; it can only grow.`],
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass --size above ${current.size_gb}.`
      });
    }

    try {
      const updated = await client.updateSfs(id, size);
      return {
        action: 'resize',
        changed: true,
        item: toSfsItem(updated),
        sfs_id: id,
        waited: false
      };
    } catch (error: unknown) {
      throw rewriteSfsError(error, { id });
    }
  }

  async delete(
    sfsId: string,
    options: TirSfsDeleteOptions
  ): Promise<TirSfsDeleteCommandResult> {
    const id = assertSfsId(sfsId);
    const client = await this.createClient(options);
    // The name is read only when it will be asked for, so --force and a
    // script without a terminal behave as before.
    const name =
      options.force === true || !this.dependencies.isInteractive
        ? ''
        : (await readSfs(client, id)).name;
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete SFS ${id} and every file on it? This cannot be undone.`,
      'SFS name',
      name
    );
    if (!confirmed) {
      return { action: 'delete', cancelled: true, sfs_id: id, waited: false };
    }

    try {
      await client.deleteSfs(id);
    } catch (error: unknown) {
      throw rewriteSfsError(error, { id });
    }

    return { action: 'delete', cancelled: false, sfs_id: id, waited: false };
  }

  private async createClient(
    options: TirSfsContextOptions
  ): Promise<TirSfsClient> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return this.dependencies.createTirSfsClient(credentials);
  }
}

// The stored name of an SFS, which training cluster mounts must repeat.
export async function getTirSfsName(
  client: TirSfsClient,
  id: number
): Promise<string> {
  return (await readSfs(client, id)).name;
}

async function readSfs(
  client: TirSfsClient,
  id: number
): Promise<TirSfsApiItem> {
  try {
    return await client.getSfs(id);
  } catch (error: unknown) {
    throw rewriteSfsError(error, { id });
  }
}

function unchanged(id: number, item: TirSfsItem): TirSfsResizeCommandResult {
  return {
    action: 'resize',
    changed: false,
    item,
    sfs_id: id,
    waited: false
  };
}

function assertSfsId(value: string): number {
  return normalizePositiveId(value, 'SFS ID', '<sfsId>');
}

function assertSfsName(value: string): string {
  const name = normalizeRequiredString(value, 'SFS name', '--name');
  if (
    name.length > SFS_NAME_MAX_LENGTH ||
    !TIR_STORAGE_NAME_PATTERN.test(name)
  ) {
    throw new CliError(`SFS name "${name}" is not allowed.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Use up to ${SFS_NAME_MAX_LENGTH} lowercase letters, digits and dashes, starting with a letter and not ending with a dash.`
    });
  }

  return name;
}

// The SFS texts worth a clearer message. The API answers "in use" with a
// 404 and resize failures with 400 or 412, so the text decides, not the
// status.
function rewriteSfsError(
  error: unknown,
  context: { id?: number; name?: string }
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  const text = tirApiText(error);
  if (/SFS (creation|updation|deletion) failed/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      suggestion: `Check \`${formatTirCommand(context.id === undefined ? 'sfs list' : `sfs get ${context.id}`)}\` before running it again.`
    });
  }
  return isOutcomeUnknown(error)
    ? error
    : rewriteSfsRefusal(error, text, context);
}

function rewriteSfsRefusal(
  error: AppError,
  text: string,
  context: { id?: number; name?: string }
): AppError {
  const inUse = /The following services are using SFS\s*:\s*(.*)$/s.exec(text);
  if (inUse !== null) {
    return rebuildError(error, {
      code: 'TIR_SFS_IN_USE',
      message: `SFS ${context.id ?? ''} is mounted on: ${inUse[1]?.trim() ?? ''}.`,
      suggestion: 'Unmount it first, then delete it.'
    });
  }

  if (/SFS is currently mounted/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_SFS_IN_USE',
      message: `SFS ${context.id ?? ''} is still mounted.`,
      suggestion: 'Unmount it first, then delete it.'
    });
  }

  if (/SFS does not exist/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_NOT_FOUND',
      message: `SFS ${context.id ?? ''} was not found.`,
      suggestion: `Run \`${formatTirCommand('sfs list')}\` to see the SFS in this project and location.`
    });
  }

  if (/same name already exists/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_SFS_NAME_TAKEN',
      message: `An SFS named "${context.name ?? ''}" already exists in this project.`,
      suggestion: 'Choose another --name.'
    });
  }

  if (/Insufficient Credits/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_INSUFFICIENT_CREDIT',
      suggestion: 'Add credits in the console.'
    });
  }

  return error;
}

export function toSfsItem(sfs: TirSfsApiItem): TirSfsItem {
  return {
    created_at: sfs.created_at ?? null,
    id: sfs.id,
    location: sfs.location ?? null,
    name: sfs.name,
    size_gb: parseGb(sfs.size_in_gb)
  };
}

// "1500 GB" -> 1500.
function parseGb(value: string | null | undefined): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*GB\s*$/i.exec(value ?? '');
  return match === null ? null : Number(match[1]);
}
