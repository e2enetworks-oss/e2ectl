// A key row as GET /ssh_keys/ returns it. timestamp is "04-Dec-2026".
export interface TirSshKeyApiItem {
  label: string;
  pk: number;
  ssh_key: string;
  timestamp: string;
  total_resources?: number;
}

// One resource using a key. The reply also names the project owner, which
// is never read.
export interface TirSshKeyApiUsage {
  id: number;
  project_id: number | null;
  project_name: string | null;
  resource_name: string;
  resource_type: string;
}

export interface TirSshKeyApiDetail {
  label: string;
  pk: number;
  ssh_key: string;
  timestamp: string;
  used_resources?: TirSshKeyApiUsage[];
}

export interface TirSshKeyCreateRequest {
  label: string;
  ssh_key: string;
}

export interface TirSshKeyContextOptions {
  profile?: string;
}

export interface TirSshKeyCreateOptions extends TirSshKeyContextOptions {
  name: string;
  publicKeyFile: string;
}

export interface TirSshKeyDeleteOptions extends TirSshKeyContextOptions {
  force?: boolean;
}

export interface TirSshKeyItem {
  // ISO date (2026-12-04), or the API text when it cannot be read.
  created_on: string;
  id: number;
  name: string;
  public_key: string;
  type: string;
  used_by_count: number;
}

export interface TirSshKeyUsage {
  id: number;
  name: string;
  project_id: number | null;
  project_name: string | null;
  // container, vm or training-cluster.
  type: string;
}

export interface TirSshKeyDetailItem extends TirSshKeyItem {
  used_by: TirSshKeyUsage[];
}

// What compute creates send: the key text for each id.
export interface TirSshKeyText {
  id: number;
  text: string;
}

export interface TirSshKeyListCommandResult {
  action: 'list';
  items: TirSshKeyItem[];
}

export interface TirSshKeyGetCommandResult {
  action: 'get';
  item: TirSshKeyDetailItem;
}

export interface TirSshKeyCreateCommandResult {
  action: 'create';
  // False when the same key was already saved and is returned instead.
  created: boolean;
  items: TirSshKeyItem[];
  warnings?: string[];
  waited: false;
}

export interface TirSshKeyDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  ssh_key_id: number;
  waited: false;
}

export type TirSshKeyCommandResult =
  | TirSshKeyCreateCommandResult
  | TirSshKeyDeleteCommandResult
  | TirSshKeyGetCommandResult
  | TirSshKeyListCommandResult;
