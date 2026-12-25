// Checks and request parts for MyAccount load balancer create.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { isNonEmptyString } from '../../core/guards.js';
import { normalizeRequiredNumericId } from '../../core/normalize.js';
import { formatMyAccountCommand } from '../api.js';
import type { ReservedIpClient } from '../reserved-ip/index.js';
import { LOAD_BALANCER_SSL_MODES } from './constants.js';
import {
  buildAlbBackendGroup,
  buildTcpBackendGroup,
  summarizeAlbBackendGroup,
  summarizeTcpBackendGroup
} from './mappers.js';
import {
  assertAlbBackendProtocol,
  assertCreateBillingOptionShape,
  assertIp,
  assertPort,
  defaultPortForProtocol,
  isAvailableReservedIp,
  resolveCreateBillingFromPlans
} from './normalizers.js';
import type {
  LoadBalancerAlgorithm,
  LoadBalancerBackend,
  LoadBalancerClient,
  LoadBalancerCreateBillingSelectionOptions,
  LoadBalancerCreatedBackendSummary,
  LoadBalancerCreateOptions,
  LoadBalancerMode,
  LoadBalancerServer,
  LoadBalancerTcpBackend,
  LoadBalancerVpc,
  ResolvedLoadBalancerCreateBilling
} from './types/index.js';

export async function resolveCreateBillingSelection(
  client: LoadBalancerClient,
  requestedBasePlan: string,
  options: LoadBalancerCreateBillingSelectionOptions
): Promise<ResolvedLoadBalancerCreateBilling> {
  assertCreateBillingOptionShape(options);
  const plans = await client.listLoadBalancerPlans();
  return resolveCreateBillingFromPlans(plans, requestedBasePlan, options);
}

export async function resolveAvailableReservedIp(
  client: ReservedIpClient,
  ip: string,
  label: string
): Promise<string> {
  const reserveIp = assertIp(ip, label);
  const reservedIps = await client.listReservedIps();
  const match = reservedIps.find((item) => item.ip_address === reserveIp);

  if (match === undefined) {
    throw new CliError(
      `Reserved IP ${reserveIp} was not found in your reserved IP inventory.`,
      {
        code: 'RESERVE_IP_NOT_FOUND',
        exitCode: EXIT_CODES.usage,
        suggestion: `Run ${formatMyAccountCommand('reserved-ip list')} and retry with an available ip_address.`
      }
    );
  }

  if (!isAvailableReservedIp(match)) {
    throw new CliError(`Reserved IP ${reserveIp} is not available.`, {
      code: 'RESERVE_IP_NOT_AVAILABLE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Choose an unattached reserved IP whose status is Reserved or Available, then retry the command.'
    });
  }

  return match.ip_address;
}

export function assertInternalLoadBalancerOptions(
  lbType: LoadBalancerVpc,
  requestedVpcId: string | undefined,
  reservedIp: string | undefined
): void {
  if (lbType !== 'internal') {
    return;
  }

  if (requestedVpcId === undefined) {
    throw new CliError('--vpc-id is required when --lb-type is internal.', {
      code: 'INTERNAL_LB_REQUIRES_VPC',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Provide --vpc-id <vpcId> with --lb-type internal, or omit --lb-type (defaults to external).'
    });
  }

  if (reservedIp !== undefined) {
    throw new CliError(
      '--reserved-ip cannot be used with --lb-type internal.',
      {
        code: 'INTERNAL_LB_NO_RESERVE_IP',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Internal load balancers cannot have a public reserved IP.'
      }
    );
  }
}

export function resolveCreateFrontendPort(
  port: string | undefined,
  mode: LoadBalancerMode
): number {
  const resolvedPort = port ?? defaultPortForProtocol(mode);
  if (resolvedPort === undefined) {
    throw new CliError('--port is required for TCP load balancers.', {
      code: 'MISSING_PORT',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass --port <port> to specify the frontend listener port.'
    });
  }

  return assertPort(resolvedPort, '--port');
}

export function resolveCreateSslCertificateId(
  mode: LoadBalancerMode,
  sslCertificateId: string | undefined
): number | null {
  if (!LOAD_BALANCER_SSL_MODES.includes(mode)) {
    return null;
  }

  if (!sslCertificateId) {
    throw new CliError(
      `--ssl-certificate-id is required when --frontend-protocol is ${mode}.`,
      {
        code: 'MISSING_SSL_CERTIFICATE_ID',
        exitCode: EXIT_CODES.usage,
        suggestion: `Run ${formatMyAccountCommand('ssl list')} to discover certificate IDs, then pass one with --ssl-certificate-id.`
      }
    );
  }

  return normalizeRequiredNumericId(
    sslCertificateId,
    'SSL certificate ID',
    '--ssl-certificate-id'
  );
}

export function resolveCreateAlbBackendProtocol(
  isAlb: boolean,
  backendGroupProtocol: string | undefined
): 'HTTP' | 'HTTPS' | null {
  if (isAlb) {
    return assertAlbBackendProtocol(backendGroupProtocol);
  }

  if (backendGroupProtocol !== undefined) {
    throw new CliError(
      '--backend-group-protocol is only valid for ALB protocols.',
      {
        code: 'NLB_BACKEND_PROTOCOL_NOT_SUPPORTED',
        exitCode: EXIT_CODES.usage,
        suggestion:
          'Remove --backend-group-protocol when --frontend-protocol is TCP.'
      }
    );
  }

  return null;
}

// A create request carries either one ALB backend group or one TCP backend
// group. The other list is sent empty. A null ALB backend protocol means the
// load balancer is not an ALB.
export function buildCreateBackendGroups(input: {
  albBackendProtocol: 'HTTP' | 'HTTPS' | null;
  algorithm: LoadBalancerAlgorithm;
  name: string;
  port: number;
  servers: LoadBalancerServer[];
}): {
  backends: LoadBalancerBackend[];
  backendSummary: LoadBalancerCreatedBackendSummary;
  tcpBackend: LoadBalancerTcpBackend[];
} {
  const {
    albBackendProtocol: backendProtocol,
    algorithm,
    name,
    port,
    servers
  } = input;

  if (backendProtocol === null) {
    return {
      backends: [],
      backendSummary: summarizeTcpBackendGroup({
        algorithm,
        name,
        port,
        servers
      }),
      tcpBackend: [buildTcpBackendGroup({ algorithm, name, port, servers })]
    };
  }

  return {
    backends: [
      buildAlbBackendGroup({
        algorithm,
        backendProtocol,
        includeScalerDefaults: true,
        name,
        servers
      })
    ],
    backendSummary: summarizeAlbBackendGroup({
      algorithm,
      backendProtocol,
      name,
      servers
    }),
    tcpBackend: []
  };
}

export function pickCreateBillingSelectionOptions(
  options: LoadBalancerCreateOptions
): LoadBalancerCreateBillingSelectionOptions {
  return {
    ...(options.billingType === undefined
      ? {}
      : { billingType: options.billingType }),
    ...(options.committedPlanId === undefined
      ? {}
      : { committedPlanId: options.committedPlanId }),
    ...(options.postCommitBehavior === undefined
      ? {}
      : { postCommitBehavior: options.postCommitBehavior })
  };
}

export function normalizeOptionalSecurityGroupId(
  securityGroupId: string | undefined
): number | null {
  if (!isNonEmptyString(securityGroupId)) {
    return null;
  }

  return normalizeRequiredNumericId(
    securityGroupId,
    'Security group ID',
    '--security-group-id'
  );
}
