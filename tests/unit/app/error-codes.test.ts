import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { EXIT_CODES } from '../../../src/core/errors.js';

const ROOT = join(import.meta.dirname, '../../..');
const REFERENCE = 'docs/user-guides/error-codes.md';

// Upper-case values in the source that are not error codes: values the API
// uses, and environment variable names.
const NOT_ERROR_CODES = new Set([
  'CARD_TYPE',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'COPILOT_HOME',
  'DCGM_FI_DEV_FB_USED',
  'DCGM_FI_DEV_GPU_TEMP',
  'DCGM_FI_DEV_GPU_UTIL',
  'DCGM_FI_DEV_POWER_USAGE',
  'ECDSA_SK',
  'HF_HOME',
  'LEAST_CONNECTION',
  'ROUND_ROBIN',
  'SOURCE_IP_HASH',
  'SPOT_INSTANCE',
  'XDG_CONFIG_HOME'
]);

function sourceTexts(): string[] {
  return readdirSync(join(ROOT, 'src'), { encoding: 'utf8', recursive: true })
    .filter((file) => file.endsWith('.ts'))
    .map((file) =>
      readFileSync(join(ROOT, 'src', file), 'utf8').replace(/^\s*\/\/.*$/gm, '')
    );
}

function codesInSource(): string[] {
  const codes = new Set<string>();
  for (const text of sourceTexts()) {
    for (const [, code] of text.matchAll(
      /'(USAGE|CANCELLED|[A-Z]+(?:_[A-Z]+)+)'/g
    )) {
      if (!NOT_ERROR_CODES.has(code!)) {
        codes.add(code!);
      }
    }
  }
  return [...codes].sort();
}

describe('error code reference', () => {
  const rows = [
    ...readFileSync(join(ROOT, REFERENCE), 'utf8').matchAll(
      /^\| `([A-Z_]+)`\s*\| ([^|]+?)\s*\| ([^|]+?)\s*\|$/gm
    )
  ].map(([, code, exit, meaning]) => ({ code, exit, meaning }));

  it('lists every code in the source once, and no other', () => {
    expect(rows.map((row) => row.code).sort()).toEqual(codesInSource());
  });

  it('gives each code an exit code and a meaning', () => {
    for (const { code, exit, meaning } of rows) {
      expect(exit, code).toMatch(/^[1-5]( or [1-5])?$/);
      expect(meaning, code).toMatch(/\.$/);
    }
  });

  // Codes whose exit code depends on a condition or is set inside a helper
  // are not covered here.
  it('documents the exit code written next to each code', () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const text of sourceTexts()) {
      for (const [, code, name] of text.matchAll(
        /code: '([A-Z_]+)',\s*exitCode: EXIT_CODES\.(\w+)/g
      )) {
        const exit = String(EXIT_CODES[name as keyof typeof EXIT_CODES]);
        const row = rows.find((candidate) => candidate.code === code);
        checked += 1;
        if (row?.exit?.split(' or ').includes(exit) !== true) {
          wrong.push(`${code!} exits ${exit}, documented ${row?.exit ?? '-'}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(200);
  });
});
