import { confirmUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { formatTirCommand } from '../api.js';
import type { TirSshKeyClient } from './client.js';
import type {
  TirSshKeyApiDetail,
  TirSshKeyApiItem,
  TirSshKeyContextOptions,
  TirSshKeyCreateCommandResult,
  TirSshKeyCreateOptions,
  TirSshKeyDeleteCommandResult,
  TirSshKeyDeleteOptions,
  TirSshKeyGetCommandResult,
  TirSshKeyItem,
  TirSshKeyListCommandResult,
  TirSshKeyText
} from './types.js';

const MAX_NAME_LENGTH = 50;

const KEY_TYPE_LABELS: Record<string, string> = {
  'ecdsa-sha2-nistp256': 'ECDSA',
  'ecdsa-sha2-nistp384': 'ECDSA',
  'ecdsa-sha2-nistp521': 'ECDSA',
  'sk-ecdsa-sha2-nistp256@openssh.com': 'ECDSA_SK',
  'sk-ssh-ed25519@openssh.com': 'ED25519_SK',
  'ssh-dss': 'DSA',
  'ssh-ed25519': 'ED25519',
  'ssh-rsa': 'RSA'
};

const USAGE_TYPES: Record<string, string> = {
  instance: 'container',
  notebook: 'container',
  training_cluster: 'training-cluster',
  vm: 'vm'
};

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec'
];

export interface TirSshKeyServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirSshKeyClient(credentials: ResolvedTirCredentials): TirSshKeyClient;
  isInteractive: boolean;
  readText(path: string, flag: string): Promise<string>;
  store: CredentialResolutionStore;
}

export class TirSshKeyService {
  constructor(private readonly dependencies: TirSshKeyServiceDependencies) {}

  async list(
    options: TirSshKeyContextOptions
  ): Promise<TirSshKeyListCommandResult> {
    const client = await this.createClient(options);

    return {
      action: 'list',
      items: (await client.listSshKeys()).map(toTirSshKeyItem)
    };
  }

  async get(
    sshKeyId: string,
    options: TirSshKeyContextOptions
  ): Promise<TirSshKeyGetCommandResult> {
    const id = normalizeSshKeyId(sshKeyId);
    const client = await this.createClient(options);
    let detail: TirSshKeyApiDetail;
    try {
      detail = await client.getSshKey(id);
    } catch (error: unknown) {
      throw toNotFound(error, id);
    }

    const usedBy = (detail.used_resources ?? []).map((usage) => ({
      id: usage.id,
      name: usage.resource_name,
      project_id: usage.project_id,
      project_name: usage.project_name,
      type: USAGE_TYPES[usage.resource_type] ?? usage.resource_type
    }));

    return {
      action: 'get',
      item: {
        ...toTirSshKeyItem({ ...detail, total_resources: usedBy.length }),
        used_by: usedBy
      }
    };
  }

  async create(
    options: TirSshKeyCreateOptions
  ): Promise<TirSshKeyCreateCommandResult> {
    const name = normalizeName(options.name);
    const publicKey = normalizePublicKey(
      await this.dependencies.readText(
        normalizeRequiredString(
          options.publicKeyFile,
          'Public key file',
          '--public-key-file'
        ),
        '--public-key-file'
      )
    );
    const client = await this.createClient(options);
    const material = keyMaterial(publicKey);
    const keys = await client.listSshKeys();

    const existing = keys.find((key) => keyMaterial(key.ssh_key) === material);
    if (existing !== undefined) {
      return createdResult(
        existing,
        false,
        existing.label === name
          ? undefined
          : [
              `This key is already saved as "${existing.label}" (id ${existing.pk}); --name was not applied.`
            ]
      );
    }
    if (keys.some((key) => key.label === name)) {
      throw nameTakenError(name);
    }

    try {
      await client.createSshKey({ label: name, ssh_key: publicKey });
    } catch (error: unknown) {
      const raced = await this.explainCreateFailure(
        error,
        name,
        material,
        client
      );
      if (raced !== undefined) {
        return createdResult(raced, false);
      }
      throw error;
    }

    // The reply has no id, so find the new key in the list. The POST went
    // through: a failed read here must not exit 5 or claim nothing happened.
    let listed: TirSshKeyApiItem[];
    try {
      listed = await client.listSshKeys();
    } catch (error: unknown) {
      throw uncertainCreateError(name, error);
    }

    const created = listed.find((key) => keyMaterial(key.ssh_key) === material);
    if (created === undefined) {
      throw uncertainCreateError(name);
    }

    return createdResult(created, true);
  }

