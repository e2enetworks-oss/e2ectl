import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES, isAppError } from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizePositiveIds,
  normalizeRequiredString
} from '../../core/normalize.js';
import { readTextInput } from '../../core/text-input.js';
import { hideSecretsIn } from '../../http/index.js';
import { afterWrite, formatTirCommand, rebuildError } from '../api.js';
import type { TirAlertClient } from './client.js';
import type {
  TirAlertApiItem,
  TirAlertContextOptions,
  TirAlertCreateCommandResult,
  TirAlertCreateOptions,
  TirAlertDeleteCommandResult,
  TirAlertDeleteOptions,
  TirAlertGetCommandResult,
  TirAlertGroupApiItem,
  TirAlertGroupCreateCommandResult,
  TirAlertGroupCreateOptions,
  TirAlertGroupGetCommandResult,
  TirAlertGroupItem,
  TirAlertGroupListCommandResult,
  TirAlertGroupRequest,
  TirAlertGroupTestCommandResult,
  TirAlertGroupTestOptions,
  TirAlertGroupUpdateCommandResult,
  TirAlertGroupUpdateOptions,
  TirAlertItem,
  TirAlertListCommandResult,
  TirAlertListOptions,
  TirAlertSlackConfig,
  TirAlertSlackOptions,
  TirAlertUpdateCommandResult,
  TirAlertUpdateOptions,
  TirAlertUpdateRequest
} from './types.js';

// CLI --resource-type -> the API's resource_type. An API type the CLI does not
// manage (weka, the retired distributed_job, ...) gets a neutral label, never
// the raw API name. gateway_service_l4 is an accepted input alias that the API
// stores as gateway_service.
export const API_RESOURCE_TYPES: Record<string, string> = {
  container: 'notebook',
  vm: 'vm',
  'training-cluster': 'distributed_job_v2',
  endpoint: 'inference_service',
  'load-balancer': 'gateway_service',
  'autoscale-group': 'autoscale_group',
  database: 'dbaas'
};

export const TIR_ALERT_RESOURCE_TYPES = Object.keys(API_RESOURCE_TYPES);

export const METRICS_BY_RESOURCE_TYPE: Record<string, readonly string[]> = {
  container: [
    'cpu',
    'memory',
    'disk_usage',
    'ephemeral_storage',
    'gpu_temperature',
    'gpu_power'
  ],
  vm: [
    'cpu',
    'memory',
    'gpu_temperature',
    'gpu_power',
    'network_bandwidth',
    'network_packet_rate',
    'storage_iops',
    'storage_throughput'
  ],
  'training-cluster': [
    'cpu',
    'memory',
    'gpu_temperature',
    'gpu_memory',
    'xid_error',
    'slurm_nodes_down',
    'slurm_jobs_pending',
    'slurm_jobs_failed',
    'slurm_jobs_node_failed'
  ],
  endpoint: ['cpu', 'memory', 'gpu_temperature', 'gpu_power'],
  'load-balancer': [
    'lb_error_rate',
    'lb_avg_response_time',
    'lb_health_percent',
    'lb_request_rate',
    'lb_active_connections',
    'lb_rate_limited',
    'lb_cert_expiry',
    'lb_capacity_utilization'
  ],
  'autoscale-group': ['cpu', 'memory', 'network_bandwidth', 'storage_iops'],
  database: ['cpu', 'memory', 'disk_usage', 'network_bandwidth', 'storage_iops']
};

// The --metric help, generated from the table so it cannot drift from it.
export const TIR_ALERT_METRIC_HELP = [
  'Metric.',
  ...Object.entries(METRICS_BY_RESOURCE_TYPE).map(
    ([resourceType, metrics]) => `${resourceType}: ${metrics.join(', ')}.`
  )
].join('\n');

// The API spells this metric "ephermal_storage".
const API_EPHEMERAL_STORAGE = 'ephermal_storage';

const PERCENT_METRICS = new Set([
  'cpu',
  'memory',
  'disk_usage',
  'ephemeral_storage',
  'gpu_memory'
]);

