import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  formatTirCommand,
  isOutcomeUnknown,
  rebuildError,
  tirApiText
} from '../api.js';
import type { TirProjectClient } from './client.js';
import {
  TIR_PROJECT_ROLES,
  type TirProjectApiDetail,
  type TirProjectApiItem,
  type TirProjectContextOptions,
  type TirProjectCreateCommandResult,
  type TirProjectCreateOptions,
  type TirProjectDeleteCommandResult,
  type TirProjectDeleteOptions,
  type TirProjectDetailItem,
  type TirProjectItem,
  type TirProjectListCommandResult,
  type TirProjectMemberAddCommandResult,
  type TirProjectMemberAddOptions,
  type TirProjectMemberApiDetail,
  type TirProjectMemberGetCommandResult,
  type TirProjectMemberApiItem,
  type TirProjectMemberItem,
  type TirProjectMemberListCommandResult,
  type TirProjectMemberRemoveCommandResult,
  type TirProjectMemberRemoveOptions,
  type TirProjectMemberUpdateCommandResult,
  type TirProjectMemberUpdateOptions,
  type TirProjectUpdateCommandResult,
  type TirProjectUpdateOptions
} from './types.js';

// The console's name limits; the API also refuses a name it already has.
// A description has no limit.
const NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const NAME_MAX_LENGTH = 50;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MEMBER_ROLE = TIR_PROJECT_ROLES.member;
// Owner, Admin and Team Lead rows get their access from the account role;
// the console offers no member actions on them.
const EDITABLE_ROLES: readonly string[] = Object.values(TIR_PROJECT_ROLES);
const POLICIES_PLACE = 'Project Settings > Policies in the console';
const IAM_SUGGESTION =
  'Change it under Identity & Access Management (IAM) in the console.';

export interface TirProjectServiceDependencies {
  createTirProjectClient(credentials: ResolvedTirCredentials): TirProjectClient;
  isInteractive: boolean;
  prompt(message: string): Promise<string>;
  store: CredentialResolutionStore;
}

export class TirProjectService {
  constructor(private readonly dependencies: TirProjectServiceDependencies) {}

  async list(
    options: TirProjectContextOptions
  ): Promise<TirProjectListCommandResult> {
    const { accountId, client } = await this.accountRequest(options);

    return {
      account_id: Number(accountId),
      action: 'list',
      items: (await client.listProjects(accountId)).map(toTirProjectItem)
    };
  }

  async create(
    options: TirProjectCreateOptions
  ): Promise<TirProjectCreateCommandResult> {
    const name = normalizeProjectName(options.name);
    const description = normalizeDescription(options.description);
    const { accountId, client, credentials } =
      await this.accountRequest(options);

    let project: TirProjectApiDetail;
    try {
      project = await client.createProject(accountId, credentials.location, {
        project_name: name,
        ...(description === undefined ? {} : { description })
      });
    } catch (error: unknown) {
      throw explainCreateError(error, credentials.location);
    }

    return {
      account_id: Number(accountId),
      action: 'create',
      items: [toTirProjectDetailItem(project)]
    };
  }

  async update(
    projectId: string,
    options: TirProjectUpdateOptions
  ): Promise<TirProjectUpdateCommandResult> {
    const id = normalizeProjectId(projectId);
    const name =
      options.name === undefined
        ? undefined
        : normalizeProjectName(options.name);
    const description = normalizeDescription(options.description);
    if (name === undefined && description === undefined) {
      throw new CliError('Nothing to update.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass --name, --description or both.'
      });
    }

    const { accountId, client } = await this.accountRequest(options);
    const current = toTirProjectDetailItem(
      await client.getProject(accountId, id)
    );
    // The API replaces both fields, so the unchanged one is sent as it is.
    const next = {
      description: description ?? current.description,
      project_name: name ?? current.name
    };
    if (
      next.project_name === current.name &&
      next.description === current.description
    ) {
      return {
        action: 'update',
        changed: false,
        item: current,
        project_id: id
      };
    }

