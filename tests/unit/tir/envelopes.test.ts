import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import type { Command } from 'commander';

import { createProgram } from '../../../src/app/program.js';
import { createTestRuntime } from '../../helpers/runtime.js';

// The JSON envelope contract, checked against the source rather than a
// hand-written sample: an `action` literal must name a real leaf below its
// product, and the object carrying it must have the keys its verb promises.

const TIR_ROOT = resolve(process.cwd(), 'src', 'tir');

const STATE_VERBS = new Set([
  'start',
  'stop',
  'restart',
  'relaunch',
  'upgrade',
  'update',
  'resize',
  'terminate'
]);

// The newer products: billing is present only on a committed create. None has
// landed yet; the check below starts enforcing it when a folder appears.
const BATCH2_PRODUCTS = new Set([
  'autoscale-group',
  'database',
  'endpoint',
  'load-balancer',
  'token-factory',
  'vector-db',
  'vm-snapshot'
]);

interface ActionLiteral {
  file: string;
  index: number;
  value: string;
}

interface ProductSource {
  dir: string;
  files: string[];
  actions: ActionLiteral[];
}

function productDirectories(): string[] {
  return readdirSync(TIR_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function typescriptFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...typescriptFiles(fullPath));
    } else if (entry.isFile() && extname(entry.name) === '.ts') {
      files.push(fullPath);
    }
  }
  return files;
}

function actionLiterals(source: string, file: string): ActionLiteral[] {
  const actions: ActionLiteral[] = [];
  const pattern = /\baction\s*:\s*'([^']+)'/gu;
  for (const match of source.matchAll(pattern)) {
    const value = match[1];
    if (value === undefined) {
      continue;
    }
    actions.push({ file, index: match.index ?? 0, value });
  }
  return actions;
}

function productSources(): ProductSource[] {
  return productDirectories().map((dir) => {
    const files = typescriptFiles(join(TIR_ROOT, dir));
    return {
      dir,
      files,
      actions: files.flatMap((file) =>
        actionLiterals(readFileSync(file, 'utf8'), file)
      )
    };
  });
}

function tirCommand(program: Command): Command {
  const tir = program.commands.find((command) => command.name() === 'tir');
  if (tir === undefined) {
    throw new Error('the tir command is not registered');
  }
  return tir;
}

function leafPaths(command: Command, prefix: string[] = []): string[][] {
  const path = [...prefix, command.name()];
  const children = command.commands.filter((child) => child.name() !== 'help');
  if (children.length === 0) {
    return [path];
  }
  return children.flatMap((child) => leafPaths(child, path));
}

