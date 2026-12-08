import type { TirContextOptions } from '../../app/context-options.js';

// One SFS as the API returns it. created_by is never read.
export interface TirSfsApiItem {
  created_at?: string | null;
  // Lossy ("1 TB" for 1500 GB); size_in_gb is the exact size.
  disk_size?: string | null;
  id: number;
  location?: string | null;
  name: string;
  // "1500 GB".
  size_in_gb?: string | null;
}

export interface TirSfsItem {
  created_at: string | null;
  id: number;
  location: string | null;
  name: string;
  size_gb: number | null;
}

export type TirSfsContextOptions = TirContextOptions;

export interface TirSfsCreateOptions extends TirContextOptions {
  name: string;
  size: string;
}

export interface TirSfsUpdateOptions extends TirContextOptions {
  size: string;
}

export interface TirSfsDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirSfsListCommandResult {
  action: 'list';
  items: TirSfsItem[];
}

export interface TirSfsGetCommandResult {
  action: 'get';
  item: TirSfsItem;
}

export interface TirSfsCreateCommandResult {
  action: 'create';
  items: TirSfsItem[];
  waited: false;
}

export interface TirSfsUpdateCommandResult {
  action: 'update';
  changed: boolean;
  item: TirSfsItem;
  sfs_id: number;
  waited: false;
}

export interface TirSfsDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  sfs_id: number;
  waited: false;
}

export type TirSfsCommandResult =
  | TirSfsCreateCommandResult
  | TirSfsDeleteCommandResult
  | TirSfsGetCommandResult
  | TirSfsListCommandResult
  | TirSfsUpdateCommandResult;