// The API sets the condition of these metrics itself.
const FIXED_CONDITION_METRICS = new Set(['xid_error', 'slurm_nodes_down']);

export const TIR_ALERT_OPERATORS = ['>', '<', '>=', '<=', '==', '!='];

const API_SEVERITIES: Record<string, string> = {
  critical: 'Critical',
  info: 'Info',
  warning: 'Warning'
};

export const TIR_ALERT_SEVERITIES = Object.keys(API_SEVERITIES);

const NAME_PATTERN = /^[A-Za-z]([A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const NAME_MAX_LENGTH = 255;
const DURATION_PATTERN = /^\d+[smh]$/;
const SLACK_URL_PATTERN =
  /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+$/;
const SLACK_TOKEN_PATTERN = /^xoxb-[A-Za-z0-9-]+$/;
const SLACK_CHANNEL_PATTERN = /^[CGD][A-Z0-9]{8,}$/;
const SLACK_FLAGS_HINT =
  'Pass --url with a Slack incoming-webhook URL, or --slack-token-file with --channel-id.';

const GROUP_LIST_HINT = `Pick group ids from \`${formatTirCommand('alert group list')}\`.`;

// API texts that get their own code. Matched on the raw errors field of a
// 400, never on the message.
const ERROR_RULES: { code: string; pattern: RegExp; suggestion: string }[] = [
  {
    code: 'TIR_ALERT_NAME_TAKEN',
    pattern: /with the same name already exists in the project/i,
    suggestion: 'Pick another name; names are unique in a project.'
  },
  {
    code: 'TIR_ALERT_GROUP_INVALID',
    pattern: /monitoring groups are invalid for this project/i,
    suggestion: GROUP_LIST_HINT
  },
  {
    code: 'TIR_ALERT_GROUP_INVALID',
    pattern: /members do not belong to this project/i,
    suggestion: 'Give the email of a member of this project.'
  }
];

export interface TirAlertServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirAlertClient(credentials: ResolvedTirCredentials): TirAlertClient;
  isInteractive: boolean;
  store: CredentialResolutionStore;
}

export class TirAlertService {
  constructor(private readonly dependencies: TirAlertServiceDependencies) {}

  async list(options: TirAlertListOptions): Promise<TirAlertListCommandResult> {
    const { client } = await this.connect(options);
    const apiType =
      options.resourceType === undefined
        ? undefined
        : API_RESOURCE_TYPES[options.resourceType];
    const rows = await client.listAlerts(apiType);

    return { action: 'list', items: rows.map(toTirAlertItem) };
  }

  async get(
    alertIdText: string,
    options: TirAlertContextOptions
  ): Promise<TirAlertGetCommandResult> {
    const alertId = toAlertId(alertIdText);
    const { client } = await this.connect(options);
    const row = await mapAlertErrors(client.getAlert(alertId), alertId);

    return { action: 'get', item: toTirAlertItem(row) };
  }

  async create(
    options: TirAlertCreateOptions
  ): Promise<TirAlertCreateCommandResult> {
    const resourceType = options.resourceType;
    const metric = normalizeMetric(options.metric, resourceType);
    const condition = normalizeCondition(metric, {
      operator: options.operator,
      threshold: options.threshold
    });
    if (condition.operator === undefined || condition.threshold === undefined) {
      assertConditionGiven(metric);
    }

    const body = {
      evaluate_for: normalizeDuration(options.duration),
      metric_type: toApiMetric(metric),
      monitoring_group_ids: normalizeGroupIds(options.groupId),
      name: normalizeName(options.name, 'Alert'),
      resource_type: API_RESOURCE_TYPES[resourceType] ?? resourceType,
      severity: toApiSeverity(options.severity),
      ...(condition.operator === undefined
        ? {}
        : { operator: condition.operator }),
      ...(condition.threshold === undefined
        ? {}
        : { threshold_value: condition.threshold })
    };
    const { client } = await this.connect(options);
    const row = await mapAlertErrors(client.createAlert(body));

    return { action: 'create', items: [toTirAlertItem(row)], waited: false };
  }

  async update(
    alertIdText: string,
    options: TirAlertUpdateOptions
  ): Promise<TirAlertUpdateCommandResult> {
    const alertId = toAlertId(alertIdText);
    assertSomethingToChange(options, [
      'name',
      'metric',
      'operator',
      'threshold',
      'severity',
      'duration',
      'groupId'
    ]);
    const { client } = await this.connect(options);
    const current = toTirAlertItem(
      await mapAlertErrors(client.getAlert(alertId), alertId)
    );
    const body = buildAlertUpdate(current, options);

    if (Object.keys(body).length === 0) {
      return {
        action: 'update',
        alert_id: alertId,
        changed: false,
        item: current,
        waited: false
      };
    }

    const row = await mapAlertErrors(
      client.updateAlert(alertId, body),
      alertId
    );
    return {
      action: 'update',
      alert_id: alertId,
      changed: true,
      item: toTirAlertItem(row),
      waited: false
    };
  }

  async delete(
    alertIdText: string,
    options: TirAlertDeleteOptions
  ): Promise<TirAlertDeleteCommandResult> {
    const alertId = toAlertId(alertIdText);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Delete alert ${alertId}? It is detached from every resource it watches.`
    );
    if (!confirmed) {
      return {
        action: 'delete',
        alert_id: alertId,
        cancelled: true,
        waited: false
      };
    }

    const { client } = await this.connect(options);
    await mapAlertErrors(client.deleteAlert(alertId), alertId);

    return {
      action: 'delete',
      alert_id: alertId,
      cancelled: false,
      waited: false
    };
  }

  async listGroups(
    options: TirAlertContextOptions
  ): Promise<TirAlertGroupListCommandResult> {
    const { client } = await this.connect(options);
    const rows = await client.listGroups();

    return { action: 'group-list', items: rows.map(toTirAlertGroupItem) };
  }

  async getGroup(
    groupIdText: string,
    options: TirAlertContextOptions
  ): Promise<TirAlertGroupGetCommandResult> {
    const groupId = toGroupId(groupIdText);
    const { client } = await this.connect(options);
    const row = await mapGroupErrors(client.getGroup(groupId), groupId);

    return { action: 'group-get', item: toTirAlertGroupItem(row) };
  }

  async createGroup(
    options: TirAlertGroupCreateOptions
  ): Promise<TirAlertGroupCreateCommandResult> {
    const name = normalizeName(options.name, 'Group');
    const emails = options.memberEmail ?? [];
    if (options.type === 'email') {
      if (emails.length === 0 || hasSlackFlags(options)) {
        throw usageError(
          'An email group needs --member-email and takes no --url, --slack-token-file or --channel-id.',
          'Add --member-email <email> once per member.'
        );
      }
    } else if (!hasSlackFlags(options) || emails.length > 0) {
      throw usageError(
        'A Slack group needs --url, or --slack-token-file with --channel-id, and takes no --member-email.',
        SLACK_FLAGS_HINT
      );
    }

    const config = await readSlackConfig(options);
    const body: TirAlertGroupRequest = {
      contact_point_type: options.type,
      name,
      ...(options.description === undefined
        ? {}
        : { description: options.description }),
      ...(config === undefined ? {} : { config })
    };
    const { client, credentials } = await this.connect(options);
    if (options.type === 'email') {
      body.member_ids = await this.resolveMemberIds(
        client,
        credentials,
        emails
      );
    }

    const row = await hidingSlackSecrets(
      config,
      mapAlertErrors(client.createGroup(body))
    );
    return {
      action: 'group-create',
      items: [toTirAlertGroupItem(row)],
      waited: false
    };
  }

  async updateGroup(
    groupIdText: string,
    options: TirAlertGroupUpdateOptions
  ): Promise<TirAlertGroupUpdateCommandResult> {
    const groupId = toGroupId(groupIdText);
    assertSomethingToChange(options, [
      'name',
      'description',
      'memberEmail',
      'url',
      'slackTokenFile',
      'channelId'
    ]);
    const name = ifGiven(options.name, (value) =>
      normalizeName(value, 'Group')
    );
    const { client, credentials } = await this.connect(options);
    const current = toTirAlertGroupItem(
      await mapGroupErrors(client.getGroup(groupId), groupId)
    );
    // Checked before the token is read, so a wrong group type never waits
    // on stdin.
    assertGroupFlagsFit(current, options);
    const config = await readSlackConfig(options);

    const body: TirAlertGroupRequest = {};
    if (name !== undefined && name !== current.name) {
      body.name = name;
    }
    if (
      options.description !== undefined &&
      options.description !== (current.description ?? '')
    ) {
      body.description = options.description;
    }
    if (options.memberEmail !== undefined) {
      const memberIds = await this.resolveMemberIds(
        client,
        credentials,
        options.memberEmail
      );
      if (!sameIds(memberIds, current.member_ids)) {
        body.member_ids = memberIds;
      }
    }
    // The API never returns the Slack URL or token, so given ones are
    // always sent.
    if (config !== undefined) {
      body.config = config;
    }

    if (Object.keys(body).length === 0) {
      return {
        action: 'group-update',
        alert_group_id: groupId,
        changed: false,
        item: current,
        waited: false
      };
    }

    await hidingSlackSecrets(
      config,
      mapGroupErrors(client.updateGroup(groupId, body), groupId)
    );
    return {
      action: 'group-update',
      alert_group_id: groupId,
      changed: true,
      item: toTirAlertGroupItem(
        await afterWrite(groupId, () =>
          mapGroupErrors(client.getGroup(groupId), groupId)
        )
      ),
      waited: false
    };
  }

  // Sends a sample alert to Slack, the console's Test URL and Test Token.
  async testGroup(
    options: TirAlertGroupTestOptions
  ): Promise<TirAlertGroupTestCommandResult> {
    const config = await readSlackConfig(options);
    if (config === undefined) {
      throw usageError('Nothing to test.', SLACK_FLAGS_HINT);
    }
    const { client } = await this.connect(options);
    try {
      const reply = await client.testSlack(config);
      const status = reply.status_code ?? 0;
      if (status < 200 || status > 299) {
        throw new CliError(
          `Slack refused the test message (status ${status}${slackReason(reply.response)}).`,
          {
            code: 'TIR_ALERT_SLACK_TEST_FAILED',
            exitCode: EXIT_CODES.general,
            suggestion: SLACK_TEST_HINT
          }
        );
      }
      return { action: 'group-test', mode: config.mode, status_code: status };
    } catch (error: unknown) {
      throw hideSlackSecrets(explainSlackTestError(error), config);
    }
  }

  // Email groups take project member row ids. The only way to them is the
  // project's member list, matched on the email the caller typed.
  private async resolveMemberIds(
    client: TirAlertClient,
    credentials: ResolvedTirCredentials,
    emails: string[]
  ): Promise<number[]> {
    const projectId = credentials.project_id ?? '';
    let members;
    try {
      members = await client.listProjectMembers(projectId);
    } catch (error: unknown) {
      if (isAppError(error) && error.code === 'TIR_FORBIDDEN') {
        throw rebuildError(error, {
          code: 'TIR_FORBIDDEN',
          message: "Your role cannot read this project's member list.",
          suggestion: 'Ask a project Owner or Admin to create the group.'
        });
      }
      throw error;
    }

    return emails.map((email) => {
      const wanted = normalizeRequiredString(
        email,
        'Member email',
        '--member-email'
      ).toLowerCase();
      const member = members.find(
        (row) =>
          row.team_member?.iam_user?.added_user?.email?.toLowerCase() === wanted
      );
      if (member === undefined) {
        throw new CliError(
          `${email} is not a member of project ${projectId}.`,
          {
            code: 'TIR_ALERT_GROUP_INVALID',
            exitCode: EXIT_CODES.general,
            suggestion:
              'Give the email of a member of this project, or ask a project Owner or Admin to add them.'
          }
        );
      }
      return member.id;
    });
  }

  private async connect(options: TirAlertContextOptions): Promise<{
    client: TirAlertClient;
    credentials: ResolvedTirCredentials;
  }> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      client: this.dependencies.createTirAlertClient(credentials),
      credentials
    };
  }
}

// Only what the flags change. A flag equal to the current value is left
// out, so an update that changes nothing sends nothing.
function buildAlertUpdate(
  current: TirAlertItem,
  options: TirAlertUpdateOptions
): TirAlertUpdateRequest {
  // Alerts of a type the CLI does not offer are checked by the API alone.
  const metric =
    options.metric === undefined ||
    !(current.resource_type in METRICS_BY_RESOURCE_TYPE)
      ? (options.metric ?? current.metric)
      : normalizeMetric(options.metric, current.resource_type);
  // The API keeps the stored condition when only the metric changes, and
  // that condition can be wrong for the new metric.
  if (
    metric !== current.metric &&
    (options.operator === undefined || options.threshold === undefined)
  ) {
    assertConditionGiven(metric);
  }
  const condition = normalizeCondition(metric, {
    operator: options.operator,
    threshold: options.threshold
  });
  const groupIds = ifGiven(options.groupId, normalizeGroupIds);
  const wanted: Record<keyof TirAlertUpdateRequest, unknown> = {
    evaluate_for: ifGiven(options.duration, normalizeDuration),
    metric_type: metric === current.metric ? undefined : toApiMetric(metric),
    monitoring_group_ids:
      groupIds === undefined || sameIds(groupIds, current.group_ids)
        ? undefined
        : groupIds,
    name: ifGiven(options.name, (name) => normalizeName(name, 'Alert')),
    operator: condition.operator,
    severity: ifGiven(options.severity, toApiSeverity),
    threshold_value: condition.threshold
  };
  // A new metric always carries its condition, so the API never keeps a
  // stored value that changed after the read.
  const keepCondition = wanted.metric_type !== undefined;
  const now: Record<string, unknown> = {
    evaluate_for: current.duration,
    name: current.name,
    operator: keepCondition ? undefined : current.operator,
    severity: toApiSeverity(current.severity),
    threshold_value: keepCondition ? undefined : current.threshold
  };

  return Object.fromEntries(
    Object.entries(wanted).filter(
      ([key, value]) => value !== undefined && value !== now[key]
    )
  );
}

function ifGiven<TValue, TResult>(
  value: TValue | undefined,
  parse: (value: TValue) => TResult
): TResult | undefined {
  return value === undefined ? undefined : parse(value);
}

function normalizeMetric(value: string, resourceType: string): string {
  const metric = value.trim().toLowerCase();
  const allowed = METRICS_BY_RESOURCE_TYPE[resourceType] ?? [];
  if (allowed.includes(metric)) {
    return metric;
  }

  throw usageError(
    `Metric "${value}" is not offered for ${resourceType} alerts.`,
    `Use one of: ${allowed.join(', ')}.`
  );
}

function normalizeCondition(
  metric: string,
  input: { operator: string | undefined; threshold: string | undefined }
): { operator?: string; threshold?: number } {
  if (FIXED_CONDITION_METRICS.has(metric)) {
    if (input.operator !== undefined || input.threshold !== undefined) {
      throw usageError(
        `Metric ${metric} has a fixed condition and takes no --operator or --threshold.`,
        'Leave out --operator and --threshold.'
      );
    }
    return {};
  }

  return {
    ...(input.operator === undefined ? {} : { operator: input.operator }),
    ...(input.threshold === undefined
      ? {}
      : { threshold: normalizeThreshold(input.threshold, metric) })
  };
}

function assertConditionGiven(metric: string): void {
  if (FIXED_CONDITION_METRICS.has(metric)) {
    return;
  }

  throw usageError(
    `Metric ${metric} needs --operator and --threshold.`,
    'Add --operator and --threshold, for example --operator ">" --threshold 80.'
  );
}

function normalizeThreshold(value: string, metric: string): number {
  const threshold = Number(value.trim());
  if (value.trim() === '' || !Number.isFinite(threshold)) {
    throw usageError(
      `Threshold "${value}" is not a number.`,
      'Pass a number with --threshold, for example 80.'
    );
  }

  if (PERCENT_METRICS.has(metric) && (threshold < 0 || threshold > 100)) {
    throw usageError(
      `Metric ${metric} is a percentage; the threshold must be from 0 to 100.`,
      'Pass a value from 0 to 100 with --threshold.'
    );
  }

  return threshold;
}

function normalizeName(value: string, noun: string): string {
  const name = value.trim();
  if (name.length <= NAME_MAX_LENGTH && NAME_PATTERN.test(name)) {
    return name;
  }

  throw usageError(
    `${noun} name "${value}" is not allowed.`,
    `Use up to ${NAME_MAX_LENGTH} letters, digits, - and _, starting with a letter and ending with a letter or digit.`
  );
}

function normalizeDuration(value: string): string {
  const duration = value.trim();
  if (DURATION_PATTERN.test(duration)) {
    return duration;
  }

  throw usageError(
    `Duration "${value}" is not allowed.`,
    'Pass a number followed by s, m or h with --duration, for example 5m.'
  );
}

function normalizeGroupIds(values: string[]): number[] {
  if (values.length === 0) {
    throw usageError(
      'An alert needs at least one notification group.',
      `Add --group-id <id>. ${GROUP_LIST_HINT}`
    );
  }

  return normalizePositiveIds(values, 'Group ID', '--group-id');
}

function slackConfig(url: string): { mode: 'webhook'; webhook_url: string } {
  const webhookUrl = url.trim();
  if (!SLACK_URL_PATTERN.test(webhookUrl)) {
    throw usageError(
      'The --url value is not a Slack incoming-webhook URL.',
      'Pass the URL Slack gives for an incoming webhook: https://hooks.slack.com/services/...'
    );
  }

  return { mode: 'webhook', webhook_url: webhookUrl };
}

const SLACK_TEST_HINT =
  'Check the webhook URL, or that the bot token is valid and the bot is in the channel.';

function hasSlackFlags(options: TirAlertSlackOptions): boolean {
  return (
    options.url !== undefined ||
    options.slackTokenFile !== undefined ||
    options.channelId !== undefined
  );
}

// The Slack config the flags ask for, or undefined when none is given. The
// bot token is read from a file or stdin, never from the command line.
async function readSlackConfig(
  options: TirAlertSlackOptions
): Promise<TirAlertSlackConfig | undefined> {
  const tokenMode =
    options.slackTokenFile !== undefined || options.channelId !== undefined;
  if (options.url !== undefined) {
    if (tokenMode) {
      throw usageError(
        'Pass --url or --slack-token-file with --channel-id, not both.',
        SLACK_FLAGS_HINT
      );
    }
    return slackConfig(options.url);
  }
  if (!tokenMode) {
    return undefined;
  }
  if (options.slackTokenFile === undefined || options.channelId === undefined) {
    throw usageError(
      'Slack token mode needs both --slack-token-file and --channel-id.',
      SLACK_FLAGS_HINT
    );
  }

  const channelId = options.channelId.trim();
  if (!SLACK_CHANNEL_PATTERN.test(channelId)) {
    throw usageError(
      'The --channel-id value is not a Slack channel ID.',
      'Copy the ID from the channel details in Slack, such as C0123456789.'
    );
  }
  const token = (
    await readTextInput(options.slackTokenFile, '--slack-token-file')
  ).trim();
  if (!SLACK_TOKEN_PATTERN.test(token)) {
    throw usageError(
      'The --slack-token-file does not hold a Slack bot token.',
      'Put the bot token that starts with xoxb- in the file, and nothing else.'
    );
  }
  return { channel_id: channelId, mode: 'token', token };
}

// A refused bot token or channel comes back as a 400 with Slack's text.
function explainSlackTestError(error: unknown): unknown {
  if (
    isAppError(error) &&
    error.httpStatus === 400 &&
    /slack_test_failed/.test(JSON.stringify(error.apiErrors ?? null))
  ) {
    return rebuildError(error, {
      code: 'TIR_ALERT_SLACK_TEST_FAILED',
      suggestion: SLACK_TEST_HINT
    });
  }
  return error;
}

// A Slack webhook URL or bot token is a secret, but the API can echo it: a
// failed test call returns the raw request error, which names the webhook
// path. So every error from a call that sent one is masked.
async function hidingSlackSecrets<T>(
  config: TirAlertSlackConfig | undefined,
  call: Promise<T>
): Promise<T> {
  try {
    return await call;
  } catch (error: unknown) {
    throw hideSlackSecrets(error, config);
  }
}

function hideSlackSecrets(
  error: unknown,
  config: TirAlertSlackConfig | undefined
): unknown {
  if (!isAppError(error) || config === undefined) {
    return error;
  }
  // The full URL first, then its path, which is what a request error names.
  const secrets =
    config.mode === 'token'
      ? [config.token]
      : [config.webhook_url, new URL(config.webhook_url).pathname];
  return rebuildError(error, {
    apiErrors: hideSecretsIn(error.apiErrors, secrets),
    code: error.code,
    details: hideSecretsIn(error.details, secrets) as string[],
    message: hideSecretsIn(error.message, secrets) as string,
    suggestion: error.suggestion
  });
}

// Slack's own reason: "error" from the bot API, the text from a webhook.
function slackReason(response: unknown): string {
  if (typeof response !== 'object' || response === null) {
    return '';
  }
  const fields = response as Record<string, unknown>;
  const reason = fields.error ?? fields.raw_response;
  return typeof reason === 'string' && reason !== '' ? `: ${reason}` : '';
}

function assertGroupFlagsFit(
  group: TirAlertGroupItem,
  options: TirAlertGroupUpdateOptions
): void {
  if (group.type === 'webhook') {
    throw new CliError(
      `Group ${group.id} sends to a webhook, which the CLI cannot change.`,
      {
        code: 'TIR_ALERT_GROUP_INVALID',
        exitCode: EXIT_CODES.general,
        suggestion: `Change it in the console, or create an email or Slack group and move the alerts with \`${formatTirCommand('alert update')} --group-id\`.`
      }
    );
  }
  if (group.type === 'email' && hasSlackFlags(options)) {
    throw usageError(
      `Group ${group.id} is an email group and takes no --url, --slack-token-file or --channel-id.`,
      'Use --member-email to change who is told.'
    );
  }
  if (group.type === 'slack' && options.memberEmail !== undefined) {
    throw usageError(
      `Group ${group.id} is a Slack group and takes no --member-email.`,
      'Use --url, or --slack-token-file with --channel-id, to change where it sends.'
    );
  }
}

