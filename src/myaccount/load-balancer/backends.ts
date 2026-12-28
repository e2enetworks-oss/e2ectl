// Checks the backend group and backend server commands run.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatMyAccountCommand } from '../api.js';
import { assertAlbBackendProtocol } from './normalizers.js';
import type { ResolvedLoadBalancerMutationContext } from './types/index.js';

export function resolveUpdateBackendGroupProtocol(
  isNlb: boolean,
  backendGroupProtocol: string | undefined
): 'HTTP' | 'HTTPS' | undefined {
  if (backendGroupProtocol === undefined) {
    return undefined;
  }

  if (isNlb) {
    throw new CliError(
      '--backend-group-protocol is only valid for ALB backend groups.',
      {
        code: 'NLB_BACKEND_PROTOCOL_NOT_SUPPORTED',
        exitCode: EXIT_CODES.usage
      }
    );
  }

  return assertAlbBackendProtocol(backendGroupProtocol);
}

export function normalizeNextBackendGroupName(
  backendGroupName: string | undefined
): string | undefined {
  const nextName = backendGroupName?.trim();
  if (nextName !== undefined && nextName.length === 0) {
    throw new CliError('--backend-group-name cannot be empty.', {
      code: 'INVALID_BACKEND_GROUP_NAME',
      exitCode: EXIT_CODES.usage
    });
  }

  return nextName;
}

export function assertBackendGroupNameAvailable(
  lbId: string,
  groupName: string,
  nextName: string | undefined,
  mutation: ResolvedLoadBalancerMutationContext
): void {
  if (nextName === undefined || nextName === groupName) {
    return;
  }

  const nameTaken = mutation.isNlb
    ? mutation.tcpBackends.some((group) => group.backend_name === nextName)
    : mutation.backends.some((group) => group.name === nextName);
  if (!nameTaken) {
    return;
  }

  throw new CliError(
    `Backend group "${nextName}" already exists on load balancer ${lbId}.`,
    {
      code: 'BACKEND_GROUP_EXISTS',
      exitCode: EXIT_CODES.usage
    }
  );
}

export function throwBackendGroupNotFound(
  lbId: string,
  groupName: string
): never {
  throw new CliError(
    `Backend group "${groupName}" not found on load balancer ${lbId}.`,
    {
      code: 'BACKEND_GROUP_NOT_FOUND',
      exitCode: EXIT_CODES.usage
    }
  );
}

export function throwBackendGroupNotFoundForServerMutation(
  lbId: string,
  groupName: string
): never {
  throw new CliError(
    `Backend group "${groupName}" not found on load balancer ${lbId}.`,
    {
      code: 'BACKEND_GROUP_NOT_FOUND',
      exitCode: EXIT_CODES.usage,
      suggestion: `Use ${formatMyAccountCommand(`lb backend group add ${lbId}`)} to create a new backend group.`
    }
  );
}

export function throwLastBackendGroupNotDeletable(
  lbId: string,
  groupName: string
): never {
  throw new CliError(
    `Backend group "${groupName}" is the last backend group on load balancer ${lbId}. Keep at least one backend group attached.`,
    {
      code: 'LAST_BACKEND_GROUP_NOT_DELETABLE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Delete load balancer ${lbId} instead if you want to remove the final backend group.`
    }
  );
}

export function throwBackendServerNotFound(
  lbId: string,
  groupName: string,
  serverName: string
): never {
  throw new CliError(
    `Server "${serverName}" was not found in backend group "${groupName}" on load balancer ${lbId}.`,
    {
      code: 'BACKEND_SERVER_NOT_FOUND',
      exitCode: EXIT_CODES.usage
    }
  );
}

export function throwDuplicateBackendServer(
  serverName: string,
  groupName: string
): never {
  throw new CliError(
    `A server named "${serverName}" already exists in backend group "${groupName}".`,
    {
      code: 'BACKEND_SERVER_DUPLICATE_NAME',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Use a unique server name instead.'
    }
  );
}

export function throwLastBackendServerNotDeletable(
  groupName: string,
  serverName: string
): never {
  throw new CliError(
    `Server "${serverName}" is the last server in backend group "${groupName}". Keep at least one server attached.`,
    {
      code: 'LAST_BACKEND_SERVER_NOT_DELETABLE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Add another server to backend group "${groupName}" before removing "${serverName}".`
    }
  );
}

export function throwAmbiguousBackendServer(
  serverName: string,
  groupName: string
): never {
  throw new CliError(
    `Multiple servers named "${serverName}" were found in backend group "${groupName}".`,
    {
      code: 'BACKEND_SERVER_AMBIGUOUS',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Rename duplicate backend servers before removing one by name.'
    }
  );
}