    const updated = await client.updateProject(accountId, id, next);
    return {
      action: 'update',
      changed: true,
      item: toTirProjectDetailItem(updated),
      project_id: id
    };
  }

  async delete(
    projectId: string,
    options: TirProjectDeleteOptions
  ): Promise<TirProjectDeleteCommandResult> {
    const id = normalizeProjectId(projectId);
    const { accountId, client, credentials } =
      await this.accountRequest(options);
    // Read first: the question names the project, and an id the key cannot
    // use is refused before anything is asked.
    const project = await client.getProject(accountId, id);
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete TIR project ${id} (${project.project_name})? Every resource in it is deleted in every location, not only this one: containers, VMs, endpoints, datasets, training clusters and the rest. Its members lose access and its policies are deleted. This cannot be undone.`,
      'project name',
      project.project_name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        project_id: id,
        waited: false
      };
    }

    await client.deleteProject(accountId, id);

    return {
      action: 'delete',
      cancelled: false,
      project_id: id,
      waited: false,
      ...(credentials.project_id === String(id)
        ? {
            warnings: [
              `Your TIR context still points at project ${id}. Choose another with \`${formatTirCommand('configure')}\`.`
            ]
          }
        : {})
    };
  }

  async listMembers(
    options: TirProjectContextOptions
  ): Promise<TirProjectMemberListCommandResult> {
    const { client, projectId } = await this.memberRequest(options);
    const members = await client.listMembers(String(projectId));

    return {
      action: 'member-list',
      items: members
        .map(toTirProjectMemberItem)
        .sort((left, right) => left.id - right.id),
      project_id: projectId
    };
  }

  async getMember(
    memberId: string,
    options: TirProjectContextOptions
  ): Promise<TirProjectMemberGetCommandResult> {
    const id = normalizeMemberId(memberId);
    const { client, projectId } = await this.memberRequest(options);
    const current = await client.getMember(String(projectId), id);
    const policyIds = current.policies ?? [];
    const known =
      policyIds.length === 0 ? [] : await client.listPolicies().catch(() => []);
    const names = new Map(known.map((policy) => [policy.id, policy.name]));
    return {
      action: 'member-get',
      item: {
        ...toTirProjectMemberItem(current),
        policies: policyIds.map((policyId) => ({
          id: policyId,
          name: names.get(policyId) ?? String(policyId)
        }))
      },
      project_id: projectId
    };
  }

  async addMember(
    options: TirProjectMemberAddOptions
  ): Promise<TirProjectMemberAddCommandResult> {
    const email = normalizeEmail(options.email);
    const role = TIR_PROJECT_ROLES[options.role];
    const policyNames = options.policy ?? [];
    assertPoliciesFitRole(role, policyNames);
    if (role === MEMBER_ROLE && policyNames.length === 0) {
      throw policyRequiredError();
    }

    const { client, projectId } = await this.memberRequest(options);
    const project = String(projectId);
    const existing = (await client.listMembers(project)).find((member) =>
      sameEmail(memberEmail(member), email)
    );
    if (existing !== undefined) {
      throw new CliError(
        `${email} is already a member of TIR project ${projectId} (member ${existing.id}).`,
        {
          code: 'TIR_PROJECT_MEMBER_EXISTS',
          exitCode: EXIT_CODES.usage,
          suggestion: EDITABLE_ROLES.includes(existing.role ?? '')
            ? `Change their access with \`${formatTirCommand(`project member update ${existing.id} --role <role>`)}\`.`
            : IAM_SUGGESTION
        }
      );
    }

    const policies = await resolvePolicies(client, projectId, policyNames);
    // The console's rule: an email with a user in the account is added; any
    // other email is invited.
    const user = (await client.listAccountUsers()).find((candidate) =>
      sameEmail(candidate.added_user?.email ?? '', email)
    );
    if (user === undefined) {
      await client.inviteUser({
        email,
        projects: [{ policies, project_id: projectId, project_role: role }],
        role: 'IAMUser'
      });
      return {
        action: 'member-add',
        email,
        invited: true,
        member_id: null,
        project_id: projectId,
        role
      };
    }

    const member = await client.addMember(project, {
      iam_member_id: user.id,
      policies,
      project_role: role
    });
    return {
      action: 'member-add',
      email,
      invited: false,
      member_id: member.id,
      project_id: projectId,
      role: member.role ?? role
    };
  }

  async updateMember(
    memberId: string,
    options: TirProjectMemberUpdateOptions
  ): Promise<TirProjectMemberUpdateCommandResult> {
    const id = normalizeMemberId(memberId);
    if (options.role === undefined && options.policy === undefined) {
      throw new CliError('Nothing to update.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass --role, --policy or both.'
      });
    }

    const { client, projectId } = await this.memberRequest(options);
    const project = String(projectId);
    const current = await client.getMember(project, id);
    assertEditable(current);

    const role =
      options.role === undefined
        ? (current.role ?? '')
        : TIR_PROJECT_ROLES[options.role];
    assertPoliciesFitRole(role, options.policy ?? []);
    const currentPolicies =
      current.role === MEMBER_ROLE ? (current.policies ?? []) : [];
    const policies =
      role !== MEMBER_ROLE
        ? []
        : options.policy === undefined
          ? currentPolicies
          : await resolvePolicies(client, projectId, options.policy);
    if (role === MEMBER_ROLE && policies.length === 0) {
      throw policyRequiredError();
    }

    if (role === current.role && samePolicies(policies, currentPolicies)) {
      return {
        action: 'member-update',
        changed: false,
        item: toTirProjectMemberItem(current),
        project_id: projectId
      };
    }

    const updated = await client.updateMember(project, id, {
      policies,
      project_role: role
    });
    return {
      action: 'member-update',
      changed: true,
      item: toTirProjectMemberItem(updated),
      project_id: projectId
    };
  }

  async removeMember(
    memberId: string,
    options: TirProjectMemberRemoveOptions
  ): Promise<TirProjectMemberRemoveCommandResult> {
    const id = normalizeMemberId(memberId);
    const { client, projectId } = await this.memberRequest(options);
    const project = String(projectId);
    const current = await client.getMember(project, id);
    assertEditable(current);

    const email = memberEmail(current);
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Remove ${email} (member ${id}) from TIR project ${projectId}? They lose access to the project and its resources. SSH keys already attached to resources stay until you remove them.`,
      "member's email",
      email
    );
    if (!confirmed) {
      return {
        action: 'member-remove',
        cancelled: true,
        member_id: id,
        project_id: projectId
      };
    }

    await client.removeMember(project, id);
    return {
      action: 'member-remove',
      cancelled: false,
      member_id: id,
      project_id: projectId
    };
  }

  private async accountRequest(options: TirProjectContextOptions): Promise<{
    accountId: string;
    client: TirProjectClient;
    credentials: ResolvedTirCredentials;
  }> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'account'
    );

    return {
      accountId: credentials.account_id ?? '',
      client: this.dependencies.createTirProjectClient(credentials),
      credentials
    };
  }

  private async memberRequest(options: TirProjectContextOptions): Promise<{
    client: TirProjectClient;
    projectId: number;
  }> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );

    return {
      client: this.dependencies.createTirProjectClient(credentials),
      projectId: Number(credentials.project_id ?? '')
    };
  }
}

function normalizeProjectId(value: string): number {
  return normalizePositiveId(value, 'Project ID', '<project-id>');
}

function normalizeMemberId(value: string): number {
  return normalizePositiveId(value, 'Member ID', '<member-id>');
}

// The project is first set up in one location. When that fails, also because
// the location is not open to the account, TIR saves no project.
function explainCreateError(
  error: unknown,
  location: string | undefined
): unknown {
  if (
    !(error instanceof AppError) ||
    isOutcomeUnknown(error) ||
    !/namespace creation failed/i.test(tirApiText(error))
  ) {
    return error;
  }
  const where = location ?? 'Delhi';
  return rebuildError(error, {
    code: 'TIR_PROJECT_SETUP_FAILED',
    message: `TIR could not set the project up in ${where}, so it was not created.`,
    suggestion: `${where} may not be open to this account. Try again${where === 'Delhi' ? ' later' : ' with --location Delhi; the project then works in every location open to the account'}.`
  });
}

function normalizeProjectName(value: string): string {
  const name = normalizeRequiredString(value, 'Project name', '--name');
  if (name.length > NAME_MAX_LENGTH || !NAME_PATTERN.test(name)) {
    throw new CliError(
      `Project name must be up to ${NAME_MAX_LENGTH} letters, digits, underscores and hyphens.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass a name such as research-team with --name.'
      }
    );
  }
  return name;
}