function assertSomethingToChange<TOptions extends object>(
  options: TOptions,
  keys: (keyof TOptions)[]
): void {
  if (keys.some((key) => options[key] !== undefined)) {
    return;
  }

  throw usageError(
    'Nothing to change.',
    'Pass at least one of the flags in --help.'
  );
}

function toAlertId(value: string): number {
  return normalizePositiveId(value, 'Alert ID', '<alertId>');
}

function toGroupId(value: string): number {
  return normalizePositiveId(value, 'Group ID', '<groupId>');
}

function toApiMetric(metric: string): string {
  return metric === 'ephemeral_storage' ? API_EPHEMERAL_STORAGE : metric;
}

function toApiSeverity(value: string): string {
  return API_SEVERITIES[value.toLowerCase()] ?? value;
}

export function toCliResourceType(apiType: string): string {
  return (
    Object.keys(API_RESOURCE_TYPES).find(
      (cliType) => API_RESOURCE_TYPES[cliType] === apiType
    ) ?? 'another resource type'
  );
}

function sameIds(left: number[], right: number[]): boolean {
  const wanted = new Set(left);
  return (
    wanted.size === new Set(right).size && right.every((id) => wanted.has(id))
  );
}

function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

async function mapAlertErrors<T>(
  call: Promise<T>,
  alertId?: number
): Promise<T> {
  return await mapErrors(
    call,
    alertId === undefined
      ? undefined
      : {
          message: `Alert ${alertId} was not found in this project and location.`,
          suggestion: `Pick an id from \`${formatTirCommand('alert list')}\`.`
        }
  );
}

