import { isIPv4 } from 'node:net';

import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatTirCommand,
  isOutcomeUnknown,
  rebuildError,
  tirApiText,
  toTirStatus,
  waitForDeleted
} from '../api.js';
import {
  toTirPlanItem,
  type TirPlanApiItem,
  type TirPlanClient
} from '../plan/index.js';
import type { TirFirewallAction, TirFirewallClient } from './client.js';
import type {
  TirFirewallAdminSourceOption,
  TirFirewallApiItem,
  TirFirewallApiPorts,
  TirFirewallContextOptions,
  TirFirewallCreateCommandResult,
  TirFirewallCreateOptions,
  TirFirewallCredentialCommandResult,
  TirFirewallDeleteCommandResult,
  TirFirewallForceOptions,
  TirFirewallGetCommandResult,
  TirFirewallItem,
  TirFirewallListCommandResult,
  TirFirewallPlanItem,
  TirFirewallPlanListCommandResult,
  TirFirewallPortCommandResult,
  TirFirewallPortOptions,
  TirFirewallPorts,
  TirFirewallStateCommandResult,
  TirFirewallStateOptions,
  TirFirewallUpdateOptions,
  TirFirewallWaitOptions
} from './types.js';

export const FIREWALL_CREATE_WAIT_TIMEOUT = '30m';
export const FIREWALL_REBUILD_WAIT_TIMEOUT = '30m';
export const FIREWALL_POWER_WAIT_TIMEOUT = '15m';
export const FIREWALL_DELETE_WAIT_TIMEOUT = '15m';
const POLL_INTERVAL_MS = 10_000;

const NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/;
const MAX_ADMIN_SOURCES = 10;
// Anything broader than a /8, except 0.0.0.0/0, is refused.
const MIN_ADMIN_SOURCE_PREFIX = 8;
const MAX_PUBLISHED_PORTS = 64;
// The FortiGate's own admin ports on the public IP.
const ADMIN_PORTS = [10443, 10022];

const PASSWORD_SHOWN_SUGGESTION =
  'Change it in the FortiGate UI. If it is lost, only a rebuild resets it (and erases the configuration).';

export interface TirFirewallServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirFirewallClient(
    credentials: ResolvedTirCredentials
  ): TirFirewallClient;
  createTirPlanClient(credentials: ResolvedTirCredentials): TirPlanClient;
  isInteractive: boolean;
  // Tests shorten the wait between reads.
  pollIntervalMs?: number;
  progress(line: string): void;
  prompt(message: string): Promise<string>;
  store: CredentialResolutionStore;
}

type PlanRow = TirPlanApiItem & {
  is_active?: boolean | null;
  service_package?: string | null;
};

export class TirFirewallService {
  constructor(private readonly dependencies: TirFirewallServiceDependencies) {}

  async planList(
    options: TirFirewallContextOptions
  ): Promise<TirFirewallPlanListCommandResult> {
    const credentials = await this.credentials(options);
    const groups = await this.dependencies
      .createTirPlanClient(credentials)
      .listPlans({ service: 'firewall' });
    // As the console: active plans with an hourly price. The API takes
    // hourly plans only.
    const items: TirFirewallPlanItem[] = Object.entries(groups).flatMap(
      ([series, plans]) =>
        (Array.isArray(plans) ? (plans as PlanRow[]) : [])
          .filter((plan) => plan.is_active !== false)
          .map((plan) => ({
            ...toTirPlanItem(plan, series),
            protection: plan.service_package ?? null
          }))
          .filter((plan) => plan.hourly !== null)
    );
    return { action: 'plan-list', items };
  }

  async list(
    options: TirFirewallContextOptions
  ): Promise<TirFirewallListCommandResult> {
    const client = await this.client(options);
    const items = (await client.listFirewalls())
      .map(toFirewallItem)
      .filter((item) => item.status !== 'deleted');
    return { action: 'list', items };
  }

  async get(
    idText: string,
    options: TirFirewallContextOptions
  ): Promise<TirFirewallGetCommandResult> {
    const id = assertFirewallId(idText);
    const client = await this.client(options);
    return { action: 'get', item: await readFirewall(client, id) };
  }

