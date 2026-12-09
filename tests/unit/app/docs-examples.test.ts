import { readdirSync, readFileSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import type { Command } from 'commander';

import { createProgram } from '../../../src/app/program.js';
import { createTestRuntime } from '../../helpers/runtime.js';

// Every `e2ectl ...` example in README, CONTRIBUTING and docs/**/*.md must
// name real commands. Nothing is executed. Flags are not checked: an example
// may show a placeholder or a flag from a later product; the command path is
// the contract this test protects.

const repoRoot = process.cwd();
const PLACEHOLDER = '__E2ECTL_PLACEHOLDER__';
const ROOTING_WORDS = new Set(['--json', '--no-input', 'help']);
const SHELL_OPERATOR = /[|&$<>]/u;

interface Example {
  file: string;
  line: number;
  text: string;
}

function collectMarkdown(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectMarkdown(fullPath));
    } else if (entry.isFile() && extname(entry.name).toLowerCase() === '.md') {
      files.push(fullPath);
    }
  }
  return files;
}

function markdownFiles(): string[] {
  return [
    resolve(repoRoot, 'README.md'),
    resolve(repoRoot, 'CONTRIBUTING.md'),
    ...collectMarkdown(resolve(repoRoot, 'docs'))
  ].filter((file, index, files) => files.indexOf(file) === index);
}

// A placeholder is replaced first, so an example like `e2ectl tir vm get <id>`
// is still checked; only then are shell examples dropped.
function prepareExample(text: string): string | undefined {
  const withoutPrompt = text.trim().replace(/^\$\s+/u, '');
  if (!/^e2ectl(\s|$)/u.test(withoutPrompt)) {
    return undefined;
  }
  const replaced = withoutPrompt
    .replace(/<[^>]*>/gu, PLACEHOLDER)
    .replace(/\.\.\./gu, PLACEHOLDER);
  if (SHELL_OPERATOR.test(replaced)) {
    return undefined;
  }
  return replaced;
}

function extractExamples(contents: string, file: string): Example[] {
  const examples: Example[] = [];
  const lines = contents.split(/\r?\n/u);
  let inFence = false;
  let skipBelowHeadingLevel: number | undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';

    if (line.trimStart().startsWith('```')) {
      inFence = !inFence;
      continue;
    }

    if (!inFence) {
      const heading = /^(#{1,6})\s+(.+)$/u.exec(line.trim());
      if (heading !== null) {
        const level = (heading[1] ?? '').length;
        if (skipBelowHeadingLevel !== undefined) {
          if (level <= skipBelowHeadingLevel) {
            skipBelowHeadingLevel = undefined;
          }
        } else if (
          /^Upgrading from 0\.8\.0\b/iu.test((heading[2] ?? '').trim())
        ) {
          // Old command names are shown on purpose in this section.
          skipBelowHeadingLevel = level;
          continue;
        }
      }
      if (skipBelowHeadingLevel !== undefined) {
        continue;
      }
    }

    if (line.includes('<!-- old -->')) {
      continue;
    }

    if (inFence) {
      const prepared = prepareExample(line);
      if (prepared !== undefined) {
        examples.push({ file, line: index + 1, text: prepared });
      }
      continue;
    }

    for (const match of line.matchAll(/`([^`\n]+)`/gu)) {
      const prepared = prepareExample(match[1] ?? '');
      if (prepared !== undefined) {
        examples.push({ file, line: index + 1, text: prepared });
      }
    }
  }

  return examples;
}

function isLeaf(command: Command): boolean {
  return (
    command.commands.filter((child) => child.name() !== 'help').length === 0
  );
}

function assertExample(example: Example, program: Command): string | undefined {
  const tokens = example.text.split(/\s+/u).slice(1);
  let command = program;

  for (const token of tokens) {
    if (token.startsWith('#')) {
      return undefined;
    }
    if (ROOTING_WORDS.has(token)) {
      continue;
    }
    if (token.startsWith('-') || token.includes(PLACEHOLDER)) {
      return undefined;
    }
    if (isLeaf(command)) {
      return undefined;
    }

    const child = command.commands.find(
      (candidate) => candidate.name() !== 'help' && candidate.name() === token
    );
    if (child === undefined) {
      return `${relative(repoRoot, example.file)}:${example.line} unknown command token "${token}" in: ${example.text}`;
    }
    command = child;
  }

  return undefined;
}

describe('documented e2ectl examples', () => {
  const examples = markdownFiles().flatMap((file) =>
    extractExamples(readFileSync(file, 'utf8'), file)
  );

  it('finds the documented examples', () => {
    // A floor catches an extraction regression that leaves almost nothing to
    // check; the shipped docs carry well over this many.
    expect(examples.length).toBeGreaterThanOrEqual(500);
  });

  it('stops at a # comment instead of reading it as commands', () => {
    const program = createProgram(createTestRuntime());
    expect(
      assertExample(
        { file: 'example.md', line: 1, text: 'e2ectl tir # not a command' },
        program
      )
    ).toBeUndefined();
  });

  it('names only commands that exist', () => {
    const program = createProgram(createTestRuntime());
    const failures = examples
      .map((example) => assertExample(example, program))
      .filter((failure): failure is string => failure !== undefined);

    expect(failures).toEqual([]);
  });
});
