import type { TirContextOptions } from '../../app/context-options.js';

export interface TirProjectApiItem {
  created_at?: string;
  project_id: number;
  project_name: string;
}

export interface TirProjectItem {
  created_at: string;
  id: number;
  name: string;
}

// A project member row. The person's name and email live under
// team_member.iam_user.added_user; created_by and other personal fields are
// ignored.
export interface TirProjectMemberApiItem {
  id: number;
  project_id: number;
  role?: string;
  team_member?: {
    id?: number;
    iam_user?: {
      added_user?: {
        email?: string;
        name?: string;
      };
      id?: number;
    };
  };
}

export interface TirProjectMemberItem {
  email: string;
  id: number;
  name: string;
  role: string;
}

export interface TirProjectMemberListCommandResult {
  action: 'member-list';
  items: TirProjectMemberItem[];
  project_id: number;
}

export type TirProjectMemberCommandResult = TirProjectMemberListCommandResult;

export type TirProjectContextOptions = TirContextOptions;

export interface TirProjectListCommandResult {
  account_id: number;
  action: 'list';
  items: TirProjectItem[];
}

export type TirProjectCommandResult = TirProjectListCommandResult;
