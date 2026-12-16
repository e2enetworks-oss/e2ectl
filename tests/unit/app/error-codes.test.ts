import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../..');
const REFERENCE = 'docs/user-guides/error-codes.md';

// Upper-case values in the source that are not error codes: values the API
// uses, and environment variable names.
const NOT_ERROR_CODES = new Set([
  'CARD_TYPE',
  'DCGM_FI_DEV_GPU_UTIL',
  'ECDSA_SK',
  'HF_HOME',
  'LEAST_CONNECTION',
  'ROUND_ROBIN',
  'SOURCE_IP_HASH',
  'SPOT_INSTANCE'
]);

function codesInSource(): string[] {
  const codes = new Set<string>();
  const files = readdirSync(join(ROOT, 'src'), {
    encoding: 'utf8',
    recursive: true
  }).filter((file) => file.endsWith('.ts'));
  for (const file of files) {
    const text = readFileSync(join(ROOT, 'src', file), 'utf8').replace(
      /^\s*\/\/.*$/gm,
      ''
    );
    for (const [, code] of text.matchAll(/'(USAGE|[A-Z]+(?:_[A-Z]+)+)'/g)) {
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
});
