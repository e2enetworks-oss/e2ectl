// container attach/detach: SSH keys, security groups, reserved and floating
// public IPs, VPC IPs, datasets, SFS, PFS, startup scripts and alerts. The service
// reads the container first, then calls one of these with the pre-read.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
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
import {
  addSshKeys,
  landedSecurityGroups,
  parseNotebookMountFlag,
  removeSshKeys
} from '../notebook/index.js';
import { assertUniqueMountPaths, type TirMount } from '../mount.js';
import { assertPfsLocation } from '../pfs/index.js';
import { assertUsableReservedIp } from '../reserved-ip/index.js';
import { containerError, usageError } from './checks.js';
import type {
  TirContainerAlertAttachResult,
  TirContainerAlertIdsOptions,
  TirContainerAlertItem,
  TirContainerAlertListResult,
  TirContainerDatasetAttachResult,
  TirContainerDatasetIdsOptions,
  TirContainerDatasetItem,
  TirContainerDatasetListResult,
  TirContainerPfsAttachResult,
  TirContainerPfsIdsOptions,
  TirContainerPfsItem,
  TirContainerPfsListResult,
  TirContainerPublicIpDetachOptions,
  TirContainerPublicIpDetachResult,
  TirContainerReservedIpAttachResult,
  TirContainerReservedIpIdsOptions,
  TirContainerRuntime,
  TirContainerSecurityGroupAttachResult,
  TirContainerSecurityGroupIdsOptions,
  TirContainerSecurityGroupItem,
  TirContainerSecurityGroupListResult,
  TirContainerSfsAttachResult,
  TirContainerSfsIdsOptions,
  TirContainerSfsItem,
  TirContainerSfsListResult,
  TirContainerSshKeyAttachResult,
  TirContainerSshKeyOptions,
  TirContainerStartupScriptAttachResult,
  TirContainerStartupScriptIdsOptions,
  TirContainerVpcIpAttachOptions,
  TirContainerVpcIpAttachResult,
  TirContainerVpcIpDetachOptions
} from './types.js';

const RESTART_WARNING = 'This restarts the container.';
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
  // Groups already on the container need no call; the API fails the whole add
  // when any id is already attached, so leave those out and make the attach an
  // idempotent no-op, as the VM command does.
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
      // The API does not roll back a partial add, so say what landed.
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

export async function reservedIpAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerReservedIpIdsOptions
): Promise<TirContainerReservedIpAttachResult> {
  const id = normalizePositiveId(
    options.reservedIpId ?? '',
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  const context = await load();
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
    container_id: context.ref.id,
    reserved_ip_ids: [id]
  };
}

