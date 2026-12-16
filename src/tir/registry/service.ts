import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  formatTirCommand,
  hasInternalName,
  isOutcomeUnknown,
  rebuildError,
  tirApiText
} from '../api.js';
import type { TirRegistryClient } from './client.js';
import type {
  BuiltRegistryImageRef,
  TirRegistryApiArtifact,
  TirRegistryApiItem,
  TirRegistryApiRepository,
  TirRegistryCommandResult,
  TirRegistryContextOptions,
  TirRegistryCreateOptions,
  TirRegistryCredentialCommandResult,
  TirRegistryDeleteCommandResult,
  TirRegistryDeleteImageCommandResult,
  TirRegistryForceOptions,
  TirRegistryItem,
  TirRegistryRepositoryDeleteOptions,
  TirRegistryRepositoryItem,
  TirRegistryRepositoryListCommandResult,
  TirRegistryRepositoryOptions,
  TirRegistryTagDeleteOptions,
  TirRegistryTagItem,
  TirRegistryTagListCommandResult
} from './types.js';

// The API's rule (letters or digits, single . _ - between them) and the
// console's stricter one (5-40 characters, a letter and a digit, no dots),
// so every name created here is one the console accepts too.
const REGISTRY_NAME_PATTERN = /^[a-z0-9](?:[_-]?[a-z0-9])+$/;
const REGISTRY_NAME_MIN_LENGTH = 5;
const REGISTRY_NAME_MAX_LENGTH = 40;
const REPOSITORY_PAGE_SIZE = 100;
// Repository pages read at most, so a reply that never ends cannot loop.
const REPOSITORY_MAX_PAGES = 100;

export interface TirRegistryServiceDependencies {
  confirm(message: string): Promise<boolean>;
  prompt(message: string): Promise<string>;
  createTirRegistryClient(
    credentials: ResolvedTirCredentials
  ): TirRegistryClient;
  isInteractive: boolean;
  store: CredentialResolutionStore;
}

interface RegistryContext {
  client: TirRegistryClient;
  location: string;
}

export class TirRegistryService {
  constructor(private readonly dependencies: TirRegistryServiceDependencies) {}

  async list(
    options: TirRegistryContextOptions
  ): Promise<TirRegistryCommandResult> {
    const { client } = await this.createContext(options);
    return {
      action: 'list',
      items: (await client.listRegistries()).map(toRegistryItem)
    };
  }

  async get(
    registryId: string,
    options: TirRegistryContextOptions
  ): Promise<TirRegistryCommandResult> {
    const id = assertRegistryId(registryId);
    const context = await this.createContext(options);
    return {
      action: 'get',
      item: toRegistryItem(await readRegistry(context, id))
    };
  }

  async create(
    options: TirRegistryCreateOptions
  ): Promise<TirRegistryCommandResult> {
    const name = assertRegistryName(options.name);
    const username = normalizeRequiredString(
      options.username,
      'Username',
      '--username'
    );
    const context = await this.createContext(options);

    try {
      const created = await context.client.createRegistry({ name, username });
      return {
        action: 'create',
        items: [toRegistryItem(created)],
        waited: false
      };
    } catch (error: unknown) {
      throw rewriteRegistryError(error, { location: context.location, name });
    }
  }