// Undefined leaves the description alone; an empty one clears it.
function normalizeDescription(value: string | undefined): string | undefined {
  return value?.trim();
}

function normalizeEmail(value: string): string {
  const email = normalizeRequiredString(value, 'Email', '--email');
  if (!EMAIL_PATTERN.test(email)) {
    throw new CliError(`${email} is not an email address.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: "Pass the person's email address with --email."
    });
  }
  return email;
}

// The console's rule: leads and managers get their access from the role
// alone, so policies go only with the Member role.
function assertPoliciesFitRole(role: string, policyNames: string[]): void {
  if (role !== MEMBER_ROLE && policyNames.length > 0) {
    throw new CliError('--policy applies only to --role member.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Project leads and project managers get their access from the role. Leave out --policy, or use --role member.'
    });
  }
}

function policyRequiredError(): CliError {
  return new CliError('A project member needs at least one policy.', {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Pass --policy <name> (repeat it for more). Policies are under ${POLICIES_PLACE}.`
  });
}

// Policy names to ids. Names are not unique in the API, so a name that
// matches two policies is refused rather than guessed.
async function resolvePolicies(
  client: TirProjectClient,
  projectId: number,
  names: string[]
): Promise<number[]> {
  const wanted = [...new Set(names.map((name) => name.trim()))];
  if (wanted.length === 0) {
    return [];
  }
  const policies = await client.listPolicies();
  const ids: number[] = [];
  for (const name of wanted) {
    const matches = policies.filter((policy) => policy.name === name);
    if (matches.length === 0) {
      const known = policies.map((policy) => policy.name).sort();
      throw new CliError(
        `TIR project ${projectId} has no policy named "${name}".`,
        {
          code: 'TIR_PROJECT_POLICY_NOT_FOUND',
          exitCode: EXIT_CODES.usage,
          suggestion:
            known.length === 0
              ? `This project has no policies yet. Create one under ${POLICIES_PLACE}.`
              : `Policies in this project: ${known.join(', ')}.`
        }
      );
    }
    if (matches.length > 1) {
      throw new CliError(
        `More than one policy in TIR project ${projectId} is named "${name}".`,
        {
          code: 'TIR_PROJECT_POLICY_AMBIGUOUS',
          exitCode: EXIT_CODES.usage,
          suggestion: `Rename one under ${POLICIES_PLACE}, then try again.`
        }
      );
    }
    ids.push(matches[0]!.id);
  }
  return ids;
}

