// container reserved-ip, vpc-ip and public-ip: the public and VPC
// addresses of a container.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  rebuildError,
  toTirStatus
} from '../api.js';
import {
  assertUsableReservedIp,
  assertUsableVpcIp
} from '../reserved-ip/index.js';
import type { AttachContext } from './attach.js';
import { containerError } from './checks.js';
import type {
  TirContainerPublicIpDetachOptions,
  TirContainerPublicIpDetachResult,
  TirContainerReservedIpAttachResult,
  TirContainerReservedIpIdsOptions,
  TirContainerVpcIpAttachOptions,
  TirContainerVpcIpAttachResult,
  TirContainerVpcIpDetachOptions
} from './types.js';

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
  const attachedIps = context.raw.vpc_ips ?? [];
  // Already on this container: a rerun only reports or waits.
  const already = attachedIps.some((address) => address.id === vpcIpId);
  const other = attachedIps[0];
  if (!already && other !== undefined) {
    throw containerError(
      'TIR_CONTAINER_VPC_ALREADY_ATTACHED',
      `Container ${containerId} already has VPC IP ${other.id}; it can have only one.`,
      `Detach it first with \`${formatTirCommand(`container vpc-ip detach ${containerId} --vpc-ip-id ${other.id}`)}\`.`
    );
  }
  if (!already) {
    // The id must be a VPC IP of the project.
    await assertUsableVpcIp(reservedIps, vpcIpId);
    await context.client.attachVpcIp(containerId, vpcIpId);
  }

  const settle = async (): Promise<string | null> => {
    if (timeoutMs === undefined) {
      const row = (await reservedIps.listVpcIps()).find(
        (ip) => ip.id === vpcIpId
      );
      return toTirStatus(row?.connection_status ?? '') || null;
    }
    return await waitForVpcIp(context, vpcIpId, intervalMs, timeoutMs);
  };
  // A rerun changed nothing, so its failures name no id as done.
  const status = already ? await settle() : await afterWrite(vpcIpId, settle);
  return {
    action: 'vpc-ip-attach',
    connection_status: status,
    container_id: containerId,
    done_ids: already ? [] : [vpcIpId],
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
