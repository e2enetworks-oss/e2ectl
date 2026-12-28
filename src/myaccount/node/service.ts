import {
  resolveStoredCredentials,
  type ConfigFile,
  type ResolvedCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import type { PollOptions } from '../../core/waiter.js';
import type { ReservedIpClient } from '../reserved-ip/index.js';
import type { SecurityGroupClient } from '../security-group/index.js';
import { normalizeSnapshotId, toSnapshotItem } from '../snapshot/index.js';
import type { SshKeyClient } from '../ssh-key/index.js';
import type { VolumeClient } from '../volume/index.js';
import type { VpcClient } from '../vpc/index.js';
import {
  buildNodeCatalogQuery,
  normalizeNodeCatalogBillingType,
  normalizeNodeCatalogPlanFilters,
  normalizeNodeCatalogPlanItems,
  summarizeNodeCatalogOs,
  summarizeNodeCatalogPlans
} from './catalog.js';
import {
  assertCanDelete,
  assertCanDetachPublicIp,
  assertCanDetachSecurityGroups,
  assertCanUpgrade,
  assertNodeId,
  assertNodePublicIpForDetach,
  assertNodeVmId,
  assertSnapshotExists
} from './checks.js';
import type { NodeClient } from './client.js';
import {
  buildNodeCreatePayload,
  normalizeNodeCreateBilling,
  normalizeNodeCreatePayloadInput,
  summarizeNodeCreateBilling
} from './create.js';
import { explainProtectedDelete } from './errors.js';
import { summarizeNodeAction, summarizeNodeUpgradeDetails } from './mappers.js';
import {
  normalizeDistinctNumericIds,
  normalizeOptionalString
} from './normalizers.js';
import {
  mapResolvedSshKeysToActionPayload,
  resolveSavedSshKeys,
  summarizeResolvedSshKeys,
  type ResolvedSshKey
} from './ssh-keys.js';
import type {
  NodeCatalogOsCommandResult,
  NodeCatalogPlansCommandResult,
  NodeCatalogPlansOptions,
  NodeContextOptions,
  NodeCreateCommandResult,
  NodeCreateOptions,
  NodeDeleteCommandResult,
  NodeDeleteOptions,
  NodeDetails,
  NodeGetCommandResult,
  NodeListCommandResult,
  NodePowerOffCommandResult,
  NodePowerOnCommandResult,
  NodeProtectionCommandResult,
  NodePublicIpDetachCommandResult,
  NodePublicIpDetachOptions,
  NodeRebootCommandResult,
  NodeSaveImageCommandResult,
  NodeSaveImageOptions,
  NodeSecurityGroupActionOptions,
  NodeSecurityGroupAttachCommandResult,
  NodeSecurityGroupDetachCommandResult,
  NodeSnapshotCommandResult,
  NodeSnapshotDeleteOptions,
  NodeSshKeyAttachCommandResult,
  NodeSshKeyAttachOptions,
  NodeUpgradeCommandResult,
  NodeUpgradeOptions,
  NodeVolumeActionOptions,
  NodeVolumeAttachCommandResult,
  NodeVolumeDetachCommandResult,
  NodeVpcActionOptions,
  NodeVpcAttachCommandResult,
  NodeVpcDetachCommandResult
} from './types.js';
import {
  normalizeOptionalNumericId,
  normalizeRequiredNumericId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { findCurrentImage } from './upgrade.js';
import { waitForNodeReady } from './wait.js';

interface NodeStore {
  readonly configPath: string;
  read(): Promise<ConfigFile>;
}

export interface NodeServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createNodeClient(credentials: ResolvedCredentials): NodeClient;
  createReservedIpClient(credentials: ResolvedCredentials): ReservedIpClient;
  createSecurityGroupClient(
    credentials: ResolvedCredentials
  ): SecurityGroupClient;
  createSshKeyClient(credentials: ResolvedCredentials): SshKeyClient;
  createVolumeClient(credentials: ResolvedCredentials): VolumeClient;
  createVpcClient(credentials: ResolvedCredentials): VpcClient;
  isInteractive: boolean;
  // How long create --wait keeps checking; tests shorten it.
  nodeReadyPoll?: PollOptions;
  // Progress lines while create --wait checks (stderr, so --json output on
  // stdout stays clean).
  progress?: (line: string) => void;
  store: NodeStore;
}

export class NodeService {
  constructor(private readonly dependencies: NodeServiceDependencies) {}

  async attachSshKeys(
    nodeId: string,
    options: NodeSshKeyAttachOptions
  ): Promise<NodeSshKeyAttachCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const credentials = await this.resolveContext(options);
    const nodeClient = this.dependencies.createNodeClient(credentials);
    const sshKeyClient = this.dependencies.createSshKeyClient(credentials);
    const sshKeyIds = normalizeDistinctNumericIds(
      options.sshKeyIds,
      'SSH key ID',
      '--ssh-key-id'
    );
    const resolvedKeys = resolveSavedSshKeys(
      await sshKeyClient.listSshKeys(),
      sshKeyIds
    );
    const result = await nodeClient.attachSshKeys(
      String(normalizedNodeId),
      mapResolvedSshKeysToActionPayload(resolvedKeys)
    );

    return {
      action: 'ssh-key-attach',
      node_id: normalizedNodeId,
      result: summarizeNodeAction(result),
      ssh_keys: summarizeResolvedSshKeys(resolvedKeys)
    };
  }

  async attachSecurityGroups(
    nodeId: string,
    options: NodeSecurityGroupActionOptions
  ): Promise<NodeSecurityGroupAttachCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const securityGroupIds = normalizeDistinctNumericIds(
      options.securityGroupIds,
      'Security group ID',
      '--security-group-id'
    );
    const credentials = await this.resolveContext(options);
    const nodeClient = this.dependencies.createNodeClient(credentials);
    const client = this.dependencies.createSecurityGroupClient(credentials);
    const nodeVmId = await this.resolveNodeVmId(nodeClient, normalizedNodeId);
    const result = await client.attachNodeSecurityGroups(nodeVmId, {
      security_group_ids: securityGroupIds
    });

    return {
      action: 'security-group-attach',
      node_id: normalizedNodeId,
      result: {
        message: result.message
      },
      security_group_ids: securityGroupIds
    };
  }

  async attachVpc(
    nodeId: string,
    options: NodeVpcActionOptions
  ): Promise<NodeVpcAttachCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const vpcId = normalizeRequiredNumericId(
      options.vpcId,
      'VPC ID',
      '--vpc-id'
    );
    const subnetId = normalizeOptionalNumericId(
      options.subnetId,
      'Subnet ID',
      '--subnet-id'
    );
    const privateIp = normalizeOptionalString(
      options.privateIp,
      'Private IP',
      '--private-ip'
    );
    const credentials = await this.resolveContext(options);
    const client = this.dependencies.createVpcClient(credentials);
    const result = await client.attachNodeVpc({
      action: 'attach',
      ...(privateIp === null ? {} : { input_ip: privateIp }),
      network_id: vpcId,
      node_id: normalizedNodeId,
      ...(subnetId === null ? {} : { subnet_id: subnetId })
    });

    return {
      action: 'vpc-attach',
      node_id: normalizedNodeId,
      result: {
        message: result.message,
        project_id: result.project_id ?? null
      },
      vpc: {
        id: vpcId,
        name: result.vpc_name,
        private_ip: privateIp,
        subnet_id: subnetId
      }
    };
  }

  async attachVolume(
    nodeId: string,
    options: NodeVolumeActionOptions
  ): Promise<NodeVolumeAttachCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const volumeId = normalizeRequiredNumericId(
      options.volumeId,
      'Volume ID',
      '--volume-id'
    );
    const credentials = await this.resolveContext(options);
    const nodeClient = this.dependencies.createNodeClient(credentials);
    const volumeClient = this.dependencies.createVolumeClient(credentials);
    const nodeVmId = await this.resolveNodeVmId(nodeClient, normalizedNodeId);
    const result = await volumeClient.attachVolumeToNode(volumeId, {
      vm_id: nodeVmId
    });

    return {
      action: 'volume-attach',
      node_id: normalizedNodeId,
      node_vm_id: nodeVmId,
      result: {
        message: result.message
      },
      volume: {
        id: volumeId
      }
    };
  }

  async createNode(
    options: NodeCreateOptions
  ): Promise<NodeCreateCommandResult> {
    const billing = normalizeNodeCreateBilling(options);
    const payloadInput = normalizeNodeCreatePayloadInput(
      options,
      billing.committed
    );
    const sshKeyIds = options.sshKeyIds ?? [];
    const normalizedSshKeyIds =
      sshKeyIds.length === 0
        ? []
        : normalizeDistinctNumericIds(sshKeyIds, 'SSH key ID', '--ssh-key-id');
    const credentials = await this.resolveContext(options);
    const resolvedKeys = await this.resolveCreateSshKeys(
      credentials,
      normalizedSshKeyIds
    );
    const request = buildNodeCreatePayload(payloadInput, resolvedKeys);
    const client = this.dependencies.createNodeClient(credentials);
    const result = await client.createNode(request);

    return {
      action: 'create',
      billing: summarizeNodeCreateBilling(billing),
      ...(options.wait === true
        ? { node: await waitForNodeReady(client, result, this.dependencies) }
        : {}),
      result
    };
  }

  async deleteNode(
    nodeId: string,
    options: NodeDeleteOptions
  ): Promise<NodeDeleteCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const reservePublicIp = options.reservePublicIp ?? false;

    if (!(options.force ?? false)) {
      assertCanDelete(this.dependencies.isInteractive);
      const confirmed = await this.dependencies.confirm(
        `Delete node ${normalizedNodeId}? This cannot be undone.`
      );

      if (!confirmed) {
        return {
          action: 'delete',
          cancelled: true,
          node_id: normalizedNodeId,
          reserve_public_ip_requested: reservePublicIp
        };
      }
    }

    const client = await this.createNodeClient(options);
    const result = await client
      .deleteNode(
        String(normalizedNodeId),
        reservePublicIp ? { reserve_ip_required: 'true' } : undefined
      )
      .catch((error: unknown) => {
        throw explainProtectedDelete(error, normalizedNodeId);
      });

    return {
      action: 'delete',
      cancelled: false,
      message: result.message,
      node_id: normalizedNodeId,
      reserve_public_ip_requested: reservePublicIp
    };
  }

  async detachSecurityGroups(
    nodeId: string,
    options: NodeSecurityGroupActionOptions
  ): Promise<NodeSecurityGroupDetachCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const securityGroupIds = normalizeDistinctNumericIds(
      options.securityGroupIds,
      'Security group ID',
      '--security-group-id'
    );
    const credentials = await this.resolveContext(options);
    const nodeClient = this.dependencies.createNodeClient(credentials);
    const client = this.dependencies.createSecurityGroupClient(credentials);
    const nodeDetails = await this.getNodeDetails(nodeClient, normalizedNodeId);

    assertCanDetachSecurityGroups(
      nodeDetails,
      normalizedNodeId,
      securityGroupIds.length
    );

    const nodeVmId = assertNodeVmId(nodeDetails, normalizedNodeId);
    const result = await client.detachNodeSecurityGroups(nodeVmId, {
      security_group_ids: securityGroupIds
    });

    return {
      action: 'security-group-detach',
      node_id: normalizedNodeId,
      result: {
        message: result.message
      },
      security_group_ids: securityGroupIds
    };
  }

  async detachVpc(
    nodeId: string,
    options: NodeVpcActionOptions
  ): Promise<NodeVpcDetachCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const vpcId = normalizeRequiredNumericId(
      options.vpcId,
      'VPC ID',
      '--vpc-id'
    );
    const subnetId = normalizeOptionalNumericId(
      options.subnetId,
      'Subnet ID',
      '--subnet-id'
    );
    const privateIp = normalizeOptionalString(
      options.privateIp,
      'Private IP',
      '--private-ip'
    );
    const credentials = await this.resolveContext(options);
    const client = this.dependencies.createVpcClient(credentials);
    const result = await client.detachNodeVpc({
      action: 'detach',
      ...(privateIp === null ? {} : { input_ip: privateIp }),
      network_id: vpcId,
      node_id: normalizedNodeId,
      ...(subnetId === null ? {} : { subnet_id: subnetId })
    });

    return {
      action: 'vpc-detach',
      node_id: normalizedNodeId,
      result: {
        message: result.message,
        project_id: result.project_id ?? null
      },
      vpc: {
        id: vpcId,
        name: result.vpc_name,
        private_ip: privateIp,
        subnet_id: subnetId
      }
    };
  }

  async detachVolume(
    nodeId: string,
    options: NodeVolumeActionOptions
  ): Promise<NodeVolumeDetachCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const volumeId = normalizeRequiredNumericId(
      options.volumeId,
      'Volume ID',
      '--volume-id'
    );
    const credentials = await this.resolveContext(options);
    const nodeClient = this.dependencies.createNodeClient(credentials);
    const volumeClient = this.dependencies.createVolumeClient(credentials);
    const nodeVmId = await this.resolveNodeVmId(nodeClient, normalizedNodeId);
    const result = await volumeClient.detachVolumeFromNode(volumeId, {
      vm_id: nodeVmId
    });

    return {
      action: 'volume-detach',
      node_id: normalizedNodeId,
      node_vm_id: nodeVmId,
      result: {
        message: result.message
      },
      volume: {
        id: volumeId
      }
    };
  }

  async getNode(
    nodeId: string,
    options: NodeContextOptions
  ): Promise<NodeGetCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const client = await this.createNodeClient(options);

    return {
      action: 'get',
      node: await client.getNode(String(normalizedNodeId))
    };
  }

  async listCatalogOs(
    options: NodeContextOptions
  ): Promise<NodeCatalogOsCommandResult> {
    const client = await this.createNodeClient(options);

    return {
      action: 'os-list',
      entries: summarizeNodeCatalogOs(await client.listNodeCatalogOs())
    };
  }

  async listCatalogPlans(
    options: NodeCatalogPlansOptions
  ): Promise<NodeCatalogPlansCommandResult> {
    const client = await this.createNodeClient(options);
    const billingType = normalizeNodeCatalogBillingType(options.billingType);
    const filters = normalizeNodeCatalogPlanFilters(options);
    const query = buildNodeCatalogQuery(options);
    const plans = await client.listNodeCatalogPlans(query);
    const items = normalizeNodeCatalogPlanItems(plans, billingType, filters);

    return {
      action: 'plan-list',
      items,
      query: {
        billing_type: billingType,
        ...query,
        ...filters
      },
      summary: summarizeNodeCatalogPlans(plans, items, billingType, filters)
    };
  }

  async listNodes(options: NodeContextOptions): Promise<NodeListCommandResult> {
    const client = await this.createNodeClient(options);
    const result = await client.listNodes();

    return {
      action: 'list',
      ...result
    };
  }

  async powerOffNode(
    nodeId: string,
    options: NodeContextOptions
  ): Promise<NodePowerOffCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const client = await this.createNodeClient(options);
    const result = await client.powerOffNode(String(normalizedNodeId));

    return {
      action: 'power-off',
      node_id: normalizedNodeId,
      result: summarizeNodeAction(result)
    };
  }

  async powerOnNode(
    nodeId: string,
    options: NodeContextOptions
  ): Promise<NodePowerOnCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const client = await this.createNodeClient(options);
    const result = await client.powerOnNode(String(normalizedNodeId));

    return {
      action: 'power-on',
      node_id: normalizedNodeId,
      result: summarizeNodeAction(result)
    };
  }

  async rebootNode(
    nodeId: string,
    options: NodeContextOptions
  ): Promise<NodeRebootCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const client = await this.createNodeClient(options);
    const result = await client.rebootNode(String(normalizedNodeId));

    return {
      action: 'reboot',
      node_id: normalizedNodeId,
      result: summarizeNodeAction(result)
    };
  }

  async setDeletionProtection(
    nodeId: string,
    enabled: boolean,
    options: NodeContextOptions
  ): Promise<NodeProtectionCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const client = await this.createNodeClient(options);
    const result = await client.setDeletionProtection(
      String(normalizedNodeId),
      enabled
    );

    return {
      action: enabled ? 'protect' : 'unprotect',
      node_id: normalizedNodeId,
      result: summarizeNodeAction(result)
    };
  }

  async listSnapshots(
    nodeId: string,
    options: NodeContextOptions
  ): Promise<NodeSnapshotCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const client = await this.createNodeClient(options);
    const items = await client.listSnapshots(String(normalizedNodeId));

    return {
      action: 'snapshot-list',
      items: items.map((item) => toSnapshotItem(item, 'snapshot_uuid')),
      node_id: normalizedNodeId
    };
  }

  async createSnapshot(
    nodeId: string,
    options: NodeContextOptions & { name: string }
  ): Promise<NodeSnapshotCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const name = normalizeRequiredString(options.name, 'Name', '--name');
    const client = await this.createNodeClient(options);
    const result = await client.createSnapshot(String(normalizedNodeId), name);

    return {
      action: 'snapshot-create',
      message: result.message,
      name,
      node_id: normalizedNodeId
    };
  }

  async deleteSnapshot(
    nodeId: string,
    snapshotId: string,
    options: NodeSnapshotDeleteOptions
  ): Promise<NodeSnapshotCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const normalizedSnapshotId = normalizeSnapshotId(
      snapshotId,
      'snapshot_uuid'
    );
    const client = await this.createNodeClient(options);
    await assertSnapshotExists(client, normalizedNodeId, normalizedSnapshotId);

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Delete snapshot ${normalizedSnapshotId} of node ${normalizedNodeId}? This cannot be undone.`
    );
    if (!confirmed) {
      return {
        action: 'snapshot-delete',
        cancelled: true,
        node_id: normalizedNodeId,
        snapshot_id: normalizedSnapshotId
      };
    }

    const result = await client.deleteSnapshot(
      String(normalizedNodeId),
      normalizedSnapshotId
    );

    return {
      action: 'snapshot-delete',
      cancelled: false,
      message: result.message,
      node_id: normalizedNodeId,
      snapshot_id: normalizedSnapshotId
    };
  }

  // The safe restore: the snapshot becomes a new saved image and the node
  // is left as it is. A node is then created from that image.
  async saveSnapshotAsImage(
    nodeId: string,
    snapshotId: string,
    options: NodeContextOptions & { name: string }
  ): Promise<NodeSnapshotCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const normalizedSnapshotId = normalizeSnapshotId(
      snapshotId,
      'snapshot_uuid'
    );
    const name = normalizeRequiredString(options.name, 'Name', '--name');
    const client = await this.createNodeClient(options);
    await assertSnapshotExists(client, normalizedNodeId, normalizedSnapshotId);
    const result = await client.saveSnapshotAsImage(
      String(normalizedNodeId),
      normalizedSnapshotId,
      name
    );

    return {
      action: 'image-create',
      image_name: name,
      message: result.message,
      node_id: normalizedNodeId,
      snapshot_id: normalizedSnapshotId
    };
  }

  async detachPublicIp(
    nodeId: string,
    options: NodePublicIpDetachOptions
  ): Promise<NodePublicIpDetachCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const credentials = await this.resolveContext(options);
    const nodeClient = this.dependencies.createNodeClient(credentials);
    const nodeDetails = await this.getNodeDetails(nodeClient, normalizedNodeId);
    const nodeVmId = assertNodeVmId(nodeDetails, normalizedNodeId);
    const nodePublicIp = assertNodePublicIpForDetach(
      nodeDetails,
      normalizedNodeId
    );

    if (!(options.force ?? false)) {
      assertCanDetachPublicIp(this.dependencies.isInteractive);
      const confirmed = await this.dependencies.confirm(
        `Detach public IP ${nodePublicIp} from node ${normalizedNodeId}? The node may no longer be publicly reachable.`
      );

      if (!confirmed) {
        return {
          action: 'public-ip-detach',
          cancelled: true,
          node_id: normalizedNodeId,
          public_ip: nodePublicIp
        };
      }
    }

    const reservedIpClient =
      this.dependencies.createReservedIpClient(credentials);
    const result = await reservedIpClient.detachNodePublicIp({
      public_ip: nodePublicIp,
      type: 'detach',
      vm_id: nodeVmId
    });

    return {
      action: 'public-ip-detach',
      message: result.message,
      node_id: normalizedNodeId,
      public_ip: result.ip_address
    };
  }

  async saveNodeImage(
    nodeId: string,
    options: NodeSaveImageOptions
  ): Promise<NodeSaveImageCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const imageName = normalizeRequiredString(options.name, 'Name', '--name');
    const client = await this.createNodeClient(options);
    const result = await client.saveNodeImage(
      String(normalizedNodeId),
      imageName
    );

    return {
      action: 'image-create',
      image_name: imageName,
      node_id: normalizedNodeId,
      result: summarizeNodeAction(result)
    };
  }

  async upgradeNode(
    nodeId: string,
    options: NodeUpgradeOptions
  ): Promise<NodeUpgradeCommandResult> {
    const normalizedNodeId = assertNodeId(nodeId);
    const plan = normalizeRequiredString(options.plan, 'Plan', '--plan');
    if (!(options.force ?? false)) {
      assertCanUpgrade(this.dependencies.isInteractive);
    }

    const client = await this.createNodeClient(options);
    const imageKept = options.image === undefined;
    const requested = {
      image:
        options.image === undefined
          ? await findCurrentImage(client, normalizedNodeId, plan)
          : normalizeRequiredString(options.image, 'Image', '--image'),
      plan
    };

    if (!(options.force ?? false)) {
      const confirmed = await this.dependencies.confirm(
        `Upgrade node ${normalizedNodeId} to plan ${requested.plan} with image ${requested.image}? This is disruptive.`
      );

      if (!confirmed) {
        return {
          action: 'upgrade',
          cancelled: true,
          image_kept: imageKept,
          node_id: normalizedNodeId,
          requested
        };
      }
    }

    const result = await client.upgradeNode(
      String(normalizedNodeId),
      requested
    );

    return {
      action: 'upgrade',
      details: summarizeNodeUpgradeDetails(result),
      image_kept: imageKept,
      message: result.message,
      node_id: normalizedNodeId,
      requested
    };
  }

  private async createNodeClient(
    options: NodeContextOptions
  ): Promise<NodeClient> {
    return this.dependencies.createNodeClient(
      await this.resolveContext(options)
    );
  }

  private async resolveContext(
    options: NodeContextOptions
  ): Promise<ResolvedCredentials> {
    return await resolveStoredCredentials(this.dependencies.store, options);
  }

  private async resolveCreateSshKeys(
    credentials: ResolvedCredentials,
    requestedIds: number[]
  ): Promise<ResolvedSshKey[]> {
    if (requestedIds.length === 0) {
      return [];
    }

    const sshKeyClient = this.dependencies.createSshKeyClient(credentials);
    return resolveSavedSshKeys(await sshKeyClient.listSshKeys(), requestedIds);
  }

  private async resolveNodeVmId(
    nodeClient: NodeClient,
    nodeId: number
  ): Promise<number> {
    return assertNodeVmId(
      await this.getNodeDetails(nodeClient, nodeId),
      nodeId
    );
  }

  private async getNodeDetails(
    nodeClient: NodeClient,
    nodeId: number
  ): Promise<NodeDetails> {
    return await nodeClient.getNode(String(nodeId));
  }
}