export async function reservedIpDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerReservedIpIdsOptions
): Promise<TirContainerReservedIpAttachResult> {
  const reservedIpId = normalizePositiveId(
    options.reservedIpId ?? '',
    'Reserved IP ID',
    '--reserved-ip-id'
  );
  const context = await load();
  const { id: containerId } = context.ref;
  const attached = (context.raw.reserve_ip ?? []).some(
    (address) => address.id === reservedIpId
  );
  if (!attached) {
    throw containerError(
      'TIR_RESERVED_IP_NOT_ATTACHED',
      `Reserved IP ${reservedIpId} is not attached to container ${containerId}.`,
      `Check \`${formatTirCommand(`container get ${containerId}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Detach reserved IP ${reservedIpId} from container ${containerId}? The IP stays reserved and billed.`
    ))
  ) {
    return {
      action: 'reserved-ip-detach',
      cancelled: true,
      done_ids: [],
      container_id: containerId,
      reserved_ip_ids: [reservedIpId]
    };
  }

  try {
    await context.client.runAction(containerId, 'detach_reserve_ip', {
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
    container_id: containerId,
    reserved_ip_ids: [reservedIpId]
  };
}

// A VPC IP connects the container to one of your MyAccount VPCs. The attach
// is scheduled; --wait polls the IP until it is connected.
export async function vpcIpAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerVpcIpAttachOptions,
  intervalMs: number
): Promise<TirContainerVpcIpAttachResult> {
  const vpcIpId = normalizePositiveId(
    options.vpcIpId ?? '',
    'VPC IP ID',
    '--vpc-ip-id'
  );
  const timeoutMs =
    options.wait === true ? parseWaitTimeout(options.waitTimeout) : undefined;
  const context = await load();
  const { id: containerId } = context.ref;
  const reservedIps = context.runtime.createTirReservedIpClient(
    context.credentials
  );
  // The API fails with a 500 on an id that is not a VPC IP of the project.
  // The error lists the ones there are, to save a vpc-ip list.
  const vpcIps = await reservedIps.listVpcIps();
  if (!vpcIps.some((ip) => ip.id === vpcIpId)) {
    throw containerError(
      'TIR_NOT_FOUND',
      `VPC IP ${vpcIpId} was not found in this project and location.`,
      vpcIps.length === 0
        ? 'Reserve a VPC IP from one of your MyAccount VPCs in the TIR console (Reserved IPs, Reserve IP, Reserve from VPC), then run this again with its id.'
        : `VPC IPs here: ${vpcIps.map((ip) => `${ip.id} (${ip.ip_address}, ${ip.status})`).join(', ')}.`
    );
  }
  // Already on this container: a rerun only reports or waits.
  const attached = (context.raw.vpc_ips ?? []).some(
    (address) => address.id === vpcIpId
  );
  if (!attached) {
    await context.client.attachVpcIp(containerId, vpcIpId);
  }

  const status = await afterWrite(vpcIpId, async () => {
    if (timeoutMs === undefined) {
      const row = (await reservedIps.listVpcIps()).find(
        (ip) => ip.id === vpcIpId
      );
      return toTirStatus(row?.connection_status ?? '') || null;
    }
    return await waitForVpcIp(context, vpcIpId, intervalMs, timeoutMs);
  });
  return {
    action: 'vpc-ip-attach',
    connection_status: status,
    container_id: containerId,
    done_ids: [vpcIpId],
    vpc_ip_ids: [vpcIpId],
    waited: timeoutMs !== undefined
  };
}

async function waitForVpcIp(
  context: AttachContext,
  vpcIpId: number,
  intervalMs: number,
  timeoutMs: number
): Promise<string> {
  const { id: containerId } = context.ref;
  const reservedIps = context.runtime.createTirReservedIpClient(
    context.credentials
  );
  const result = await waitForStatus({
    describe: (status: string) => status,
    isDone: (status) => status === 'connected',
    // Idle or gone after an accepted attach means it was rolled back.
    isFailed: (status) =>
      ['connection_failed', 'idle', 'not_found'].includes(status),
    label: `VPC IP ${vpcIpId}`,
    poll: { intervalMs, timeoutMs },
    progress: (line) => {
      context.runtime.stderr.write(line);
    },
    read: async () => {
      const row = (await reservedIps.listVpcIps()).find(
        (ip) => ip.id === vpcIpId
      );
      return row === undefined
        ? 'not_found'
        : toTirStatus(row.connection_status ?? 'connecting');
    }
  });
  if (result === undefined) {
    throw new CliError(
      `VPC IP ${vpcIpId} is still connecting to container ${containerId}.`,
      {
        code: 'TIR_WAIT_TIMEOUT',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`container vpc-ip attach ${containerId} --vpc-ip-id ${vpcIpId} --wait`)}\` again to keep waiting.`
      }
    );
  }
  if (result.failed) {
    throw containerError(
      'TIR_CONTAINER_VPC_IP_FAILED',
      `VPC IP ${vpcIpId} did not connect to container ${containerId} (${result.value}).`,
      `Check \`${formatTirCommand(`container get ${containerId}`)}\`, detach the VPC IP if it is still listed, then attach it again.`
    );
  }
  return result.value;
}

export async function vpcIpDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerVpcIpDetachOptions
): Promise<TirContainerVpcIpAttachResult> {
  const vpcIpId = normalizePositiveId(
    options.vpcIpId ?? '',
    'VPC IP ID',
    '--vpc-ip-id'
  );
  const context = await load();
  const { id: containerId } = context.ref;
  const address = (context.raw.vpc_ips ?? []).find(
    (candidate) => candidate.id === vpcIpId
  );
  if (address === undefined) {
    throw containerError(
      'TIR_VPC_IP_NOT_ATTACHED',
      `VPC IP ${vpcIpId} is not attached to container ${containerId}.`,
      `Check \`${formatTirCommand(`container get ${containerId}`)}\`.`
    );
  }
  const result = {
    action: 'vpc-ip-detach' as const,
    cancelled: false,
    container_id: containerId,
    done_ids: [] as number[],
    vpc_ip_ids: [vpcIpId]
  };
  if (
    !(await context.confirm(
      options.force,
      `Detach VPC IP ${vpcIpId} (${address.ip_address}) from container ${containerId}? The container loses its connection to the VPC; the IP stays reserved.`
    ))
  ) {
    return { ...result, cancelled: true };
  }

  await context.client.detachVpcIp(containerId, vpcIpId);
  return { ...result, done_ids: [vpcIpId] };
}

