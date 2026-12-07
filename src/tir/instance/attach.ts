// instance attach/detach: SSH keys, security groups, reserved and floating
// public IPs, datasets, SFS, PFS, startup scripts and alerts. The service
// reads the instance first, then calls one of these with the pre-read.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  tirApiText,
  toTirStatus
} from '../api.js';
import type {
  TirComputeRef,
  TirNotebookApiItem,
  TirNotebookClient
} from '../notebook/index.js';
import { parseNotebookMountFlag } from '../notebook/index.js';
import { assertUniqueMountPaths, type TirMount } from '../mount.js';
import { assertPfsLocation } from '../pfs/index.js';
import { assertUsableReservedIp } from '../reserved-ip/index.js';
import { resolveSshKeys } from '../ssh-key/index.js';
import { instanceError, usageError } from './checks.js';
import type {
  TirInstanceAlertAttachResult,
  TirInstanceAlertIdsOptions,
  TirInstanceAlertItem,
  TirInstanceAlertListResult,
  TirInstanceDatasetAttachResult,
  TirInstanceDatasetIdsOptions,
  TirInstanceDatasetItem,
  TirInstanceDatasetListResult,
  TirInstancePfsAttachResult,
  TirInstancePfsIdsOptions,
  TirInstancePfsItem,
  TirInstancePfsListResult,
  TirInstancePublicIpDetachOptions,
  TirInstancePublicIpDetachResult,
  TirInstanceReservedIpAttachResult,
  TirInstanceReservedIpIdsOptions,
  TirInstanceRuntime,
  TirInstanceSecurityGroupAttachResult,
  TirInstanceSecurityGroupIdsOptions,
  TirInstanceSecurityGroupItem,
  TirInstanceSecurityGroupListResult,
  TirInstanceSfsAttachResult,
  TirInstanceSfsIdsOptions,
  TirInstanceSfsItem,
  TirInstanceSfsListResult,
  TirInstanceSshKeyAttachResult,
  TirInstanceSshKeyOptions,
  TirInstanceStartupScriptAttachResult,
  TirInstanceStartupScriptIdsOptions
} from './types.js';

const RESTART_WARNING = 'This restarts the instance.';
const MAX_SECURITY_GROUPS = 5;

// What an attach function needs: the pre-read instance, its client and the
// runtime clients of the other products.
export interface AttachContext {
  client: TirNotebookClient;
  confirm(force: boolean | undefined, question: string): Promise<boolean>;
  credentials: ResolvedTirCredentials;
  raw: TirNotebookApiItem;
  ref: TirComputeRef;
  runtime: TirInstanceRuntime;
}

