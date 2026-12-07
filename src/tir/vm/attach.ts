// VM attach and detach commands that do not wait: SSH keys, security
// groups, reserved and floating IPs, storage and alerts. VPC attach is in
// the service because it waits for the restart.
import { AppError } from '../../core/errors.js';
import { normalizePositiveIds } from '../../core/normalize.js';
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  tirApiText,
  toTirStatus
} from '../api.js';
import type { TirDatasetApiItem } from '../dataset/index.js';
import {
  droppedSshKeys,
  parseNotebookMountFlag,
  sshKeyIds,
  sshKeysDroppedError,
  sshKeysNotAppliedError
} from '../notebook/index.js';
import { assertPfsLocation } from '../pfs/index.js';
import { assertUsableReservedIp } from '../reserved-ip/index.js';
import { resolveSshKeys, type TirSshKeyText } from '../ssh-key/index.js';
import { explainWriteError, usageError, vmError } from './checks.js';
import type {
  TirVmAlertOptions,
  TirVmDatasetOptions,
  TirVmMountOptions,
  TirVmReservedIpChangeCommandResult,
  TirVmReservedIpOptions,
  TirVmSecurityGroupChangeCommandResult,
  TirVmSecurityGroupListCommandResult,
  TirVmSecurityGroupOptions,
  TirVmSideChangeCommandResult,
  TirVmSideAction,
  TirVmSshKeyChangeCommandResult,
  TirVmSshKeyOptions,
  TirVmTask
} from './types.js';

const RESTART_WARNING = 'This restarts the VM.';
const MAX_SECURITY_GROUPS_PER_CALL = 5;

