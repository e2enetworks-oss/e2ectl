import { isIPv4 } from 'node:net';

import { confirmByTypingUnlessForced } from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { afterWrite, formatTirCommand } from '../api.js';
import type { TirSecurityGroupClient } from './client.js';
import type {
  TirSecurityGroupApiItem,
  TirSecurityGroupAttachment,
  TirSecurityGroupContextOptions,
  TirSecurityGroupCreateCommandResult,
  TirSecurityGroupCreateOptions,
  TirSecurityGroupDeleteCommandResult,
  TirSecurityGroupDeleteOptions,
  TirSecurityGroupDetailItem,
  TirSecurityGroupGetCommandResult,
  TirSecurityGroupItem,
  TirSecurityGroupListCommandResult,
  TirSecurityGroupRuleInput,
  TirSecurityGroupUpdateCommandResult,
  TirSecurityGroupUpdateOptions,
  TirSecurityGroupUpdateRequest,
  TirSshGroup
} from './types.js';

const NAME_PATTERN = /^[A-Za-z0-9_-]{1,255}$/;
const MAX_DESCRIPTION_LENGTH = 500;
const RULE_TYPES = ['inbound', 'outbound'];
const PROTOCOL_TYPES = ['AllTraffic', 'CustomTCP', 'CustomUDP', 'SSH'];
const NETWORK_TYPES = ['any', 'manual'];
const RULE_FIELDS = [
  'cidr_ip',
  'cidr_subnet',
  'description',
  'network_type',
  'ports',
  'protocol_type',
  'rule_type'
];
// Keys a rule from `get --json` carries that the API sets itself; a rules
// file copied from that output may keep them.
const READ_ONLY_RULE_FIELDS = ['id', 'protocol'];
const RULES_SAVED_WARNING =
  'Rules saved; attached resources update in the background.';

export interface TirSecurityGroupServiceDependencies {
  confirm(message: string): Promise<boolean>;
  prompt(message: string): Promise<string>;
  createTirSecurityGroupClient(
    credentials: ResolvedTirCredentials
  ): TirSecurityGroupClient;
  isInteractive: boolean;
  readText(path: string, flag: string): Promise<string>;
  store: CredentialResolutionStore;
}

export class TirSecurityGroupService {
  constructor(
    private readonly dependencies: TirSecurityGroupServiceDependencies
  ) {}

  async list(
    options: TirSecurityGroupContextOptions
  ): Promise<TirSecurityGroupListCommandResult> {
    const client = await this.createClient(options);

    return {
      action: 'list',
      items: (await client.listSecurityGroups()).map(toTirSecurityGroupItem)
    };
  }

  async get(
    securityGroupId: string,
    options: TirSecurityGroupContextOptions
  ): Promise<TirSecurityGroupGetCommandResult> {
    const id = normalizeSecurityGroupId(securityGroupId);
    const client = await this.createClient(options);

    return { action: 'get', item: await readGroup(client, id) };
  }

  async create(
    options: TirSecurityGroupCreateOptions
  ): Promise<TirSecurityGroupCreateCommandResult> {
    const name = normalizeName(options.name);
    const description = normalizeDescription(options.description) ?? '';
    const rules = await this.readRules(options.rulesFile);
    const client = await this.createClient(options);

    let created: TirSecurityGroupApiItem;
    try {
      created = await client.createSecurityGroup({ description, name, rules });
    } catch (error: unknown) {
      throw explainNameTaken(error, name);
    }

    return {
      action: 'create',
      items: [toTirSecurityGroupDetailItem(created)],
      waited: false
    };
  }

