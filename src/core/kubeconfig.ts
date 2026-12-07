// Reading, renaming and merging a kubeconfig file. Shared by every platform
// that writes a cluster credential locally; nothing here knows about a
// product. A merge keeps the user's other contexts and their comments, and
// writes the file in one atomic rename under a lock file, the same lock file
// kubectl and client-go use.
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  Document,
  isMap,
  isScalar,
  isSeq,
  parse,
  parseDocument,
  stringify
} from 'yaml';

import { CliError, EXIT_CODES } from './errors.js';

export const KUBECONFIG_INVALID_CODE = 'TIR_KUBERNETES_KUBECONFIG_INVALID';
export const KUBECONFIG_LOCKED_CODE = 'TIR_KUBERNETES_KUBECONFIG_LOCKED';
export const KUBECONFIG_WRITE_FAILED_CODE =
  'TIR_KUBERNETES_KUBECONFIG_WRITE_FAILED';

const NEW_FILE_MODE = 0o600;
const KUBE_DIRECTORY_MODE = 0o700;

// One entry set, renamed for this cluster: cluster and context share the
// base name, the user gets a -admin suffix.
export interface KubeconfigEntry {
  name: string;
  value: Record<string, unknown>;
}

export interface KubeconfigSource {
  cluster: KubeconfigEntry;
  context: KubeconfigEntry;
  currentContext: string;
  server: string;
  user: KubeconfigEntry;
}

export type KubeconfigEntryStatus = 'added' | 'unchanged' | 'updated';

export interface KubeconfigConflict {
  // "cluster", "user" or "context".
  kind: 'cluster' | 'context' | 'user';
  name: string;
}

export interface KubeconfigMergePlan {
  clusters: KubeconfigEntryStatus;
  conflicts: KubeconfigConflict[];
  contexts: KubeconfigEntryStatus;
  currentContext: string;
  previousContext: string | null;
  text: string;
  users: KubeconfigEntryStatus;
}

const SEQUENCE_KINDS = ['clusters', 'contexts', 'users'] as const;
type SequenceKind = (typeof SEQUENCE_KINDS)[number];

function invalidKubeconfig(message: string): CliError {
  return new CliError(message, {
    code: KUBECONFIG_INVALID_CODE,
    exitCode: EXIT_CODES.general
  });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

// Lower-case the cluster name and use dashes for anything else, so the entry
// name is safe in every kubeconfig.
export function entryBase(name: string, clusterId: number): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return `tir-${slug === '' ? 'cluster' : slug}-${clusterId}`;
}

// Reads the kubeconfig the platform returns and renames its single entry set.
// Anything other than exactly one usable context is refused, because a merge
// cannot guess which one is the cluster.
export function readKubeconfigSource(
  text: string,
  base: string
): KubeconfigSource {
  const root = parseKubeconfigRoot(text);
  const chosen = chooseContext(
    recordsOf(root.contexts),
    asString(root['current-context'])
  );
  if (chosen === undefined) {
    throw invalidKubeconfig(
      'The kubeconfig returned by the API has no single usable context.'
    );
  }

  const contextBody = asRecord(chosen.context);
  const clusterName = asString(contextBody?.cluster);
  const userName = asString(contextBody?.user);
  if (clusterName === undefined || userName === undefined) {
    throw invalidKubeconfig(
      'The kubeconfig returned by the API has a context without a cluster or user.'
    );
  }

  const clusterEntry = namedEntry(root.clusters, clusterName);
  const userEntry = namedEntry(root.users, userName);
  if (clusterEntry === undefined || userEntry === undefined) {
    throw invalidKubeconfig(
      'The kubeconfig returned by the API refers to a cluster or user it does not contain.'
    );
  }

  const adminName = `${base}-admin`;
  const clusterBody = asRecord(clusterEntry.cluster);

  return {
    cluster: { name: base, value: { ...clusterEntry, name: base } },
    context: {
      name: base,
      value: {
        ...chosen,
        context: { ...contextBody, cluster: base, user: adminName },
        name: base
      }
    },
    currentContext: base,
    server: asString(clusterBody?.server) ?? '',
    user: { name: adminName, value: { ...userEntry, name: adminName } }
  };
}

