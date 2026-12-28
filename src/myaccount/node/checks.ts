// Checks node commands run before they change anything.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatMyAccountCommand } from '../api.js';
import type { NodeClient } from './client.js';
import type { NodeDetails } from './types.js';

// Check the id against the node's snapshots first.
export async function assertSnapshotExists(
  client: NodeClient,
  nodeId: number,
  snapshotId: string
): Promise<void> {
  const snapshots = await client.listSnapshots(String(nodeId));
  if (snapshots.some((snapshot) => snapshot.snapshot_uuid === snapshotId)) {
    return;
  }

  throw new CliError(
    `Snapshot ${snapshotId} was not found on node ${nodeId}.`,
    {
      code: 'SNAPSHOT_NOT_FOUND',
      exitCode: EXIT_CODES.usage,
      suggestion: `Run ${formatMyAccountCommand(`node snapshot list ${nodeId}`)} and pass an ID from it.`
    }
  );
}

export function assertCanDelete(isInteractive: boolean): void {
  assertConfirmationAllowed(
    isInteractive,
    'Deleting a node requires confirmation in an interactive terminal.'
  );
}

export function assertCanUpgrade(isInteractive: boolean): void {
  assertConfirmationAllowed(
    isInteractive,
    'Upgrading a node requires confirmation in an interactive terminal.'
  );
}

export function assertCanDetachPublicIp(isInteractive: boolean): void {
  assertConfirmationAllowed(
    isInteractive,
    'Detaching a node public IP requires confirmation in an interactive terminal.'
  );
}

function assertConfirmationAllowed(
  isInteractive: boolean,
  message: string
): void {
  if (isInteractive) {
    return;
  }

  throw new CliError(message, {
    code: 'CONFIRMATION_REQUIRED',
    exitCode: EXIT_CODES.usage,
    suggestion: 'Re-run the command with --force to skip the prompt.'
  });
}

export function assertNodeId(nodeId: string): number {
  if (!/^\d+$/.test(nodeId)) {
    throw new CliError('Node ID must be numeric.', {
      code: 'INVALID_NODE_ID',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass the numeric node id as the first argument.'
    });
  }

  return Number(nodeId);
}

export function assertCanDetachSecurityGroups(
  node: NodeDetails,
  nodeId: number,
  requestedDetachCount: number
): void {
  const securityGroupCount = node.security_group_count;

  if (
    securityGroupCount === undefined ||
    !Number.isInteger(securityGroupCount) ||
    securityGroupCount <= 0 ||
    requestedDetachCount < securityGroupCount
  ) {
    return;
  }

  throw new CliError(
    `Node ${nodeId} must keep at least one attached security group.`,
    {
      code: 'LAST_SECURITY_GROUP_DETACH_BLOCKED',
      details: [
        `Attached security groups: ${securityGroupCount}`,
        `Requested detach count: ${requestedDetachCount}`
      ],
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Detach fewer security groups, or attach another security group before retrying.'
    }
  );
}

export function assertNodeVmId(node: NodeDetails, nodeId: number): number {
  const vmId = node.vm_id;

  if (vmId !== undefined && Number.isInteger(vmId) && vmId > 0) {
    return vmId;
  }

  throw new CliError(
    'The MyAccount API did not return a VM ID for this node.',
    {
      code: 'INVALID_NODE_DETAILS',
      details: [`Node ID: ${nodeId}`],
      exitCode: EXIT_CODES.general,
      suggestion:
        'Retry the command. If the problem persists, inspect the node details response.'
    }
  );
}

export function assertNodePublicIpForDetach(
  node: NodeDetails,
  nodeId: number
): string {
  const publicIp = node.public_ip_address?.trim();

  if (publicIp !== undefined && publicIp.length > 0) {
    return publicIp;
  }

  throw new CliError('This node does not have a current public IP to detach.', {
    code: 'NODE_PUBLIC_IP_UNAVAILABLE',
    details: [`Node ID: ${nodeId}`],
    exitCode: EXIT_CODES.general,
    suggestion:
      'Pick a node with an assigned public IP, then retry the public-ip detach command.'
  });
}