  async delete(
    registryId: string,
    options: TirRegistryForceOptions
  ): Promise<TirRegistryDeleteCommandResult> {
    const id = assertRegistryId(registryId);
    const context = await this.createContext(options);
    // The name is read only when it will be asked for, so --force and a
    // script without a terminal behave as before.
    const name =
      options.force === true || !this.dependencies.isInteractive
        ? ''
        : (await readRegistry(context, id)).namespace;
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete registry ${id} and every image in it? This cannot be undone.`,
      'registry name',
      name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        registry_id: id,
        waited: false
      };
    }

    try {
      await context.client.deleteRegistry(id);
    } catch (error: unknown) {
      throw rewriteRegistryError(error, { id, location: context.location });
    }

    // Deletion runs in the background; there is no status to wait on.
    return {
      action: 'delete',
      cancelled: false,
      message: 'Deletion started',
      registry_id: id,
      waited: false
    };
  }

  // The one registry command that prints the password.
  async getCredential(
    registryId: string,
    options: TirRegistryContextOptions
  ): Promise<TirRegistryCredentialCommandResult> {
    const id = assertRegistryId(registryId);
    const context = await this.createContext(options);
    const registry = toRegistryItem(await readRegistry(context, id));
    // The host is a required field, so a missing one is a bad reply, not a
    // hiccup worth retrying.
    if (registry.host === null) {
      throw new CliError(`E2E did not return the host for registry ${id}.`, {
        code: 'API_REQUEST_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: 'Contact support.'
      });
    }

    let secret;
    try {
      secret = await context.client.getSecret(id);
    } catch (error: unknown) {
      throw rewriteRegistryError(error, { id, location: context.location });
    }

    const username = secret.username ?? registry.username ?? '';
    const password = secret.password ?? '';
    if (password === '' || username === '') {
      throw new CliError(
        `E2E did not return the password for registry ${id}.`,
        {
          code: 'TIR_REGISTRY_SECRET_UNREADABLE',
          exitCode: EXIT_CODES.network,
          suggestion:
            'Try again in a minute; if it keeps failing, contact support.'
        }
      );
    }

    return {
      action: 'credential-get',
      item: { host: registry.host, password, username },
      registry_id: id
    };
  }

  async listRepositories(
    registryId: string,
    options: TirRegistryContextOptions
  ): Promise<TirRegistryRepositoryListCommandResult> {
    const id = assertRegistryId(registryId);
    const context = await this.createContext(options);
    const registry = await readRegistry(context, id);
    const rows = await readAllRepositories(context, id);

    return {
      action: 'repository-list',
      items: rows.map((row) => toRepositoryItem(registry, row)),
      registry_id: id
    };
  }

  async deleteRepository(
    registryId: string,
    options: TirRegistryRepositoryDeleteOptions
  ): Promise<TirRegistryDeleteImageCommandResult> {
    const id = assertRegistryId(registryId);
    const context = await this.createContext(options);
    const registry = await readRegistry(context, id);
    const repository = toRepositoryName(registry, options.repository);
    // E2E reports a delete of a missing repository as done, so check first.
    const rows = await readAllRepositories(context, id);
    if (
      !rows.some((row) => toRepositoryName(registry, row.name) === repository)
    ) {
      throw new CliError(
        `Repository ${repository} was not found in registry ${id}.`,
        {
          code: 'TIR_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`registry repository list ${id}`)}\`.`
        }
      );
    }

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete repository ${repository} and every image and tag in it? This cannot be undone.`,
      'repository name',
      `${registry.namespace}/${repository}`
    );
    const result = {
      action: 'repository-delete' as const,
      registry_id: id,
      repository,
      waited: false as const
    };
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    try {
      await context.client.deleteRepository(id, repository);
    } catch (error: unknown) {
      throw rewriteRegistryError(error, { id, location: context.location });
    }

    return { ...result, cancelled: false };
  }

  async listTags(
    registryId: string,
    options: TirRegistryRepositoryOptions
  ): Promise<TirRegistryTagListCommandResult> {
    const id = assertRegistryId(registryId);
    const context = await this.createContext(options);
    const registry = await readRegistry(context, id);
    const repository = toRepositoryName(registry, options.repository);

    const items = await readTags(context, registry, repository);
    // The API lists only the newest images, but counts all of them. The tags
    // are still worth showing when that count cannot be read.
    const repositories = await readAllRepositories(context, id).catch(() => []);
    const total =
      repositories.find(
        (row) => toRepositoryName(registry, row.name) === repository
      )?.artifact_count ?? null;
    const listed = new Set(items.map((item) => item.digest)).size;
    const missing = total === null ? null : Math.max(0, total - listed);

    return {
      action: 'tag-list',
      items,
      missing_images: missing,
      registry_id: id,
      repository,
      total_images: total,
      ...(missing === null || missing === 0
        ? {}
        : {
            warnings: [
              `Showing the newest ${listed} of ${total} images; E2E does not list the ${missing} older ${missing === 1 ? 'one' : 'ones'}.`
            ]
          })
    };
  }

  // A tag names an image by digest; deleting it deletes the image, and every
  // other tag on the same digest goes with it.
  async deleteTag(
    registryId: string,
    options: TirRegistryTagDeleteOptions
  ): Promise<TirRegistryDeleteImageCommandResult> {
    const id = assertRegistryId(registryId);
    const tag = normalizeRequiredString(options.tag, 'Tag', '--tag');
    const context = await this.createContext(options);
    const registry = await readRegistry(context, id);
    const repository = toRepositoryName(registry, options.repository);
    const tags = await readTags(context, registry, repository);
    const digest = findTag(tags, id, repository, tag).digest;
    const siblings = tags
      .filter(
        (row) => row.digest === digest && row.tag !== null && row.tag !== tag
      )
      .map((row) => row.tag ?? '');
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      [
        `Delete image ${repository}@${digest}?`,
        siblingsText(siblings),
        `Containers started from ${repository}:${tag} by tag cannot restart after this. This cannot be undone.`
      ].join(' '),
      'tag',
      tag
    );
    const result = {
      action: 'tag-delete' as const,
      digest,
      registry_id: id,
      repository,
      tag,
      waited: false as const
    };
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    try {
      await context.client.deleteArtifact(id, repository, digest, tag);
    } catch (error: unknown) {
      throw rewriteRegistryError(error, { id, location: context.location });
    }

    return {
      ...result,
      cancelled: false,
      ...(siblings.length === 0 ? {} : { warnings: [siblingsText(siblings)] })
    };
  }

  private async createContext(
    options: TirRegistryContextOptions
  ): Promise<RegistryContext> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      client: this.dependencies.createTirRegistryClient(credentials),
      location: credentials.location ?? ''
    };
  }
}

// A digest reference: just "<repo>", or this registry's "<host>/<namespace>/"
// in front of it, then "@sha256:" and 64 lowercase hex characters.
const DIGEST_REFERENCE_PATTERN =
  /^(?:([^/\s@]+)\/([^/\s@:]+)\/)?([^/@\s:]+)@sha256:([0-9a-f]{64})$/;
const DIGEST_REFERENCE_HINT =
  'Pass --registry-image as <repo>:<tag>, <repo>@sha256:<digest>, or <host>/<namespace>/<repo>@sha256:<digest>; the digest is 64 lowercase hex characters.';

export interface DigestReference {
  digest: string;
  host: string | undefined;
  namespace: string | undefined;
  repository: string;
}

// The parts of a digest reference. Returns null for a tag reference; a value
// that looks like a digest reference but is not one is a usage error.
export function parseDigestReference(value: string): DigestReference | null {
  const reference = value.trim();
  if (!reference.includes('@sha256:')) {
    return null;
  }
  const match = DIGEST_REFERENCE_PATTERN.exec(reference);
  if (match === null) {
    throw new CliError(
      `Registry image "${reference}" is not a digest reference.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: DIGEST_REFERENCE_HINT
      }
    );
  }
  const [, host, namespace, repo, hex] = match;
  return {
    digest: `sha256:${hex ?? ''}`,
    host,
    namespace,
    repository: repo ?? ''
  };
}

