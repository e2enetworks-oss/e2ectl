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
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  isOutcomeUnknown,
  rebuildError,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus
} from '../api.js';
import { TIR_STORAGE_NAME_PATTERN } from '../sfs/index.js';
import type { TirPfsClient } from './client.js';
import type {
  TirPfsApiItem,
  TirPfsContextOptions,
  TirPfsCreateCommandResult,
  TirPfsCreateOptions,
  TirPfsDeleteCommandResult,
  TirPfsDeleteOptions,
  TirPfsGetCommandResult,
  TirPfsItem,
  TirPfsListCommandResult,
  TirPfsResizeCommandResult,
  TirPfsResizeOptions,
  TirPfsWaitOptions
} from './types.js';

const PFS_NAME_MAX_LENGTH = 50;
const PFS_MIN_SIZE_GB = 1000;
const PFS_POLL_INTERVAL_MS = 10_000;
export const PFS_DEFAULT_WAIT_TIMEOUT = '30m';

// The console offers PFS in Delhi only. Every PFS command, and every
// --pfs-id on a compute command, checks the location with this.
export function assertPfsLocation(location: string | undefined): void {
  if (location?.trim().toLowerCase() !== 'delhi') {
    throw new CliError('PFS is offered in Delhi only. Use --location Delhi.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Pass --location Delhi, or use an SFS (tir sfs) in other locations.'
    });
  }
}

export interface TirPfsServiceDependencies {
  confirm(message: string): Promise<boolean>;
  prompt(message: string): Promise<string>;
  createTirPfsClient(credentials: ResolvedTirCredentials): TirPfsClient;
  isInteractive: boolean;
  // Tests shorten the wait between reads.
  pollIntervalMs?: number;
  progress(line: string): void;
  store: CredentialResolutionStore;
}

export class TirPfsService {
  constructor(private readonly dependencies: TirPfsServiceDependencies) {}

  async list(options: TirPfsContextOptions): Promise<TirPfsListCommandResult> {
    const client = await this.createClient(options);
    return { action: 'list', items: (await client.listPfs()).map(toPfsItem) };
  }

  async get(
    pfsId: string,
    options: TirPfsContextOptions
  ): Promise<TirPfsGetCommandResult> {
    const id = assertPfsId(pfsId);
    const client = await this.createClient(options);
    return { action: 'get', item: toPfsItem(await readPfs(client, id)) };
  }

  async create(
    options: TirPfsCreateOptions
  ): Promise<TirPfsCreateCommandResult> {
    const name = assertPfsName(options.name);
    const size = assertPfsSize(options.size);
    const timeoutMs = readWaitTimeout(options);
    const client = await this.createClient(options);

    let created: TirPfsApiItem;
    try {
      created = await client.createPfs({ disk_size: size, name });
    } catch (error: unknown) {
      throw rewritePfsError(error, 'POST', { name });
    }

    if (timeoutMs === undefined) {
      return { action: 'create', items: [toPfsItem(created)], waited: false };
    }

    const ready = await afterWrite(created.id, () =>
      this.waitUntilSettled(client, created.id, timeoutMs)
    );
    return { action: 'create', items: [ready], waited: true };
  }

  async resize(
    pfsId: string,
    options: TirPfsResizeOptions
  ): Promise<TirPfsResizeCommandResult> {
    const id = assertPfsId(pfsId);
    const size = assertPfsSize(options.size);
    const timeoutMs = readWaitTimeout(options);
    const client = await this.createClient(options);
    const current = toPfsItem(await readPfs(client, id));

    if (current.size_gb === size) {
      return {
        action: 'resize',
        changed: false,
        item: current,
        pfs_id: id,
        waited: false
      };
    }

    if (current.size_gb !== null && size < current.size_gb) {
      throw new CliError(`--size must be larger than ${current.size_gb} GB.`, {
        code: 'USAGE',
        details: [`PFS ${id} is ${current.size_gb} GB; it can only grow.`],
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass --size above ${current.size_gb}.`
      });
    }

    if (current.status !== 'ok') {
      throw new CliError(
        `PFS ${id} is ${current.status ?? 'not ready'}; it can be resized only when it is ok.`,
        {
          code: 'TIR_PFS_NOT_READY',
          exitCode: EXIT_CODES.general,
          suggestion: `Check \`${formatTirCommand(`pfs get ${id}`)}\` and try again when the status is ok.`
        }
      );
    }

    try {
      await client.updatePfs(id, size);
    } catch (error: unknown) {
      throw rewritePfsError(error, 'PUT', { id });
    }

    return afterWrite(id, () => this.settleUpdate(client, id, size, timeoutMs));
  }