export async function publicIpDetach(
  context: AttachContext,
  options: TirContainerPublicIpDetachOptions
): Promise<TirContainerPublicIpDetachResult> {
  const { id } = context.ref;
  const address = context.raw.public_ip?.trim() ?? '';
  if (address === '') {
    throw containerError(
      'TIR_CONTAINER_NO_PUBLIC_IP',
      `Container ${id} has no floating public IP to give back.`,
      `Check \`${formatTirCommand(`container get ${id}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Give back the floating public IP ${address} of container ${id}? The address is lost and cannot be attached again.`
    ))
  ) {
    return { action: 'public-ip-detach', cancelled: true, container_id: id };
  }

  try {
    await context.client.runAction(id, 'detach_floating_ip', {
      ip_type: 'floating'
    });
  } catch (error: unknown) {
    throw explainPublicIpDetach(error, id);
  }
  return { action: 'public-ip-detach', cancelled: false, container_id: id };
}

export async function datasetList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirContainerDatasetListResult> {
  const rows = await context.client.listMountedDatasets(context.ref.id);
  return {
    action: 'dataset-list',
    container_id: context.ref.id,
    items: rows.map((row): TirContainerDatasetItem => ({
      id: row.id,
      mount_path: `/datasets/${row.name}`,
      name: row.name
    }))
  };
}

export async function datasetAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerDatasetIdsOptions
): Promise<TirContainerDatasetAttachResult> {
  const ids = requireIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const context = await load();
  await assertDatasetsMountable(context, ids);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      options.force,
      `Attach datasets ${ids.join(', ')} to container ${context.ref.id}? This restarts the container.`
    ))
  ) {
    return {
      action: 'dataset-attach',
      cancelled: true,
      done_ids: [],
      container_id: context.ref.id,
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
    container_id: context.ref.id,
    dataset_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function datasetDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerDatasetIdsOptions
): Promise<TirContainerDatasetAttachResult> {
  const ids = requireIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const context = await load();
  const { id } = context.ref;
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach datasets ${ids.join(', ')} from container ${id}?${running ? ' This restarts the container.' : ''}`
    ))
  ) {
    return {
      action: 'dataset-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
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
    container_id: id,
    dataset_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function sfsList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirContainerSfsListResult> {
  const rows = await context.client.listMountedSfs(context.ref.id);
  return {
    action: 'sfs-list',
    container_id: context.ref.id,
    items: rows.map((row): TirContainerSfsItem => ({
      id: row.id,
      mount_path: row.sfs_path ?? null,
      name: row.name
    }))
  };
}

export async function sfsAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerSfsIdsOptions
): Promise<TirContainerSfsAttachResult> {
  const mounts = readMounts(options.sfsId, 'SFS', '/mnt/sfs');
  const context = await load();
  await assertPathsFree(context, mounts);
  return await mountSfsMounts(context, mounts, options.force);
}

export async function sfsDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerSfsIdsOptions
): Promise<TirContainerSfsAttachResult> {
  const ids = requireIds(options.sfsId, 'SFS ID', '--sfs-id');
  const context = await load();
  const { id } = context.ref;
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach SFS ${ids.join(', ')} from container ${id}?${running ? ' This restarts the container.' : ''}`
    ))
  ) {
    return {
      action: 'sfs-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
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
    container_id: id,
    sfs_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function pfsList(
  context: Pick<AttachContext, 'client' | 'credentials' | 'ref'>
): Promise<TirContainerPfsListResult> {
  assertPfsLocation(context.credentials.location);
  const rows = await context.client.listMountedPfs(context.ref.id);
  return {
    action: 'pfs-list',
    container_id: context.ref.id,
    items: rows.map((row): TirContainerPfsItem => ({
      id: row.id,
      mount_path: row.pfs_path ?? null,
      name: row.name,
      read_only: row.read_only === true
    }))
  };
}

export async function pfsAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerPfsIdsOptions
): Promise<TirContainerPfsAttachResult> {
  const mounts = readMounts(options.pfsId, 'PFS', '/mnt/pfs');
  const context = await load();
  assertPfsLocation(context.credentials.location);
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
  load: () => Promise<AttachContext>,
  options: TirContainerPfsIdsOptions
): Promise<TirContainerPfsAttachResult> {
  const ids = requireIds(options.pfsId, 'PFS ID', '--pfs-id');
  const context = await load();
  const { id } = context.ref;
  assertPfsLocation(context.credentials.location);
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach PFS ${ids.join(', ')} from container ${id}?${running ? ' This restarts the container.' : ''}`
    ))
  ) {
    return {
      action: 'pfs-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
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
    container_id: id,
    pfs_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function startupScriptAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerStartupScriptIdsOptions
): Promise<TirContainerStartupScriptAttachResult> {
  const ids = requireIds(
    options.startupScriptId,
    'Startup script ID',
    '--startup-script-id'
  );
  const context = await load();
  try {
    await context.client.attachStartupScripts(context.ref.id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  const landed = await afterWrite(ids, () =>
    readStartupScriptIds(context.client, context.ref.id)
  );
  const done = ids.filter((scriptId) => landed.includes(scriptId));
  if (done.length === 0) {
    throw usageError(
      `Startup scripts ${ids.join(', ')} are not in this project, so none were attached to container ${context.ref.id}.`,
      `Check the ids with \`${formatTirCommand('startup-script list')}\`.`
    );
  }
  const missing = ids.filter((scriptId) => !done.includes(scriptId));
  if (missing.length > 0) {
    throw new CliError(
      `Startup scripts ${missing.join(', ')} are not in this project, so they were not attached to container ${context.ref.id}. The others were.`,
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
    container_id: context.ref.id,
    startup_script_ids: done
  };
}

export async function startupScriptDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerStartupScriptIdsOptions
): Promise<TirContainerStartupScriptAttachResult> {
  const ids = requireIds(
    options.startupScriptId,
    'Startup script ID',
    '--startup-script-id'
  );
  const context = await load();
  const { id } = context.ref;
  // Only attached scripts can be detached, as in the console's list.
  const attached = await readStartupScriptIds(context.client, id);
  const missing = ids.filter((scriptId) => !attached.includes(scriptId));
  if (missing.length > 0) {
    throw usageError(
      `Startup scripts ${missing.join(', ')} are not attached to container ${id}.`,
      `Check the attached scripts with \`${formatTirCommand(`container get ${id}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Detach startup scripts ${ids.join(', ')} from container ${id}? They no longer run at start.`
    ))
  ) {
    return {
      action: 'startup-script-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      startup_script_ids: ids
    };
  }

  try {
    await context.client.detachStartupScripts(id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  const landed = await afterWrite(ids, () =>
    readStartupScriptIds(context.client, id)
  );
  const done = ids.filter((scriptId) => !landed.includes(scriptId));
  if (done.length === 0) {
    throw usageError(
      `Startup scripts ${ids.join(', ')} are still attached to container ${id}.`,
      `Check the attached scripts with \`${formatTirCommand(`container get ${id}`)}\`.`
    );
  }
  return {
    action: 'startup-script-detach',
    cancelled: false,
    done_ids: done,
    container_id: id,
    startup_script_ids: done
  };
}

async function readStartupScriptIds(
  client: TirNotebookClient,
  id: number
): Promise<number[]> {
  const item = await client.getNotebook(id);
  return (item.init_scripts ?? []).map((script) => script.id);
}

export async function alertList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirContainerAlertListResult> {
  const rows = await context.client.listAttachedAlerts(context.ref.id);
  return {
    action: 'alert-list',
    container_id: context.ref.id,
    items: rows.map((row): TirContainerAlertItem => ({
      alert_id: row.alert?.id ?? 0,
      attachment_id: row.id,
      name: row.alert?.name ?? row.alert_name ?? ''
    }))
  };
}

export async function alertAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerAlertIdsOptions
): Promise<TirContainerAlertAttachResult> {
  const ids = requireIds(options.alertId, 'Alert ID', '--alert-id');
  const context = await load();
  const { id } = context.ref;
  // A container takes only its own alerts; the API would accept a VM alert.
  const alerts = context.runtime.createTirAlertClient(context.credentials);
  for (const alertId of ids) {
    const alert = await alerts.getAlert(alertId);
    if (alert.resource_type_key !== 'notebook') {
      throw usageError(
        `Alert ${alertId} watches ${alertResourceLabel(alert.resource_type_key)}; pick a container alert from \`${formatTirCommand('alert list --resource-type container')}\`.`,
        `Run \`${formatTirCommand('alert list --resource-type container')}\` and pass a container alert id.`
      );
    }
  }
  if (!isRunning(context.raw)) {
    throw containerError(
      'TIR_NOT_RUNNING',
      `Container ${id} must be running.`,
      `Start it with \`${formatTirCommand(`container start ${id} --wait`)}\`, then attach the alert.`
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
    container_id: id,
    alert_ids: ids
  };
}

export async function alertDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerAlertIdsOptions
): Promise<TirContainerAlertAttachResult> {
  const ids = requireIds(options.alertId, 'Alert ID', '--alert-id');
  const context = await load();
  const { id } = context.ref;
  const attached = await context.client.listAttachedAlerts(id);
  const attachments = new Map(
    attached.map((row) => [row.alert?.id ?? 0, row.id])
  );
  const missing = ids.filter((alertId) => !attachments.has(alertId));
  if (missing.length > 0) {
    throw containerError(
      'TIR_NOT_FOUND',
      `Alert ${missing.join(', ')} is not attached to container ${id}.`,
      `Check \`${formatTirCommand(`container alert list ${id}`)}\`.`
    );
  }
  if (
    !(await context.confirm(
      options.force,
      `Detach alerts ${ids.join(', ')} from container ${id}?`
    ))
  ) {
    return {
      action: 'alert-detach',
      cancelled: true,
      done_ids: [],
      alert_ids: ids,
      container_id: id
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
    container_id: id
  };
}

// ---- helpers ----

function isRunning(raw: TirNotebookApiItem): boolean {
  return toTirStatus(raw.status) === 'ready';
}

// The customer name for each alert resource type; an unexpected type gets a
// generic label so no internal resource key reaches the user.
const ALERT_RESOURCE_LABELS: Record<string, string> = {
  notebook: 'containers',
  vm: 'VMs',
  distributed_job_v2: 'training clusters',
  inference_service: 'model endpoints',
  gateway_service: 'load balancers',
  autoscale_group: 'Auto Scaling Groups',
  dbaas: 'databases'
};

function alertResourceLabel(resourceTypeKey: string): string {
  return ALERT_RESOURCE_LABELS[resourceTypeKey] ?? 'another resource type';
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

// One shape for one mount or many: always a list.
function mountsField(mounts: TirMount[]): {
  mounts: { id: number; path: string }[];
} {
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
      `Mount path "${clash.path}" is already used by another mount on container ${context.ref.id}.`,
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
      throw containerError(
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
        'Pick an object storage or filesystem dataset for a container.'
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
    throw containerError(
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
): Promise<TirContainerSfsAttachResult> {
  const { id } = context.ref;
  const ids = mounts.map((mount) => mount.id);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      force,
      `Attach SFS ${ids.join(', ')} to container ${id}? This restarts the container.`
    ))
  ) {
    return {
      action: 'sfs-attach',
      cancelled: true,
      done_ids: [],
      container_id: id,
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
    container_id: id,
    sfs_ids: ids,
    ...mountsField(mounts),
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

async function mountPfsMounts(
  context: AttachContext,
  mounts: TirMount[],
  force: boolean | undefined,
  readOnly: boolean
): Promise<TirContainerPfsAttachResult> {
  const { id } = context.ref;
  const ids = mounts.map((mount) => mount.id);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      force,
      `Attach PFS ${ids.join(', ')} to container ${id}? This restarts the container.`
    ))
  ) {
    return {
      action: 'pfs-attach',
      cancelled: true,
      done_ids: [],
      container_id: id,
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
    container_id: id,
    pfs_ids: ids,
    ...mountsField(mounts),
    read_only: readOnly,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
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
      code: 'TIR_CONTAINER_NO_PUBLIC_IP',
      message: 'This container has no floating public IP to give back.',
      suggestion: `Check \`${formatTirCommand(`container get ${id}`)}\`.`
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

function explainAlertAttach(error: unknown, id: number): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 412 &&
    /running state/i.test(`${error.message} ${JSON.stringify(error.apiErrors)}`)
  ) {
    return rebuildError(error, {
      code: 'TIR_NOT_RUNNING',
      message: `Container ${id} must be running.`,
      suggestion: `Start it with \`${formatTirCommand(`container start ${id} --wait`)}\`, then attach the alert.`
    });
  }
  return error;
}
