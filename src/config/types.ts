// The TIR account, project and location a profile works in, saved by
// `e2ectl configure` and used by every later TIR command.
export const TIR_CONTEXT_FIELDS = [
  'account_id',
  'location',
  'project_id'
] as const;

export type TirContextField = (typeof TIR_CONTEXT_FIELDS)[number];

export type TirContext = Partial<Record<TirContextField, string>>;

// The MyAccount project and location a profile works in, saved by
// `myaccount configure` and used by every later `myaccount` command.
export type MyAccountContext = Partial<Record<ContextField, string>>;

export interface ProfileConfig {
  api_key: string;
  auth_token: string;
  myaccount?: MyAccountContext;
  tir?: TirContext;
}

// The API's own names. TIR runs in more locations than MyAccount, so each
// platform checks a location against its own list.
export const LOCATIONS = {
  myaccount: ['Delhi', 'Chennai'],
  tir: ['Delhi', 'Chennai', 'Chennai3']
} as const;

export interface ConfigFile {
  profiles: Record<string, ProfileConfig>;
  default?: string;
}

export interface ResolvedCredentials {
  api_key: string;
  auth_token: string;
  profile?: string;
  location: string;
  project_id: string;
}

export interface ResolvedAccountCredentials {
  api_key: string;
  auth_token: string;
  profile?: string;
  location?: string;
  project_id?: string;
}

// TIR context only: the account, project and location chosen for TIR.
export interface ResolvedTirCredentials {
  api_key: string;
  auth_token: string;
  account_id?: string;
  profile?: string;
  location?: string;
  project_id?: string;
}

// A saved context as profile list shows it: ids are numbers, as in every
// other command's output.
export interface ContextSummary {
  account_id?: number | string;
  location?: string;
  project_id?: number | string;
}

export interface ProfileSummary {
  name: string;
  is_default: boolean;
  api_key: string;
  auth_token: string;
  myaccount: ContextSummary | null;
  tir: ContextSummary | null;
}

export const REQUIRED_AUTH_FIELDS = ['api_key', 'auth_token'] as const;

export const REQUIRED_CONTEXT_FIELDS = ['project_id', 'location'] as const;

export type AuthField = (typeof REQUIRED_AUTH_FIELDS)[number];
export type ContextField = (typeof REQUIRED_CONTEXT_FIELDS)[number];

// Names the saved profile to use when --profile is not given.
export const PROFILE_ENV_VAR = 'E2E_PROFILE';

export const AUTH_ENV_VAR_BY_FIELD: Record<AuthField, string> = {
  api_key: 'E2E_API_KEY',
  auth_token: 'E2E_AUTH_TOKEN'
};

export const CONTEXT_ENV_VAR_BY_FIELD: Record<ContextField, string> = {
  project_id: 'E2E_MYACCOUNT_PROJECT_ID',
  location: 'E2E_MYACCOUNT_LOCATION'
};

export const TIR_CONTEXT_ENV_VAR_BY_FIELD: Record<TirContextField, string> = {
  account_id: 'E2E_TIR_ACCOUNT_ID',
  location: 'E2E_TIR_LOCATION',
  project_id: 'E2E_TIR_PROJECT_ID'
};
