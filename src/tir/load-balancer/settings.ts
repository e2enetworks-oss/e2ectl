// Flag parsing for load balancers, backend groups and rules: every check
// that needs no API call, and the request bodies built from the flags.
import { normalizePositiveId } from '../../core/normalize.js';
import { parseWaitTimeout } from '../../core/waiter.js';
import { toTirStatus } from '../api.js';
import { usageError } from './errors.js';
import { ALGORITHM_TO_API } from './mappers.js';
import type {
  TirLoadBalancerApiCondition,
  TirLoadBalancerApiForward,
  TirLoadBalancerApiHealthCheck,
  TirLoadBalancerApiMatch,
  TirLoadBalancerGroupOptions,
  TirLoadBalancerRuleOptions
} from './types.js';

export const NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
export const MAX_NAME_LENGTH = 50;
export const GROUP_PROTOCOLS = ['http', 'https', 'grpc'];
export const HEALTH_PROTOCOLS = ['tcp', 'http', 'grpc'];
export const ALGORITHMS = Object.keys(ALGORITHM_TO_API);
export const PATH_TYPES = ['prefix', 'exact', 'regex'];
export const HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'TRACE',
  'CONNECT'
];
const MAX_WEIGHT = 1000;
const MAX_PORT = 65535;
const LIST_STATUSES = [
  'initializing',
  'running',
  'stopped',
  'failed',
  'done',
  'deleting',
  'updating',
  'active',
  'error'
];
const DOMAIN_PATTERN =
  /^(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,63}$/;
const PLATFORM_DOMAIN = /(?:^|\.)e2enetworks\.net$/;

// The console's defaults for a new group.
export const GROUP_DEFAULTS = {
  healthyThreshold: 2,
  interval: 10,
  path: '/',
  port: 80,
  requestTimeout: 300,
  retryAttempts: 0,
  statusCodes: [200],
  timeout: 3,
  unhealthyThreshold: 3
};

export function wholeNumber(
  value: string,
  flag: string,
  min: number,
  max = Number.MAX_SAFE_INTEGER
): number {
  const text = value.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (parsed >= min && parsed <= max) {
    return parsed;
  }
  throw usageError(
    `${flag} must be a whole number from ${min}${max === Number.MAX_SAFE_INTEGER ? ' up' : ` to ${max}`}.`,
    `Pass ${flag} with a whole number from ${min}${max === Number.MAX_SAFE_INTEGER ? ' up' : ` to ${max}`}.`
  );
}

export function optionalNumber(
  value: string | undefined,
  flag: string,
  min: number,
  max?: number
): number | undefined {
  return value === undefined ? undefined : wholeNumber(value, flag, min, max);
}

// A load balancer name, as the console allows it.
export function normalizeName(value: string): string {
  const name = value.trim();
  if (!NAME_PATTERN.test(name) || name.length > MAX_NAME_LENGTH) {
    throw usageError(
      `Load balancer name "${value}" is not valid.`,
      `Use up to ${MAX_NAME_LENGTH} lowercase letters, digits and hyphens, starting with a letter.`
    );
  }
  return name;
}

export function requiredText(
  value: string | undefined,
  flag: string,
  max = 255
): string {
  const text = value?.trim() ?? '';
  if (text === '' || text.length > max) {
    throw usageError(
      `${flag} must be 1 to ${max} characters.`,
      `Pass ${flag} with a name.`
    );
  }
  return text;
}

export function normalizeLoadBalancerId(value: string): number {
  return normalizePositiveId(value, 'Load balancer ID', '<loadBalancerId>');
}

export function normalizeGroupId(value: string): number {
  return normalizePositiveId(value, 'Backend group ID', '<backendGroupId>');
}

export function normalizeRuleId(value: string): number {
  return normalizePositiveId(value, 'Rule ID', '<ruleId>');
}

export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])])
    );
  }
  return value;
}

export function frontendProtocols(values: string[] | undefined): string[] {
  const protocols: string[] = [];
  for (const value of values ?? ['https']) {
    const protocol = value.trim().toUpperCase();
    if (protocol !== 'HTTP' && protocol !== 'HTTPS') {
      throw usageError(
        '--protocol must be http or https.',
        'Pass --protocol https, --protocol http, or both.'
      );
    }
    if (!protocols.includes(protocol)) {
      protocols.push(protocol);
    }
  }
  return protocols;
}

export function listStatus(value: string): string {
  const status = toTirStatus(value);
  if (!LIST_STATUSES.includes(status)) {
    throw usageError(
      `"${value}" is not a load balancer status.`,
      `Pass --status with ${LIST_STATUSES.join(', ')}.`
    );
  }
  return status;
}

