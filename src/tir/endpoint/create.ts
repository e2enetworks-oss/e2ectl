// Everything endpoint create checks and looks up before it sends the POST.
import type { ResolvedTirCredentials } from '../../config/index.js';
import type { CliRuntime } from '../../app/runtime.js';
import {
  normalizeMinimumInteger,
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { readTextInput } from '../../core/text-input.js';
import { formatTirCommand, withDeleteAtTerm } from '../api.js';
import { formatTirExternalIntegrationCommand } from '../external-integration/index.js';
import { listTirPlans, type TirPlanItem } from '../plan/index.js';
import {
  assertNoPlanOnPrivateCluster,
  describeTirPrivateClusterBilling,
  readTirPrivateClusterLaunchFlags,
  resolveTirPrivateClusterLaunch,
  type TirPrivateClusterLaunch,
  type TirPrivateClusterLaunchFlags
} from '../private-cluster/index.js';
import {
  assertCreatableFramework,
  assertCustomMetric,
  ENDPOINT_NAME_MAX_LENGTH,
  ENDPOINT_NAME_PATTERN,
  filterInferencePlans,
  findFrameworkVersion,
  toVisibleFrameworks,
  usage
} from './checks.js';
import type {
  TirEndpointBilling,
  TirEndpointCreateOptions,
  TirEndpointFrameworkVersion
} from './types.js';

const DEFAULT_DISK_GB = 100;
const MIN_DISK_GB = 10;
const MAX_DISK_GB = 2000;
const MAX_WORKERS = 64;
// The console allows more workers on a private cluster (deployment.ts).
const MAX_PRIVATE_CLUSTER_WORKERS = 512;
const DEFAULT_STABILITY_PERIOD = 60;
const DEFAULT_INITIAL_COOLDOWN = 300;
const DISK_PATH = '/mnt/models';

// The runtime factories prepareCreate needs. It is a slice of CliRuntime so the
// service cannot pass a runtime that is missing one of the client factories.
export type TirEndpointCreateRuntime = Pick<
  CliRuntime,
  | 'createTirEndpointClient'
  | 'createTirPlanClient'
  | 'createTirPrivateClusterClient'
>;

export interface PreparedCreate {
  billing: TirEndpointBilling | undefined;
  body: Record<string, unknown>;
  credentials: ResolvedTirCredentials;
  // The committed charge question, when it is a committed create.
  question: string | undefined;
  // An hourly create's rate comes first.
  warnings: string[];
}

export async function prepareCreate(
  runtime: TirEndpointCreateRuntime,
  loadCredentials: () => Promise<ResolvedTirCredentials>,
  options: TirEndpointCreateOptions
): Promise<PreparedCreate> {
  const frameworkName = normalizeRequiredString(
    options.framework,
    'Framework',
    '--framework'
  );
  assertCreatableFramework(frameworkName);
  const frameworkVersionId = normalizePositiveId(
    options.frameworkVersionId,
    'Framework version ID',
    '--framework-version-id'
  );
  const name = normalizeEndpointName(options.name);
  const cluster = readCluster(options);
  const workers = readWorkers(
    options,
    cluster === undefined ? MAX_WORKERS : MAX_PRIVATE_CLUSTER_WORKERS
  );
  const source = readSource(frameworkName, options);
  const autoscale = readAutoscale(options, workers);
  const disk = readDisk(options.disk);
  const env = await readEnv(options, disk);

  const credentials = await loadCredentials();
  const endpointClient = runtime.createTirEndpointClient(credentials);
  const frameworks = toVisibleFrameworks(await endpointClient.listFrameworks());
  const { version } = findFrameworkVersion(
    frameworks,
    frameworkName,
    frameworkVersionId
  );
  assertCustomMetric(
    frameworkName,
    autoscale.customMetric,
    version.auto_scale_metrics
  );

  const launch =
    cluster === undefined
      ? undefined
      : await resolveTirPrivateClusterLaunch(
          {
            plan: runtime.createTirPlanClient(credentials),
            privateCluster: runtime.createTirPrivateClusterClient(credentials)
          },
          cluster,
          { framework: frameworkName, service: 'inference_service' },
          { location: credentials.location, projectId: credentials.project_id }
        );
  const plan =
    launch === undefined
      ? await findPlan(runtime, credentials, frameworkName, options.planId)
      : undefined;

  const billing =
    plan === undefined ? undefined : readBilling(options, plan, workers);
  const image = resolveImage(
    frameworkName,
    version,
    plan === undefined ? launch?.body.custom_sku.gpu === 0 : plan.gpu === null,
    source,
    options
  );
  const detailedInfo = buildDetailedInfo(
    frameworkName,
    version,
    source,
    options
  );
  const body = buildBody({
    autoscale,
    billing,
    disk,
    env,
    frameworkName,
    frameworkVersionId,
    image,
    detailedInfo,
    name,
    launch,
    options,
    plan,
    source,
    workers
  });
  if (launch !== undefined) {
    return {
      billing: undefined,
      body,
      credentials,
      question: undefined,
      warnings: [describeTirPrivateClusterBilling(launch, 'The endpoint')]
    };
  }
  // findPlan returned one: there is no launch.
  const chosen = plan as TirPlanItem;
  const rate =
    billing === undefined ? hourlyWarning(chosen, workers) : undefined;

  return {
    billing: billing?.summary,
    body,
    credentials,
    question: billing === undefined ? undefined : billing.question,
    warnings: [
      ...(rate === undefined ? [] : [rate]),
      ...collectWarnings(chosen, workers, autoscale)
    ]
  };
}

function readCluster(
  options: TirEndpointCreateOptions
): TirPrivateClusterLaunchFlags | undefined {
  const cluster = readTirPrivateClusterLaunchFlags(options);
  if (cluster !== undefined) {
    assertNoPlanOnPrivateCluster(options);
  } else if (options.planId === undefined) {
    throw usage(
      'Pick a plan with --plan-id.',
      `Find one with \`${formatTirCommand('endpoint plan list --framework <framework>')}\`, or run on a private cluster with --private-cluster-id, --cpu and --memory.`
    );
  }
  return cluster;
}

async function findPlan(
  runtime: TirEndpointCreateRuntime,
  credentials: ResolvedTirCredentials,
  frameworkName: string,
  planIdText: string | undefined
): Promise<TirPlanItem> {
  const planId = normalizePositiveId(planIdText ?? '', 'Plan ID', '--plan-id');
  const plans = filterInferencePlans(
    await listTirPlans(
      runtime.createTirPlanClient(credentials),
      { framework: frameworkName, service: 'inference_service' },
      'endpoint framework list'
    )
  );
  const plan = plans.find((candidate) => candidate.hourly?.plan_id === planId);
  if (plan === undefined) {
    throw usage(
      `Plan ${planId} is not a CPU or GPU hourly plan for ${frameworkName}.`,
      `Run \`${formatTirCommand(`endpoint plan list --framework ${frameworkName}`)}\` and pass one of its hourly plan ids.`
    );
  }
  return plan;
}

interface Workers {
  max: number;
  min: number;
}

function readWorkers(
  options: TirEndpointCreateOptions,
  maxWorkers: number
): Workers {
  const min = normalizeMinimumInteger(
    options.minWorkers,
    'Minimum workers',
    '--min-workers',
    0
  );
  const max = normalizeMinimumInteger(
    options.maxWorkers,
    'Maximum workers',
    '--max-workers',
    1
  );
  if (max > maxWorkers) {
    throw usage(
      `--max-workers can be at most ${maxWorkers}.`,
      `Pass --max-workers ${maxWorkers} or less.`
    );
  }
  if (min > max) {
    throw usage(
      '--min-workers cannot be greater than --max-workers.',
      'Lower --min-workers or raise --max-workers.'
    );
  }
  if (options.billingType === 'committed' && min === 0) {
    throw usage(
      'A committed endpoint needs at least one worker.',
      'Pass --min-workers 1 or more.'
    );
  }
  return { max, min };
}

interface Source {
  huggingFaceId: string | undefined;
  image: string | undefined;
  integrationId: number | undefined;
  modelId: number | undefined;
  modelPath: string | undefined;
  serveType: 'full' | 'peft' | undefined;
}

// eslint-disable-next-line eslint/complexity
function readSource(
  framework: string,
  options: TirEndpointCreateOptions
): Source {
  if (
    framework !== 'custom' &&
    (options.command !== undefined || options.args !== undefined)
  ) {
    throw usage(
      '--command and --args are only for the custom framework.',
      'Drop them.'
    );
  }
  const huggingFaceId = optionalText(options.huggingFaceId);
  const modelId =
    options.modelId === undefined
      ? undefined
      : normalizePositiveId(options.modelId, 'Model ID', '--model-id');
  const integrationId =
    options.hfIntegrationId === undefined
      ? undefined
      : normalizePositiveId(
          options.hfIntegrationId,
          'HF integration ID',
          '--hf-integration-id'
        );
  const serveType = readServeType(options.modelServeType);
  const modelPath = optionalText(options.modelPath);
  if (modelPath !== undefined && modelId === undefined) {
    throw usage('--model-path needs --model-id.', 'Pass --model-id with it.');
  }

  switch (framework) {
    case 'vllm':
    case 'sglang':
      return readLlmSource({
        framework,
        huggingFaceId,
        integrationId,
        modelId,
        modelPath,
        serveType
      });
    case 'custom':
      if (huggingFaceId !== undefined) {
        throw usage(
          'custom does not take --hugging-face-id.',
          'Pass --public-image, or use vllm or sglang for a Hugging Face model.'
        );
      }
      if (integrationId !== undefined) {
        throw usage('custom does not take --hf-integration-id.', 'Drop it.');
      }
      return {
        huggingFaceId: undefined,
        image: optionalText(options.publicImage),
        integrationId,
        modelId,
        modelPath,
        serveType
      };
    default:
      if (huggingFaceId !== undefined) {
        throw usage(
          `${framework} takes a repository (--model-id), not --hugging-face-id.`,
          'Pass --model-id from `e2ectl tir model list`.'
        );
      }
      if (options.publicImage !== undefined) {
        throw usage(
          `--public-image is only for the custom framework.`,
          'Drop --public-image.'
        );
      }
      if (modelId === undefined) {
        throw usage(
          `${framework} needs a model repository.`,
          'Pass --model-id from `e2ectl tir model list`.'
        );
      }
      return {
        huggingFaceId,
        image: undefined,
        integrationId,
        modelId,
        modelPath,
        serveType
      };
  }
}

function readLlmSource(input: {
  framework: 'sglang' | 'vllm';
  huggingFaceId: string | undefined;
  integrationId: number | undefined;
  modelId: number | undefined;
  modelPath: string | undefined;
  serveType: 'full' | 'peft' | undefined;
}): Source {
  if (input.serveType === 'peft') {
    // Only vLLM loads a PEFT adapter.
    if (input.framework !== 'vllm') {
      throw usage(
        'PEFT is only for vllm.',
        'Use --framework vllm, or --model-serve-type full.'
      );
    }
    if (
      input.modelId === undefined ||
      input.huggingFaceId === undefined ||
      input.integrationId === undefined
    ) {
      throw usage(
        'PEFT needs --model-id, the base --hugging-face-id and --hf-integration-id.',
        `Pass all three; find the external integration id with \`${formatTirExternalIntegrationCommand('list --type hugging-face')}\`.`
      );
    }
    return {
      huggingFaceId: input.huggingFaceId,
      image: undefined,
      integrationId: input.integrationId,
      modelId: input.modelId,
      modelPath: input.modelPath,
      serveType: 'peft'
    };
  }

  if ((input.modelId === undefined) === (input.huggingFaceId === undefined)) {
    throw usage(
      'Pass exactly one of --hugging-face-id or --model-id.',
      'A repository uses --model-id; a Hugging Face model uses --hugging-face-id.'
    );
  }
  if (input.modelId !== undefined && input.serveType === undefined) {
    throw usage(
      'A repository on vllm or sglang needs --model-serve-type full or peft.',
      'Pass --model-serve-type full for a complete model.'
    );
  }
  // E2E downloads a Hugging Face model only with an integration's token;
  // without one the server starts with no model and never becomes ready.
  if (input.huggingFaceId !== undefined && input.integrationId === undefined) {
    throw usage(
      'A Hugging Face model needs --hf-integration-id: E2E downloads the model with that external integration.',
      `Find the id with \`${formatTirExternalIntegrationCommand('list --type hugging-face')}\`; if there is none, create one with \`${formatTirExternalIntegrationCommand('create --type hugging-face --name <name> --token-file <path>')}\`.`
    );
  }
  return {
    huggingFaceId: input.huggingFaceId,
    image: undefined,
    integrationId: input.integrationId,
    modelId: input.modelId,
    modelPath: input.modelPath,
    serveType: input.serveType ?? 'full'
  };
}

function readServeType(value: string | undefined): 'full' | 'peft' | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value !== 'full' && value !== 'peft') {
    throw usage('--model-serve-type is full or peft.', 'Pass full or peft.');
  }
  return value;
}

