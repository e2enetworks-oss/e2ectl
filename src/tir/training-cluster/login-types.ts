import type { TirTrainingClusterContextOptions } from './types.js';

// ---- API shapes: only the fields the CLI reads ----

// The one login server of a project and location.
export interface TirLoginApiServer {
  id: number;
  // "In Progress", "Enabling", "Enabled" or "Failed".
  status?: string | null;
}

export interface TirLoginApiUser {
  gidNumber?: number | null;
  uidNumber?: number | null;
  created_by?: string | null;
  id: number;
  login_name: string;
  ssh_keys?: { id: number; label?: string | null }[] | null;
}

export interface TirLoginApiGroup {
  created_by?: string | null;
  gid_number?: number | null;
  // The clusters this group can log in to.
  clusters?: number[] | null;
  id: number;
  members?: { id: number; login_name: string }[] | null;
  name: string;
}

// A 200 reply can carry the ids the API left out.
export interface TirLoginApiErrors {
  errors?: Record<string, unknown>[] | null;
}

export interface TirLoginApiCreatedUser extends TirLoginApiUser {
  group_errors?: Record<string, unknown>[] | null;
}

export interface TirLoginApiCreatedGroup extends TirLoginApiErrors {
  gid_number?: number | null;
  id: number;
  name: string;
}

// ---- command options ----

export interface TirLoginForceOptions extends TirTrainingClusterContextOptions {
  force?: boolean;
}

export interface TirLoginEnableOptions extends TirLoginForceOptions {
  pfsId?: string;
  sfsId?: string;
  wait?: boolean;
  waitTimeout?: string;
}

export interface TirLoginUserListOptions extends TirTrainingClusterContextOptions {
  groupId?: string;
}

export interface TirLoginUserCreateOptions extends TirTrainingClusterContextOptions {
  groupId?: string[];
  name: string;
  sshKeyId?: string[];
}

export interface TirLoginUserDeleteOptions extends TirLoginForceOptions {
  userId: string;
}

export interface TirLoginSshKeyOptions extends TirLoginForceOptions {
  sshKeyId: string[];
  userId: string;
}

export interface TirLoginGroupCreateOptions extends TirTrainingClusterContextOptions {
  allowAccess?: boolean;
  name: string;
  userId?: string[];
}

export interface TirLoginGroupDeleteOptions extends TirLoginForceOptions {
  groupId: string;
}

export interface TirLoginGroupAccessOptions extends TirLoginForceOptions {
  groupId: string[];
}

export interface TirLoginMemberOptions extends TirLoginForceOptions {
  groupId: string;
  userId: string[];
}

// ---- output ----

export interface TirLoginItem {
  enabled: boolean;
  // Where each user's home directory is created.
  home_directory: string | null;
  status: string | null;
}

// uid and gid own the user's files on the shared storage.
export interface TirLoginUserItem {
  created_by: string | null;
  gid: number | null;
  id: number;
  name: string;
  ssh_keys: { id: number; name: string }[];
  uid: number | null;
}

export interface TirLoginGroupItem {
  // null on create: E2E does not send it back then.
  created_by: string | null;
  gid: number | null;
  // Whether its users can log in to this cluster.
  has_access: boolean;
  id: number;
  name: string;
  users: { id: number; name: string }[];
}

interface OnCluster {
  training_cluster_id: number;
}

export interface TirLoginGetResult extends OnCluster {
  action: 'login-get';
  item: TirLoginItem;
}

export interface TirLoginSwitchResult extends OnCluster {
  action: 'login-disable' | 'login-enable';
  cancelled: boolean;
  changed: boolean;
  item: TirLoginItem;
  waited: boolean;
}

export interface TirLoginUserListResult extends OnCluster {
  action: 'login-user-list';
  // Set when only this group's users were asked for.
  group_id?: number;
  items: TirLoginUserItem[];
}

export interface TirLoginUserCreateResult extends OnCluster {
  action: 'login-user-create';
  items: TirLoginUserItem[];
}

export interface TirLoginGroupListResult extends OnCluster {
  action: 'login-group-list';
  items: TirLoginGroupItem[];
}

export interface TirLoginGroupCreateResult extends OnCluster {
  action: 'login-group-create';
  items: TirLoginGroupItem[];
}

export interface TirLoginDeleteResult extends OnCluster {
  action: 'login-group-delete' | 'login-user-delete';
  cancelled: boolean;
  id: number;
  name: string;
  waited: boolean;
}

// Attach and detach of keys, groups and members. skipped_ids already had
// the state that was asked for.
export interface TirLoginLinkResult extends OnCluster {
  action:
    | 'login-group-attach'
    | 'login-group-detach'
    | 'login-member-attach'
    | 'login-member-detach'
    | 'login-ssh-key-attach'
    | 'login-ssh-key-detach';
  cancelled: boolean;
  done_ids: number[];
  skipped_ids: number[];
  // The user (keys) or group (members) that was changed.
  target?: { id: number; name: string };
}

export type TirLoginCommandResult =
  | TirLoginDeleteResult
  | TirLoginGetResult
  | TirLoginGroupCreateResult
  | TirLoginGroupListResult
  | TirLoginLinkResult
  | TirLoginSwitchResult
  | TirLoginUserCreateResult
  | TirLoginUserListResult;
