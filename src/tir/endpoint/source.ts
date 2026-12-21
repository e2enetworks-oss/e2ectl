// Where an endpoint's model comes from, and the image and serving details
// create builds from it and the framework version.
import { normalizePositiveId } from '../../core/normalize.js';
import { formatTirExternalIntegrationCommand } from '../external-integration/index.js';
import { usage } from './checks.js';
import type {
  TirEndpointCreateOptions,
  TirEndpointFrameworkVersion
} from './types.js';

export interface Source {
  huggingFaceId: string | undefined;
  image: string | undefined;
  integrationId: number | undefined;
  modelId: number | undefined;
  modelPath: string | undefined;
  serveType: 'full' | 'peft' | undefined;
}

// eslint-disable-next-line eslint/complexity
export function readSource(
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
  // A Hugging Face model needs an integration's token.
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

export function resolveImage(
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
export function buildDetailedInfo(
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

function optionalText(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text === undefined || text === '' ? undefined : text;
}
