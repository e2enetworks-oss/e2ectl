import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { readTextInput } from '../../../src/core/text-input.js';

const stdinDescriptor = Object.getOwnPropertyDescriptor(process, 'stdin');

function stubStdin(stream: Readable): void {
  Object.defineProperty(process, 'stdin', {
    configurable: true,
    value: stream
  });
}

afterEach(() => {
  if (stdinDescriptor !== undefined) {
    Object.defineProperty(process, 'stdin', stdinDescriptor);
  }
});

describe('readTextInput', () => {
  it('reads a file', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'e2ectl-text-'));
    const file = path.join(dir, 'script.sh');
    await writeFile(file, 'echo hi\n', 'utf8');
    await expect(readTextInput(file, '--script')).resolves.toBe('echo hi\n');
  });

  it('reads stdin when the path is -', async () => {
    stubStdin(Readable.from(['line one\n', 'line two\n']));
    await expect(readTextInput('-', '--script')).resolves.toBe(
      'line one\nline two\n'
    );
  });

  it('names the file when it cannot be read', async () => {
    await expect(
      readTextInput('/definitely/not/here.sh', '--script')
    ).rejects.toMatchObject({
      message: expect.stringContaining('Could not read --script file'),
      code: 'USAGE'
    });
  });

  it('names stdin when it cannot be read', async () => {
    const broken = new Readable({
      read() {
        this.destroy(new Error('closed'));
      }
    });
    stubStdin(broken);
    await expect(readTextInput('-', '--script')).rejects.toMatchObject({
      message: 'Could not read --script from stdin.',
      code: 'USAGE'
    });
  });
});