  async update(
    securityGroupId: string,
    options: TirSecurityGroupUpdateOptions
  ): Promise<TirSecurityGroupUpdateCommandResult> {
    const id = normalizeSecurityGroupId(securityGroupId);
    const name =
      options.name === undefined ? undefined : normalizeName(options.name);
    const description = normalizeDescription(options.description);
    if (
      name === undefined &&
      description === undefined &&
      options.rulesFile === undefined
    ) {
      throw new CliError('Nothing to update.', {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass --name, --description or --rules-file.'
      });
    }
    const rules =
      options.rulesFile === undefined
        ? undefined
        : await this.readRules(options.rulesFile);
    const client = await this.createClient(options);
    const current = await readGroup(client, id);
    assertNotDefault(current, 'changed');

    const change = await nameAndDescriptionChange(client, current, {
      description,
      name
    });

    if (Object.keys(change).length === 0 && rules === undefined) {
      return {
        action: 'update',
        changed: false,
        item: current,
        security_group_id: id,
        waited: false
      };
    }

    // Rules first: they are the likelier refusal, and a refused rules write
    // must not leave a silent rename behind. Once either write goes through,
    // everything after it must name the id and never exit 5.
    const rulesChange = rules !== undefined;
    if (rulesChange) {
      await client.replaceRules(id, rules);
    } else {
      await client.updateSecurityGroup(id, change);
    }

    const item = await afterWrite(id, async () => {
      if (rulesChange && Object.keys(change).length > 0) {
        await client.updateSecurityGroup(id, change);
      }
      return await readGroup(client, id);
    });

    return {
      action: 'update',
      changed: true,
      item,
      security_group_id: id,
      waited: false,
      ...(rules === undefined ? {} : { warnings: [RULES_SAVED_WARNING] })
    };
  }

  async delete(
    securityGroupId: string,
    options: TirSecurityGroupDeleteOptions
  ): Promise<TirSecurityGroupDeleteCommandResult> {
    const id = normalizeSecurityGroupId(securityGroupId);
    const client = await this.createClient(options);
    const group = await readGroup(client, id);
    assertNotDefault(group, 'deleted');

    const attached =
      group.attached.length === 0
        ? ''
        : ` It is attached to ${group.attached.map(describeAttachment).join(', ')}.`;
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete security group ${id} (${group.name})?${attached}`,
      'security group name',
      group.name
    );
    if (!confirmed) {
      return deleteResult(id, true);
    }

    try {
      await client.deleteSecurityGroup(id);
    } catch (error: unknown) {
      throw explainDeleteRefusal(error, id);
    }

    return deleteResult(id, false);
  }

  private async createClient(
    options: TirSecurityGroupContextOptions
  ): Promise<TirSecurityGroupClient> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );

    return this.dependencies.createTirSecurityGroupClient(credentials);
  }

  private async readRules(
    rulesFile: string
  ): Promise<TirSecurityGroupRuleInput[]> {
    const path = normalizeRequiredString(
      rulesFile,
      'Rules file',
      '--rules-file'
    );
    return parseRulesFile(
      await this.dependencies.readText(path, '--rules-file')
    );
  }
}

// The name and description fields that differ from the group now. A new name is
// checked here.
async function nameAndDescriptionChange(
  client: TirSecurityGroupClient,
  current: TirSecurityGroupDetailItem,
  wanted: { description: string | undefined; name: string | undefined }
): Promise<TirSecurityGroupUpdateRequest> {
  const change: TirSecurityGroupUpdateRequest = {};
  if (wanted.name !== undefined && wanted.name !== current.name) {
    const taken = (await client.listSecurityGroups()).some(
      (group) => group.id !== current.id && group.name === wanted.name
    );
    if (taken) {
      throw nameTakenError(wanted.name);
    }
    change.name = wanted.name;
  }
  if (
    wanted.description !== undefined &&
    wanted.description !== current.description
  ) {
    change.description = wanted.description;
  }
  return change;
}

// The project's SSH group, which compute creates use when keys are given
// and no group is. Undefined when the project has none: making it is best
// effort on the platform side.
export async function findSshGroup(
  client: TirSecurityGroupClient
): Promise<TirSshGroup | undefined> {
  const group = (await client.listSecurityGroups()).find(
    (candidate) => candidate.is_ssh_security_group
  );
  return group === undefined
    ? undefined
    : {
        ...toTirSecurityGroupItem(group),
        is_ssh_port_enabled: group.is_ssh_port_enabled !== false
      };
}

// The group a compute create with SSH keys uses: the one given, or else the
// project's SSH group. Warns when the group does not open port 22.
export async function chooseSshSecurityGroup(
  client: TirSecurityGroupClient,
  id: number | undefined
): Promise<{ defaulted: boolean; id: number; warning: string | undefined }> {
  const closed =
    'does not open port 22, so SSH will not connect until it does.';
  if (id !== undefined) {
    const opensSsh =
      (await client.getSecurityGroup(id)).is_ssh_port_enabled !== false;
    return {
      defaulted: false,
      id,
      warning: opensSsh ? undefined : `Security group ${id} ${closed}`
    };
  }
  const group = await findSshGroup(client);
  if (group === undefined) {
    throw new CliError(
      'This project has no SSH security group to use with --ssh-key-id.',
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass --security-group-id <id>; run \`${formatTirCommand('security-group list')}\`.`
      }
    );
  }
  const using = `Using security group ${group.id} (${group.name}), the project's SSH group.`;
  return {
    defaulted: true,
    id: group.id,
    warning: group.is_ssh_port_enabled ? using : `${using} It ${closed}`
  };
}

