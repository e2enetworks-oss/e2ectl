// The PUT bodies for endpoint update and upgrade, and the checks update runs
// before it sends one. An update sends the whole record, so every field is
// rebuilt from the RAW pre-read, never from the normalized copy.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { readTextInput } from '../../core/text-input.js';
import { formatTirCommand } from '../api.js';
import { usage } from './checks.js';
import { parseEnvFlags, parseEnvLines } from './create.js';
import { asRecord } from './mappers.js';
import { encodeList } from './source.js';
import type {
  TirEndpointApiItem,
  TirEndpointUpdateOptions,
  TirPostCommitBehavior
} from './types.js';

interface EnvVar {
  key: string;
  value: string;
}

// Set or add these keys, and remove those; every other key stays.
export interface EnvChange {
  remove: string[];
  set: EnvVar[];
}

export interface UpdateOverride {
  args?: string;
  command?: string;
  env?: EnvChange;
  image?: string;
  name?: string;
}

// A full-replace update or upgrade. action is "update" for a stopped
// endpoint and "patch" for a running one.
// eslint-disable-next-line eslint/complexity
export function buildFullReplaceBody(
  raw: TirEndpointApiItem,
  replaceAction: 'patch' | 'update',
  override: UpdateOverride,
  stopped: boolean
): Record<string, unknown> {
  const sku = obj(raw.sku_details);
  const plan = obj(sku?.plan);
  const specs = obj(sku?.specs);
  const skuItemPriceId = numberOrUndefined(plan?.sku_item_price_id);
  const skuId = numberOrUndefined(specs?.sku_id);
  if (skuItemPriceId === undefined || skuId === undefined) {
    throw refreshRefusal('the plan details');
  }

  const detailed = obj(raw.detailed_info) ?? {};
  const ced = obj(raw.custom_endpoint_details) ?? {};
  const auto = obj(raw.auto_scale_policy) ?? {};
  const model = obj(raw.model);
  const dataset = obj(raw.dataset);
  const committedInfo = obj(raw.committed_info);
  const nextPlan = obj(obj(committedInfo?.next_sku_item_price)?.plan);
  const replica = numberOrUndefined(raw.replica) ?? 1;

  return {
    action: replaceAction,
    affinity_in: raw.affinity_in,
    affinity_not_in: raw.affinity_not_in,
    auto_scale_policy: {
      ...auto,
      rules: Array.isArray(auto.rules) ? auto.rules : []
    },
    cluster_type:
      raw.private_cloud_id === undefined || raw.private_cloud_id === null
        ? 'tir-cluster'
        : 'private-cluster',
    ...(committedInfo === undefined
      ? {}
      : {
          committed_instance_policy: committedInfo.updation_policy,
          ...(numberOrUndefined(nextPlan?.sku_item_price_id) === undefined
            ? {}
            : {
                next_sku_item_price_id: numberOrUndefined(
                  nextPlan?.sku_item_price_id
                )
              })
        }),
    ...(numberOrUndefined(raw.committed_replicas) === undefined
      ? {}
      : { committed_replicas: numberOrUndefined(raw.committed_replicas) }),
    custom_endpoint_details: withEncodedProbes(withEnv(ced, override.env)),
    dataset_id: numberOrUndefined(dataset?.id) ?? null,
    dataset_path: bucketPath(raw.dataset_storage_url, dataset, 'dataset'),
    detailed_info: {
      ...detailed,
      args:
        override.args === undefined
          ? encodeCurrent(detailed.args)
          : encodeList(override.args, '--args'),
      commands:
        override.command === undefined
          ? encodeCurrent(detailed.commands)
          : encodeList(override.command, '--command')
    },
    disk_path: stringOr(raw.disk_path),
    framework: raw.framework,
    framework_version_id: raw.framework_version_id,
    is_auto_scale_enabled: raw.is_auto_scale_enabled === true,
    model_id: numberOrUndefined(model?.id) ?? null,
    model_load_integration_id: raw.model_load_integration_id ?? null,
    name: override.name ?? raw.name,
    path: bucketPath(raw.storage_url, model, 'model'),
    replica: stopped ? 0 : replica,
    ...(stringOr(raw.sfs_id) === undefined && raw.sfs_id === undefined
      ? {}
      : { sfs_id: raw.sfs_id }),
    sfs_path: raw.sfs_path,
    sku_id: skuId,
    sku_item_price_id: skuItemPriceId,
    storage_type: stringOr(raw.storage_type),
    version: raw.version
  };
}

