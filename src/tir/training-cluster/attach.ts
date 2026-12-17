// What attaches to a running cluster besides storage and public IPs: a VPC
// IP and alert rules.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  toTirStatus,
  withDoneIds
} from '../api.js';
import {
  assertUsableVpcIp,
  type TirReservedIpClient,
  type TirVpcIpApiItem
} from '../reserved-ip/index.js';
import type { TirTrainingClusterClient } from './client.js';
import { tcCommand, usageError } from './errors.js';
import type {
  TirTrainingClusterAlertChangeResult,
  TirTrainingClusterAlertItem,
  TirTrainingClusterAlertListResult,
  TirTrainingClusterAlertOptions,
  TirTrainingClusterApiAlert,
  TirTrainingClusterApiItem,
  TirTrainingClusterVpcIpChangeResult,
  TirTrainingClusterVpcIpItem,
  TirTrainingClusterVpcIpListResult,
  TirTrainingClusterVpcIpOptions
} from './types.js';

export const VPC_IP_DEFAULT_WAIT_TIMEOUT = '10m';

export interface AttachContext {
  // Runs an API call and gives its failures their code and text.
  call<T>(run: (client: TirTrainingClusterClient) => Promise<T>): Promise<T>;
  cluster: TirTrainingClusterApiItem;
  confirm(force: boolean | undefined, question: string): Promise<boolean>;
  id: number;
  pollIntervalMs: number;
  progress(line: string): void;
  reservedIps: TirReservedIpClient;
}

// Reads the cluster and checks it is Running; called after the input checks.
type Load = (action: string) => Promise<AttachContext>;

// ---- VPC IPs ----

export async function vpcIpList(
  load: Load
): Promise<TirTrainingClusterVpcIpListResult> {
  const context = await load('The VPC IP');
  const rows = await attachedVpcIps(context);
  return {
    action: 'vpc-ip-list',
    items: rows.map(toVpcIpItem),
    training_cluster_id: context.id
  };
}

export async function vpcIpAttach(
  load: Load,
  options: TirTrainingClusterVpcIpOptions
): Promise<TirTrainingClusterVpcIpChangeResult> {
  const ipId = assertVpcIpId(options.vpcIpId);
  const timeoutMs =
    options.wait === true ? parseWaitTimeout(options.waitTimeout) : undefined;
  const context = await load('Changing the VPC IP');
  const { id } = context;
  const attached = await attachedVpcIps(context);
  // Already on this cluster: a rerun only reports or waits.
  const already = attached.some((row) => row.id === ipId);
  const other = attached[0];
  if (!already && other !== undefined) {
    throw new CliError(
      `Training cluster ${id} already has VPC IP ${other.id} (${other.ip_address}); it can have one.`,
      {
        code: 'TIR_TRAINING_CLUSTER_VPC_IP_LIMIT',
        exitCode: EXIT_CODES.general,
        suggestion: `Detach it first with ${tcCommand(`vpc-ip detach ${id} --vpc-ip-id ${other.id}`)}.`
      }
    );
  }
  if (!already) {
    // The API answers 500 for an id that is not a VPC IP of the project.
    await assertUsableVpcIp(context.reservedIps, ipId);
    await context.call((client) =>
      client.runAction(id, { action: 'attach_vpc_ip', private_vpc_ip_id: ipId })
    );
  }

  const settle = () =>
    timeoutMs === undefined
      ? vpcIpStatus(context, ipId)
      : waitUntilConnected(context, ipId, timeoutMs);
  // A rerun changed nothing, so its failures name no id as done.
  const status = already ? await settle() : await afterWrite(ipId, settle);
  return {
    action: 'vpc-ip-attach',
    connection_status: status,
    done_ids: already ? [] : [ipId],
    training_cluster_id: id,
    vpc_ip_ids: [ipId],
    waited: timeoutMs !== undefined
  };
}

