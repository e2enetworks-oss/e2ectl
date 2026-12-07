// A script as the API returns it. created_by is never read.
export interface TirStartupScriptApiItem {
  id: number;
  init_script: string;
  name: string;
}

export interface TirStartupScriptWriteRequest {
  init_script?: string;
  name?: string;
}

export interface TirStartupScriptContextOptions {
  accountId?: string;
  location?: string;
  profile?: string;
  projectId?: string;
}

export interface TirStartupScriptTextOptions {
  file?: string;
  script?: string;
}

export interface TirStartupScriptCreateOptions
  extends TirStartupScriptContextOptions, TirStartupScriptTextOptions {
  name: string;
}

export interface TirStartupScriptUpdateOptions
  extends TirStartupScriptContextOptions, TirStartupScriptTextOptions {
  name?: string;
}

export interface TirStartupScriptDeleteOptions extends TirStartupScriptContextOptions {
  force?: boolean;
}

export interface TirStartupScriptSummary {
  id: number;
  name: string;
}

export interface TirStartupScriptItem extends TirStartupScriptSummary {
  script: string;
}

export interface TirStartupScriptListCommandResult {
  action: 'list';
  items: TirStartupScriptSummary[];
}

export interface TirStartupScriptGetCommandResult {
  action: 'get';
  item: TirStartupScriptItem;
}

export interface TirStartupScriptCreateCommandResult {
  action: 'create';
  items: TirStartupScriptItem[];
  waited: false;
}

export interface TirStartupScriptUpdateCommandResult {
  action: 'update';
  changed: boolean;
  item: TirStartupScriptItem;
  startup_script_id: number;
  waited: false;
  warnings?: string[];
}

export interface TirStartupScriptDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  startup_script_id: number;
  waited: false;
}

export type TirStartupScriptCommandResult =
  | TirStartupScriptCreateCommandResult
  | TirStartupScriptDeleteCommandResult
  | TirStartupScriptGetCommandResult
  | TirStartupScriptListCommandResult
  | TirStartupScriptUpdateCommandResult;