  async create(
    options: TirFirewallCreateOptions
  ): Promise<TirFirewallCreateCommandResult> {
    const name = assertName(options.name);
    const vpcId = normalizePositiveId(options.vpcId, 'VPC ID', '--vpc-id');
    const planId = normalizePositiveId(options.planId, 'Plan ID', '--plan-id');
    const reservedIpId = normalizePositiveId(
      options.reservedIpId,
      'Reserved IP ID',
      '--reserved-ip-id'
    );
    const sources = readAdminSources(options.adminSource);
    const timeoutMs = readTimeout(options);
    const client = await this.client(options);

    let created: TirFirewallApiItem;
    try {
      created = await client.createFirewall({
        name,
        reserved_ip_id: reservedIpId,
        sku_item_price_id: planId,
        vpc_id: vpcId,
        ...(sources === undefined ? {} : { admin_allowed_sources: sources })
      });
    } catch (error: unknown) {
      throw explainError(error);
    }

    const id = created.id;
    const item =
      timeoutMs === undefined
        ? toFirewallItem(created)
        : await afterWrite(id, () =>
            this.waitUntil(client, id, 'running', timeoutMs)
          );
    return withWarnings(
      { action: 'create', items: [item], waited: timeoutMs !== undefined },
      [priceWarning(item), publicWarning(item)]
    );
  }

  async update(
    idText: string,
    options: TirFirewallUpdateOptions
  ): Promise<TirFirewallStateCommandResult> {
    const id = assertFirewallId(idText);
    const sources = readAdminSources(options.adminSource);
    if (sources === undefined) {
      throw new CliError('Nothing to change.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion:
          'Pass --admin-source <ip-or-cidr> (repeat for more), or --no-admin-source to close the FortiGate UI.'
      });
    }
    const client = await this.client(options);
    const current = await readFirewall(client, id);
    const before = current.admin_access.allowed_sources;
    if ([...before].sort().join() === [...sources].sort().join()) {
      return {
        action: 'update',
        cancelled: false,
        changed: false,
        firewall_id: id,
        item: current,
        waited: false,
        warnings: ['The allowed sources are unchanged.']
      };
    }

    if (sources.length === 0 && before.length > 0) {
      const confirmed = await confirmUnlessForced(
        this.dependencies,
        options.force,
        `Close the FortiGate UI of firewall ${current.name} (${id})? With no allowed sources, nobody can open it until you add one again.`
      );
      if (!confirmed) {
        return cancelledState('update', id);
      }
    }

