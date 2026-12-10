export interface TirFirewallItem {
  id: number;
  name: string;
}

export interface TirFirewallContextOptions {
  profile?: string;
  accountId?: string;
  location?: string;
  projectId?: string;
}

export interface TirFirewallListCommandResult {
  action: 'list';
  items: TirFirewallItem[];
}

export type TirFirewallCommandResult = TirFirewallListCommandResult;
