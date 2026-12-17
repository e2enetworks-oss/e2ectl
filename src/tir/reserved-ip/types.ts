// A public reserved IP as the API returns it. reserved_by is never read.
export interface TirReservedIpApiItem {
  created_at: string;
  id: number;
  ip_address: string;
  location: string;
  service_id: number | null;
  service_name: string;
  service_type: string;
  // Available, Unavailable (attached) or Done (released).
  status: string;
}

// A VPC IP: an address reserved from one of your MyAccount VPCs. The
// connection status says where an attach stands.
export interface TirVpcIpApiItem extends TirReservedIpApiItem {
  // Idle, Connecting, Connected or Connection Failed.
  connection_status?: string | null;
  // The address outgoing traffic to the VPC comes from.
  egress_ip?: string | null;
  vpc_details?: { name?: string | null } | null;
}

export interface TirVpcIpCreateBody {
  my_account_location: string;
  my_account_project_id: number;
  network_id: number;
}

export interface TirReservedIpApiList {
  available_reserved_ip: number;
  reserved_ip_limit: number;
  reserved_ips: TirReservedIpApiItem[];
}

export interface TirReservedIpContextOptions {
  accountId?: string;
  location?: string;
  profile?: string;
  projectId?: string;
}

export interface TirReservedIpCreateOptions extends TirReservedIpContextOptions {
  force?: boolean;
}

export interface TirReservedIpDeleteOptions extends TirReservedIpContextOptions {
  force?: boolean;
}

export interface TirReservedIpAttachment {
  id: number;
  name: string;
  // compute (a container or VM), training-cluster, kubernetes or endpoint.
  type: string;
}

export interface TirReservedIpItem {
  attached_to: TirReservedIpAttachment | null;
  created_at: string;
  id: number;
  ip_address: string;
  location: string;
  // available, unavailable or done.
  status: string;
}

export interface TirReservedIpListCommandResult {
  action: 'list';
  // How many more IPs can be reserved in this location.
  available: number;
  items: TirReservedIpItem[];
  limit: number;
  location: string;
}

export interface TirReservedIpCreateCommandResult {
  action: 'create';
  // True when the charge question was declined; then items is empty.
  cancelled: boolean;
  items: TirReservedIpItem[];
  waited: false;
}

export interface TirReservedIpDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  reserved_ip_id: number;
  waited: false;
}

export interface TirReservedIpReserveOptions extends TirReservedIpContextOptions {
  force?: boolean;
  containerId?: string;
  trainingClusterId?: string;
  vmId?: string;
}

// The bare key names the flags: exactly one of container_id, vm_id and
// training_cluster_id is present.
type TirReservedIpReserveTarget =
  | { container_id: number }
  | { training_cluster_id: number }
  | { vm_id: number };

export type TirReservedIpReserveCommandResult = TirReservedIpReserveTarget & {
  action: 'reserve';
  // True when the charge question was declined; then item is null.
  cancelled: boolean;
  item: TirReservedIpItem | null;
};

export interface TirVpcIpItem extends TirReservedIpItem {
  // idle, connecting, connected or connection_failed.
  connection_status: string | null;
  vpc_name: string | null;
}

export interface TirVpcIpCreateOptions extends TirReservedIpContextOptions {
  myaccountProjectId: string;
  myaccountVpcId: string;
}

export interface TirVpcIpListCommandResult {
  action: 'list';
  items: TirVpcIpItem[];
}

export interface TirVpcIpCreateCommandResult {
  action: 'create';
  items: TirVpcIpItem[];
  waited: false;
}

export interface TirVpcIpDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  vpc_ip_id: number;
  waited: false;
}

export type TirVpcIpCommandResult =
  | TirVpcIpCreateCommandResult
  | TirVpcIpDeleteCommandResult
  | TirVpcIpListCommandResult;

export type TirReservedIpCommandResult =
  | TirReservedIpCreateCommandResult
  | TirReservedIpDeleteCommandResult
  | TirReservedIpListCommandResult
  | TirReservedIpReserveCommandResult;
