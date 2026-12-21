import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { formatTirCommand, tirApiText, toTirStatus } from '../api.js';
import {
  readCompute,
  type TirComputeRef,
  type TirNotebookClient
} from '../notebook/index.js';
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
  TirReservedIpReserveOptions,
  TirVpcIpApiItem,
  TirVpcIpCreateCommandResult,
  TirVpcIpCreateOptions,
  TirVpcIpDeleteCommandResult,
  TirVpcIpItem,
  TirVpcIpListCommandResult
} from './types.js';

// What holds an IP, by the API's service type. A compute is a container or a
// VM.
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
  prompt(message: string): Promise<string>;
  createTirNotebookClient(
    credentials: ResolvedTirCredentials
  ): TirNotebookClient;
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

  async listVpcIps(
    options: TirReservedIpContextOptions
  ): Promise<TirVpcIpListCommandResult> {
    const { client } = await this.createClient(options);
    const rows = await client.listVpcIps();

    return {
      action: 'list',
      items: rows.map(toTirVpcIpItem)
    };
  }

  // The VPC must be in the MyAccount region of the same name as the TIR
  // location, as the console requires.
  async createVpcIp(
    options: TirVpcIpCreateOptions
  ): Promise<TirVpcIpCreateCommandResult> {
    const vpcId = normalizePositiveId(
      options.myaccountVpcId,
      'MyAccount VPC ID',
      '--myaccount-vpc-id'
    );
    const projectId = normalizePositiveId(
      options.myaccountProjectId,
      'MyAccount project ID',
      '--myaccount-project-id'
    );
    const { client, location } = await this.createClient(options);
    let created: TirVpcIpApiItem;
    try {
      created = await client.createVpcIp({
        my_account_location: location,
        my_account_project_id: projectId,
        network_id: vpcId
      });
    } catch (error: unknown) {
      throw explainVpcIpCreateRefusal(error, { location, projectId, vpcId });
    }
    return {
      action: 'create',
      items: [toTirVpcIpItem(created)],
      waited: false
    };
  }

  async deleteVpcIp(
    vpcIpId: string,
    options: TirReservedIpDeleteOptions
  ): Promise<TirVpcIpDeleteCommandResult> {
    const id = normalizePositiveId(vpcIpId, 'VPC IP ID', '<vpcIpId>');
    const { client } = await this.createClient(options);
    const row = (await client.listVpcIps()).find((item) => item.id === id);
    if (row === undefined) {
      throw vpcIpNotFoundError(id);
    }
    const ip = toTirVpcIpItem(row);
    if (ip.attached_to !== null) {
      throw vpcIpInUseError(ip);
    }
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Release VPC IP ${id} (${ip.ip_address})? The address goes back to the VPC and may not come back.`,
      'VPC IP address',
      ip.ip_address
    );
    if (confirmed) {
      try {
        await client.deleteVpcIp(id);
      } catch (error: unknown) {
        throw explainVpcIpDeleteRefusal(error, ip);
      }
    }
    return {
      action: 'delete',
      cancelled: !confirmed,
      vpc_ip_id: id,
      waited: false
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

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Release reserved IP ${id} (${ip.ip_address})? The address goes back to the pool and may not come back.`,
      'reserved IP address',
      ip.ip_address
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

  // Keeps the address a resource has now as a reserved IP. Exactly one of
  // --container-id, --vm-id and --training-cluster-id; container and VM are
  // read first through the notebook guard, the cluster is not.
  async reserve(
    options: TirReservedIpReserveOptions
  ): Promise<TirReservedIpReserveCommandResult> {
    const targets = [
      {
        flag: '--container-id',
        kind: 'container' as const,
        name: 'container',
        value: options.containerId
      },
      { flag: '--vm-id', kind: 'vm' as const, name: 'VM', value: options.vmId },
      {
        flag: '--training-cluster-id',
        kind: undefined,
        name: 'training cluster',
        value: options.trainingClusterId
      }
    ].filter((target) => target.value !== undefined);
    if (targets.length !== 1) {
      throw new CliError(
        'Pass exactly one of --container-id, --vm-id and --training-cluster-id.',
        {
          code: 'USAGE',
          exitCode: EXIT_CODES.usage,
          suggestion: 'Name the one resource whose public IP to keep.'
        }
      );
    }
    const target = targets[0]!;
    const id = normalizePositiveId(
      target.value!,
      `${target.name === 'VM' ? 'VM' : `${target.name[0]!.toUpperCase()}${target.name.slice(1)}`} ID`,
      target.flag
    );
    const { client, credentials, location } = await this.createClient(options);
    if (target.kind !== undefined) {
      const ref: TirComputeRef = {
        id,
        kind: target.kind,
        location: credentials.location ?? '',
        projectId: credentials.project_id ?? ''
      };
      await readCompute(
        this.dependencies.createTirNotebookClient(credentials),
        ref,
        { write: true }
      );
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      CHARGE_QUESTION
    );
    const resultTarget =
      target.name === 'container'
        ? { container_id: id }
        : target.name === 'VM'
          ? { vm_id: id }
          : { training_cluster_id: id };
    if (!confirmed) {
      return {
        action: 'reserve',
        cancelled: true,
        item: null,
        ...resultTarget
      };
    }

    let reserved: TirReservedIpApiItem;
    try {
      reserved =
        target.kind === undefined
          ? await client.reserveTrainingClusterIp(id)
          : await client.reserveNotebookIp(id);
    } catch (error: unknown) {
      throw target.kind === undefined
        ? explainReserveRefusal(error, id, location)
        : explainNotebookReserveRefusal(error, id, target.name, location);
    }

    return {
      action: 'reserve',
      cancelled: false,
      item: toTirReservedIpItem(reserved),
      ...resultTarget
    };
  }

  private async createClient(options: TirReservedIpContextOptions): Promise<{
    client: TirReservedIpClient;
    credentials: ResolvedTirCredentials;
    location: string;
  }> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );

    return {
      client: this.dependencies.createTirReservedIpClient(credentials),
      credentials,
      location: credentials.location ?? ''
    };
  }
}

