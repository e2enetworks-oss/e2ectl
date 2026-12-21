// container attach/detach: the pre-read every attach function takes, the
// checks they share, SSH keys and security groups. ip.ts, storage.ts,
// startup-script.ts and alert.ts hold the other attachable things. The
// service reads the container first, then calls one of these with the
// pre-read.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError } from '../../core/errors.js';
import { normalizePositiveIds } from '../../core/normalize.js';
import {
  formatTirCommand,
  rebuildError,
  tirApiText,
  toTirStatus,
  withDoneIds
} from '../api.js';
import type {
  TirComputeRef,
  TirNotebookApiItem,
  TirNotebookClient
} from '../notebook/index.js';
import {
  addSshKeys,
  landedSecurityGroups,
  removeSshKeys
} from '../notebook/index.js';
import { containerError, usageError } from './checks.js';
import type {
  TirContainerRuntime,
  TirContainerSecurityGroupAttachResult,
  TirContainerSecurityGroupIdsOptions,
  TirContainerSecurityGroupItem,
  TirContainerSecurityGroupListResult,
  TirContainerSshKeyAttachResult,
  TirContainerSshKeyOptions
} from './types.js';

export const RESTART_WARNING = 'This restarts the container.';
const MAX_SECURITY_GROUPS = 5;

// What an attach function needs: the pre-read container, its client and the
// runtime clients of the other products.
export interface AttachContext {
  client: TirNotebookClient;
  confirm(force: boolean | undefined, question: string): Promise<boolean>;
  credentials: ResolvedTirCredentials;
  raw: TirNotebookApiItem;
  ref: TirComputeRef;
  runtime: TirContainerRuntime;
}

export async function sshKeyAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerSshKeyOptions
): Promise<TirContainerSshKeyAttachResult> {
  const ids = requireIds(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
  const context = await load();
  assertSshKeyStatus(context.raw);
  const groups = await context.client.listSecurityGroups(context.ref.id);
  if (groups.length === 0) {
    throw containerError(
      'TIR_CONTAINER_NO_SECURITY_GROUP',
      `Attach a security group before adding SSH keys to container ${context.ref.id}.`,
      `Run \`${formatTirCommand(`container security-group attach ${context.ref.id} --security-group-id <id>`)}\`.`
    );
  }

  await addSshKeys(context, ids, {
    explain: (error) => explainSshKeyUpdate(error, context.ref.id),
    noun: 'container'
  });

  return {
    action: 'ssh-key-attach',
    done_ids: ids,
    container_id: context.ref.id,
    ssh_key_ids: ids
  };
}

export async function sshKeyDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerSshKeyOptions
): Promise<TirContainerSshKeyAttachResult> {
  const all = options.all === true;
  const requested = options.sshKeyId ?? [];
  if (all && requested.length > 0) {
    throw usageError(
      'Pass --ssh-key-id or --all, not both.',
      'Pick the keys to remove, or pass --all to remove every key.'
    );
  }
  if (!all && requested.length === 0) {
    throw usageError(
      'Pass --ssh-key-id or --all.',
      'Pick the keys to remove, or pass --all to remove every key.'
    );
  }
  const requestedIds = all
    ? []
    : requireIds(requested, 'SSH key ID', '--ssh-key-id');
  const context = await load();
  const { id } = context.ref;
  assertSshKeyStatus(context.raw);
  const current = (context.raw.ssh_keys ?? []).map((key) => key.pk);
  const ids = all ? current : requestedIds;
  // Resolving the caller's keys and asking come first, so an unknown id is
  // reported as such without asking to detach it.
  const removal = await removeSshKeys(context, ids, {
    all,
    detachNote: '',
    explain: (error) => explainSshKeyUpdate(error, id),
    force: options.force,
    noun: 'container'
  });
  if (removal.cancelled) {
    return {
      action: 'ssh-key-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      ssh_key_ids: ids
    };
  }

  return {
    action: 'ssh-key-detach',
    cancelled: false,
    done_ids: ids,
    container_id: id,
    ssh_key_ids: ids
  };
}