export function normalizeDomain(value: string): string {
  const domain = value.trim().toLowerCase().replace(/\.$/, '');
  if (PLATFORM_DOMAIN.test(domain)) {
    throw usageError(
      'The E2E address is already served; a custom domain is your own.',
      'Pass a domain you own, such as api.example.com.'
    );
  }
  if (!DOMAIN_PATTERN.test(domain)) {
    throw usageError(
      `"${value}" is not a domain name.`,
      'Pass a domain you own, such as api.example.com.'
    );
  }
  return domain;
}

export function readTimeout(
  options: { wait?: boolean; waitTimeout: string },
  fallback: string
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout || fallback)
    : undefined;
}

// ---------------------------------------------------------------------------
// Backend groups.
// ---------------------------------------------------------------------------

export type MemberKind = 'autoscale' | 'inference' | 'vm';

export interface MemberFlag {
  id: number;
  // Left out when not given: the member takes the group port.
  port: number | undefined;
  weight: number;
}

export interface MemberFlags {
  flag: string;
  kind: MemberKind;
  label: string;
  members: MemberFlag[];
}

const MEMBER_FLAGS: {
  flag: string;
  key: keyof TirLoadBalancerGroupOptions;
  kind: MemberKind;
  label: string;
}[] = [
  { flag: '--vm-id', key: 'vmId', kind: 'vm', label: 'VM ID' },
  {
    flag: '--endpoint-id',
    key: 'endpointId',
    kind: 'inference',
    label: 'Model endpoint ID'
  },
  {
    flag: '--autoscale-group-id',
    key: 'autoscaleGroupId',
    kind: 'autoscale',
    label: 'Auto Scaling Group ID'
  }
];

// The one member kind a command names, or undefined when it names none.
export function parseMembers(
  options: TirLoadBalancerGroupOptions
): MemberFlags | undefined {
  const given = MEMBER_FLAGS.filter((entry) => {
    const values = options[entry.key] as string[] | undefined;
    return values !== undefined && values.length > 0;
  });
  if (given.length > 1) {
    throw usageError(
      'A backend group holds one kind of backend.',
      'Pass only one of --vm-id, --endpoint-id or --autoscale-group-id.'
    );
  }
  const entry = given[0];
  if (entry === undefined) {
    return undefined;
  }
  const values = options[entry.key] as string[];
  const members = values.map((value) => parseMember(value, entry));
  return { flag: entry.flag, kind: entry.kind, label: entry.label, members };
}

// A member with no port uses the group port, so 501 and 501:<group port>
// are the same backend; the API refuses a backend twice on one port.
export function assertDistinctMembers(
  given: MemberFlags,
  groupPort: number
): void {
  const seen = new Set<string>();
  for (const member of given.members) {
    const key = `${member.id}:${member.port ?? groupPort}`;
    if (seen.has(key)) {
      throw usageError(
        `${given.label} ${member.id} is given more than once on the same port.`,
        `Pass each ${given.flag} once per port.`
      );
    }
    seen.add(key);
  }
}

function parseMember(
  value: string,
  entry: { flag: string; label: string }
): MemberFlag {
  const parts = value.split(':');
  if (parts.length > 3) {
    throw usageError(
      `${entry.flag} "${value}" is not <id>[:port[:weight]].`,
      `Pass ${entry.flag} like 501, 501:8080 or 501:8080:2.`
    );
  }
  const [id = '', port, weight] = parts;
  return {
    id: normalizePositiveId(id, entry.label, entry.flag),
    port:
      port === undefined || port === ''
        ? undefined
        : wholeNumber(port, `The port in ${entry.flag}`, 1, MAX_PORT),
    weight:
      weight === undefined
        ? 1
        : wholeNumber(weight, `The weight in ${entry.flag}`, 0)
  };
}

export function groupProtocol(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const protocol = value.trim().toLowerCase();
  if (!GROUP_PROTOCOLS.includes(protocol)) {
    throw usageError(
      `--protocol must be one of ${GROUP_PROTOCOLS.join(', ')}.`,
      'Pass --protocol http, https or grpc.'
    );
  }
  return protocol.toUpperCase();
}

export function algorithm(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const api = ALGORITHM_TO_API[value.trim().toLowerCase()];
  if (api === undefined) {
    throw usageError(
      `--algorithm must be one of ${ALGORITHMS.join(', ')}.`,
      'Pass --algorithm round-robin, least-connection or source-ip-hash.'
    );
  }
  return api;
}