    let item: TirFirewallItem;
    try {
      item = toFirewallItem(await client.setAdminSources(id, sources));
    } catch (error: unknown) {
      throw explainError(error, id);
    }
    return withWarnings(
      {
        action: 'update',
        cancelled: false,
        changed: true,
        firewall_id: id,
        item,
        waited: false
      },
      [publicWarning(item)]
    );
  }

  async start(
    idText: string,
    options: TirFirewallStateOptions
  ): Promise<TirFirewallStateCommandResult> {
    return this.runAction('start', idText, options);
  }

  async stop(
    idText: string,
    options: TirFirewallStateOptions
  ): Promise<TirFirewallStateCommandResult> {
    return this.runAction('stop', idText, options);
  }

  async rebuild(
    idText: string,
    options: TirFirewallStateOptions
  ): Promise<TirFirewallStateCommandResult> {
    return this.runAction('rebuild', idText, options);
  }

  async delete(
    idText: string,
    options: TirFirewallStateOptions
  ): Promise<TirFirewallDeleteCommandResult> {
    const id = assertFirewallId(idText);
    const timeoutMs = readTimeout(options);
    const client = await this.client(options);
    const current = await readFirewall(client, id);
    const ip = current.public_ip === null ? '' : ` (${current.public_ip})`;
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete firewall ${current.name} (${id}) and its FortiGate configuration? VMs in the VPC reach the internet directly again. This cannot be undone. Its reserved IP${ip} is kept, and billed, until you delete it.`,
      'firewall name',
      current.name
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        firewall_id: id,
        waited: false
      };
    }

    try {
      await client.deleteFirewall(id);
    } catch (error: unknown) {
      throw explainError(error, id);
    }

    if (timeoutMs !== undefined) {
      await afterWrite(id, () =>
        waitForDeleted<TirFirewallApiItem>({
          describe: (value) => toTirStatus(value.status),
          failure: {
            code: 'TIR_FIREWALL_FAILED',
            message: `Firewall ${id} could not be deleted.`,
            suggestion: `Run \`${formatTirCommand(`firewall delete ${id}`)}\` again, or contact support if it keeps failing.`
          },
          isFailed: (value) => toTirStatus(value.status) === 'failed',
          label: `Firewall ${id}`,
          poll: { intervalMs: this.pollIntervalMs(), timeoutMs },
          progress: (line) => {
            this.dependencies.progress(line);
          },
          read: () => client.getFirewall(id),
          timeout: {
            message: `Firewall ${id} is still being deleted, and is billed until the delete finishes.`,
            suggestion: `Check \`${formatTirCommand(`firewall get ${id}`)}\`.`
          }
        })
      );
    }

    return {
      action: 'delete',
      cancelled: false,
      firewall_id: id,
      waited: timeoutMs !== undefined
    };
  }

  async portAdd(
    idText: string,
    options: TirFirewallPortOptions
  ): Promise<TirFirewallPortCommandResult> {
    const id = assertFirewallId(idText);
    const port = assertPort(options.port);
    const protocol = options.protocol;
    const client = await this.client(options);
    const current = await readPorts(client, id);
    const unchanged = (): TirFirewallPortCommandResult => ({
      action: 'port-add',
      cancelled: false,
      changed: false,
      firewall_id: id,
      item: current,
      warnings: [`${portLabel(port, protocol)} is already published.`]
    });
    if (
      current.ports.some(
        (item) => item.port === port && item.protocol === protocol
      )
    ) {
      return unchanged();
    }
    if (current.ports.length >= MAX_PUBLISHED_PORTS) {
      throw new CliError(
        `Firewall ${id} already publishes ${MAX_PUBLISHED_PORTS} ports, the most it can.`,
        {
          code: 'USAGE',
          exitCode: EXIT_CODES.usage,
          suggestion: `Remove one first with \`${formatTirCommand(`firewall port remove ${id} --port <port>`)}\`.`
        }
      );
    }

    const item = await writePorts(client, id, [
      ...current.ports,
      { port, protocol }
    ]);
    return {
      action: 'port-add',
      cancelled: false,
      changed: true,
      firewall_id: id,
      item
    };
  }

  async portRemove(
    idText: string,
    options: TirFirewallPortOptions
  ): Promise<TirFirewallPortCommandResult> {
    const id = assertFirewallId(idText);
    const port = assertPort(options.port);
    const protocol = options.protocol;
    const client = await this.client(options);
    const current = await readPorts(client, id);
    const rest = current.ports.filter(
      (item) => !(item.port === port && item.protocol === protocol)
    );
    if (rest.length === current.ports.length) {
      return {
        action: 'port-remove',
        cancelled: false,
        changed: false,
        firewall_id: id,
        item: current,
        warnings: [`${portLabel(port, protocol)} is not published.`]
      };
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Remove ${portLabel(port, protocol)} from firewall ${id}? It closes on ${current.ip} at once, and traffic your FortiGate forwards on it stops.`
    );
    if (!confirmed) {
      return {
        action: 'port-remove',
        cancelled: true,
        changed: false,
        firewall_id: id,
        item: null
      };
    }

    return {
      action: 'port-remove',
      cancelled: false,
      changed: true,
      firewall_id: id,
      item: await writePorts(client, id, rest)
    };
  }

  async credentialGet(
    idText: string,
    options: TirFirewallForceOptions
  ): Promise<TirFirewallCredentialCommandResult> {
    const id = assertFirewallId(idText);
    const client = await this.client(options);
    const current = await readFirewall(client, id);
    if (current.status !== 'running') {
      throw new CliError(
        `Firewall ${id} is ${current.status}; its admin password can be shown once it is running.`,
        {
          code: 'TIR_NOT_RUNNING',
          exitCode: EXIT_CODES.general,
          suggestion: `Check \`${formatTirCommand(`firewall get ${id}`)}\` and try again when it is running.`
        }
      );
    }
    if (!current.admin_access.password_available) {
      throw passwordShownError(id);
    }

    const username = current.admin_access.username ?? 'admin';
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Show the admin password for ${username} on firewall ${current.name} (${id})? It is shown only once and cannot be recovered: TIR deletes its copy as it answers. Save it before you close the terminal.`
    );
    if (!confirmed) {
      return {
        action: 'credential-get',
        cancelled: true,
        firewall_id: id,
        item: null
      };
    }

    try {
      const credential = await client.showAdminPassword(id);
      return {
        action: 'credential-get',
        cancelled: false,
        firewall_id: id,
        item: {
          password: credential.password,
          url: current.admin_access.url,
          username: credential.username
        }
      };
    } catch (error: unknown) {
      // TIR deletes its copy before it answers, so a lost reply may have
      // used up the only one.
      if (error instanceof AppError && error.code === 'TIR_WRITE_UNCERTAIN') {
        throw rebuildError(error, {
          code: 'TIR_WRITE_UNCERTAIN',
          message: `The admin password of firewall ${id} may have been shown, and TIR keeps no copy.`,
          suggestion: `Run \`${formatTirCommand(`firewall get ${id}`)}\`: if the password is no longer available, only \`${formatTirCommand(`firewall rebuild ${id}`)}\` makes a new one, and it erases the configuration.`
        });
      }
      throw explainError(error, id);
    }
  }

  private async runAction(
    action: TirFirewallAction,
    idText: string,
    options: TirFirewallStateOptions
  ): Promise<TirFirewallStateCommandResult> {
    const id = assertFirewallId(idText);
    const timeoutMs = readTimeout(options);
    const client = await this.client(options);
    const current = await readFirewall(client, id);
    const target = action === 'stop' ? 'stopped' : 'running';
    if (action !== 'rebuild' && current.status === target) {
      return {
        action,
        cancelled: false,
        changed: false,
        firewall_id: id,
        item: current,
        waited: false,
        warnings: [`Firewall ${id} is already ${target}.`]
      };
    }

    const question = actionQuestion(action, current);
    if (
      question !== undefined &&
      !(await confirmUnlessForced(this.dependencies, options.force, question))
    ) {
      return cancelledState(action, id);
    }

    let item: TirFirewallItem;
    try {
      item = toFirewallItem(await client.runAction(id, action));
    } catch (error: unknown) {
      throw explainError(error, id);
    }
    if (timeoutMs !== undefined) {
      item = await afterWrite(id, () =>
        this.waitUntil(client, id, target, timeoutMs)
      );
    }

    return withWarnings(
      {
        action,
        cancelled: false,
        changed: true,
        firewall_id: id,
        item,
        waited: timeoutMs !== undefined
      },
      [
        action === 'start' ? priceWarning(item) : undefined,
        action === 'rebuild'
          ? `A new admin password was made. Show it once with \`${formatTirCommand(`firewall credential get ${id}`)}\` when the firewall is running.`
          : undefined
      ]
    );
  }

  private async waitUntil(
    client: TirFirewallClient,
    id: number,
    target: 'running' | 'stopped',
    timeoutMs: number
  ): Promise<TirFirewallItem> {
    const result = await waitForStatus({
      describe: (item: TirFirewallItem) =>
        item.stage === null || item.status === target
          ? item.status
          : `${item.status} (${item.stage})`,
      isDone: (item) => item.status === target,
      isFailed: (item) => item.status === 'failed',
      label: `Firewall ${id}`,
      poll: { intervalMs: this.pollIntervalMs(), timeoutMs },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: () => readFirewall(client, id)
    });

    if (result === undefined) {
      throw new CliError(
        target === 'stopped'
          ? `Firewall ${id} is still stopping. Billing stopped when the stop began.`
          : `Firewall ${id} is not running yet. It is billed by the hour once it runs.`,
        {
          code: 'TIR_WAIT_TIMEOUT',
          details: [`Firewall ID: ${id}`],
          exitCode: EXIT_CODES.general,
          suggestion: `Check \`${formatTirCommand(`firewall get ${id}`)}\`; delete it with \`${formatTirCommand(`firewall delete ${id}`)}\` if you do not need it.`
        }
      );
    }

    if (result.failed) {
      throw new CliError(
        `Firewall ${id} failed: ${result.value.failure_reason ?? 'no reason was reported.'}`,
        {
          code: 'TIR_FIREWALL_FAILED',
          exitCode: EXIT_CODES.general,
          suggestion: `Rebuild it with \`${formatTirCommand(`firewall rebuild ${id}`)}\` or delete it with \`${formatTirCommand(`firewall delete ${id}`)}\`.`
        }
      );
    }

    return result.value;
  }

  private pollIntervalMs(): number {
    return this.dependencies.pollIntervalMs ?? POLL_INTERVAL_MS;
  }

  private async credentials(
    options: TirFirewallContextOptions
  ): Promise<ResolvedTirCredentials> {
    // The context only takes Delhi or Chennai, the firewall's locations.
    return resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
  }

  private async client(
    options: TirFirewallContextOptions
  ): Promise<TirFirewallClient> {
    return this.dependencies.createTirFirewallClient(
      await this.credentials(options)
    );
  }
}