interface BillingChoice {
  question: string;
  summary: TirEndpointBilling;
}

function readBilling(
  options: TirEndpointCreateOptions,
  plan: TirPlanItem,
  workers: Workers
): BillingChoice | undefined {
  if (options.billingType === 'hourly') {
    if (options.committedPlanId !== undefined) {
      throw usage(
        '--committed-plan-id is for --billing-type committed.',
        'Add --billing-type committed, or drop --committed-plan-id.'
      );
    }
    if (options.postCommitBehavior !== undefined) {
      throw usage(
        '--post-commit-behavior is for --billing-type committed.',
        'Add --billing-type committed, or drop --post-commit-behavior.'
      );
    }
    return undefined;
  }

  const committedPlanId = normalizePositiveId(
    options.committedPlanId ?? '',
    'Committed plan ID',
    '--committed-plan-id'
  );
  const committed = plan.committed.find(
    (candidate) => candidate.plan_id === committedPlanId
  );
  if (committed === undefined) {
    throw usage(
      `Committed plan ${committedPlanId} is not one of plan ${plan.name}'s committed options.`,
      `Run \`${formatTirCommand('endpoint plan list --json --framework ' + (options.framework ?? ''))}\` to see them.`
    );
  }

  const behavior = options.postCommitBehavior ?? 'auto-renew';
  const total = committed.price === null ? null : committed.price * workers.min;
  const priceText =
    total === null
      ? `the committed plan`
      : `${total} ${plan.currency ?? ''}`.trim();
  return {
    question: withDeleteAtTerm(
      `This charges ${priceText} for ${workers.min} worker${workers.min === 1 ? '' : 's'} for ${committed.days ?? '?'} days when the endpoint first becomes ready, and is not refunded. Workers above ${workers.min} bill hourly. Continue?`,
      'endpoint',
      behavior
    ),
    summary: {
      billing_type: 'committed',
      committed_days: committed.days,
      committed_plan_id: committedPlanId,
      committed_replicas: workers.min,
      currency: plan.currency,
      post_commit_behavior: behavior,
      upfront_amount: total
    }
  };
}

