import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  isOutcomeUnknown,
  rebuildError,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus
} from '../api.js';
import type { TirVpcClient } from './client.js';
import type {
  TirVpcApiItem,
  TirVpcCidrAvailability,
  TirVpcContextOptions,
  TirVpcCreateCommandResult,
  TirVpcCreateOptions,
  TirVpcDeleteCommandResult,
  TirVpcDeleteOptions,
  TirVpcGetCommandResult,
  TirVpcItem,
  TirVpcListCommandResult,
  TirVpcLookup,
  TirVpcUpdateCommandResult,
  TirVpcUpdateOptions
} from './types.js';

export const VPC_DEFAULT_WAIT_TIMEOUT = '5m';
const VPC_POLL_INTERVAL_MS = 10_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';
const NAME_PATTERN = /^[A-Za-z]([A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const MAX_NAME_LENGTH = 50;
const MIN_PREFIX = 16;
const MAX_PREFIX = 28;

export interface TirVpcServiceDependencies {
  confirm(message: string): Promise<boolean>;
  prompt(message: string): Promise<string>;
  createTirVpcClient(credentials: ResolvedTirCredentials): TirVpcClient;
  isInteractive: boolean;
  // Test-only: how often --wait polls, in milliseconds.
  pollIntervalMs?: number;
  progress(line: string): void;
  store: CredentialResolutionStore;
}

export class TirVpcService {
  constructor(private readonly dependencies: TirVpcServiceDependencies) {}

  async list(options: TirVpcContextOptions): Promise<TirVpcListCommandResult> {
    const client = await this.createClient(options);
    return {
      action: 'list',
      items: (await client.listVpcs()).map(toTirVpcItem)
    };
  }

  async get(
    vpcId: string,
    options: TirVpcContextOptions
  ): Promise<TirVpcGetCommandResult> {
    const id = normalizeVpcId(vpcId);
    const client = await this.createClient(options);
    return { action: 'get', item: (await getVpc(client, id)).item };
  }

  async create(
    options: TirVpcCreateOptions
  ): Promise<TirVpcCreateCommandResult> {
    const name = normalizeVpcName(options.name);
    const cidr = normalizeCidr(options.cidr);
    const timeoutMs =
      options.wait === true ? parseWaitTimeout(options.waitTimeout) : undefined;
    const client = await this.createClient(options);
    await assertCidrAvailable(client, cidr);

    let created: TirVpcApiItem;
    try {
      created = await client.createVpc({ cidr, name });
    } catch (error: unknown) {
      throw explainVpcError(error);
    }

    const item =
      timeoutMs === undefined
        ? toTirVpcItem(created)
        : await afterWrite(created.id, () =>
            this.waitFor(client, created.id, timeoutMs)
          );
    return {
      action: 'create',
      items: [item],
      waited: timeoutMs !== undefined
    };
  }

  async update(
    vpcId: string,
    options: TirVpcUpdateOptions
  ): Promise<TirVpcUpdateCommandResult> {
    const id = normalizeVpcId(vpcId);
    const name = normalizeVpcName(options.name);
    const client = await this.createClient(options);
    const current = (await getVpc(client, id)).item;
    if (current.name === name) {
      return {
        action: 'update',
        changed: false,
        item: current,
        vpc_id: id,
        waited: false
      };
    }

    try {
      await client.updateVpc(id, { name });
    } catch (error: unknown) {
      throw explainVpcError(error);
    }
    const item = await afterWrite(
      id,
      async () => (await getVpc(client, id)).item
    );
    return {
      action: 'update',
      changed: true,
      item,
      vpc_id: id,
      waited: false
    };
  }

  async delete(
    vpcId: string,
    options: TirVpcDeleteOptions
  ): Promise<TirVpcDeleteCommandResult> {
    const id = normalizeVpcId(vpcId);
    const client = await this.createClient(options);
    const current = (await getVpc(client, id)).item;
    if (current.attached_resources > 0) {
      throw inUseError(id);
    }

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete VPC ${id} (${current.name}, ${current.cidr})? Billing stops once it is deleted.`,
      'VPC name',
      current.name
    );
    if (!confirmed) {
      return { action: 'delete', cancelled: true, vpc_id: id, waited: false };
    }

    try {
      await client.deleteVpc(id);
    } catch (error: unknown) {
      throw explainDeleteError(error, id);
    }
    return { action: 'delete', cancelled: false, vpc_id: id, waited: false };
  }

  private async waitFor(
    client: TirVpcClient,
    id: number,
    timeoutMs: number
  ): Promise<TirVpcItem> {
    const result = await waitForStatus({
      describe: (item: TirVpcItem) => item.status,
      isDone: (item) => item.status === 'active',
      // The platform defines a Failed status but never writes it, so a
      // create that cannot settle times out instead.
      isFailed: () => false,
      label: `VPC ${id}`,
      poll: { intervalMs: this.pollIntervalMs(), timeoutMs },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => toTirVpcItem(await client.getVpc(id))
    });
    if (result === undefined) {
      throw tirWaitTimeoutError({ id, noun: 'VPC', product: 'vpc' });
    }
    return result.value;
  }

  private pollIntervalMs(): number {
    return this.dependencies.pollIntervalMs ?? readTestPollIntervalMs();
  }

  private async createClient(
    options: TirVpcContextOptions
  ): Promise<TirVpcClient> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return this.dependencies.createTirVpcClient(credentials);
  }
}

// For compute create and attach: the VPC as printed, plus the subnet a VM
// joins. Throws TIR_NOT_FOUND when the id is not in this project/location.
export async function getVpc(
  client: TirVpcClient,
  id: number
): Promise<TirVpcLookup> {
  let raw: TirVpcApiItem;
  try {
    raw = await client.getVpc(id);
  } catch (error: unknown) {
    if (error instanceof AppError && error.httpStatus === 404) {
      throw notFoundError(id, error);
    }
    throw error;
  }
  return {
    item: toTirVpcItem(raw),
    subnet_id: raw.subnets?.[0]?.id ?? null
  };
}

export function toTirVpcItem(raw: TirVpcApiItem): TirVpcItem {
  return {
    assignable_ips: raw.assignable_ips ?? null,
    attached_resources: raw.attached_resources ?? 0,
    available_ips: raw.available_ips ?? null,
    cidr: raw.cidr,
    created_at: raw.created_at ?? null,
    id: raw.id,
    location: raw.location ?? null,
    name: raw.name,
    network_mask:
      raw.network_mask === null || raw.network_mask === undefined
        ? null
        : String(raw.network_mask),
    status: toTirStatus(raw.status)
  };
}

function normalizeVpcId(value: string): number {
  return normalizePositiveId(value, 'VPC ID', '<vpcId>');
}

function normalizeVpcName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (
    name.length > MAX_NAME_LENGTH ||
    !NAME_PATTERN.test(name) ||
    name.toLowerCase() === 'default'
  ) {
    throw usageError(
      'VPC names start with a letter, end with a letter or digit, use letters, digits, - and _ (up to 50), and are not "default".',
      'Pass a --name such as backend.'
    );
  }
  return name;
}

function normalizeCidr(value: string): string {
  const cidr = normalizeRequiredString(value, 'CIDR', '--cidr');
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(
    cidr
  );
  if (match === null) {
    throw cidrUsageError();
  }
  const parts = match.slice(1, 5).map(Number);
  const prefix = Number(match[5]);
  if (
    parts.some((part) => part > 255) ||
    prefix < MIN_PREFIX ||
    prefix > MAX_PREFIX ||
    !isNetworkAddress(parts, prefix)
  ) {
    throw cidrUsageError();
  }
  return cidr;
}

function isNetworkAddress(parts: number[], prefix: number): boolean {
  const [a = 0, b = 0, c = 0, d = 0] = parts;
  const address = ((a * 256 + b) * 256 + c) * 256 + d;
  const mask = prefix === 0 ? 0 : (0xff_ff_ff_ff << (32 - prefix)) >>> 0;
  return (address & ~mask) === 0;
}

function cidrUsageError(): CliError {
  return usageError(
    `--cidr must be an IPv4 network address with a prefix from /${MIN_PREFIX} to /${MAX_PREFIX}.`,
    'Pass --cidr such as 172.16.0.0/24.'
  );
}

async function assertCidrAvailable(
  client: TirVpcClient,
  cidr: string
): Promise<void> {
  const validation = await client.validateCidr(cidr);
  if (validation.is_valid !== false) {
    return;
  }
  const availability = await client
    .getCidrAvailability()
    .catch((): TirVpcCidrAvailability => ({}));
  throw new CliError(
    validation.error ??
      `CIDR ${cidr} is not available. Choose a different range.`,
    {
      code: 'TIR_VPC_CIDR_UNAVAILABLE',
      details: [freeRangesLine(availability)].filter((line) => line !== ''),
      exitCode: EXIT_CODES.general,
      suggestion: "Pick a CIDR that does not overlap this project's other VPCs."
    }
  );
}

function freeRangesLine(availability: TirVpcCidrAvailability): string {
  const ranges = availability.ranges ?? [];
  if (ranges.length === 0) {
    return '';
  }
  return `Free ranges: ${ranges.map((range) => `${range.start}-${range.end}`).join(', ')}.`;
}

function notFoundError(id: number, cause?: AppError): CliError {
  return new CliError(`VPC ${id} was not found.`, {
    cause,
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Run \`${formatTirCommand('vpc list')}\` to see the VPCs in this project and location.`
  });
}

function inUseError(id: number): CliError {
  return new CliError(`VPC ${id} still has attached resources.`, {
    code: 'TIR_VPC_IN_USE',
    exitCode: EXIT_CODES.general,
    suggestion: 'Detach the resources first, then delete the VPC.'
  });
}

function explainVpcError(error: unknown): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${tirApiText(error)} ${error.message}`;

  if (/VPC is not available in this region/i.test(text)) {
    return rebuild(
      error,
      'TIR_VPC_REGION',
      undefined,
      'TIR VPC is offered in Delhi and Chennai.'
    );
  }
  if (/VPC networking is not available in this location/i.test(text)) {
    return rebuild(error, 'TIR_VPC_REGION');
  }
  if (/maximum number of VPCs/i.test(text)) {
    return rebuild(
      error,
      'TIR_VPC_LIMIT',
      `You have reached the VPC limit here.`,
      'Delete an unused VPC with `e2ectl tir vpc delete <vpcId>`, then try again.'
    );
  }
  if (/VPC with this name already exists/i.test(text)) {
    return rebuild(
      error,
      'TIR_VPC_NAME_TAKEN',
      undefined,
      'Pick another --name.'
    );
  }
  if (/so a VPC cannot be created in it/i.test(text)) {
    return rebuild(
      error,
      'TIR_VPC_PROJECT_NOT_READY',
      'This project is not ready for a VPC yet.',
      'Try again in a few minutes; if it persists, contact support.'
    );
  }
  if (/CIDR .* is not available|overlaps VPC/i.test(text)) {
    return rebuild(
      error,
      'TIR_VPC_CIDR_UNAVAILABLE',
      undefined,
      'Choose a different --cidr; run the command again to see the free ranges.'
    );
  }
  return error;
}

function explainDeleteError(error: unknown, id: number): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return notFoundError(id, error);
  }
  if (
    error.httpStatus === 412 &&
    /Detach all resources/i.test(`${tirApiText(error)} ${error.message}`)
  ) {
    return rebuild(
      error,
      'TIR_VPC_IN_USE',
      `VPC ${id} still has attached resources.`,
      'Detach them first.'
    );
  }
  return explainVpcError(error);
}

function rebuild(
  error: AppError,
  code: string,
  message?: string,
  suggestion?: string
): AppError {
  return rebuildError(error, {
    code,
    exitCode: EXIT_CODES.general,
    ...(message === undefined ? {} : { message }),
    suggestion: suggestion ?? error.suggestion
  });
}

function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

function readTestPollIntervalMs(): number {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : VPC_POLL_INTERVAL_MS;
}