async function mapGroupErrors<T>(
  call: Promise<T>,
  groupId: number
): Promise<T> {
  return await mapErrors(call, {
    message: `Notification group ${groupId} was not found in this project.`,
    suggestion: GROUP_LIST_HINT
  });
}

async function mapErrors<T>(
  call: Promise<T>,
  notFound: { message: string; suggestion: string } | undefined
): Promise<T> {
  try {
    return await call;
  } catch (error: unknown) {
    if (!isAppError(error)) {
      throw error;
    }

    if (error.httpStatus === 404 && notFound !== undefined) {
      throw rebuildError(error, {
        code: 'TIR_NOT_FOUND',
        ...notFound
      });
    }

    const apiText = JSON.stringify(error.apiErrors ?? null);
    const rule =
      error.httpStatus === 400
        ? ERROR_RULES.find((candidate) => candidate.pattern.test(apiText))
        : undefined;
    if (rule !== undefined) {
      throw rebuildError(error, {
        code: rule.code,
        suggestion: rule.suggestion
      });
    }

    throw error;
  }
}

export function toTirAlertItem(row: TirAlertApiItem): TirAlertItem {
  return {
    attached: (row.attached_resources ?? []).map(({ id, name }) => ({
      id,
      name
    })),
    created_at: row.created_at ?? null,
    duration: row.evaluate_for ?? null,
    group_ids: (row.monitoring_groups ?? []).map((group) => group.id),
    id: row.id,
    location: row.location_key ?? null,
    metric:
      row.metric_type_key === API_EPHEMERAL_STORAGE
        ? 'ephemeral_storage'
        : row.metric_type_key,
    name: row.name,
    operator: row.operator_key,
    resource_type: toCliResourceType(row.resource_type_key),
    severity: row.severity_key.toLowerCase(),
    threshold: row.threshold_value,
    unit: row.metric_type_unit ?? null
  };
}