interface Autoscale {
  enabled: boolean;
  initialCooldown: number;
  isHoldQueue: boolean;
  metric?: string;
  stabilityPeriod: number;
  target?: number;
  customMetric?: string;
}

// eslint-disable-next-line eslint/complexity
function readAutoscale(
  options: TirEndpointCreateOptions,
  workers: Workers
): Autoscale {
  const enabled = workers.max > workers.min;
  const stabilityPeriod = readDefaultedInteger(
    options.stabilityPeriod,
    'Stability period (seconds)',
    '--stability-period',
    1,
    1800,
    DEFAULT_STABILITY_PERIOD
  );
  const initialCooldown = readDefaultedInteger(
    options.initialCooldown,
    'Initial cooldown (seconds)',
    '--initial-cooldown',
    30,
    86_400,
    DEFAULT_INITIAL_COOLDOWN
  );
  if (!enabled) {
    if (
      options.metric !== undefined ||
      options.customMetric !== undefined ||
      options.threshold !== undefined
    ) {
      throw usage(
        '--metric, --custom-metric and --threshold are for autoscaling.',
        'Raise --max-workers above --min-workers, or drop them.'
      );
    }
    return {
      enabled,
      initialCooldown,
      isHoldQueue: false,
      stabilityPeriod
    };
  }

  const metric = options.metric;
  if (metric === undefined) {
    throw usage(
      'Autoscaling needs --metric and --threshold.',
      'Pass --metric concurrency --threshold 2, or fix --max-workers to --min-workers.'
    );
  }
  if (
    metric !== 'concurrency' &&
    metric !== 'request-rate' &&
    metric !== 'custom'
  ) {
    throw usage(
      '--metric is concurrency, request-rate or custom.',
      'Pass one of them.'
    );
  }
  if (metric === 'custom' && options.customMetric === undefined) {
    throw usage(
      '--metric custom needs --custom-metric.',
      'Pass a custom metric key from `e2ectl tir endpoint framework list --json`.'
    );
  }
  if (metric !== 'custom' && options.customMetric !== undefined) {
    throw usage(
      '--custom-metric is only for --metric custom.',
      'Drop it, or pass --metric custom.'
    );
  }
  if (metric === 'custom' && workers.min === 0) {
    throw usage(
      'A custom metric cannot scale to zero workers.',
      'Pass --min-workers 1 or more.'
    );
  }
  if (options.threshold === undefined) {
    throw usage(
      'Autoscaling needs --threshold.',
      'Pass the average metric value that adds a worker.'
    );
  }
  const target = normalizeMinimumInteger(
    options.threshold,
    'Threshold',
    '--threshold',
    1
  );
  if (target > 100_000) {
    throw usage('--threshold can be at most 100000.', 'Pass a lower value.');
  }
  return {
    ...(options.customMetric === undefined
      ? {}
      : { customMetric: options.customMetric }),
    enabled,
    initialCooldown,
    isHoldQueue: metric !== 'custom',
    metric: metric === 'request-rate' ? 'requestRate' : metric,
    stabilityPeriod,
    target
  };
}