// Checks a rules file the way the API does, so a mistake is named by rule
// number before anything is sent.
export function parseRulesFile(text: string): TirSecurityGroupRuleInput[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw rulesError('The rules file is not valid JSON.');
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw rulesError('The rules file must be a JSON array of rules.');
  }

  const rules = value.map((rule, index) => parseRule(rule, index + 1));
  const ruleTypes = new Set(rules.map((rule) => rule.rule_type));
  if (!ruleTypes.has('inbound') || !ruleTypes.has('outbound')) {
    throw rulesError('Give at least one inbound and one outbound rule.');
  }
  return rules;
}

type RuleFailure = (message: string) => CliError;

function parseRule(value: unknown, number: number): TirSecurityGroupRuleInput {
  const fail: RuleFailure = (message) =>
    rulesError(`Rule ${number}: ${message}`);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw fail('each rule must be a JSON object.');
  }

  const rule = value as Record<string, unknown>;
  const unknownField = Object.keys(rule).find(
    (key) => !RULE_FIELDS.includes(key) && !READ_ONLY_RULE_FIELDS.includes(key)
  );
  if (unknownField !== undefined) {
    throw fail(
      `unknown field "${unknownField}". Use ${RULE_FIELDS.join(', ')}.`
    );
  }

  const ruleType = pickChoice(rule.rule_type, RULE_TYPES, () =>
    fail('rule_type must be inbound or outbound.')
  );
  const protocolType = pickChoice(rule.protocol_type, PROTOCOL_TYPES, () =>
    fail(`protocol_type must be one of ${PROTOCOL_TYPES.join(', ')}.`)
  );
  if (ruleType === 'inbound' && protocolType === 'AllTraffic') {
    throw fail('an inbound rule cannot allow AllTraffic.');
  }
  // SSH may leave ports out (the API sets 22); AllTraffic has none.
  const ports = parsePorts(rule.ports, fail);
  if (
    (protocolType === 'CustomTCP' || protocolType === 'CustomUDP') &&
    (ports.ports ?? []).length === 0
  ) {
    throw fail('ports needs at least one port: 22, 80, 443 or 1024-65535.');
  }

  return {
    ...parseNetwork(rule, fail),
    ...ports,
    ...parseDescription(rule.description, fail),
    protocol_type: protocolType,
    rule_type: ruleType
  };
}

function pickChoice(
  value: unknown,
  choices: string[],
  fail: () => CliError
): string {
  if (typeof value !== 'string' || !choices.includes(value)) {
    throw fail();
  }
  return value;
}