export async function securityGroupList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirContainerSecurityGroupListResult> {
  const groups = await context.client.listSecurityGroups(context.ref.id);
  return {
    action: 'security-group-list',
    container_id: context.ref.id,
    items: groups.map((group): TirContainerSecurityGroupItem => ({
      id: group.id,
      name: group.name
    }))
  };
}

export async function securityGroupAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerSecurityGroupIdsOptions
): Promise<TirContainerSecurityGroupAttachResult> {
  const ids = requireIds(
    options.securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
  if (ids.length > MAX_SECURITY_GROUPS) {
    throw usageError(
      `Attach at most ${MAX_SECURITY_GROUPS} security groups in one call.`,
      'Pass five ids or fewer and run the command again for the rest.'
    );
  }

  const context = await load();
  // Groups already on the container need no call, so leave those out, as the VM
  // command does.
  const attached = new Set(
    (await context.client.listSecurityGroups(context.ref.id)).map(
      (group) => group.id
    )
  );
  const toAttach = ids.filter((id) => !attached.has(id));
  if (toAttach.length > 0) {
    try {
      await context.client.attachSecurityGroups(context.ref.id, toAttach);
    } catch (error: unknown) {
      // Say which ones were attached.
      throw withDoneIds(
        error,
        await landedSecurityGroups(context.client, context.ref.id, toAttach)
      );
    }
  }
  return {
    action: 'security-group-attach',
    done_ids: toAttach,
    container_id: context.ref.id,
    security_group_ids: ids
  };
}

export async function securityGroupDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerSecurityGroupIdsOptions
): Promise<TirContainerSecurityGroupAttachResult> {
  const ids = requireIds(
    options.securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
  const context = await load();
  const { id } = context.ref;
  if (
    !(await context.confirm(
      options.force,
      `Detach security groups ${ids.join(', ')} from container ${id}? Its open ports change.`
    ))
  ) {
    return {
      action: 'security-group-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      security_group_ids: ids
    };
  }

  const done: number[] = [];
  for (const groupId of ids) {
    try {
      await context.client.detachSecurityGroup(id, groupId);
    } catch (error: unknown) {
      throw explainSecurityGroupDetach(withDoneIds(error, done));
    }
    done.push(groupId);
  }
  return {
    action: 'security-group-detach',
    cancelled: false,
    done_ids: done,
    container_id: id,
    security_group_ids: ids
  };
}

// ---- helpers ----

export function isRunning(raw: TirNotebookApiItem): boolean {
  return toTirStatus(raw.status) === 'ready';
}

function assertSshKeyStatus(raw: TirNotebookApiItem): void {
  const status = toTirStatus(raw.status);
  if (status === 'ready' || status === 'stopped') {
    return;
  }
  throw containerError(
    'TIR_NOT_RUNNING',
    `SSH keys can change only while container ${raw.id} is running or stopped.`,
    `Wait for it to settle, then try again.`
  );
}

export function requireIds(
  values: string[] | undefined,
  label: string,
  flag: string
): number[] {
  const ids = normalizePositiveIds(values ?? [], label, flag);
  if (ids.length === 0) {
    throw usageError(
      `Pass ${flag} <id>.`,
      `Give at least one ${label.toLowerCase()}.`
    );
  }
  return ids;
}

function explainSecurityGroupDetach(error: unknown): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 400 &&
    /must remain attached|at least one security group must be attached/i.test(
      `${error.message} ${tirApiText(error)}`
    )
  ) {
    return rebuildError(error, {
      code: error.code,
      suggestion: 'Attach another security group first, or remove the SSH keys.'
    });
  }
  return error;
}

// The cluster answers a 412 "SSH updation failed" when it cannot push the key
// change to a running container. Say what happened and that stopping it first
// is the reliable way through.
function explainSshKeyUpdate(error: unknown, id: number): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 412 &&
    /ssh updation failed/i.test(`${error.message} ${tirApiText(error)}`)
  ) {
    return rebuildError(error, {
      code: 'TIR_CONTAINER_SSH_UPDATE_FAILED',
      message: `Could not update the SSH keys on container ${id}.`,
      suggestion: `Try again, or stop it first with \`${formatTirCommand(`container stop ${id} --wait`)}\` and then run the command.`
    });
  }
  return error;
}
