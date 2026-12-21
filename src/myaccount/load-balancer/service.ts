import {
  resolveStoredCredentials,
  type ResolvedCredentials
} from '../../config/index.js';
import { formatMyAccountCommand } from '../api.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import {
  LOAD_BALANCER_ALB_MODES,
  LOAD_BALANCER_LIST_MAX_PAGES,
  LOAD_BALANCER_LIST_PAGE_SIZE
} from './constants.js';
import {
  assertAlgorithm,
  assertAlbBackendProtocol,
  assertCreateBillingOptionShape,
  assertFrontendProtocol,
  assertLbType,
  assertNonEmpty,
  assertPort,
  getContextSslCertificateId,
  getLoadBalancerVmId,
  getReservableLoadBalancerPublicIp,
  isLoadBalancerPublicIpReserved,
  normalizeExistingMode,
  parseBackendServerSpec,
  parseBackendServerSpecs
} from './normalizers.js';
import {
  buildAlbBackendGroup,
  buildBackendGroupDeleteMutation,
  buildBackendGroupUpdateMutation,
  buildBackendServerAddMutation,
  buildBackendServerDeleteMutation,
  buildLoadBalancerCreateRequest,
  buildLoadBalancerMutationPayload,
  buildTcpBackendGroup,
  normalizeExistingLoadBalancerType,
  resolveLoadBalancerMutationContext,
  summarizeAlbBackendGroup,
  summarizeTcpBackendGroup
} from './mappers.js';
import type {
  LoadBalancerBackendGroupCreateCommandResult,
  LoadBalancerBackendGroupCreateOptions,
  LoadBalancerBackendGroupDeleteCommandResult,
  LoadBalancerBackendGroupListCommandResult,
  LoadBalancerBackendGroupUpdateCommandResult,
  LoadBalancerBackendGroupUpdateOptions,
  LoadBalancerBackendServerAddCommandResult,
  LoadBalancerBackendServerAddOptions,
  LoadBalancerBackendServerDeleteCommandResult,
  LoadBalancerBackendServerDeleteOptions,
  LoadBalancerClient,
  LoadBalancerContextOptions,
  LoadBalancerCreateCommandResult,
  LoadBalancerCreateOptions,
  LoadBalancerDeleteCommandResult,
  LoadBalancerDeleteOptions,
  LoadBalancerDetails,
  LoadBalancerGetCommandResult,
  LoadBalancerListCommandResult,
  LoadBalancerMutationResponse,
  LoadBalancerMutationState,
  LoadBalancerNetworkCommandResult,
  LoadBalancerPlansCommandResult,
  LoadBalancerServiceDependencies,
  LoadBalancerUpdateRequestOverrides,
  ResolvedLoadBalancerMutationContext,
  LoadBalancerUpdateCommandResult,
  LoadBalancerUpdateOptions,
  LoadBalancerVpcAttachOptions,
  LoadBalancerVpcAttachment,
  LoadBalancerVpcDetachOptions,
  LoadBalancerSummary
} from './types/index.js';
import type { VpcClient } from '../vpc/index.js';
import {
  assertInternalLoadBalancerOptions,
  buildCreateBackendGroups,
  normalizeOptionalSecurityGroupId,
  pickCreateBillingSelectionOptions,
  resolveAvailableReservedIp,
  resolveCreateAlbBackendProtocol,
  resolveCreateBillingSelection,
  resolveCreateFrontendPort,
  resolveCreateSslCertificateId
} from './create.js';
import {
  assertUpdateSslOptions,
  buildUpdateChanges,
  buildUpdateSslContext,
  resolveUpdateFrontendMode
} from './update.js';
import {
  assertBackendGroupNameAvailable,
  normalizeNextBackendGroupName,
  resolveUpdateBackendGroupProtocol,
  throwAmbiguousBackendServer,
  throwBackendGroupNotFound,
  throwBackendGroupNotFoundForServerMutation,
  throwBackendServerNotFound,
  throwDuplicateBackendServer,
  throwLastBackendGroupNotDeletable,
  throwLastBackendServerNotDeletable
} from './backends.js';
import { normalizeRequiredNumericId } from '../../core/normalize.js';

