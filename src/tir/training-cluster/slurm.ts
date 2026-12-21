// The Slurm configuration of a training cluster: reading a configuration
// file, partitions, and the checks the API would make, so a mistake is named
// before anything is sent. The API stays the authority on slurm.conf keys
// and values.
import { readTextInput } from '../../core/text-input.js';
import { usageError } from './errors.js';
import type {
  TirTrainingClusterApiPartition,
  TirTrainingClusterPartitionItem,
  TirTrainingClusterSlurmConfig,
  TirTrainingClusterSlurmPartition
} from './types.js';

export const ALL_NODES = 'ALL';
export const PARTITION_STATES = ['UP', 'DOWN', 'DRAIN', 'INACTIVE'];
export const MAX_PARTITIONS = 20;
// The partition every cluster has; it is the default unless another is.
const PLATFORM_DEFAULT = 'all';
// Partitions the platform owns, and slurm.conf's DEFAULT directive.
const RESERVED_PARTITION_NAMES = [
  PLATFORM_DEFAULT,
  'llm',
  'asr',
  'vision',
  'tts',
  'default',
  'slinky',
  'cpu-workers'
];
const PARTITION_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const TEXT_FIELDS = [
  'extra_slurm_conf',
  'default_partition',
  'worker_prolog_script',
  'worker_epilog_script',
  'controller_prolog_script',
  'controller_epilog_script'
] as const;
const SCRIPT_FIELDS = TEXT_FIELDS.filter((field) => field.endsWith('_script'));
const PARTITION_FIELDS = [
  'name',
  'enabled',
  'nodes',
  'state',
  'max_time',
  'default_time',
  'extra_config'
];

export function emptyPartition(): TirTrainingClusterSlurmPartition {
  return {
    default_time: '',
    enabled: true,
    extra_config: '',
    max_time: 'UNLIMITED',
    name: '',
    nodes: [ALL_NODES],
    state: 'UP'
  };
}

// Every field, in one order, so two configurations compare as text.
export function normalizeSlurmConfig(
  config: Partial<TirTrainingClusterSlurmConfig> | null | undefined
): TirTrainingClusterSlurmConfig {
  const value = config ?? {};
  return {
    controller_epilog_script: value.controller_epilog_script ?? '',
    controller_prolog_script: value.controller_prolog_script ?? '',
    default_partition: value.default_partition ?? '',
    extra_slurm_conf: value.extra_slurm_conf ?? '',
    partitions: (value.partitions ?? []).map((partition) => {
      const filled = { ...emptyPartition(), ...partition };
      return {
        default_time: filled.default_time,
        enabled: filled.enabled,
        extra_config: filled.extra_config,
        max_time: filled.max_time,
        name: filled.name,
        nodes: filled.nodes,
        state: filled.state
      };
    }),
    worker_epilog_script: value.worker_epilog_script ?? '',
    worker_prolog_script: value.worker_prolog_script ?? ''
  };
}

export function sameSlurmConfig(
  a: TirTrainingClusterSlurmConfig,
  b: TirTrainingClusterSlurmConfig
): boolean {
  return (
    JSON.stringify(normalizeSlurmConfig(a)) ===
    JSON.stringify(normalizeSlurmConfig(b))
  );
}