export function toTirAlertGroupItem(
  row: TirAlertGroupApiItem
): TirAlertGroupItem {
  return {
    alert_ids: (row.alerts ?? []).map((alert) => alert.id),
    description: row.description ?? null,
    id: row.id,
    member_ids:
      row.member_ids ?? (row.members ?? []).map((member) => member.id),
    name: row.name,
    type: row.contact_point_type,
    url_host: urlHost(row.config)
  };
}

// Only the host: the rest of a webhook URL can hold a secret.
function urlHost(
  config: Record<string, unknown> | null | undefined
): string | null {
  const url = config?.url ?? config?.webhook_url;
  if (typeof url !== 'string') {
    return null;
  }

  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

const ATTACH_LABELS: Record<string, string> = {
  notebook: 'containers',
  vm: 'VMs',
  distributed_job_v2: 'training clusters',
  inference_service: 'model endpoints',
  gateway_service: 'load balancers',
  autoscale_group: 'Auto Scaling Groups',
  dbaas: 'databases'
};

// Containers and VMs share one API, which accepts an alert made for the other.
// An unexpected type gets a generic label, never the raw API name.
export async function assertAlertsFor(
  type: 'container' | 'vm',
  client: Pick<TirAlertClient, 'getAlert'>,
  alertIds: number[]
): Promise<void> {
  const list = formatTirCommand(`alert list --resource-type ${type}`);
  const noun = type === 'vm' ? 'VM' : type;
  for (const alertId of alertIds) {
    const { resource_type_key: key } = await mapAlertErrors(
      client.getAlert(alertId),
      alertId
    );
    if (key !== API_RESOURCE_TYPES[type]) {
      throw usageError(
        `Alert ${alertId} watches ${ATTACH_LABELS[key] ?? 'another resource type'}; pick a ${noun} alert from \`${list}\`.`,
        `Run \`${list}\` and pass a ${noun} alert id.`
      );
    }
  }
}