// For compute creates that take --reserved-ip-id: the IP must be free and in
// this project and location (the list is already scoped to both).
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

// The same for --vpc-ip-id.
export async function assertUsableVpcIp(
  client: TirReservedIpClient,
  id: number
): Promise<void> {
  const rows = await client.listVpcIps();
  const row = rows.find((item) => item.id === id);
  if (row === undefined) {
    throw rows.length === 0
      ? new CliError(`VPC IP ${id} was not found.`, {
          code: 'TIR_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: `This project and location has no VPC IPs. Reserve one with \`${formatTirCommand('vpc-ip create')}\`.`
        })
      : vpcIpNotFoundError(id);
  }
  const ip = toTirVpcIpItem(row);
  if (ip.status !== 'available') {
    throw vpcIpInUseError(ip);
  }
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

function toTirVpcIpItem(row: TirVpcIpApiItem): TirVpcIpItem {
  return {
    ...toTirReservedIpItem(row),
    connection_status: row.connection_status
      ? toTirStatus(row.connection_status)
      : null,
    vpc_name: row.vpc_details?.name ?? null
  };
}

function explainVpcIpCreateRefusal(
  error: unknown,
  target: { location: string; projectId: number; vpcId: number }
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const { location, projectId, vpcId } = target;
  const listVpcs = `\`e2ectl myaccount vpc list --project-id ${projectId} --location ${location}\``;
  const text = tirApiText(error);
  if (/custom CIDR not allowed/i.test(text)) {
    return rebuild(error, {
      code: 'TIR_VPC_IP_VPC_UNSUPPORTED',
      message: `MyAccount VPC ${vpcId} uses its own address range; a VPC IP needs a VPC with an E2E address range.`,
      suggestion: `Pick one whose Source is E2E in ${listVpcs}, or create one with \`e2ectl myaccount vpc create --name <name> --cidr-source e2e --project-id ${projectId} --location ${location}\`.`
    });
  }
  if (/must be in active state/i.test(text)) {
    return rebuild(error, {
      code: 'TIR_VPC_IP_VPC_NOT_ACTIVE',
      message: `MyAccount VPC ${vpcId} is not active yet.`,
      suggestion: `Wait until its state is Active in ${listVpcs}, then try again.`
    });
  }
  // One text for a wrong VPC or project, a full VPC and a failed reserve.
  if (/failed to allocate ip|permission to access myaccount/i.test(text)) {
    return rebuild(error, {
      code: 'TIR_VPC_IP_CREATE_FAILED',
      message: `No VPC IP could be reserved from MyAccount VPC ${vpcId}.`,
      suggestion: `Check that the VPC is in MyAccount project ${projectId} and ${location} with ${listVpcs}, and that it has free addresses. It must belong to the account that owns the TIR project: in a project shared with you, ask the owner to reserve the VPC IP.`
    });
  }
  return error;
}

function explainVpcIpDeleteRefusal(error: unknown, ip: TirVpcIpItem): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return vpcIpNotFoundError(ip.id, error);
  }
  // Attached since the list was read.
  if (/currently assigned to a service/i.test(tirApiText(error))) {
    return vpcIpInUseError(ip, error);
  }
  if (error.httpStatus === 412) {
    return rebuild(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      suggestion: `Run \`${formatTirCommand('vpc-ip list')}\` to check whether it is still reserved before trying again.`
    });
  }
  return error;
}

function vpcIpNotFoundError(id: number, cause?: AppError): CliError {
  return new CliError(`VPC IP ${id} was not found.`, {
    cause,
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirCommand('vpc-ip list')}\` to see the VPC IPs in this project and location.`
  });
}

