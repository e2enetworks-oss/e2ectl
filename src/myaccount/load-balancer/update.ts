// Checks and request parts for MyAccount load balancer update.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatMyAccountCommand } from '../api.js';
import { LOAD_BALANCER_SSL_MODES } from './constants.js';
import { assertFrontendProtocol, hasSslCertificate } from './normalizers.js';
import type {
  LoadBalancerContextPayload,
  LoadBalancerMode,
  LoadBalancerUpdateCommandResult,
  LoadBalancerUpdateOptions
} from './types/index.js';

// An update may change the protocol within its family (ALB to ALB), but never
// between an NLB (TCP) and an ALB.
export function resolveUpdateFrontendMode(
  currentMode: LoadBalancerMode,
  frontendProtocol: string | undefined
): LoadBalancerMode {
  if (frontendProtocol === undefined) {
    return currentMode;
  }

  const nextMode = assertFrontendProtocol(frontendProtocol);
  if (currentMode === 'TCP' && nextMode !== 'TCP') {
    throw new CliError('Cannot change an NLB from TCP to an ALB protocol.', {
      code: 'LOAD_BALANCER_PROTOCOL_FAMILY_CHANGE',
      exitCode: EXIT_CODES.usage
    });
  }
  if (currentMode !== 'TCP' && nextMode === 'TCP') {
    throw new CliError('Cannot change an ALB to TCP.', {
      code: 'LOAD_BALANCER_PROTOCOL_FAMILY_CHANGE',
      exitCode: EXIT_CODES.usage
    });
  }

  return nextMode;
}

export function assertUpdateSslOptions(
  options: LoadBalancerUpdateOptions,
  currentMode: LoadBalancerMode,
  nextMode: LoadBalancerMode,
  context: LoadBalancerContextPayload
): void {
  if (options.sslCertificateId !== undefined && currentMode === 'TCP') {
    throw new CliError('--ssl-certificate-id is only valid for ALB.', {
      code: 'SSL_UPDATE_REQUIRES_ALB',
      exitCode: EXIT_CODES.usage
    });
  }

  if (
    LOAD_BALANCER_SSL_MODES.includes(nextMode) &&
    !hasSslCertificate(options, context)
  ) {
    throw new CliError(
      `--ssl-certificate-id is required when --frontend-protocol is ${nextMode}.`,
      {
        code: 'MISSING_SSL_CERTIFICATE_ID',
        exitCode: EXIT_CODES.usage,
        suggestion: `Run ${formatMyAccountCommand('ssl list')} to discover certificate IDs.`
      }
    );
  }

  if ((options.redirectHttpToHttps ?? false) && nextMode !== 'BOTH') {
    throw new CliError(
      '--redirect-http-to-https is only valid with --frontend-protocol BOTH.',
      {
        code: 'REDIRECT_REQUIRES_BOTH_PROTOCOL',
        exitCode: EXIT_CODES.usage
      }
    );
  }
}

export function buildUpdateSslContext(
  context: LoadBalancerContextPayload,
  sslCertificateId: number | null,
  redirectHttpToHttps: boolean | undefined
): Record<string, unknown> {
  return {
    ...(context.ssl_context ?? {}),
    ...(sslCertificateId === null
      ? {}
      : { ssl_certificate_id: sslCertificateId }),
    redirect_to_https:
      redirectHttpToHttps ?? Boolean(context.ssl_context?.['redirect_to_https'])
  };
}

export function buildUpdateChanges(
  options: LoadBalancerUpdateOptions,
  sslCertificateId: number | null
): LoadBalancerUpdateCommandResult['changes'] {
  return {
    ...(options.name === undefined ? {} : { name: options.name }),
    ...(options.frontendProtocol === undefined
      ? {}
      : { protocol: options.frontendProtocol }),
    ...(sslCertificateId === null
      ? {}
      : { ssl_certificate_id: sslCertificateId }),
    ...(options.redirectHttpToHttps === undefined
      ? {}
      : { redirect_http_to_https: options.redirectHttpToHttps })
  };
}