// A JSON object with any of the configuration fields, as
// `slurm-config get --json` prints under item.
export function parseSlurmConfigFile(
  text: string,
  flag: string
): Partial<TirTrainingClusterSlurmConfig> {
  const fail = (message: string) =>
    usageError(
      `${flag}: ${message}`,
      `Start from \`e2ectl tir training-cluster slurm-config get <id> --json\` (its item).`
    );
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw fail('the file is not valid JSON.');
  }
  if (!isObject(value)) {
    throw fail('the file must be one JSON object.');
  }

  const config: Partial<TirTrainingClusterSlurmConfig> = {};
  for (const [key, field] of Object.entries(value)) {
    if (key === 'partitions') {
      if (!Array.isArray(field)) {
        throw fail('"partitions" must be a list.');
      }
      config.partitions = field.map((partition, index) =>
        parsePartition(partition, index + 1, fail)
      );
      continue;
    }
    if (!(TEXT_FIELDS as readonly string[]).includes(key)) {
      throw fail(
        `"${key}" is not a Slurm configuration field. Use ${[...TEXT_FIELDS, 'partitions'].join(', ')}.`
      );
    }
    if (typeof field !== 'string') {
      throw fail(`"${key}" must be a string.`);
    }
    config[key as (typeof TEXT_FIELDS)[number]] = field;
  }

  for (const field of SCRIPT_FIELDS) {
    const script = config[field]?.trim() ?? '';
    if (script !== '' && !script.startsWith('#!')) {
      throw fail(
        `"${field}" must start with a shebang, for example #!/bin/bash.`
      );
    }
  }
  return config;
}

function parsePartition(
  value: unknown,
  number: number,
  fail: (message: string) => Error
): TirTrainingClusterSlurmPartition {
  if (!isObject(value)) {
    throw fail(`partition ${number} must be an object.`);
  }
  const unknown = Object.keys(value).find(
    (key) => !PARTITION_FIELDS.includes(key)
  );
  if (unknown !== undefined) {
    throw fail(
      `partition ${number}: "${unknown}" is not a partition field. Use ${PARTITION_FIELDS.join(', ')}.`
    );
  }
  const partition = { ...emptyPartition(), ...value };
  const nodesOk =
    Array.isArray(partition.nodes) &&
    partition.nodes.every((node) => typeof node === 'string');
  const textOk = [
    partition.name,
    partition.state,
    partition.max_time,
    partition.default_time,
    partition.extra_config
  ].every((field) => typeof field === 'string');
  if (!nodesOk || !textOk || typeof partition.enabled !== 'boolean') {
    throw fail(
      `partition ${number}: "nodes" is a list of node names, "enabled" true or false, the rest strings.`
    );
  }
  return partition;
}

// Partitions select nodes, so a new cluster cannot have any yet; without
// partitions the create serializer accepts only the built-in "all" partition
// as the default.
const BUILT_IN_PARTITION = 'all';

export function assertCreatable(
  config: Partial<TirTrainingClusterSlurmConfig>
): void {
  const defaultPartition = config.default_partition;
  const hasDefault =
    typeof defaultPartition === 'string' &&
    defaultPartition.trim() !== '' &&
    // The API trims and lower-cases the name before it checks it.
    defaultPartition.trim().toLowerCase() !== BUILT_IN_PARTITION;
  if ((config.partitions ?? []).length > 0 || hasDefault) {
    throw usageError(
      '--slurm-config-file: a new cluster cannot have partitions or a default_partition yet.',
      'Drop "partitions" and "default_partition" from the file, then add them with `e2ectl tir training-cluster partition add` after create.'
    );
  }
}

// Node names as typed or as Slurm prints them: comma or space separated,
// with ranges like slinky-[0-3,7]. ALL anywhere means every node.
export function parseNodeList(values: string[]): string[] {
  const tokens = values.flatMap(splitOutsideBrackets);
  if (tokens.some((token) => token.toUpperCase() === ALL_NODES)) {
    return [ALL_NODES];
  }
  const nodes: string[] = [];
  for (const node of tokens.flatMap(expandRange)) {
    if (!nodes.includes(node)) {
      nodes.push(node);
    }
  }
  return nodes;
}