export class LoadBalancerService {
  constructor(private readonly dependencies: LoadBalancerServiceDependencies) {}

  async listLoadBalancers(
    options: LoadBalancerContextOptions
  ): Promise<LoadBalancerListCommandResult> {
    const client = await this.createClient(options);
    const items = await this.fetchAllLoadBalancers(client);

    return { action: 'list', items };
  }

  async getLoadBalancer(
    lbId: string,
    options: LoadBalancerContextOptions
  ): Promise<LoadBalancerGetCommandResult> {
    normalizeRequiredNumericId(lbId, 'Load balancer ID', '<lbId>');
    const client = await this.createClient(options);
    const item = await client.getLoadBalancer(lbId);

    return { action: 'get', item };
  }

  async listPlans(
    options: LoadBalancerContextOptions
  ): Promise<LoadBalancerPlansCommandResult> {
    const client = await this.createClient(options);
    const items = await client.listLoadBalancerPlans();

    return { action: 'plan-list', items };
  }

  async createLoadBalancer(
    options: LoadBalancerCreateOptions
  ): Promise<LoadBalancerCreateCommandResult> {
    const requestedVpcId = options.networkId ?? options.vpcId;
    const mode = assertFrontendProtocol(options.frontendProtocol);
    const lbType = assertLbType(options.lbType);
    assertInternalLoadBalancerOptions(
      lbType,
      requestedVpcId,
      options.reservedIp
    );
    const networkId = requestedVpcId
      ? normalizeRequiredNumericId(requestedVpcId, 'Network ID', '--vpc-id')
      : null;
    const subnetId =
      options.subnetId === undefined
        ? null
        : normalizeRequiredNumericId(
            options.subnetId,
            'Subnet ID',
            '--subnet-id'
          );
    const port = resolveCreateFrontendPort(options.port, mode);
    const algorithm = assertAlgorithm(options.algorithm ?? 'roundrobin');
    assertCreateBillingOptionShape(options);
    const credentials = await this.resolveContext(options);
    const client = this.dependencies.createLoadBalancerClient(credentials);
    const reserveIp =
      options.reservedIp === undefined
        ? ''
        : await resolveAvailableReservedIp(
            this.dependencies.createReservedIpClient(credentials),
            options.reservedIp,
            '--reserved-ip'
          );

    const sslCertificateId = resolveCreateSslCertificateId(
      mode,
      options.sslCertificateId
    );

    const isAlb = LOAD_BALANCER_ALB_MODES.includes(mode);
    const albBackendProtocol = resolveCreateAlbBackendProtocol(
      isAlb,
      options.backendGroupProtocol
    );
    const backendGroup = assertNonEmpty(
      options.backendGroupName,
      '--backend-group-name'
    );
    const servers = parseBackendServerSpecs(options.backendGroupServer);
    const { backends, backendSummary, tcpBackend } = buildCreateBackendGroups({
      albBackendProtocol,
      algorithm,
      name: backendGroup,
      port,
      servers
    });

    const billing = await resolveCreateBillingSelection(
      client,
      options.plan,
      pickCreateBillingSelectionOptions(options)
    );
    const vpcList =
      networkId === null
        ? undefined
        : [
            await resolveVpcAttachment(
              this.dependencies.createVpcClient(credentials),
              networkId,
              subnetId
            )
          ];

    const securityGroupId = normalizeOptionalSecurityGroupId(
      options.securityGroupId
    );

    const name = assertNonEmpty(options.name, '--name');
    const result = await client.createLoadBalancer(
      buildLoadBalancerCreateRequest({
        backends,
        billing,
        lbType,
        mode,
        name,
        port,
        reserveIp,
        securityGroupId,
        sslCertificateId,
        tcpBackend,
        vpcList: vpcList ?? []
      })
    );

    return {
      action: 'create',
      backend: backendSummary,
      billing: {
        committed_plan_id: billing.committedPlanId,
        committed_plan_name: billing.committedPlanName,
        post_commit_behavior: billing.postCommitBehavior,
        type: billing.type
      },
      requested: {
        frontend_port: port,
        mode,
        name,
        plan_name: billing.basePlanName,
        type: lbType
      },
      result
    };
  }