function actionQuestion(
  action: TirFirewallAction,
  firewall: TirFirewallItem
): string | undefined {
  const name = `${firewall.name} (${firewall.id})`;
  if (action === 'stop') {
    return `Stop firewall ${name}? Everything that passes through it, such as the VPC's internet access, port forwards and VPN, stops until you start it again. Its FortiGate configuration is kept, and billing stops until you start it.`;
  }
  if (action === 'rebuild') {
    return `Rebuild firewall ${name}? It resets to factory settings and its FortiGate configuration is erased, so back it up in the FortiGate UI first. A new one-time admin password is made, and traffic stops for a few minutes.`;
  }
  return undefined;
}

function cancelledState(
  action: TirFirewallStateCommandResult['action'],
  id: number
): TirFirewallStateCommandResult {
  return {
    action,
    cancelled: true,
    changed: false,
    firewall_id: id,
    item: null,
    waited: false
  };
}

function withWarnings<T extends object>(
  result: T,
  lines: (string | undefined)[]
): T & { warnings?: string[] } {
  const warnings = lines.filter((line): line is string => line !== undefined);
  return warnings.length === 0 ? result : { ...result, warnings };
}

function priceWarning(item: TirFirewallItem): string | undefined {
  const price = item.plan?.hourly_price;
  if (price === null || price === undefined) {
    return undefined;
  }
  const amount = `${price} ${item.plan?.currency ?? ''}`.trim();
  return `Billed ${amount} per hour while it runs, until you stop or delete it. Its reserved IP is billed on its own.`;
}