export function readDefaultedInteger(
  value: string | undefined,
  label: string,
  flag: string,
  min: number,
  max: number,
  fallback: number
): number {
  if (value === undefined) {
    return fallback;
  }
  const parsed = normalizeMinimumInteger(value, label, flag, min);
  if (parsed > max) {
    throw usage(
      `${label} can be at most ${max}.`,
      `Pass ${flag} ${max} or less.`
    );
  }
  return parsed;
}

function readDisk(value: string | undefined): number {
  if (value === undefined) {
    return DEFAULT_DISK_GB;
  }
  const disk = normalizeMinimumInteger(
    value,
    'Disk size (GB)',
    '--disk',
    MIN_DISK_GB
  );
  if (disk > MAX_DISK_GB) {
    throw usage(
      `--disk can be at most ${MAX_DISK_GB} GB.`,
      `Pass ${MAX_DISK_GB} or less.`
    );
  }
  return disk;
}

interface EnvVar {
  key: string;
  value: string;
}

async function readEnv(
  options: TirEndpointCreateOptions,
  _disk: number
): Promise<EnvVar[]> {
  const env = parseEnvFlags(options.env ?? []);
  if (options.envFile !== undefined) {
    const text = await readTextInput(options.envFile, '--env-file');
    env.push(...parseEnvLines(text));
  }
  const hasHfHome = env.some((entry) => entry.key === 'HF_HOME');
  return hasHfHome
    ? env
    : [{ key: 'HF_HOME', value: `${DISK_PATH}/.cache` }, ...env];
}