  async deleteLoadBalancer(
    lbId: string,
    options: LoadBalancerDeleteOptions
  ): Promise<LoadBalancerDeleteCommandResult> {
    normalizeRequiredNumericId(lbId, 'Load balancer ID', '<lbId>');
    const client = await this.createClient(options);

    if (!(options.force ?? false)) {
      assertCanDelete(this.dependencies.isInteractive);
      const confirmed = await this.dependencies.confirm(
        `Delete load balancer ${lbId}? This cannot be undone.`
      );

      if (!confirmed) {
        return { action: 'delete', cancelled: true, lb_id: lbId };
      }
    }
    const result = await client.deleteLoadBalancer(
      lbId,
      options.reservePublicIp ? { reserve_ip_required: 'true' } : undefined
    );

    return {
      action: 'delete',
      cancelled: false,
      lb_id: lbId,
      message: result.message
    };
  }

  async updateLoadBalancer(
    lbId: string,
    options: LoadBalancerUpdateOptions
  ): Promise<LoadBalancerUpdateCommandResult> {
    const { client, lb, mutation } = await this.resolveMutationState(
      lbId,
      options
    );
    const currentMode = mutation.isNlb
      ? 'TCP'
      : normalizeExistingMode(lb.lb_mode, 'HTTP');
    const nextMode = resolveUpdateFrontendMode(
      currentMode,
      options.frontendProtocol
    );
    assertUpdateSslOptions(options, currentMode, nextMode, mutation.context);

    const sslCertificateId =
      options.sslCertificateId === undefined
        ? getContextSslCertificateId(mutation.context)
        : normalizeRequiredNumericId(
            options.sslCertificateId,
            'SSL certificate ID',
            '--ssl-certificate-id'
          );
    const sslContext = buildUpdateSslContext(
      mutation.context,
      sslCertificateId,
      options.redirectHttpToHttps
    );

    const result = await this.applyMutation(lbId, client, lb, mutation, {
      lb_mode: nextMode,
      ssl_certificate_id: sslCertificateId,
      ssl_context: sslContext,
      ...(options.name === undefined ? {} : { lb_name: options.name })
    });

    return {
      action: 'update',
      lb_id: lbId,
      lb_name: options.name ?? lb.appliance_name,
      message: result.message,
      changes: buildUpdateChanges(options, sslCertificateId)
    };
  }

  async listBackendGroups(
    lbId: string,
    options: LoadBalancerContextOptions
  ): Promise<LoadBalancerBackendGroupListCommandResult> {
    normalizeRequiredNumericId(lbId, 'Load balancer ID', '<lbId>');
    const client = await this.createClient(options);
    const lb = await client.getLoadBalancer(lbId);
    const context = lb.context?.[0];

    return {
      action: 'backend-group-list',
      lb_id: lbId,
      lb_mode: lb.lb_mode ?? 'unknown',
      backends: context?.backends ?? [],
      tcp_backends: context?.tcp_backend ?? []
    };
  }

