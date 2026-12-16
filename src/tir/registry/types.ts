import type { TirContextOptions } from '../../app/context-options.js';

// One registry namespace as the API returns it.
export interface TirRegistryApiItem {
  id: number;
  location?: string | null;
  namespace: string;
  // GB, or null when the registry could not say.
  namespace_size?: number | null;
  // The push and pull host for this location.
  registry_endpoint?: string | null;
  username?: string | null;
}

export interface TirRegistrySecret {
  password?: string | null;
  username?: string | null;
}

export interface TirRegistryApiRepository {
  artifact_count?: number | null;
  // "<namespace>/<repo>".
  name: string;
  pull_count?: number | null;
  update_time?: string | null;
}

export interface TirRegistryRepositoryPage {
  repositories: TirRegistryApiRepository[];
  totalCount: number;
}

export interface TirRegistryApiArtifact {
  digest: string;
  push_time?: string | null;
  // MB.
  size?: number | null;
  tags?: { name: string; push_time?: string | null }[] | null;
}

export interface TirImageApp {
  id: number;
  // Whether a container from this app needs SSH keys.
  is_ssh_required?: boolean | null;
  name: string;
}

export interface TirRegistryItem {
  host: string | null;
  id: number;
  location: string | null;
  name: string;
  size_gb: number | null;
  username: string | null;
}

export interface TirRegistryRepositoryItem {
  image: string;
  name: string;
  pull_count: number | null;
  tag_count: number | null;
  updated_at: string | null;
}

export interface TirRegistryTagItem {
  digest: string;
  image: string;
  pushed_at: string | null;
  size_mb: number | null;
  tag: string | null;
}

// What a container create sends for a private image.
export interface TirRegistryImageRef {
  app_id: number;
  // "<host>/<namespace>/<repo>@<digest>".
  e2e_registry_image_url: string;
  registry_namespace_id: number;
}

// The pinned image ref, and whether its app needs SSH keys.
export interface BuiltRegistryImageRef {
  ref: TirRegistryImageRef;
  sshRequired: boolean;
}

export type TirRegistryContextOptions = TirContextOptions;

export interface TirRegistryCreateOptions extends TirContextOptions {
  name: string;
  username: string;
}

export interface TirRegistryForceOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirRegistryRepositoryOptions extends TirContextOptions {
  repository: string;
}

export interface TirRegistryRepositoryDeleteOptions extends TirRegistryRepositoryOptions {
  force?: boolean;
}

export interface TirRegistryTagDeleteOptions extends TirRegistryRepositoryDeleteOptions {
  tag: string;
}

export interface TirRegistryListCommandResult {
  action: 'list';
  items: TirRegistryItem[];
}

export interface TirRegistryGetCommandResult {
  action: 'get';
  item: TirRegistryItem;
}

export interface TirRegistryCreateCommandResult {
  action: 'create';
  items: TirRegistryItem[];
  waited: false;
}

export interface TirRegistryDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  message?: string;
  registry_id: number;
  waited: false;
}

export interface TirRegistryCredentialCommandResult {
  action: 'credential-get';
  item: { host: string; password: string; username: string };
  registry_id: number;
}

export interface TirRegistryRepositoryListCommandResult {
  action: 'repository-list';
  items: TirRegistryRepositoryItem[];
  registry_id: number;
}

export interface TirRegistryTagListCommandResult {
  action: 'tag-list';
  items: TirRegistryTagItem[];
  // Images in the repository that the API did not list; null when the API
  // gives no total.
  missing_images: number | null;
  registry_id: number;
  repository: string;
  total_images: number | null;
  warnings?: string[];
}

export interface TirRegistryDeleteImageCommandResult {
  action: 'repository-delete' | 'tag-delete';
  cancelled: boolean;
  // tag-delete only: the image the tag pointed to.
  digest?: string;
  registry_id: number;
  repository: string;
  tag?: string;
  waited: false;
  // tag-delete only, when other tags went with the image.
  warnings?: string[];
}

export type TirRegistryCommandResult =
  | TirRegistryCreateCommandResult
  | TirRegistryCredentialCommandResult
  | TirRegistryDeleteCommandResult
  | TirRegistryDeleteImageCommandResult
  | TirRegistryGetCommandResult
  | TirRegistryListCommandResult
  | TirRegistryRepositoryListCommandResult
  | TirRegistryTagListCommandResult;