function publicWarning(item: TirFirewallItem): string | undefined {
  return item.admin_access.public
    ? `The FortiGate UI accepts connections from any IPv4 address (0.0.0.0/0). Limit it with \`${formatTirCommand(`firewall update ${item.id} --admin-source <your-ip>`)}\`.`
    : undefined;
}

function passwordShownError(id: number, cause?: AppError): AppError {
  const message = `The admin password of firewall ${id} was already shown.`;
  return cause === undefined
    ? new CliError(message, {
        code: 'TIR_FIREWALL_PASSWORD_SHOWN',
        exitCode: EXIT_CODES.general,
        suggestion: PASSWORD_SHOWN_SUGGESTION
      })
    : rebuildError(cause, {
        code: 'TIR_FIREWALL_PASSWORD_SHOWN',
        message,
        suggestion: PASSWORD_SHOWN_SUGGESTION
      });
}

// The firewall texts worth a clearer next step; every other error passes
// through with the API's own customer-facing text.
function explainError(error: unknown, id?: number): unknown {
  if (!(error instanceof AppError) || isOutcomeUnknown(error)) {
    return error;
  }
  const text = `${error.message}\n${tirApiText(error)}`;
  const status = error.httpStatus;
  if (status === 404 && id !== undefined && /firewall not found/i.test(text)) {
    return rebuildError(error, {
      code: 'TIR_NOT_FOUND',
      message: `Firewall ${id} was not found.`,
      suggestion: `Run \`${formatTirCommand('firewall list')}\` to see the firewalls in this project and location.`
    });
  }
  if (status === 409 && id !== undefined && /already shown/i.test(text)) {
    return passwordShownError(id, error);
  }
  const hint = [
    [/plan not found/i, 'firewall plan list', '--plan-id'],
    [/VPC not found/i, 'vpc list', '--vpc-id'],
    [
      /Reserve IP does not exist here or is already in use/i,
      'reserved-ip list',
      '--reserved-ip-id'
    ]
  ].find(([pattern]) => (pattern as RegExp).test(text));
  return hint === undefined
    ? error
    : rebuildError(error, {
        code: error.code,
        suggestion: `Pick one from \`${formatTirCommand(hint[1] as string)}\` for ${hint[2] as string}.`
      });
}