function parsePorts(
  value: unknown,
  fail: RuleFailure
): Pick<TirSecurityGroupRuleInput, 'ports'> {
  if (value === undefined || value === null) {
    return {};
  }
  if (!Array.isArray(value) || !value.every(isAllowedPort)) {
    throw fail('ports must be a list of 22, 80, 443 or 1024-65535.');
  }
  return { ports: value };
}

// Where traffic may come from or go to: anywhere, or one address (manual,
// with cidr_ip). cidr_subnet is left out or 32; the API refuses null.
function parseNetwork(
  rule: Record<string, unknown>,
  fail: RuleFailure
): Pick<TirSecurityGroupRuleInput, 'cidr_ip' | 'cidr_subnet' | 'network_type'> {
  if (rule.network_type === 'vpc') {
    throw fail(
      'network_type vpc rules can only be written in the console, and --rules-file replaces every rule; change this group there.'
    );
  }
  const networkType = pickChoice(
    rule.network_type ?? 'any',
    NETWORK_TYPES,
    () => fail('network_type must be any or manual.')
  );
  const cidrIp = rule.cidr_ip ?? undefined;
  // The API makes it a /32, so only an IPv4 address is meaningful.
  if (cidrIp !== undefined && (typeof cidrIp !== 'string' || !isIPv4(cidrIp))) {
    throw fail('cidr_ip must be an IPv4 address such as 203.0.113.7.');
  }
  if (networkType === 'manual' && cidrIp === undefined) {
    throw fail('cidr_ip is required when network_type is manual.');
  }
  if (rule.cidr_subnet !== undefined && rule.cidr_subnet !== 32) {
    throw fail('cidr_subnet must be 32, or left out.');
  }

  return {
    network_type: networkType,
    ...(cidrIp === undefined ? {} : { cidr_ip: cidrIp }),
    ...(rule.cidr_subnet === undefined ? {} : { cidr_subnet: 32 })
  };
}

function parseDescription(
  value: unknown,
  fail: RuleFailure
): Pick<TirSecurityGroupRuleInput, 'description'> {
  if (value === undefined || value === null) {
    return {};
  }
  if (typeof value !== 'string') {
    throw fail('description must be text.');
  }
  return { description: value };
}

function isAllowedPort(port: unknown): port is number {
  return (
    Number.isInteger(port) &&
    ((port as number) === 22 ||
      (port as number) === 80 ||
      (port as number) === 443 ||
      ((port as number) >= 1024 && (port as number) <= 65535))
  );
}

function rulesError(message: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion:
      'Fix the rules file. Each rule needs rule_type and protocol_type; see the TIR guide for an example.'
  });
}

async function readGroup(
  client: TirSecurityGroupClient,
  id: number
): Promise<TirSecurityGroupDetailItem> {
  try {
    return toTirSecurityGroupDetailItem(await client.getSecurityGroup(id));
  } catch (error: unknown) {
    if (error instanceof AppError && error.httpStatus === 404) {
      throw new CliError(`Security group ${id} was not found.`, {
        cause: error,
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`${formatTirCommand('security-group list')}\` to see the groups in this project and location.`
      });
    }
    throw error;
  }
}

function assertNotDefault(
  group: TirSecurityGroupDetailItem,
  verb: string
): void {
  if (!group.default) {
    return;
  }

  throw new CliError(
    `Security group ${group.id} is the project's default SSH group. It cannot be ${verb}.`,
    {
      code: 'TIR_SECURITY_GROUP_DEFAULT',
      exitCode: EXIT_CODES.general,
      suggestion: `Create your own group with \`${formatTirCommand('security-group create')}\`.`
    }
  );
}

function explainNameTaken(error: unknown, name: string): unknown {
  if (
    error instanceof AppError &&
    error.httpStatus === 400 &&
    typeof error.apiErrors === 'object' &&
    error.apiErrors !== null &&
    'name' in error.apiErrors
  ) {
    return nameTakenError(name, error);
  }
  return error;
}

