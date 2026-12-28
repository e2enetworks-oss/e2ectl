// What an endpoint has attached: alerts, security groups and its VPC IP.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { afterWrite, formatTirCommand, toTirStatus } from '../api.js';
import {
  assertUsableVpcIp,
  type TirVpcIpApiItem
} from '../reserved-ip/index.js';
import { assertEndpointId } from './checks.js';
import type { TirEndpointClient } from './client.js';
import {
  attachFailure,
  explainVpcAttachError,
  explainVpcDetachError
} from './errors.js';
import {
  normalizedStatus,
  numberOr,
  readVpcIps,
  toAlertAttachment
} from './mappers.js';
import { preRead } from './read.js';
import type { TirEndpointServiceDependencies } from './service.js';
import type {
  TirEndpointAlertAttachOptions,
  TirEndpointAlertDetachOptions,
  TirEndpointAlertListCommandResult,
  TirEndpointAttachCommandResult,
  TirEndpointContextOptions,
  TirEndpointSecurityGroup,
  TirEndpointSecurityGroupAttachOptions,
  TirEndpointSecurityGroupDetachOptions,
  TirEndpointSecurityGroupListCommandResult,
  TirEndpointVpcAttachCommandResult,
  TirEndpointVpcAttachOptions,
  TirEndpointVpcDetachCommandResult,
  TirEndpointVpcDetachOptions
} from './types.js';

export async function alertList(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointContextOptions
): Promise<TirEndpointAlertListCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  const rows = await read.client.listAlertAttachments(id);
  return {
    action: 'alert-list',
    endpoint_id: id,
    items: rows.map(toAlertAttachment)
  };
}

export async function alertAttach(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointAlertAttachOptions
): Promise<TirEndpointAttachCommandResult> {
  const id = assertEndpointId(endpointId);
  const ids = normalizePositiveIds(options.alertId, 'Alert ID', '--alert-id');
  const read = await preRead(dependencies, id, options);
  if (normalizedStatus(read.raw) !== 'ready') {
    throw new CliError(
      `Model endpoint ${id} is ${normalizedStatus(read.raw)}; an alert can be attached only when it is ready.`,
      {
        code: 'TIR_ENDPOINT_NOT_RUNNING',
        exitCode: EXIT_CODES.general,
        suggestion: 'Wait for `ready`, then retry.'
      }
    );
  }
  return await loopAttach('alert-attach', id, ids, (alertId) =>
    read.client.attachAlert(id, alertId)
  );
}

export async function alertDetach(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointAlertDetachOptions
): Promise<TirEndpointAttachCommandResult> {
  const id = assertEndpointId(endpointId);
  const ids = normalizePositiveIds(options.alertId, 'Alert ID', '--alert-id');
  const read = await preRead(dependencies, id, options);
  const confirmed = await confirmUnlessForced(
    dependencies,
    options.force,
    `Detach ${ids.length} alert${ids.length === 1 ? '' : 's'} from ${read.raw.name}?`
  );
  if (!confirmed) {
    return {
      action: 'alert-detach',
      alert_ids: ids,
      cancelled: true,
      done_ids: [],
      endpoint_id: id
    };
  }
  const attachments = (await read.client.listAlertAttachments(id)).map(
    toAlertAttachment
  );
  const found = ids.map((alertId) => {
    const attachment = attachments.find((row) => row.alert_id === alertId);
    if (attachment === undefined) {
      throw new CliError(
        `Alert ${alertId} is not attached to endpoint ${id}.`,
        {
          code: 'TIR_ENDPOINT_ALERT_NOT_ATTACHED',
          doneIds: [],
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand(`endpoint alert list ${id}`)}\`.`
        }
      );
    }
    return attachment;
  });
  const done: number[] = [];
  for (const attachment of found) {
    try {
      await read.client.detachAlert(id, attachment.attachment_id);
    } catch (error: unknown) {
      throw attachFailure('alert-detach', id, ids, done, error);
    }
    done.push(attachment.alert_id);
  }
  return {
    action: 'alert-detach',
    alert_ids: ids,
    cancelled: false,
    done_ids: done,
    endpoint_id: id
  };
}

export async function securityGroupList(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointContextOptions
): Promise<TirEndpointSecurityGroupListCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  return {
    action: 'security-group-list',
    endpoint_id: id,
    items: await readSecurityGroups(read.client, id)
  };
}