export async function sshKeyAttach(
  context: AttachContext,
  options: TirInstanceSshKeyOptions
): Promise<TirInstanceSshKeyAttachResult> {
  const ids = requireIds(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
  assertSshKeyStatus(context.raw);
  const groups = await context.client.listSecurityGroups(context.ref.id);
  if (groups.length === 0) {
    throw instanceError(
      'TIR_INSTANCE_NO_SECURITY_GROUP',
      `Attach a security group before adding SSH keys to instance ${context.ref.id}.`,
      `Run \`${formatTirCommand(`instance security-group attach ${context.ref.id} --security-group-id <id>`)}\`.`
    );
  }

  const before = sshKeyIds(context.raw);
  const keys = await resolveSshKeys(
    context.runtime.createTirSshKeyClient(context.credentials),
    ids
  );
  let writeFailure: unknown;
  let written = false;
  try {
    await context.client.updateSshKeys(context.ref.id, {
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
    context.client.getNotebook(context.ref.id)
  ).catch((error: unknown) => {
    throw withDoneIds(error, written ? ids : []);
  });
  const landed = new Set(sshKeyIds(after));
  const done = ids.filter((id) => landed.has(id));
  const dropped = droppedSshKeys(before, landed, []);
  if (dropped.length > 0) {
    throw withDoneIds(sshKeysDroppedError(context.ref.id, dropped), done);
  }
  if (writeFailure !== undefined) {
    throw withDoneIds(writeFailure, done);
  }
  const missing = ids.filter((id) => !landed.has(id));
  if (missing.length > 0) {
    throw withDoneIds(
      instanceError(
        'TIR_INSTANCE_SSH_KEY_NOT_ATTACHED',
        `SSH key${missing.length === 1 ? '' : 's'} ${missing.join(', ')} did not land on instance ${context.ref.id}.`,
        `Check \`${formatTirCommand(`instance get ${context.ref.id}`)}\` and the keys in \`${formatTirCommand('ssh-key list')}\`.`
      ),
      done
    );
  }

  return {
    action: 'ssh-key-attach',
    done_ids: ids,
    instance_id: context.ref.id,
    ssh_key_ids: ids
  };
}

export async function sshKeyDetach(
  context: AttachContext,
  options: TirInstanceSshKeyOptions
): Promise<TirInstanceSshKeyAttachResult> {
  const { id } = context.ref;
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
  assertSshKeyStatus(context.raw);
  const current = (context.raw.ssh_keys ?? []).map((key) => key.pk);
  const ids = all
    ? current
    : requireIds(requested, 'SSH key ID', '--ssh-key-id');
  const question = all
    ? `Detach all SSH keys from instance ${id}? SSH access turns off unless another key is added.`
    : `Detach SSH keys ${ids.join(', ')} from instance ${id}?`;
  if (!(await context.confirm(options.force, question))) {
    return {
      action: 'ssh-key-detach',
      cancelled: true,
      done_ids: [],
      instance_id: id,
      ssh_key_ids: ids
    };
  }

  if (ids.length > 0) {
    await removeSshKeys(context, ids, all);
  }

  return {
    action: 'ssh-key-detach',
    cancelled: false,
    done_ids: ids,
    instance_id: id,
    ssh_key_ids: ids
  };
}

async function removeSshKeys(
  context: AttachContext,
  ids: number[],
  all: boolean
): Promise<void> {
  const { id } = context.ref;
  const before = sshKeyIds(context.raw);
  let writeFailure: unknown;
  let written = false;
  try {
    if (all) {
      await context.client.updateSshKeys(id, { ssh_keys_to_remove: 'all' });
    } else {
      const keys = await resolveSshKeys(
        context.runtime.createTirSshKeyClient(context.credentials),
        ids
      );
      await context.client.updateSshKeys(id, {
        ssh_keys_to_remove: keys.map((key) => key.text)
      });
    }
    written = true;
  } catch (error: unknown) {
    writeFailure = error;
  }

  // The update replaces the whole set, so a key that was there before and
  // was not asked to go must still be there. Re-read inside afterWrite so
  // a failed read still reports the change as done.
  const done = written ? ids : [];
  const after = await afterWrite(ids[0]!, () =>
    context.client.getNotebook(id)
  ).catch((error: unknown) => {
    throw withDoneIds(error, done);
  });
  const dropped = droppedSshKeys(
    before,
    new Set(sshKeyIds(after)),
    all ? before : ids
  );
  if (dropped.length > 0) {
    throw withDoneIds(sshKeysDroppedError(id, dropped), done);
  }
  if (writeFailure !== undefined) {
    throw withDoneIds(writeFailure, done);
  }
}

export async function securityGroupList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirInstanceSecurityGroupListResult> {
  const groups = await context.client.listSecurityGroups(context.ref.id);
  return {
    action: 'security-group-list',
    instance_id: context.ref.id,
    items: groups.map((group): TirInstanceSecurityGroupItem => ({
      id: group.id,
      name: group.name
    }))
  };
}

export async function securityGroupAttach(
  context: AttachContext,
  options: TirInstanceSecurityGroupIdsOptions
): Promise<TirInstanceSecurityGroupAttachResult> {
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

  try {
    await context.client.attachSecurityGroups(context.ref.id, ids);
  } catch (error: unknown) {
    // The API does not roll back a partial add, so say what landed.
    throw withDoneIds(error, await landedSecurityGroups(context, ids));
  }
  return {
    action: 'security-group-attach',
    done_ids: ids,
    instance_id: context.ref.id,
    security_group_ids: ids
  };
}

export async function securityGroupDetach(
  context: AttachContext,
  options: TirInstanceSecurityGroupIdsOptions
): Promise<TirInstanceSecurityGroupAttachResult> {
  const ids = requireIds(
    options.securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
  const { id } = context.ref;
  if (
    !(await context.confirm(
      options.force,
      `Detach security groups ${ids.join(', ')} from instance ${id}? Its open ports change.`
    ))
  ) {
    return {
      action: 'security-group-detach',
      cancelled: true,
      done_ids: [],
      instance_id: id,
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
    instance_id: id,
    security_group_ids: ids
  };
}

export async function reservedIpAttach(
  context: AttachContext,
  options: TirInstanceReservedIpIdsOptions
): Promise<TirInstanceReservedIpAttachResult> {
  const id = normalizePositiveId(
    options.reservedIpId ?? '',
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  await assertUsableReservedIp(
    context.runtime.createTirReservedIpClient(context.credentials),
    id
  );
  await context.client.runAction(context.ref.id, 'attach_reserve_ip', {
    reserved_ip_id: id
  });
  return {
    action: 'reserved-ip-attach',
    done_ids: [id],
    instance_id: context.ref.id,
    reserved_ip_ids: [id]
  };
}

export async function reservedIpDetach(
  context: AttachContext,
  options: TirInstanceReservedIpIdsOptions
): Promise<TirInstanceReservedIpAttachResult> {
  const { id: instanceId } = context.ref;
  const reservedIpId = normalizePositiveId(
    options.reservedIpId ?? '',
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  const attached = (context.raw.reserve_ip ?? []).some(
    (address) => address.id === reservedIpId
  );
  if (!attached) {
    throw instanceError(
      'TIR_RESERVED_IP_NOT_ATTACHED',
      `Reserved IP ${reservedIpId} is not attached to instance ${instanceId}.`,
      `Check \`${formatTirCommand(`instance get ${instanceId}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Detach reserved IP ${reservedIpId} from instance ${instanceId}? The IP stays reserved and billed.`
    ))
  ) {
    return {
      action: 'reserved-ip-detach',
      cancelled: true,
      done_ids: [],
      instance_id: instanceId,
      reserved_ip_ids: [reservedIpId]
    };
  }

  try {
    await context.client.runAction(instanceId, 'detach_reserve_ip', {
      ip_type: 'reserved',
      reserved_ip_id: reservedIpId
    });
  } catch (error: unknown) {
    throw explainReservedIpDetach(error);
  }
  return {
    action: 'reserved-ip-detach',
    cancelled: false,
    done_ids: [reservedIpId],
    instance_id: instanceId,
    reserved_ip_ids: [reservedIpId]
  };
}

export async function publicIpDetach(
  context: AttachContext,
  options: TirInstancePublicIpDetachOptions
): Promise<TirInstancePublicIpDetachResult> {
  const { id } = context.ref;
  const address = context.raw.public_ip?.trim() ?? '';
  if (address === '') {
    throw instanceError(
      'TIR_INSTANCE_NO_PUBLIC_IP',
      `Instance ${id} has no floating public IP to give back.`,
      `Check \`${formatTirCommand(`instance get ${id}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Give back the floating public IP ${address} of instance ${id}? The address is lost and cannot be attached again.`
    ))
  ) {
    return { action: 'public-ip-detach', cancelled: true, instance_id: id };
  }

  try {
    await context.client.runAction(id, 'detach_floating_ip', {
      ip_type: 'floating'
    });
  } catch (error: unknown) {
    throw explainPublicIpDetach(error, id);
  }
  return { action: 'public-ip-detach', cancelled: false, instance_id: id };
}

export async function datasetList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirInstanceDatasetListResult> {
  const rows = await context.client.listMountedDatasets(context.ref.id);
  return {
    action: 'dataset-list',
    instance_id: context.ref.id,
    items: rows.map((row): TirInstanceDatasetItem => ({
      id: row.id,
      mount_path: `/datasets/${row.name}`,
      name: row.name
    }))
  };
}

export async function datasetAttach(
  context: AttachContext,
  options: TirInstanceDatasetIdsOptions
): Promise<TirInstanceDatasetAttachResult> {
  const ids = requireIds(options.datasetId, 'Dataset ID', '--dataset-id');
  await assertDatasetsMountable(context, ids);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      options.force,
      `Attach datasets ${ids.join(', ')} to instance ${context.ref.id}? This restarts the instance.`
    ))
  ) {
    return {
      action: 'dataset-attach',
      cancelled: true,
      done_ids: [],
      instance_id: context.ref.id,
      dataset_ids: ids
    };
  }

  try {
    await context.client.attachDatasets(context.ref.id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  return {
    action: 'dataset-attach',
    cancelled: false,
    done_ids: ids,
    instance_id: context.ref.id,
    dataset_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function datasetDetach(
  context: AttachContext,
  options: TirInstanceDatasetIdsOptions
): Promise<TirInstanceDatasetAttachResult> {
  const ids = requireIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const { id } = context.ref;
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach datasets ${ids.join(', ')} from instance ${id}?${running ? ' This restarts the instance.' : ''}`
    ))
  ) {
    return {
      action: 'dataset-detach',
      cancelled: true,
      done_ids: [],
      instance_id: id,
      dataset_ids: ids
    };
  }

  try {
    await context.client.detachDatasets(id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  return {
    action: 'dataset-detach',
    cancelled: false,
    done_ids: ids,
    instance_id: id,
    dataset_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function sfsList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirInstanceSfsListResult> {
  const rows = await context.client.listMountedSfs(context.ref.id);
  return {
    action: 'sfs-list',
    instance_id: context.ref.id,
    items: rows.map((row): TirInstanceSfsItem => ({
      id: row.id,
      mount_path: row.sfs_path ?? null,
      name: row.name
    }))
  };
}

export async function sfsAttach(
  context: AttachContext,
  options: TirInstanceSfsIdsOptions
): Promise<TirInstanceSfsAttachResult> {
  const mounts = readMounts(options.sfsId, 'SFS', '/mnt/sfs');
  await assertPathsFree(context, mounts);
  return await mountSfsMounts(context, mounts, options.force);
}

export async function sfsDetach(
  context: AttachContext,
  options: TirInstanceSfsIdsOptions
): Promise<TirInstanceSfsAttachResult> {
  const ids = requireIds(options.sfsId, 'SFS ID', '--sfs-id');
  const { id } = context.ref;
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach SFS ${ids.join(', ')} from instance ${id}?${running ? ' This restarts the instance.' : ''}`
    ))
  ) {
    return {
      action: 'sfs-detach',
      cancelled: true,
      done_ids: [],
      instance_id: id,
      sfs_ids: ids
    };
  }

  const done: number[] = [];
  for (const sfsId of ids) {
    try {
      await context.client.unmountSfs(id, sfsId);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(sfsId);
  }
  return {
    action: 'sfs-detach',
    cancelled: false,
    done_ids: done,
    instance_id: id,
    sfs_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function pfsList(
  context: Pick<AttachContext, 'client' | 'credentials' | 'ref'>
): Promise<TirInstancePfsListResult> {
  assertPfsLocation(context.credentials.location);
  const rows = await context.client.listMountedPfs(context.ref.id);
  return {
    action: 'pfs-list',
    instance_id: context.ref.id,
    items: rows.map((row): TirInstancePfsItem => ({
      id: row.id,
      mount_path: row.pfs_path ?? null,
      name: row.name,
      read_only: row.read_only === true
    }))
  };
}

export async function pfsAttach(
  context: AttachContext,
  options: TirInstancePfsIdsOptions
): Promise<TirInstancePfsAttachResult> {
  assertPfsLocation(context.credentials.location);
  const mounts = readMounts(options.pfsId, 'PFS', '/mnt/pfs');
  await assertPfsExist(context, mounts);
  await assertPathsFree(context, mounts);
  return await mountPfsMounts(
    context,
    mounts,
    options.force,
    options.pfsReadOnly === true
  );
}

export async function pfsDetach(
  context: AttachContext,
  options: TirInstancePfsIdsOptions
): Promise<TirInstancePfsAttachResult> {
  assertPfsLocation(context.credentials.location);
  const ids = requireIds(options.pfsId, 'PFS ID', '--pfs-id');
  const { id } = context.ref;
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach PFS ${ids.join(', ')} from instance ${id}?${running ? ' This restarts the instance.' : ''}`
    ))
  ) {
    return {
      action: 'pfs-detach',
      cancelled: true,
      done_ids: [],
      instance_id: id,
      pfs_ids: ids
    };
  }

  const done: number[] = [];
  for (const pfsId of ids) {
    try {
      await context.client.unmountPfs(id, pfsId);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(pfsId);
  }
  return {
    action: 'pfs-detach',
    cancelled: false,
    done_ids: done,
    instance_id: id,
    pfs_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function startupScriptAttach(
  context: AttachContext,
  options: TirInstanceStartupScriptIdsOptions
): Promise<TirInstanceStartupScriptAttachResult> {
  const ids = requireIds(
    options.startupScriptId,
    'Startup script ID',
    '--startup-script-id'
  );
  try {
    await context.client.attachStartupScripts(context.ref.id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  return {
    action: 'startup-script-attach',
    done_ids: ids,
    instance_id: context.ref.id,
    startup_script_ids: ids
  };
}

export async function startupScriptDetach(
  context: AttachContext,
  options: TirInstanceStartupScriptIdsOptions
): Promise<TirInstanceStartupScriptAttachResult> {
  const ids = requireIds(
    options.startupScriptId,
    'Startup script ID',
    '--startup-script-id'
  );
  const { id } = context.ref;
  if (
    !(await context.confirm(
      options.force,
      `Detach startup scripts ${ids.join(', ')} from instance ${id}? They no longer run at start.`
    ))
  ) {
    return {
      action: 'startup-script-detach',
      cancelled: true,
      done_ids: [],
      instance_id: id,
      startup_script_ids: ids
    };
  }

  try {
    await context.client.detachStartupScripts(id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  return {
    action: 'startup-script-detach',
    cancelled: false,
    done_ids: ids,
    instance_id: id,
    startup_script_ids: ids
  };
}

export async function alertList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirInstanceAlertListResult> {
  const rows = await context.client.listAttachedAlerts(context.ref.id);
  return {
    action: 'alert-list',
    instance_id: context.ref.id,
    items: rows.map((row): TirInstanceAlertItem => ({
      alert_id: row.alert?.id ?? 0,
      attachment_id: row.id,
      name: row.alert?.name ?? row.alert_name ?? ''
    }))
  };
}

export async function alertAttach(
  context: AttachContext,
  options: TirInstanceAlertIdsOptions
): Promise<TirInstanceAlertAttachResult> {
  const ids = requireIds(options.alertId, 'Alert ID', '--alert-id');
  const { id } = context.ref;
  // A container takes only its own alerts; the API would accept a VM alert.
  const alerts = context.runtime.createTirAlertClient(context.credentials);
  for (const alertId of ids) {
    const alert = await alerts.getAlert(alertId);
    if (alert.resource_type_key !== 'notebook') {
      throw usageError(
        `Alert ${alertId} watches ${alertResourceLabel(alert.resource_type_key)}; pick an instance alert from \`${formatTirCommand('alert list --resource-type instance')}\`.`,
        `Run \`${formatTirCommand('alert list --resource-type instance')}\` and pass an instance alert id.`
      );
    }
  }
  if (!isRunning(context.raw)) {
    throw instanceError(
      'TIR_NOT_RUNNING',
      `Instance ${id} must be running.`,
      `Start it with \`${formatTirCommand(`instance start ${id} --wait`)}\`, then attach the alert.`
    );
  }

  const done: number[] = [];
  for (const alertId of ids) {
    try {
      await context.client.attachAlert(id, alertId);
    } catch (error: unknown) {
      throw explainAlertAttach(withDoneIds(error, done), id);
    }
    done.push(alertId);
  }
  return {
    action: 'alert-attach',
    done_ids: done,
    instance_id: id,
    alert_ids: ids
  };
}

export async function alertDetach(
  context: AttachContext,
  options: TirInstanceAlertIdsOptions
): Promise<TirInstanceAlertAttachResult> {
  const ids = requireIds(options.alertId, 'Alert ID', '--alert-id');
  const { id } = context.ref;
  const attached = await context.client.listAttachedAlerts(id);
  const attachments = new Map(
    attached.map((row) => [row.alert?.id ?? 0, row.id])
  );
  const missing = ids.filter((alertId) => !attachments.has(alertId));
  if (missing.length > 0) {
    throw instanceError(
      'TIR_NOT_FOUND',
      `Alert ${missing.join(', ')} is not attached to instance ${id}.`,
      `Check \`${formatTirCommand(`instance alert list ${id}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Detach alerts ${ids.join(', ')} from instance ${id}?`
    ))
  ) {
    return {
      action: 'alert-detach',
      cancelled: true,
      done_ids: [],
      alert_ids: ids,
      instance_id: id
    };
  }

  const done: number[] = [];
  for (const alertId of ids) {
    try {
      await context.client.detachAlert(id, attachments.get(alertId) ?? 0);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(alertId);
  }
  return {
    action: 'alert-detach',
    cancelled: false,
    done_ids: done,
    alert_ids: ids,
    instance_id: id
  };
}

// ---- helpers ----

function isRunning(raw: TirNotebookApiItem): boolean {
  return toTirStatus(raw.status) === 'ready';
}

function sshKeyIds(raw: TirNotebookApiItem): number[] {
  return (raw.ssh_keys ?? []).map((key) => key.pk);
}

// Keys that were on the instance before the change, were not asked to be
// removed, and are gone now. Ids only; key text is never kept or printed.
function droppedSshKeys(
  before: number[],
  after: Set<number>,
  removed: number[]
): number[] {
  const asked = new Set(removed);
  return before.filter((id) => !asked.has(id) && !after.has(id));
}

function sshKeysDroppedError(instanceId: number, dropped: number[]): AppError {
  const one = dropped.length === 1;
  const attach = dropped.map((id) => `--ssh-key-id ${id}`).join(' ');
  return instanceError(
    'TIR_INSTANCE_SSH_KEY_DROPPED',
    `SSH key${one ? '' : 's'} ${dropped.join(', ')} ${one ? 'was' : 'were'} on instance ${instanceId} before the change and ${one ? 'is' : 'are'} gone now.`,
    `Re-attach ${one ? 'it' : 'them'} with \`${formatTirCommand(`instance ssh-key attach ${instanceId} ${attach}`)}\`.`
  );
}

function alertResourceLabel(resourceTypeKey: string): string {
  switch (resourceTypeKey) {
    case 'vm':
      return 'VMs';
    case 'distributed_job_v2':
      return 'training clusters';
    default:
      return `${resourceTypeKey.replace(/_/g, ' ')}s`;
  }
}

function assertSshKeyStatus(raw: TirNotebookApiItem): void {
  const status = toTirStatus(raw.status);
  if (status === 'ready' || status === 'stopped') {
    return;
  }
  throw instanceError(
    'TIR_NOT_RUNNING',
    `SSH keys can change only while instance ${raw.id} is running or stopped.`,
    `Wait for it to settle, then try again.`
  );
}

function requireIds(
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

function readMounts(
  values: string[] | undefined,
  noun: 'PFS' | 'SFS',
  defaultPath: string
): TirMount[] {
  const raw = values ?? [];
  if (raw.length === 0) {
    throw usageError(
      `Pass --${noun.toLowerCase()}-id <id>[:<path>].`,
      `For example --${noun.toLowerCase()}-id 77:/mnt/data.`
    );
  }
  const mounts = raw.map((value) =>
    parseNotebookMountFlag(value, { defaultPath, noun })
  );
  // normalizePositiveIds refuses a repeated id; keep the parsed paths.
  normalizePositiveIds(
    mounts.map((mount) => String(mount.id)),
    `${noun} ID`,
    `--${noun.toLowerCase()}-id`
  );
  assertUniqueMountPaths(mounts);
  return mounts;
}

// One mount prints its path; several print id and path pairs.
function mountField(
  mounts: TirMount[]
): { mount_path: string } | { mounts: { id: number; path: string }[] } {
  const [first] = mounts;
  if (mounts.length === 1 && first !== undefined) {
    return { mount_path: first.path };
  }
  return {
    mounts: mounts.map((mount) => ({ id: mount.id, path: mount.path }))
  };
}

async function assertPathsFree(
  context: AttachContext,
  mounts: TirMount[]
): Promise<void> {
  const [sfs, pfs] = await Promise.all([
    context.client.listMountedSfs(context.ref.id),
    context.client.listMountedPfs(context.ref.id)
  ]);
  const used = new Set(
    [
      ...sfs.map((row) => row.sfs_path),
      ...pfs.map((row) => row.pfs_path)
    ].filter((path): path is string => path !== null && path !== undefined)
  );
  const clash = mounts.find((mount) => used.has(mount.path));
  if (clash !== undefined) {
    throw usageError(
      `Mount path "${clash.path}" is already used by another mount on instance ${context.ref.id}.`,
      'Give this mount a different path.'
    );
  }
}

async function assertDatasetsMountable(
  context: AttachContext,
  ids: number[]
): Promise<void> {
  const datasets = await context.runtime
    .createTirDatasetClient(context.credentials)
    .listDatasets();
  for (const id of ids) {
    const dataset = datasets.find((row) => row.id === id);
    if (dataset === undefined) {
      throw instanceError(
        'TIR_NOT_FOUND',
        `Dataset ${id} was not found in project ${context.ref.projectId} (${context.ref.location}).`,
        `Run \`${formatTirCommand('dataset list')}\`.`
      );
    }
    if (
      dataset.storage_type === 'pvc' &&
      dataset.pvc?.volume_mode?.toLowerCase() === 'block'
    ) {
      throw usageError(
        `${dataset.name} is a Block dataset: it can only be attached to a VM.`,
        'Pick an object storage or filesystem dataset for an instance.'
      );
    }
  }
}

async function assertPfsExist(
  context: AttachContext,
  mounts: TirMount[]
): Promise<void> {
  const pfs = await context.runtime
    .createTirPfsClient(context.credentials)
    .listPfs();
  const missing = mounts.find(
    (mount) => !pfs.some((row) => row.id === mount.id)
  );
  if (missing !== undefined) {
    throw instanceError(
      'TIR_NOT_FOUND',
      `PFS ${missing.id} was not found in project ${context.ref.projectId} (${context.ref.location}).`,
      `Run \`${formatTirCommand('pfs list')}\`.`
    );
  }
}

async function mountSfsMounts(
  context: AttachContext,
  mounts: TirMount[],
  force: boolean | undefined
): Promise<TirInstanceSfsAttachResult> {
  const { id } = context.ref;
  const ids = mounts.map((mount) => mount.id);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      force,
      `Attach SFS ${ids.join(', ')} to instance ${id}? This restarts the instance.`
    ))
  ) {
    return {
      action: 'sfs-attach',
      cancelled: true,
      done_ids: [],
      instance_id: id,
      sfs_ids: ids
    };
  }

  const done: number[] = [];
  for (const mount of mounts) {
    try {
      await context.client.mountSfs(id, mount.id, mount.path);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(mount.id);
  }
  return {
    action: 'sfs-attach',
    cancelled: false,
    done_ids: done,
    instance_id: id,
    sfs_ids: ids,
    ...mountField(mounts),
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

async function mountPfsMounts(
  context: AttachContext,
  mounts: TirMount[],
  force: boolean | undefined,
  readOnly: boolean
): Promise<TirInstancePfsAttachResult> {
  const { id } = context.ref;
  const ids = mounts.map((mount) => mount.id);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      force,
      `Attach PFS ${ids.join(', ')} to instance ${id}? This restarts the instance.`
    ))
  ) {
    return {
      action: 'pfs-attach',
      cancelled: true,
      done_ids: [],
      instance_id: id,
      pfs_ids: ids
    };
  }

  const done: number[] = [];
  for (const mount of mounts) {
    try {
      await context.client.mountPfs(id, mount.id, mount.path, readOnly);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(mount.id);
  }
  return {
    action: 'pfs-attach',
    cancelled: false,
    done_ids: done,
    instance_id: id,
    pfs_ids: ids,
    ...mountField(mounts),
    read_only: readOnly,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

async function landedSecurityGroups(
  context: AttachContext,
  ids: number[]
): Promise<number[]> {
  try {
    const groups = await context.client.listSecurityGroups(context.ref.id);
    const landed = new Set(groups.map((group) => group.id));
    return ids.filter((id) => landed.has(id));
  } catch {
    return [];
  }
}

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

function explainReservedIpDetach(error: unknown): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 400 &&
    /at least one ip/i.test(error.message)
  ) {
    return rebuildError(error, {
      code: 'API_REQUEST_FAILED',
      suggestion: 'Attach another reserved IP first.'
    });
  }
  return error;
}

function explainPublicIpDetach(error: unknown, id: number): unknown {
  if (error instanceof AppError && error.httpStatus === 404) {
    return rebuildError(error, {
      code: 'TIR_INSTANCE_NO_PUBLIC_IP',
      message: 'This instance has no floating public IP to give back.',
      suggestion: `Check \`${formatTirCommand(`instance get ${id}`)}\`.`
    });
  }
  if (
    error instanceof AppError &&
    error.httpStatus === 400 &&
    /at least one ip/i.test(error.message)
  ) {
    return rebuildError(error, {
      code: 'API_REQUEST_FAILED',
      suggestion: 'Attach another reserved IP first.'
    });
  }
  return error;
}

function explainAlertAttach(error: unknown, id: number): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 412 &&
    /running state/i.test(`${error.message} ${JSON.stringify(error.apiErrors)}`)
  ) {
    return rebuildError(error, {
      code: 'TIR_NOT_RUNNING',
      message: `Instance ${id} must be running.`,
      suggestion: `Start it with \`${formatTirCommand(`instance start ${id} --wait`)}\`, then attach the alert.`
    });
  }
  return error;
}