function parseKubeconfigRoot(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch {
    throw invalidKubeconfig(
      'The kubeconfig returned by the API is not valid YAML.'
    );
  }

  const root = asRecord(parsed);
  if (root === undefined) {
    throw invalidKubeconfig(
      'The kubeconfig returned by the API is not a kubeconfig document.'
    );
  }
  return root;
}

function recordsOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value
        .map(asRecord)
        .filter(
          (entry): entry is Record<string, unknown> => entry !== undefined
        )
    : [];
}

function chooseContext(
  contexts: Record<string, unknown>[],
  currentName: string | undefined
): Record<string, unknown> | undefined {
  return (
    contexts.find((entry) => entry.name === currentName) ??
    (contexts.length === 1 ? contexts[0] : undefined)
  );
}

function namedEntry(
  entries: unknown,
  name: string
): Record<string, unknown> | undefined {
  return recordsOf(entries).find((entry) => entry.name === name);
}

// A kubeconfig with just this cluster's renamed entries, for `get`.
export function renderKubeconfig(source: KubeconfigSource): string {
  return stringify(
    {
      apiVersion: 'v1',
      clusters: [source.cluster.value],
      contexts: [source.context.value],
      'current-context': source.currentContext,
      kind: 'Config',
      preferences: {},
      users: [source.user.value]
    },
    { lineWidth: 0 }
  );
}

// The first KUBECONFIG entry, else ~/.kube/config.
export function pickKubeconfigPath(
  flagPath: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): string {
  if (flagPath !== undefined && flagPath.trim() !== '') {
    return expandHome(flagPath.trim(), env);
  }

  const fromEnv = env.KUBECONFIG?.split(path.delimiter).find(
    (entry) => entry.trim() !== ''
  );
  return fromEnv === undefined
    ? path.join(homeDirectory(env), '.kube', 'config')
    : expandHome(fromEnv.trim(), env);
}

function homeDirectory(env: NodeJS.ProcessEnv): string {
  return env.HOME ?? env.USERPROFILE ?? os.homedir();
}

function expandHome(filePath: string, env: NodeJS.ProcessEnv): string {
  if (filePath === '~') {
    return homeDirectory(env);
  }
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) {
    return path.join(homeDirectory(env), filePath.slice(2));
  }
  return filePath;
}

// The real file behind a symlink, so an atomic rename replaces the target
// rather than the link. A file that does not exist yet is used as it is.
export function resolveRealPath(filePath: string): string {
  try {
    return realpathSync(filePath);
  } catch {
    return filePath;
  }
}