async function readFirewall(
  client: TirFirewallClient,
  id: number
): Promise<TirFirewallItem> {
  try {
    return toFirewallItem(await client.getFirewall(id));
  } catch (error: unknown) {
    throw explainError(error, id);
  }
}

async function readPorts(
  client: TirFirewallClient,
  id: number
): Promise<TirFirewallPorts> {
  let ports: TirFirewallApiPorts | null;
  try {
    ports = await client.listPublishedPorts(id);
  } catch (error: unknown) {
    throw explainError(error, id);
  }
  if (ports === null) {
    throw new CliError(`Firewall ${id} has no public IP to publish ports on.`, {
      code: 'TIR_FIREWALL_NO_PUBLIC_IP',
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`firewall get ${id}`)}\`.`
    });
  }
  return toPorts(ports);
}

// The API takes the whole list. Read, change, write: a change made
// elsewhere between the read and the write is lost, as in the console.
async function writePorts(
  client: TirFirewallClient,
  id: number,
  ports: TirFirewallPorts['ports']
): Promise<TirFirewallPorts> {
  let written: TirFirewallApiPorts | null;
  try {
    written = await client.setPublishedPorts(
      id,
      ports.map((item) => ({
        port: item.port,
        protocol: item.protocol.toUpperCase()
      }))
    );
  } catch (error: unknown) {
    throw explainError(error, id);
  }
  return written === null ? { ip: '', ports: [] } : toPorts(written);
}

function toPorts(ports: TirFirewallApiPorts): TirFirewallPorts {
  return {
    ip: ports.ip,
    ports: ports.ports.map((item) => ({
      port: item.port,
      protocol: item.protocol.toLowerCase() === 'udp' ? 'udp' : 'tcp'
    }))
  };
}

// eslint-disable-next-line eslint/complexity
export function toFirewallItem(firewall: TirFirewallApiItem): TirFirewallItem {
  const access = firewall.admin_access ?? {};
  const plan = firewall.plan ?? null;
  const published = firewall.published_ports ?? null;
  return {
    admin_access: {
      allowed_sources: access.allowed_sources ?? [],
      password_available: access.password_available === true,
      public: access.public === true,
      url: access.url ?? null,
      username: access.username ?? null
    },
    created_at: firewall.created_at ?? null,
    created_by: firewall.created_by ?? null,
    egress_ip: firewall.egress_ip ?? null,
    failure_reason: firewall.failure_reason ?? null,
    fortios_version: firewall.image_version ?? null,
    id: firewall.id,
    location: firewall.location ?? null,
    memory_gb: firewall.memory_gb ?? null,
    name: firewall.name,
    plan:
      plan === null
        ? null
        : {
            currency: plan.currency ?? null,
            hourly_price: plan.unit_price ?? null,
            name: plan.name,
            plan_id: plan.sku_item_price_id,
            protection: plan.service_package ?? null
          },
    public_ip: firewall.public_ip ?? null,
    published_ports: published === null ? null : toPorts(published).ports,
    stage:
      firewall.stage === undefined ||
      firewall.stage === null ||
      firewall.stage === ''
        ? null
        : firewall.stage,
    status: toTirStatus(firewall.status),
    vcpu: firewall.cpu ?? null,
    vpc_id: firewall.vpc_id ?? null
  };
}