  async delete(
    pfsId: string,
    options: TirPfsDeleteOptions
  ): Promise<TirPfsDeleteCommandResult> {
    const id = assertPfsId(pfsId);
    const client = await this.createClient(options);
    // The name is read only when it will be asked for, so --force and a
    // script without a terminal behave as before.
    const name =
      options.force === true || !this.dependencies.isInteractive
        ? ''
        : (await readPfs(client, id)).name;
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete PFS ${id} and every file on it? This cannot be undone.`,
      'PFS name',
      name
    );
    if (!confirmed) {
      return { action: 'delete', cancelled: true, pfs_id: id, waited: false };
    }

    try {
      await client.deletePfs(id);
    } catch (error: unknown) {
      throw rewritePfsError(error, 'DELETE', { id });
    }

    return { action: 'delete', cancelled: false, pfs_id: id, waited: false };
  }

  // Everything after a resize went through.
  private async settleUpdate(
    client: TirPfsClient,
    id: number,
    size: number,
    timeoutMs: number | undefined
  ): Promise<TirPfsResizeCommandResult> {
    if (timeoutMs === undefined) {
      return {
        action: 'resize',
        changed: true,
        item: toPfsItem(await readPfs(client, id)),
        pfs_id: id,
        waited: false
      };
    }

    // The API reports ok after a resize even when the resize failed, so the
    // size decides.
    const item = await this.waitUntilSettled(client, id, timeoutMs);
    if (item.size_gb !== size) {
      throw new CliError(
        `The resize did not apply; size is still ${item.size_gb ?? 'unknown'} GB.`,
        {
          code: 'TIR_PFS_RESIZE_NOT_APPLIED',
          details: [`PFS ID: ${id}`, `Requested size: ${size} GB`],
          exitCode: EXIT_CODES.general,
          suggestion: 'Contact support.'
        }
      );
    }

    return { action: 'resize', changed: true, item, pfs_id: id, waited: true };
  }

  private async waitUntilSettled(
    client: TirPfsClient,
    id: number,
    timeoutMs: number
  ): Promise<TirPfsItem> {
    const result = await waitForStatus({
      describe: (item: TirPfsItem) =>
        item.progress === null
          ? (item.status ?? 'unknown')
          : `${item.status ?? 'unknown'} (${item.progress}%)`,
      isDone: (item) => item.status === 'ok',
      isFailed: (item) => item.status === 'error',
      label: `PFS ${id}`,
      poll: {
        intervalMs: this.dependencies.pollIntervalMs ?? PFS_POLL_INTERVAL_MS,
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => toPfsItem(await readPfs(client, id))
    });

    if (result === undefined) {
      throw tirWaitTimeoutError({ id, noun: 'PFS', product: 'pfs' });
    }

    if (result.failed) {
      throw new CliError(`PFS ${id} failed (status error).`, {
        code: 'TIR_PFS_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: `Delete it with \`${formatTirCommand(`pfs delete ${id}`)}\` and try again, or contact support.`
      });
    }

    return result.value;
  }

  private async createClient(
    options: TirPfsContextOptions
  ): Promise<TirPfsClient> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    assertPfsLocation(credentials.location);
    return this.dependencies.createTirPfsClient(credentials);
  }
}

// The stored name of a PFS, which training cluster mounts must repeat.
export async function getTirPfsName(
  client: TirPfsClient,
  id: number
): Promise<string> {
  return (await readPfs(client, id)).name;
}

// There is no route for one PFS, so read the list and pick it.
async function readPfs(
  client: TirPfsClient,
  id: number
): Promise<TirPfsApiItem> {
  const pfs = (await client.listPfs()).find((row) => row.id === id);
  if (pfs === undefined) {
    throw notFound(id);
  }

  return pfs;
}