function assertEditable(member: TirProjectMemberApiDetail): void {
  if (EDITABLE_ROLES.includes(member.role ?? '')) {
    return;
  }
  throw new CliError(
    `Member ${member.id} is the account's ${member.role ?? 'unknown role'}; their project access comes from that role.`,
    {
      code: 'TIR_PROJECT_MEMBER_NOT_EDITABLE',
      exitCode: EXIT_CODES.usage,
      suggestion: IAM_SUGGESTION
    }
  );
}

function samePolicies(left: number[], right: number[]): boolean {
  const sorted = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b);
  return sorted(left).join(',') === sorted(right).join(',');
}

function sameEmail(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function memberEmail(member: TirProjectMemberApiItem): string {
  return member.team_member?.iam_user?.added_user?.email ?? '';
}

function toTirProjectItem(project: TirProjectApiItem): TirProjectItem {
  return {
    created_at: project.created_at ?? '',
    id: project.project_id,
    name: project.project_name
  };
}

function toTirProjectDetailItem(
  project: TirProjectApiDetail
): TirProjectDetailItem {
  return {
    ...toTirProjectItem(project),
    description: project.description ?? ''
  };
}

function toTirProjectMemberItem(
  member: TirProjectMemberApiItem
): TirProjectMemberItem {
  const person = member.team_member?.iam_user?.added_user;

  return {
    email: person?.email ?? '',
    id: member.id,
    name: person?.name ?? '',
    role: member.role ?? ''
  };
}