function readTimeout(options: TirFirewallWaitOptions): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout)
    : undefined;
}

function assertFirewallId(value: string): number {
  return normalizePositiveId(value, 'Firewall ID', '<firewallId>');
}

function usage(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

function assertName(value: string): string {
  const name = value.trim();
  if (!NAME_PATTERN.test(name)) {
    throw usage(
      `Firewall name "${name}" is not allowed.`,
      'Use 1-32 lowercase letters, digits and dashes, starting and ending with a letter or digit.'
    );
  }
  return name;
}

function assertPort(value: string): number {
  const text = value.trim();
  const port = /^\d{1,5}$/.test(text) ? Number(text) : Number.NaN;
  if (!(port >= 1 && port <= 65535)) {
    throw usage(
      `Port "${text}" is not allowed.`,
      'Pass --port with a number from 1 to 65535.'
    );
  }
  if (ADMIN_PORTS.includes(port)) {
    throw usage(
      `Port ${port} is reserved for the FortiGate's admin access.`,
      `Pick a port other than ${ADMIN_PORTS.join(' and ')}.`
    );
  }
  return port;
}

function portLabel(port: number, protocol: string): string {
  return `${port}/${protocol.toUpperCase()}`;
}

// --admin-source values as the API stores them: IPv4 networks such as
// 203.0.113.4/32, without repeats. --no-admin-source is an empty list.
export function readAdminSources(
  option: TirFirewallAdminSourceOption
): string[] | undefined {
  if (option === undefined) {
    return undefined;
  }
  if (option === false) {
    return [];
  }
  const sources = [...new Set(option.map(normalizeAdminSource))];
  if (sources.length > MAX_ADMIN_SOURCES) {
    throw usage(
      `At most ${MAX_ADMIN_SOURCES} allowed sources.`,
      'Pass fewer --admin-source values, or a wider range that covers them.'
    );
  }
  return sources;
}

function normalizeAdminSource(value: string): string {
  const text = value.trim();
  const [address = '', prefixText, extra] = text.split('/');
  const prefix =
    prefixText === undefined
      ? 32
      : /^\d{1,2}$/.test(prefixText)
        ? Number(prefixText)
        : Number.NaN;
  if (extra !== undefined || !isIPv4(address) || !(prefix <= 32)) {
    throw usage(
      `"${text}" is not an IPv4 address or CIDR.`,
      'Pass --admin-source like 203.0.113.4 or 203.0.113.0/24.'
    );
  }
  // Any address with /0 is the whole internet, so only the plain spelling of
  // it is taken; 203.0.113.4/0 is a slip for /32 or /30. The console does this.
  if (prefix === 0 && address !== '0.0.0.0') {
    throw usage(
      `${text} would allow anyone.`,
      `Use 0.0.0.0/0 to allow anyone, or ${address} for that one address.`
    );
  }
  if (prefix > 0 && prefix < MIN_ADMIN_SOURCE_PREFIX) {
    throw usage(
      `${text} is too broad.`,
      `Use a /${MIN_ADMIN_SOURCE_PREFIX} or narrower range, or 0.0.0.0/0 to allow anyone.`
    );
  }
  const number = address
    .split('.')
    .reduce((total, part) => total * 256 + Number(part), 0);
  const size = 2 ** (32 - prefix);
  const network = Math.floor(number / size) * size;
  const octets = [24, 16, 8, 0].map((shift) =>
    String(Math.floor(network / 2 ** shift) % 256)
  );
  return `${octets.join('.')}/${prefix}`;
}
