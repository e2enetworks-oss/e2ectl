import type { TirContextOptions } from '../../app/context-options.js';

// One dataset as the API returns it. access_key (with its secret) and
// created_by arrive on every object storage row; only credential get reads
// access_key, and nothing reads created_by.
export interface TirDatasetApiItem {
  access_key?: {
    access_key?: string | null;
    secret_key?: string | null;
  } | null;
  bucket?: { bucket_name?: string | null; endpoint?: string | null } | null;
  created_at?: string | null;
  encryption_enable?: boolean | null;
  encryption_type?: string | null;
  id: number;
  // List rows only.
  is_mounted_on_another_node?: boolean | null;
  name: string;
  pvc?: { disk_size?: number | null; volume_mode?: string | null } | null;
  status?: string | null;
  // managed (a bucket TIR created), e2e_s3 (an existing bucket), pvc (a
  // disk) or pfs.
  storage_type?: string | null;
}

// One bucket entry as E2E Object Storage lists it. A folder's name ends
// in "/" and every name is the full key.
export interface TirDatasetObjectApiItem {
  is_dir?: boolean | null;
  lastModified?: string | null;
  name: string;
  size?: number | null;
}

export interface TirBucketAvailability {
  is_available?: boolean;
  reason?: string | null;
}

export type TirDatasetType = 'disk' | 'eos';
export type TirDatasetEncryption = 'none' | 'sse-c' | 'sse-kms';

export interface TirDatasetItem {
  bucket: string | null;
  created_at: string | null;
  encryption: string;
  endpoint: string | null;
  id: number;
  // null where the API does not say (get).
  mounted: boolean | null;
  mount_path: string | null;
  name: string;
  size_gb: number | null;
  status: string | null;
  type: TirDatasetType;
  volume_mode: 'block' | 'filesystem' | null;
}

export interface TirDatasetCredential {
  access_key: string;
  bucket: string;
  endpoint: string;
  secret_key: string;
}

export interface TirDatasetObjectItem {
  is_dir: boolean;
  last_modified: string | null;
  name: string;
  size: number | null;
}

export interface TirDatasetListOptions extends TirContextOptions {
  type?: TirDatasetType;
}

export type TirDatasetContextOptions = TirContextOptions;

export interface TirDatasetCreateOptions extends TirContextOptions {
  encryption: TirDatasetEncryption;
  name: string;
  size?: string;
  type: TirDatasetType;
  volumeMode?: 'block' | 'filesystem';
  wait?: boolean;
  waitTimeout: string;
}

export interface TirDatasetResizeOptions extends TirContextOptions {
  size: string;
}

export interface TirDatasetDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirDatasetEmptyOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirDatasetObjectListOptions extends TirContextOptions {
  prefix?: string;
}

export interface TirDatasetObjectUploadOptions extends TirContextOptions {
  file: string;
  folder?: string;
}

export interface TirDatasetObjectDownloadOptions extends TirContextOptions {
  force?: boolean;
  objectName: string;
  destination?: string;
}

export interface TirDatasetObjectDeleteOptions extends TirContextOptions {
  force?: boolean;
  objectName: string;
}

export interface TirDatasetListCommandResult {
  action: 'list';
  items: TirDatasetItem[];
}

export interface TirDatasetGetCommandResult {
  action: 'get';
  item: TirDatasetItem;
}

export interface TirDatasetCreateCommandResult {
  action: 'create';
  items: TirDatasetItem[];
  waited: boolean;
}

export interface TirDatasetResizeCommandResult {
  action: 'resize';
  changed: boolean;
  dataset_id: number;
  item: TirDatasetItem;
  waited: false;
  warnings?: string[];
}

export interface TirDatasetDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  dataset_id: number;
  waited: false;
}

export interface TirDatasetCredentialCommandResult {
  action: 'credential-get';
  dataset_id: number;
  item: TirDatasetCredential;
}

// Emptying is queued: the objects go in the background.
export interface TirDatasetEmptyCommandResult {
  action: 'empty';
  cancelled: boolean;
  dataset_id: number;
  waited: false;
}

export interface TirDatasetObjectListCommandResult {
  action: 'object-list';
  dataset_id: number;
  items: TirDatasetObjectItem[];
}

export interface TirDatasetObjectUploadCommandResult {
  action: 'object-upload';
  dataset_id: number;
  object_name: string;
  size_bytes: number;
}

export interface TirDatasetObjectDownloadCommandResult {
  action: 'object-download';
  dataset_id: number;
  object_name: string;
  path: string;
  size_bytes: number;
}

export interface TirDatasetObjectDeleteCommandResult {
  action: 'object-delete';
  cancelled: boolean;
  dataset_id: number;
  object_name: string;
  waited: false;
}

export type TirDatasetObjectCommandResult =
  | TirDatasetObjectDeleteCommandResult
  | TirDatasetObjectDownloadCommandResult
  | TirDatasetObjectListCommandResult
  | TirDatasetObjectUploadCommandResult;

export type TirDatasetCommandResult =
  | TirDatasetCreateCommandResult
  | TirDatasetCredentialCommandResult
  | TirDatasetDeleteCommandResult
  | TirDatasetEmptyCommandResult
  | TirDatasetGetCommandResult
  | TirDatasetListCommandResult
  | TirDatasetObjectCommandResult
  | TirDatasetResizeCommandResult;
