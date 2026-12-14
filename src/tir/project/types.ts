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

export interface TirProjectMemberDetailItem extends TirProjectMemberItem {
  // Current policy names and ids; empty for roles that take none.
  policies: { id: number; name: string }[];
}

export interface TirProjectMemberGetCommandResult {
  action: 'member-get';
  item: TirProjectMemberDetailItem;
  project_id: number;
}

export type TirProjectMemberCommandResult =
  | TirProjectMemberAddCommandResult
  | TirProjectMemberGetCommandResult
  | TirProjectMemberListCommandResult
  | TirProjectMemberRemoveCommandResult
  | TirProjectMemberUpdateCommandResult;

export type TirProjectContextOptions = TirContextOptions;

export interface TirProjectListCommandResult {
  account_id: number;
  action: 'list';
  items: TirProjectItem[];
}

export type TirProjectCommandResult =
  | TirProjectCreateCommandResult
  | TirProjectDeleteCommandResult
  | TirProjectListCommandResult
  | TirProjectUpdateCommandResult;

// A project as create, get and update return it. description is null when
// none was set.
export interface TirProjectApiDetail extends TirProjectApiItem {
  description?: string | null;
}

export interface TirProjectWriteRequest {
  description?: string;
  project_name: string;
}

export interface TirProjectDetailItem extends TirProjectItem {
  description: string;
}

export interface TirProjectCreateOptions extends TirProjectContextOptions {
  description?: string;
  name: string;
}

export interface TirProjectUpdateOptions extends TirProjectContextOptions {
  description?: string;
  name?: string;
}

export interface TirProjectDeleteOptions extends TirProjectContextOptions {
  force?: boolean;
}

export interface TirProjectCreateCommandResult {
  account_id: number;
  action: 'create';
  items: [TirProjectDetailItem];
}

export interface TirProjectUpdateCommandResult {
  action: 'update';
  changed: boolean;
  item: TirProjectDetailItem;
  project_id: number;
}

export interface TirProjectDeleteCommandResult {
  action: 'delete';
  cancelled: boolean;
  project_id: number;
  waited: false;
  // Set when the deleted project is the one the TIR context points at.
  warnings?: string[];
}

// Project roles as the API spells them, by the CLI value.
export const TIR_PROJECT_ROLES = {
  member: 'Member',
  'project-lead': 'ProjectLead',
  'project-manager': 'ProjectManager'
} as const;

export type TirProjectRoleChoice = keyof typeof TIR_PROJECT_ROLES;

// A member row with its policy ids (asked for with policies=true).
export interface TirProjectMemberApiDetail extends TirProjectMemberApiItem {
  policies?: number[];
}

// An account user who is not in the project yet.
export interface TirAccountUserApiItem {
  added_user?: { email?: string };
  id: number;
}

export interface TirProjectPolicyApiItem {
  id: number;
  name: string;
}

export interface TirProjectMemberWriteRequest {
  policies: number[];
  project_role: string;
}

export interface TirProjectMemberAddRequest extends TirProjectMemberWriteRequest {
  iam_member_id: number;
}

export interface TirProjectInviteRequest {
  email: string;
  projects: [
    {
      policies: number[];
      project_id: number;
      project_role: string;
    }
  ];
  role: 'IAMUser';
}

export interface TirProjectMemberAddOptions extends TirProjectContextOptions {
  email: string;
  policy?: string[];
  role: TirProjectRoleChoice;
}

export interface TirProjectMemberUpdateOptions extends TirProjectContextOptions {
  policy?: string[];
  role?: TirProjectRoleChoice;
}

export interface TirProjectMemberRemoveOptions extends TirProjectContextOptions {
  force?: boolean;
}

export interface TirProjectMemberAddCommandResult {
  action: 'member-add';
  email: string;
  // true: the email had no user in the account, so an invitation was sent.
  invited: boolean;
  // null for an invitation: the person is a member once they accept.
  member_id: number | null;
  project_id: number;
  role: string;
}

export interface TirProjectMemberUpdateCommandResult {
  action: 'member-update';
  changed: boolean;
  item: TirProjectMemberItem;
  project_id: number;
}

export interface TirProjectMemberRemoveCommandResult {
  action: 'member-remove';
  cancelled: boolean;
  member_id: number;
  project_id: number;
}