  async createBackendGroup(
    lbId: string,
    options: LoadBalancerBackendGroupCreateOptions
  ): Promise<LoadBalancerBackendGroupCreateCommandResult> {
    const algorithm = assertAlgorithm(options.algorithm ?? 'roundrobin');

    const { client, lb, mutation } = await this.resolveMutationState(
      lbId,
      options
    );
    const {
      backends: currentBackends,
      isNlb,
      lbPort,
      tcpBackends: currentTcpBackends
    } = mutation;

    const albBackendProtocol = isNlb
      ? null
      : assertAlbBackendProtocol(options.backendGroupProtocol);
    if (isNlb && options.backendGroupProtocol !== undefined) {
      throw new CliError(
        '--backend-group-protocol is only valid for ALB backend groups.',
        {
          code: 'NLB_BACKEND_PROTOCOL_NOT_SUPPORTED',
          exitCode: EXIT_CODES.usage
        }
      );
    }

    // NLB guard: only one backend group allowed
    if (isNlb && currentTcpBackends.length > 0) {
      throw new CliError(
        `NLB ${lbId} already has a backend group. NLB supports only one backend group.`,
        {
          code: 'NLB_SINGLE_BACKEND_GROUP',
          exitCode: EXIT_CODES.usage,
          suggestion: `Use ${formatMyAccountCommand(`lb backend server add ${lbId} --backend-group-name <name> --backend-group-server <name:ip:port>`)} to add a server.`
        }
      );
    }

    const groupName = assertNonEmpty(
      options.backendGroupName,
      '--backend-group-name'
    );

    // ALB guard: group name must be unique
    if (!isNlb && currentBackends.some((g) => g.name === groupName)) {
      throw new CliError(
        `Backend group "${groupName}" already exists on load balancer ${lbId}.`,
        {
          code: 'BACKEND_GROUP_EXISTS',
          exitCode: EXIT_CODES.usage,
          suggestion: `Use ${formatMyAccountCommand(`lb backend server add ${lbId} --backend-group-name ${groupName} --backend-group-server <name:ip:port>`)} to add a server.`
        }
      );
    }

    const servers = parseBackendServerSpecs(options.backendGroupServer);

    if (isNlb) {
      const backendPort = assertPort(lbPort, '--backend-port');
      const newTcpGroup = buildTcpBackendGroup({
        algorithm,
        name: groupName,
        port: backendPort,
        servers
      });

      await this.applyMutation(lbId, client, lb, mutation, {
        lb_mode: 'TCP',
        tcp_backend: [...currentTcpBackends, newTcpGroup]
      });

      return {
        action: 'backend-group-add',
        group: summarizeTcpBackendGroup({
          algorithm,
          name: groupName,
          port: backendPort,
          servers
        }),
        lb_id: lbId,
        lb_name: lb.appliance_name,
        message: `Backend group "${groupName}" added.`
      };
    }

    const newAlbGroup = buildAlbBackendGroup({
      algorithm,
      backendProtocol: albBackendProtocol!,
      name: groupName,
      servers
    });

    await this.applyMutation(lbId, client, lb, mutation, {
      backends: [...currentBackends, newAlbGroup]
    });

    return {
      action: 'backend-group-add',
      group: summarizeAlbBackendGroup({
        algorithm,
        backendProtocol: albBackendProtocol!,
        name: groupName,
        servers
      }),
      lb_id: lbId,
      lb_name: lb.appliance_name,
      message: `Backend group "${groupName}" added.`
    };
  }

  async updateBackendGroup(
    lbId: string,
    groupName: string,
    options: LoadBalancerBackendGroupUpdateOptions
  ): Promise<LoadBalancerBackendGroupUpdateCommandResult> {
    const { client, lb, mutation } = await this.resolveMutationState(
      lbId,
      options
    );
    const algorithm =
      options.algorithm === undefined
        ? undefined
        : assertAlgorithm(options.algorithm);
    const backendProtocol = resolveUpdateBackendGroupProtocol(
      mutation.isNlb,
      options.backendGroupProtocol
    );

    const nextName = normalizeNextBackendGroupName(options.backendGroupName);
    assertBackendGroupNameAvailable(lbId, groupName, nextName, mutation);

    const mutationResult = buildBackendGroupUpdateMutation(
      mutation,
      groupName,
      {
        ...(algorithm === undefined ? {} : { algorithm }),
        ...(backendProtocol === undefined ? {} : { backendProtocol }),
        ...(nextName === undefined ? {} : { name: nextName })
      }
    );
    if (!mutationResult.exists) {
      throwBackendGroupNotFound(lbId, groupName);
    }
    const overrides = mutationResult.overrides!;
    await this.applyMutation(lbId, client, lb, mutation, overrides);

    return {
      action: 'backend-group-update',
      group_name: nextName ?? groupName,
      lb_id: lbId,
      lb_name: lb.appliance_name,
      message: `Backend group "${groupName}" updated.`,
      ...(nextName === undefined ? {} : { backend_group_name: nextName }),
      ...(options.algorithm === undefined
        ? {}
        : { algorithm: options.algorithm }),
      ...(options.backendGroupProtocol === undefined
        ? {}
        : { backend_protocol: options.backendGroupProtocol })
    };
  }