// What a container create sends for a private image "<repo>:<tag>" or
// "<repo>@sha256:<digest>": the image ref, and the image app: JupyterLab, or
// plain base OS. A tag is pinned to its digest (so the registry knows it is
// in use and a re-pushed tag cannot change it); a digest reference is looked
// up in the repository and sent as the full "<host>/<namespace>/<repo>@<digest>"
// image the registry lists.
export async function buildImageRef(
  client: TirRegistryClient,
  registryId: number,
  repoTag: string,
  jupyterlab: boolean
): Promise<BuiltRegistryImageRef> {
  const image = repoTag.includes('@sha256:')
    ? await resolveDigestImage(client, registryId, repoTag)
    : await resolveTaggedImage(client, registryId, repoTag);
  const appName = jupyterlab ? 'jupyter_labs' : 'base_os';
  const app = (await client.listImageApps()).find(
    (row) => row.name === appName
  );
  if (app === undefined) {
    throw new CliError(`TIR did not list the ${appName} image app.`, {
      code: 'TIR_REGISTRY_IMAGE_APP_MISSING',
      exitCode: EXIT_CODES.general,
      suggestion: 'Try again later, or contact support.'
    });
  }

  return {
    ref: {
      app_id: app.id,
      e2e_registry_image_url: image,
      registry_namespace_id: registryId
    },
    sshRequired: app.is_ssh_required === true
  };
}