// Env values are often tokens, so an error names the entry, never its text.
export function parseEnvFlags(values: string[]): EnvVar[] {
  return values.map((value, index) => {
    const at = value.indexOf('=');
    if (at <= 0) {
      throw usage(
        `--env number ${index + 1} is not KEY=VALUE.`,
        'Pass each value as KEY=VALUE.'
      );
    }
    return { key: value.slice(0, at), value: value.slice(at + 1) };
  });
}

export function parseEnvLines(text: string): EnvVar[] {
  const env: EnvVar[] = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) {
      return;
    }
    const at = line.indexOf('=');
    if (at <= 0) {
      throw usage(
        `--env-file line ${index + 1} is not KEY=VALUE.`,
        'Fix that line in the file.'
      );
    }
    env.push({ key: line.slice(0, at), value: line.slice(at + 1) });
  });
  return env;
}

function resolveImage(
  framework: string,
  version: TirEndpointFrameworkVersion,
  cpu: boolean,
  source: Source,
  options: TirEndpointCreateOptions
): string {
  if (framework === 'custom') {
    const image = optionalText(options.publicImage);
    if (image === undefined) {
      throw usage(
        'custom needs --public-image.',
        'Pass a public image reference such as ghcr.io/acme/reranker:1.2.'
      );
    }
    return image;
  }
  if (options.publicImage !== undefined) {
    throw usage(
      '--public-image is only for the custom framework.',
      'The framework image is set from --framework-version-id.'
    );
  }
  return frameworkImage(version, cpu, source.modelId !== undefined);
}