describe('tir JSON envelopes', () => {
  const program = createProgram(createTestRuntime());
  const tir = tirCommand(program);
  const sources = productSources();

  it('names a real leaf below the product in every action literal', () => {
    const failures: string[] = [];

    for (const source of sources) {
      if (source.actions.length === 0) {
        continue;
      }

      // The notebook module builds API payloads, not envelopes.
      if (source.dir === 'notebook') {
        for (const action of source.actions) {
          if (action.value !== 'mount' && action.value !== 'unmount') {
            failures.push(`${where(action)} is not an envelope action`);
          }
        }
        continue;
      }

      const product = tir.commands.find(
        (command) => command.name() === source.dir
      );
      if (product === undefined) {
        failures.push(`${source.dir}: no matching tir command`);
        continue;
      }

      const allowed = new Set(
        leafPaths(product)
          .map((path) => path.slice(1).join('-'))
          .filter((path) => path !== '')
      );

      for (const action of source.actions) {
        // CLI actions are hyphen-joined; an underscore is an API payload
        // such as { action: 'terminate_cluster' }, never an envelope.
        if (action.value.includes('_')) {
          continue;
        }
        if (allowed.has(action.value)) {
          continue;
        }
        // One known non-envelope use: the vm attach parameter.
        if (
          source.dir === 'vm' &&
          action.value === 'attach' &&
          action.file.endsWith(`${join('vm', 'service.ts')}`)
        ) {
          continue;
        }
        failures.push(
          `${where(action)} "${action.value}" is not a leaf below tir ${source.dir}`
        );
      }
    }

    expect(failures).toEqual([]);
  });

  it('declares the keys its verb promises', () => {
    const failures: string[] = [];

    for (const source of sources) {
      if (source.dir === 'notebook') {
        continue;
      }
      // The result interfaces are where the envelope shape is written; a
      // service may compose one from spreads, so the type is the contract.
      for (const file of source.files) {
        if (!file.endsWith('types.ts')) {
          continue;
        }
        const contents = readFileSync(file, 'utf8');
        const pairs = bracePairs(contents);
        for (const action of actionLiterals(contents, file)) {
          const required = requiredKeys(action.value);
          if (required.length === 0) {
            continue;
          }
          const body = interfaceBody(contents, pairs, action.index);
          if (body === undefined) {
            continue;
          }
          for (const key of required) {
            if (!new RegExp(`\\b${key}\\s*:`, 'u').test(body)) {
              failures.push(
                `${where(action)} (${action.value}) is missing ${key}`
              );
            }
          }
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it('keeps billing on committed creates only in the newer products', () => {
    const failures: string[] = [];

    for (const source of sources) {
      if (!BATCH2_PRODUCTS.has(source.dir)) {
        continue;
      }
      for (const file of source.files) {
        if (!file.endsWith('types.ts')) {
          continue;
        }
        const contents = readFileSync(file, 'utf8');
        const pairs = bracePairs(contents);
        for (const match of contents.matchAll(/\bbilling\??\s*:/gu)) {
          const object = enclosingObject(pairs, (match.index ?? 0) + 1);
          if (object === undefined) {
            continue;
          }
          const body = contents.slice(object.start, object.end + 1);
          const actions = [...body.matchAll(/\baction\s*:\s*'([^']+)'/gu)].map(
            (action) => action[1] ?? ''
          );
          // A request or helper has no action literal; the product owns it.
          if (actions.length === 0) {
            continue;
          }
          const resultIsCreate = actions.every(
            (action) => action === 'create' || action.endsWith('-create')
          );
          if (!resultIsCreate) {
            failures.push(
              `${source.dir}: billing on a ${actions.join('/')} result`
            );
          } else if (contents.startsWith('billing:', match.index ?? 0)) {
            failures.push(`${source.dir}: a create result requires billing`);
          }
        }
      }
    }

    expect(failures).toEqual([]);
  });
});

function where(action: ActionLiteral): string {
  return `${relative(process.cwd(), action.file)}:${action.index}`;
}

// Only the plain verb envelopes: kubeconfig-get/update and the saved-image
// commands are their own shapes, and the product tests own them.
function requiredKeys(value: string): string[] {
  if (value === 'get') {
    return ['item'];
  }
  if (value === 'create') {
    return ['items'];
  }
  if (value === 'delete') {
    return ['cancelled', 'waited'];
  }
  if (STATE_VERBS.has(value)) {
    return ['changed', 'item'];
  }
  return [];
}

interface BracePair {
  start: number;
  end: number;
}

// Pairs of { } in code, ignoring braces inside strings and comments, so the
// object literal holding an action can be found.
function bracePairs(source: string): BracePair[] {
  const pairs: BracePair[] = [];
  const stack: number[] = [];
  let state: 'code' | 'single' | 'double' | 'template' | 'line' | 'block' =
    'code';

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];

    if (state === 'code') {
      if (char === "'") {
        state = 'single';
      } else if (char === '"') {
        state = 'double';
      } else if (char === '`') {
        state = 'template';
      } else if (char === '/' && next === '/') {
        state = 'line';
        index += 1;
      } else if (char === '/' && next === '*') {
        state = 'block';
        index += 1;
      } else if (char === '{') {
        stack.push(index);
      } else if (char === '}') {
        const start = stack.pop();
        if (start !== undefined) {
          pairs.push({ end: index, start });
        }
      }
      continue;
    }

    if (state === 'line') {
      if (char === '\n') {
        state = 'code';
      }
      continue;
    }

    if (state === 'block') {
      if (char === '*' && next === '/') {
        state = 'code';
        index += 1;
      }
      continue;
    }

    if (char === '\\') {
      index += 1;
      continue;
    }
    if (
      (state === 'single' && char === "'") ||
      (state === 'double' && char === '"') ||
      (state === 'template' && char === '`')
    ) {
      state = 'code';
    }
  }

  return pairs;
}

// The interface body holding an action, plus the bodies it extends, so an
// inherited `changed`/`item` counts.
function interfaceBody(
  source: string,
  pairs: BracePair[],
  index: number
): string | undefined {
  const object = enclosingObject(pairs, index);
  if (object === undefined) {
    return undefined;
  }
  let body = source.slice(object.start, object.end + 1);

  const headerStart = source.lastIndexOf('interface', object.start);
  if (headerStart === -1) {
    return body;
  }
  const header = source.slice(headerStart, object.start);
  const extended = /extends\s+([A-Za-z0-9_]+)/u.exec(header);
  if (extended === null) {
    return body;
  }
  const name = extended[1] ?? '';
  const pattern = new RegExp(`interface\\s+${name}\\b`, 'gu');
  for (const match of source.matchAll(pattern)) {
    const brace = source.indexOf('{', match.index ?? 0);
    const parent = brace === -1 ? undefined : enclosingObject(pairs, brace + 1);
    if (parent !== undefined) {
      body += source.slice(parent.start, parent.end + 1);
    }
  }
  return body;
}

function enclosingObject(
  pairs: BracePair[],
  index: number
): BracePair | undefined {
  let found: BracePair | undefined;
  for (const pair of pairs) {
    if (pair.start < index && index < pair.end) {
      if (
        found === undefined ||
        pair.end - pair.start < found.end - found.start
      ) {
        found = pair;
      }
    }
  }
  return found;
}
