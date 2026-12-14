// A parameter-group template parameter, as the API returns it.
export interface TirParameterGroupTemplateParameter {
  allowedValues?: string | null;
  applyType?: string | null;
  dataType?: string | null;
  description?: string | null;
  isModifiable?: boolean | null;
  parameterName: string;
  parameterValue?: unknown;
  source?: string | null;
}

export interface TirParameterGroupTemplateApiItem {
  engine: string;
  engine_version: string;
  family: string;
  id: number;
}

export interface TirParameterGroupTemplateDetailApiItem extends TirParameterGroupTemplateApiItem {
  parameters?: TirParameterGroupTemplateParameter[];
}

export interface TirParameterGroupAttachment {
  id: number;
  name: string;
}

// A group as the API returns it. template_parameters is the merged view and is
// never read; the overrides in `parameters` are the source of truth.
export interface TirParameterGroupApiItem {
  apply_failed?: string[];
  attached_databases?: TirParameterGroupAttachment[];
  description?: string | null;
  family: string;
  id: number;
  is_attached?: boolean;
  name: string;
  parameters?: Record<string, string>;
  template_id: number;
}

export interface TirParameterGroupCreateRequest {
  description?: string;
  name: string;
  parameters?: Record<string, string>;
  template_id: number;
}

export interface TirParameterGroupUpdateRequest {
  description?: string;
  name?: string;
  parameters?: Record<string, string>;
}

export interface TirParameterGroupContextOptions {
  accountId?: string;
  location?: string;
  profile?: string;
  projectId?: string;
}

export type TirParameterGroupListOptions = TirParameterGroupContextOptions;

export interface TirParameterGroupCreateOptions extends TirParameterGroupContextOptions {
  description?: string;
  name: string;
  parameter?: string[];
  templateId: string;
}

export interface TirParameterGroupUpdateOptions extends TirParameterGroupContextOptions {
  clearParameters?: boolean;
  description?: string;
  force?: boolean;
  name?: string;
  parameter?: string[];
  unsetParameter?: string[];
}

export interface TirParameterGroupDeleteOptions extends TirParameterGroupContextOptions {
  force?: boolean;
}

export type TirParameterGroupTemplateListOptions =
  TirParameterGroupContextOptions;

// The normalised group: overrides only, with engine and version split out of
// the API's combined family.
export interface TirParameterGroupItem {
  attached_databases: TirParameterGroupAttachment[];
  description: string;
  engine: string;
  engine_version: string;
  family: string;
  id: number;
  is_attached: boolean;
  name: string;
  parameters: Record<string, string>;
  template_id: number;
}

export interface TirParameterGroupTemplateItem {
  engine: string;
  engine_version: string;
  family: string;
  id: number;
}

export interface TirParameterGroupTemplateDetailItem extends TirParameterGroupTemplateItem {
  parameters: TirParameterGroupTemplateParameter[];
}

export interface TirParameterGroupListCommandResult {
  action: 'list';
  items: TirParameterGroupItem[];
}

export interface TirParameterGroupGetCommandResult {
  action: 'get';
  item: TirParameterGroupItem;
}

export interface TirParameterGroupCreateCommandResult {
  action: 'create';
  items: TirParameterGroupItem[];
  waited: false;
}

export interface TirParameterGroupUpdateCommandResult {
  action: 'update';
  apply_failed: string[];
  changed: boolean;
  item: TirParameterGroupItem;
  parameter_group_id: number;
  waited: false;
}

export interface TirParameterGroupDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  parameter_group_id: number;
  waited: false;
}

export interface TirParameterGroupTemplateListCommandResult {
  action: 'template-list';
  items: TirParameterGroupTemplateItem[];
}

export interface TirParameterGroupTemplateGetCommandResult {
  action: 'template-get';
  item: TirParameterGroupTemplateDetailItem;
}

export type TirParameterGroupCommandResult =
  | TirParameterGroupCreateCommandResult
  | TirParameterGroupDeleteCommandResult
  | TirParameterGroupGetCommandResult
  | TirParameterGroupListCommandResult
  | TirParameterGroupTemplateGetCommandResult
  | TirParameterGroupTemplateListCommandResult
  | TirParameterGroupUpdateCommandResult;
