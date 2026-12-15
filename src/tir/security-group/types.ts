// A resource a group is attached to, as the API nests it. Containers and
// VMs carry kind (container or vm).
export interface TirSecurityGroupApiAttachment {
  id: number;
  kind?: string;
  name?: string;
}

export interface TirSecurityGroupApiAttachedServices {
  distributed_job?: TirSecurityGroupApiAttachment[];
  distributed_job_v2?: TirSecurityGroupApiAttachment[];
  inference_service?: TirSecurityGroupApiAttachment[];
  notebook?: TirSecurityGroupApiAttachment[];
}

export interface TirSecurityGroupApiRule {
  cidr_ip: string | null;
  cidr_subnet: number | null;
  description: string | null;
  id: number;
  network_type: string;
  ports: number[] | null;
  protocol: string | null;
  protocol_type: string;
  rule_type: string;
}

// A list row; get adds rules. created_by is never read.
export interface TirSecurityGroupApiItem {
  attached_services?: TirSecurityGroupApiAttachedServices;
  created_at: string;
  description: string | null;
  id: number;
  inbound_rules_count?: number;
  is_ssh_security_group: boolean;
  // Whether an inbound rule opens port 22.
  is_ssh_port_enabled?: boolean;
  name: string;
  outbound_rules_count?: number;
  rules?: TirSecurityGroupApiRule[];
}

// One rule as a rules file gives it and the API takes it.
export interface TirSecurityGroupRuleInput {
  cidr_ip?: string;
  cidr_subnet?: number;
  description?: string;
  network_type?: string;
  ports?: number[];
  protocol_type: string;
  rule_type: string;
}

export interface TirSecurityGroupCreateRequest {
  description: string;
  name: string;
  rules: TirSecurityGroupRuleInput[];
}

export interface TirSecurityGroupUpdateRequest {
  description?: string;
  name?: string;
}

export interface TirSecurityGroupContextOptions {
  accountId?: string;
  location?: string;
  profile?: string;
  projectId?: string;
}

export interface TirSecurityGroupCreateOptions extends TirSecurityGroupContextOptions {
  description?: string;
  name: string;
  rulesFile: string;
}

export interface TirSecurityGroupUpdateOptions extends TirSecurityGroupContextOptions {
  description?: string;
  name?: string;
  rulesFile?: string;
}

export interface TirSecurityGroupDeleteOptions extends TirSecurityGroupContextOptions {
  force?: boolean;
}

export interface TirSecurityGroupAttachment {
  id: number;
  name: string;
  // container, vm, inference, job or training-cluster.
  type: string;
}

export interface TirSecurityGroupRule {
  cidr_ip: string | null;
  cidr_subnet: number | null;
  description: string | null;
  id: number;
  network_type: string;
  ports: number[];
  protocol: string | null;
  protocol_type: string;
  rule_type: string;
}

export interface TirSecurityGroupItem {
  attached: TirSecurityGroupAttachment[];
  created_at: string;
  // The project's SSH group, which creates use by default.
  default: boolean;
  description: string;
  id: number;
  inbound_rule_count: number;
  name: string;
  outbound_rule_count: number;
}

// The project's SSH group as a compute create reads it: the same row, plus
// whether its rules open port 22.
export interface TirSshGroup extends TirSecurityGroupItem {
  is_ssh_port_enabled: boolean;
}

export interface TirSecurityGroupDetailItem extends TirSecurityGroupItem {
  rules: TirSecurityGroupRule[];
}

export interface TirSecurityGroupListCommandResult {
  action: 'list';
  items: TirSecurityGroupItem[];
}

export interface TirSecurityGroupGetCommandResult {
  action: 'get';
  item: TirSecurityGroupDetailItem;
}

export interface TirSecurityGroupCreateCommandResult {
  action: 'create';
  items: TirSecurityGroupDetailItem[];
  waited: false;
}

export interface TirSecurityGroupUpdateCommandResult {
  action: 'update';
  changed: boolean;
  item: TirSecurityGroupDetailItem;
  security_group_id: number;
  waited: false;
  warnings?: string[];
}

export interface TirSecurityGroupDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  security_group_id: number;
  waited: false;
}

export type TirSecurityGroupCommandResult =
  | TirSecurityGroupCreateCommandResult
  | TirSecurityGroupDeleteCommandResult
  | TirSecurityGroupGetCommandResult
  | TirSecurityGroupListCommandResult
  | TirSecurityGroupUpdateCommandResult;
