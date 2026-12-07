import { EXIT_CODES } from '../../../src/core/errors.js';
import {
  assertUniqueMountPaths,
  parseMountFlag
} from '../../../src/tir/mount.js';

describe('parseMountFlag', () => {
  const sfs = { defaultPath: '/mnt/sfs', noun: 'SFS' };

  it('uses the default path when the value has none', () => {
    expect(parseMountFlag('9', sfs)).toEqual({ id: 9, path: '/mnt/sfs' });
  });

  it('needs a path when there is no default', () => {
    expect(() => parseMountFlag('77', { noun: 'SFS' })).toThrow(
      expect.objectContaining({
        code: 'MOUNT_PATH_REQUIRED',
        exitCode: EXIT_CODES.usage,
        message: 'Give a mount path: --sfs-id 77:/mnt/data'
      })
    );
  });

  it.each([
    ['9:/shared', { id: 9, path: '/shared' }],
    ['9:/mnt/data_1/run-2', { id: 9, path: '/mnt/data_1/run-2' }],
    // The parser leaves notebook-only paths to the notebook commands.
    ['9:/datasets/x', { id: 9, path: '/datasets/x' }],
    ['9:/home/jovyan', { id: 9, path: '/home/jovyan' }]
  ])('reads %s', (value, expected) => {
    expect(parseMountFlag(value, sfs)).toEqual(expected);
  });

  it.each([
    '9:',
    '9:/',
    '9:/a/',
    '9:/a//b',
    '9://x',
    '9:relative',
    '9:/a b',
    '9:/a:b'
  ])('refuses the path in %s', (value) => {
    expect(() => parseMountFlag(value, sfs)).toThrow(
      expect.objectContaining({
        code: 'INVALID_MOUNT_PATH',
        exitCode: EXIT_CODES.usage
      })
    );
  });

  it.each(['x:/a', '0:/a', '-1:/a', ':/a'])('refuses the id in %s', (value) => {
    expect(() => parseMountFlag(value, sfs)).toThrow(
      expect.objectContaining({ exitCode: EXIT_CODES.usage })
    );
  });

  it('names the flag from the noun', () => {
    expect(() => parseMountFlag('x', { noun: 'Dataset' })).toThrow(
      expect.objectContaining({
        suggestion: expect.stringContaining('--dataset-id') as unknown
      })
    );
  });
});

describe('assertUniqueMountPaths', () => {
  it('accepts distinct paths', () => {
    expect(() => {
      assertUniqueMountPaths([
        { id: 1, path: '/mnt/sfs' },
        { id: 2, path: '/mnt/pfs' }
      ]);
    }).not.toThrow();
  });

  it('refuses a path used by two mounts', () => {
    expect(() => {
      assertUniqueMountPaths([
        { id: 1, path: '/mnt/data' },
        { id: 2, path: '/mnt/data' }
      ]);
    }).toThrow(
      expect.objectContaining({
        code: 'DUPLICATE_MOUNT_PATH',
        exitCode: EXIT_CODES.usage
      })
    );
  });
});
