import type { TirContextOptions } from '../../app/context-options.js';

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

// Slack sends through an incoming webhook or a bot token posting to a
// channel. The API keeps the URL and the token as secrets.
export type TirAlertSlackConfig =
  | { mode: 'webhook'; webhook_url: string }
  | { channel_id: string; mode: 'token'; token: string };

// A Slack test reply: Slack's status and body. A webhook Slack refuses is
// still a 200 here, with Slack's status inside.
export interface TirAlertSlackTestApiReply {
  response?: unknown;
  status_code?: number | null;
}

export interface TirAlertGroupRequest {
  config?: TirAlertSlackConfig;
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

export type TirAlertContextOptions = TirContextOptions;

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

// Where a Slack group sends: --url, or --slack-token-file with --channel-id.
export interface TirAlertSlackOptions {
  channelId?: string;
  slackTokenFile?: string;
  url?: string;
}

export interface TirAlertGroupCreateOptions
  extends TirAlertContextOptions, TirAlertSlackOptions {
  description?: string;
  memberEmail?: string[];
  name: string;
  type: 'email' | 'slack';
}

export interface TirAlertGroupUpdateOptions
  extends TirAlertContextOptions, TirAlertSlackOptions {
  description?: string;
  memberEmail?: string[];
  name?: string;
}

export interface TirAlertGroupTestOptions
  extends TirAlertContextOptions, TirAlertSlackOptions {}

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

export interface TirAlertGroupTestCommandResult {
  action: 'group-test';
  mode: 'token' | 'webhook';
  status_code: number;
}

export type TirAlertCommandResult =
  | TirAlertCreateCommandResult
  | TirAlertDeleteCommandResult
  | TirAlertGetCommandResult
  | TirAlertGroupCreateCommandResult
  | TirAlertGroupGetCommandResult
  | TirAlertGroupListCommandResult
  | TirAlertGroupTestCommandResult
  | TirAlertGroupUpdateCommandResult
  | TirAlertListCommandResult
  | TirAlertUpdateCommandResult;