function frameworkImage(
  version: TirEndpointFrameworkVersion,
  cpu: boolean,
  modelSelected: boolean
): string {
  const urls = cpu ? version.cpu_image_url : version.gpu_image_url;
  const key = modelSelected ? 'model_selected' : 'model_not_selected';
  const image = urls?.[key];
  if (image === undefined || image === null || image === '') {
    throw usage(
      'TIR did not give an image for this framework version.',
      'Pick another version with `e2ectl tir endpoint framework list`.'
    );
  }
  return image;
}

// eslint-disable-next-line eslint/complexity
function buildDetailedInfo(
  framework: string,
  version: TirEndpointFrameworkVersion,
  source: Source,
  options: TirEndpointCreateOptions
): Record<string, unknown> {
  // E2E parses args and commands on every create: each is a base64 list or
  // an empty string, and a missing key is refused, as the console sends both.
  const info: Record<string, unknown> = { args: '', commands: '' };
  if (source.huggingFaceId !== undefined) {
    info.hugging_face_id = source.huggingFaceId;
  }
  if (source.serveType !== undefined) {
    info.model_serve_type =
      source.serveType === 'peft' ? 'peft-model' : 'full-model';
  }
  if (options.command !== undefined) {
    info.commands = encodeList(options.command, '--command');
  }
  if (options.args !== undefined) {
    info.args = encodeList(options.args, '--args');
  }
  if (
    framework === 'triton' ||
    framework === 'pytorch' ||
    framework === 'tensorrt'
  ) {
    info.args =
      version.default_commands === null
        ? ''
        : Buffer.from(version.default_commands.default).toString('base64');
  }
  if (framework === 'vllm' || framework === 'sglang') {
    const engineArgs = readEngineArgs(options.engineArg ?? [], version);
    if (Object.keys(engineArgs).length > 0) {
      info.engine_args = engineArgs;
    }
  } else if ((options.engineArg ?? []).length > 0) {
    throw usage('--engine-arg is only for vllm and sglang.', 'Drop it.');
  }
  return info;
}

interface EngineArgField {
  choice?: unknown;
  default?: unknown;
  fieldName?: unknown;
  type?: unknown;
}

