// VM attach and detach commands that do not wait: SSH keys, security
// groups, reserved and floating IPs, storage, alerts and startup scripts. VPC attach is in
// the service because it waits for the restart.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveIds } from '../../core/normalize.js';
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  toTirStatus
} from '../api.js';
import type { TirDatasetApiItem } from '../dataset/index.js';
import {
  addSshKeys,
  landedSecurityGroups,
  parseNotebookMountFlag,
  removeSshKeys
} from '../notebook/index.js';
import { assertPfsLocation } from '../pfs/index.js';
import { assertUsableReservedIp } from '../reserved-ip/index.js';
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
  TirVmSideListCommandResult,
  TirVmSideAction,
  TirVmSshKeyChangeCommandResult,
  TirVmSshKeyOptions,
  TirVmStartupScriptOptions,
  TirVmTask
} from './types.js';

const RESTART_WARNING = 'This restarts the VM.';
const MAX_SECURITY_GROUPS = 5;

export async function sshKeyAttach(
  load: () => Promise<TirVmTask>,
  options: TirVmSshKeyOptions
): Promise<TirVmSshKeyChangeCommandResult> {
  const ids = normalizeIds(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
  const task = await load();
  const id = task.ref.id;
  assertSshKeyStatus(task);
  const groups = await task.client.listSecurityGroups(id);
  if (groups.length === 0) {
    throw vmError(
      'TIR_VM_NO_SECURITY_GROUP',
      `VM ${id} has no security group, so SSH keys cannot be added.`,
      `Attach one first: \`${formatTirCommand(`vm security-group attach ${id} --security-group-id <sg>`)}\`.`
    );
  }

  await addSshKeys(task, ids, {
    noun: 'VM',
    explain: (error) => explainWriteError(error, id)
  });
  return {
    action: 'ssh-key-attach',
    cancelled: false,
    done_ids: ids,
    ssh_key_ids: ids,
    vm_id: id
  };
}

export async function sshKeyDetach(
  load: () => Promise<TirVmTask>,
  options: TirVmSshKeyOptions
): Promise<TirVmSshKeyChangeCommandResult> {
  const ids = normalizeIds(options.sshKeyId, 'SSH key ID', '--ssh-key-id');
  const task = await load();
  const id = task.ref.id;
  assertSshKeyStatus(task);
  // Resolving the caller's keys and asking come first, so an unknown id is
  // reported as such without asking to detach it.
  const removal = await removeSshKeys(task, ids, {
    all: false,
    detachNote: ' They lose SSH access.',
    force: options.force,
    noun: 'VM',
    explain: (error) => explainWriteError(error, id)
  });
  if (removal.cancelled) {
    return {
      action: 'ssh-key-detach',
      cancelled: true,
      done_ids: [],
      ssh_key_ids: ids,
      vm_id: id
    };
  }

  return {
    action: 'ssh-key-detach',
    cancelled: false,
    done_ids: ids,
    ssh_key_ids: ids,
    vm_id: id
  };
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
  load: () => Promise<TirVmTask>,
  options: TirVmSecurityGroupOptions
): Promise<TirVmSecurityGroupChangeCommandResult> {
  const ids = normalizeIds(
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
  const task = await load();
  const id = task.ref.id;
  // Groups already on the VM need no call; they are left out of done_ids.
  const attached = new Set(
    (await task.client.listSecurityGroups(id)).map((group) => group.id)
  );
  const toAttach = ids.filter((groupId) => !attached.has(groupId));
  if (toAttach.length > 0) {
    try {
      await task.client.attachSecurityGroups(id, toAttach);
    } catch (error: unknown) {
      // The call is not atomic, so say what landed.
      throw withDoneIds(
        explainWriteError(error, id),
        await landedSecurityGroups(task.client, id, toAttach)
      );
    }
  }
  return {
    action: 'security-group-attach',
    done_ids: toAttach,
    security_group_ids: ids,
    vm_id: id
  };
}

export async function securityGroupDetach(
  load: () => Promise<TirVmTask>,
  options: TirVmSecurityGroupOptions
): Promise<TirVmSecurityGroupChangeCommandResult> {
  const ids = normalizeIds(
    options.securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
  const task = await load();
  const id = task.ref.id;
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
  load: () => Promise<TirVmTask>,
  options: TirVmReservedIpOptions
): Promise<TirVmReservedIpChangeCommandResult> {
  const reservedIpId = normalizeId(
    options.reservedIpId,
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  const task = await load();
  const id = task.ref.id;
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
  load: () => Promise<TirVmTask>,
  options: TirVmReservedIpOptions
): Promise<TirVmReservedIpChangeCommandResult> {
  const reservedIpId = normalizeId(
    options.reservedIpId,
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  const task = await load();
  const id = task.ref.id;
  if (
    !(task.raw.reserve_ip ?? []).some((address) => address.id === reservedIpId)
  ) {
    throw vmError(
      'TIR_RESERVED_IP_NOT_ATTACHED',
      `Reserved IP ${reservedIpId} is not attached to VM ${id}.`,
      `Check \`${formatTirCommand(`vm get ${id}`)}\`.`
    );
  }
  const confirmed = await task.confirm(
    options.force,
    `Detach reserved IP ${reservedIpId} from VM ${id}? The IP stays reserved and billed.`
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

type SideReader = Pick<TirVmTask, 'client' | 'credentials' | 'ref'>;

export async function datasetList(
  vm: SideReader
): Promise<TirVmSideListCommandResult> {
  const rows = await vm.client.listMountedDatasets(vm.ref.id);
  return {
    action: 'dataset-list',
    items: rows.map((row) => {
      const block = row.volume_mode?.toLowerCase() === 'block';
      return {
        disk_serial: block ? `tirds-${row.id}` : null,
        id: row.id,
        mount_path: block ? null : `/datasets/${row.name}`,
        name: row.name
      };
    }),
    vm_id: vm.ref.id
  };
}

export async function sfsList(
  vm: SideReader
): Promise<TirVmSideListCommandResult> {
  const rows = await vm.client.listMountedSfs(vm.ref.id);
  return {
    action: 'sfs-list',
    items: rows.map((row) => ({
      id: row.id,
      mount_path: row.sfs_path ?? null,
      name: row.name
    })),
    vm_id: vm.ref.id
  };
}

export async function pfsList(
  vm: SideReader
): Promise<TirVmSideListCommandResult> {
  assertPfsLocation(vm.credentials.location);
  const rows = await vm.client.listMountedPfs(vm.ref.id);
  return {
    action: 'pfs-list',
    items: rows.map((row) => ({
      id: row.id,
      mount_path: row.pfs_path ?? null,
      name: row.name,
      read_only: row.read_only === true
    })),
    vm_id: vm.ref.id
  };
}

export async function alertList(
  vm: SideReader
): Promise<TirVmSideListCommandResult> {
  const rows = await vm.client.listAttachedAlerts(vm.ref.id);
  return {
    action: 'alert-list',
    items: rows.map((row) => ({
      alert_id: row.alert?.id ?? 0,
      attachment_id: row.id,
      name: row.alert?.name ?? row.alert_name ?? ''
    })),
    vm_id: vm.ref.id
  };
}

interface DatasetGroups {
  block: number[];
  eos: number[];
}

export async function datasetAttach(
  load: () => Promise<TirVmTask>,
  options: TirVmDatasetOptions
): Promise<TirVmSideChangeCommandResult> {
  const ids = normalizeIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const task = await load();
  const id = task.ref.id;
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
  load: () => Promise<TirVmTask>,
  options: TirVmDatasetOptions
): Promise<TirVmSideChangeCommandResult> {
  const ids = normalizeIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const task = await load();
  const id = task.ref.id;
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
  load: () => Promise<TirVmTask>,
  options: TirVmMountOptions
): Promise<TirVmSideChangeCommandResult> {
  const mount = parseNotebookMountFlag(
    requireMount(options.sfsId, '--sfs-id'),
    {
      defaultPath: '/mnt/sfs',
      noun: 'SFS'
    }
  );
  const task = await load();
  const id = task.ref.id;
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
  load: () => Promise<TirVmTask>,
  options: TirVmMountOptions
): Promise<TirVmSideChangeCommandResult> {
  const mount = parseNotebookMountFlag(
    requireMount(options.sfsId, '--sfs-id'),
    {
      defaultPath: '/mnt/sfs',
      noun: 'SFS'
    }
  );
  const task = await load();
  const id = task.ref.id;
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
  load: () => Promise<TirVmTask>,
  options: TirVmMountOptions
): Promise<TirVmSideChangeCommandResult> {
  const mount = parseNotebookMountFlag(
    requireMount(options.pfsId, '--pfs-id'),
    {
      defaultPath: '/mnt/pfs',
      noun: 'PFS'
    }
  );
  const task = await load();
  const id = task.ref.id;
  assertPfsLocation(task.credentials.location);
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
  load: () => Promise<TirVmTask>,
  options: TirVmMountOptions
): Promise<TirVmSideChangeCommandResult> {
  const mount = parseNotebookMountFlag(
    requireMount(options.pfsId, '--pfs-id'),
    {
      defaultPath: '/mnt/pfs',
      noun: 'PFS'
    }
  );
  const task = await load();
  const id = task.ref.id;
  assertPfsLocation(task.credentials.location);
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
  load: () => Promise<TirVmTask>,
  options: TirVmAlertOptions
): Promise<TirVmSideChangeCommandResult> {
  const ids = normalizeIds(options.alertId, 'Alert ID', '--alert-id');
  const task = await load();
  const id = task.ref.id;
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
  load: () => Promise<TirVmTask>,
  options: TirVmAlertOptions
): Promise<TirVmSideChangeCommandResult> {
  const ids = normalizeIds(options.alertId, 'Alert ID', '--alert-id');
  const task = await load();
  const id = task.ref.id;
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

// The API skips an id that is not in the project and still answers 200, so a
// re-read decides which ids actually landed.
export async function startupScriptAttach(
  load: () => Promise<TirVmTask>,
  options: TirVmStartupScriptOptions
): Promise<TirVmSideChangeCommandResult> {
  const ids = normalizeIds(
    options.startupScriptId,
    'Startup script ID',
    '--startup-script-id'
  );
  const task = await load();
  const id = task.ref.id;
  try {
    await task.client.attachStartupScripts(id, ids);
  } catch (error: unknown) {
    throw withDoneIds(explainWriteError(error, id), []);
  }
  const landed = await afterWrite(ids, () =>
    readStartupScriptIds(task.client, id)
  );
  const done = ids.filter((scriptId) => landed.includes(scriptId));
  if (done.length === 0) {
    throw usageError(
      `Startup scripts ${ids.join(', ')} are not in this project, so none were attached to VM ${id}.`,
      `Check the ids with \`${formatTirCommand('startup-script list')}\`.`
    );
  }
  const missing = ids.filter((scriptId) => !done.includes(scriptId));
  if (missing.length > 0) {
    throw new CliError(
      `Startup scripts ${missing.join(', ')} are not in this project, so they were not attached to VM ${id}. The others were.`,
      {
        code: 'TIR_NOT_FOUND',
        doneIds: done,
        exitCode: EXIT_CODES.general,
        suggestion: `Check the ids with \`${formatTirCommand('startup-script list')}\`.`
      }
    );
  }
  return {
    action: 'startup-script-attach',
    done_ids: done,
    startup_script_ids: done,
    vm_id: id
  };
}

export async function startupScriptDetach(
  load: () => Promise<TirVmTask>,
  options: TirVmStartupScriptOptions
): Promise<TirVmSideChangeCommandResult> {
  const ids = normalizeIds(
    options.startupScriptId,
    'Startup script ID',
    '--startup-script-id'
  );
  const task = await load();
  const id = task.ref.id;
  const result = {
    action: 'startup-script-detach' as const,
    cancelled: false,
    done_ids: [] as number[],
    startup_script_ids: ids,
    vm_id: id
  };
  // Only attached scripts can be detached, as in the console's list.
  const attached = await readStartupScriptIds(task.client, id);
  const missing = ids.filter((scriptId) => !attached.includes(scriptId));
  if (missing.length > 0) {
    throw usageError(
      `Startup scripts ${missing.join(', ')} are not attached to VM ${id}.`,
      `Check the attached scripts with \`${formatTirCommand(`vm get ${id}`)}\`.`
    );
  }
  const confirmed = await task.confirm(
    options.force,
    `Detach startup scripts ${ids.join(', ')} from VM ${id}? They no longer run when it starts.`
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  try {
    await task.client.detachStartupScripts(id, ids);
  } catch (error: unknown) {
    throw withDoneIds(explainWriteError(error, id), []);
  }
  const landed = await afterWrite(ids, () =>
    readStartupScriptIds(task.client, id)
  );
  const done = ids.filter((scriptId) => !landed.includes(scriptId));
  if (done.length === 0) {
    throw usageError(
      `Startup scripts ${ids.join(', ')} are still attached to VM ${id}.`,
      `Check the attached scripts with \`${formatTirCommand(`vm get ${id}`)}\`.`
    );
  }
  return { ...result, done_ids: done, startup_script_ids: done };
}

async function readStartupScriptIds(
  client: TirVmTask['client'],
  id: number
): Promise<number[]> {
  const item = await client.getNotebook(id);
  return (item.init_scripts ?? []).map((script) => script.id);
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
