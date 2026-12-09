export interface TirAutoscaleGroupItem {
  id: number;
  name: string;
}

export interface TirAutoscaleGroupContextOptions {
  profile?: string;
  accountId?: string;
  location?: string;
  projectId?: string;
}

export interface TirAutoscaleGroupListCommandResult {
  action: 'list';
  items: TirAutoscaleGroupItem[];
}

export type TirAutoscaleGroupCommandResult = TirAutoscaleGroupListCommandResult;