// PUT .../update_container_config/: a replace too. Every block comes from the
// raw record, and a missing container/advance_config is a refusal.
// eslint-disable-next-line eslint/complexity
export function buildContainerConfigBody(
  raw: TirEndpointApiItem,
  override: UpdateOverride
): Record<string, unknown> {
  const ced = obj(raw.custom_endpoint_details);
  const container = obj(ced?.container);
  const advance = obj(container?.advance_config);
  if (ced === undefined || container === undefined || advance === undefined) {
    throw refreshRefusal('the container configuration');
  }
  const detailed = obj(raw.detailed_info) ?? {};
  const containerOut =
    override.image === undefined
      ? { ...container, advance_config: encodeProbes(advance) }
      : {
          ...container,
          container_name: override.image,
          advance_config: encodeProbes(advance)
        };
  const body: Record<string, unknown> = {
    args:
      override.args === undefined
        ? encodeCurrent(detailed.args)
        : encodeList(override.args, '--args'),
    commands:
      override.command === undefined
        ? encodeCurrent(detailed.commands)
        : encodeList(override.command, '--command'),
    container: containerOut,
    grpc_enabled: ced.grpc_enabled ?? false,
    http_ports: Array.isArray(ced.http_ports) ? ced.http_ports : [],
    resource_details: withEnv(ced, override.env).resource_details,
    service_type: ced.service_type ?? 'external'
  };
  const metricsPort = numberOrUndefined(ced.metric_port);
  if (metricsPort !== undefined) {
    body.metrics_port = metricsPort;
  }
  return body;
}

// A --post-commit-behavior change alone: saves the reserve policy, no restart.
// The next plan follows the new behavior, never the one saved before:
// auto-renew renews the current committed plan, hourly moves to the same
// SKU's hourly plan, delete has none.
export function buildPolicyBody(
  raw: TirEndpointApiItem,
  behavior: TirPostCommitBehavior,
  hourlyPlanId: number | null
): Record<string, unknown> {
  const currentPlanId = numberOrUndefined(
    obj(obj(raw.sku_details)?.plan)?.sku_item_price_id
  );
  if (behavior === 'auto-renew' && currentPlanId === undefined) {
    throw refreshRefusal('the plan details');
  }
  return {
    action: 'update_reserve_instance_updation_policy',
    committed_instance_policy: committedPolicy(behavior),
    next_sku_item_price_id:
      behavior === 'auto-renew'
        ? currentPlanId
        : behavior === 'hourly'
          ? hourlyPlanId
          : null
  };
}

export function buildUpgradeBody(
  raw: TirEndpointApiItem,
  replaceAction: 'patch' | 'update',
  planId: number,
  skuId: number | undefined,
  stopped: boolean,
  committed:
    | {
        committed_replicas: number;
        next_sku_item_price_id: number | null;
        policy: string;
        sku_item_price_id: number;
      }
    | undefined
): Record<string, unknown> {
  const body = buildFullReplaceBody(raw, replaceAction, {}, stopped);
  // A committed upgrade sends the committed plan.
  return {
    ...body,
    sku_item_price_id: committed?.sku_item_price_id ?? planId,
    ...(skuId === undefined ? {} : { sku_id: skuId }),
    ...(committed === undefined
      ? {}
      : {
          committed_instance_policy: committed.policy,
          committed_replicas: committed.committed_replicas,
          next_sku_item_price_id: committed.next_sku_item_price_id
        })
  };
}

// The record holds s3://<bucket>/<path>, but a write sends <path>. No model or
// dataset means no path.
function bucketPath(
  url: unknown,
  owner: Record<string, unknown> | undefined,
  what: string
): string {
  if (owner === undefined) {
    return '';
  }
  const bucket = stringOr(obj(owner.bucket)?.bucket_name);
  const text = stringOr(url) ?? '';
  const start = bucket === undefined ? -1 : text.indexOf(`${bucket}/`);
  if (bucket === undefined || start === -1) {
    throw refreshRefusal(`the ${what} path`);
  }
  return text.slice(start + bucket.length + 1);
}

// The env list after an update: a key keeps its place, a new one goes last, and
// only a key named for removal goes away.
export function mergedEnv(
  current: unknown,
  change: EnvChange | undefined
): EnvVar[] | undefined {
  if (change === undefined) {
    return undefined;
  }
  const merged = new Map(
    [...envEntries(current), ...change.set].map((entry) => [entry.key, entry])
  );
  for (const key of change.remove) {
    merged.delete(key);
  }
  return [...merged.values()];
}

export function envEntries(current: unknown): EnvVar[] {
  return (Array.isArray(current) ? current : []).filter(
    (entry): entry is EnvVar =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as EnvVar).key === 'string'
  );
}

function withEnv(
  ced: Record<string, unknown>,
  change: EnvChange | undefined
): Record<string, unknown> {
  const resourceDetails = obj(ced.resource_details) ?? {};
  const merged = mergedEnv(resourceDetails.env_variables, change);
  const metricsPort = numberOrUndefined(ced.metric_port);
  return {
    ...ced,
    resource_details:
      merged === undefined
        ? resourceDetails
        : { ...resourceDetails, env_variables: merged },
    ...(metricsPort === undefined ? {} : { metrics_port: metricsPort }),
    ...(ced.service_port === undefined
      ? {}
      : { service_port: Boolean(ced.service_port) }),
    grpc_enabled: ced.grpc_enabled ?? false
  };
}

