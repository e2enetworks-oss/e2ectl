// Reading, renaming and merging a kubeconfig file. Shared by every platform
// that writes a cluster credential locally; nothing here knows about a
// product. A merge keeps the user's other contexts and their comments, and
// writes the file in one atomic rename under a lock file, the same lock file
// kubectl and client-go use.
import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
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
  currentContext: string | null;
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

// A user-supplied --context base, held to the same safe characters. An empty
// result means the name has no usable letters or digits.
export function contextBase(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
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
  env: NodeJS.ProcessEnv = process.env,
  delimiter: string = path.delimiter
): string {
  if (flagPath !== undefined && flagPath.trim() !== '') {
    return expandHome(flagPath.trim(), env);
  }

  const fromEnv = env.KUBECONFIG?.split(delimiter).find(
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
// rather than the link. A dangling link is followed one step instead of being
// replaced by a regular file.
export function resolveRealPath(filePath: string): string {
  try {
    return realpathSync(filePath);
  } catch {
    return danglingTarget(filePath);
  }
}

function danglingTarget(filePath: string): string {
  let current = filePath;
  for (let depth = 0; depth < 32; depth += 1) {
    try {
      if (!lstatSync(current).isSymbolicLink()) {
        return current;
      }
      current = path.resolve(path.dirname(current), readlinkSync(current));
    } catch {
      return current;
    }
  }
  return current;
}

// null when the file is missing; the text otherwise.
export function readExistingKubeconfig(filePath: string): string | null {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (error: unknown) {
    const code =
      typeof error === 'object' && error !== null
        ? (error as NodeJS.ErrnoException).code
        : undefined;
    if (code === 'ENOENT') {
      return null;
    }
    if (code === 'EISDIR') {
      throw invalidKubeconfig(
        `${filePath} is a directory, not a kubeconfig file.`
      );
    }
    if (code === 'EACCES' || code === 'EPERM') {
      throw invalidKubeconfig(`${filePath} cannot be read: permission denied.`);
    }
    throw writeFailed(filePath, error);
  }
}

function emptyDocument(): Document {
  return new Document({ apiVersion: 'v1', kind: 'Config' });
}

function parseExisting(text: string, filePath: string | undefined): Document {
  let doc: Document;
  try {
    doc = parseDocument(text);
  } catch {
    throw invalidKubeconfig(
      `The existing kubeconfig file${namedPath(filePath)} is not valid YAML, so nothing was written.`
    );
  }
  if (doc.errors.length > 0) {
    throw invalidKubeconfig(
      `The existing kubeconfig file${namedPath(filePath)} is not valid YAML, so nothing was written.`
    );
  }
  ensureRootMap(doc, filePath);
  return doc;
}

function namedPath(filePath: string | undefined): string {
  return filePath === undefined ? '' : ` ${filePath}`;
}

// A comment-only or empty file becomes a fresh config and keeps its comments.
// Any other top level (a list, a scalar, a document marker on its own) is not
// a kubeconfig and is refused before anything is written.
function ensureRootMap(doc: Document, filePath: string | undefined): void {
  const contents = doc.contents;
  // `---` alone parses as a null scalar; it is an empty document, not data.
  if (
    contents === null ||
    contents === undefined ||
    (isScalar(contents) && contents.value === null)
  ) {
    doc.contents = doc.createNode({ apiVersion: 'v1', kind: 'Config' });
    return;
  }
  if (isMap(contents)) {
    return;
  }
  const what = isSeq(contents) ? 'a list' : 'a scalar';
  throw invalidKubeconfig(
    `The existing kubeconfig file${namedPath(filePath)} has ${what} at its top level, so nothing was written.`
  );
}

function sequenceFor(doc: Document, kind: SequenceKind) {
  const map = doc.contents;
  if (!isMap(map)) {
    throw invalidKubeconfig(
      'The existing kubeconfig file is not a mapping, so nothing was written.'
    );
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
    throw invalidKubeconfig(
      'The existing kubeconfig file could not be updated, so nothing was written.'
    );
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
  // Names the existing file in a refusal; the path the user asked to update.
  filePath?: string;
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
  const doc =
    existingText === null
      ? emptyDocument()
      : parseExisting(existingText, options.filePath);
  const existingRoot = asRecord(doc.toJS() as unknown) ?? {};

  // kubectl writes `current-context: ""` for an empty config; that is no
  // previous context.
  const current = asString(existingRoot['current-context']);
  const previousContext =
    current === undefined || current === '' ? null : current;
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
      : previousContext,
    previousContext,
    text: doc.toString({ indentSeq: false, lineWidth: 0 }),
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
  sequence.items.push(doc.createNode(value));
}

function replaceEntry(
  doc: Document,
  kind: SequenceKind,
  name: string,
  value: Record<string, unknown>
): void {
  const index = findEntryIndex(doc, kind, name);
  const sequence = sequenceFor(doc, kind);
  if (index === -1) {
    throw invalidKubeconfig(
      `The existing kubeconfig file has no ${kind} entry named ${name}, so nothing was written.`
    );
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

// Warn when an existing file is readable by group or others. The mode is kept
// for compatibility, but the command just added an admin credential.
export function kubeconfigModeWarning(filePath: string): string | undefined {
  try {
    const mode = statSync(filePath).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      return `${filePath} is readable by group or others (mode ${mode.toString(8).padStart(3, '0')}); its permissions were kept.`;
    }
  } catch {
    // A missing file gets 0600.
  }
  return undefined;
}

interface KubeconfigLock {
  release(): void;
}

function ensureDirectory(directory: string): void {
  if (existsSync(directory)) {
    return;
  }
  mkdirSync(directory, { recursive: true, mode: KUBE_DIRECTORY_MODE });
  chmodSync(directory, KUBE_DIRECTORY_MODE);
}

// Takes <file>.lock with exclusive create, before the caller reads the file,
// and holds it until the rename. kubectl and client-go lock the path as it is
// configured, so a symlink target is not the lock path.
export function acquireKubeconfigLock(filePath: string): KubeconfigLock {
  ensureDirectory(path.dirname(filePath));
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

  return {
    release(): void {
      closeSync(lockHandle);
      try {
        unlinkSync(lockPath);
      } catch {
        // Already gone.
      }
    }
  };
}

// Writes the merged kubeconfig under <file>.lock, then renames it into place.
// A caller that already holds the lock passes { lock: false }.
export function writeKubeconfigAtomically(
  filePath: string,
  text: string,
  options: { lock?: boolean } = {}
): void {
  const directory = path.dirname(filePath);
  ensureDirectory(directory);
  const lock =
    options.lock === false ? undefined : acquireKubeconfigLock(filePath);

  try {
    const { mode, newFile } = fileMode(filePath);
    const tempPath = path.join(
      directory,
      `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
    );
    try {
      if (!newFile) {
        writeBackup(filePath);
      }
      writeFileSync(tempPath, text, { encoding: 'utf8', flag: 'wx', mode });
      chmodSync(tempPath, newFile ? NEW_FILE_MODE : mode);
      renameSync(tempPath, filePath);
    } catch (error: unknown) {
      try {
        unlinkSync(tempPath);
      } catch {
        // The temp file may not have been created.
      }
      if (error instanceof CliError) {
        throw error;
      }
      throw writeFailed(filePath, error);
    }
  } finally {
    lock?.release();
  }
}

// Keep the previous file beside the new one so a surprising merge can be
// undone. The backup is 0600 and never follows a planted symlink.
function writeBackup(filePath: string): void {
  const backupPath = `${filePath}.bak`;
  try {
    if (lstatSync(backupPath).isSymbolicLink()) {
      throw new CliError(
        `Refusing to replace the symlink ${backupPath}; remove it and retry.`,
        {
          code: KUBECONFIG_WRITE_FAILED_CODE,
          exitCode: EXIT_CODES.general
        }
      );
    }
    unlinkSync(backupPath);
  } catch (error: unknown) {
    if (error instanceof CliError) {
      throw error;
    }
    if (
      typeof error !== 'object' ||
      error === null ||
      (error as NodeJS.ErrnoException).code !== 'ENOENT'
    ) {
      throw error;
    }
  }
  copyFileSync(filePath, backupPath, fsConstants.COPYFILE_EXCL);
  chmodSync(backupPath, NEW_FILE_MODE);
}

function writeFailed(filePath: string, error: unknown): CliError {
  return new CliError(`Could not write ${filePath}.`, {
    cause: error,
    code: KUBECONFIG_WRITE_FAILED_CODE,
    exitCode: EXIT_CODES.general
  });
}
