// What the API returns. Alert rows carry display labels in the plain
// fields and the stored values in the *_key ones; only the *_key ones are
// read.
export interface TirAlertApiItem {
  attached_resources?: TirAlertAttachedResource[];
  created_at?: string | null;
  evaluate_for?: string | null;
  id: number;
  location_key?: string | null;
  metric_type_key: string;
  metric_type_unit?: string | null;
  monitoring_groups?: { id: number }[];
  name: string;
  operator_key: string;
  resource_type_key: string;
  severity_key: string;
  threshold_value: number;
}

export interface TirAlertAttachedResource {
  id: number;
  name: string;
}

// A list row has member_ids, the detail row members instead. config holds
// a webhook URL (and headers) for groups made before webhooks were turned
// off, so only the URL's host is ever read.
export interface TirAlertGroupApiItem {
  alerts?: { id: number }[];
  config?: Record<string, unknown> | null;
  contact_point_type: string;
  description?: string | null;
  id: number;
  member_ids?: number[];
  members?: { id: number }[];
  name: string;
}

export interface TirProjectMemberApiItem {
  id: number;
  team_member?: {
    iam_user?: { added_user?: { email?: string | null } | null } | null;
  } | null;
}

export interface TirAlertCreateRequest {
  evaluate_for: string;
  metric_type: string;
  monitoring_group_ids: number[];
  name: string;
  operator?: string;
  resource_type: string;
  severity: string;
  threshold_value?: number;
}

export type TirAlertUpdateRequest = Partial<
  Omit<TirAlertCreateRequest, 'resource_type'>
>;

export interface TirAlertGroupRequest {
  config?: { mode: 'webhook'; webhook_url: string };
  contact_point_type?: 'email' | 'slack';
  description?: string;
  member_ids?: number[];
  name?: string;
}

// What the CLI prints.
export interface TirAlertItem {
  attached: TirAlertAttachedResource[];
  created_at: string | null;
  duration: string | null;
  group_ids: number[];
  id: number;
  location: string | null;
  metric: string;
  name: string;
  operator: string;
  resource_type: string;
  severity: string;
  threshold: number;
  unit: string | null;
}

export interface TirAlertGroupItem {
  alert_ids: number[];
  description: string | null;
  id: number;
  member_ids: number[];
  name: string;
  type: string;
  url_host: string | null;
}

export interface TirAlertContextOptions {
  accountId?: string;
  location?: string;
  profile?: string;
  projectId?: string;
}

export interface TirAlertListOptions extends TirAlertContextOptions {
  resourceType?: string;
}

export interface TirAlertCreateOptions extends TirAlertContextOptions {
  duration: string;
  groupId: string[];
  metric: string;
  name: string;
  operator?: string;
  resourceType: string;
  severity: string;
  threshold?: string;
}

export interface TirAlertUpdateOptions extends TirAlertContextOptions {
  duration?: string;
  groupId?: string[];
  metric?: string;
  name?: string;
  operator?: string;
  severity?: string;
  threshold?: string;
}

export interface TirAlertDeleteOptions extends TirAlertContextOptions {
  force?: boolean;
}

export interface TirAlertGroupCreateOptions extends TirAlertContextOptions {
  description?: string;
  memberEmail?: string[];
  name: string;
  type: 'email' | 'slack';
  url?: string;
}

export interface TirAlertGroupUpdateOptions extends TirAlertContextOptions {
  description?: string;
  memberEmail?: string[];
  name?: string;
  url?: string;
}

export interface TirAlertListCommandResult {
  action: 'list';
  items: TirAlertItem[];
}

export interface TirAlertGetCommandResult {
  action: 'get';
  item: TirAlertItem;
}

export interface TirAlertCreateCommandResult {
  action: 'create';
  items: [TirAlertItem];
  waited: false;
}

export interface TirAlertUpdateCommandResult {
  action: 'update';
  alert_id: number;
  changed: boolean;
  item: TirAlertItem;
  waited: false;
}

export interface TirAlertDeleteCommandResult {
  action: 'delete';
  alert_id: number;
  cancelled: boolean;
  waited: false;
}

export interface TirAlertGroupListCommandResult {
  action: 'group-list';
  items: TirAlertGroupItem[];
}

export interface TirAlertGroupGetCommandResult {
  action: 'group-get';
  item: TirAlertGroupItem;
}

export interface TirAlertGroupCreateCommandResult {
  action: 'group-create';
  items: [TirAlertGroupItem];
  waited: false;
}

export interface TirAlertGroupUpdateCommandResult {
  action: 'group-update';
  alert_group_id: number;
  changed: boolean;
  item: TirAlertGroupItem;
  waited: false;
}

export type TirAlertCommandResult =
  | TirAlertCreateCommandResult
  | TirAlertDeleteCommandResult
  | TirAlertGetCommandResult
  | TirAlertGroupCreateCommandResult
  | TirAlertGroupGetCommandResult
  | TirAlertGroupListCommandResult
  | TirAlertGroupUpdateCommandResult
  | TirAlertListCommandResult
  | TirAlertUpdateCommandResult;
