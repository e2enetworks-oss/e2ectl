import { confirmUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { formatTirCommand, toTirStatus } from '../api.js';
import type { TirReservedIpClient } from './client.js';
import type {
  TirReservedIpApiItem,
  TirReservedIpContextOptions,
  TirReservedIpCreateCommandResult,
  TirReservedIpCreateOptions,
  TirReservedIpDeleteCommandResult,
  TirReservedIpDeleteOptions,
  TirReservedIpItem,
  TirReservedIpListCommandResult,
  TirReservedIpReserveCommandResult,
  TirReservedIpReserveOptions
} from './types.js';

// What holds an IP, by the API's service type. The API does not say whether
// a compute is an instance or a VM.
const ATTACHMENT_TYPES: Record<string, string> = {
  distributed_jobs_v2: 'training-cluster',
  inferenceservice: 'endpoint',
  notebook: 'compute',
  tenant_cluster: 'kubernetes'
};

// There is no price endpoint, so the question names the term, not the amount.
const CHARGE_QUESTION =
  'Reserving an IP charges one month now and is billed monthly until it is released; the charge is not refunded. Continue?';

export interface TirReservedIpServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirReservedIpClient(
    credentials: ResolvedTirCredentials
  ): TirReservedIpClient;
  isInteractive: boolean;
  store: CredentialResolutionStore;
}

export class TirReservedIpService {
  constructor(
    private readonly dependencies: TirReservedIpServiceDependencies
  ) {}

  async list(
    options: TirReservedIpContextOptions
  ): Promise<TirReservedIpListCommandResult> {
    const { client, location } = await this.createClient(options);
    const reply = await client.listReservedIps();

    return {
      action: 'list',
      available: reply.available_reserved_ip,
      items: reply.reserved_ips.map(toTirReservedIpItem),
      limit: reply.reserved_ip_limit,
      location
    };
  }

  async create(
    options: TirReservedIpCreateOptions
  ): Promise<TirReservedIpCreateCommandResult> {
    const { client, location } = await this.createClient(options);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      CHARGE_QUESTION
    );
    if (!confirmed) {
      return { action: 'create', cancelled: true, items: [], waited: false };
    }

    let created: TirReservedIpApiItem;
    try {
      created = await client.createReservedIp();
    } catch (error: unknown) {
      throw explainCreateRefusal(error, location);
    }

    return {
      action: 'create',
      cancelled: false,
      items: [toTirReservedIpItem(created)],
      waited: false
    };
  }

  async delete(
    reservedIpId: string,
    options: TirReservedIpDeleteOptions
  ): Promise<TirReservedIpDeleteCommandResult> {
    const id = normalizeReservedIpId(reservedIpId);
    const { client } = await this.createClient(options);
    const ip = await findReservedIp(client, id);
    if (ip.attached_to !== null) {
      throw inUseError(ip);
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Release reserved IP ${id} (${ip.ip_address})? The address goes back to the pool and may not come back.`
    );
    if (!confirmed) {
      return deleteResult(id, true);
    }

    try {
      await client.deleteReservedIp(id);
    } catch (error: unknown) {
      throw explainDeleteRefusal(error, ip);
    }

    return deleteResult(id, false);
  }

  // Keeps the address a resource has now as a reserved IP. Training
  // clusters only for now; the cluster is not read first.
  async reserve(
    options: TirReservedIpReserveOptions
  ): Promise<TirReservedIpReserveCommandResult> {
    if (options.trainingClusterId === undefined) {
      throw new CliError('Pass --training-cluster-id <id>.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Name the resource whose public IP to keep.'
      });
    }
    const clusterId = normalizePositiveId(
      options.trainingClusterId,
      'Training cluster ID',
      '--training-cluster-id'
    );
    const { client, location } = await this.createClient(options);

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      CHARGE_QUESTION
    );
    if (!confirmed) {
      return {
        action: 'reserve',
        cancelled: true,
        item: null,
        training_cluster_id: clusterId
      };
    }

    let reserved: TirReservedIpApiItem;
    try {
      reserved = await client.reserveTrainingClusterIp(clusterId);
    } catch (error: unknown) {
      throw explainReserveRefusal(error, clusterId, location);
    }

    return {
      action: 'reserve',
      cancelled: false,
      item: toTirReservedIpItem(reserved),
      training_cluster_id: clusterId
    };
  }

  private async createClient(
    options: TirReservedIpContextOptions
  ): Promise<{ client: TirReservedIpClient; location: string }> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );

    return {
      client: this.dependencies.createTirReservedIpClient(credentials),
      location: credentials.location ?? ''
    };
  }
}

// For compute creates that take --reserved-ip-id: the IP must be free and
// in this project and location (the list is already scoped to both). The
// API would otherwise launch the compute with no public IP.
export async function assertUsableReservedIp(
  client: TirReservedIpClient,
  id: number
): Promise<TirReservedIpItem> {
  const ip = await findReservedIp(client, id);
  if (ip.status !== 'available') {
    throw ip.attached_to === null
      ? new CliError(`Reserved IP ${id} cannot be used (${ip.status}).`, {
          code: 'TIR_RESERVED_IP_IN_USE',
          exitCode: EXIT_CODES.general,
          suggestion: `Run \`${formatTirCommand('reserved-ip list')}\` and pick an available IP.`
        })
      : inUseError(ip);
  }
  return ip;
}

async function findReservedIp(
  client: TirReservedIpClient,
  id: number
): Promise<TirReservedIpItem> {
  const row = (await client.listReservedIps()).reserved_ips.find(
    (candidate) => candidate.id === id
  );
  if (row === undefined) {
    throw notFoundError(id);
  }
  return toTirReservedIpItem(row);
}

