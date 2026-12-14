import type { TirContextOptions } from '../../app/context-options.js';

export interface TirModelBucketApi {
  bucket_name?: string | null;
  bucket_url?: string | null;
  endpoint?: string | null;
}

// A repository as the API returns it. access_key (with its secret) arrives
// on list/get/create; only credential get reads it.
export interface TirModelApiItem {
  access_key?: {
    access_key?: string | null;
    secret_key?: string | null;
  } | null;
  bucket?: TirModelBucketApi | null;
  created_at?: string | null;
  description?: string | null;
  id: number;
  model_type?: string | null;
  name: string;
  score?: Record<string, unknown> | null;
  status?: string | null;
  storage_type?: string | null;
  updated_at?: string | null;
}

// One bucket entry as E2E Object Storage lists it. A folder's name ends
// in "/" and every name is the full key.
export interface TirModelObjectApiItem {
  is_dir?: boolean | null;
  lastModified?: string | null;
  name: string;
  size?: number | null;
}

export interface TirModelBucket {
  bucket_name: string | null;
  bucket_url: string | null;
  endpoint: string | null;
}

export interface TirModelItem {
  bucket: TirModelBucket;
  created_at: string | null;
  // Only on get and create: how to print the keys.
  credential_hint?: string;
  id: number;
  model_type: string | null;
  name: string;
  score: Record<string, unknown>;
  status: string | null;
  storage_type: string | null;
  updated_at: string | null;
}

export interface TirModelCredential {
  access_key: string;
  bucket_name: string;
  bucket_url: string;
  endpoint: string;
  secret_key: string;
}

export interface TirModelObjectItem {
  is_dir: boolean;
  last_modified: string | null;
  name: string;
  size: number | null;
}

export type TirModelStorageType = 'existing' | 'external' | 'new';

export type TirModelContextOptions = TirContextOptions;

export interface TirModelListOptions extends TirContextOptions {
  name?: string[];
}

export interface TirModelCreateOptions extends TirContextOptions {
  accessKey?: string;
  bucket?: string;
  name: string;
  secretKeyFile?: string;
  storageType: TirModelStorageType;
}

export interface TirModelDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirModelObjectListOptions extends TirContextOptions {
  prefix?: string;
}

export interface TirModelObjectUploadOptions extends TirContextOptions {
  file: string;
  folder?: string;
}

export interface TirModelObjectDownloadOptions extends TirContextOptions {
  force?: boolean;
  objectName: string;
  destination?: string;
}

export interface TirModelObjectDeleteOptions extends TirContextOptions {
  force?: boolean;
  objectName: string;
}

export interface TirModelListCommandResult {
  action: 'list';
  items: TirModelItem[];
}

export interface TirModelGetCommandResult {
  action: 'get';
  item: TirModelItem;
}

export interface TirModelCreateCommandResult {
  action: 'create';
  items: TirModelItem[];
  waited: false;
  warnings?: string[];
}

export interface TirModelDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  model_id: number;
  waited: false;
}

export interface TirModelCredentialCommandResult {
  action: 'credential-get';
  model_id: number;
  item: TirModelCredential;
}

export interface TirModelObjectListCommandResult {
  action: 'object-list';
  items: TirModelObjectItem[];
  model_id: number;
}

export interface TirModelObjectDeleteCommandResult {
  action: 'object-delete';
  cancelled: boolean;
  model_id: number;
  object_name: string;
  waited: false;
}

export interface TirModelObjectUploadCommandResult {
  action: 'object-upload';
  model_id: number;
  object_name: string;
  size_bytes: number;
}

export interface TirModelObjectDownloadCommandResult {
  action: 'object-download';
  model_id: number;
  object_name: string;
  path: string;
  size_bytes: number;
}

export type TirModelCommandResult =
  | TirModelCreateCommandResult
  | TirModelCredentialCommandResult
  | TirModelDeleteCommandResult
  | TirModelGetCommandResult
  | TirModelListCommandResult
  | TirModelObjectDeleteCommandResult
  | TirModelObjectDownloadCommandResult
  | TirModelObjectListCommandResult
  | TirModelObjectUploadCommandResult;