export async function sshKeyAttach(
  task: TirVmTask,
  options: TirVmSshKeyOptions
): Promise<TirVmSshKeyChangeCommandResult> {
  const id = task.ref.id;
  const ids = normalizeIds(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
  assertSshKeyStatus(task);
  const groups = await task.client.listSecurityGroups(id);
  if (groups.length === 0) {
    throw vmError(
      'TIR_VM_NO_SECURITY_GROUP',
      `VM ${id} has no security group, so SSH keys cannot be added.`,
      `Attach one first: \`${formatTirCommand(`vm security-group attach ${id} --security-group-id <sg>`)}\`.`
    );
  }

  const before = sshKeyIds(task.raw);
  const keys = await resolveSshKeys(
    task.runtime.createTirSshKeyClient(task.credentials),
    ids
  );
  let writeFailure: unknown;
  let written = false;
  try {
    await task.client.updateSshKeys(id, {
      ssh_keys_to_add: keys.map((key) => key.text)
    });
    written = true;
  } catch (error: unknown) {
    writeFailure = error;
  }

  // The API ignores keys it cannot match, so check that each landed. The
  // update also replaces the whole set, so a key that was there before and
  // was not removed must still be there. A failed re-read is still after
  // the write: exit 1 and say what was sent.
  const after = await afterWrite(ids[0]!, () =>
    task.client.getNotebook(id)
  ).catch((error: unknown) => {
    throw withDoneIds(error, written ? ids : []);
  });
  const landed = new Set(sshKeyIds(after));
  const done = ids.filter((keyId) => landed.has(keyId));
  const dropped = droppedSshKeys(before, landed, []);
  if (dropped.length > 0) {
    throw withDoneIds(sshKeysDroppedError(id, 'vm', dropped), done);
  }
  if (writeFailure !== undefined) {
    throw withDoneIds(explainWriteError(writeFailure, id), done);
  }
  const missing = ids.filter((keyId) => !landed.has(keyId));
  if (missing.length > 0) {
    throw withDoneIds(sshKeysNotAppliedError(id, 'vm', missing), done);
  }
  return {
    action: 'ssh-key-attach',
    cancelled: false,
    done_ids: ids,
    ssh_key_ids: ids,
    vm_id: id
  };
}

export async function sshKeyDetach(
  task: TirVmTask,
  options: TirVmSshKeyOptions
): Promise<TirVmSshKeyChangeCommandResult> {
  const id = task.ref.id;
  const ids = normalizeIds(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
  // Resolve the caller's keys before the prompt, so an unknown id is
  // reported as such without asking to detach it.
  const keys = await resolveSshKeys(
    task.runtime.createTirSshKeyClient(task.credentials),
    ids
  );
  const confirmed = await task.confirm(
    options.force,
    `Detach SSH keys ${ids.join(', ')} from VM ${id}? They lose SSH access.`
  );
  if (!confirmed) {
    return {
      action: 'ssh-key-detach',
      cancelled: true,
      done_ids: [],
      ssh_key_ids: ids,
      vm_id: id
    };
  }

  await removeSshKeys(task, ids, keys);
  return {
    action: 'ssh-key-detach',
    cancelled: false,
    done_ids: ids,
    ssh_key_ids: ids,
    vm_id: id
  };
}

async function removeSshKeys(
  task: TirVmTask,
  ids: number[],
  keys: TirSshKeyText[]
): Promise<void> {
  const { id } = task.ref;
  // The prompt came first: take the before list from a fresh read, so a key
  // removed while it was open is not reported as dropped.
  const before = sshKeyIds(await task.client.getNotebook(id));
  let writeFailure: unknown;
  let written = false;
  try {
    await task.client.updateSshKeys(id, {
      ssh_keys_to_remove: keys.map((key) => key.text)
    });
    written = true;
  } catch (error: unknown) {
    writeFailure = error;
  }

  // The update replaces the whole set, so a key that was there before and
  // was not asked to go must still be there. An asked-for id is always the
  // caller's own key, so if it is gone the removal applied even when the
  // write reported an error.
  const done = written ? ids : [];
  const after = await afterWrite(ids[0]!, () =>
    task.client.getNotebook(id)
  ).catch((error: unknown) => {
    throw withDoneIds(error, done);
  });
  const dropped = droppedSshKeys(before, new Set(sshKeyIds(after)), ids);
  if (dropped.length > 0) {
    throw withDoneIds(sshKeysDroppedError(id, 'vm', dropped), done);
  }
  if (writeFailure !== undefined) {
    throw withDoneIds(explainWriteError(writeFailure, id), done);
  }
}

export async function securityGroupList(
  task: Pick<TirVmTask, 'client' | 'ref'>
): Promise<TirVmSecurityGroupListCommandResult> {
  const groups = await task.client.listSecurityGroups(task.ref.id);
  return {
    action: 'security-group-list',
    items: groups.map((group) => ({
      id: group.id,
      name: group.name,
      ssh_port_open: group.is_ssh_port_enabled !== false
    })),
    vm_id: task.ref.id
  };
}

export async function securityGroupAttach(
  task: TirVmTask,
  options: TirVmSecurityGroupOptions
): Promise<TirVmSecurityGroupChangeCommandResult> {
  const id = task.ref.id;
  const ids = normalizeIds(
    options.securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
  const done: number[] = [];
  for (
    let index = 0;
    index < ids.length;
    index += MAX_SECURITY_GROUPS_PER_CALL
  ) {
    const chunk = ids.slice(index, index + MAX_SECURITY_GROUPS_PER_CALL);
    try {
      await task.client.attachSecurityGroups(id, chunk);
    } catch (error: unknown) {
      // Already-attached groups are a no-op, not a failure; leave them out
      // of done_ids. The API does not say which id in the chunk it meant.
      if (isAlreadyAttached(error)) {
        continue;
      }
      throw withDoneIds(explainWriteError(error, id), done);
    }
    done.push(...chunk);
  }
  return {
    action: 'security-group-attach',
    done_ids: done,
    security_group_ids: ids,
    vm_id: id
  };
}

export async function securityGroupDetach(
  task: TirVmTask,
  options: TirVmSecurityGroupOptions
): Promise<TirVmSecurityGroupChangeCommandResult> {
  const id = task.ref.id;
  const ids = normalizeIds(
    options.securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
  const result = {
    action: 'security-group-detach' as const,
    cancelled: false,
    done_ids: [] as number[],
    security_group_ids: ids,
    vm_id: id
  };
  const confirmed = await task.confirm(
    options.force,
    `Detach security groups ${ids.join(', ')} from VM ${id}?`
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  const done: number[] = [];
  for (const securityGroupId of ids) {
    try {
      await task.client.detachSecurityGroup(id, securityGroupId);
    } catch (error: unknown) {
      throw withDoneIds(explainWriteError(error, id), done);
    }
    done.push(securityGroupId);
  }
  return { ...result, done_ids: done };
}

export async function reservedIpAttach(
  task: TirVmTask,
  options: TirVmReservedIpOptions
): Promise<TirVmReservedIpChangeCommandResult> {
  const id = task.ref.id;
  const reservedIpId = normalizeId(
    options.reservedIpId,
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  await assertUsableReservedIp(
    task.runtime.createTirReservedIpClient(task.credentials),
    reservedIpId
  );
  try {
    await task.client.runAction(id, 'attach_reserve_ip', {
      reserved_ip_id: reservedIpId
    });
  } catch (error: unknown) {
    throw withDoneIds(explainWriteError(error, id), []);
  }
  return {
    action: 'reserved-ip-attach',
    done_ids: [reservedIpId],
    reserved_ip_ids: [reservedIpId],
    vm_id: id
  };
}

export async function reservedIpDetach(
  task: TirVmTask,
  options: TirVmReservedIpOptions
): Promise<TirVmReservedIpChangeCommandResult> {
  const id = task.ref.id;
  const reservedIpId = normalizeId(
    options.reservedIpId,
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  const confirmed = await task.confirm(
    options.force,
    `Detach reserved IP ${reservedIpId} from VM ${id}?`
  );
  if (!confirmed) {
    return {
      action: 'reserved-ip-detach',
      cancelled: true,
      done_ids: [],
      reserved_ip_ids: [reservedIpId],
      vm_id: id
    };
  }
  try {
    // ip_type is always sent: without it the backend forwards None.
    await task.client.runAction(id, 'detach_reserve_ip', {
      ip_type: 'reserved',
      reserved_ip_id: reservedIpId
    });
  } catch (error: unknown) {
    throw withDoneIds(explainWriteError(error, id), []);
  }
  return {
    action: 'reserved-ip-detach',
    cancelled: false,
    done_ids: [reservedIpId],
    reserved_ip_ids: [reservedIpId],
    vm_id: id
  };
}

export async function publicIpDetach(
  task: TirVmTask,
  force: boolean | undefined
): Promise<{
  action: 'public-ip-detach';
  cancelled: boolean;
  vm_id: number;
}> {
  const id = task.ref.id;
  const confirmed = await task.confirm(
    force,
    `Release the public IP of VM ${id}? The address goes back to the pool and may not come back.`
  );
  if (!confirmed) {
    return { action: 'public-ip-detach', cancelled: true, vm_id: id };
  }
  try {
    await task.client.runAction(id, 'detach_floating_ip', {
      ip_type: 'floating'
    });
  } catch (error: unknown) {
    throw explainWriteError(error, id);
  }
  return { action: 'public-ip-detach', cancelled: false, vm_id: id };
}

interface DatasetGroups {
  block: number[];
  eos: number[];
}

export async function datasetAttach(
  task: TirVmTask,
  options: TirVmDatasetOptions
): Promise<TirVmSideChangeCommandResult> {
  const id = task.ref.id;
  const ids = normalizeIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const groups = await classifyDatasets(task, ids);
  const running = isRunning(task);
  const restart = groups.eos.length > 0 && running;
  if (restart) {
    const confirmed = await task.confirm(
      options.force,
      `Attach object storage datasets ${groups.eos.join(', ')} to VM ${id}? This restarts the VM.`
    );
    if (!confirmed) {
      return sideResult('dataset-attach', id, ids, [], true, restart);
    }
  }

  const done: number[] = [];
  for (const group of [groups.block, groups.eos]) {
    if (group.length === 0) {
      continue;
    }
    try {
      await task.client.attachDatasets(id, group);
    } catch (error: unknown) {
      throw withDoneIds(explainWriteError(error, id), done);
    }
    done.push(...group);
  }
  return sideResult('dataset-attach', id, ids, done, false, restart);
}

export async function datasetDetach(
  task: TirVmTask,
  options: TirVmDatasetOptions
): Promise<TirVmSideChangeCommandResult> {
  const id = task.ref.id;
  const ids = normalizeIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const groups = await classifyDatasets(task, ids);
  const running = isRunning(task);
  const restart = groups.eos.length > 0 && running;
  const confirmed = await task.confirm(
    options.force,
    `Detach datasets ${ids.join(', ')} from VM ${id}?${restart ? ' This restarts the VM.' : ''}`
  );
  if (!confirmed) {
    return sideResult('dataset-detach', id, ids, [], true, restart);
  }

  const done: number[] = [];
  for (const group of [groups.block, groups.eos]) {
    if (group.length === 0) {
      continue;
    }
    try {
      await task.client.detachDatasets(id, group);
    } catch (error: unknown) {
      throw withDoneIds(explainWriteError(error, id), done);
    }
    done.push(...group);
  }
  return sideResult('dataset-detach', id, ids, done, false, restart);
}

async function classifyDatasets(
  task: TirVmTask,
  ids: number[]
): Promise<DatasetGroups> {
  const datasets = await task.runtime
    .createTirDatasetClient(task.credentials)
    .listDatasets();
  const groups: DatasetGroups = { block: [], eos: [] };
  for (const id of ids) {
    const dataset = datasets.find((candidate) => candidate.id === id);
    if (dataset === undefined) {
      throw usageError(
        `Dataset ${id} is not in this project and location.`,
        `Run \`${formatTirCommand('dataset list')}\`.`
      );
    }
    if (isBlock(dataset)) {
      groups.block.push(id);
    } else if (isEos(dataset)) {
      groups.eos.push(id);
    } else {
      throw usageError(
        `Dataset ${id} is a Filesystem dataset: VMs take Block datasets only.`,
        'Use a Block disk dataset, or an object storage dataset.'
      );
    }
  }
  return groups;
}

function isBlock(dataset: TirDatasetApiItem): boolean {
  return (
    dataset.storage_type === 'pvc' &&
    dataset.pvc?.volume_mode?.toLowerCase() === 'block'
  );
}

function isEos(dataset: TirDatasetApiItem): boolean {
  return (
    dataset.storage_type === 'managed' || dataset.storage_type === 'e2e_s3'
  );
}

export async function sfsAttach(
  task: TirVmTask,
  options: TirVmMountOptions
): Promise<TirVmSideChangeCommandResult> {
  const id = task.ref.id;
  const mount = parseNotebookMountFlag(
    requireMount(options.sfsId, '--sfs-id'),
    {
      defaultPath: '/mnt/sfs',
      noun: 'SFS'
    }
  );
  const running = isRunning(task);
  if (running) {
    const confirmed = await task.confirm(
      options.force,
      `Mount SFS ${mount.id} on VM ${id} at ${mount.path}? This restarts the VM.`
    );
    if (!confirmed) {
      return mountSideResult(
        'sfs-attach',
        id,
        mount.id,
        mount.path,
        [],
        true,
        running
      );
    }
  }
  try {
    await task.client.mountSfs(id, mount.id, mount.path);
  } catch (error: unknown) {
    throw withDoneIds(explainWriteError(error, id), []);
  }
  return mountSideResult(
    'sfs-attach',
    id,
    mount.id,
    mount.path,
    [mount.id],
    false,
    running
  );
}

export async function sfsDetach(
  task: TirVmTask,
  options: TirVmMountOptions
): Promise<TirVmSideChangeCommandResult> {
  const id = task.ref.id;
  const mount = parseNotebookMountFlag(
    requireMount(options.sfsId, '--sfs-id'),
    {
      defaultPath: '/mnt/sfs',
      noun: 'SFS'
    }
  );
  const running = isRunning(task);
  const confirmed = await task.confirm(
    options.force,
    `Unmount SFS ${mount.id} from VM ${id}?${running ? ' This restarts the VM.' : ''}`
  );
  if (!confirmed) {
    return mountSideResult(
      'sfs-detach',
      id,
      mount.id,
      mount.path,
      [],
      true,
      running
    );
  }
  try {
    await task.client.unmountSfs(id, mount.id);
  } catch (error: unknown) {
    throw withDoneIds(explainWriteError(error, id), []);
  }
  return mountSideResult(
    'sfs-detach',
    id,
    mount.id,
    mount.path,
    [mount.id],
    false,
    running
  );
}

export async function pfsAttach(
  task: TirVmTask,
  options: TirVmMountOptions
): Promise<TirVmSideChangeCommandResult> {
  assertPfsLocation(task.credentials.location);
  const id = task.ref.id;
  const mount = parseNotebookMountFlag(
    requireMount(options.pfsId, '--pfs-id'),
    {
      defaultPath: '/mnt/pfs',
      noun: 'PFS'
    }
  );
  const running = isRunning(task);
  if (running) {
    const confirmed = await task.confirm(
      options.force,
      `Mount PFS ${mount.id} on VM ${id} at ${mount.path}? This restarts the VM.`
    );
    if (!confirmed) {
      return mountSideResult(
        'pfs-attach',
        id,
        mount.id,
        mount.path,
        [],
        true,
        running
      );
    }
  }
  try {
    await task.client.mountPfs(id, mount.id, mount.path, false);
  } catch (error: unknown) {
    throw withDoneIds(explainWriteError(error, id), []);
  }
  return mountSideResult(
    'pfs-attach',
    id,
    mount.id,
    mount.path,
    [mount.id],
    false,
    running
  );
}

export async function pfsDetach(
  task: TirVmTask,
  options: TirVmMountOptions
): Promise<TirVmSideChangeCommandResult> {
  assertPfsLocation(task.credentials.location);
  const id = task.ref.id;
  const mount = parseNotebookMountFlag(
    requireMount(options.pfsId, '--pfs-id'),
    {
      defaultPath: '/mnt/pfs',
      noun: 'PFS'
    }
  );
  const running = isRunning(task);
  const confirmed = await task.confirm(
    options.force,
    `Unmount PFS ${mount.id} from VM ${id}?${running ? ' This restarts the VM.' : ''}`
  );
  if (!confirmed) {
    return mountSideResult(
      'pfs-detach',
      id,
      mount.id,
      mount.path,
      [],
      true,
      running
    );
  }
  try {
    await task.client.unmountPfs(id, mount.id);
  } catch (error: unknown) {
    throw withDoneIds(explainWriteError(error, id), []);
  }
  return mountSideResult(
    'pfs-detach',
    id,
    mount.id,
    mount.path,
    [mount.id],
    false,
    running
  );
}

export async function alertAttach(
  task: TirVmTask,
  options: TirVmAlertOptions
): Promise<TirVmSideChangeCommandResult> {
  const id = task.ref.id;
  const ids = normalizeIds(options.alertId, 'Alert ID', '--alert-id');
  if (!isRunning(task)) {
    throw vmError(
      'TIR_NOT_RUNNING',
      `VM ${id} must be running to attach alerts.`,
      `Start it with \`${formatTirCommand(`vm start ${id} --wait`)}\`.`
    );
  }
  const done: number[] = [];
  for (const alertId of ids) {
    try {
      await task.client.attachAlert(id, alertId);
    } catch (error: unknown) {
      throw withDoneIds(explainWriteError(error, id), done);
    }
    done.push(alertId);
  }
  return {
    action: 'alert-attach',
    alert_ids: ids,
    done_ids: done,
    vm_id: id
  };
}

export async function alertDetach(
  task: TirVmTask,
  options: TirVmAlertOptions
): Promise<TirVmSideChangeCommandResult> {
  const id = task.ref.id;
  const ids = normalizeIds(options.alertId, 'Alert ID', '--alert-id');
  const attachments = await task.client.listAttachedAlerts(id);
  const attached = ids
    .map((alertId) => ({
      alertId,
      attachmentId: attachments.find(
        (attachment) => attachment.alert?.id === alertId
      )?.id
    }))
    .filter(
      (row): row is { alertId: number; attachmentId: number } =>
        row.attachmentId !== undefined
    );
  const result = {
    action: 'alert-detach' as const,
    alert_ids: ids,
    cancelled: false,
    done_ids: [] as number[],
    vm_id: id
  };
  if (attached.length === 0) {
    return result;
  }
  const confirmed = await task.confirm(
    options.force,
    `Detach alerts ${attached.map((row) => row.alertId).join(', ')} from VM ${id}?`
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  const done: number[] = [];
  for (const row of attached) {
    try {
      await task.client.detachAlert(id, row.attachmentId);
    } catch (error: unknown) {
      throw withDoneIds(explainWriteError(error, id), done);
    }
    done.push(row.alertId);
  }
  return { ...result, done_ids: done };
}

function sideResult(
  action: TirVmSideAction,
  id: number,
  ids: number[],
  done: number[],
  cancelled: boolean,
  restart: boolean
): TirVmSideChangeCommandResult {
  return {
    action,
    cancelled,
    dataset_ids: ids,
    done_ids: done,
    ...(restart ? { warnings: [RESTART_WARNING] } : {}),
    vm_id: id
  };
}

function mountSideResult(
  action: TirVmSideAction,
  id: number,
  mountId: number,
  path: string,
  done: number[],
  cancelled: boolean,
  restart = false
): TirVmSideChangeCommandResult {
  const base = {
    action,
    cancelled,
    done_ids: done,
    vm_id: id,
    ...(restart ? { warnings: [RESTART_WARNING] } : {}),
    ...(action.endsWith('-attach')
      ? {
          mounts: [{ id: mountId, path }]
        }
      : {})
  };
  return action.startsWith('sfs')
    ? { ...base, sfs_ids: [mountId] }
    : {
        ...base,
        pfs_ids: [mountId],
        ...(action.endsWith('-attach') ? { read_only: false } : {})
      };
}

function isAlreadyAttached(error: unknown): boolean {
  return (
    error instanceof AppError &&
    (error.httpStatus === 400 || error.httpStatus === 409) &&
    /already (exists|attached)/i.test(`${tirApiText(error)} ${error.message}`)
  );
}

function assertSshKeyStatus(task: TirVmTask): void {
  const status = toTirStatus(task.raw.status);
  if (!['ready', 'stopped', 'terminating'].includes(status)) {
    throw vmError(
      'TIR_VM_BUSY',
      `SSH keys can change only while the VM is running, stopped or terminating.`,
      `Wait until it is ready, stopped or terminating, then try again.`
    );
  }
}

function isRunning(task: TirVmTask): boolean {
  return toTirStatus(task.raw.status) === 'ready';
}

function requireMount(value: string | undefined, flag: string): string {
  if (value === undefined) {
    throw usageError(`Pass ${flag} <id>[:<path>].`, `For example ${flag} 77.`);
  }
  return value;
}

function normalizeIds(values: string[], label: string, flag: string): number[] {
  const ids = normalizePositiveIds(values, label, flag);
  if (ids.length === 0) {
    throw usageError(`Pass ${flag} <id>.`, `Repeat ${flag} for more.`);
  }
  return ids;
}

function normalizeId(value: string, label: string, flag: string): number {
  return normalizeIds([value], label, flag)[0] as number;
}

// A failed multi-id attach/detach keeps the failing call's error and adds
// the ids already done.
function withDoneIds(error: unknown, doneIds: number[]): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  return rebuildError(error, {
    code: error.code,
    doneIds,
    suggestion: error.suggestion
  });
}