function notFound(id: number | string): CliError {
  return new CliError(`PFS ${id} was not found.`, {
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirCommand('pfs list')}\` to see the PFS in this project.`
  });
}

function readWaitTimeout(options: TirPfsWaitOptions): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout)
    : undefined;
}

function assertPfsId(value: string): number {
  return normalizePositiveId(value, 'PFS ID', '<pfsId>');
}

function assertPfsSize(value: string): number {
  return normalizeMinimumInteger(
    value,
    'PFS size (GB)',
    '--size',
    PFS_MIN_SIZE_GB
  );
}

// The PFS name becomes a volume name, so it follows the SFS rule.
function assertPfsName(value: string): string {
  const name = normalizeRequiredString(value, 'PFS name', '--name');
  if (
    name.length > PFS_NAME_MAX_LENGTH ||
    !TIR_STORAGE_NAME_PATTERN.test(name)
  ) {
    throw new CliError(`PFS name "${name}" is not allowed.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Use up to ${PFS_NAME_MAX_LENGTH} lowercase letters, digits and dashes, starting with a letter and not ending with a dash.`
    });
  }

  return name;
}

// The PFS texts worth a clearer message. "In use", "not found" and a
// failure of the storage backend all come back as 404, so the text
// decides.
function rewritePfsError(
  error: unknown,
  method: 'DELETE' | 'POST' | 'PUT',
  context: { id?: number; name?: string }
): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }

  const text = tirApiText(error);
  const id = String(context.id ?? '');
  return (
    rewriteMissingOrInUse(error, text, id) ??
    rewriteRefusal(error, text, id, context.name ?? '') ??
    (error.httpStatus === 404 && (text === '' || text === '{}')
      ? rebuildError(error, {
          code: 'TIR_PFS_SERVICE_FAILED',
          message: 'The PFS service could not complete the request.',
          suggestion: `Check \`${formatTirCommand('pfs list')}\` before running ${method === 'POST' ? 'create' : 'it'} again.`
        })
      : error)
  );
}

function rewriteMissingOrInUse(
  error: AppError,
  text: string,
  id: string
): AppError | undefined {
  const inUse = /The following services are using PFS\s*:\s*(.*)$/s.exec(text);
  if (inUse !== null) {
    return rebuildError(error, {
      code: 'TIR_PFS_IN_USE',
      message: `PFS ${id} is mounted on: ${inUse[1]?.trim() ?? ''}.`,
      suggestion: 'Unmount it first, then delete it.'
    });
  }

  return /pfs not found/i.test(text) ? notFound(id) : undefined;
}

function rewriteRefusal(
  error: AppError,
  text: string,
  id: string,
  name: string
): AppError | undefined {
  if (/cannot delete pfs in pending state/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_PFS_PENDING',
      message: `PFS ${id} is still being created; wait, then delete.`,
      suggestion: `Check \`${formatTirCommand(`pfs get ${id}`)}\`.`
    });
  }

  if (/not in ready state/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_PFS_NOT_READY',
      suggestion: `Check \`${formatTirCommand(`pfs get ${id}`)}\` and try again when the status is ok.`
    });
  }

  if (/pfs name already exists/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_PFS_NAME_TAKEN',
      message: `A PFS named "${name}" already exists in this project.`,
      suggestion: 'Choose another --name.'
    });
  }

  return /Insufficient Credits/i.test(text)
    ? rebuildError(error, {
        code: 'TIR_INSUFFICIENT_CREDIT',
        suggestion: 'Add credits in the console.'
      })
    : undefined;
}

export function toPfsItem(pfs: TirPfsApiItem): TirPfsItem {
  return {
    created_at: pfs.created_at ?? null,
    id: pfs.id,
    location: pfs.location ?? null,
    name: pfs.name,
    progress: pfs.set_up_progress ?? null,
    size_gb: pfs.disk_size ?? null,
    status:
      pfs.status === undefined || pfs.status === null
        ? null
        : toTirStatus(pfs.status)
  };
}