  async deleteBackendGroup(
    lbId: string,
    groupName: string,
    options: LoadBalancerContextOptions
  ): Promise<LoadBalancerBackendGroupDeleteCommandResult> {
    const { client, lb, mutation } = await this.resolveMutationState(
      lbId,
      options
    );

    const mutationResult = buildBackendGroupDeleteMutation(mutation, groupName);
    if (!mutationResult.exists) {
      throwBackendGroupNotFound(lbId, groupName);
    }
    if (mutationResult.lastGroup) {
      throwLastBackendGroupNotDeletable(lbId, groupName);
    }
    const overrides = mutationResult.overrides!;
    await this.applyMutation(lbId, client, lb, mutation, overrides);

    return {
      action: 'backend-group-remove',
      lb_id: lbId,
      lb_name: lb.appliance_name,
      group_name: groupName,
      message: `Backend group "${groupName}" removed.`
    };
  }

  async addBackendServer(
    lbId: string,
    options: LoadBalancerBackendServerAddOptions
  ): Promise<LoadBalancerBackendServerAddCommandResult> {
    const backendGroup = assertNonEmpty(
      options.backendGroupName,
      '--backend-group-name'
    );
    const rawServer = assertNonEmpty(
      options.backendGroupServer,
      '--backend-group-server'
    );
    const server = parseBackendServerSpec(rawServer);

    const { client, lb, mutation } = await this.resolveMutationState(
      lbId,
      options
    );

    if (mutation.isNlb) {
      const existingGroup = mutation.tcpBackends.find(
        (g) => g.backend_name === backendGroup
      );
      if (
        existingGroup?.servers.some(
          (s) => s.backend_name === server.backend_name
        )
      ) {
        throwDuplicateBackendServer(server.backend_name, backendGroup);
      }
    } else {
      const existingGroup = mutation.backends.find(
        (g) => g.name === backendGroup
      );
      if (
        existingGroup?.servers?.some(
          (s) => s.backend_name === server.backend_name
        )
      ) {
        throwDuplicateBackendServer(server.backend_name, backendGroup);
      }
    }

    const mutationResult = buildBackendServerAddMutation(
      mutation,
      backendGroup,
      server
    );
    if (!mutationResult.groupFound) {
      throwBackendGroupNotFoundForServerMutation(lbId, backendGroup);
    }
    const overrides = mutationResult.overrides!;
    await this.applyMutation(lbId, client, lb, mutation, overrides);

    return {
      action: 'backend-server-add',
      group_name: backendGroup,
      lb_id: lbId,
      lb_name: lb.appliance_name,
      message: `Server "${server.backend_name}" added to backend group "${backendGroup}".`,
      server_name: server.backend_name
    };
  }