// The full health check to send: every flag given, and the rest from the
// group's current check (or the console defaults for a new group).
// eslint-disable-next-line eslint/complexity
export function buildHealthCheck(
  options: TirLoadBalancerGroupOptions,
  protocol: string,
  current: TirLoadBalancerApiHealthCheck | null | undefined
): Record<string, unknown> {
  const base = current ?? {};
  const allowed = protocol === 'GRPC' ? ['TCP', 'GRPC'] : ['TCP', 'HTTP'];
  const probe =
    options.healthCheckProtocol?.trim().toUpperCase() ??
    base.protocol?.toUpperCase() ??
    (protocol === 'GRPC' ? 'GRPC' : 'HTTP');
  if (!allowed.includes(probe)) {
    throw usageError(
      `A ${protocol === 'GRPC' ? 'gRPC' : 'HTTP or HTTPS'} group is checked with ${allowed.map((value) => value.toLowerCase()).join(' or ')}, not ${probe.toLowerCase()}.`,
      `Pass --health-check-protocol ${allowed.map((value) => value.toLowerCase()).join(' or ')}.`
    );
  }
  const http = probe === 'HTTP';
  if (
    !http &&
    (options.healthCheckPath !== undefined ||
      options.healthCheckStatusCodes !== undefined)
  ) {
    throw usageError(
      '--health-check-path and --health-check-status-codes apply to an http check only.',
      'Pass --health-check-protocol http with them, or leave them out.'
    );
  }
  const config: Record<string, unknown> = {
    healthy_threshold:
      optionalNumber(options.healthyThreshold, '--healthy-threshold', 1) ??
      base.healthy_threshold ??
      GROUP_DEFAULTS.healthyThreshold,
    interval_seconds:
      optionalNumber(
        options.healthCheckInterval,
        '--health-check-interval',
        1
      ) ??
      base.interval_seconds ??
      GROUP_DEFAULTS.interval,
    protocol: probe,
    timeout_seconds:
      optionalNumber(options.healthCheckTimeout, '--health-check-timeout', 1) ??
      base.timeout_seconds ??
      GROUP_DEFAULTS.timeout,
    unhealthy_threshold:
      optionalNumber(options.unhealthyThreshold, '--unhealthy-threshold', 1) ??
      base.unhealthy_threshold ??
      GROUP_DEFAULTS.unhealthyThreshold
  };
  if (http) {
    config.path = healthPath(options.healthCheckPath) ?? base.path ?? '/';
    config.expected_statuses =
      statusCodes(options.healthCheckStatusCodes) ??
      base.expected_statuses ??
      GROUP_DEFAULTS.statusCodes;
  }
  return config;
}

function healthPath(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const path = value.trim();
  if (!path.startsWith('/')) {
    throw usageError(
      '--health-check-path must start with /.',
      'Pass a path such as /healthz.'
    );
  }
  return path;
}

function statusCodes(value: string | undefined): number[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  const codes = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => wholeNumber(part, '--health-check-status-codes', 100, 599));
  if (codes.length === 0) {
    throw usageError(
      '--health-check-status-codes needs at least one code.',
      'Pass codes such as 200,204.'
    );
  }
  return [...new Set(codes)];
}

// ---------------------------------------------------------------------------
// Rules.
// ---------------------------------------------------------------------------

// --forward <group-id[:weight]>: one group gets 100; several without weights
// split 100 evenly, the remainder on the first; weights are all or none.
export function parseForwards(values: string[]): TirLoadBalancerApiForward[] {
  const parsed = values.map((value) => {
    const [id = '', weight, extra] = value.split(':');
    if (extra !== undefined) {
      throw usageError(
        `--forward "${value}" is not <group-id>[:weight].`,
        'Pass --forward like 7001 or 7001:90.'
      );
    }
    return {
      id: normalizePositiveId(id, 'Backend group ID', '--forward'),
      weight:
        weight === undefined
          ? undefined
          : wholeNumber(weight, 'The weight in --forward', 0, MAX_WEIGHT)
    };
  });
  const weighted = parsed.filter((entry) => entry.weight !== undefined);
  if (weighted.length !== 0 && weighted.length !== parsed.length) {
    throw usageError(
      'Give every --forward a weight, or none.',
      'Pass --forward 7002:90 --forward 7003:10, or --forward 7002 --forward 7003 for an even split.'
    );
  }
  const ids = parsed.map((entry) => entry.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) {
    throw usageError(
      `Backend group ${repeated} is forwarded to more than once.`,
      'Pass each backend group once with --forward.'
    );
  }
  const even = evenWeights(parsed.length);
  const forwards = parsed.map((entry, index) => ({
    target_group_id: entry.id,
    weight: entry.weight ?? even[index] ?? 0
  }));
  if (forwards.every((forward) => forward.weight === 0)) {
    throw usageError(
      'At least one --forward needs a weight above 0, or the rule drops traffic.',
      'Give one backend group a weight above 0.'
    );
  }
  return forwards;
}