// null when the file is missing; the text otherwise.
export function readExistingKubeconfig(filePath: string): string | null {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (error: unknown) {
    if (
      typeof error === 'object' &&
      error !== null &&
      (error as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      return null;
    }
    throw error;
  }
}

function emptyDocument(): Document {
  return new Document({ apiVersion: 'v1', kind: 'Config' });
}

function parseExisting(text: string): Document {
  try {
    const doc = parseDocument(text);
    if (doc.errors.length > 0) {
      throw new Error(doc.errors[0]?.message);
    }
    return doc;
  } catch {
    throw invalidKubeconfig(
      'The existing kubeconfig file is not valid YAML, so nothing was written.'
    );
  }
}

function sequenceFor(doc: Document, kind: SequenceKind) {
  const map = doc.contents;
  if (!isMap(map)) {
    return undefined;
  }
  const pair = map.items.find(
    (item) => isScalar(item.key) && item.key.value === kind
  );
  if (pair !== undefined && isSeq(pair.value)) {
    return pair.value;
  }

  // A plain JS array set on the document is not a YAMLSeq; create the node
  // explicitly so comments and order survive later edits.
  const sequence = doc.createNode([]);
  if (!isSeq(sequence)) {
    return undefined;
  }
  doc.set(kind, sequence);
  return sequence;
}

function findEntryIndex(
  doc: Document,
  kind: SequenceKind,
  name: string
): number {
  const sequence = sequenceFor(doc, kind);
  if (sequence === undefined) {
    return -1;
  }
  return sequence.items.findIndex(
    (item) => isMap(item) && item.get('name') === name
  );
}

function plainEntries(
  root: Record<string, unknown>,
  kind: SequenceKind
): Record<string, unknown>[] {
  const value = root[kind];
  return Array.isArray(value)
    ? value
        .map(asRecord)
        .filter(
          (entry): entry is Record<string, unknown> => entry !== undefined
        )
    : [];
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

interface MergeOptions {
  // Names of entries the caller agreed to replace, as "<kind>:<name>".
  replace: Set<string>;
  setCurrent: boolean;
}

// Classifies each entry and builds the merged document. A different entry
// with the same server is a refresh and replaces; a different entry from
// another server is only replaced when its key is in `replace`.
export function mergeKubeconfig(
  existingText: string | null,
  source: KubeconfigSource,
  options: MergeOptions
): KubeconfigMergePlan {
  const blank = existingText === null || existingText.trim() === '';
  const doc = blank ? emptyDocument() : parseExisting(existingText);
  const existingRoot = blank ? {} : (asRecord(doc.toJS() as unknown) ?? {});

  const previousContext = asString(existingRoot['current-context']) ?? null;
  const sameServer = isSameServer(existingRoot, source);
  const status: Record<SequenceKind, KubeconfigEntryStatus> = {
    clusters: 'unchanged',
    contexts: 'unchanged',
    users: 'unchanged'
  };
  const conflicts: KubeconfigConflict[] = [];

  for (const entry of entrySpecs(source)) {
    const existing = plainEntries(existingRoot, entry.kind).find(
      (candidate) => candidate.name === entry.source.name
    );
    const key = `${entry.kind}:${entry.source.name}`;
    const outcome = classifyEntry(
      existing,
      entry.source.value,
      sameServer,
      options.replace.has(key)
    );

    if (outcome === 'conflict') {
      conflicts.push({
        kind: conflictKindOf(entry.kind),
        name: entry.source.name
      });
      continue;
    }
    applyOutcome(doc, entry.kind, entry.source, outcome);
    status[entry.kind] = outcome;
  }

  if (options.setCurrent) {
    doc.set('current-context', source.currentContext);
  }

  return {
    clusters: status.clusters,
    conflicts,
    contexts: status.contexts,
    currentContext: options.setCurrent
      ? source.currentContext
      : (previousContext ?? source.currentContext),
    previousContext,
    text: doc.toString({ lineWidth: 0 }),
    users: status.users
  };
}

interface EntrySpec {
  kind: SequenceKind;
  source: KubeconfigEntry;
}

function entrySpecs(source: KubeconfigSource): EntrySpec[] {
  return [
    { kind: 'clusters', source: source.cluster },
    { kind: 'contexts', source: source.context },
    { kind: 'users', source: source.user }
  ];
}

type EntryOutcome = 'added' | 'conflict' | 'unchanged' | 'updated';

function classifyEntry(
  existing: Record<string, unknown> | undefined,
  incoming: Record<string, unknown>,
  sameServer: boolean,
  replace: boolean
): EntryOutcome {
  if (existing === undefined) {
    return 'added';
  }
  if (sameJson(existing, incoming)) {
    return 'unchanged';
  }
  return sameServer || replace ? 'updated' : 'conflict';
}

function applyOutcome(
  doc: Document,
  kind: SequenceKind,
  source: KubeconfigEntry,
  outcome: EntryOutcome
): void {
  if (outcome === 'added') {
    addEntry(doc, kind, source.value);
  } else if (outcome === 'updated') {
    replaceEntry(doc, kind, source.name, source.value);
  }
}

function isSameServer(
  root: Record<string, unknown>,
  source: KubeconfigSource
): boolean {
  const existing = plainEntries(root, 'clusters').find(
    (entry) => entry.name === source.cluster.name
  );
  const server = asString(asRecord(existing?.cluster)?.server);
  return server !== undefined && server === source.server;
}

function conflictKindOf(kind: SequenceKind): 'cluster' | 'context' | 'user' {
  if (kind === 'clusters') {
    return 'cluster';
  }
  return kind === 'users' ? 'user' : 'context';
}

function addEntry(
  doc: Document,
  kind: SequenceKind,
  value: Record<string, unknown>
): void {
  const sequence = sequenceFor(doc, kind);
  sequence?.items.push(doc.createNode(value));
}

function replaceEntry(
  doc: Document,
  kind: SequenceKind,
  name: string,
  value: Record<string, unknown>
): void {
  const index = findEntryIndex(doc, kind, name);
  const sequence = sequenceFor(doc, kind);
  if (sequence === undefined || index === -1) {
    return;
  }
  sequence.items[index] = doc.createNode(value);
}

interface FileMode {
  mode: number;
  // True when the file did not exist, so 0600 is used.
  newFile: boolean;
}

function fileMode(filePath: string): FileMode {
  try {
    return { mode: statSync(filePath).mode & 0o777, newFile: false };
  } catch {
    return { mode: NEW_FILE_MODE, newFile: true };
  }
}

// Writes the merged kubeconfig under <file>.lock, then renames it into place.
// A lock left by a crashed process is named so the user can remove it.
export function writeKubeconfigAtomically(
  filePath: string,
  text: string
): void {
  const directory = path.dirname(filePath);
  if (!existsSync(directory)) {
    mkdirSync(directory, { recursive: true, mode: KUBE_DIRECTORY_MODE });
    chmodSync(directory, KUBE_DIRECTORY_MODE);
  }

  const lockPath = `${filePath}.lock`;
  let lockHandle: number;
  try {
    lockHandle = openSync(lockPath, 'wx');
  } catch (error: unknown) {
    if (
      typeof error === 'object' &&
      error !== null &&
      (error as NodeJS.ErrnoException).code === 'EEXIST'
    ) {
      throw new CliError(
        `${filePath} is locked by another kubectl or e2ectl. Retry when it finishes. If nothing else is running, remove ${lockPath} and retry.`,
        {
          code: KUBECONFIG_LOCKED_CODE,
          exitCode: EXIT_CODES.general
        }
      );
    }
    throw writeFailed(filePath, error);
  }

  try {
    const { mode, newFile } = fileMode(filePath);
    const tempPath = path.join(
      directory,
      `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`
    );
    try {
      if (!newFile) {
        // Keep the previous file beside the new one, so a surprising merge
        // can be undone without a version-control checkout.
        const backupPath = `${filePath}.bak`;
        copyFileSync(filePath, backupPath);
        chmodSync(backupPath, mode);
      }
      writeFileSync(tempPath, text, { encoding: 'utf8', mode });
      chmodSync(tempPath, newFile ? NEW_FILE_MODE : mode);
      renameSync(tempPath, filePath);
    } catch (error: unknown) {
      try {
        unlinkSync(tempPath);
      } catch {
        // The temp file may not have been created.
      }
      throw writeFailed(filePath, error);
    }
  } finally {
    closeSync(lockHandle);
    try {
      unlinkSync(lockPath);
    } catch {
      // Already gone.
    }
  }
}

function writeFailed(filePath: string, error: unknown): CliError {
  return new CliError(`Could not write ${filePath}.`, {
    cause: error,
    code: KUBECONFIG_WRITE_FAILED_CODE,
    exitCode: EXIT_CODES.general
  });
}