function toTirReservedIpItem(row: TirReservedIpApiItem): TirReservedIpItem {
  return {
    attached_to:
      row.service_id === null || row.service_type === ''
        ? null
        : {
            id: row.service_id,
            name: row.service_name,
            type: ATTACHMENT_TYPES[row.service_type] ?? row.service_type
          },
    created_at: row.created_at,
    id: row.id,
    ip_address: row.ip_address,
    location: row.location,
    status: toTirStatus(row.status)
  };
}

function explainCreateRefusal(error: unknown, location: string): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  const apiText = typeof error.apiErrors === 'string' ? error.apiErrors : '';
  if (error.httpStatus === 400 && /maximum limit/i.test(apiText)) {
    return rebuild(error, {
      code: 'TIR_RESERVED_IP_LIMIT',
      message: `You have reached the reserved IP limit in ${location}.`,
      suggestion: `Release one with \`${formatTirCommand('reserved-ip delete <id>')}\`, or ask for a higher limit in the console.`
    });
  }
  if (
    (error.httpStatus === 400 || error.httpStatus === 412) &&
    /insufficient credit|credit balance/i.test(apiText)
  ) {
    return rebuild(error, {
      code: 'TIR_INSUFFICIENT_CREDIT',
      suggestion: 'Add credits in the console, then run the command again.'
    });
  }
  if (error.httpStatus === 412 && /not available/i.test(apiText)) {
    return rebuild(error, {
      code: 'TIR_NO_CAPACITY',
      message: `No public IP is free in ${location} right now.`,
      suggestion: 'Try again later.'
    });
  }
  return error;
}

function explainReserveRefusal(
  error: unknown,
  clusterId: number,
  location: string
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  const apiText = typeof error.apiErrors === 'string' ? error.apiErrors : '';
  // The backend reserved the IP, then failed to attach it. The IP stays
  // billed, so name that before the generic create refusals.
  if (/ip reserved successfully.*ip attach failed/i.test(apiText)) {
    return rebuild(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      message:
        'The IP was reserved and is billed monthly, but was not attached.',
      suggestion: `Find it in \`${formatTirCommand('reserved-ip list')}\`; delete it with \`${formatTirCommand('reserved-ip delete <id>')}\`, or attach it to the cluster in the console.`
    });
  }

  if (error.httpStatus !== 404) {
    return explainCreateRefusal(error, location);
  }

  return /public ip/i.test(apiText)
    ? rebuild(error, {
        code: 'TIR_RESERVED_IP_NO_PUBLIC_IP',
        message: `Training cluster ${clusterId} has no public IP to keep.`,
        suggestion: `Check \`${formatTirCommand(`training-cluster get ${clusterId}`)}\`; the login address appears once the cluster is running.`
      })
    : rebuild(error, {
        code: 'TIR_NOT_FOUND',
        message: `Training cluster ${clusterId} was not found.`,
        suggestion: `Run \`${formatTirCommand('training-cluster list')}\`.`
      });
}

function explainDeleteRefusal(error: unknown, ip: TirReservedIpItem): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  if (error.httpStatus === 404) {
    return notFoundError(ip.id, error);
  }
  // Attached since the list was read.
  if (error.httpStatus === 400) {
    return rebuild(error, {
      code: 'TIR_RESERVED_IP_IN_USE',
      message: `Reserved IP ${ip.id} (${ip.ip_address}) is attached to a resource.`,
      suggestion: `Run \`${formatTirCommand('reserved-ip list')}\` to see what holds it, and detach it there first.`
    });
  }
  if (error.httpStatus === 412) {
    return rebuild(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      suggestion: `Run \`${formatTirCommand('reserved-ip list')}\` to check whether it is still reserved before trying again.`
    });
  }
  return error;
}

function inUseError(ip: TirReservedIpItem): CliError {
  const holder = ip.attached_to!;
  return new CliError(
    `Reserved IP ${ip.id} (${ip.ip_address}) is attached to ${holder.type} ${holder.id} (${holder.name}).`,
    {
      code: 'TIR_RESERVED_IP_IN_USE',
      exitCode: EXIT_CODES.general,
      suggestion: detachSuggestion(ip.id, holder.type, holder.id)
    }
  );
}

function detachSuggestion(
  reservedIpId: number,
  type: string,
  holderId: number
): string {
  const detach = (product: string): string =>
    `\`${formatTirCommand(`${product} reserved-ip detach ${holderId} --reserved-ip-id ${reservedIpId}`)}\``;
  switch (type) {
    case 'compute':
      return `Detach it first: ${detach('instance')} (or ${detach('vm')} for a VM).`;
    case 'kubernetes':
      return `Detach it first: ${detach('kubernetes')}.`;
    case 'training-cluster':
      return `Detach it first: ${detach('training-cluster')}.`;
    default:
      return 'Detach it from that resource in the console first.';
  }
}

function notFoundError(id: number, cause?: AppError): CliError {
  return new CliError(`Reserved IP ${id} was not found.`, {
    cause,
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirCommand('reserved-ip list')}\` to see the reserved IPs in this project and location.`
  });
}

function rebuild(
  error: AppError,
  changes: { code: string; message?: string; suggestion: string }
): CliError {
  return new CliError(changes.message ?? error.message, {
    apiErrors: error.apiErrors,
    cause: error,
    code: changes.code,
    details: error.details,
    exitCode: EXIT_CODES.general,
    ...(error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus }),
    suggestion: changes.suggestion
  });
}

function deleteResult(
  id: number,
  cancelled: boolean
): TirReservedIpDeleteCommandResult {
  return { action: 'delete', cancelled, reserved_ip_id: id, waited: false };
}

function normalizeReservedIpId(value: string): number {
  return normalizePositiveId(value, 'Reserved IP ID', '<reservedIpId>');
}