// A digest reference is checked in the repository and sent as the image the
// registry lists, so the host and namespace always match this registry.
async function resolveDigestImage(
  client: TirRegistryClient,
  registryId: number,
  reference: string
): Promise<string> {
  const parsed = parseDigestReference(reference);
  if (parsed === null) {
    // buildImageRef only calls this for a value with "@sha256:".
    return await resolveTaggedImage(client, registryId, reference);
  }

  const context = { client, location: '' };
  const registry = await readRegistry(context, registryId);
  const base = imageBase(registry);
  if (
    parsed.host !== undefined &&
    `${parsed.host}/${parsed.namespace ?? ''}` !== base
  ) {
    throw new CliError(
      `Registry image "${reference.trim()}" names a different registry.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass --registry-image without a host, or use this registry's ${base}/<repo>@sha256:<digest>.`
      }
    );
  }

  const repository = toRepositoryName(registry, parsed.repository);
  const tags = await readTags(context, registry, repository);
  const found = tags.find((row) => row.digest === parsed.digest);
  if (found === undefined) {
    throw new CliError(
      `Digest ${parsed.digest} was not found in ${repository}.`,
      {
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`registry tag list ${registryId} --repository ${repository}`)}\`. It shows only the newest tags, so an older one can exist without being listed.`
      }
    );
  }

  return found.image;
}

async function resolveTaggedImage(
  client: TirRegistryClient,
  registryId: number,
  repoTag: string
): Promise<string> {
  const separator = repoTag.lastIndexOf(':');
  const repoText = separator === -1 ? '' : repoTag.slice(0, separator).trim();
  const tag = separator === -1 ? '' : repoTag.slice(separator + 1).trim();
  if (repoText === '' || tag === '') {
    throw new CliError(`Registry image "${repoTag}" needs a tag.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Pass --registry-image as <repo>:<tag> or <repo>@sha256:<digest>, for example trainer:1.4.'
    });
  }

  const context = { client, location: '' };
  const registry = await readRegistry(context, registryId);
  const repository = toRepositoryName(registry, repoText);
  const tags = await readTags(context, registry, repository);
  return findTag(tags, registryId, repository, tag).image;
}

async function readRegistry(
  context: RegistryContext,
  id: number
): Promise<TirRegistryApiItem> {
  try {
    return await context.client.getRegistry(id);
  } catch (error: unknown) {
    throw rewriteRegistryError(error, { id, location: context.location });
  }
}

async function readAllRepositories(
  context: RegistryContext,
  id: number
): Promise<TirRegistryApiRepository[]> {
  const rows: TirRegistryApiRepository[] = [];
  for (let page = 1; page <= REPOSITORY_MAX_PAGES; page += 1) {
    let result;
    try {
      result = await context.client.listRepositories(
        id,
        page,
        REPOSITORY_PAGE_SIZE
      );
    } catch (error: unknown) {
      throw rewriteRegistryError(error, { id, location: context.location });
    }

    rows.push(...result.repositories);
    if (result.repositories.length === 0 || rows.length >= result.totalCount) {
      break;
    }
  }

  return rows;
}

async function readTags(
  context: RegistryContext,
  registry: TirRegistryApiItem,
  repository: string
): Promise<TirRegistryTagItem[]> {
  let artifacts: TirRegistryApiArtifact[];
  try {
    artifacts = await context.client.listArtifacts(registry.id, repository);
  } catch (error: unknown) {
    throw rewriteRegistryError(error, {
      id: registry.id,
      location: context.location
    });
  }

  const base = `${imageBase(registry)}/${repository}`;
  return artifacts.flatMap((artifact): TirRegistryTagItem[] => {
    const row = {
      digest: artifact.digest,
      image: `${base}@${artifact.digest}`,
      size_mb: artifact.size ?? null
    };
    const tags = artifact.tags ?? [];
    return tags.length === 0
      ? [{ ...row, pushed_at: artifact.push_time ?? null, tag: null }]
      : tags.map((tag) => ({
          ...row,
          pushed_at: tag.push_time ?? artifact.push_time ?? null,
          tag: tag.name
        }));
  });
}

function findTag(
  tags: TirRegistryTagItem[],
  registryId: number,
  repository: string,
  tag: string
): TirRegistryTagItem {
  const found = tags.find((row) => row.tag === tag);
  if (found === undefined) {
    throw new CliError(`Tag ${tag} was not found in ${repository}.`, {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`registry tag list ${registryId} --repository ${repository}`)}\`. It shows only the newest tags, so an older one can exist without being listed.`
    });
  }

  return found;
}