export async function securityGroupAttach(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointSecurityGroupAttachOptions
): Promise<TirEndpointAttachCommandResult> {
  const id = assertEndpointId(endpointId);
  const ids = normalizePositiveIds(
    options.securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
  const read = await preRead(dependencies, id, options);
  return await loopAttach('security-group-attach', id, ids, (groupId) =>
    read.client.attachSecurityGroup(id, groupId)
  );
}

export async function securityGroupDetach(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointSecurityGroupDetachOptions
): Promise<TirEndpointAttachCommandResult> {
  const id = assertEndpointId(endpointId);
  const ids = normalizePositiveIds(
    options.securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
  const read = await preRead(dependencies, id, options);
  const confirmed = await confirmUnlessForced(
    dependencies,
    options.force,
    `Detach ${ids.length} security group${ids.length === 1 ? '' : 's'} from ${read.raw.name}?`
  );
  if (!confirmed) {
    return {
      action: 'security-group-detach',
      cancelled: true,
      done_ids: [],
      endpoint_id: id,
      security_group_ids: ids
    };
  }
  const done: number[] = [];
  for (const groupId of ids) {
    try {
      await read.client.detachSecurityGroup(id, groupId);
    } catch (error: unknown) {
      throw attachFailure('security-group-detach', id, ids, done, error);
    }
    done.push(groupId);
  }
  return {
    action: 'security-group-detach',
    cancelled: false,
    done_ids: done,
    endpoint_id: id,
    security_group_ids: ids
  };
}

export async function vpcAttach(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointVpcAttachOptions
): Promise<TirEndpointVpcAttachCommandResult> {
  const id = assertEndpointId(endpointId);
  const vpcIpId = normalizePositiveId(
    options.vpcIpId,
    'VPC IP ID',
    '--vpc-ip-id'
  );
  const read = await preRead(dependencies, id, options);
  const attached = readVpcIps(read.raw);
  const existing = attached.find((row) => row.id === vpcIpId);
  if (existing !== undefined) {
    return {
      action: 'vpc-ip-attach',
      connection_status: existing.connection_status,
      done_ids: [],
      endpoint_id: id,
      vpc_ip_ids: [vpcIpId]
    };
  }
  if (attached.length > 0) {
    throw new CliError(`Model endpoint ${id} already has a VPC IP attached.`, {
      code: 'TIR_ENDPOINT_VPC_ALREADY_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Detach VPC IP ${attached[0]!.id} first with \`${formatTirCommand(`endpoint vpc-ip detach ${id} --vpc-ip-id ${attached[0]!.id}`)}\`.`
    });
  }
  // The console asks for a security group before connecting a VPC.
  if ((await read.client.listSecurityGroups(id)).length === 0) {
    throw new CliError(
      `Attach a security group before adding a VPC IP to endpoint ${id}.`,
      {
        code: 'TIR_ENDPOINT_VPC_SECURITY_GROUP',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand(`endpoint security-group attach ${id} --security-group-id <id>`)}\`, then retry.`
      }
    );
  }
  await assertUsableVpcIp(
    dependencies.createTirReservedIpClient(read.credentials),
    vpcIpId
  );
  try {
    await read.client.attachVpcIp(id, vpcIpId);
  } catch (error: unknown) {
    throw explainVpcAttachError(error, id, vpcIpId);
  }
  const status = await afterWrite(vpcIpId, async () => {
    const rows = await reservedIps(dependencies, read.credentials);
    const row = rows.find((candidate) => candidate.id === vpcIpId);
    return toTirStatus(row?.connection_status ?? '') || null;
  });
  return {
    action: 'vpc-ip-attach',
    connection_status: status,
    done_ids: [vpcIpId],
    endpoint_id: id,
    vpc_ip_ids: [vpcIpId]
  };
}

export async function vpcDetach(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointVpcDetachOptions
): Promise<TirEndpointVpcDetachCommandResult> {
  const id = assertEndpointId(endpointId);
  const vpcIpId = normalizePositiveId(
    options.vpcIpId,
    'VPC IP ID',
    '--vpc-ip-id'
  );
  const read = await preRead(dependencies, id, options);
  const address = readVpcIps(read.raw).find((row) => row.id === vpcIpId);
  if (address === undefined) {
    throw new CliError(`VPC IP ${vpcIpId} is not attached to endpoint ${id}.`, {
      code: 'TIR_ENDPOINT_VPC_IP_NOT_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`endpoint get ${id}`)}\`.`
    });
  }
  const confirmed = await confirmUnlessForced(
    dependencies,
    options.force,
    `Detach VPC IP ${vpcIpId} (${address.ip_address ?? '-'}) from ${read.raw.name}? The endpoint loses its VPC connection; the IP stays reserved.`
  );
  if (!confirmed) {
    return {
      action: 'vpc-ip-detach',
      cancelled: true,
      changed: false,
      done_ids: [],
      endpoint_id: id,
      vpc_ip_ids: [vpcIpId]
    };
  }
  try {
    await read.client.detachVpcIp(id, vpcIpId);
  } catch (error: unknown) {
    throw explainVpcDetachError(error, id, vpcIpId);
  }
  return {
    action: 'vpc-ip-detach',
    cancelled: false,
    changed: true,
    done_ids: [vpcIpId],
    endpoint_id: id,
    vpc_ip_ids: [vpcIpId]
  };
}

async function loopAttach(
  action: 'alert-attach' | 'security-group-attach',
  id: number,
  ids: number[],
  send: (id: number) => Promise<unknown>
): Promise<TirEndpointAttachCommandResult> {
  const done: number[] = [];
  for (const item of ids) {
    try {
      await send(item);
      done.push(item);
    } catch (error: unknown) {
      throw attachFailure(action, id, ids, done, error);
    }
  }
  return action === 'alert-attach'
    ? {
        action,
        alert_ids: ids,
        cancelled: false,
        done_ids: done,
        endpoint_id: id
      }
    : {
        action,
        cancelled: false,
        done_ids: done,
        endpoint_id: id,
        security_group_ids: ids
      };
}

export async function readSecurityGroups(
  client: TirEndpointClient,
  id: number
): Promise<TirEndpointSecurityGroup[]> {
  const rows = await client.listSecurityGroups(id);
  return rows.map((row) => ({
    id: numberOr(row.id) ?? 0,
    name: typeof row.name === 'string' ? row.name : null
  }));
}

async function reservedIps(
  dependencies: TirEndpointServiceDependencies,
  credentials: ResolvedTirCredentials
): Promise<TirVpcIpApiItem[]> {
  return await dependencies.createTirReservedIpClient(credentials).listVpcIps();
}
