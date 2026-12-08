import type { TirContextOptions } from '../../app/context-options.js';

// One PFS as the API returns it. created_by is never read.
export interface TirPfsApiItem {
  created_at?: string | null;
  // Whole GB.
  disk_size?: number | null;
  id: number;
  location?: string | null;
  name: string;
  // 0-100 while it is set up.
  set_up_progress?: number | null;
  status?: string | null;
}

export interface TirPfsItem {
  created_at: string | null;
  id: number;
  location: string | null;
  name: string;
  progress: number | null;
  size_gb: number | null;
  status: string | null;
}

export type TirPfsContextOptions = TirContextOptions;

export interface TirPfsWaitOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirPfsCreateOptions
  extends TirContextOptions, TirPfsWaitOptions {
  name: string;
  size: string;
}

export interface TirPfsUpdateOptions
  extends TirContextOptions, TirPfsWaitOptions {
  size: string;
}

export interface TirPfsDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirPfsListCommandResult {
  action: 'list';
  items: TirPfsItem[];
}

export interface TirPfsGetCommandResult {
  action: 'get';
  item: TirPfsItem;
}

export interface TirPfsCreateCommandResult {
  action: 'create';
  items: TirPfsItem[];
  waited: boolean;
}

export interface TirPfsUpdateCommandResult {
  action: 'update';
  changed: boolean;
  item: TirPfsItem;
  pfs_id: number;
  waited: boolean;
}

export interface TirPfsDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  pfs_id: number;
  waited: false;
}

export type TirPfsCommandResult =
  | TirPfsCreateCommandResult
  | TirPfsDeleteCommandResult
  | TirPfsGetCommandResult
  | TirPfsListCommandResult
  | TirPfsUpdateCommandResult;