export async function vpcIpDetach(
  load: Load,
  options: Omit<TirTrainingClusterVpcIpOptions, 'wait' | 'waitTimeout'>
): Promise<TirTrainingClusterVpcIpChangeResult> {
  const ipId = assertVpcIpId(options.vpcIpId);
  const context = await load('Changing the VPC IP');
  const { cluster, id } = context;
  const attached = await attachedVpcIps(context);
  const ip = attached.find((row) => row.id === ipId);
  if (ip === undefined) {
    throw new CliError(
      `VPC IP ${ipId} is not attached to training cluster ${id}.`,
      {
        code: 'TIR_VPC_IP_NOT_ATTACHED',
        exitCode: EXIT_CODES.general,
        suggestion: `Run ${tcCommand(`vpc-ip list ${id}`)}.`
      }
    );
  }
  if (toTirStatus(ip.connection_status ?? '') === 'connecting') {
    throw new CliError(`VPC IP ${ipId} is still connecting.`, {
      code: 'TIR_TRAINING_CLUSTER_BUSY',
      exitCode: EXIT_CODES.general,
      suggestion: `Retry in a minute; check it with ${tcCommand(`vpc-ip list ${id}`)}.`
    });
  }
  // The console does not offer this either; the API does not check it.
  if (!cluster.ssh_public_ip && (cluster.reserve_ip ?? []).length === 0) {
    throw new CliError(
      `VPC IP ${ipId} is the only address of training cluster ${id}.`,
      {
        code: 'TIR_TRAINING_CLUSTER_LAST_IP',
        exitCode: EXIT_CODES.general,
        suggestion: `Attach a reserved IP first with ${tcCommand(`reserved-ip attach ${id} --reserved-ip-id <id>`)}.`
      }
    );
  }
  const result = {
    action: 'vpc-ip-detach' as const,
    cancelled: false,
    done_ids: [] as number[],
    training_cluster_id: id,
    vpc_ip_ids: [ipId]
  };
  const confirmed = await context.confirm(
    options.force,
    `Detach VPC IP ${ip.ip_address} (${ipId}) from training cluster ${cluster.name} (${id})? The cluster loses its connection to VPC ${ip.vpc_details?.name ?? ''}. The IP stays reserved.`
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  await context.call((client) =>
    client.runAction(id, { action: 'detach_vpc_ip', private_vpc_ip_id: ipId })
  );
  return { ...result, done_ids: [ipId] };
}

async function attachedVpcIps(
  context: AttachContext
): Promise<TirVpcIpApiItem[]> {
  return await context.call((client) => client.listVpcIps(context.id));
}

async function vpcIpStatus(
  context: AttachContext,
  ipId: number
): Promise<string> {
  const row = (await attachedVpcIps(context)).find(
    (candidate) => candidate.id === ipId
  );
  return row === undefined
    ? 'not_attached'
    : toTirStatus(row.connection_status ?? 'connecting');
}

async function waitUntilConnected(
  context: AttachContext,
  ipId: number,
  timeoutMs: number
): Promise<string> {
  const { id } = context;
  const result = await waitForStatus({
    describe: (status: string) => status.replace('_', ' '),
    isDone: (status) => status === 'connected',
    // Idle or gone after an accepted attach means it was rolled back.
    isFailed: (status) =>
      ['connection_failed', 'idle', 'not_attached'].includes(status),
    label: `VPC IP ${ipId}`,
    poll: { intervalMs: context.pollIntervalMs, timeoutMs },
    progress: (line) => {
      context.progress(line);
    },
    read: () => vpcIpStatus(context, ipId)
  });
  if (result === undefined) {
    throw new CliError(
      `VPC IP ${ipId} is still connecting to training cluster ${id}.`,
      {
        code: 'TIR_WAIT_TIMEOUT',
        exitCode: EXIT_CODES.general,
        suggestion: `Check ${tcCommand(`vpc-ip list ${id}`)}.`
      }
    );
  }
  if (result.failed) {
    throw new CliError(
      `VPC IP ${ipId} did not connect to training cluster ${id}.`,
      {
        code: 'TIR_TRAINING_CLUSTER_VPC_IP_FAILED',
        exitCode: EXIT_CODES.general,
        suggestion: `Check ${tcCommand(`vpc-ip list ${id}`)}; detach it if it is still listed, then attach it again.`
      }
    );
  }
  return result.value;
}

function toVpcIpItem(row: TirVpcIpApiItem): TirTrainingClusterVpcIpItem {
  return {
    connection_status: row.connection_status
      ? toTirStatus(row.connection_status)
      : null,
    egress_ip: row.egress_ip ?? null,
    id: row.id,
    ip_address: row.ip_address,
    vpc_name: row.vpc_details?.name ?? null
  };
}

function assertVpcIpId(value: string): number {
  return normalizePositiveId(value, 'VPC IP ID', '--vpc-ip-id');
}

// ---- alert rules ----

export async function alertList(
  load: Load
): Promise<TirTrainingClusterAlertListResult> {
  const context = await load('Listing alerts');
  const rows = await attachedAlerts(context);
  return {
    action: 'alert-list',
    items: rows.map(toAlertItem),
    training_cluster_id: context.id
  };
}

export async function alertAttach(
  load: Load,
  options: TirTrainingClusterAlertOptions
): Promise<TirTrainingClusterAlertChangeResult> {
  const ids = assertAlertIds(options.alertId);
  const context = await load('Attaching alerts');
  const { id } = context;
  const attached = (await attachedAlerts(context)).map((row) => row.alert.id);
  // One rule per call: stop at the first failure and say which are done.
  const done: number[] = [];
  for (const alertId of ids.filter((each) => !attached.includes(each))) {
    try {
      await context.call((client) => client.attachAlert(id, alertId));
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(alertId);
  }
  return {
    action: 'alert-attach',
    alert_ids: ids,
    done_ids: done,
    training_cluster_id: id
  };
}

export async function alertDetach(
  load: Load,
  options: TirTrainingClusterAlertOptions
): Promise<TirTrainingClusterAlertChangeResult> {
  const ids = assertAlertIds(options.alertId);
  const context = await load('Detaching alerts');
  const { cluster, id } = context;
  const attached = await attachedAlerts(context);
  // Detach takes the attachment's id, not the rule's.
  const detaching = ids.map((alertId) => {
    const row = attached.find((candidate) => candidate.alert.id === alertId);
    if (row === undefined) {
      throw new CliError(
        `Alert ${alertId} is not attached to training cluster ${id}.`,
        {
          code: 'TIR_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: `Run ${tcCommand(`alert list ${id}`)}.`
        }
      );
    }
    return { alertId, attachmentId: row.id, name: row.alert.name };
  });
  const result = {
    action: 'alert-detach' as const,
    alert_ids: ids,
    cancelled: false,
    done_ids: [] as number[],
    training_cluster_id: id
  };
  const names = detaching.map((row) => `${row.name} (${row.alertId})`);
  const confirmed = await context.confirm(
    options.force,
    `Detach alert${ids.length === 1 ? '' : 's'} ${names.join(', ')} from training cluster ${cluster.name} (${id})?`
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  const done: number[] = [];
  for (const { alertId, attachmentId } of detaching) {
    try {
      await context.call((client) => client.detachAlert(id, attachmentId));
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(alertId);
  }
  return { ...result, done_ids: done };
}

async function attachedAlerts(
  context: AttachContext
): Promise<TirTrainingClusterApiAlert[]> {
  return await context.call((client) => client.listAlerts(context.id));
}

// The API sends the operator in words here; tir alert shows the sign.
const OPERATORS: Record<string, string> = {
  'equal to': '==',
  'greater than': '>',
  'greater than or equal to': '>=',
  'less than': '<',
  'less than or equal to': '<=',
  'not equal to': '!='
};

function toAlertItem({
  alert
}: TirTrainingClusterApiAlert): TirTrainingClusterAlertItem {
  return {
    id: alert.id,
    metric: alert.metric_type,
    name: alert.name,
    operator: OPERATORS[alert.operator.toLowerCase()] ?? alert.operator,
    severity: alert.severity.toLowerCase(),
    threshold: alert.threshold_value,
    unit: alert.metric_type_unit
  };
}

function assertAlertIds(values: string[]): number[] {
  const ids = normalizePositiveIds(values, 'Alert ID', '--alert-id');
  if (ids.length === 0) {
    throw usageError(
      'Pass at least one --alert-id.',
      `Run \`${formatTirCommand('alert list --resource-type training-cluster')}\`.`
    );
  }
  return ids;
}
