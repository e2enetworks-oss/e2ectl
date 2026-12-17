// What attaches to a running cluster besides storage and public IPs: a TIR
// VPC, a VPC IP attached earlier, and alert rules.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds
} from '../../core/normalize.js';
import { formatTirCommand, toTirStatus, withDoneIds } from '../api.js';
import type { TirVpcIpApiItem } from '../reserved-ip/index.js';
import { getVpc, type TirVpcClient } from '../vpc/index.js';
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
  TirTrainingClusterVpcIpOptions,
  TirTrainingClusterVpcChangeResult,
  TirTrainingClusterVpcGetResult,
  TirTrainingClusterVpcOptions
} from './types.js';

export interface AttachContext {
  // Runs an API call and gives its failures their code and text.
  call<T>(run: (client: TirTrainingClusterClient) => Promise<T>): Promise<T>;
  cluster: TirTrainingClusterApiItem;
  confirm(force: boolean | undefined, question: string): Promise<boolean>;
  id: number;
  vpcs: TirVpcClient;
}

// Reads the cluster, and checks it is Running when an action is named; called
// after the input checks.
type Load = (action?: string) => Promise<AttachContext>;

// ---- TIR VPC ----

const LOGIN_RESTART =
  'The login node restarts, which disconnects open SSH sessions; workers and running jobs are not affected.';

export async function vpcGet(
  load: Load
): Promise<TirTrainingClusterVpcGetResult> {
  const context = await load();
  const vpc = await context.call((client) => client.getVpc(context.id));
  return {
    action: 'vpc-get',
    item:
      vpc === null
        ? null
        : {
            id: vpc.vpc_id,
            name: vpc.vpc_name,
            private_ip: vpc.login_ip_address,
            status: toTirStatus(vpc.status),
            subnet_cidr: vpc.subnet_cidr ?? null
          },
    training_cluster_id: context.id
  };
}

export async function vpcAttach(
  load: Load,
  options: TirTrainingClusterVpcOptions
): Promise<TirTrainingClusterVpcChangeResult> {
  const vpcId = assertVpcId(options.vpcId);
  const context = await load('Changing the VPC');
  const { cluster, id } = context;
  const vpc = await getVpc(context.vpcs, vpcId);
  const current = await context.call((client) => client.getVpc(id));
  const result = {
    action: 'vpc-attach' as const,
    cancelled: false,
    done_ids: [] as number[],
    private_ip: current?.login_ip_address ?? null,
    training_cluster_id: id,
    vpc_ids: [vpcId]
  };
  if (current?.vpc_id === vpcId) {
    return result;
  }
  const [vpcIp] = await attachedVpcIps(context);
  if (vpcIp !== undefined) {
    throw new CliError(
      `Training cluster ${id} has VPC IP ${vpcIp.id} attached; it cannot be used together with a VPC.`,
      {
        code: 'TIR_TRAINING_CLUSTER_VPC_IP_ATTACHED',
        exitCode: EXIT_CODES.general,
        suggestion: `Detach it first with ${tcCommand(`vpc-ip detach ${id} --vpc-ip-id ${vpcIp.id}`)}.`
      }
    );
  }
  const instead =
    current === null
      ? ''
      : ` It replaces VPC ${current.vpc_name} (${current.vpc_id}).`;
  const confirmed = await context.confirm(
    options.force,
    `Attach VPC ${vpc.item.name} (${vpcId}) to training cluster ${cluster.name} (${id})?${instead} ${LOGIN_RESTART}`
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  const privateIp = await context.call((client) =>
    client.attachVpc(id, {
      vpc_id: vpcId,
      ...(vpc.subnet_id === null ? {} : { subnet_id: vpc.subnet_id })
    })
  );
  return { ...result, done_ids: [vpcId], private_ip: privateIp };
}

export async function vpcDetach(
  load: Load,
  options: TirTrainingClusterVpcOptions
): Promise<TirTrainingClusterVpcChangeResult> {
  const vpcId = assertVpcId(options.vpcId);
  const context = await load('Changing the VPC');
  const { cluster, id } = context;
  const current = await context.call((client) => client.getVpc(id));
  if (current?.vpc_id !== vpcId) {
    throw new CliError(`Training cluster ${id} is not on VPC ${vpcId}.`, {
      code: 'TIR_TRAINING_CLUSTER_VPC_NOT_ATTACHED',
      exitCode: EXIT_CODES.general,
      suggestion: `Run ${tcCommand(`vpc get ${id}`)} to see its VPC.`
    });
  }
  // The console blocks this; the API does not check it.
  assertOtherAddress(context, `VPC ${current.vpc_name} (${vpcId})`);
  const result = {
    action: 'vpc-detach' as const,
    cancelled: false,
    done_ids: [] as number[],
    private_ip: current.login_ip_address,
    training_cluster_id: id,
    vpc_ids: [vpcId]
  };
  const confirmed = await context.confirm(
    options.force,
    `Detach VPC ${current.vpc_name} (${vpcId}) from training cluster ${cluster.name} (${id})? ${LOGIN_RESTART}`
  );
  if (!confirmed) {
    return { ...result, cancelled: true };
  }

  await context.call((client) => client.detachVpc(id));
  return { ...result, done_ids: [vpcId], private_ip: null };
}

function assertVpcId(value: string): number {
  return normalizePositiveId(value, 'VPC ID', '--vpc-id');
}

// Without a public IP, what is being detached is the only way to the login node.
function assertOtherAddress(context: AttachContext, what: string): void {
  const { cluster, id } = context;
  if (!cluster.ssh_public_ip && (cluster.reserve_ip ?? []).length === 0) {
    throw new CliError(
      `${what} is the only way to reach training cluster ${id}.`,
      {
        code: 'TIR_TRAINING_CLUSTER_LAST_IP',
        exitCode: EXIT_CODES.general,
        suggestion: `Attach a reserved IP first with ${tcCommand(`reserved-ip attach ${id} --reserved-ip-id <id>`)}.`
      }
    );
  }
}

// ---- VPC IPs ----
// The console offers a TIR VPC instead; a VPC IP attached earlier can only be
// seen and detached.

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

export async function vpcIpDetach(
  load: Load,
  options: TirTrainingClusterVpcIpOptions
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
  if (!cluster.tir_vpc_ip) {
    assertOtherAddress(context, `VPC IP ${ipId}`);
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