// A version's engine args are grouped by section, each a list of fields keyed
// by fieldName; the create body takes a flat fieldName -> value map.
function engineArgFields(
  version: TirEndpointFrameworkVersion
): Map<string, EngineArgField> {
  const fields = new Map<string, EngineArgField>();
  for (const section of Object.values(version.engine_args)) {
    if (!Array.isArray(section)) {
      continue;
    }
    for (const field of section as EngineArgField[]) {
      if (typeof field?.fieldName === 'string') {
        fields.set(field.fieldName, field);
      }
    }
  }
  return fields;
}

function readEngineArgs(
  values: string[],
  version: TirEndpointFrameworkVersion
): Record<string, boolean | number | string> {
  const fields = engineArgFields(version);
  const args: Record<string, boolean | number | string> = {};
  for (const value of values) {
    const index = value.indexOf('=');
    if (index <= 0) {
      throw usage(`--engine-arg ${value} is not KEY=VALUE.`, 'Pass KEY=VALUE.');
    }
    const key = value.slice(0, index);
    const field = fields.get(key);
    if (field === undefined) {
      throw usage(
        `Unknown engine arg "${key}" for this version.`,
        `Allowed: ${[...fields.keys()].join(', ') || '(none)'}.`
      );
    }
    const typed = engineArgValue(key, value.slice(index + 1), field);
    // The console leaves out a value equal to the default, so it adds nothing.
    if (String(typed) !== String(field.default)) {
      args[key] = typed;
    }
  }
  return args;
}

// Flags are read as true or false, numbers as numbers, as the console sends.
function engineArgValue(
  key: string,
  text: string,
  field: EngineArgField
): boolean | number | string {
  if (field.type === 'boolean') {
    if (text !== 'true' && text !== 'false') {
      throw usage(
        `--engine-arg ${key} is true or false.`,
        `Pass ${key}=true or ${key}=false.`
      );
    }
    return text === 'true';
  }
  if (field.type === 'number') {
    const number = Number(text);
    if (text.trim() === '' || !Number.isFinite(number)) {
      throw usage(
        `--engine-arg ${key} must be a number.`,
        `Pass ${key}=<number>.`
      );
    }
    return number;
  }
  if (
    Array.isArray(field.choice) &&
    field.choice.length > 0 &&
    !field.choice.map(String).includes(text)
  ) {
    throw usage(
      `--engine-arg ${key} must be one of: ${field.choice.map(String).join(', ')}.`,
      `Pass one of them as ${key}=VALUE.`
    );
  }
  return text;
}

// Each list item is one argument with no shell in between, so plain text such
// as "-m server --port 8080" would reach the container as a single argument.
export function encodeList(text: string, flag: string): string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (!Array.isArray(value)) {
    throw usage(
      `${flag} must be a JSON list with one item per argument.`,
      `Pass for example ${flag} '["--port","8080"]'.`
    );
  }
  return Buffer.from(JSON.stringify(value.map(String))).toString('base64');
}

interface BodyInput {
  autoscale: Autoscale;
  billing: BillingChoice | undefined;
  disk: number;
  env: EnvVar[];
  frameworkName: string;
  frameworkVersionId: number;
  image: string;
  detailedInfo: Record<string, unknown>;
  // Set on a private cluster, in place of a plan.
  launch: TirPrivateClusterLaunch | undefined;
  name: string;
  options: TirEndpointCreateOptions;
  plan: TirPlanItem | undefined;
  source: Source;
  workers: Workers;
}

