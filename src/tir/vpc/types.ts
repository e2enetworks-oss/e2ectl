import type { TirContextOptions } from '../../app/context-options.js';

// A subnet as the API nests it. The CLI never prints the list, but the write
// paths send the VPC's only subnet id.
export interface TirVpcApiSubnet {
  id: number;
  name?: string | null;
}

// One VPC as the API returns it. created_by is never read.
export interface TirVpcApiItem {
  assignable_ips?: number | null;
  attached_resources?: number | null;
  available_ips?: number | null;
  cidr: string;
  created_at?: string | null;
  id: number;
  location?: string | null;
  name: string;
  network_mask?: number | string | null;
  slug?: string | null;
  status: string;
  subnets?: TirVpcApiSubnet[] | null;
}

// One VPC as every command prints it.
export interface TirVpcItem {
  assignable_ips: number | null;
  attached_resources: number;
  available_ips: number | null;
  cidr: string;
  created_at: string | null;
  id: number;
  location: string | null;
  name: string;
  network_mask: string | null;
  status: string;
}

// What a compute needs from a VPC: the printed item plus the subnet a VM
// joins, when the VPC has one.
export interface TirVpcLookup {
  item: TirVpcItem;
  subnet_id: number | null;
}

export interface TirVpcCidrValidation {
  cidr?: string | null;
  error?: string | null;
  is_valid?: boolean;
}

export interface TirVpcCidrRange {
  end: string;
  start: string;
}

export interface TirVpcCidrAvailability {
  max_prefix?: number | null;
  min_prefix?: number | null;
  ranges?: TirVpcCidrRange[];
}

export type TirVpcContextOptions = TirContextOptions;

export interface TirVpcCreateOptions extends TirContextOptions {
  cidr: string;
  name: string;
  wait?: boolean;
  waitTimeout: string;
}

export interface TirVpcUpdateOptions extends TirContextOptions {
  name: string;
}

export interface TirVpcDeleteOptions extends TirContextOptions {
  force?: boolean;
}

export interface TirVpcListCommandResult {
  action: 'list';
  items: TirVpcItem[];
}

export interface TirVpcGetCommandResult {
  action: 'get';
  item: TirVpcItem;
}

export interface TirVpcCreateCommandResult {
  action: 'create';
  items: [TirVpcItem];
  waited: boolean;
}

export interface TirVpcUpdateCommandResult {
  action: 'update';
  changed: boolean;
  item: TirVpcItem;
  vpc_id: number;
  waited: false;
}

export interface TirVpcDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  vpc_id: number;
  waited: false;
}

export type TirVpcCommandResult =
  | TirVpcCreateCommandResult
  | TirVpcDeleteCommandResult
  | TirVpcGetCommandResult
  | TirVpcListCommandResult
  | TirVpcUpdateCommandResult;