function splitOutsideBrackets(text: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let depth = 0;
  for (const char of text) {
    depth += char === '[' ? 1 : char === ']' ? -1 : 0;
    if (depth === 0 && /[\s,]/.test(char)) {
      tokens.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  tokens.push(current);
  return tokens.map((token) => token.trim()).filter((token) => token !== '');
}

// A token that is not a well-formed range is kept as typed, so the node
// check names it.
function expandRange(token: string): string[] {
  const match = /^(.*)\[([\d,\s-]+)\]$/.exec(token);
  if (match === null) {
    return [token];
  }
  const prefix = match[1]!;
  const nodes: string[] = [];
  for (const part of match[2]!.split(',')) {
    const bounds = /^\s*(\d+)(?:-(\d+))?\s*$/.exec(part);
    if (bounds === null) {
      return [token];
    }
    const start = Number(bounds[1]);
    const end = Number(bounds[2] ?? bounds[1]);
    if (start > end) {
      return [token];
    }
    for (let value = start; value <= end; value += 1) {
      nodes.push(`${prefix}${String(value).padStart(bounds[1]!.length, '0')}`);
    }
  }
  return nodes;
}

export function isPlatformPartition(name: string): boolean {
  return RESERVED_PARTITION_NAMES.includes(name.toLowerCase());
}

// Slurm matches partition names without case.
export function findPartition(
  config: TirTrainingClusterSlurmConfig,
  name: string
): number {
  return config.partitions.findIndex(
    (partition) => partition.name.toLowerCase() === name.toLowerCase()
  );
}

// The default must be a partition that writes a slurm.conf line; otherwise
// it falls back to the platform's, as the console does.
export function withResolvedDefault(
  config: TirTrainingClusterSlurmConfig
): TirTrainingClusterSlurmConfig {
  const index = findPartition(config, config.default_partition);
  const nominee = index === -1 ? undefined : config.partitions[index]!;
  const live =
    nominee !== undefined && nominee.enabled && nominee.nodes.length > 0;
  return { ...config, default_partition: live ? nominee.name : '' };
}

// Partitions Slurm shows that the saved configuration lacks are kept, as
// the console's partition table keeps them, so a write never drops them.
// One that names a node outside the cluster stays a read-only live row, as
// in the console: saving it back would be refused.
export function adoptLivePartitions(
  config: TirTrainingClusterSlurmConfig,
  live: TirTrainingClusterApiPartition[],
  clusterNodes: string[]
): TirTrainingClusterSlurmConfig {
  const adopted = live
    .filter((row) => !isPlatformPartition(row.partition_name))
    .filter((row) => findPartition(config, row.partition_name) === -1)
    .map((row) => ({ nodes: liveNodes(row, clusterNodes), row }))
    .filter(({ nodes }) =>
      nodes.every((node) => isClusterNode(node, clusterNodes))
    )
    .map(({ nodes, row }) => ({
      ...emptyPartition(),
      default_time: row.default_time ?? '',
      max_time: row.max_time ?? 'UNLIMITED',
      name: row.partition_name,
      nodes,
      state: row.state ?? 'UP'
    }));
  return adopted.length === 0
    ? config
    : { ...config, partitions: [...config.partitions, ...adopted] };
}

function liveNodes(
  row: TirTrainingClusterApiPartition,
  clusterNodes: string[]
): string[] {
  const nodes = parseNodeList([row.nodes ?? '']);
  const everyNode =
    clusterNodes.length > 0 &&
    clusterNodes.every((node) => nodes.includes(node));
  return everyNode ? [ALL_NODES] : nodes;
}

// What Slurm shows, then the saved partitions it does not.
export function partitionItems(
  live: TirTrainingClusterApiPartition[],
  config: TirTrainingClusterSlurmConfig,
  clusterNodes: string[]
): TirTrainingClusterPartitionItem[] {
  const defaultName = (
    withResolvedDefault(config).default_partition || PLATFORM_DEFAULT
  ).toLowerCase();
  const saved = (name: string) => {
    const index = findPartition(config, name);
    return index === -1 ? undefined : config.partitions[index];
  };
  const isDefault = (name: string) => name.toLowerCase() === defaultName;

  const rows = live.map((row) => {
    const partition = saved(row.partition_name);
    return {
      default: isDefault(row.partition_name),
      default_time: row.default_time ?? null,
      enabled: partition?.enabled ?? true,
      live: true,
      max_time: row.max_time ?? null,
      name: row.partition_name,
      node_count: row.no_nodes ?? null,
      nodes: parseNodeList([row.nodes ?? '']),
      platform: isPlatformPartition(row.partition_name),
      state: row.state ?? null
    };
  });

  for (const partition of config.partitions) {
    if (
      partition.name === '' ||
      rows.some(
        (row) => row.name.toLowerCase() === partition.name.toLowerCase()
      )
    ) {
      continue;
    }
    rows.push({
      default: isDefault(partition.name),
      default_time:
        partition.default_time === '' ? null : partition.default_time,
      enabled: partition.enabled,
      live: false,
      max_time: partition.max_time === '' ? null : partition.max_time,
      name: partition.name,
      node_count:
        partition.nodes[0] === ALL_NODES
          ? clusterNodes.length
          : partition.nodes.length,
      nodes: partition.nodes,
      platform: false,
      state: partition.state
    });
  }
  return rows;
}

// A new partition's name, and the nodes of any partition being written.
export function assertPartitionName(
  config: TirTrainingClusterSlurmConfig,
  name: string
): void {
  if (!PARTITION_NAME.test(name)) {
    throw usageError(
      `Partition name "${name}" is not allowed.`,
      'Use up to 64 letters, digits, - and _, starting with a letter or digit.'
    );
  }
  if (isPlatformPartition(name)) {
    throw usageError(
      `Partition name "${name}" is reserved by the platform.`,
      `Pick another name; ${RESERVED_PARTITION_NAMES.join(', ')} are reserved.`
    );
  }
  if (findPartition(config, name) !== -1) {
    throw usageError(
      `Partition ${name} already exists.`,
      'Change it with `e2ectl tir training-cluster partition update`, or pick another name.'
    );
  }
  if (config.partitions.length >= MAX_PARTITIONS) {
    throw usageError(
      `A cluster can have at most ${MAX_PARTITIONS} partitions.`,
      'Remove one first with `e2ectl tir training-cluster partition remove`.'
    );
  }
}

// With no node list to check against, every node is taken as the cluster's.
function isClusterNode(node: string, clusterNodes: string[]): boolean {
  return (
    node === ALL_NODES ||
    clusterNodes.length === 0 ||
    clusterNodes.includes(node)
  );
}

export function assertNodes(nodes: string[], clusterNodes: string[]): void {
  if (nodes.length === 0) {
    throw usageError(
      'A partition needs at least one node.',
      'Pass --node-name <name> (repeat for more), or --node-name ALL for every node.'
    );
  }
  const unknown = nodes.find((node) => !isClusterNode(node, clusterNodes));
  if (unknown !== undefined) {
    throw usageError(
      `${unknown} is not a Slurm node of this cluster.`,
      `Its nodes are ${clusterNodes.join(', ')}; or pass --node-name ALL.`
    );
  }
}

export function assertState(state: string): string {
  const upper = state.toUpperCase();
  if (!PARTITION_STATES.includes(upper)) {
    throw usageError(
      `Partition state "${state}" is not one of ${PARTITION_STATES.join(', ')}.`,
      'Pass --state UP, DOWN, DRAIN or INACTIVE.'
    );
  }
  return upper;
}

// Log replies are lines, or objects that carry a logs list.
export function toLogLines(data: unknown): string[] {
  if (!Array.isArray(data)) {
    return [];
  }
  return data.flatMap((entry: unknown) => {
    if (typeof entry === 'string') {
      return [entry];
    }
    const logs = isObject(entry) ? entry.logs : undefined;
    return Array.isArray(logs)
      ? logs.filter((line): line is string => typeof line === 'string')
      : [];
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function readSlurmConfig(
  path: string
): Promise<Partial<TirTrainingClusterSlurmConfig>> {
  return parseSlurmConfigFile(
    await readTextInput(path, '--slurm-config-file'),
    '--slurm-config-file'
  );
}