  async deleteBackendServer(
    lbId: string,
    options: LoadBalancerBackendServerDeleteOptions
  ): Promise<LoadBalancerBackendServerDeleteCommandResult> {
    const backendGroup = assertNonEmpty(
      options.backendGroupName,
      '--backend-group-name'
    );
    const backendServerName = assertNonEmpty(
      options.backendGroupServerName,
      '--backend-group-server-name'
    );
    const { client, lb, mutation } = await this.resolveMutationState(
      lbId,
      options
    );
    const mutationResult = buildBackendServerDeleteMutation(
      mutation,
      backendGroup,
      backendServerName
    );

    if (!mutationResult.groupFound) {
      throwBackendGroupNotFoundForServerMutation(lbId, backendGroup);
    }
    if (mutationResult.lastServer) {
      throwLastBackendServerNotDeletable(backendGroup, backendServerName);
    }
    if (mutationResult.ambiguous) {
      throwAmbiguousBackendServer(backendServerName, backendGroup);
    }
    if (!mutationResult.serverFound) {
      throwBackendServerNotFound(lbId, backendGroup, backendServerName);
    }

    const overrides = mutationResult.overrides!;
    await this.applyMutation(lbId, client, lb, mutation, overrides);
    const removedServer = mutationResult.removedServer!;

    return {
      action: 'backend-server-remove',
      group_name: backendGroup,
      lb_id: lbId,
      lb_name: lb.appliance_name,
      message: `Server "${removedServer.backend_name}" removed from backend group "${backendGroup}".`,
      server_name: removedServer.backend_name
    };
  }

  async attachVpc(
    lbId: string,
    options: LoadBalancerVpcAttachOptions
  ): Promise<LoadBalancerNetworkCommandResult> {
    normalizeRequiredNumericId(lbId, 'Load balancer ID', '<lbId>');
    const vpcId = normalizeRequiredNumericId(
      options.vpcId,
      'VPC ID',
      '--vpc-id'
    );
    const subnetId =
      options.subnetId === undefined
        ? null
        : normalizeRequiredNumericId(
            options.subnetId,
            'Subnet ID',
            '--subnet-id'
          );
    const credentials = await this.resolveContext(options);
    const client = this.dependencies.createLoadBalancerClient(credentials);
    const lb = await client.getLoadBalancer(lbId);
    const mutation = resolveLoadBalancerMutationContext(lb, lbId);
    const attachment = await resolveVpcAttachment(
      this.dependencies.createVpcClient(credentials),
      vpcId,
      subnetId
    );
    const result = await this.applyMutation(lbId, client, lb, mutation, {
      lb_reserve_ip: '',
      lb_type: 'internal',
      vpc_list: [attachment]
    });

    return {
      action: 'vpc-attach',
      lb_id: lbId,
      lb_name: lb.appliance_name,
      message: result.message,
      vpc_id: String(vpcId),
      ...(subnetId !== null ? { subnet_id: String(subnetId) } : {})
    };
  }

  async detachVpc(
    lbId: string,
    options: LoadBalancerVpcDetachOptions
  ): Promise<LoadBalancerNetworkCommandResult> {
    const vpcId = normalizeRequiredNumericId(
      options.vpcId,
      'VPC ID',
      '--vpc-id'
    );
    const { client, lb, mutation } = await this.resolveMutationState(
      lbId,
      options
    );
    const currentVpcList = mutation.context.vpc_list ?? [];
    const vpcExists = currentVpcList.some(
      (item) => String(item.network_id) === String(vpcId)
    );
    if (!vpcExists) {
      throw new CliError(
        `VPC ${vpcId} is not attached to load balancer ${lbId}.`,
        {
          code: 'VPC_NOT_ATTACHED',
          exitCode: EXIT_CODES.usage,
          suggestion: `Run ${formatMyAccountCommand(`lb get ${lbId}`)} to inspect current VPC attachments.`
        }
      );
    }
    const remainingVpcList = currentVpcList.filter(
      (item) => String(item.network_id) !== String(vpcId)
    );
    const result = await this.applyMutation(lbId, client, lb, mutation, {
      lb_type: remainingVpcList.length === 0 ? 'external' : 'internal',
      vpc_list: remainingVpcList
    });

    return {
      action: 'vpc-detach',
      lb_id: lbId,
      lb_name: lb.appliance_name,
      message: result.message,
      vpc_id: String(vpcId)
    };
  }

  private async createClient(
    options: LoadBalancerContextOptions
  ): Promise<LoadBalancerClient> {
    return this.dependencies.createLoadBalancerClient(
      await this.resolveContext(options)
    );
  }