function evenWeights(count: number): number[] {
  const base = Math.floor(100 / count);
  const remainder = 100 - base * count;
  return Array.from(
    { length: count },
    (_, index) => base + (index < remainder ? 1 : 0)
  );
}

// The match a rule's flags describe, merged into the current one: each
// condition kind given replaces that kind; the others are kept.
// eslint-disable-next-line eslint/complexity
export function buildMatch(
  options: TirLoadBalancerRuleOptions,
  current: TirLoadBalancerApiMatch
): TirLoadBalancerApiMatch {
  const conditionFlags = [
    options.path,
    options.pathType,
    options.method,
    options.header,
    options.headerRegex,
    options.headerPresent,
    options.queryParam,
    options.queryParamRegex
  ].some((value) => value !== undefined);
  if (options.clearConditions === true) {
    if (conditionFlags) {
      throw usageError(
        '--clear-conditions cannot be used with condition flags.',
        'Pass --clear-conditions alone for a catch-all rule.'
      );
    }
    return {};
  }
  const match: TirLoadBalancerApiMatch = { ...current };
  if (options.path !== undefined || options.pathType !== undefined) {
    const type = pathType(options.pathType ?? current.path?.type ?? 'prefix');
    const value = options.path?.trim() ?? current.path?.value ?? '';
    if (!value.startsWith('/')) {
      throw usageError(
        options.path === undefined
          ? '--path-type needs a --path.'
          : '--path must start with /.',
        'Pass --path like /api/v2.'
      );
    }
    match.path = { type, value };
  }
  if (options.method !== undefined) {
    delete match.method;
    match.methods = methods(options.method);
  }
  if (
    options.header !== undefined ||
    options.headerRegex !== undefined ||
    options.headerPresent !== undefined
  ) {
    match.headers = [
      ...conditions(options.header, '--header', 'Exact'),
      ...conditions(options.headerRegex, '--header-regex', 'RegularExpression'),
      ...(options.headerPresent ?? []).map((name) => ({
        name: conditionName(name, '--header-present'),
        type: 'Present',
        value: ''
      }))
    ];
  }
  if (
    options.queryParam !== undefined ||
    options.queryParamRegex !== undefined
  ) {
    match.query_params = [
      ...conditions(options.queryParam, '--query-param', 'Exact'),
      ...conditions(
        options.queryParamRegex,
        '--query-param-regex',
        'RegularExpression'
      )
    ];
  }
  return match;
}

function pathType(value: string): string {
  const type = value.trim().toLowerCase();
  if (!PATH_TYPES.includes(type)) {
    throw usageError(
      `--path-type must be one of ${PATH_TYPES.join(', ')}.`,
      'Pass --path-type prefix, exact or regex.'
    );
  }
  return type;
}

function methods(values: string[]): string[] {
  const result: string[] = [];
  for (const part of values.flatMap((value) => value.split(','))) {
    const method = part.trim().toUpperCase();
    if (method === '') {
      continue;
    }
    if (!HTTP_METHODS.includes(method)) {
      throw usageError(
        `"${part.trim()}" is not an HTTP method.`,
        `Pass --method with one of ${HTTP_METHODS.join(', ')}.`
      );
    }
    if (!result.includes(method)) {
      result.push(method);
    }
  }
  if (result.length === 0) {
    throw usageError('--method has no values.', 'Pass --method GET,POST.');
  }
  return result;
}

function conditions(
  values: string[] | undefined,
  flag: string,
  type: string
): TirLoadBalancerApiCondition[] {
  return (values ?? []).map((value) => {
    const index = value.indexOf('=');
    const name = index < 0 ? '' : value.slice(0, index);
    const text = index < 0 ? '' : value.slice(index + 1);
    if (text.trim() === '') {
      throw usageError(
        `${flag} "${value}" is not <name>=<value>.`,
        `Pass ${flag} like x-canary=true.`
      );
    }
    return { name: conditionName(name, flag), type, value: text };
  });
}

function conditionName(value: string, flag: string): string {
  const name = value.trim();
  if (name === '') {
    throw usageError(
      `${flag} needs a name.`,
      `Pass ${flag} with a header or query name.`
    );
  }
  return name;
}

export function priority(value: string | undefined): number | undefined {
  return optionalNumber(value, '--priority', 0);
}
