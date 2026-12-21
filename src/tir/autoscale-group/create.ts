// The create flags, the plans a group can use, the SSH group and VPC checks a
// create runs before its write, and the reading of a create that failed.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError, EXIT_CODES } from '../../core/errors.js';
import { normalizeIdList, normalizePositiveId } from '../../core/normalize.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import { formatTirCommand, rebuildError } from '../api.js';
import { listTirPlans } from '../plan/index.js';
import { findSshGroup } from '../security-group/index.js';
import { getVpc } from '../vpc/index.js';
import type { TirAutoscaleGroupClient } from './client.js';
import { NOUN, PRODUCT } from './constants.js';
import { explainError, groupError, usageError } from './errors.js';
import {
  createSettings,
  MAX_DISK_GB,
  optional,
  parseInteger
} from './settings.js';
import type {
  TirAutoscaleGroupCreateOptions,
  TirAutoscaleGroupPlanListCommandResult,
  TirAutoscaleGroupRuntime
} from './types.js';

export interface CreateInput {
  disk: number | undefined;
  planId: number;
  securityGroupId: number | undefined;
  settings: ReturnType<typeof createSettings>;
  source: { backup_snapshot_id: number } | { vm_id: number };
  sshKeyIds: number[];
  timeoutMs: number | undefined;
  vpcId: number | undefined;
}

// Every create flag, checked before any call.
export function parseCreate(
  options: TirAutoscaleGroupCreateOptions
): CreateInput {
  if ((options.snapshotId === undefined) === (options.vmId === undefined)) {
    throw usageError(
      'Pass exactly one of --snapshot-id and --vm-id.',
      `Take a snapshot id from ${formatTirCommand('vm snapshot list')}, or a running VM from ${formatTirCommand('vm list')}.`
    );
  }
  const source =
    options.snapshotId === undefined
      ? { vm_id: normalizePositiveId(options.vmId ?? '', 'VM ID', '--vm-id') }
      : {
          backup_snapshot_id: normalizePositiveId(
            options.snapshotId,
            'Snapshot ID',
            '--snapshot-id'
          )
        };
  return {
    disk: optional(options.disk, (value) =>
      parseInteger(value, 'Disk', '--disk', 1, MAX_DISK_GB)
    ),
    planId: normalizePositiveId(options.planId, 'Plan ID', '--plan-id'),
    securityGroupId: optional(options.securityGroupId, (value) =>
      normalizePositiveId(value, 'Security group ID', '--security-group-id')
    ),
    settings: createSettings(options),
    source,
    sshKeyIds: normalizeIdList(options.sshKeyId, 'SSH key ID', '--ssh-key-id'),
    timeoutMs:
      options.wait === true ? parseWaitTimeout(options.waitTimeout) : undefined,
    vpcId: optional(options.vpcId, (value) =>
      normalizePositiveId(value, 'VPC ID', '--vpc-id')
    )
  };
}

export async function listGroupPlans(
  runtime: TirAutoscaleGroupRuntime,
  credentials: ResolvedTirCredentials
): Promise<TirAutoscaleGroupPlanListCommandResult['items']> {
  const plans = await listTirPlans(
    runtime.createTirPlanClient(credentials),
    { service: 'vm' },
    'vm image list'
  );
  // Hourly CPU plans only: a group is billed by the VM-hour and takes no GPU.
  return plans
    .filter(
      (plan) =>
        plan.gpu === null && plan.hourly !== null && !/spot/i.test(plan.series)
    )
    .map((plan) => ({ ...plan, committed: [] }));
}

export async function defaultSecurityGroup(
  runtime: TirAutoscaleGroupRuntime,
  credentials: ResolvedTirCredentials,
  warnings: string[]
): Promise<number> {
  const group = await findSshGroup(
    runtime.createTirSecurityGroupClient(credentials)
  );
  if (group === undefined) {
    throw usageError(
      'The project has no SSH security group, and SSH keys need one.',
      `Pass --security-group-id with a group from \`${formatTirCommand('security-group list')}\` that opens port 22.`
    );
  }
  warnings.push(`Using security group ${group.id} (the project's SSH group).`);
  return group.id;
}

// The VPC fields of a create or attach: an Active VPC with a free IP for
// every VM the group can grow to.
export async function vpcFields(
  runtime: TirAutoscaleGroupRuntime,
  credentials: ResolvedTirCredentials,
  vpcId: number,
  peak: number
): Promise<{ subnet_id?: number; vpc_id: number }> {
  const vpc = await getVpc(runtime.createTirVpcClient(credentials), vpcId);
  if (vpc.item.status !== 'active') {
    throw groupError(
      'TIR_AUTOSCALE_GROUP_VPC',
      `VPC ${vpcId} is ${vpc.item.status}, not active.`,
      `Wait until it is active; check with \`${formatTirCommand(`vpc get ${vpcId}`)}\`.`
    );
  }
  if (vpc.item.available_ips !== null && vpc.item.available_ips < peak) {
    throw groupError(
      'TIR_AUTOSCALE_GROUP_VPC',
      `VPC ${vpcId} has ${vpc.item.available_ips} free IPs, and the group can grow to ${peak} VMs.`,
      'Lower --max-vms, or choose a VPC with more free IPs.'
    );
  }
  return {
    vpc_id: vpcId,
    ...(vpc.subnet_id === null ? {} : { subnet_id: vpc.subnet_id })
  };
}

// A create that may have run: the name is unique in the project, so one
// list finds the row a lost or failed reply left behind.
export async function explainCreateError(
  client: TirAutoscaleGroupClient,
  error: unknown,
  name: string,
  planId: number,
  source: { backup_snapshot_id: number } | { vm_id: number }
): Promise<unknown> {
  let mapped = explainError(error, { name, planId });
  if (
    'vm_id' in source &&
    mapped instanceof AppError &&
    mapped.code === 'TIR_LOCKED'
  ) {
    mapped = rebuildError(mapped, {
      code: mapped.code,
      message: `Actions on VM ${source.vm_id} are locked by E2E Networks.`,
      suggestion: 'Contact E2E support.'
    });
  }
  if (!(mapped instanceof AppError) || mapped.code !== 'TIR_WRITE_UNCERTAIN') {
    return mapped;
  }
  const found = await client
    .listGroups({ search: name })
    .then((groups) => groups.find((group) => group.name === name))
    .catch(() => undefined);
  if (found === undefined) {
    return mapped;
  }
  const failed = found.status.toLowerCase() === 'failed';
  return rebuildError(mapped, {
    code: failed ? 'TIR_AUTOSCALE_GROUP_FAILED' : 'TIR_WRITE_UNCERTAIN',
    doneIds: [found.id],
    exitCode: EXIT_CODES.general,
    message: failed
      ? `${NOUN} ${found.id} (${name}) was created, but its launch did not start.`
      : `The create reply was lost, but ${NOUN} ${found.id} (${name}) exists.`,
    suggestion: failed
      ? `It may bill. Relaunch it with \`${formatTirCommand(`${PRODUCT} relaunch ${found.id}`)}\`, or delete it with \`${formatTirCommand(`${PRODUCT} delete ${found.id}`)}\`.`
      : `Check it with \`${formatTirCommand(`${PRODUCT} get ${found.id}`)}\` before creating it again.`
  });
}
