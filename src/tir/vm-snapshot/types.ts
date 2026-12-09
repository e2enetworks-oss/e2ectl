export interface TirVmSnapshotItem {
  id: number;
  name: string;
}

export interface TirVmSnapshotContextOptions {
  profile?: string;
  accountId?: string;
  location?: string;
  projectId?: string;
}

export interface TirVmSnapshotListCommandResult {
  action: 'list';
  items: TirVmSnapshotItem[];
}

export type TirVmSnapshotCommandResult = TirVmSnapshotListCommandResult;