// The record holds probe commands as a decoded list, but every write decodes
// them from base64 again, so a list must be re-encoded before it is sent.
function encodeProbes(
  advance: Record<string, unknown>
): Record<string, unknown> {
  const out = { ...advance };
  for (const key of ['readiness_probe', 'liveness_probe']) {
    const probe = obj(advance[key]);
    if (Array.isArray(probe?.commands) && probe.commands.length > 0) {
      out[key] = {
        ...probe,
        commands: Buffer.from(
          JSON.stringify(probe.commands.map(String))
        ).toString('base64')
      };
    }
  }
  return out;
}

function withEncodedProbes(
  ced: Record<string, unknown>
): Record<string, unknown> {
  const container = obj(ced.container);
  const advance = obj(container?.advance_config);
  return container === undefined || advance === undefined
    ? ced
    : {
        ...ced,
        container: { ...container, advance_config: encodeProbes(advance) }
      };
}

// The record holds args/commands as a decoded list, but every write decodes
// them from base64 again, so the current list must be re-encoded.
function encodeCurrent(value: unknown): string {
  return Array.isArray(value)
    ? Buffer.from(JSON.stringify(value.map(String))).toString('base64')
    : (stringOr(value) ?? '');
}

function committedPolicy(behavior: TirPostCommitBehavior): string {
  switch (behavior) {
    case 'hourly':
      return 'convert_to_hourly_billing';
    case 'delete':
      return 'auto_terminate';
    default:
      return 'auto_renew';
  }
}

function refreshRefusal(what: string): CliError {
  return new CliError(
    `E2E did not return ${what} for this endpoint, so it cannot be updated safely.`,
    {
      code: 'TIR_ENDPOINT_UPDATE_UNSUPPORTED',
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand('endpoint get')}\`, then try again; if it persists, change the endpoint in the console.`
    }
  );
}

function obj(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringOr(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

export function restartQuestion(env: EnvChange | undefined): string {
  const removed = env?.remove ?? [];
  return removed.length === 0
    ? 'This restarts the endpoint.'
    : `This removes ${removed.join(', ')} and restarts the endpoint.`;
}

// --env and --env-file set or add variables; only --remove-env takes one away.
export async function readEnvChange(
  raw: TirEndpointApiItem,
  options: TirEndpointUpdateOptions
): Promise<EnvChange | undefined> {
  const { env, envFile, removeEnv } = options;
  if (env === undefined && envFile === undefined && removeEnv === undefined) {
    return undefined;
  }
  const set = [
    ...parseEnvFlags(env ?? []),
    ...(envFile === undefined
      ? []
      : parseEnvLines(await readTextInput(envFile, '--env-file')))
  ];
  const remove = [...new Set((removeEnv ?? []).map((key) => key.trim()))];
  const current = new Set(
    envEntries(
      asRecord(asRecord(raw.custom_endpoint_details).resource_details)
        .env_variables
    ).map((entry) => entry.key)
  );
  for (const key of remove) {
    if (key === 'HF_HOME' || key.startsWith('E2E_TIR_')) {
      throw usage(
        `${key} is set by the platform and cannot be removed.`,
        'Drop it from --remove-env.'
      );
    }
    if (set.some((entry) => entry.key === key)) {
      throw usage(
        `${key} is in both --remove-env and the variables to set.`,
        'Pass it once.'
      );
    }
    if (!current.has(key)) {
      throw usage(
        `The endpoint has no variable named ${key}.`,
        'Pass --remove-env with a name from `e2ectl tir endpoint get <endpointId>`.'
      );
    }
  }
  return { remove, set };
}

export function sameUpdateBody(
  raw: TirEndpointApiItem,
  override: UpdateOverride,
  custom: boolean
): boolean {
  return (
    (override.name === undefined || override.name === raw.name) &&
    override.command === undefined &&
    override.args === undefined &&
    override.env === undefined &&
    override.image === undefined &&
    !custom
  );
}

export function assertNoForbiddenUpdate(
  raw: TirEndpointApiItem,
  options: TirEndpointUpdateOptions
): void {
  if (
    (options.publicImage !== undefined ||
      options.command !== undefined ||
      options.args !== undefined) &&
    raw.framework !== 'custom'
  ) {
    throw usage(
      '--public-image, --command and --args are only for the custom framework.',
      'Drop them.'
    );
  }
  if (
    raw.framework === 'dynamo' ||
    raw.framework === 'tir_optimised_framework'
  ) {
    throw usage(
      `This endpoint cannot be updated.`,
      'Change it in the console.'
    );
  }
}