  async delete(
    sshKeyId: string,
    options: TirSshKeyDeleteOptions
  ): Promise<TirSshKeyDeleteCommandResult> {
    const id = normalizeSshKeyId(sshKeyId);
    const client = await this.createClient(options);
    const key = (await client.listSshKeys()).find(
      (candidate) => candidate.pk === id
    );
    if (key === undefined) {
      throw notFoundError(id);
    }
    if ((key.total_resources ?? 0) > 0) {
      throw inUseError(id, key.total_resources);
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Delete SSH key ${id} (${key.label})?`
    );
    if (!confirmed) {
      return deleteResult(id, true);
    }

    try {
      await client.deleteSshKey(id);
    } catch (error: unknown) {
      if (error instanceof AppError && error.httpStatus === 412) {
        throw inUseError(id, undefined, error);
      }
      throw toNotFound(error, id);
    }

    return deleteResult(id, false);
  }

  private async createClient(
    options: TirSshKeyContextOptions
  ): Promise<TirSshKeyClient> {
    // Keys belong to the user: only the key and token are needed.
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'auth'
    );

    return this.dependencies.createTirSshKeyClient(credentials);
  }

  // A refused create: the name is taken, the key is not valid, or the same
  // key was saved meanwhile (then that key is returned).
  private async explainCreateFailure(
    error: unknown,
    name: string,
    material: string,
    client: TirSshKeyClient
  ): Promise<TirSshKeyApiItem | undefined> {
    if (!(error instanceof AppError) || error.httpStatus !== 412) {
      return undefined;
    }

    const fields = isRecord(error.apiErrors) ? error.apiErrors : {};
    if (fields.label !== undefined) {
      throw nameTakenError(name, error);
    }

    const keyText = firstText(fields.ssh_key);
    if (keyText === undefined) {
      return undefined;
    }
    if (/already exists/i.test(keyText)) {
      return (await client.listSshKeys()).find(
        (key) => keyMaterial(key.ssh_key) === material
      );
    }

    throw new CliError(`That is not a valid SSH public key: ${keyText}`, {
      cause: error,
      code: 'TIR_SSH_KEY_INVALID',
      exitCode: EXIT_CODES.general,
      suggestion:
        'Pass the .pub file of an SSH key pair, for example one made with ssh-keygen.'
    });
  }
}

// The key text of each id, from the caller's own saved keys, for compute
// creates. Never sends text that is not one of those keys.
export async function resolveSshKeys(
  client: TirSshKeyClient,
  ids: number[]
): Promise<TirSshKeyText[]> {
  const keys = await client.listSshKeys();

  return ids.map((id) => {
    const key = keys.find((candidate) => candidate.pk === id);
    if (key === undefined) {
      throw notFoundError(id);
    }
    return { id, text: key.ssh_key };
  });
}

function toTirSshKeyItem(key: TirSshKeyApiItem): TirSshKeyItem {
  return {
    created_on: toIsoDate(key.timestamp),
    id: key.pk,
    name: key.label,
    public_key: key.ssh_key,
    type: KEY_TYPE_LABELS[key.ssh_key.split(' ', 1)[0] ?? ''] ?? 'Unknown',
    used_by_count: key.total_resources ?? 0
  };
}

function createdResult(
  key: TirSshKeyApiItem,
  created: boolean,
  warnings?: string[]
): TirSshKeyCreateCommandResult {
  return {
    action: 'create',
    created,
    items: [toTirSshKeyItem(key)],
    ...(warnings === undefined ? {} : { warnings }),
    waited: false
  };
}

function deleteResult(
  id: number,
  cancelled: boolean
): TirSshKeyDeleteCommandResult {
  return { action: 'delete', cancelled, ssh_key_id: id, waited: false };
}

// "04-Dec-2026" -> "2026-12-04"; anything else is kept as it came.
function toIsoDate(timestamp: string): string {
  const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(timestamp);
  const month = match === null ? -1 : MONTHS.indexOf(match[2]!.toLowerCase());
  if (match === null || month === -1) {
    return timestamp;
  }

  return `${match[3]}-${String(month + 1).padStart(2, '0')}-${match[1]}`;
}

// The key type and body. The comment does not make a key different, and
// the API stores the key with each run of spaces as one space.
function keyMaterial(publicKey: string): string {
  return publicKey.trim().split(/\s+/).slice(0, 2).join(' ');
}

// The POST reply carries no id, so this is the only safe outcome when the
// key may have been added but cannot be read back.
function uncertainCreateError(name: string, cause?: unknown): CliError {
  return new CliError(`SSH key "${name}" was added but is not listed yet.`, {
    ...(cause === undefined ? {} : { cause }),
    code: 'TIR_WRITE_UNCERTAIN',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirCommand('ssh-key list')}\` to find its id.`
  });
}

