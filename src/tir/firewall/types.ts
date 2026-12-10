import type { TirContextOptions } from '../../app/context-options.js';
import type { TirPlanItem } from '../plan/index.js';

// One firewall as the API returns it. legs, protected_vms, route_mode and
// stage_message are never read: the console does not show them.
export interface TirFirewallApiItem {
  admin_access?: TirFirewallApiAdminAccess | null;
  cpu?: number | null;
  created_at?: string | null;
  // The creator's email, as the console's Created By.
  created_by?: string | null;
  egress_ip?: string | null;
  // A customer-facing sentence; set only while the status is Failed.
  failure_reason?: string | null;
  id: number;
  image_version?: string | null;
  location?: string | null;
  memory_gb?: number | null;
  name: string;
  plan?: TirFirewallApiPlan | null;
  public_ip?: string | null;
  published_ports?: TirFirewallApiPorts | null;
  // The provisioning step: licence, cluster, boot, fortios, route_mode,
  // ready, or empty.
  stage?: string | null;
  // Creating, Running, Stopping, Stopped, Starting, Rebuilding, Updating,
  // Failed, Deleting, Deleted.
  status: string;
  vpc_id?: number | null;
}

export interface TirFirewallApiPlan {
  currency?: string | null;
  name: string;
  // FC, ATP, UTP or ENTP: the FortiGuard package the licence carries.
  service_package?: string | null;
  sku_item_price_id: number;
  unit_price?: number | null;
}

export interface TirFirewallApiAdminAccess {
  allowed_sources?: string[] | null;
  // False once the current build's password has been shown, or while the
  // firewall is not running.
  password_available?: boolean | null;
  // True while 0.0.0.0/0 is an allowed source.
  public?: boolean | null;
  url?: string | null;
  username?: string | null;
}

// What the Reserve IP publishes; null on a firewall without one.
export interface TirFirewallApiPorts {
  ip: string;
  ports: TirFirewallApiPort[];
}

export interface TirFirewallApiPort {
  port: number;
  // TCP or UDP.
  protocol: string;
}

export interface TirFirewallApiCredential {
  password: string;
  username: string;
}

export type TirFirewallProtocol = 'tcp' | 'udp';

export interface TirFirewallPort {
  port: number;
  protocol: TirFirewallProtocol;
}

export interface TirFirewallPorts {
  ip: string;
  ports: TirFirewallPort[];
}

export interface TirFirewallItem {
  admin_access: {
    allowed_sources: string[];
    password_available: boolean;
    public: boolean;
    url: string | null;
    username: string | null;
  };
  created_at: string | null;
  created_by: string | null;
  egress_ip: string | null;
  failure_reason: string | null;
  fortios_version: string | null;
  id: number;
  location: string | null;
  memory_gb: number | null;
  name: string;
  plan: {
    currency: string | null;
    hourly_price: number | null;
    name: string;
    plan_id: number;
    protection: string | null;
  } | null;
  public_ip: string | null;
  // Null on a firewall without a Reserve IP.
  published_ports: TirFirewallPort[] | null;
  stage: string | null;
  status: string;
  vcpu: number | null;
  vpc_id: number | null;
}

// A plan row with the FortiGuard package its licence carries.
export interface TirFirewallPlanItem extends TirPlanItem {
  protection: string | null;
}

export type TirFirewallContextOptions = TirContextOptions;

export interface TirFirewallWaitOptions {
  wait?: boolean;
  waitTimeout: string;
}

export interface TirFirewallForceOptions extends TirContextOptions {
  force?: boolean;
}

// --admin-source values, false for --no-admin-source, or undefined when
// neither is given.
export type TirFirewallAdminSourceOption = string[] | false | undefined;

export interface TirFirewallCreateOptions
  extends TirContextOptions, TirFirewallWaitOptions {
  adminSource?: TirFirewallAdminSourceOption;
  name: string;
  planId: string;
  reservedIpId: string;
  vpcId: string;
}

export interface TirFirewallUpdateOptions extends TirFirewallForceOptions {
  adminSource?: TirFirewallAdminSourceOption;
}

export interface TirFirewallStateOptions
  extends TirFirewallForceOptions, TirFirewallWaitOptions {}

export interface TirFirewallPortOptions extends TirFirewallForceOptions {
  port: string;
  protocol: TirFirewallProtocol;
}

export interface TirFirewallPlanListCommandResult {
  action: 'plan-list';
  items: TirFirewallPlanItem[];
}

export interface TirFirewallListCommandResult {
  action: 'list';
  items: TirFirewallItem[];
}

export interface TirFirewallGetCommandResult {
  action: 'get';
  item: TirFirewallItem;
}

export interface TirFirewallCreateCommandResult {
  action: 'create';
  items: TirFirewallItem[];
  waited: boolean;
  warnings?: string[];
}

export type TirFirewallStateAction = 'rebuild' | 'start' | 'stop' | 'update';

export interface TirFirewallStateCommandResult {
  action: TirFirewallStateAction;
  cancelled: boolean;
  changed: boolean;
  firewall_id: number;
  // Null only when cancelled.
  item: TirFirewallItem | null;
  waited: boolean;
  warnings?: string[];
}

export interface TirFirewallDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  firewall_id: number;
  waited: boolean;
}

export type TirFirewallPortAction = 'port-add' | 'port-remove';

export interface TirFirewallPortCommandResult {
  action: TirFirewallPortAction;
  cancelled: boolean;
  changed: boolean;
  firewall_id: number;
  // What the public IP publishes now; null only when cancelled.
  item: TirFirewallPorts | null;
  warnings?: string[];
}

export interface TirFirewallCredentialCommandResult {
  action: 'credential-get';
  cancelled: boolean;
  firewall_id: number;
  // Null only when cancelled.
  item: { password: string; url: string | null; username: string } | null;
}

export type TirFirewallCommandResult =
  | TirFirewallCreateCommandResult
  | TirFirewallCredentialCommandResult
  | TirFirewallDeleteCommandResult
  | TirFirewallGetCommandResult
  | TirFirewallListCommandResult
  | TirFirewallPlanListCommandResult
  | TirFirewallPortCommandResult
  | TirFirewallStateCommandResult;
