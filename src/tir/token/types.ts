// What the API returns. created_at is text such as "3 Days ago", so it is
// not read.
export interface TirTokenApiItem {
  api_key: string;
  auth_token: string;
  expiry?: string | null;
  id: number;
  token_name: string;
}

// A listed token: the key masked, the auth token left out.
export interface TirTokenItem {
  api_key: string;
  expires_on: string | null;
  id: number;
  name: string;
}

// Only token create prints the key and token in full.
export interface TirTokenSecretItem extends TirTokenItem {
  auth_token: string;
}

export interface TirTokenContextOptions {
  accountId?: string;
  location?: string;
  profile?: string;
  projectId?: string;
}

export interface TirTokenCreateOptions extends TirTokenContextOptions {
  name: string;
}

export interface TirTokenDeleteOptions extends TirTokenContextOptions {
  force?: boolean;
}

export interface TirTokenListCommandResult {
  action: 'list';
  items: TirTokenItem[];
}

export interface TirTokenCreateCommandResult {
  action: 'create';
  items: [TirTokenSecretItem];
  waited: false;
}

export interface TirTokenDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  token_id: number;
  waited: false;
  warnings?: string[];
}

export type TirTokenCommandResult =
  | TirTokenCreateCommandResult
  | TirTokenDeleteCommandResult
  | TirTokenListCommandResult;
