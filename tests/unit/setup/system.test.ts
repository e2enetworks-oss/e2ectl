import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createSetupSystem, hasProgram } from '../../../src/setup/system.js';
import { createTempHome } from '../../helpers/temp-home.js';

describe('setup system', () => {
  it.skipIf(process.platform === 'win32')(
    'finds only programs that can run',
    async () => {
      const folder = await createTempHome();
      try {
        const program = path.join(folder.path, 'agent');
        await writeFile(program, '#!/bin/sh\n');
        const env = { PATH: `/does/not/exist${path.delimiter}${folder.path}` };

        await chmod(program, 0o644);
        expect(hasProgram('agent', env)).toBe(false);
        await chmod(program, 0o755);
        expect(hasProgram('agent', env)).toBe(true);
        expect(hasProgram('agent', {})).toBe(false);
      } finally {
        await folder.cleanup();
      }
    }
  );

  it('returns the output, or the last line of the error', async () => {
    const system = createSetupSystem();

    expect(system.hasProgram('no-such-program')).toBe(false);
    expect(system.now()).toBeInstanceOf(Date);

    expect(await system.run('node', ['--version'])).toBe(
      `${process.version}\n`
    );
    await expect(system.run('node', ['--not-an-option'])).rejects.toThrow(
      /bad option/
    );
  });
});