// The repository as the API's calls take it: without "<namespace>/".
function toRepositoryName(registry: TirRegistryApiItem, value: string): string {
  const name = normalizeRequiredString(value, 'Repository', '--repository');
  const prefix = `${registry.namespace}/`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

// "<host>/<namespace>", the start of every image name in this registry.
function imageBase(registry: TirRegistryApiItem): string {
  return `${toHost(registry.registry_endpoint) ?? ''}/${registry.namespace}`;
}

function toHost(endpoint: string | null | undefined): string | null {
  const host = (endpoint ?? '')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  return host === '' ? null : host;
}

function assertRegistryId(value: string): number {
  return normalizePositiveId(value, 'Registry ID', '<registryId>');
}

function assertRegistryName(value: string): string {
  const name = normalizeRequiredString(value, 'Registry name', '--name');
  if (
    name.length < REGISTRY_NAME_MIN_LENGTH ||
    name.length > REGISTRY_NAME_MAX_LENGTH ||
    !/\d/.test(name) ||
    !/[a-z]/.test(name) ||
    !REGISTRY_NAME_PATTERN.test(name)
  ) {
    throw new CliError(`Registry name "${name}" is not allowed.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Use ${REGISTRY_NAME_MIN_LENGTH}-${REGISTRY_NAME_MAX_LENGTH} lowercase letters and digits, at least one of each; single - or _ may join them.`
    });
  }

  return name;
}

// The registry texts worth a clearer message or code.
function rewriteRegistryError(
  error: unknown,
  context: { id?: number; location: string; name?: string }
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  const text = tirApiText(error);
  const rules: [RegExp, () => AppError][] = [
    [
      /Namespace doesn't exist/i,
      () =>
        rebuildError(error, {
          code: 'TIR_NOT_FOUND',
          message: `Registry ${context.id ?? ''} was not found${context.location === '' ? '' : ` in ${context.location}`}.`,
          suggestion: `Run \`${formatTirCommand('registry list')}\` to see the registries in this project and location.`
        })
    ],
    [
      /Namespace name already exist/i,
      () =>
        rebuildError(error, {
          code: 'TIR_REGISTRY_NAME_TAKEN',
          message: `Registry name "${context.name ?? ''}" is taken (names are unique per location across all accounts).`,
          suggestion:
            'Choose another --name. After a delete the name stays taken until cleanup ends.'
        })
    ],
    [
      /Error while Creating Namespace/i,
      () =>
        rebuildError(error, {
          code: 'TIR_WRITE_UNCERTAIN',
          suggestion: `This is often a --username with characters other than letters and digits. Check \`${formatTirCommand('registry list')}\` before running it again.`
        })
    ],
    [
      /not configured for location/i,
      () =>
        rebuildError(error, {
          code: 'TIR_REGISTRY_REGION',
          suggestion: undefined
        })
    ],
    [
      /currently in use/i,
      () =>
        rebuildError(error, {
          code: 'TIR_REGISTRY_IN_USE',
          suggestion:
            'Delete those resources or move them to another image first.'
        })
    ]
  ];

  const rewritten =
    rules.find(([pattern]) => pattern.test(text))?.[1]() ??
    rewriteRegistryHostError(error);
  return isOutcomeUnknown(error) && rewritten.code !== 'TIR_WRITE_UNCERTAIN'
    ? error
    : rewritten;
}

// Registry host errors arrive as {code, message} in errors.
function rewriteRegistryHostError(error: AppError): AppError {
  const value = error.apiErrors;
  if (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string' &&
    !hasInternalName(value.message)
  ) {
    return rebuildError(error, {
      code: error.code,
      message: `TIR API request failed: ${value.message}`,
      suggestion: error.suggestion
    });
  }

  return error;
}

function toRegistryItem(registry: TirRegistryApiItem): TirRegistryItem {
  return {
    host: toHost(registry.registry_endpoint),
    id: registry.id,
    location: registry.location ?? null,
    name: registry.namespace,
    size_gb: registry.namespace_size ?? null,
    username: registry.username ?? null
  };
}

function toRepositoryItem(
  registry: TirRegistryApiItem,
  row: TirRegistryApiRepository
): TirRegistryRepositoryItem {
  const name = toRepositoryName(registry, row.name);
  return {
    image: `${imageBase(registry)}/${name}`,
    name,
    pull_count: row.pull_count ?? null,
    tag_count: row.artifact_count ?? null,
    updated_at: row.update_time ?? null
  };
}

// The API lists only a repository's newest tags, so never call this complete.
function siblingsText(siblings: string[]): string {
  return siblings.length === 0
    ? 'Any other tag on the same image goes too, including older tags that tag list does not show.'
    : `Its other tags go too: ${siblings.join(', ')}, and any older tag that tag list does not show.`;
}