  private async resolveMutationState(
    lbId: string,
    options: LoadBalancerContextOptions
  ): Promise<LoadBalancerMutationState> {
    normalizeRequiredNumericId(lbId, 'Load balancer ID', '<lbId>');
    const client = await this.createClient(options);
    const lb = await client.getLoadBalancer(lbId);

    return {
      client,
      lb,
      mutation: resolveLoadBalancerMutationContext(lb, lbId)
    };
  }

  private async applyMutation(
    lbId: string,
    client: LoadBalancerClient,
    lb: LoadBalancerDetails,
    mutation: ResolvedLoadBalancerMutationContext,
    overrides: Partial<LoadBalancerUpdateRequestOverrides>
  ): Promise<LoadBalancerMutationResponse> {
    return client.updateLoadBalancer(
      lbId,
      buildLoadBalancerMutationPayload(lb, mutation, overrides)
    );
  }

  private async fetchAllLoadBalancers(
    client: LoadBalancerClient
  ): Promise<LoadBalancerSummary[]> {
    const items: LoadBalancerSummary[] = [];

    for (
      let pageNumber = 1;
      pageNumber <= LOAD_BALANCER_LIST_MAX_PAGES;
      pageNumber += 1
    ) {
      const response = await client.listLoadBalancersPage(
        pageNumber,
        LOAD_BALANCER_LIST_PAGE_SIZE
      );
      items.push(...response.items);

      if (response.total_page_number !== undefined) {
        if (pageNumber >= response.total_page_number) {
          break;
        }
      } else if (response.items.length < LOAD_BALANCER_LIST_PAGE_SIZE) {
        break;
      }
    }

    return items;
  }

  private async resolveContext(
    options: LoadBalancerContextOptions
  ): Promise<ResolvedCredentials> {
    return resolveStoredCredentials(this.dependencies.store, options);
  }
}
async function resolveVpcAttachment(
  client: VpcClient,
  vpcId: number,
  subnetId: number | null = null
): Promise<LoadBalancerVpcAttachment> {
  const vpc = await client.getVpc(vpcId);

  return {
    ipv4_cidr: vpc.ipv4_cidr,
    network_id: vpc.network_id,
    ...(subnetId === null ? {} : { subnet_id: subnetId }),
    vpc_name: vpc.name
  };
}

function assertCanDelete(isInteractive: boolean): void {
  if (isInteractive) {
    return;
  }

  throw new CliError(
    'Deleting a load balancer requires confirmation in an interactive terminal.',
    {
      code: 'CONFIRMATION_REQUIRED',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Re-run the command with --force to skip the prompt.'
    }
  );
}

// Checks that a load balancer's current public IP can be reserved and returns
// what the reserve request needs. Used by `reserved-ip reserve --lb-id`.
export function resolveReservableLoadBalancerIp(
  lb: LoadBalancerDetails,
  lbId: string
): { publicIp: string; vmId: number } {
  const mutation = resolveLoadBalancerMutationContext(lb, lbId);

  if (normalizeExistingLoadBalancerType(lb, mutation.context) === 'internal') {
    throw new CliError(
      'Reserved public IPs can only be attached to external load balancers.',
      {
        code: 'RESERVE_IP_REQUIRES_EXTERNAL_LB',
        exitCode: EXIT_CODES.usage
      }
    );
  }

  if (isLoadBalancerPublicIpReserved(lb, mutation.context)) {
    throw new CliError(`Load balancer ${lbId} public IP is already reserved.`, {
      code: 'LOAD_BALANCER_PUBLIC_IP_ALREADY_RESERVED',
      exitCode: EXIT_CODES.usage,
      suggestion: `Run ${formatMyAccountCommand(`lb get ${lbId}`)} to inspect the current public IP.`
    });
  }

  return {
    publicIp: getReservableLoadBalancerPublicIp(lb, lbId),
    vmId: getLoadBalancerVmId(lb, lbId)
  };
}