function buildBody(input: BodyInput): Record<string, unknown> {
  const {
    autoscale,
    billing,
    detailedInfo,
    disk,
    env,
    frameworkName,
    frameworkVersionId,
    image,
    launch,
    name,
    options,
    plan,
    source,
    workers
  } = input;
  const committed = billing === undefined ? undefined : billing.summary;
  const compute =
    launch !== undefined
      ? launch.body
      : committed === undefined
        ? { sku_item_price_id: plan?.hourly?.plan_id ?? 0 }
        : {
            committed_instance_policy: committedPolicy(
              committed.post_commit_behavior
            ),
            committed_replicas: workers.min,
            next_sku_item_price_id: nextPlanId(
              committed.post_commit_behavior,
              committed.committed_plan_id,
              plan?.hourly?.plan_id ?? null
            ),
            sku_item_price_id: committed.committed_plan_id
          };
  return {
    cluster_type: 'tir-cluster',
    ...compute,
    auto_scale_policy: {
      initial_cooldown_period: autoscale.initialCooldown,
      is_hold_queue: autoscale.isHoldQueue,
      max_replicas: workers.max,
      min_replicas: workers.min,
      rules:
        autoscale.target === undefined
          ? []
          : [
              {
                condition_type: 'limit',
                ...(autoscale.customMetric === undefined
                  ? {}
                  : { custom_metric_name: autoscale.customMetric }),
                metric: autoscale.metric,
                value: autoscale.target
              }
            ],
      stability_period: autoscale.stabilityPeriod
    },
    custom_endpoint_details: {
      container: {
        // As the console sends it: with advance_config present E2E adds the
        // framework's readiness probe, so a worker is ready only once the
        // model server answers.
        advance_config: {
          image_pull_policy: 'Always',
          is_liveness_probe_enabled: false,
          is_readiness_probe_enabled: false
        },
        container_name: image,
        container_type: 'public'
      },
      grpc_enabled: false,
      // The console serves HTTP on 8080 and gives no other port.
      http_ports: [8080],
      resource_details: {
        disk_size: disk,
        mount_path: DISK_PATH,
        env_variables: env
      },
      service_type: 'external'
    },
    detailed_info: detailedInfo,
    disk_path: DISK_PATH,
    framework: frameworkName,
    framework_version_id: frameworkVersionId,
    is_auto_scale_enabled: autoscale.enabled,
    name,
    ...(options.hfIntegrationId === undefined
      ? {}
      : { model_load_integration_id: source.integrationId }),
    ...(source.modelId === undefined
      ? {}
      : {
          model_id: source.modelId,
          ...(source.modelPath === undefined ? {} : { path: source.modelPath })
        }),
    replica: workers.min,
    service_type: 'external',
    storage_type: 'disk'
  };
}

function committedPolicy(behavior: string): string {
  switch (behavior) {
    case 'hourly':
      return 'convert_to_hourly_billing';
    case 'delete':
      return 'auto_terminate';
    default:
      return 'auto_renew';
  }
}

function nextPlanId(
  behavior: string,
  committedPlanId: number,
  hourlyPlanId: number | null
): number | null {
  if (behavior === 'auto-renew') {
    return committedPlanId;
  }
  if (behavior === 'hourly') {
    return hourlyPlanId;
  }
  return null;
}

export function normalizeEndpointName(value: string): string {
  const name = normalizeRequiredString(value, 'Name', '--name');
  if (
    name.length > ENDPOINT_NAME_MAX_LENGTH ||
    !ENDPOINT_NAME_PATTERN.test(name)
  ) {
    throw usage(
      `Model endpoint name "${name}" is not allowed.`,
      `Use 1-${ENDPOINT_NAME_MAX_LENGTH} lowercase letters, digits and single dashes, starting and ending with a letter or digit.`
    );
  }
  return name;
}

function optionalText(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text === undefined || text === '' ? undefined : text;
}

function hourlyWarning(
  plan: TirPlanItem,
  workers: Workers
): string | undefined {
  if (plan.hourly === null || plan.hourly.price === null) {
    return undefined;
  }
  return `This starts ${workers.min} worker${workers.min === 1 ? '' : 's'} at ${plan.hourly.price} ${plan.currency ?? ''}/hour per worker; billing begins at deploy and includes model load.`.trim();
}

function collectWarnings(
  plan: TirPlanItem,
  _workers: Workers,
  _autoscale: Autoscale
): string[] {
  const warnings: string[] = [];
  if (!plan.available) {
    warnings.push(
      `${plan.name} has no free inventory right now; the create may fail until capacity frees up.`
    );
  }
  return warnings;
}