function vpcIpInUseError(ip: TirVpcIpItem, cause?: AppError): CliError {
  const holder = ip.attached_to;
  return new CliError(
    holder === null
      ? `VPC IP ${ip.id} (${ip.ip_address}) is attached to a resource.`
      : `VPC IP ${ip.id} (${ip.ip_address}) is attached to ${holder.type} ${holder.id} (${holder.name}).`,
    {
      cause,
      code: 'TIR_VPC_IP_IN_USE',
      exitCode: EXIT_CODES.general,
      suggestion: vpcIpDetachSuggestion(ip)
    }
  );
}

function vpcIpDetachSuggestion(ip: TirVpcIpItem): string {
  const holder = ip.attached_to;
  const detach = (product: string): string =>
    `\`${formatTirCommand(`${product} vpc-ip detach ${holder?.id} --vpc-ip-id ${ip.id}`)}\``;
  switch (holder?.type) {
    case 'compute':
      return `If a container holds it, detach it first: ${detach('container')}. If a VM holds it, detach it in the console.`;
    case 'endpoint':
    case 'training-cluster':
      return `Detach it first: ${detach(holder.type)}.`;
    default:
      return `Run \`${formatTirCommand('vpc-ip list')}\` to see what holds it, and detach it there first.`;
  }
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
    error.httpStatus === 412 &&
    /unable to fetch customer credit balance/i.test(apiText)
  ) {
    return rebuild(error, {
      code: 'TIR_CREDIT_CHECK_FAILED',
      message: 'Your credit could not be checked. Nothing was reserved.',
      suggestion: 'Try again in a few minutes.'
    });
  }
  if (
    (error.httpStatus === 400 || error.httpStatus === 412) &&
    /insufficient credit/i.test(apiText)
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
  // The IP is reserved and billed but not attached, so name that before the
  // generic create refusals.
  if (/ip reserved successfully.*ip attach failed/i.test(apiText)) {
    return rebuild(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      message:
        'The IP was reserved and is billed monthly, but was not attached.',
      suggestion: `Find it in \`${formatTirCommand('reserved-ip list')}\`; delete it with \`${formatTirCommand('reserved-ip delete <id>')}\`, or attach it with \`${formatTirCommand(`training-cluster reserved-ip attach ${clusterId} --reserved-ip-id <id>`)}\`.`
    });
  }

  if (error.code === 'TIR_WRITE_UNCERTAIN') {
    return explainKeptIpRefusal(
      error,
      `The request for training cluster ${clusterId} failed`
    );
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

export function keptIpCharge(keep: boolean, ip: string | null): string {
  return keep
    ? ` Keeping its public IP ${ip} charges one month now and is billed monthly until you release it.`
    : '';
}

// Keeping a public IP reserves and bills it first. A step that fails after that
// leaves it billed, so every refusal that could be one of those says so.
export function explainKeptIpRefusal(error: unknown, outcome: string): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.code === 'TIR_WRITE_UNCERTAIN') {
    return rebuild(error, {
      code: 'TIR_WRITE_UNCERTAIN',
      suggestion: `The change may have gone through, and the public IP may now be reserved and billed monthly. Check \`${formatTirCommand('reserved-ip list')}\` before you run the command again.`
    });
  }
  if (error.httpStatus !== 400 && error.httpStatus !== 412) {
    return error;
  }
  const apiText = typeof error.apiErrors === 'string' ? error.apiErrors : '';
  if (/save image operation|rescue mode/i.test(apiText)) {
    return error;
  }
  if (/maximum limit/i.test(apiText)) {
    return rebuild(error, {
      code: 'TIR_RESERVED_IP_LIMIT',
      suggestion: `${outcome}, and no IP was reserved. Run the command again without --reserve-public-ip, or free a reserved IP first.`
    });
  }
  return rebuild(error, {
    code: 'TIR_WRITE_UNCERTAIN',
    message: `${outcome}, but its public IP may now be reserved and billed monthly.`,
    suggestion: `Check \`${formatTirCommand('reserved-ip list')}\` before you run the command again. If the IP is there and you do not need it, run \`${formatTirCommand('reserved-ip delete <id>')}\`; while the IP is attached, that names the command to detach it first.`
  });
}

function explainNotebookReserveRefusal(
  error: unknown,
  id: number,
  noun: string,
  location: string
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  const label = noun === 'VM' ? 'VM' : 'Container';
  if (error.httpStatus === 404) {
    return rebuild(error, {
      code: 'TIR_RESERVED_IP_NO_PUBLIC_IP',
      message: `${label} ${id} has no public IP to keep.`,
      suggestion: `Check \`${formatTirCommand(`${noun === 'VM' ? 'vm' : 'container'} get ${id}`)}\`.`
    });
  }
  if (error.httpStatus === 412 || error.code === 'TIR_WRITE_UNCERTAIN') {
    return explainKeptIpRefusal(error, `The request for ${noun} ${id} failed`);
  }
  return explainCreateRefusal(error, location);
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
      return `Detach it first: ${detach('container')} (or ${detach('vm')} for a VM).`;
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