function nameTakenError(name: string, cause?: AppError): CliError {
  return new CliError(`A security group named "${name}" already exists here.`, {
    cause,
    code: 'TIR_SECURITY_GROUP_NAME_TAKEN',
    exitCode: EXIT_CODES.general,
    suggestion: 'Pick another --name.'
  });
}

function explainDeleteRefusal(error: unknown, id: number): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  const apiText = typeof error.apiErrors === 'string' ? error.apiErrors : '';
  if (error.httpStatus === 400 && /only one attached/i.test(apiText)) {
    return new CliError(
      `Security group ${id} is the only group on a resource with SSH enabled.`,
      {
        cause: error,
        code: 'TIR_SECURITY_GROUP_IN_USE',
        exitCode: EXIT_CODES.general,
        suggestion:
          'Attach another security group to that resource first, or remove its SSH keys.'
      }
    );
  }
  return error;
}

function toTirSecurityGroupItem(
  group: TirSecurityGroupApiItem
): TirSecurityGroupItem {
  const rules = group.rules ?? [];
  const services = group.attached_services ?? {};
  const attached: TirSecurityGroupAttachment[] = [
    ...(services.notebook ?? []).map((row) =>
      toAttachment(row, row.kind === 'vm' ? 'vm' : 'container')
    ),
    ...(services.inference_service ?? []).map((row) =>
      toAttachment(row, 'inference')
    ),
    ...(services.distributed_job ?? []).map((row) => toAttachment(row, 'job')),
    ...(services.distributed_job_v2 ?? []).map((row) =>
      toAttachment(row, 'training-cluster')
    )
  ];

  return {
    attached,
    created_at: group.created_at,
    default: group.is_ssh_security_group,
    description: group.description ?? '',
    id: group.id,
    inbound_rule_count:
      group.inbound_rules_count ??
      rules.filter((rule) => rule.rule_type === 'inbound').length,
    name: group.name,
    outbound_rule_count:
      group.outbound_rules_count ??
      rules.filter((rule) => rule.rule_type === 'outbound').length
  };
}

function toTirSecurityGroupDetailItem(
  group: TirSecurityGroupApiItem
): TirSecurityGroupDetailItem {
  return {
    ...toTirSecurityGroupItem(group),
    rules: (group.rules ?? []).map((rule) => ({
      cidr_ip: rule.cidr_ip,
      cidr_subnet: rule.cidr_subnet,
      description: rule.description,
      id: rule.id,
      network_type: rule.network_type,
      ports: rule.ports ?? [],
      protocol: rule.protocol,
      protocol_type: rule.protocol_type,
      rule_type: rule.rule_type
    }))
  };
}

function toAttachment(
  row: { id: number; name?: string },
  type: string
): TirSecurityGroupAttachment {
  return { id: row.id, name: row.name ?? '', type };
}

function describeAttachment(attachment: TirSecurityGroupAttachment): string {
  return `${attachment.type} ${attachment.id} (${attachment.name})`;
}

function deleteResult(
  id: number,
  cancelled: boolean
): TirSecurityGroupDeleteCommandResult {
  return {
    action: 'delete',
    cancelled,
    security_group_id: id,
    waited: false
  };
}

function normalizeName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (!NAME_PATTERN.test(name)) {
    throw new CliError(
      'Security group names use letters, digits, - and _ only.',
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass a --name of up to 255 letters, digits, - and _.'
      }
    );
  }
  return name;
}

function normalizeDescription(value: string | undefined): string | undefined {
  // An empty --description clears it.
  const description = value?.trim();
  if (
    description !== undefined &&
    description.length > MAX_DESCRIPTION_LENGTH
  ) {
    throw new CliError(
      `The description can be at most ${MAX_DESCRIPTION_LENGTH} characters.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass a shorter --description.'
      }
    );
  }
  return description;
}

function normalizeSecurityGroupId(value: string): number {
  return normalizePositiveId(value, 'Security group ID', '<securityGroupId>');
}