function normalizeName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (name.length > MAX_NAME_LENGTH) {
    throw new CliError(
      `The SSH key name can be at most ${MAX_NAME_LENGTH} characters.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass a shorter --name.'
      }
    );
  }
  return name;
}

// One public key on one line, as the API stores it. A private key (or any
// PEM block) is refused before anything is read or sent, and its text is
// never echoed. An RFC 4716 public key starts with four dashes, not five.
function normalizePublicKey(content: string): string {
  // A UTF-16 file read as UTF-8 has a NUL after every character; strip the
  // leading BOM and the NULs before looking for a private key.
  const checkedContent = content
    .replace(/^\uFEFF/, '')
    .replaceAll('\u0000', '');
  if (
    checkedContent.includes('PRIVATE KEY') ||
    checkedContent.includes('PuTTY-User-Key-File') ||
    checkedContent.trimStart().startsWith('-----BEGIN')
  ) {
    throw new CliError(
      'The key text is a private key or a PEM block, not an SSH public key.',
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion:
          'Pass the .pub file, for example ~/.ssh/id_ed25519.pub, or pipe its text in with --public-key-file -.'
      }
    );
  }

  const publicKey = content.trim().split(/\s+/).join(' ');
  if (publicKey === '') {
    throw new CliError('The public key file is empty.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Pass the .pub file of an SSH key pair, or pipe it in with --public-key-file -.'
    });
  }

  // A type name in the comment is not a key; every key body starts with AAAA.
  const keyCount = publicKey
    .split(' ')
    .filter(
      (token, index, tokens) =>
        Object.hasOwn(KEY_TYPE_LABELS, token) &&
        tokens[index + 1]?.startsWith('AAAA') === true
    ).length;
  if (keyCount > 1) {
    throw new CliError('The file holds more than one key.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Put one public key in the file and add each key on its own.'
    });
  }

  return publicKey;
}

function normalizeSshKeyId(value: string): number {
  return normalizePositiveId(value, 'SSH key ID', '<sshKeyId>');
}

function toNotFound(error: unknown, id: number): unknown {
  return error instanceof AppError && error.httpStatus === 404
    ? notFoundError(id, error)
    : error;
}

function notFoundError(id: number, cause?: AppError): CliError {
  return new CliError(`SSH key ${id} was not found.`, {
    cause,
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirCommand('ssh-key list')}\` to see your keys.`
  });
}

function nameTakenError(name: string, cause?: AppError): CliError {
  return new CliError(`An SSH key named "${name}" already exists.`, {
    cause,
    code: 'TIR_SSH_KEY_NAME_TAKEN',
    exitCode: EXIT_CODES.general,
    suggestion: 'Pick another --name.'
  });
}

function inUseError(
  id: number,
  count: number | undefined,
  cause?: AppError
): CliError {
  return new CliError(
    count === undefined
      ? `SSH key ${id} is still in use.`
      : `SSH key ${id} is still used by ${count} resource${count === 1 ? '' : 's'}.`,
    {
      cause,
      code: 'TIR_SSH_KEY_IN_USE',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`ssh-key get ${id}`)}\` to see what uses it, and remove the key from each one first.`
    }
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstText(value: unknown): string | undefined {
  const text: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  return typeof text === 'string' ? text : undefined;
}
